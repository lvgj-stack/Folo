import type { SupportedActionLanguage } from "@follow/shared"
import type { ReadyCustomAIProvider } from "@follow/shared/settings/custom-ai"
import type {
  BilingualDocument,
  BilingualMode,
  TranslatableSegment,
} from "@follow/utils/bilingual-html"
import { createBilingualDocument, isTextInScriptOf } from "@follow/utils/bilingual-html"

import { parseJSONObjectReply, requestChatCompletion } from "./client"
import { buildTranslationSystemPrompt } from "./prompts"

// Small requests return sooner, so an article fills in from the top while the rest is translated
const MAX_CHUNK_CHARS = 1200
const MAX_CHUNK_SEGMENTS = 30
const CONCURRENCY = 4
// Text beyond this stays untranslated, to keep very long pages from using up the quota
const MAX_DOCUMENT_CHARS = 60_000

export const chunkSegments = (
  segments: TranslatableSegment[],
  { maxChars = MAX_CHUNK_CHARS, maxSegments = MAX_CHUNK_SEGMENTS } = {},
) => {
  const chunks: TranslatableSegment[][] = []
  let current: TranslatableSegment[] = []
  let currentChars = 0

  for (const segment of segments) {
    if (
      current.length > 0 &&
      (currentChars + segment.text.length > maxChars || current.length >= maxSegments)
    ) {
      chunks.push(current)
      current = []
      currentChars = 0
    }
    current.push(segment)
    currentChars += segment.text.length
  }
  if (current.length > 0) chunks.push(current)
  return chunks
}

const runWithConcurrency = async <T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
) => {
  let next = 0
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++]!
      await worker(item)
    }
  })
  await Promise.all(runners)
}

const translateChunk = async (
  provider: ReadyCustomAIProvider,
  chunk: TranslatableSegment[],
  systemPrompt: string,
) => {
  const input = Object.fromEntries(chunk.map(({ id, text }) => [String(id), text]))
  const result = new Map<number, string>()

  // A reply that is not the expected JSON is retried once
  for (let attempt = 0; attempt < 2 && result.size === 0; attempt++) {
    const reply = await requestChatCompletion(provider, {
      json: true,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: JSON.stringify(input) },
      ],
    })
    const parsed = parseJSONObjectReply(reply)
    if (!parsed) continue
    for (const { id } of chunk) {
      const value = parsed[String(id)]
      if (typeof value === "string" && value.trim()) result.set(id, value)
    }
  }
  return result
}

export interface TranslateSegmentsResult {
  translations: Map<number, string>
  /** Whether every segment was translated */
  complete: boolean
}

/** Translates text segments in parallel chunks, reporting the translations as chunks finish */
export const translateSegments = async (
  provider: ReadyCustomAIProvider,
  segments: TranslatableSegment[],
  {
    language,
    articleTitle,
    onProgress,
  }: {
    language: SupportedActionLanguage
    articleTitle?: string | null
    onProgress?: (translations: ReadonlyMap<number, string>) => void
  },
): Promise<TranslateSegmentsResult> => {
  const translations = new Map<number, string>()
  const systemPrompt = buildTranslationSystemPrompt(language, articleTitle)

  let totalChars = 0
  const included = segments.filter((segment) => {
    totalChars += segment.text.length
    return totalChars <= MAX_DOCUMENT_CHARS
  })

  let failed = included.length < segments.length
  let lastError: unknown

  await runWithConcurrency(chunkSegments(included), CONCURRENCY, async (chunk) => {
    try {
      const chunkTranslations = await translateChunk(provider, chunk, systemPrompt)
      if (chunkTranslations.size < chunk.length) failed = true
      chunkTranslations.forEach((value, id) => translations.set(id, value))
      if (chunkTranslations.size > 0) onProgress?.(translations)
    } catch (error) {
      failed = true
      lastError = error
    }
  })

  // Nothing translated at all is an error the caller should see, e.g. a wrong API key
  if (translations.size === 0 && lastError) throw lastError

  return { translations, complete: !failed }
}

export type EntryTextField = "title" | "description"
export type EntryHtmlField = "content" | "readabilityContent"
export type EntryFieldTranslations = Partial<Record<EntryTextField | EntryHtmlField, string>>

export interface EntryTranslationJob {
  entryId: string
  /** Plain text fields, translated as a whole */
  texts: Partial<Record<EntryTextField, string>>
  /** HTML fields, translated block by block with their markup kept */
  htmls: Partial<Record<EntryHtmlField, string>>
}

export interface TranslateEntriesResult {
  translations: Map<string, EntryFieldTranslations>
  /** Entries with a field that was only partly translated */
  incompleteEntryIds: Set<string>
}

type SegmentTarget =
  | { entryId: string; kind: "text"; field: EntryTextField }
  | { entryId: string; kind: "html"; documentIndex: number; localId: number }

/**
 * Translates the fields of several entries. All their text goes into one pool of segments,
 * texts first, so that titles come back first and short posts share requests. `onProgress`
 * gets every entry's translations so far each time a request finishes.
 */
export const translateEntries = async (
  provider: ReadyCustomAIProvider,
  jobs: EntryTranslationJob[],
  {
    language,
    mode,
    onProgress,
  }: {
    language: SupportedActionLanguage
    mode: BilingualMode
    onProgress?: (translations: Map<string, EntryFieldTranslations>) => void
  },
): Promise<TranslateEntriesResult> => {
  const segments: TranslatableSegment[] = []
  const targets: SegmentTarget[] = []
  const documents: {
    entryId: string
    field: EntryHtmlField
    document: BilingualDocument
    globalIds: number[]
  }[] = []

  for (const job of jobs) {
    for (const [field, text] of Object.entries(job.texts) as [EntryTextField, string][]) {
      const trimmed = text.trim()
      if (!trimmed || isTextInScriptOf(trimmed, language)) continue
      targets.push({ entryId: job.entryId, kind: "text", field })
      segments.push({ id: segments.length, text: trimmed })
    }
  }
  for (const job of jobs) {
    for (const [field, html] of Object.entries(job.htmls) as [EntryHtmlField, string][]) {
      const document = createBilingualDocument(html, {
        mode,
        lang: language,
        skipSegment: (text) => isTextInScriptOf(text, language),
      })
      if (document.segments.length === 0) continue
      const documentIndex = documents.length
      const globalIds = document.segments.map((segment) => {
        targets.push({ entryId: job.entryId, kind: "html", documentIndex, localId: segment.id })
        segments.push({ id: segments.length, text: segment.text })
        return segments.length - 1
      })
      documents.push({ entryId: job.entryId, field, document, globalIds })
    }
  }

  const translations = new Map<string, EntryFieldTranslations>()
  if (segments.length === 0) return { translations, incompleteEntryIds: new Set() }

  const collect = (translated: ReadonlyMap<number, string>) => {
    const getEntry = (entryId: string) => {
      let entry = translations.get(entryId)
      if (!entry) {
        entry = {}
        translations.set(entryId, entry)
      }
      return entry
    }
    translated.forEach((value, id) => {
      const target = targets[id]
      if (target?.kind === "text") getEntry(target.entryId)[target.field] = value
    })
    for (const { entryId, field, document, globalIds } of documents) {
      const local = new Map<number, string>()
      globalIds.forEach((globalId, localId) => {
        const value = translated.get(globalId)
        if (value) local.set(localId, value)
      })
      if (local.size > 0) getEntry(entryId)[field] = document.apply(local)
    }
  }

  // An article gives its title as context; a batch of entries has no single title
  const articleTitle = jobs.length === 1 ? jobs[0]!.texts.title : undefined
  const { translations: translated, complete } = await translateSegments(provider, segments, {
    language,
    articleTitle,
    onProgress:
      onProgress &&
      ((partial) => {
        collect(partial)
        onProgress(translations)
      }),
  })
  collect(translated)

  const incompleteEntryIds = new Set<string>()
  if (!complete) {
    targets.forEach((target, id) => {
      if (!translated.has(id)) incompleteEntryIds.add(target.entryId)
    })
  }
  return { translations, incompleteEntryIds }
}
