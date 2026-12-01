import { MantineProvider } from "@mantine/core";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import QuickSettingsMenu, { type QuickSettingsItem } from "./QuickSettingsMenu";

function renderItem(name: string, control: ReactNode, closeOnAction = false) {
  return { id: name, control, closeOnAction } satisfies QuickSettingsItem;
}

function renderMenu(items: QuickSettingsItem[]) {
  render(
    // env="test" renders the panel without its transition, so it is in the
    // DOM the moment it opens.
    <MantineProvider env="test">
      <QuickSettingsMenu items={items} />
    </MantineProvider>,
  );
  return screen.getByRole("button", { name: "Quick settings" });
}

/**
 * The panel stays mounted while it is hidden, so an option can open a drawer
 * of its own without losing it. Hidden options are still in the document.
 */
function option(name: string) {
  return screen.getByRole("button", { name, hidden: true });
}

describe("QuickSettingsMenu", () => {
  it("shows the options only between two presses of the button", async () => {
    const user = userEvent.setup();
    const toggle = renderMenu([
      renderItem("history", <button type="button">Open history</button>),
    ]);

    expect(option("Open history")).not.toBeVisible();
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    await user.click(toggle);
    expect(option("Open history")).toBeVisible();
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    await user.click(toggle);
    expect(option("Open history")).not.toBeVisible();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("steps aside when an option opens a surface of its own", async () => {
    const user = userEvent.setup();
    const toggle = renderMenu([
      renderItem("history", <button type="button">Open history</button>, true),
    ]);

    await user.click(toggle);
    await user.click(option("Open history"));

    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("leaves the panel open when an option only sets something", async () => {
    const user = userEvent.setup();
    const toggle = renderMenu([
      renderItem("time-range", <button type="button">Anytime</button>),
    ]);

    await user.click(toggle);
    await user.click(option("Anytime"));

    expect(toggle).toHaveAttribute("aria-expanded", "true");
  });
});
