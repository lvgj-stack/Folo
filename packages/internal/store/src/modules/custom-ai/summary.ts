import type { SupportedActionLanguage } from "@follow/shared"
import type { ReadyCustomAIProvider } from "@follow/shared/settings/custom-ai"
import { parseHtml } from "@follow/utils/html"

import { requestChatCompletion } from "./client"
import { buildSummarySystemPrompt } from "./prompts"

// Enough for a long article; the rest of a very long page adds little to its summary
const MAX_INPUT_CHARS = 24_000

export const htmlToPlainText = (html: string) =>
  parseHtml(html)
    .toText()
    .replaceAll(/\n{3,}/g, "\n\n")
    .trim()

export const summarizeArticle = async (
  provider: ReadyCustomAIProvider,
  {
    title,
    html,
    language,
  }: {
    title?: string | null
    html: string
    language: SupportedActionLanguage
  },
): Promise<string | null> => {
  const text = htmlToPlainText(html)
  if (!text) return null

  const input = [title ? `Title: ${title}` : null, text.slice(0, MAX_INPUT_CHARS)]
    .filter(Boolean)
    .join("\n\n")

  const summary = await requestChatCompletion(provider, {
    messages: [
      { role: "system", content: buildSummarySystemPrompt(language) },
      { role: "user", content: input },
    ],
  })
  return summary.trim() || null
}
