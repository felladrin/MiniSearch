import { MantineProvider } from "@mantine/core";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { use } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addLogEntry } from "@/modules/logEntries";
import MenuButton from "./MenuButton";

vi.mock("@/modules/logEntries", () => ({
  addLogEntry: vi.fn(),
}));

let drawerProps: { opened: boolean; onClose: () => void } | null = null;

/**
 * The lazy import resolves once per test file, so the drawer stub suspends on
 * a promise each test controls. That is what a cold load looks like to the
 * button: its Suspense fallback shows until the drawer can render.
 */
let drawerReady: Promise<void> | null = null;
let markDrawerReady: () => void = () => {};

vi.mock("./MenuDrawer", () => ({
  default: function MenuDrawerStub(props: {
    opened: boolean;
    onClose: () => void;
  }) {
    if (drawerReady) use(drawerReady);
    drawerProps = props;
    return props.opened ? <div>menu-drawer-open</div> : null;
  },
}));

function renderMenuButton() {
  return render(
    <MantineProvider>
      <MenuButton />
    </MantineProvider>,
  );
}

const menuButton = () => screen.getByRole("button", { name: "Menu" });

/** Renders the button, opens the menu and lets the drawer finish loading. */
async function openLoadedDrawer() {
  const user = userEvent.setup();
  renderMenuButton();
  await user.click(menuButton());
  await act(async () => markDrawerReady());
  await screen.findByText("menu-drawer-open");
  return user;
}

describe("MenuButton", () => {
  beforeEach(() => {
    vi.mocked(addLogEntry).mockClear();
    drawerProps = null;
    drawerReady = new Promise((resolve) => {
      markDrawerReady = resolve;
    });
  });

  it("does not load the drawer before the button is clicked", () => {
    renderMenuButton();

    expect(menuButton()).not.toHaveAttribute("data-loading");
    expect(drawerProps).toBeNull();
  });

  it("shows the button as loading until the drawer has loaded", async () => {
    const user = userEvent.setup();
    renderMenuButton();

    await user.click(menuButton());

    expect(menuButton()).toHaveAttribute("data-loading", "true");
    expect(addLogEntry).toHaveBeenCalledWith("User opened the menu");
    expect(addLogEntry).not.toHaveBeenCalledWith("Menu drawer loaded");

    await act(async () => markDrawerReady());

    expect(await screen.findByText("menu-drawer-open")).toBeVisible();
    expect(menuButton()).not.toHaveAttribute("data-loading");
    expect(addLogEntry).toHaveBeenCalledWith("Menu drawer loaded");
  });

  it("keeps the loaded drawer mounted, closed, after it closes", async () => {
    await openLoadedDrawer();

    act(() => drawerProps?.onClose());

    expect(screen.queryByText("menu-drawer-open")).not.toBeInTheDocument();
    expect(drawerProps?.opened).toBe(false);
    expect(addLogEntry).toHaveBeenCalledWith("User closed the menu");
  });

  it("logs the drawer load only once across reopenings", async () => {
    const user = await openLoadedDrawer();
    act(() => drawerProps?.onClose());

    await user.click(menuButton());

    expect(await screen.findByText("menu-drawer-open")).toBeVisible();
    expect(menuButton()).not.toHaveAttribute("data-loading");
    expect(
      vi
        .mocked(addLogEntry)
        .mock.calls.filter(([message]) => message === "Menu drawer loaded"),
    ).toHaveLength(1);
  });

  // The home page and the results page each mount their own button, so the
  // second one opens a drawer whose code is already loaded and never suspends.
  it("stops loading in a new button once the drawer code is already loaded", async () => {
    await openLoadedDrawer();
    cleanup();
    drawerReady = null;
    const user = userEvent.setup();
    renderMenuButton();

    await user.click(menuButton());

    expect(await screen.findByText("menu-drawer-open")).toBeVisible();
    expect(menuButton()).not.toHaveAttribute("data-loading");
  });
});
