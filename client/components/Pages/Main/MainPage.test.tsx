import { MantineProvider } from "@mantine/core";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { usePubSub } from "create-pubsub/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { SearchEntry } from "@/modules/history";
import {
  imageSearchStatePubSub,
  queryPubSub,
  settingsPubSub,
  textGenerationStatePubSub,
  textSearchStatePubSub,
} from "@/modules/pubSub";
import { searchAndRespond } from "@/modules/textGeneration";

vi.mock("create-pubsub/react", () => ({
  usePubSub: vi.fn(),
}));

// Renders what the page hands the field, so the menu button the page passes it
// is in the document here too.
vi.mock("@/components/Search/Form/SearchForm", () => ({
  default: ({ additionalButtons }: { additionalButtons?: ReactNode }) => (
    <div data-testid="search-form">{additionalButtons}</div>
  ),
}));

/** The handler the page hands the menu, which is what restores a search. */
interface MenuButtonProps {
  onSearchSelect?: (entry: SearchEntry) => void;
}

let menuButtonProps: MenuButtonProps | null = null;

/** Read through a function, so the type is not narrowed to the last assignment. */
function lastMenuButtonProps(): MenuButtonProps | null {
  return menuButtonProps;
}

vi.mock("./Menu/MenuButton", () => ({
  default: (props: MenuButtonProps) => {
    menuButtonProps = props;
    return <div data-testid="menu-button" />;
  },
}));

vi.mock("@/components/AiResponse/AiResponseSection", () => ({
  default: () => <div data-testid="ai-response-section" />,
}));

vi.mock("@/components/Search/Results/SearchResultsSection", () => ({
  default: () => <div data-testid="search-results-section" />,
}));

vi.mock("@/components/AiResponse/EnableAiResponsePrompt", () => ({
  default: ({
    onAccept,
    onDecline,
  }: {
    onAccept: () => void;
    onDecline: () => void;
  }) => (
    <div data-testid="enable-ai-response-prompt">
      <button type="button" onClick={onAccept}>
        Accept
      </button>
      <button type="button" onClick={onDecline}>
        Decline
      </button>
    </div>
  ),
}));

vi.mock("@/modules/textGeneration", () => ({
  searchAndRespond: vi.fn(),
}));

interface PageState {
  query: string;
  textSearchState: string;
  imageSearchState: string;
  textGenerationState: string;
  settings: { showEnableAiResponsePrompt: boolean };
}

function createPageState(overrides: Partial<PageState> = {}): PageState {
  return {
    query: "",
    textSearchState: "idle",
    imageSearchState: "idle",
    textGenerationState: "idle",
    settings: { showEnableAiResponsePrompt: false },
    ...overrides,
  };
}

function mockPageState(state: PageState) {
  const updateQuery = vi.fn();
  const setSettings = vi.fn();

  vi.mocked(usePubSub).mockImplementation((pubSub: unknown) => {
    if (pubSub === queryPubSub) return [state.query, updateQuery];
    if (pubSub === textSearchStatePubSub)
      return [state.textSearchState, vi.fn()];
    if (pubSub === imageSearchStatePubSub)
      return [state.imageSearchState, vi.fn()];
    if (pubSub === textGenerationStatePubSub)
      return [state.textGenerationState, vi.fn()];
    if (pubSub === settingsPubSub) return [state.settings, setSettings];
    throw new Error("MainPage.test.tsx: unexpected pubSub in usePubSub mock");
  });

  return { updateQuery, setSettings };
}

async function renderMainPage(state: PageState) {
  const handlers = mockPageState(state);
  const MainPage = (await import("./MainPage")).default;
  const utils = render(
    <MantineProvider>
      <MainPage />
    </MantineProvider>,
  );
  return { ...utils, ...handlers };
}

/** Renders the page with the AI-response prompt showing. */
function promptPageState() {
  return createPageState({
    query: "cats",
    settings: { showEnableAiResponsePrompt: true },
  });
}

describe("MainPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("can restore a search picked in the menu, on the home page too", async () => {
    await renderMainPage(createPageState());
    expect(typeof lastMenuButtonProps()?.onSearchSelect).toBe("function");

    menuButtonProps = null;
    await renderMainPage(createPageState({ query: "cats" }));
    expect(typeof lastMenuButtonProps()?.onSearchSelect).toBe("function");
  });

  it("hides results and the AI section when the query is empty", async () => {
    await renderMainPage(createPageState());

    expect(screen.getByTestId("search-form")).toBeInTheDocument();
    expect(
      screen.queryByTestId("search-results-section"),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("ai-response-section")).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("enable-ai-response-prompt"),
    ).not.toBeInTheDocument();
  });

  it("keeps the AI opt-in hidden until the first search", async () => {
    await renderMainPage(
      createPageState({ settings: { showEnableAiResponsePrompt: true } }),
    );

    // findBy, not queryBy: the prompt is lazy, so a synchronous query would
    // pass even if MainPage did render it.
    await expect(
      screen.findByTestId("enable-ai-response-prompt", undefined, {
        timeout: 300,
      }),
    ).rejects.toThrow();
  });

  it("shows search results once a search is underway and the query is non-empty", async () => {
    await renderMainPage(
      createPageState({ query: "cats", textSearchState: "loading" }),
    );

    expect(
      await screen.findByTestId("search-results-section"),
    ).toBeInTheDocument();
  });

  it("does not show search results while the query is empty, even mid-search", async () => {
    await renderMainPage(
      createPageState({ query: "", textSearchState: "loading" }),
    );

    expect(
      screen.queryByTestId("search-results-section"),
    ).not.toBeInTheDocument();
  });

  it("shows the AI response section once text generation starts", async () => {
    await renderMainPage(
      createPageState({ query: "cats", textGenerationState: "generating" }),
    );

    expect(
      await screen.findByTestId("ai-response-section"),
    ).toBeInTheDocument();
  });

  it("shows the enable-AI-response prompt instead of the AI response section when configured", async () => {
    await renderMainPage(
      createPageState({
        query: "cats",
        textGenerationState: "generating",
        settings: { showEnableAiResponsePrompt: true },
      }),
    );

    expect(
      await screen.findByTestId("enable-ai-response-prompt"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("ai-response-section")).not.toBeInTheDocument();
  });

  it("enables AI response and triggers a search when the prompt is accepted", async () => {
    const user = userEvent.setup();
    const { setSettings } = await renderMainPage(promptPageState());

    await user.click(await screen.findByRole("button", { name: "Accept" }));

    expect(setSettings).toHaveBeenCalledWith({
      showEnableAiResponsePrompt: false,
      enableAiResponse: true,
    });
    expect(searchAndRespond).toHaveBeenCalled();
  });

  it("disables AI response without triggering a search when the prompt is declined", async () => {
    const user = userEvent.setup();
    const { setSettings } = await renderMainPage(promptPageState());

    await user.click(await screen.findByRole("button", { name: "Decline" }));

    expect(setSettings).toHaveBeenCalledWith({
      showEnableAiResponsePrompt: false,
      enableAiResponse: false,
    });
    expect(searchAndRespond).not.toHaveBeenCalled();
  });

  it("renders a visually-hidden h1 for the document outline", async () => {
    await renderMainPage(createPageState());

    const h1 = screen.getByRole("heading", { level: 1, hidden: true });
    expect(h1).toBeInTheDocument();
    expect(h1.textContent).toBe("MiniSearch — Private AI search with sources");
  });

  it("wraps content in a main landmark element", async () => {
    await renderMainPage(createPageState());

    expect(document.querySelector("main")).toBeInTheDocument();
  });
});
