import { Select, Stack, Switch, Text, TextInput } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { usePubSub } from "create-pubsub/react";
import { useEffect, useState } from "react";

import { useSettingsForm } from "@/hooks/useSettingsForm";
import { FALLBACK_CONFIG, getConfig } from "@/modules/config";
import { requestNotificationPermission } from "@/modules/notifications";
import { settingsPubSub } from "@/modules/pubSub";
import { getInferenceTypes } from "@/modules/settings";

import { BrowserSettings } from "./components/BrowserSettings";
import { HordeSettings } from "./components/HordeSettings";
import { OpenAISettings } from "./components/OpenAISettings";
import { SystemPromptInput } from "./components/SystemPromptInput";
import { useHordeModels } from "./hooks/useHordeModels";
import { useHordeUserInfo } from "./hooks/useHordeUserInfo";
import { useOpenAiModels } from "./hooks/useOpenAiModels";

const SETTINGS_KEYS = [
  "enableAiResponse",
  "enableNotificationOnAiComplete",
  "enablePageContentFetch",
  "inferenceType",
  "openAiApiBaseUrl",
  "openAiApiKey",
  "openAiApiModel",
  "openAiContextLength",
  "hordeApiKey",
  "hordeModel",
  "wllamaModelId",
  "cpuThreads",
  "systemPrompt",
  "reasoningStartMarker",
  "reasoningEndMarker",
] as const;

export default function AISettingsForm() {
  const [settings] = usePubSub(settingsPubSub);
  const { openAiModels, useTextInput } = useOpenAiModels(settings);
  const hordeModels = useHordeModels(settings);
  const hordeUserInfo = useHordeUserInfo(settings);
  const [serverConfig, setServerConfig] = useState(FALLBACK_CONFIG);
  const inferenceTypes = getInferenceTypes(serverConfig);

  useEffect(() => {
    void getConfig()
      .catch(() => FALLBACK_CONFIG)
      .then(setServerConfig);
  }, []);

  const form = useSettingsForm(SETTINGS_KEYS);

  const handleNotificationToggle = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const isChecked = event.target.checked;
    if (isChecked) {
      const permission = await requestNotificationPermission();
      if (permission !== "granted") {
        notifications.show({
          title: "Couldn't enable notifications",
          message:
            "Your browser didn't grant permission. Check your notification settings for this site and try again.",
          color: "red",
          position: "top-right",
        });
        return;
      }
    }
    form.setFieldValue("enableNotificationOnAiComplete", isChecked);
  };

  return (
    <Stack gap="md">
      <Switch
        label="AI Response"
        {...form.getInputProps("enableAiResponse", { type: "checkbox" })}
        labelPosition="left"
        description="Enable or disable AI-generated responses to your queries. When disabled, you'll only see web search results."
      />

      {form.values.enableAiResponse && (
        <>
          <Switch
            label="Notify me when AI response is ready"
            {...form.getInputProps("enableNotificationOnAiComplete", {
              type: "checkbox",
            })}
            onChange={handleNotificationToggle}
            labelPosition="left"
            description="Show a browser notification when the AI response is ready. Useful for longer queries that take time to process."
          />

          <Switch
            label="Read Page Content"
            {...form.getInputProps("enablePageContentFetch", {
              type: "checkbox",
            })}
            labelPosition="left"
            description="Ground answers on the actual text of the top results instead of only their search snippets. Note that those pages have to be downloaded, which takes a few extra seconds and tells the sites they were read."
          />

          <Select
            {...form.getInputProps("inferenceType")}
            label="AI Processing Location"
            data={inferenceTypes}
            allowDeselect={false}
          />

          {form.values.inferenceType === "openai" && (
            <OpenAISettings
              form={form}
              openAiModels={openAiModels}
              useTextInput={useTextInput}
            />
          )}

          {form.values.inferenceType === "horde" && (
            <HordeSettings
              form={form}
              hordeUserInfo={hordeUserInfo}
              hordeModels={hordeModels}
            />
          )}

          {form.values.inferenceType === "browser" && (
            <BrowserSettings form={form} />
          )}

          <SystemPromptInput form={form} />

          <Stack gap="xs" mb="md">
            <Text size="sm">Reasoning Section Parsing</Text>
            <Text size="xs" c="dimmed">
              Configure how the AI's reasoning section is parsed in the
              response.
            </Text>
            <Stack gap="xs">
              <TextInput
                {...form.getInputProps("reasoningStartMarker")}
                description="Start Marker, indicating the start of a reasoning section."
              />
              <TextInput
                {...form.getInputProps("reasoningEndMarker")}
                description="End Marker, indicating the end of a reasoning section."
              />
            </Stack>
          </Stack>
        </>
      )}
    </Stack>
  );
}
