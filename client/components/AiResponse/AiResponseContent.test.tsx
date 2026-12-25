import { MantineProvider } from "@mantine/core";
import { render, screen } from "@testing-library/react";
import { usePubSub } from "create-pubsub/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import AiResponseContent from "./AiResponseContent";

vi.mock("create-pubsub/react", () => ({
  usePubSub: vi.fn(),
}));

// Show the text each copy button would put on the clipboard.
vi.mock("./CopyIconButton", () => ({
  default: ({
    value,
    tooltipLabel,
  }: {
    value: string;
    tooltipLabel?: string;
  }) => <button type="button" aria-label={tooltipLabel} data-value={value} />,
}));

vi.mock("@/modules/textGeneration", () => ({
  interruptSearch: vi.fn(),
  searchAndRespond: vi.fn(),
}));

vi.mock("@/modules/textToSpeech", () => ({
  speak: vi.fn(),
}));

vi.mock("./FormattedMarkdown", () => ({
  default: ({
    children,
    isGenerating,
  }: {
    children: string;
    isGenerating?: boolean;
  }) => (
    <div
      data-testid="formatted-markdown"
      data-generating={String(Boolean(isGenerating))}
    >
      {children}
    </div>
  ),
}));

const settings = {
  enableAiResponseScrolling: false,
};

function renderContent(
  textGenerationState: string,
  response = "Hello world",
  generationRate?: string,
) {
  // Each render reads the settings, the speech state, then the speed.
  let call = 0;
  vi.mocked(usePubSub).mockImplementation(() => {
    const slot = call++ % 3;
    if (slot === 0) return [settings, vi.fn()];
    if (slot === 1) return ["idle", vi.fn()];
    return [generationRate, vi.fn()];
  });

  return render(
    <MantineProvider>
      <AiResponseContent
        textGenerationState={textGenerationState}
        response={response}
      />
    </MantineProvider>,
  );
}

describe("AiResponseContent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("wraps the response body in a polite live region", () => {
    renderContent("generating");

    const liveRegion = screen
      .getByTestId("formatted-markdown")
      .closest("[aria-live]");
    expect(liveRegion).toHaveAttribute("aria-live", "polite");
  });

  it("marks the live region busy while generating", () => {
    renderContent("generating");

    const liveRegion = screen
      .getByTestId("formatted-markdown")
      .closest("[aria-live]");
    expect(liveRegion).toHaveAttribute("aria-busy", "true");
  });

  it("shows a skeleton while an empty response is generating", () => {
    const { container } = renderContent("generating", "");

    expect(container.querySelectorAll(".mantine-Skeleton-root")).toHaveLength(
      4,
    );
  });

  it("clears the busy flag once generation is no longer in progress", () => {
    renderContent("completed");

    const liveRegion = screen
      .getByTestId("formatted-markdown")
      .closest("[aria-live]");
    expect(liveRegion).toHaveAttribute("aria-busy", "false");
  });

  it.each([
    ["generating", "true"],
    ["interrupted", "false"],
    ["completed", "false"],
  ])(
    "tells the markdown whether the response is generating (%s)",
    (state, expected) => {
      renderContent(state);

      expect(screen.getByTestId("formatted-markdown")).toHaveAttribute(
        "data-generating",
        expected,
      );
    },
  );

  it("gives the toolbar action icons accessible names while generating", () => {
    renderContent("generating");
    expect(
      screen.getByRole("button", { name: "Interrupt generation" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Listen to response" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Enable scroll bar" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Copy response" }),
    ).toBeInTheDocument();
  });

  it("gives the regenerate button an accessible name when completed", () => {
    renderContent("completed");
    expect(
      screen.getByRole("button", { name: "Regenerate response" }),
    ).toBeInTheDocument();
  });

  it("copies the raw response", () => {
    renderContent("completed");

    expect(
      screen.getByRole("button", { name: "Copy response" }),
    ).toHaveAttribute("data-value", "Hello world");
  });

  it("offers no Markdown export", () => {
    renderContent("completed");

    expect(
      screen.queryByRole("button", { name: "Copy as Markdown" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Download as Markdown" }),
    ).not.toBeInTheDocument();
  });

  it("shows the generation speed once it is known", () => {
    renderContent("completed", "Hello world", "42 tokens/s");

    expect(screen.getByText("42 tokens/s")).toBeInTheDocument();
  });

  it("shows no generation speed while the answer is still generating", () => {
    renderContent("generating", "Hello world", "42 tokens/s");

    expect(screen.queryByText("42 tokens/s")).not.toBeInTheDocument();
  });

  it("shows no generation speed when none is known", () => {
    renderContent("completed");

    expect(screen.queryByText(/tokens\/s/)).not.toBeInTheDocument();
  });
});
