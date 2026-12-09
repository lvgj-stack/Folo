import { UserRole } from "@follow/constants"
import type { TranslationSchema } from "@follow/database/schemas/types"
import { TranslationService } from "@follow/database/services/translation"
import type { SupportedActionLanguage } from "@follow/shared"
import { toApiSupportedActionLanguage } from "@follow/shared"
import type { ReadyCustomAIProvider } from "@follow/shared/settings/custom-ai"
import { checkLanguage } from "@follow/utils/language"
import { create, indexedResolver, windowScheduler } from "@yornaath/batshit"

import { api } from "../../context"
import type { Hydratable, Resetable } from "../../lib/base"
import { createImmerSetter, createTransaction, createZustandStore } from "../../lib/helper"
import { readNdjsonStream } from "../../lib/stream"
import { getActiveCustomAIProvider, isCustomAIProviderActive } from "../custom-ai/provider"
import { htmlToPlainText } from "../custom-ai/summary"
import type {
  EntryFieldTranslations,
  EntryHtmlField,
  EntryTranslationJob,
} from "../custom-ai/translate"
import { translateEntries } from "../custom-ai/translate"
import { getEntry } from "../entry/getter"
import { useUserStore } from "../user/store"
import type {
  EntryTranslation,
  TranslationField,
  TranslationFieldArray,
  TranslationMode,
} from "./types"
import { translationFields } from "./types"

type TranslationModel = Omit<TranslationSchema, "createdAt">
type TranslationBatchRequest = Parameters<ReturnType<typeof api>["ai"]["translationBatch"]>[0]

interface TranslationState {
  data: Record<string, Partial<Record<SupportedActionLanguage, EntryTranslation>>>
}
const defaultState: TranslationState = {
  data: {},
}

export const useTranslationStore = createZustandStore<TranslationState>("translation")(
  () => defaultState,
)

const get = useTranslationStore.getState
const set = useTranslationStore.setState
const immerSet = createImmerSetter(useTranslationStore)

class TranslationActions implements Hydratable, Resetable {
  async hydrate() {
    const translations = await TranslationService.getTranslationToHydrate()
    translationActions.upsertManyInSession(translations)
  }

  async reset() {
    const tx = createTransaction()
    tx.store(() => {
      set(defaultState)
    })
    tx.persist(() => TranslationService.reset())

    await tx.run()
  }

  upsertManyInSession(translations: TranslationModel[]) {
    immerSet((state) => {
      translations.forEach((translation) => {
        if (!state.data[translation.entryId]) {
          state.data[translation.entryId] = {}
        }

        if (!state.data[translation.entryId]![translation.language]) {
          state.data[translation.entryId]![translation.language] = {
            title: null,
            description: null,
            content: null,
            readabilityContent: null,
          }
        }

        translationFields.forEach((field) => {
          if (translation[field]) {
            state.data[translation.entryId]![translation.language]![field] = translation[field]
          }
        })
      })
    })
  }

  async upsertMany(translations: TranslationModel[]) {
    this.upsertManyInSession(translations)

    await Promise.all(
      translations.map((translation) => TranslationService.insertTranslation(translation)),
    )
  }

  getTranslation(entryId: string, language: SupportedActionLanguage) {
    return get().data[entryId]?.[language]
  }
}

export const translationActions = new TranslationActions()

type TranslationGroup = {
  language: SupportedActionLanguage
  fields: string
  mode: TranslationMode
  ids: string[]
  keyById: Record<string, string>
}

const isHtmlField = (field: TranslationField): field is EntryHtmlField =>
  field === "content" || field === "readabilityContent"

const toTranslationModel = (
  entryId: string,
  language: SupportedActionLanguage,
  fields: EntryFieldTranslations | undefined,
): TranslationModel => ({
  entryId,
  language,
  title: fields?.title ?? null,
  description: fields?.description ?? null,
  content: fields?.content ?? null,
  readabilityContent: fields?.readabilityContent ?? null,
})

class TranslationSyncService {
  private currentMode?: TranslationMode

  private isStaleMode(mode: TranslationMode) {
    return !!this.currentMode && this.currentMode !== mode
  }

  /**
   * Translates a group on this device through the custom AI provider, showing the translations
   * as they come in.
   */
  private async translateGroupWithCustomProvider(
    provider: ReadyCustomAIProvider,
    group: TranslationGroup,
    results: Record<string, TranslationModel | null>,
  ) {
    const fields = group.fields.split(",") as TranslationField[]
    const jobs: EntryTranslationJob[] = []
    for (const entryId of group.ids) {
      const entry = getEntry(entryId)
      if (!entry) continue
      const job: EntryTranslationJob = { entryId, texts: {}, htmls: {} }
      for (const field of fields) {
        const value = entry[field]
        if (!value) continue
        if (isHtmlField(field)) job.htmls[field] = value
        // Descriptions may hold markup, the translation is plain text
        else job.texts[field] = /<[a-z][\s\S]*>/i.test(value) ? htmlToPlainText(value) : value
      }
      jobs.push(job)
    }

    const toModels = (translations: Map<string, EntryFieldTranslations>) =>
      [...translations].map(([entryId, translated]) =>
        toTranslationModel(entryId, group.language, translated),
      )

    const { translations, incompleteEntryIds } = await translateEntries(provider, jobs, {
      language: group.language,
      mode: group.mode,
      onProgress: (partial) => {
        if (this.isStaleMode(group.mode)) return
        translationActions.upsertManyInSession(toModels(partial))
      },
    })
    if (this.isStaleMode(group.mode)) return

    const models = toModels(translations)
    translationActions.upsertManyInSession(models)
    // Only a translation without gaps is saved, so a partly failed one is retried next launch
    await Promise.all(
      models
        .filter((model) => !incompleteEntryIds.has(model.entryId))
        .map((model) => TranslationService.insertTranslation(model)),
    )
    for (const model of models) {
      const key = group.keyById[model.entryId]
      if (key) results[key] = model
    }
  }

  private async ensureMode(mode: TranslationMode) {
    if (!this.currentMode) {
      this.currentMode = mode
      return
    }

    if (this.currentMode === mode) return

    this.currentMode = mode
    await translationActions.reset()
  }

  private translationBatcher = create({
    fetcher: async (keys: string[]) => {
      // key format: `${entryId}|${language}|${target}|${fields}|${mode}`
      type KeyParts = {
        entryId: string
        language: SupportedActionLanguage
        target: "content" | "readabilityContent"
        fields: string
        mode: TranslationMode
      }

      const parseKey = (key: string): KeyParts => {
        const [entryId, language, target, fields, mode] = key.split("|") as [
          string,
          SupportedActionLanguage,
          "content" | "readabilityContent",
          string,
          TranslationMode | undefined,
        ]
        return { entryId, language, target, fields, mode: mode ?? "bilingual" }
      }

      const requests = keys.map(parseKey)

      // Group by language + fields + mode to minimize stream calls
      const groupKey = (r: KeyParts) => `${r.language}#${r.fields}#${r.mode}`
      const grouped = new Map<string, TranslationGroup>()

      for (const r of requests) {
        const gk = groupKey(r)
        if (!grouped.has(gk)) {
          grouped.set(gk, {
            language: r.language,
            fields: r.fields,
            mode: r.mode,
            ids: [],
            keyById: {},
          })
        }
        const g = grouped.get(gk)!
        g.ids.push(r.entryId)
        g.keyById[r.entryId] = `${r.entryId}|${r.language}|${r.target}|${r.fields}|${r.mode}`
      }

      const results: Record<string, TranslationModel | null> = {}

      // Execute each group sequentially to keep memory small; groups are already windowed by scheduler
      for (const [, group] of grouped) {
        if (this.currentMode && this.currentMode !== group.mode) {
          for (const id of group.ids) {
            if (!group.keyById[id]) continue
            results[group.keyById[id]] = null
          }
          continue
        }

        const customProvider = getActiveCustomAIProvider()
        if (customProvider) {
          try {
            await this.translateGroupWithCustomProvider(customProvider, group, results)
          } catch (e) {
            console.error("Custom AI provider translation failed:", e)
          }
          continue
        }

        try {
          const request: TranslationBatchRequest & { mode?: TranslationMode } = {
            ids: group.ids,
            language: toApiSupportedActionLanguage(group.language),
            fields: group.fields,
            mode: group.mode,
          }
          const response = await api().ai.translationBatch(request)

          await readNdjsonStream<{
            id: string
            data: Partial<Record<keyof TranslationModel, string>>
          }>(response, async (json) => {
            const key = group.keyById[json.id]
            if (!key) return

            if (this.currentMode && this.currentMode !== group.mode) return

            const translation: TranslationModel = {
              entryId: json.id,
              language: group.language,
              title: null,
              description: null,
              content: null,
              readabilityContent: null,
            }

            const { title, description, content, readabilityContent } = json.data || {}
            if (typeof title === "string") translation.title = title
            if (typeof description === "string") translation.description = description
            if (typeof content === "string") translation.content = content
            if (typeof readabilityContent === "string")
              translation.readabilityContent = readabilityContent

            results[key] = translation
            await translationActions.upsertMany([translation])
          })
        } catch (e) {
          console.error("Translation stream request failed:", e)
        }
      }

      return results
    },
    resolver: indexedResolver(),
    scheduler: windowScheduler(1000),
  })

  async generateTranslation({
    entryId,
    language,
    withContent,
    target,
    mode,
  }: {
    entryId: string
    language: SupportedActionLanguage
    withContent?: boolean
    target: "content" | "readabilityContent"
    mode?: TranslationMode
  }) {
    const userRole = useUserStore.getState().role

    // The Folo server translates for paid plans only, a custom AI provider on this device for all
    if (userRole === UserRole.Free && !isCustomAIProviderActive()) return null
    const translationMode = mode ?? "bilingual"
    await this.ensureMode(translationMode)

    const entry = getEntry(entryId)

    if (!entry) return
    const translationSession = translationActions.getTranslation(entryId, language)

    const fields = (
      ["title", "description", ...(withContent ? [target] : [])] as TranslationFieldArray
    ).filter((field) => {
      const content = entry[field]
      if (!content) return false

      if (translationSession?.[field]) return false

      return !checkLanguage({
        content,
        language,
      })
    })

    if (fields.length === 0) return null

    const key = `${entryId}|${language}|${target}|${fields.join(",")}|${translationMode}`
    const result = await this.translationBatcher.fetch(key)
    return result || null
  }
}

export const translationSyncService = new TranslationSyncService()
