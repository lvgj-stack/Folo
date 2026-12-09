import type { SupportedActionLanguage } from "@follow/shared"
import { ACTION_LANGUAGE_MAP } from "@follow/shared"
import type { ReadyCustomAIProvider } from "@follow/shared/settings/custom-ai"

import { requestChatCompletion } from "./client"

// A selection longer than this is cut, an explanation is about a passage, not a whole article
const MAX_SELECTION_CHARS = 2000

const buildExplainSystemPrompt = (language: SupportedActionLanguage) => {
  const languageName = ACTION_LANGUAGE_MAP[language]?.label ?? language
  return [
    `You help a reader whose native language is ${languageName} understand a passage they selected while reading an article, usually in a foreign language.`,
    `Answer in ${languageName}, in concise Markdown, with no preamble:`,
    `1. A natural ${languageName} translation of the selection (for a single word or phrase: its meaning in this context).`,
    "2. Bullet points for the words, phrases, idioms or references in it that are hard to understand, each as `- **original** — explanation`. Skip the obvious ones.",
    "3. Only when the sentence structure is hard to follow: one short note on how it is built.",
    `If the selection is already in ${languageName}, explain what it means instead. Keep the whole answer under 150 words.`,
  ].join("\n")
}

/** Explains a passage the reader selected, in the reader's language */
export const explainSelection = async (
  provider: ReadyCustomAIProvider,
  {
    text,
    articleTitle,
    language,
    signal,
  }: {
    text: string
    articleTitle?: string | null
    language: SupportedActionLanguage
    signal?: AbortSignal
  },
) =>
  requestChatCompletion(provider, {
    signal,
    messages: [
      { role: "system", content: buildExplainSystemPrompt(language) },
      {
        role: "user",
        content: [
          articleTitle ? `Article: ${articleTitle}` : null,
          `Selection: ${text.trim().slice(0, MAX_SELECTION_CHARS)}`,
        ]
          .filter(Boolean)
          .join("\n\n"),
      },
    ],
  })
