import type { ReadyCustomAIProvider } from "@follow/shared/settings/custom-ai"
import { getReadyCustomAIProvider } from "@follow/shared/settings/custom-ai"
import type { CustomAIProviderSettings } from "@follow/shared/settings/interface"

type ProviderSettingsGetter = () => CustomAIProviderSettings | null | undefined

let getProviderSettings: ProviderSettingsGetter = () => null

/** Each app hands over how to read this device's custom AI provider settings */
export const provideCustomAIProviderSettings = (getter: ProviderSettingsGetter) => {
  getProviderSettings = getter
}

/** The custom AI provider to use instead of the Folo server, or null to use the Folo server */
export const getActiveCustomAIProvider = (): ReadyCustomAIProvider | null =>
  getReadyCustomAIProvider(getProviderSettings())

export const isCustomAIProviderActive = () => getActiveCustomAIProvider() !== null
