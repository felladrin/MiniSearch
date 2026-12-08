import { Select, TextInput } from "@mantine/core";
import type { UseFormReturnType } from "@mantine/form";

import type { defaultSettings } from "@/modules/settings";
import { aiHordeDefaultApiKey } from "@/modules/textGenerationWithHorde";

import type { HordeUserInfo, ModelOption } from "../types";

interface HordeSettingsProps {
  form: UseFormReturnType<
    Pick<typeof defaultSettings, "hordeApiKey" | "hordeModel">
  >;
  hordeUserInfo: HordeUserInfo | null;
  hordeModels: ModelOption[];
}

/** AI Horde settings: the API key (with the anonymous-mode hint) and an optional model pin. */
export const HordeSettings = ({
  form,
  hordeUserInfo,
  hordeModels,
}: HordeSettingsProps) => (
  <>
    <TextInput
      label="API Key"
      description={
        hordeUserInfo
          ? `Logged in as ${
              hordeUserInfo.username
            } (${hordeUserInfo.kudos.toLocaleString()} kudos)`
          : "By default, it's set to '0000000000', for anonymous access. However, anonymous accounts have the lowest priority when there's too many concurrent requests."
      }
      type="password"
      {...form.getInputProps("hordeApiKey")}
    />
    {form.values.hordeApiKey.length > 0 &&
      form.values.hordeApiKey !== aiHordeDefaultApiKey && (
        <Select
          label="Model"
          description="Optional. When not selected, the request goes to the five most requested models this month, and the first answer wins."
          placeholder="Auto-selected"
          data={hordeModels}
          {...form.getInputProps("hordeModel")}
          searchable
          clearable
        />
      )}
  </>
);
