import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { getFaviconSrc } from "@/modules/faviconUrls";
import type { TextSearchResult } from "@/modules/types";

import { setReducedMotionPreference } from "../testUtils";
import SearchResultsList from "./SearchResultsList";

vi.mock("@/modules/faviconUrls", () => ({
  getFaviconSrc: vi.fn(),
}));

/** Mirrors the real module's contract: one /favicon URL per origin. */
function faviconSrcFor(pageUrl: string): string | null {
  try {
    const url = new URL("/favicon", "http://localhost:3000");
    url.searchParams.set("u", new URL(pageUrl).origin);
    return url.toString();
  } catch {
    return null;
  }
}

beforeEach(() => {
  vi.mocked(getFaviconSrc).mockImplementation(async (pageUrl) =>
    faviconSrcFor(pageUrl),
  );
});

afterEach(() => {
  setReducedMotionPreference(false);
  vi.clearAllMocks();
});

describe("SearchResultsList", () => {
  const mockResults: TextSearchResult[] = [
    ["First Title", "First snippet text", "https://example.com/first"],
    ["Second Title", "Second snippet text", "https://example.com/second"],
  ];
  // Mirrors the default `searchResultsLimit`, so a reintroduced per-index
  // stagger pushes the last result far past the timeouts asserted below.
  const manyResults: TextSearchResult[] = Array.from(
    { length: 15 },
    (_, index) => [
      `Result ${index + 1}`,
      `Snippet ${index + 1}`,
      `https://example.com/result-${index + 1}`,
    ],
  );
  const lastResultTitle = "Result 15";

  it("renders a list of results after transition", async () => {
    render(
      <MantineProvider>
        <SearchResultsList searchResults={mockResults} />
      </MantineProvider>,
    );

    await waitFor(
      () => {
        mockResults.forEach(([title]) => {
          expect(screen.getByText(title)).toBeInTheDocument();
        });
      },
      { timeout: 2000 },
    );
  });

  it("renders snippets for each result", async () => {
    render(
      <MantineProvider>
        <SearchResultsList searchResults={mockResults} />
      </MantineProvider>,
    );

    await waitFor(
      () => {
        mockResults.forEach(([, snippet]) => {
          expect(screen.getByText(snippet)).toBeInTheDocument();
        });
      },
      { timeout: 2000 },
    );
  });

  it("does not leave later results waiting behind a long stagger", async () => {
    render(
      <MantineProvider>
        <SearchResultsList searchResults={manyResults} />
      </MantineProvider>,
    );

    await waitFor(
      () => expect(screen.getByText(lastResultTitle)).toBeInTheDocument(),
      {
        timeout: 1000,
      },
    );
  });

  it("skips the animation when reduced motion is preferred", async () => {
    setReducedMotionPreference(true);

    render(
      <MantineProvider>
        <SearchResultsList searchResults={manyResults} />
      </MantineProvider>,
    );

    const resultTitle = await waitFor(() => screen.getByText(lastResultTitle), {
      timeout: 1000,
    });
    const resultStack = resultTitle.closest(".mantine-Stack-root");

    expect(resultStack).toBeInTheDocument();
    expect(resultStack?.getAttribute("style") ?? "").not.toContain(
      "transition",
    );
  });

  it("renders links with correct href", async () => {
    render(
      <MantineProvider>
        <SearchResultsList searchResults={mockResults} />
      </MantineProvider>,
    );

    await waitFor(
      () => {
        mockResults.forEach(([title, , url]) => {
          const link = screen.getByRole("link", { name: title });
          expect(link).toHaveAttribute("href", url);
        });
      },
      { timeout: 2000 },
    );
  });

  /** Renders the list and waits for every result's icon box to be there. */
  async function renderAndWaitForIcons() {
    render(
      <MantineProvider>
        <SearchResultsList searchResults={mockResults} />
      </MantineProvider>,
    );

    // The results stagger in, so the last icon lands after the first.
    await waitFor(() => {
      expect(screen.getAllByTestId("result-favicon")).toHaveLength(
        mockResults.length,
      );
    });

    return screen.getAllByTestId("result-favicon");
  }

  it("renders each result's site icon after its domain", async () => {
    const icons = await renderAndWaitForIcons();

    mockResults.forEach(([title, , url], index) => {
      const image = icons[index]?.querySelector("img");
      expect(image).toHaveAttribute("src", faviconSrcFor(url) as string);
      expect(image).toHaveAttribute("alt", "");
      const link = icons[index]?.closest("a");
      expect(link).toHaveAttribute("href", url);
      expect(link?.firstChild?.textContent).toBe(new URL(url).hostname);
      expect(link?.lastChild).toBe(icons[index]);
      expect(screen.getByRole("link", { name: title })).toBeInTheDocument();
    });
  });

  it("shows the generic icon for a site the endpoint has no icon for", async () => {
    vi.mocked(getFaviconSrc).mockResolvedValue(null);

    const icons = await renderAndWaitForIcons();

    icons.forEach((icon) => {
      expect(icon.querySelector("img")).toBeNull();
      expect(icon.querySelector("svg")).not.toBeNull();
    });
  });

  it("shows an icon without waiting for the other results' icons", async () => {
    vi.mocked(getFaviconSrc).mockImplementation(async (pageUrl) =>
      pageUrl === mockResults[0][2]
        ? new Promise<string | null>(() => {})
        : faviconSrcFor(pageUrl),
    );

    const icons = await renderAndWaitForIcons();

    await waitFor(() => {
      expect(icons[1]?.querySelector("img")).not.toBeNull();
    });
    expect(icons[0]?.querySelector("img")).toBeNull();
  });

  it("shows the generic icon when the site's icon fails to load", async () => {
    render(
      <MantineProvider>
        <SearchResultsList searchResults={mockResults} />
      </MantineProvider>,
    );

    const [icon] = await screen.findAllByTestId("result-favicon");
    expect(icon?.querySelector("img")).not.toBeNull();

    fireEvent.error(icon?.querySelector("img") as HTMLImageElement);

    await waitFor(() => {
      expect(icon?.querySelector("img")).toBeNull();
      expect(icon?.querySelector("svg")).not.toBeNull();
    });
  });

  it("renders empty list when no results", () => {
    render(
      <MantineProvider>
        <SearchResultsList searchResults={[]} />
      </MantineProvider>,
    );

    const stack = document.querySelector(".mantine-Stack-root");
    expect(stack).toBeInTheDocument();
    expect(stack?.children.length).toBe(0);
  });
});
