import type { Element, ElementContent, Root, RootContent } from "hast"
import { toText } from "hast-util-to-text"
import rehypeParse from "rehype-parse"
import rehypeStringify from "rehype-stringify"
import { unified } from "unified"

export type BilingualMode = "bilingual" | "translation-only"

export interface TranslatableSegment {
  id: number
  text: string
}

export interface BilingualDocument {
  /** The text runs to translate, in document order */
  segments: TranslatableSegment[]
  /**
   * Writes the given translations into the document and returns its HTML. Translations of
   * segments applied by an earlier call are ignored, so it can be called again as more arrive.
   */
  apply: (translations: ReadonlyMap<number, string>) => string
}

export interface CreateBilingualDocumentOptions {
  mode: BilingualMode
  /** Set as the `lang` attribute of the elements holding translations */
  lang: string
  /** Segments for which it returns true are left as they are, e.g. text already in `lang` */
  skipSegment?: (text: string) => boolean
}

// Elements whose content is never translated, and which end the text run before them
const OPAQUE_TAGS = new Set([
  "audio",
  "button",
  "canvas",
  "embed",
  "iframe",
  "math",
  "noscript",
  "object",
  "pre",
  "script",
  "select",
  "style",
  "svg",
  "template",
  "textarea",
  "video",
])

// Elements that start a new block: the text before, in and after them is translated separately
const BLOCK_TAGS = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "caption",
  "dd",
  "details",
  "dialog",
  "div",
  "dl",
  "dt",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hgroup",
  "hr",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "section",
  "summary",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "ul",
])

// Inline elements kept when the text around them is replaced by its translation
const MEDIA_TAGS = new Set(["img", "picture"])

type Container = Root | Element

interface Candidate {
  id: number
  text: string
  container: Container
  /** The container of `container`, set when the run is the whole content of a <p> */
  paragraphParent: Container | null
  run: ElementContent[]
}

const isElement = (node: RootContent | ElementContent): node is Element => node.type === "element"

const isBlank = (node: RootContent | ElementContent) =>
  (node.type === "text" && !node.value.trim()) || node.type === "comment"

const hasBlockDescendant = (element: Element): boolean =>
  element.children.some(
    (child) =>
      isElement(child) &&
      (BLOCK_TAGS.has(child.tagName) ||
        OPAQUE_TAGS.has(child.tagName) ||
        hasBlockDescendant(child)),
  )

const containsMedia = (node: ElementContent): boolean =>
  isElement(node) && (MEDIA_TAGS.has(node.tagName) || node.children.some(containsMedia))

const isBr = (node: RootContent | ElementContent) => isElement(node) && node.tagName === "br"

const normalizeText = (text: string) =>
  text
    .replaceAll(/[\t\f\v\xa0 ]+/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replaceAll(/\n{3,}/g, "\n\n")
    .trim()

// Text worth translating has letters, not only numbers, symbols or a link
const hasTranslatableText = (text: string) =>
  /\p{L}/u.test(text) && !/^(?:https?:\/\/|www\.)\S+$/.test(text)

const toTranslationNodes = (translation: string): ElementContent[] => {
  const nodes: ElementContent[] = []
  translation.split("\n").forEach((line, index) => {
    if (index > 0) nodes.push({ type: "element", tagName: "br", properties: {}, children: [] })
    if (line) nodes.push({ type: "text", value: line })
  })
  return nodes
}

const parse = (html: string) => unified().use(rehypeParse, { fragment: true }).parse(html) as Root

const stringify = (tree: Root) => unified().use(rehypeStringify).stringify(tree)

export const createBilingualDocument = (
  html: string,
  { mode, lang, skipSegment }: CreateBilingualDocumentOptions,
): BilingualDocument => {
  const tree = parse(html)
  const candidates: Candidate[] = []

  const addCandidate = (
    container: Container,
    containerParent: Container | null,
    run: ElementContent[],
  ) => {
    // Leading and trailing line breaks belong to the layout, not to the text
    while (run.length > 0 && (isBlank(run[0]!) || isBr(run[0]!))) run.shift()
    while (run.length > 0 && (isBlank(run.at(-1)!) || isBr(run.at(-1)!))) run.pop()
    if (run.length === 0) return

    const text = normalizeText(toText({ type: "root", children: run }))
    if (!hasTranslatableText(text)) return
    if (skipSegment?.(text)) return

    const isWholeParagraph =
      isElement(container as RootContent) &&
      (container as Element).tagName === "p" &&
      container.children.every(
        (child) => isBlank(child) || isBr(child) || run.includes(child as ElementContent),
      )

    candidates.push({
      id: candidates.length,
      text,
      container,
      paragraphParent: isWholeParagraph ? containerParent : null,
      run,
    })
  }

  const walk = (container: Container, containerParent: Container | null) => {
    let run: ElementContent[] = []
    const flush = () => {
      addCandidate(container, containerParent, run)
      run = []
    }

    for (const child of container.children) {
      if (child.type === "doctype" || child.type === "comment") continue

      if (isElement(child)) {
        if (OPAQUE_TAGS.has(child.tagName)) {
          flush()
          continue
        }
        if (BLOCK_TAGS.has(child.tagName) || hasBlockDescendant(child)) {
          flush()
          walk(child, container)
          continue
        }
        // Two line breaks in a row separate paragraphs, as in many social media posts
        if (isBr(child)) {
          const previous = run.findLast((node) => !isBlank(node))
          if (previous && isBr(previous)) {
            flush()
            continue
          }
        }
      }

      run.push(child as ElementContent)
    }
    flush()
  }

  walk(tree, null)

  const applied = new Set<number>()

  const applyCandidate = (candidate: Candidate, translation: string) => {
    const { container, paragraphParent, run } = candidate
    const translationNodes = toTranslationNodes(translation)

    if (mode === "translation-only") {
      // The translation takes the place of the run's text; images in the run stay
      const replaced = new Set<RootContent>(run.filter((node) => !containsMedia(node)))
      const children: RootContent[] = []
      let inserted = false
      for (const child of container.children) {
        if (!replaced.has(child)) {
          children.push(child)
          continue
        }
        if (!inserted) {
          children.push(...translationNodes)
          inserted = true
        }
      }
      container.children = children as ElementContent[]
      return
    }

    if (paragraphParent) {
      const index = paragraphParent.children.indexOf(container as Element)
      if (index === -1) return
      const paragraph: Element = {
        type: "element",
        tagName: "p",
        properties: { lang },
        children: translationNodes,
      }
      paragraphParent.children.splice(index + 1, 0, paragraph)
      return
    }

    const index = container.children.indexOf(run.at(-1)!)
    if (index === -1) return
    const span: Element = {
      type: "element",
      tagName: "span",
      properties: { lang },
      children: translationNodes,
    }
    container.children.splice(
      index + 1,
      0,
      { type: "element", tagName: "br", properties: {}, children: [] },
      span,
    )
  }

  return {
    segments: candidates.map(({ id, text }) => ({ id, text })),
    apply: (translations) => {
      for (const candidate of candidates) {
        if (applied.has(candidate.id)) continue
        const translation = translations.get(candidate.id)?.trim()
        if (!translation) continue
        applied.add(candidate.id)
        applyCandidate(candidate, translation)
      }
      return stringify(tree)
    },
  }
}

const countMatches = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0

// A CJK character says about as much as a few Latin letters
const CJK_CHARACTER_WEIGHT = 2.5

/**
 * Whether the text is mostly written in the script of a CJK language. Only CJK targets are
 * checked, Latin script text cannot tell English from French.
 */
export const isTextInScriptOf = (text: string, language: string) => {
  const latin = countMatches(text, /\p{Script=Latin}/gu)
  if (language.startsWith("zh")) {
    return countMatches(text, /\p{Script=Han}/gu) * CJK_CHARACTER_WEIGHT >= latin
  }
  if (language.startsWith("ja")) {
    const cjk = countMatches(text, /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu)
    return cjk * CJK_CHARACTER_WEIGHT >= latin
  }
  return false
}
