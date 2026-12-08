import {
  ActionIcon,
  Button,
  Center,
  Group,
  HoverCard,
  Stack,
  Tooltip,
} from "@mantine/core";
import { repository } from "@root/package.json";
import { IconBrandGithub, IconMenu2 } from "@tabler/icons-react";
import prettyMilliseconds from "pretty-ms";
import { lazy, Suspense, useState } from "react";

import DropdownPanel, {
  type DropdownPanelItem,
} from "@/components/DropdownPanel";
import { appName, appVersion } from "@/modules/appInfo";
import type { SearchEntry } from "@/modules/history";
import { addLogEntry } from "@/modules/logEntries";

import { type MenuSection, menuSectionTitles } from "./MenuDrawers";

const MenuDrawers = lazy(() => import("./MenuDrawers"));

/**
 * The menu's items, in the order they are listed. Each one opens a surface of
 * its own, so the panel steps aside when one is used.
 */
const menuSections: MenuSection[] = [
  "aiSettings",
  "interfaceSettings",
  "voiceSettings",
  "searchHistory",
  "appData",
  "appLogs",
];

interface MenuButtonProps {
  /** Restores a search picked in the history drawer, as the search field does. */
  onSearchSelect?: (entry: SearchEntry) => void;
}

export default function MenuButton({ onSearchSelect }: MenuButtonProps = {}) {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  /**
   * Which surface is open, and whether it is open. The last one stays mounted
   * while it closes, so the drawer slides out instead of vanishing.
   */
  const [surface, setSurface] = useState<{
    section: MenuSection;
    opened: boolean;
  } | null>(null);

  const changeMenu = (next: boolean) => {
    setIsMenuOpen(next);
    addLogEntry(next ? "User opened the menu" : "User closed the menu");
  };

  const openSection = (section: MenuSection) => {
    setSurface({ section, opened: true });
    addLogEntry(`User opened ${menuSectionTitles[section].toLowerCase()}`);
  };

  const closeSection = () => {
    setSurface((prev) => (prev ? { ...prev, opened: false } : prev));
    if (surface)
      addLogEntry(
        `User closed ${menuSectionTitles[surface.section].toLowerCase()}`,
      );
  };

  const items: DropdownPanelItem[] = menuSections.map((id) => ({
    id,
    closeOnAction: true,
    control: (
      <Button size="xs" variant="default" onClick={() => openSection(id)}>
        {menuSectionTitles[id]}
      </Button>
    ),
  }));

  return (
    <>
      <DropdownPanel
        opened={isMenuOpen}
        onChange={changeMenu}
        trigger={
          <Tooltip label="Menu" withArrow position="top">
            <ActionIcon
              // The same square as the search parameters button at the other
              // end of the row, so the Search button stays centered between
              // them.
              size={30}
              variant="default"
              aria-label="Menu"
              onClick={() => changeMenu(!isMenuOpen)}
            >
              <IconMenu2 size={16} />
            </ActionIcon>
          </Tooltip>
        }
        items={items}
        footer={<MenuFooter />}
      />
      {surface && (
        <Suspense fallback={null}>
          <MenuDrawers
            section={surface.section}
            opened={surface.opened}
            onClose={closeSection}
            onSearchSelect={onSearchSelect}
          />
        </Suspense>
      )}
    </>
  );
}

/**
 * The app's own name, version and source link, which used to head the menu
 * drawer. They stay in the panel, where the menu is opened.
 */
function MenuFooter() {
  return (
    <Group gap="xs" justify="center">
      <ActionIcon
        size="sm"
        variant="subtle"
        component="a"
        color="var(--mantine-color-text)"
        href={repository.url}
        target="_blank"
        aria-label="View source code on GitHub"
        onClick={() => addLogEntry("User clicked the GitHub link")}
      >
        <IconBrandGithub size={16} />
      </ActionIcon>
      <HoverCard shadow="md" withArrow>
        <HoverCard.Target>
          <Center style={{ cursor: "default" }}>{appName}</Center>
        </HoverCard.Target>
        <HoverCard.Dropdown>
          <Stack gap="xs">
            <Center>{`v${appVersion}`}</Center>
            <Center>
              Released{" "}
              {prettyMilliseconds(
                Date.now() - new Date(VITE_BUILD_DATE_TIME).getTime(),
                {
                  compact: true,
                  verbose: true,
                },
              )}{" "}
              ago
            </Center>
          </Stack>
        </HoverCard.Dropdown>
      </HoverCard>
    </Group>
  );
}
