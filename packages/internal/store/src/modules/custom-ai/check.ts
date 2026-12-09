import type { SupportedActionLanguage } from "@follow/shared"
import { getReadyCustomAIProvider } from "@follow/shared/settings/custom-ai"
import type { CustomAIProviderSettings } from "@follow/shared/settings/interface"

import { CustomAIRequestError } from "./client"
import { translateSegments } from "./translate"

const SAMPLE_TEXT = "Reading feeds in another language gets much easier with a little help."

export interface CustomAIProviderCheckResult {
  /** The sample sentence translated by the provider */
  sample: string
  latencyMs: number
}

/** Sends one small translation through the provider to check its URL, key and model */
export const checkCustomAIProvider = async (
  settings: CustomAIProviderSettings,
  language: SupportedActionLanguage,
): Promise<CustomAIProviderCheckResult> => {
  const provider = getReadyCustomAIProvider({ ...settings, enabled: true })
  if (!provider) {
    throw new CustomAIRequestError("Fill in the base URL (http or https), API key and model")
  }

  const startedAt = Date.now()
  const { translations } = await translateSegments(provider, [{ id: 0, text: SAMPLE_TEXT }], {
    language,
  })
  const sample = translations.get(0)
  if (!sample) {
    throw new CustomAIRequestError("The AI provider answered without a usable translation")
  }
  return { sample, latencyMs: Date.now() - startedAt }
}
