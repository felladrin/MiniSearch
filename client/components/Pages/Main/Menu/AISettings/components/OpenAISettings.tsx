import { Group, NumberInput, Select, Text, TextInput } from "@mantine/core";
import type { UseFormReturnType } from "@mantine/form";
import { IconInfoCircle } from "@tabler/icons-react";

import { defaultSettings } from "@/modules/settings";

import type { ModelOption } from "../types";

interface OpenAISettingsProps {
  form: UseFormReturnType<
    Pick<
      typeof defaultSettings,
      | "openAiApiBaseUrl"
      | "openAiApiKey"
      | "openAiApiModel"
      | "openAiContextLength"
    >
  >;
  openAiModels: ModelOption[];
  useTextInput: boolean;
}

/** OpenAI-compatible API settings: base URL, key, model, and context length. */
export const OpenAISettings = ({
  form,
  openAiModels,
  useTextInput,
}: OpenAISettingsProps) => (
  <>
    <TextInput
      {...form.getInputProps("openAiApiBaseUrl")}
      label="API Base URL"
      placeholder="http://localhost:11434/v1"
      required
    />
    <Group gap="xs">
      <IconInfoCircle size={16} />
      <Text size="xs" c="dimmed" flex={1}>
        You may need to add{" "}
        <em>{`${self.location.protocol}//${self.location.hostname}`}</em> to the
        list of allowed network origins in your API server settings.
      </Text>
    </Group>
    <TextInput
      {...form.getInputProps("openAiApiKey")}
      label="API Key"
      type="password"
      description="Optional, as local API servers usually do not require it."
    />
    {useTextInput ? (
      <TextInput
        {...form.getInputProps("openAiApiModel")}
        label="API Model"
        description="Enter the model identifier"
      />
    ) : (
      <Select
        {...form.getInputProps("openAiApiModel")}
        label="API Model"
        data={openAiModels}
        description="Optional, as some API servers don't provide a model list."
        allowDeselect={false}
        disabled={openAiModels.length === 0}
        searchable
        clearable
      />
    )}
    <NumberInput
      label="Context Length"
      description={`Maximum number of tokens the model can consider. Defaults to ${defaultSettings.openAiContextLength}.`}
      defaultValue={defaultSettings.openAiContextLength}
      {...form.getInputProps("openAiContextLength")}
      step={1024}
      min={512}
    />
  </>
);
