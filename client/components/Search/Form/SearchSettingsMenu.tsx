import { ActionIcon, Select, Switch, Tooltip } from "@mantine/core";
import { searchLanguageOptions } from "@shared/searchLanguage";
import { searchTimeRangeOptions } from "@shared/searchTimeRange";
import { IconAdjustmentsHorizontal } from "@tabler/icons-react";
import { usePubSub } from "create-pubsub/react";
import { useCallback, useState } from "react";

import DropdownPanel, {
  type DropdownPanelItem,
} from "@/components/DropdownPanel";
import { useSettingsForm } from "@/hooks/useSettingsForm";
import { addLogEntry } from "@/modules/logEntries";
import { settingsPubSub } from "@/modules/pubSub";

const SETTINGS_KEYS = [
  "searchResultsLimit",
  "searchTimeRange",
  "searchLanguage",
  "enableTextSearch",
  "enableImageSearch",
] as const;

/** The steps the results limit takes, as the search settings slider offered. */
const resultsLimitOptions = [5, 10, 15, 20, 25, 30];

/**
 * The search settings panel: everything about a search that is worth changing
 * right before pressing Search. The switches come first, so they are quicker
 * to reach; the selects follow. The selects and the Text results and Image
 * results switches are the five the menu's Search Settings section held, and
 * the AI Response switch is the one the AI settings also show. All are kept to
 * their label, because the panel is a quick stop over the results and not a
 * place to read.
 */
export default function SearchSettingsMenu() {
  const [opened, setOpened] = useState(false);
  const form = useSettingsForm(SETTINGS_KEYS);
  // The AI response shortcut reads and writes the setting directly, so it
  // always shows the state the AI settings form holds, even while that form
  // is mounted elsewhere with its own copy of the values.
  const [settings, setSettings] = usePubSub(settingsPubSub);
  const [, , getSettings] = settingsPubSub;

  // The single place the panel changes state: the button, a click outside and
  // Escape all come through here, so all three are logged the same way.
  const change = useCallback((next: boolean) => {
    setOpened(next);
    addLogEntry(
      next
        ? "User opened the search settings"
        : "User closed the search settings",
    );
  }, []);

  const items: DropdownPanelItem[] = [
    {
      id: "ai-response",
      control: (
        <Switch
          checked={settings.enableAiResponse}
          onChange={(event) =>
            setSettings({
              ...getSettings(),
              enableAiResponse: event.currentTarget.checked,
            })
          }
          size="xs"
          label="AI Response"
          labelPosition="left"
          styles={{ labelWrapper: { width: "100%" } }}
        />
      ),
    },
    {
      id: "text-search",
      control: (
        <Switch
          {...form.getInputProps("enableTextSearch", { type: "checkbox" })}
          size="xs"
          label="Text results"
          labelPosition="left"
          styles={{ labelWrapper: { width: "100%" } }}
        />
      ),
    },
    {
      id: "image-search",
      control: (
        <Switch
          {...form.getInputProps("enableImageSearch", { type: "checkbox" })}
          size="xs"
          label="Image results"
          labelPosition="left"
          styles={{ labelWrapper: { width: "100%" } }}
        />
      ),
    },
    {
      id: "results-limit",
      control: (
        <Select
          {...form.getInputProps("searchResultsLimit")}
          size="xs"
          w="100%"
          label="Results limit"
          data={resultsLimitOptions}
          allowDeselect={false}
          // The option list stays inside the panel's own element: portaled to
          // the document, choosing an option would read as a click outside the
          // panel and close it before the choice lands.
          comboboxProps={{ withinPortal: false }}
        />
      ),
    },
    {
      id: "time-range",
      control: (
        <Select
          {...form.getInputProps("searchTimeRange")}
          size="xs"
          w="100%"
          label="Time range"
          data={searchTimeRangeOptions}
          allowDeselect={false}
          comboboxProps={{ withinPortal: false }}
        />
      ),
    },
    {
      id: "language",
      control: (
        <Select
          {...form.getInputProps("searchLanguage")}
          size="xs"
          w="100%"
          label="Language"
          data={searchLanguageOptions}
          searchable
          allowDeselect={false}
          comboboxProps={{ withinPortal: false }}
        />
      ),
    },
  ];

  return (
    <DropdownPanel
      opened={opened}
      onChange={change}
      width={200}
      trigger={
        <Tooltip label="Search parameters" withArrow position="top">
          <ActionIcon
            // A square as tall as the size="xs" buttons it sits beside, so the
            // row reads as one row of controls.
            size={30}
            // Filled rather than outlined while open: the button is the only
            // sign the panel is up, and a color swap alone is invisible in the
            // dark scheme.
            variant={opened ? "light" : "default"}
            color={opened ? "blue" : undefined}
            aria-label="Search parameters"
            data-search-settings-open={opened}
            onClick={() => change(!opened)}
          >
            <IconAdjustmentsHorizontal size={16} />
          </ActionIcon>
        </Tooltip>
      }
      items={items}
    />
  );
}
