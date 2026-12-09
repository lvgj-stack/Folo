import type { SupportedActionLanguage } from "@follow/shared"
import { isCustomAIProviderReady } from "@follow/shared/settings/custom-ai"
import type { CustomAIProviderSettings } from "@follow/shared/settings/interface"
import { checkCustomAIProvider } from "@follow/store/custom-ai/check"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { View } from "react-native"

import {
  getActionLanguage,
  getGeneralSettings,
  setGeneralSetting,
  useGeneralSettingKey,
} from "@/src/atoms/settings/general"
import {
  NavigationBlurEffectHeaderView,
  SafeNavigationScrollView,
} from "@/src/components/layouts/views/SafeNavigationScrollView"
import { PlainTextField } from "@/src/components/ui/form/TextField"
import {
  GroupedInsetButtonCell,
  GroupedInsetListCard,
  GroupedInsetListCell,
  GroupedInsetListSectionHeader,
} from "@/src/components/ui/grouped/GroupedList"
import { Switch } from "@/src/components/ui/switch/Switch"
import { Text } from "@/src/components/ui/typography/Text"
import type { NavigationControllerView } from "@/src/lib/navigation/types"
import { toast } from "@/src/lib/toast"

type ProviderField = "baseURL" | "apiKey" | "model"

const saveProvider = (patch: Partial<CustomAIProviderSettings>) => {
  setGeneralSetting("customAIProvider", { ...getGeneralSettings().customAIProvider, ...patch })
}

const ProviderTextCell = ({
  label,
  field,
  placeholder,
  secure,
}: {
  label: string
  field: ProviderField
  placeholder: string
  secure?: boolean
}) => {
  const provider = useGeneralSettingKey("customAIProvider")
  // Saved when editing ends, so a half typed URL or key is never used for a request
  const [draft, setDraft] = useState<string | null>(null)

  const commit = () => {
    if (draft === null) return
    saveProvider({ [field]: draft.trim() })
    setDraft(null)
  }

  return (
    <GroupedInsetListCell label={label} leftClassName="flex-none" rightClassName="flex-1">
      <PlainTextField
        className="w-full flex-1 text-right"
        value={draft ?? provider[field]}
        placeholder={placeholder}
        autoCapitalize="none"
        autoCorrect={false}
        inputMode={field === "baseURL" ? "url" : "text"}
        secureTextEntry={secure}
        onChangeText={setDraft}
        onBlur={commit}
        onSubmitEditing={commit}
      />
    </GroupedInsetListCell>
  )
}

export const CustomAIProviderScreen: NavigationControllerView = () => {
  const { t } = useTranslation("settings")
  const provider = useGeneralSettingKey("customAIProvider")
  const [isChecking, setIsChecking] = useState(false)
  const isIncomplete = provider.enabled && !isCustomAIProviderReady(provider)

  const handleCheck = async () => {
    setIsChecking(true)
    try {
      const { sample, latencyMs } = await checkCustomAIProvider(
        getGeneralSettings().customAIProvider,
        getActionLanguage() as SupportedActionLanguage,
      )
      toast.success(
        `${t("general.custom_ai_provider.check_success", {
          seconds: (latencyMs / 1000).toFixed(1),
        })}\n${sample}`,
      )
    } catch (error) {
      toast.error(`${t("general.custom_ai_provider.check_failed")}: ${(error as Error).message}`)
    } finally {
      setIsChecking(false)
    }
  }

  return (
    <SafeNavigationScrollView
      className="bg-system-grouped-background"
      Header={<NavigationBlurEffectHeaderView title={t("general.custom_ai_provider.label")} />}
    >
      <GroupedInsetListSectionHeader
        label={t("general.custom_ai_provider.label")}
        marginSize="small"
      />
      <GroupedInsetListCard>
        <GroupedInsetListCell
          label={t("general.custom_ai_provider.label")}
          description={t("general.custom_ai_provider.description")}
        >
          <Switch
            size="sm"
            value={provider.enabled}
            onValueChange={(enabled) => saveProvider({ enabled })}
          />
        </GroupedInsetListCell>
      </GroupedInsetListCard>

      {provider.enabled && (
        <>
          <GroupedInsetListSectionHeader label={t("general.custom_ai_provider.base_url")} />
          <GroupedInsetListCard>
            <ProviderTextCell
              label={t("general.custom_ai_provider.base_url")}
              field="baseURL"
              placeholder="https://api.openai.com/v1"
            />
            <ProviderTextCell
              label={t("general.custom_ai_provider.api_key")}
              field="apiKey"
              placeholder="sk-..."
              secure
            />
            <ProviderTextCell
              label={t("general.custom_ai_provider.model")}
              field="model"
              placeholder="gpt-4o-mini"
            />
          </GroupedInsetListCard>

          <View className="mx-6 mt-2 gap-1">
            <Text className="text-xs text-secondary-label">
              {t("general.custom_ai_provider.privacy")}
            </Text>
            {isIncomplete && (
              <Text className="text-xs text-red">{t("general.custom_ai_provider.incomplete")}</Text>
            )}
          </View>

          <GroupedInsetListSectionHeader label="" />
          <GroupedInsetListCard>
            <GroupedInsetButtonCell
              label={t("general.custom_ai_provider.check")}
              disabled={isChecking || !isCustomAIProviderReady(provider)}
              onPress={handleCheck}
            />
          </GroupedInsetListCard>
        </>
      )}
    </SafeNavigationScrollView>
  )
}
