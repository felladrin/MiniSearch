import { Box, Divider, Popover, Stack } from "@mantine/core";
import type { ReactNode } from "react";

/**
 * One option of a dropdown panel: the control that sets it, and nothing else.
 * A new option is one more entry in the caller's list, which is what keeps the
 * surfaces around it small. A control that needs a name of its own brings it
 * along.
 */
export interface DropdownPanelItem {
  id: string;
  control: ReactNode;
  /**
   * Closes the panel when the option is used, for a control that opens a
   * surface of its own, which the panel would otherwise be left sitting over.
   */
  closeOnAction?: boolean;
}

/**
 * The dropdown panel the search bar's search settings and the menu both open.
 * The caller owns the open state, the trigger and the logging, so the two can
 * name themselves their own way; everything about the panel itself lives here.
 */
export default function DropdownPanel({
  opened,
  onChange,
  trigger,
  items,
  footer,
  width,
}: {
  opened: boolean;
  onChange: (opened: boolean) => void;
  trigger: ReactNode;
  items: DropdownPanelItem[];
  footer?: ReactNode;
  width?: number;
}) {
  return (
    <Popover
      opened={opened}
      onChange={onChange}
      offset={8}
      withArrow
      // The panel stays mounted while hidden, because an option can open a
      // surface of its own: a drawer is portaled out of here, but the panel
      // unmounting would drop whatever the option rendered along with it.
      keepMounted
      keepMountedMode="display-none"
    >
      <Popover.Target>{trigger}</Popover.Target>
      <Popover.Dropdown style={width ? { width } : undefined}>
        <Stack gap="xs">
          {items.map((item) => (
            <Box
              key={item.id}
              // Grid so a control without a width of its own fills the panel,
              // which keeps the options the same width.
              style={{ display: "grid" }}
              onClick={item.closeOnAction ? () => onChange(false) : undefined}
            >
              {item.control}
            </Box>
          ))}
          {footer && (
            <>
              <Divider />
              {footer}
            </>
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
