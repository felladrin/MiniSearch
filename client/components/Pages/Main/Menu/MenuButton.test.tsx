import { MantineProvider } from "@mantine/core";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { addLogEntry } from "@/modules/logEntries";

import MenuButton from "./MenuButton";

vi.mock("@/modules/logEntries", () => ({
  addLogEntry: vi.fn(),
}));

let drawerProps: { section: string; onClose: () => void } | null = null;

vi.mock("./MenuDrawers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./MenuDrawers")>();
  return {
    ...actual,
    default: function MenuDrawersStub(props: {
      section: keyof typeof actual.menuSectionTitles;
      opened: boolean;
      onClose: () => void;
    }) {
      drawerProps = props;
      return props.opened ? <div>menu-section-open</div> : null;
    },
  };
});

function renderMenuButton() {
  // env="test" renders the panel without its transition, so it is in the DOM
  // the moment it opens.
  return render(
    <MantineProvider env="test">
      <MenuButton />
    </MantineProvider>,
  );
}

const menuButton = () => screen.getByRole("button", { name: "Menu" });

/** The items are in the document while the panel is hidden. */
const item = (name: string) =>
  screen.getByRole("button", { name, hidden: true });

describe("MenuButton", () => {
  beforeEach(() => {
    vi.mocked(addLogEntry).mockClear();
    drawerProps = null;
  });

  it("lists the menu's sections in order", async () => {
    const user = userEvent.setup();
    renderMenuButton();
    await user.click(menuButton());

    expect(
      screen
        .getAllByRole("button")
        .map((button) => button.textContent)
        // The menu trigger is an icon now, so its text is empty.
        .filter((text) => text !== null && text !== ""),
    ).toEqual([
      "AI Settings",
      "Interface Settings",
      "Voice Settings",
      "Search History",
      "App Data",
      "App Logs",
    ]);
  });

  it("opens the surface of the item that was picked", async () => {
    const user = userEvent.setup();
    renderMenuButton();

    expect(drawerProps).toBeNull();

    await user.click(menuButton());
    await user.click(item("App Data"));

    expect(drawerProps?.section).toBe("appData");
    expect(await screen.findByText("menu-section-open")).toBeVisible();
    expect(addLogEntry).toHaveBeenCalledWith("User opened the menu");
    expect(addLogEntry).toHaveBeenCalledWith("User opened app data");
  });

  it("steps aside when an item is picked", async () => {
    const user = userEvent.setup();
    renderMenuButton();

    await user.click(menuButton());
    await user.click(item("Search History"));

    // The trigger is an icon inside a Tooltip, which drops the aria-expanded
    // the popover would set, so the closed state is read from the panel.
    expect(item("Search History")).not.toBeVisible();
  });

  it("closes the surface again from the item that opened it", async () => {
    const user = userEvent.setup();
    renderMenuButton();

    await user.click(menuButton());
    await user.click(item("App Logs"));
    await act(async () => drawerProps?.onClose());

    expect(screen.queryByText("menu-section-open")).not.toBeInTheDocument();
  });

  it("keeps the app name and the source link in the panel", async () => {
    const user = userEvent.setup();
    renderMenuButton();
    await user.click(menuButton());

    expect(screen.getByRole("link", { name: /GitHub/i })).toHaveAttribute(
      "href",
      "https://github.com/felladrin/MiniSearch",
    );
    expect(screen.getByText("MiniSearch")).toBeVisible();
  });
});
