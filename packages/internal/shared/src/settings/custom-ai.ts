import type { CustomAIProviderSettings } from "./interface"

/** The provider settings with every field needed to send a request, trimmed */
export type ReadyCustomAIProvider = Omit<CustomAIProviderSettings, "enabled">

/**
 * General settings that the Folo plans gate because the Folo server runs them. With a custom AI
 * provider this device runs them itself, so they stay available on every plan.
 */
export const CUSTOM_AI_PROVIDER_UNLOCKED_GENERAL_KEYS = new Set<string>([
  "summary",
  "translation",
  "translationMode",
])

export const isUnlockedByCustomAIProvider = (namespace: string, key: string) =>
  namespace === "general" && CUSTOM_AI_PROVIDER_UNLOCKED_GENERAL_KEYS.has(key)

const trimTrailingSlashes = (url: string) => url.replace(/\/+$/, "")

/** Returns the provider when it is enabled and complete, otherwise null */
export const getReadyCustomAIProvider = (
  settings: Partial<CustomAIProviderSettings> | null | undefined,
): ReadyCustomAIProvider | null => {
  if (!settings?.enabled) return null
  const baseURL = trimTrailingSlashes(settings.baseURL?.trim() ?? "")
  const apiKey = settings.apiKey?.trim() ?? ""
  const model = settings.model?.trim() ?? ""
  if (!baseURL || !apiKey || !model) return null
  if (!/^https?:\/\//i.test(baseURL)) return null
  return { baseURL, apiKey, model }
}

export const isCustomAIProviderReady = (
  settings: Partial<CustomAIProviderSettings> | null | undefined,
) => getReadyCustomAIProvider(settings) !== null
