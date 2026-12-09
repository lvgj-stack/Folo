import { Button } from "@follow/components/ui/button/index.js"
import { Input } from "@follow/components/ui/input/index.js"
import { Label } from "@follow/components/ui/label/index.jsx"
import type { SupportedActionLanguage } from "@follow/shared"
import { isCustomAIProviderReady } from "@follow/shared/settings/custom-ai"
import type { CustomAIProviderSettings } from "@follow/shared/settings/interface"
import { checkCustomAIProvider } from "@follow/store/custom-ai/check"
import { listModels } from "@follow/store/custom-ai/client"
import { useQuery } from "@tanstack/react-query"
import type { KeyboardEvent } from "react"
import { useId, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import {
  getActionLanguage,
  getGeneralSettings,
  setGeneralSetting,
  useGeneralSettingKey,
} from "~/atoms/settings/general"

import { SettingDescription, SettingInput, SettingSwitch } from "../control"

type ProviderField = "baseURL" | "apiKey" | "model"

const saveProvider = (patch: Partial<CustomAIProviderSettings>) => {
  setGeneralSetting("customAIProvider", { ...getGeneralSettings().customAIProvider, ...patch })
}

const blurOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
  if (event.key === "Enter") event.currentTarget.blur()
}

export const CustomAIProviderSetting = () => {
  const { t } = useTranslation("settings")
  const provider = useGeneralSettingKey("customAIProvider")
  const modelInputId = useId()
  const modelListId = useId()
  // Saved on blur or Enter, so a half typed URL or key is never used for a request
  const [drafts, setDrafts] = useState<Partial<Record<ProviderField, string>>>({})
  const [isChecking, setIsChecking] = useState(false)

  const valueOf = (field: ProviderField) => drafts[field] ?? provider[field]

  const commit = (field: ProviderField) => {
    const draft = drafts[field]
    if (draft === undefined) return
    saveProvider({ [field]: draft.trim() })
    setDrafts(({ [field]: _committed, ...rest }) => rest)
  }

  const models = useQuery({
    queryKey: ["custom-ai-provider-models", provider.baseURL, provider.apiKey],
    queryFn: () => listModels(provider),
    enabled: provider.enabled && !!provider.baseURL && !!provider.apiKey,
    staleTime: 10 * 60 * 1000,
    retry: false,
  })

  const handleCheck = async () => {
    const settings: CustomAIProviderSettings = {
      ...provider,
      baseURL: valueOf("baseURL").trim(),
      apiKey: valueOf("apiKey").trim(),
      model: valueOf("model").trim(),
    }
    saveProvider(settings)
    setDrafts({})

    setIsChecking(true)
    try {
      const { sample, latencyMs } = await checkCustomAIProvider(
        settings,
        getActionLanguage() as SupportedActionLanguage,
      )
      toast.success(
        t("general.custom_ai_provider.check_success", { seconds: (latencyMs / 1000).toFixed(1) }),
        { description: sample },
      )
    } catch (error) {
      toast.error(t("general.custom_ai_provider.check_failed"), {
        description: (error as Error).message,
      })
    } finally {
      setIsChecking(false)
    }
  }

  const isIncomplete = provider.enabled && !isCustomAIProviderReady(provider)

  return (
    <div className="mt-4">
      <SettingSwitch
        className="mb-1"
        label={t("general.custom_ai_provider.label")}
        checked={provider.enabled}
        onCheckedChange={(enabled) => saveProvider({ enabled })}
      />
      <SettingDescription>{t("general.custom_ai_provider.description")}</SettingDescription>

      {provider.enabled && (
        <div className="mt-4 space-y-3 rounded-lg border border-border p-3">
          <SettingInput
            type="url"
            label={t("general.custom_ai_provider.base_url")}
            labelClassName="w-[120px]"
            value={valueOf("baseURL")}
            onChange={(event) => setDrafts((prev) => ({ ...prev, baseURL: event.target.value }))}
            onBlur={() => commit("baseURL")}
            onKeyDown={blurOnEnter}
          />
          <SettingInput
            type="password"
            label={t("general.custom_ai_provider.api_key")}
            labelClassName="w-[120px]"
            value={valueOf("apiKey")}
            onChange={(event) => setDrafts((prev) => ({ ...prev, apiKey: event.target.value }))}
            onBlur={() => commit("apiKey")}
            onKeyDown={blurOnEnter}
          />
          <div className="flex flex-row items-center justify-between gap-12">
            <Label
              htmlFor={modelInputId}
              className="w-[120px] shrink-0 text-sm font-medium leading-none"
            >
              {t("general.custom_ai_provider.model")}
            </Label>
            <Input
              id={modelInputId}
              list={modelListId}
              autoComplete="off"
              placeholder="gpt-4o-mini"
              className="text-xs"
              value={valueOf("model")}
              onChange={(event) => setDrafts((prev) => ({ ...prev, model: event.target.value }))}
              onBlur={() => commit("model")}
              onKeyDown={blurOnEnter}
            />
            <datalist id={modelListId}>
              {models.data?.map((model) => (
                <option key={model} value={model} />
              ))}
            </datalist>
          </div>

          <SettingDescription className="w-full">
            {t("general.custom_ai_provider.privacy")}
          </SettingDescription>
          {isIncomplete && (
            <SettingDescription className="w-full text-red">
              {t("general.custom_ai_provider.incomplete")}
            </SettingDescription>
          )}

          <div className="flex justify-end">
            <Button variant="outline" size="sm" isLoading={isChecking} onClick={handleCheck}>
              {t("general.custom_ai_provider.check")}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
