import { Box, Drawer, type DrawerProps, ScrollArea } from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import { lazy, type ReactNode } from "react";

import type { SearchEntry } from "@/modules/history";

import AISettingsForm from "./AISettings/AISettingsForm";
import AppDataDrawer from "./AppDataDrawer";
import InterfaceSettingsForm from "./InterfaceSettingsForm";
import VoiceSettingsForm from "./VoiceSettingsForm";

const HistoryDrawer = lazy(
  () => import("@/components/Search/History/HistoryDrawer"),
);
const LogsModal = lazy(() => import("@/components/Logs/LogsModal"));

/** The sections of the menu that open a drawer of settings. */
export type MenuSection =
  | "aiSettings"
  | "interfaceSettings"
  | "voiceSettings"
  | "searchHistory"
  | "appData"
  | "appLogs";

/** The section's name as the menu item and the drawer's title both read it. */
export const menuSectionTitles: Record<MenuSection, string> = {
  aiSettings: "AI Settings",
  interfaceSettings: "Interface Settings",
  voiceSettings: "Voice Settings",
  searchHistory: "Search History",
  appData: "App Data",
  appLogs: "App Logs",
};

const settingsForms: Partial<Record<MenuSection, ReactNode>> = {
  aiSettings: <AISettingsForm />,
  interfaceSettings: <InterfaceSettingsForm />,
  voiceSettings: <VoiceSettingsForm />,
};

/**
 * The surface a menu item opens. One component, so the menu button lazy-loads
 * a single chunk for all six, the way it used to load the one menu drawer.
 */
export default function MenuDrawers({
  section,
  opened,
  onClose,
  onSearchSelect,
}: {
  section: MenuSection;
  opened: boolean;
  onClose: () => void;
  onSearchSelect?: (entry: SearchEntry) => void;
}) {
  const form = settingsForms[section];

  if (form)
    return (
      <SettingsDrawer
        title={menuSectionTitles[section]}
        opened={opened}
        onClose={onClose}
      >
        {form}
      </SettingsDrawer>
    );

  if (section === "searchHistory")
    return (
      <HistoryDrawer
        opened={opened}
        onClose={onClose}
        onSearchSelect={(entry) => {
          onSearchSelect?.(entry);
          onClose();
        }}
      />
    );

  if (section === "appData")
    return <AppDataDrawer opened={opened} onClose={onClose} />;

  // The menu button logs the close, as it does for every item.
  return <LogsModal opened={opened} onClose={onClose} />;
}

function SettingsDrawer({
  title,
  opened,
  onClose,
  children,
}: {
  title: string;
  opened: boolean;
  onClose: () => void;
} & Pick<DrawerProps, "children">) {
  const shouldReduceMotion = useReducedMotion();

  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      position="right"
      size="md"
      title={title}
      transitionProps={{
        transition: "slide-left",
        duration: shouldReduceMotion ? 0 : 250,
        timingFunction: "ease-out",
      }}
    >
      <ScrollArea>
        <Box p="md">{children}</Box>
      </ScrollArea>
    </Drawer>
  );
}
