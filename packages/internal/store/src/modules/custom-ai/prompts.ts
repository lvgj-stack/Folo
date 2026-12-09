import type { SupportedActionLanguage } from "@follow/shared"
import { ACTION_LANGUAGE_MAP } from "@follow/shared"

const getLanguageName = (language: SupportedActionLanguage) =>
  ACTION_LANGUAGE_MAP[language]?.label ?? language

export const buildTranslationSystemPrompt = (
  language: SupportedActionLanguage,
  articleTitle?: string | null,
) => {
  const languageName = getLanguageName(language)
  return [
    `You are a professional translator. The user sends a JSON object whose values are text segments of an article, in reading order. Translate every value into ${languageName}.`,
    "",
    "Rules:",
    "- Reply with only a JSON object that has exactly the same keys, each mapped to its translation.",
    `- Translate faithfully and fluently, the way a native ${languageName} writer would phrase it, and keep the tone of the original.`,
    "- Keep code, URLs, @handles, #hashtags, product names and people's names as they are.",
    `- The first time a key technical term or uncommon proper noun appears, put the original term in parentheses after its translation, e.g. "大语言模型（LLM）".`,
    "- Keep the line breaks inside a value.",
    `- If a value is already in ${languageName}, return it unchanged.`,
    ...(articleTitle ? ["", `The article is titled: ${articleTitle}`] : []),
  ].join("\n")
}

const SUMMARY_LABELS: Partial<Record<SupportedActionLanguage, { tldr: string; terms: string }>> = {
  "zh-CN": { tldr: "一句话总结", terms: "关键词汇" },
  "zh-TW": { tldr: "一句話總結", terms: "關鍵詞彙" },
  ja: { tldr: "要点", terms: "キーワード" },
  "fr-FR": { tldr: "En bref", terms: "Termes clés" },
}

export const buildSummarySystemPrompt = (language: SupportedActionLanguage) => {
  const languageName = getLanguageName(language)
  const labels = SUMMARY_LABELS[language] ?? { tldr: "TL;DR", terms: "Key terms" }
  return [
    `You help a reader whose native language is ${languageName} understand an article quickly, including articles written in other languages.`,
    `Write in ${languageName}, in Markdown, using exactly this structure and nothing else:`,
    "",
    `**${labels.tldr}**: one sentence with the main point of the article.`,
    "",
    "Then 3 to 5 short bullet points with the key facts, arguments or takeaways.",
    "",
    `Only if the article is not written in ${languageName}: end with a line "**${labels.terms}**" followed by 3 to 6 bullet points, each an important or hard to understand word or expression from the original text, written as "- **original wording** — meaning in ${languageName}".`,
    "",
    "Stay faithful to the article: add no facts or opinions of your own, and do not mention these instructions.",
  ].join("\n")
}
