import { MantineProvider } from "@mantine/core";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { usePubSub } from "create-pubsub/react";

import { useSearchHistory } from "@/hooks/useSearchHistory";
import type { SearchEntry } from "@/modules/history";

import HistoryDrawer from "./HistoryDrawer";

vi.mock("create-pubsub/react", () => ({
  usePubSub: vi.fn(),
}));

vi.mock("@/hooks/useSearchHistory", () => ({
  useSearchHistory: vi.fn(),
}));

vi.mock("@/components/Settings/HistorySettings", () => ({
  default: function HistorySettingsStub() {
    return <div>history-settings</div>;
  },
}));

vi.mock("@/components/Analytics/SearchStats", () => ({
  default: function SearchStatsStub() {
    return <div>stats</div>;
  },
}));

function mockSettings(enableHistory: boolean) {
  vi.mocked(usePubSub).mockReturnValue([{ enableHistory }, vi.fn()]);
}

const renderDrawer = (
  onSearchSelect: (entry: SearchEntry) => void = vi.fn(),
  opened = true,
) => {
  return render(
    <MantineProvider>
      <HistoryDrawer
        opened={opened}
        onClose={vi.fn()}
        onSearchSelect={onSearchSelect}
      />
    </MantineProvider>,
  );
};

const makeEntry = (id: number, query: string, pinned = false): SearchEntry => ({
  id,
  query,
  timestamp: Date.now(),
  pinned,
});

type SearchHistoryOverrides = {
  filteredSearches?: SearchEntry[];
  groupedSearches?: Record<string, SearchEntry[]>;
  togglePin?: (searchId: number) => Promise<void>;
  deleteEntry?: (searchId: number) => Promise<void>;
  searchHistory?: (query: string) => void;
};

/** The hook mock has to return the full shape the real hook returns. */
const mockHistory = (overrides: SearchHistoryOverrides = {}) => {
  const noop = vi.fn(async (): Promise<void> => {});
  vi.mocked(useSearchHistory).mockReturnValue({
    recentSearches: [],
    llmResponseCount: 0,
    chatMessageCount: 0,
    filteredSearches: overrides.filteredSearches ?? [],
    groupedSearches: overrides.groupedSearches ?? {},
    isLoading: false,
    error: null,
    currentPage: 0,
    totalPages: 0,
    hasNextPage: false,
    hasPreviousPage: false,
    retryLastOperation: noop,
    clearError: vi.fn(),
    searchHistory: overrides.searchHistory ?? vi.fn(),
    addToHistory: noop,
    togglePin: overrides.togglePin ?? noop,
    deleteEntry: overrides.deleteEntry ?? noop,
    clearAll: noop,
    refreshHistory: noop,
    nextPage: vi.fn(),
    previousPage: vi.fn(),
    goToPage: vi.fn(),
  });
};

/**
 * Renders the drawer with one stored search and returns the select spy, the
 * delete spy, the entry, and the user for the click that follows.
 */
function drawerWithOneEntry() {
  const onSearchSelect = vi.fn();
  const deleteEntry = vi.fn();
  const entry = makeEntry(1, "quantum tunneling");
  mockHistory({ filteredSearches: [entry], deleteEntry });

  const user = userEvent.setup();
  renderDrawer(onSearchSelect);
  return { user, onSearchSelect, deleteEntry, entry };
}

/**
 * Renders the drawer with two stored searches and returns the delete spy,
 * the user, and the entry card elements in render order for scoped queries.
 */
function drawerWithTwoEntries() {
  const deleteEntry = vi.fn();
  const entries = [makeEntry(1, "quantum tunneling"), makeEntry(2, "mochi")];
  mockHistory({ filteredSearches: entries, deleteEntry });

  const user = userEvent.setup();
  renderDrawer();
  return {
    user,
    deleteEntry,
    cards: screen.getAllByTestId("history-entry-card"),
  };
}

describe("HistoryDrawer component", () => {
  beforeEach(() => {
    mockSettings(true);
    mockHistory({});
  });

  it("shows the disabled message when history is off", async () => {
    mockSettings(false);
    renderDrawer();
    expect(await screen.findByText("Search history is disabled")).toBeVisible();
  });

  it("carries the history settings in their own tab", async () => {
    const user = userEvent.setup();
    renderDrawer();
    await screen.findByText("No search history yet");

    expect(screen.getByText("history-settings")).not.toBeVisible();

    await user.click(screen.getByRole("tab", { name: "Settings" }));

    expect(screen.getByText("history-settings")).toBeVisible();
  });

  it("offers the history settings while history is off, to turn it back on", async () => {
    mockSettings(false);
    renderDrawer();

    expect(await screen.findByText("Search history is disabled")).toBeVisible();
    expect(screen.getByText("history-settings")).toBeVisible();
  });

  it("asks for every pinned search, not only the recent ones", () => {
    renderDrawer();
    expect(useSearchHistory).toHaveBeenCalledWith(
      expect.objectContaining({ includeAllPinned: true }),
    );
  });

  it("shows the empty state when there is no history", async () => {
    renderDrawer();
    expect(await screen.findByText("No search history yet")).toBeVisible();
  });

  it("renders the seeded search entries", async () => {
    mockHistory({
      filteredSearches: [
        makeEntry(1, "quantum tunneling"),
        makeEntry(2, "sourdough starter"),
      ],
    });

    renderDrawer();
    expect(await screen.findByText("quantum tunneling")).toBeVisible();
    expect(screen.getByText("sourdough starter")).toBeVisible();
  });

  it("passes typed filter text to the history hook", async () => {
    const searchHistory = vi.fn();
    mockHistory({ searchHistory });

    const user = userEvent.setup();
    renderDrawer();
    const filterInput = await screen.findByPlaceholderText("Filter history...");
    await user.type(filterInput, "quantum");

    await waitFor(() => expect(searchHistory).toHaveBeenCalledWith("quantum"));
  });

  it("shows the no-matches message when a filter has no results", async () => {
    const user = userEvent.setup();
    renderDrawer();
    const filterInput = await screen.findByPlaceholderText("Filter history...");
    await user.type(filterInput, "quantum");

    expect(await screen.findByText("No matching searches found")).toBeVisible();
  });

  it("selects an entry when its card is clicked", async () => {
    const { user, onSearchSelect, entry } = drawerWithOneEntry();
    await user.click(await screen.findByText("quantum tunneling"));

    expect(onSearchSelect).toHaveBeenCalledWith(entry);
  });

  it("selects an entry once when its query is clicked", async () => {
    const { user, onSearchSelect, entry } = drawerWithOneEntry();
    await user.click(
      await screen.findByRole("button", { name: /quantum tunneling/ }),
    );

    expect(onSearchSelect).toHaveBeenCalledTimes(1);
    expect(onSearchSelect).toHaveBeenCalledWith(entry);
  });

  it("selects an entry from the keyboard", async () => {
    const { user, onSearchSelect, entry } = drawerWithOneEntry();
    const queryButton = await screen.findByRole("button", {
      name: /quantum tunneling/,
    });

    for (let i = 0; i < 10 && document.activeElement !== queryButton; i++) {
      await user.tab();
    }
    expect(queryButton).toHaveFocus();

    await user.keyboard("{Enter}");
    await user.keyboard(" ");

    expect(onSearchSelect).toHaveBeenCalledTimes(2);
    expect(onSearchSelect).toHaveBeenCalledWith(entry);
  });

  it("pins an entry without selecting it", async () => {
    const onSearchSelect = vi.fn();
    const entry = makeEntry(1, "quantum tunneling");
    const togglePin = vi.fn();
    mockHistory({ filteredSearches: [entry], togglePin });

    const user = userEvent.setup();
    renderDrawer(onSearchSelect);
    await screen.findByText("quantum tunneling");
    const pinButton = screen.getByRole("button", { name: "Pin search" });

    await user.click(pinButton);

    expect(togglePin).toHaveBeenCalledWith(1);
    expect(onSearchSelect).not.toHaveBeenCalled();
  });

  it("deletes an entry only after a confirming second click", async () => {
    const onSearchSelect = vi.fn();
    const entry = makeEntry(1, "quantum tunneling");
    const deleteEntry = vi.fn();
    mockHistory({ filteredSearches: [entry], deleteEntry });

    const user = userEvent.setup();
    renderDrawer(onSearchSelect);
    await screen.findByText("quantum tunneling");
    const deleteButton = screen.getByRole("button", { name: "Delete search" });

    await user.click(deleteButton);
    expect(deleteEntry).not.toHaveBeenCalled();
    // The delete button sits inside the selectable card. Without stopPropagation
    // every delete click would also run the entry as a search.
    expect(onSearchSelect).not.toHaveBeenCalled();

    const confirmButton = screen.getByRole("button", {
      name: "Click again to confirm delete",
    });
    await user.click(confirmButton);
    expect(deleteEntry).toHaveBeenCalledWith(1);
    expect(onSearchSelect).not.toHaveBeenCalled();
  });

  it("cancels the pending delete when the pointer leaves the button", async () => {
    const { user, deleteEntry } = drawerWithOneEntry();
    await screen.findByText("quantum tunneling");

    await user.hover(screen.getByRole("button", { name: "Delete search" }));
    await user.click(screen.getByRole("button", { name: "Delete search" }));
    const armed = screen.getByRole("button", {
      name: "Click again to confirm delete",
    });
    expect(deleteEntry).not.toHaveBeenCalled();

    await user.unhover(armed);

    // Leaving reverts the button, so a later click arms the confirm again
    // instead of deleting on the first press.
    expect(
      screen.getByRole("button", { name: "Delete search" }),
    ).toBeInTheDocument();
    expect(deleteEntry).not.toHaveBeenCalled();

    await user.hover(screen.getByRole("button", { name: "Delete search" }));
    await user.click(screen.getByRole("button", { name: "Delete search" }));
    expect(deleteEntry).not.toHaveBeenCalled();
  });

  it("deletes on two consecutive activations of the same button", async () => {
    const { user, deleteEntry } = drawerWithOneEntry();
    await screen.findByText("quantum tunneling");

    await user.click(screen.getByRole("button", { name: "Delete search" }));
    expect(deleteEntry).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("button", { name: "Click again to confirm delete" }),
    );
    expect(deleteEntry).toHaveBeenCalledTimes(1);
    expect(deleteEntry).toHaveBeenCalledWith(1);
  });

  it("cancels the pending delete when focus leaves the button", async () => {
    const { user, deleteEntry, cards } = drawerWithTwoEntries();
    await screen.findByText("quantum tunneling");

    // Two entries so the assertions scope to one card, with Tab landing on
    // the other entry's button; Mantine traps focus in the drawer, so Tab
    // cannot leave it either way.
    const armedCard = cards[0];
    const deleteButton = within(armedCard).getByRole("button", {
      name: "Delete search",
    });
    deleteButton.focus();
    await user.keyboard("{Enter}");
    within(armedCard).getByRole("button", {
      name: "Click again to confirm delete",
    });
    expect(deleteEntry).not.toHaveBeenCalled();

    await user.tab();
    expect(document.activeElement).not.toBe(deleteButton);

    // Leaving the button with the keyboard reverts it, the same way moving
    // the pointer away does, so a later activation cannot confirm the
    // earlier request.
    within(armedCard).getByRole("button", { name: "Delete search" });
    expect(deleteEntry).not.toHaveBeenCalled();
  });

  it("starts a fresh confirmation when focus returns and Enter is pressed", async () => {
    const { user, deleteEntry } = drawerWithOneEntry();
    await screen.findByText("quantum tunneling");

    const deleteButton = screen.getByRole("button", { name: "Delete search" });
    deleteButton.focus();
    await user.keyboard("{Enter}");
    screen.getByRole("button", { name: "Click again to confirm delete" });

    await user.tab();
    screen.getByRole("button", { name: "Delete search" });

    // The issue's exact scenario: back on the same button, one Enter must
    // ask for confirmation again instead of confirming the request made
    // before focus left.
    deleteButton.focus();
    await user.keyboard("{Enter}");

    expect(
      screen.getByRole("button", { name: "Click again to confirm delete" }),
    ).toBeInTheDocument();
    expect(deleteEntry).not.toHaveBeenCalled();
  });

  it("keeps the armed entry armed when the pointer leaves another button", async () => {
    const { user, deleteEntry, cards } = drawerWithTwoEntries();
    await screen.findByText("quantum tunneling");

    const armedButton = within(cards[0]).getByRole("button", {
      name: "Delete search",
    });
    armedButton.focus();
    await user.keyboard("{Enter}");
    within(cards[0]).getByRole("button", {
      name: "Click again to confirm delete",
    });

    // The pointer never touched the armed button and focus stays on it, so
    // the other button's leave must not cancel its pending delete.
    const otherButton = within(cards[1]).getByRole("button", {
      name: "Delete search",
    });
    await user.hover(otherButton);
    await user.unhover(otherButton);
    expect(document.activeElement).toBe(armedButton);

    within(cards[0]).getByRole("button", {
      name: "Click again to confirm delete",
    });
    expect(deleteEntry).not.toHaveBeenCalled();
  });

  it("cancels the pending delete when the drawer closes", async () => {
    const deleteEntry = vi.fn();
    mockHistory({
      filteredSearches: [makeEntry(1, "quantum tunneling")],
      deleteEntry,
    });

    const user = userEvent.setup();
    const { rerender } = renderDrawer();
    await screen.findByText("quantum tunneling");

    await user.click(screen.getByRole("button", { name: "Delete search" }));
    screen.getByRole("button", { name: "Click again to confirm delete" });
    expect(deleteEntry).not.toHaveBeenCalled();

    rerender(
      <MantineProvider>
        <HistoryDrawer opened={false} onClose={vi.fn()} />
      </MantineProvider>,
    );
    rerender(
      <MantineProvider>
        <HistoryDrawer opened onClose={vi.fn()} />
      </MantineProvider>,
    );

    // Reopening shows a disarmed button: one press asks for confirmation
    // instead of deleting the entry requested before the drawer closed.
    expect(
      screen.getByRole("button", { name: "Delete search" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete search" }));
    expect(deleteEntry).not.toHaveBeenCalled();
  });
});
