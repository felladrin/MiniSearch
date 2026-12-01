import { ActionIcon, Box, Popover, Stack, Tooltip } from "@mantine/core";
import { IconAdjustmentsHorizontal } from "@tabler/icons-react";
import { type ReactNode, useCallback, useState } from "react";
import { addLogEntry } from "@/modules/logEntries";

/**
 * One option of the quick settings panel: the control that sets it, and
 * nothing else. A new option is one more entry in the caller's list, which is
 * what keeps the search bar down to its two main buttons. A control that needs
 * a name of its own brings it along.
 */
export interface QuickSettingsItem {
  id: string;
  control: ReactNode;
  /**
   * Closes the panel when the option is used, for a control that opens a
   * surface of its own, which the panel would otherwise be left sitting over.
   */
  closeOnAction?: boolean;
}

export default function QuickSettingsMenu({
  items,
}: {
  items: QuickSettingsItem[];
}) {
  const [opened, setOpened] = useState(false);

  // The single place the panel changes state: the button, a click outside and
  // Escape all come through here, so all three are logged the same way.
  const change = useCallback((next: boolean) => {
    setOpened(next);
    addLogEntry(
      next ? "User opened quick settings" : "User closed quick settings",
    );
  }, []);

  return (
    <Popover
      opened={opened}
      onChange={change}
      offset={8}
      withArrow
      // The panel stays mounted while hidden, because an option can open a
      // surface of its own: the history drawer is rendered by a control in
      // here, and unmounting the panel would take the drawer down with it the
      // moment it opened.
      keepMounted
      keepMountedMode="display-none"
    >
      <Tooltip label="Quick settings" withArrow position="top">
        <Popover.Target>
          <ActionIcon
            // A square as tall as the size="xs" buttons it sits beside, so the
            // row reads as one row of controls.
            size={30}
            // Filled rather than outlined while open: the button is the only
            // sign the panel is up, and a color swap alone is invisible in the
            // dark scheme.
            variant={opened ? "light" : "default"}
            color={opened ? "blue" : undefined}
            aria-label="Quick settings"
            data-quick-settings-open={opened}
            onClick={() => change(!opened)}
          >
            <IconAdjustmentsHorizontal size={16} />
          </ActionIcon>
        </Popover.Target>
      </Tooltip>
      <Popover.Dropdown>
        <Stack gap="xs">
          {items.map((item) => (
            <Box
              key={item.id}
              // Grid so a control without a width of its own fills the panel,
              // which keeps the options the same width.
              style={{ display: "grid" }}
              onClick={item.closeOnAction ? () => change(false) : undefined}
            >
              {item.control}
            </Box>
          ))}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
