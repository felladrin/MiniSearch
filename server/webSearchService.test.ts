import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockedFunction,
  vi,
} from "vite-plus/test";

import { startLogCapture } from "./logCapture";
import { mockResponse } from "./mockResponse";
import {
  getDegradedSearchTypes,
  getSearchesWithAllResultsDiscardedSinceLastRestart,
  getSearchesWithoutResultsSinceLastRestart,
  getSearchesWithUnresponsiveEnginesSinceLastRestart,
  getUnresponsiveEngineStats,
} from "./searchesSinceLastRestart";
import { CircuitBreaker } from "./utils/circuitBreaker";
import {
  fetchSearXNG,
  fetchSupplementarySearXNG,
  formatUnresponsiveEngines,
  getSearchCircuitStats,
  getWebSearchServiceStatus,
  getWebSearchStatus,
  parseUnresponsiveEngines,
} from "./webSearchService";

const createMockResponse = (text: string, ok = true, status?: number) =>
  mockResponse(text, { ok, status });
const successResponse = () =>
  createMockResponse(
    JSON.stringify({
      results: [
        {
          title: "example",
          url: "https://example.com",
          content: "example content",
          category: "general",
        },
      ],
    }),
  );

let originalFetch: typeof fetch;
let fetchMock: MockedFunction<typeof fetch>;

beforeEach(() => {
  originalFetch = global.fetch;
  fetchMock = vi.fn() as unknown as MockedFunction<typeof fetch>;
  global.fetch = fetchMock;
});

afterEach(() => {
  global.fetch = originalFetch;
});

/** A breaker whose text circuit one failed text search has opened. */
async function openTextCircuit() {
  const breaker = new CircuitBreaker({ failureThreshold: 1 });
  fetchMock.mockResolvedValue(createMockResponse("", false, 503));
  await expect(fetchSearXNG("test", "text", 30, breaker)).rejects.toThrow();
  expect(breaker.getState("searxng:text")).toBe("OPEN");
  return breaker;
}

/** Trips the breaker with a failing search and waits until it half-opens. */
async function halfOpenBreaker(breaker: CircuitBreaker) {
  fetchMock.mockResolvedValue(createMockResponse("", false, 503));
  await expect(fetchSearXNG("test", "text", 30, breaker)).rejects.toThrow();

  // Half-open, not open: the circuit check would answer "degraded" here, so
  // only a probe checked first can answer "unhealthy".
  await vi.advanceTimersByTimeAsync(1000);
  expect(breaker.getState("searxng:text")).toBe("HALF_OPEN");
}

describe("WebSearchService", () => {
  it("should report service not available when fetch throws", async () => {
    (global.fetch as MockedFunction<typeof fetch>).mockImplementation(() => {
      throw new Error("Network error");
    });
    const status = await getWebSearchStatus();
    expect(status).toBe(false);
  });

  it("should return false when health endpoint does not return OK", async () => {
    (global.fetch as MockedFunction<typeof fetch>).mockResolvedValue(
      createMockResponse("NOT_OK", false),
    );
    const status = await getWebSearchStatus();
    expect(status).toBe(false);
  });

  it("should return true when health endpoint returns OK", async () => {
    (global.fetch as MockedFunction<typeof fetch>).mockResolvedValueOnce(
      createMockResponse("OK"),
    );

    const status = await getWebSearchStatus();
    expect(status).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns false when health endpoint hangs and the request times out", async () => {
    vi.useFakeTimers();
    try {
      (global.fetch as MockedFunction<typeof fetch>).mockImplementation(
        (_input: string | Request | URL, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () =>
              reject(new Error("Aborted")),
            );
          }),
      );

      const promise = getWebSearchStatus();
      await vi.advanceTimersByTimeAsync(2000);
      const status = await promise;
      expect(status).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("should throw when SearXNG is unreachable", async () => {
    (global.fetch as MockedFunction<typeof fetch>).mockRejectedValue(
      new Error("Network failure"),
    );
    await expect(fetchSearXNG("test query", "text")).rejects.toThrow(
      "Network failure",
    );
  });
});

const describeUnresponsiveEngines = (value: unknown) =>
  formatUnresponsiveEngines(parseUnresponsiveEngines(value));

describe("unresponsive engine reporting", () => {
  it("reads nothing from an absent or malformed field", () => {
    expect(parseUnresponsiveEngines(undefined)).toEqual([]);
    expect(parseUnresponsiveEngines([])).toEqual([]);
    expect(parseUnresponsiveEngines("not-an-array")).toEqual([]);
  });

  it("reads engine/reason pairs from SearXNG", () => {
    expect(
      parseUnresponsiveEngines([
        ["google", "Timeout"],
        ["bing", "Suspended: Access denied"],
      ]),
    ).toEqual([
      { engine: "google", reason: "Timeout" },
      { engine: "bing", reason: "Suspended: Access denied" },
    ]);
  });

  it("formats engine/reason pairs from SearXNG", () => {
    expect(
      describeUnresponsiveEngines([
        ["google", "Timeout"],
        ["bing", "Suspended: Access denied"],
      ]),
    ).toBe("google (Timeout), bing (Suspended: Access denied)");
  });

  it("handles entries without a reason", () => {
    expect(describeUnresponsiveEngines([["duckduckgo"]])).toBe("duckduckgo");
  });

  it("falls back to string conversion for unexpected shapes", () => {
    expect(describeUnresponsiveEngines(["qwant"])).toBe("qwant");
  });
});

describe("retry logic", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("retries on 500 and returns results on eventual success", async () => {
    fetchMock
      .mockResolvedValueOnce(createMockResponse("", false, 500))
      .mockResolvedValueOnce(createMockResponse("", false, 500))
      .mockResolvedValueOnce(successResponse());

    const promise = fetchSearXNG("test", "text");
    await vi.runAllTimersAsync();
    const { results } = await promise;

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(results).toHaveLength(1);
  });

  it("throws when all retries return 500", async () => {
    fetchMock.mockResolvedValue(createMockResponse("", false, 500));

    const promise = fetchSearXNG("test", "text");
    // Exact: the last 500 used to throw the plain status message, so the
    // retries never showed in the log.
    const outcome = expect(promise).rejects.toThrow(
      /^SearXNG request failed with status 500 after 3 retries$/,
    );
    await vi.runAllTimersAsync();
    await outcome;

    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("retries an empty response with a transiently unresponsive engine and returns results on eventual success", async () => {
    fetchMock
      .mockResolvedValueOnce(
        createMockResponse(
          JSON.stringify({
            results: [],
            // A timeout is transient: it can clear inside the backoff, so the
            // search keeps the retry budget (unlike a suspension, which fails
            // fast). See the fail-fast test below for the suspended case.
            unresponsive_engines: [["google", "Timeout"]],
          }),
        ),
      )
      .mockResolvedValueOnce(successResponse());

    const searchesWithUnresponsiveEngines =
      getSearchesWithUnresponsiveEnginesSinceLastRestart();
    const promise = fetchSearXNG("test", "text");
    await vi.runAllTimersAsync();
    const { results } = await promise;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(results).toHaveLength(1);
    // A search that recovers on a retry is a search, not a failure.
    expect(getSearchesWithUnresponsiveEnginesSinceLastRestart()).toBe(
      searchesWithUnresponsiveEngines,
    );
  });

  it("keeps the retry budget when the unresponsive engine reports a non-suspending error", async () => {
    // "server API error" is not a suspension in SearXNG's exception
    // vocabulary, so the search must not fail fast and has to spend the
    // backoff like any transient failure.
    fetchMock.mockResolvedValue(
      createMockResponse(
        JSON.stringify({
          results: [],
          unresponsive_engines: [["google", "server API error"]],
        }),
      ),
    );

    const promise = fetchSearXNG("test", "text");
    const outcome = expect(promise).rejects.toThrow(
      "Unresponsive engines: google (server API error)",
    );
    await vi.runAllTimersAsync();
    await outcome;

    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("fails fast without retrying when every unresponsive engine is under a long suspension", async () => {
    fetchMock.mockResolvedValue(
      createMockResponse(
        JSON.stringify({
          results: [],
          unresponsive_engines: [
            ["brave", "Suspended: too many requests"],
            ["duckduckgo", "CAPTCHA"],
          ],
        }),
      ),
    );
    const searchesWithUnresponsiveEngines =
      getSearchesWithUnresponsiveEnginesSinceLastRestart();

    const promise = fetchSearXNG("test", "text");
    const outcome = expect(promise).rejects.toThrow(
      "Unresponsive engines: brave (Suspended: too many requests), duckduckgo (CAPTCHA)",
    );
    // No backoff to drain: the all-suspended set throws on the first attempt
    // rather than spending the retry budget it could not possibly outlast.
    await vi.runAllTimersAsync();
    await outcome;

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getSearchesWithUnresponsiveEnginesSinceLastRestart()).toBe(
      searchesWithUnresponsiveEngines + 1,
    );
  });

  it("throws when the empty response with unresponsive engines persists across all retries", async () => {
    fetchMock.mockResolvedValue(
      createMockResponse(
        JSON.stringify({
          results: [],
          unresponsive_engines: [["google", "Timeout"]],
        }),
      ),
    );
    const searchesWithUnresponsiveEngines =
      getSearchesWithUnresponsiveEnginesSinceLastRestart();

    const promise = fetchSearXNG("test", "text");
    const outcome = expect(promise).rejects.toThrow(
      "Unresponsive engines: google (Timeout)",
    );
    await vi.runAllTimersAsync();
    await outcome;

    // One user-visible failure, not one per attempt.
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(getSearchesWithUnresponsiveEnginesSinceLastRestart()).toBe(
      searchesWithUnresponsiveEngines + 1,
    );
  });

  it("classifies a retry that comes back empty without engine errors as a search without results", async () => {
    fetchMock
      .mockResolvedValueOnce(
        createMockResponse(
          JSON.stringify({
            results: [],
            unresponsive_engines: [["google", "Timeout"]],
          }),
        ),
      )
      .mockResolvedValueOnce(
        createMockResponse(JSON.stringify({ results: [] })),
      );

    const searchesWithoutResults = getSearchesWithoutResultsSinceLastRestart();
    const searchesWithUnresponsiveEngines =
      getSearchesWithUnresponsiveEnginesSinceLastRestart();
    const promise = fetchSearXNG("test", "text");
    await vi.runAllTimersAsync();
    const { results } = await promise;

    // The classification follows the response the search ends on, so a retry
    // that recovers to a clean zero is a no-results search, not a failure.
    expect(results).toEqual([]);
    expect(getSearchesWithoutResultsSinceLastRestart()).toBe(
      searchesWithoutResults + 1,
    );
    expect(getSearchesWithUnresponsiveEnginesSinceLastRestart()).toBe(
      searchesWithUnresponsiveEngines,
    );
  });
});

describe("graceful degradation", () => {
  // One initial attempt plus MAX_RETRIES.
  const ATTEMPTS_PER_CALL = 4;
  // BASE_RETRY_DELAY doubling across the three retries: 1000 + 2000 + 4000.
  const RETRY_BACKOFF_TOTAL_MS = 7000;

  const breakerOptions = {
    // Far enough out that the reset timer cannot fire while a test is still
    // driving retry cycles: the margin would otherwise depend on MAX_RETRIES.
    // The recovery test advances by `resetTimeout + 1` rather than a literal.
    failureThreshold: 5,
    resetTimeout: 600_000,
    successThreshold: 1,
  };

  /**
   * Advances only far enough to drain the retry backoff. `runAllTimersAsync`
   * would also fire the breaker's own reset timer, flipping an open circuit to
   * half-open and letting the next call reach SearXNG again.
   *
   * The rejection assertion is attached before the timers advance, so the
   * failure stays a handled rejection the whole way through.
   */
  async function searchThroughRetries(breaker: CircuitBreaker) {
    const promise = fetchSearXNG("failure injection", "text", 30, breaker);
    // Deliberately not pinned to a message: callers drive this through phases
    // that fail differently, an exhausted retry cycle and a refusal by the
    // open circuit, and the fetch counts are what carry each claim.
    const outcome = expect(promise).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(RETRY_BACKOFF_TOTAL_MS);
    await outcome;
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts a whole exhausted retry cycle as one breaker failure, and opens on the fifth", async () => {
    const breaker = new CircuitBreaker(breakerOptions);
    fetchMock.mockResolvedValue(createMockResponse("", false, 500));

    for (let cycle = 0; cycle < breakerOptions.failureThreshold - 1; cycle++) {
      await searchThroughRetries(breaker);
    }

    // Four full cycles of upstream requests, still one failure short of opening.
    expect(fetchMock).toHaveBeenCalledTimes(
      (breakerOptions.failureThreshold - 1) * ATTEMPTS_PER_CALL,
    );
    expect(breaker.getState("searxng:text")).toBe("CLOSED");

    await searchThroughRetries(breaker);

    expect(fetchMock).toHaveBeenCalledTimes(
      breakerOptions.failureThreshold * ATTEMPTS_PER_CALL,
    );
    expect(breaker.getState("searxng:text")).toBe("OPEN");

    // Open now, so the next call is refused without reaching SearXNG.
    const callsWhileOpen = fetchMock.mock.calls.length;
    await searchThroughRetries(breaker);

    expect(fetchMock).toHaveBeenCalledTimes(callsWhileOpen);
  });

  it("closes the circuit again once SearXNG recovers after the reset timeout", async () => {
    const breaker = new CircuitBreaker(breakerOptions);
    fetchMock.mockResolvedValue(createMockResponse("", false, 503));

    for (
      let failure = 0;
      failure < breakerOptions.failureThreshold;
      failure++
    ) {
      await expect(
        fetchSearXNG("failure injection", "text", 30, breaker),
      ).rejects.toThrow();
    }

    expect(breaker.getState("searxng:text")).toBe("OPEN");

    await vi.advanceTimersByTimeAsync(breakerOptions.resetTimeout + 1);
    fetchMock.mockResolvedValue(successResponse());

    const { results } = await fetchSearXNG(
      "failure injection",
      "text",
      30,
      breaker,
    );

    expect(results).toHaveLength(1);
    expect(breaker.getState("searxng:text")).toBe("CLOSED");
  });

  it("throws when the provider is down and returns an empty array for zero results", async () => {
    const downBreaker = new CircuitBreaker({ failureThreshold: 1 });
    fetchMock.mockResolvedValue(createMockResponse("", false, 503));

    await expect(
      fetchSearXNG("failure injection", "text", 30, downBreaker),
    ).rejects.toThrow();

    const emptyBreaker = new CircuitBreaker({ failureThreshold: 1 });
    fetchMock.mockResolvedValue(
      createMockResponse(JSON.stringify({ results: [] })),
    );
    const { results: noResults } = await fetchSearXNG(
      "failure injection",
      "text",
      30,
      emptyBreaker,
    );

    expect(downBreaker.getState("searxng:text")).toBe("OPEN");
    expect(emptyBreaker.getState("searxng:text")).toBe("CLOSED");
    expect(noResults).toEqual([]);
  });

  it("treats an empty response naming unresponsive engines as a failure", async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 1 });
    fetchMock.mockResolvedValue(
      createMockResponse(
        JSON.stringify({
          results: [],
          unresponsive_engines: [["google", "Timeout"]],
        }),
      ),
    );
    const searchesWithoutResults = getSearchesWithoutResultsSinceLastRestart();
    const searchesWithUnresponsiveEngines =
      getSearchesWithUnresponsiveEnginesSinceLastRestart();

    const search = fetchSearXNG("failure injection", "text", 30, breaker);
    const outcome = expect(search).rejects.toThrow("google (Timeout)");
    await vi.advanceTimersByTimeAsync(RETRY_BACKOFF_TOTAL_MS);
    await outcome;

    expect(breaker.getState("searxng:text")).toBe("OPEN");
    // A transient reason (a timeout) can clear inside the backoff, so this
    // case keeps the full retry budget before the search fails, and the
    // counter lands when the attempts run out. A suspended set would fail
    // fast instead; that is covered separately in the retry logic tests.
    expect(fetchMock).toHaveBeenCalledTimes(ATTEMPTS_PER_CALL);
    expect(getSearchesWithoutResultsSinceLastRestart()).toBe(
      searchesWithoutResults,
    );
    expect(getSearchesWithUnresponsiveEnginesSinceLastRestart()).toBe(
      searchesWithUnresponsiveEngines + 1,
    );
  });

  it("throws when SearXNG answers 200 with a malformed body", async () => {
    fetchMock.mockResolvedValue(createMockResponse("<html>gateway</html>"));

    await expect(
      fetchSearXNG(
        "failure injection",
        "text",
        30,
        new CircuitBreaker(breakerOptions),
      ),
    ).rejects.toThrow();
  });

  it("returns an empty array when every result is dropped during processing", async () => {
    fetchMock.mockResolvedValue(
      createMockResponse(
        JSON.stringify({
          results: [
            { title: "No snippet", url: "https://example.com" },
            { title: "", content: "orphan snippet", url: "https://other.com" },
          ],
        }),
      ),
    );

    const { results } = await fetchSearXNG(
      "failure injection",
      "text",
      30,
      new CircuitBreaker(breakerOptions),
    );

    expect(results).toEqual([]);
  });

  it("drops results whose url no browser can open before applying the limit", async () => {
    fetchMock.mockResolvedValue(
      createMockResponse(
        JSON.stringify({
          results: [
            {
              // Brave's encrypted redirect as SearXNG's brave engine passes it on.
              title: "Brave redirect",
              url: "http:///go/v1/Af4-n4JD9Yj2av455AGJNbFGZmTGbX6TnLNCloOngQVy",
              content: "redirect content",
              engine: "brave",
            },
            {
              title: "example",
              url: "https://example.com",
              content: "example content",
              engine: "duckduckgo",
            },
          ],
        }),
      ),
    );

    const { results } = await fetchSearXNG(
      "failure injection",
      "text",
      1,
      new CircuitBreaker(breakerOptions),
    );

    expect(results).toEqual([
      ["example", "example content", "https://example.com"],
    ]);
  });

  it("keeps different images found on the same page", async () => {
    const galleryImage = (name: string) => ({
      title: name,
      url: "https://example.com/gallery",
      category: "images",
      img_src: `https://example.com/${name}.gif`,
      thumbnail_src: `https://example.com/${name}-thumb.gif`,
    });
    fetchMock.mockResolvedValue(
      createMockResponse(
        JSON.stringify({
          results: [
            galleryImage("first"),
            galleryImage("second"),
            // The same image reported by a second engine is still one result.
            galleryImage("first"),
          ],
        }),
      ),
    );

    const { results } = await fetchSearXNG(
      "failure injection",
      "images",
      5,
      new CircuitBreaker(breakerOptions),
    );

    expect(results).toEqual(
      ["first", "second"].map((name) => [
        name,
        "https://example.com/gallery",
        `https://example.com/${name}-thumb.gif`,
        `https://example.com/${name}.gif`,
      ]),
    );
  });

  it("shows an image once when two engines report it with different thumbnails", async () => {
    const report = (host: string) => ({
      title: "photo",
      url: `https://${host}.example.com/post`,
      category: "images",
      img_src: "https://cdn.example.com/photo.jpg",
      thumbnail_src: `https://${host}.example.com/thumbnail.jpg`,
    });
    fetchMock.mockResolvedValue(
      createMockResponse(
        JSON.stringify({ results: [report("one"), report("two")] }),
      ),
    );

    const { results } = await fetchSearXNG(
      "failure injection",
      "images",
      5,
      new CircuitBreaker(breakerOptions),
    );

    // The full-size image is what identifies it, not the thumbnail each engine
    // happened to bring.
    expect(results).toEqual([
      [
        "photo",
        "https://one.example.com/post",
        "https://one.example.com/thumbnail.jpg",
        "https://cdn.example.com/photo.jpg",
      ],
    ]);
  });

  it("drops image results that carry no thumbnail URL", async () => {
    fetchMock.mockResolvedValue(
      createMockResponse(
        JSON.stringify({
          results: [
            {
              title: "with thumbnail",
              url: "https://example.com/picture",
              category: "images",
              img_src: "https://example.com/picture.jpg",
              thumbnail_src: "https://example.com/thumbnail.jpg",
            },
            {
              title: "video without thumbnail",
              url: "https://example.com/watch",
              category: "videos",
              iframe_src: "https://example.com/embed",
            },
            {
              title: "image without thumbnail",
              url: "https://other.com/picture",
              category: "images",
              img_src: "https://other.com/picture.jpg",
            },
          ],
        }),
      ),
    );

    const { results } = await fetchSearXNG(
      "failure injection",
      "images",
      30,
      new CircuitBreaker(breakerOptions),
    );

    expect(results).toEqual([
      [
        "with thumbnail",
        "https://example.com/picture",
        "https://example.com/thumbnail.jpg",
        "https://example.com/picture.jpg",
      ],
    ]);
  });

  it("fills the limit with images that have a thumbnail, skipping those without", async () => {
    const withoutThumbnail = Array.from({ length: 5 }, (_, index) =>
      index < 2
        ? {
            title: `video ${index} without thumbnail`,
            url: `https://example.com/watch-${index}`,
            category: "videos",
            iframe_src: `https://example.com/embed-${index}`,
          }
        : {
            title: `image ${index} without thumbnail`,
            url: `https://example.com/blank-${index}`,
            category: "images",
            img_src: `https://example.com/blank-${index}.jpg`,
            thumbnail_src: "",
          },
    );
    const withThumbnail = Array.from({ length: 7 }, (_, index) => ({
      title: `image ${index}`,
      url: `https://example.com/picture-${index}`,
      category: "images",
      img_src: `https://example.com/picture-${index}.jpg`,
      thumbnail_src: `https://example.com/thumbnail-${index}.jpg`,
    }));
    fetchMock.mockResolvedValue(
      createMockResponse(
        JSON.stringify({ results: [...withoutThumbnail, ...withThumbnail] }),
      ),
    );

    const { results } = await fetchSearXNG(
      "failure injection",
      "images",
      5,
      new CircuitBreaker(breakerOptions),
    );

    // A limit applied before the filter would return nothing, and none at all
    // would return all seven.
    expect(results).toEqual(
      withThumbnail
        .slice(0, 5)
        .map(({ title, url, thumbnail_src, img_src }) => [
          title,
          url,
          thumbnail_src,
          img_src,
        ]),
    );
  });
});

describe("unit converter answers", () => {
  const unitConverterAnswer = {
    engine: "plugin: unit_converter",
    answer: "16.4041994751 ft",
    url: null,
  };
  // What the currency engine made of `5 m to ft` on a real SearXNG: a reading
  // of the query no one asked for, and the reason only the plugin is trusted.
  const currencyAnswer = {
    engine: "currency",
    answer: "5.0 LSL = 97.4461855875 HUF",
    url: null,
  };
  const searxngAnswerResponse = (body: Record<string, unknown>) =>
    createMockResponse(JSON.stringify(body));

  // A search that came back with results proves the engines are up, which
  // clears the flag a test here may have left set for the rest of the file.
  afterEach(async () => {
    fetchMock.mockResolvedValue(
      searxngAnswerResponse({
        results: [
          { title: "example", url: "https://example.com", content: "content" },
        ],
      }),
    );
    await fetchSearXNG("reset", "text", 30, new CircuitBreaker());
  });

  it("keeps the plugin's answer and ignores an engine's", async () => {
    fetchMock.mockResolvedValue(
      searxngAnswerResponse({
        results: [
          {
            title: "example",
            url: "https://example.com",
            content: "example content",
          },
        ],
        answers: [currencyAnswer, unitConverterAnswer],
      }),
    );

    const search = await fetchSearXNG(
      "5 m to ft",
      "text",
      30,
      new CircuitBreaker(),
    );

    expect(search.unitConversion).toBe("16.4041994751 ft");
    expect(search.results).toHaveLength(1);
  });

  it("keeps no answer when only an engine answered", async () => {
    fetchMock.mockResolvedValue(
      searxngAnswerResponse({
        results: [],
        answers: [currencyAnswer],
      }),
    );

    const search = await fetchSearXNG(
      "5 m to ft",
      "text",
      30,
      new CircuitBreaker(),
    );

    expect(search).toEqual({ results: [] });
  });

  it("serves a conversion the search's engines could not answer", async () => {
    fetchMock.mockResolvedValue(
      searxngAnswerResponse({
        results: [],
        unresponsive_engines: [["google", "Timeout"]],
        answers: [unitConverterAnswer],
      }),
    );
    const searchesWithUnresponsiveEngines =
      getSearchesWithUnresponsiveEnginesSinceLastRestart();

    const search = await fetchSearXNG(
      "5 m to ft",
      "text",
      30,
      new CircuitBreaker(),
    );

    // The plugin needs no engine, so the search is served as soon as SearXNG
    // answers: no retry to wait out. The engines still failed, though, and the
    // status counts that search among those that came back with unresponsive
    // engines.
    expect(search).toEqual({
      results: [],
      unitConversion: "16.4041994751 ft",
      enginesFailed: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getSearchesWithUnresponsiveEnginesSinceLastRestart()).toBe(
      searchesWithUnresponsiveEngines + 1,
    );
  });

  it("keeps saying the engines are down when only the plugin answered", async () => {
    const suspended = {
      results: [],
      unresponsive_engines: [["brave", "Suspended: too many requests"]],
    };
    // A search lost to engines under a long suspension flags the pool.
    fetchMock.mockResolvedValue(searxngAnswerResponse(suspended));
    await expect(
      fetchSearXNG("5 m to ft", "text", 30, new CircuitBreaker()),
    ).rejects.toThrow("Unresponsive engines");
    expect(getDegradedSearchTypes()).toContain("text");

    // The plugin answers without any engine, which says nothing about them.
    fetchMock.mockResolvedValue(
      searxngAnswerResponse({ ...suspended, answers: [unitConverterAnswer] }),
    );
    await fetchSearXNG("5 m to ft", "text", 30, new CircuitBreaker());

    expect(getDegradedSearchTypes()).toContain("text");
  });

  describe("circuit breaker", () => {
    const suspendedWithConversion = () =>
      searxngAnswerResponse({
        results: [],
        unresponsive_engines: [["brave", "Suspended: too many requests"]],
        answers: [unitConverterAnswer],
      });
    const suspendedWithoutConversion = () =>
      searxngAnswerResponse({
        results: [],
        unresponsive_engines: [["brave", "Suspended: too many requests"]],
      });
    const failSearch = async (breaker: CircuitBreaker) => {
      fetchMock.mockResolvedValue(suspendedWithoutConversion());
      await expect(
        fetchSearXNG("a plain query", "text", 30, breaker),
      ).rejects.toThrow("Unresponsive engines");
    };

    /** A breaker the text search has opened and whose reset time has passed. */
    const halfOpenBreaker = async () => {
      const breaker = new CircuitBreaker({
        failureThreshold: 1,
        resetTimeout: 1000,
        successThreshold: 1,
      });
      await failSearch(breaker);
      await vi.advanceTimersByTimeAsync(1001);
      return breaker;
    };

    it("does not count a conversion the engines could not back as a success", async () => {
      const breaker = new CircuitBreaker({
        failureThreshold: 3,
        resetTimeout: 600_000,
        successThreshold: 1,
      });
      await failSearch(breaker);
      await failSearch(breaker);

      // A success here would reset the two failures, and the next one would
      // not open the circuit.
      fetchMock.mockResolvedValue(suspendedWithConversion());
      await fetchSearXNG("5 m to ft", "text", 30, breaker);
      await failSearch(breaker);

      expect(breaker.getState("searxng:text")).toBe("OPEN");
    });

    it("does not close a half-open circuit on a conversion alone", async () => {
      vi.useFakeTimers();
      try {
        const breaker = await halfOpenBreaker();
        expect(breaker.getState("searxng:text")).toBe("HALF_OPEN");

        fetchMock.mockResolvedValue(suspendedWithConversion());
        await fetchSearXNG("5 m to ft", "text", 30, breaker);

        expect(breaker.getState("searxng:text")).toBe("HALF_OPEN");
      } finally {
        vi.useRealTimers();
      }
    });

    it("still counts a search with web results as a success", async () => {
      vi.useFakeTimers();
      try {
        const breaker = await halfOpenBreaker();

        fetchMock.mockResolvedValue(
          searxngAnswerResponse({
            results: [
              {
                title: "example",
                url: "https://example.com",
                content: "content",
              },
            ],
            answers: [unitConverterAnswer],
          }),
        );
        await fetchSearXNG("5 m to ft", "text", 30, breaker);

        expect(breaker.getState("searxng:text")).toBe("CLOSED");
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("leaves a conversion out of an image search, which still fails on its engines", async () => {
    fetchMock.mockResolvedValue(
      searxngAnswerResponse({
        results: [],
        unresponsive_engines: [["brave", "Suspended: too many requests"]],
        answers: [unitConverterAnswer],
      }),
    );

    await expect(
      fetchSearXNG("5 m to ft", "images", 30, new CircuitBreaker()),
    ).rejects.toThrow("Unresponsive engines");
  });

  it("flags the engines as down when the plugin answered a search no engine did", async () => {
    fetchMock.mockResolvedValue(
      searxngAnswerResponse({
        results: [],
        unresponsive_engines: [["brave", "Suspended: too many requests"]],
        answers: [unitConverterAnswer],
      }),
    );

    await fetchSearXNG("5 m to ft", "text", 30, new CircuitBreaker());

    expect(getDegradedSearchTypes()).toContain("text");
  });

  it("serves a conversion even when every engine is under a long suspension", async () => {
    fetchMock.mockResolvedValue(
      searxngAnswerResponse({
        results: [],
        unresponsive_engines: [["brave", "Suspended: too many requests"]],
        answers: [unitConverterAnswer],
      }),
    );

    await expect(
      fetchSearXNG("5 m to ft", "text", 30, new CircuitBreaker()),
    ).resolves.toEqual({
      results: [],
      unitConversion: "16.4041994751 ft",
      enginesFailed: true,
    });
  });

  it("still fails an empty search the plugin did not answer", async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockResolvedValue(
        searxngAnswerResponse({
          results: [],
          unresponsive_engines: [["google", "Timeout"]],
          answers: [currencyAnswer],
        }),
      );

      const search = fetchSearXNG(
        "5 m to ft",
        "text",
        30,
        new CircuitBreaker(),
      );
      const outcome = expect(search).rejects.toThrow(
        "Unresponsive engines: google (Timeout)",
      );
      await vi.runAllTimersAsync();
      await outcome;

      // Unchanged from before the plugin was read: the retries are spent and
      // the search fails as an unresponsive-engine one.
      expect(fetchMock).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores an answer that carries no text", async () => {
    fetchMock.mockResolvedValue(
      searxngAnswerResponse({
        results: [],
        answers: [{ engine: "plugin: unit_converter", answer: "  " }],
      }),
    );

    await expect(
      fetchSearXNG("5 m to ft", "text", 30, new CircuitBreaker()),
    ).resolves.toEqual({ results: [] });
  });
});

describe("query privacy", () => {
  // The space is here on purpose: a leaked search URL carries it encoded (as
  // `+`, from URLSearchParams), which a match on the raw string alone misses.
  const DISTINCTIVE_QUERY = "borogoves outgrabe mimsy-42";

  let capture: ReturnType<typeof startLogCapture>;

  beforeEach(() => {
    // The unresponsive-engine path retries, so the backoff timers must be
    // fake or those calls wait seven seconds of real time each.
    vi.useFakeTimers();
    capture = startLogCapture();
  });

  afterEach(() => {
    vi.useRealTimers();
    capture.stop();
    vi.restoreAllMocks();
  });

  function respondingEmptyResponse() {
    return createMockResponse(
      JSON.stringify({
        results: [],
        unresponsive_engines: [["google", "Timeout"]],
      }),
    );
  }

  function unusableResultsResponse() {
    return createMockResponse(
      JSON.stringify({
        results: [{ title: "No snippet", url: "https://example.com" }],
      }),
    );
  }

  function imageResultsResponse() {
    return createMockResponse(
      JSON.stringify({
        results: [
          {
            title: "picture",
            url: "https://example.com/picture",
            category: "images",
            img_src: "https://example.com/picture.jpg",
            thumbnail_src: "https://example.com/thumbnail.jpg",
          },
        ],
      }),
    );
  }

  it("never writes the query to the log", async () => {
    fetchMock.mockResolvedValue(unusableResultsResponse());
    await fetchSearXNG(DISTINCTIVE_QUERY, "text", 30, new CircuitBreaker());

    // The unresponsive engines, the malformed body and the network failure all
    // make fetchSearXNG throw; the point here is that no path ever logs the
    // query.
    fetchMock.mockResolvedValue(respondingEmptyResponse());
    const unresponsiveSearch = fetchSearXNG(
      DISTINCTIVE_QUERY,
      "text",
      30,
      new CircuitBreaker(),
    );
    const unresponsiveOutcome = expect(unresponsiveSearch).rejects.toThrow(
      "Unresponsive engines",
    );
    await vi.runAllTimersAsync();
    await unresponsiveOutcome;

    fetchMock.mockResolvedValue(createMockResponse("<html>gateway</html>"));
    await expect(
      fetchSearXNG(DISTINCTIVE_QUERY, "text", 30, new CircuitBreaker()),
    ).rejects.toThrow();

    fetchMock.mockResolvedValue(imageResultsResponse());
    await fetchSearXNG(DISTINCTIVE_QUERY, "images", 30, new CircuitBreaker());

    fetchMock.mockRejectedValue(new Error("Network failure"));
    await expect(
      fetchSearXNG(DISTINCTIVE_QUERY, "images", 30, new CircuitBreaker()),
    ).rejects.toThrow();

    const output = capture.lines.join("\n");
    expect(capture.lines.length).toBeGreaterThan(0);

    for (const form of [
      DISTINCTIVE_QUERY,
      encodeURIComponent(DISTINCTIVE_QUERY),
      DISTINCTIVE_QUERY.replaceAll(" ", "+"),
    ]) {
      expect(output).not.toContain(form);
    }
  });

  it("still names the unresponsive engines behind a failed empty response", async () => {
    fetchMock.mockResolvedValue(respondingEmptyResponse());

    const search = fetchSearXNG(
      DISTINCTIVE_QUERY,
      "text",
      30,
      new CircuitBreaker(),
    );
    const outcome = expect(search).rejects.toThrow();
    await vi.runAllTimersAsync();
    await outcome;

    expect(capture.lines.join("\n")).toContain(
      "Unresponsive engines: google (Timeout)",
    );
    // The retry line carries the cause, so a recovered retry stays readable
    // in the log: engine names, never the query.
    expect(capture.lines.join("\n")).toContain(
      "returned no results (google (Timeout))",
    );
  });

  it("counts an empty response with no engine errors as a search without results", async () => {
    fetchMock.mockResolvedValue(
      createMockResponse(JSON.stringify({ results: [] })),
    );
    const searchesWithoutResults = getSearchesWithoutResultsSinceLastRestart();

    const { results } = await fetchSearXNG(
      DISTINCTIVE_QUERY,
      "text",
      30,
      new CircuitBreaker(),
    );

    expect(results).toEqual([]);
    expect(capture.lines.join("\n")).toContain(
      "No engine errors were reported",
    );
    expect(getSearchesWithoutResultsSinceLastRestart()).toBe(
      searchesWithoutResults + 1,
    );
  });

  it("still reports the count and search type of a discarded batch", async () => {
    fetchMock.mockResolvedValue(unusableResultsResponse());
    const before = getSearchesWithAllResultsDiscardedSinceLastRestart();

    await fetchSearXNG(DISTINCTIVE_QUERY, "text", 30, new CircuitBreaker());

    expect(capture.lines.join("\n")).toContain(
      "All 1 text result(s) processed from the SearXNG response were discarded",
    );
    expect(getSearchesWithAllResultsDiscardedSinceLastRestart()).toBe(
      before + 1,
    );
  });
});

describe("circuit breaker", () => {
  // The retriable path is covered above, one breaker failure per exhausted
  // retry cycle. A non-retriable status throws on the first attempt, so this
  // holds both sides of the threshold for that path.
  it("opens on the fifth non-retriable failure, not before", async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 5 });
    fetchMock.mockResolvedValue(createMockResponse("", false, 503));

    for (let failure = 0; failure < 4; failure++) {
      await expect(fetchSearXNG("test", "text", 30, breaker)).rejects.toThrow();
    }
    expect(breaker.getState("searxng:text")).toBe("CLOSED");

    const callsAfterFour = fetchMock.mock.calls.length;
    await expect(fetchSearXNG("test", "text", 30, breaker)).rejects.toThrow();

    expect(fetchMock.mock.calls.length).toBe(callsAfterFour + 1);
    expect(breaker.getState("searxng:text")).toBe("OPEN");

    // Open now, so the next call is refused without reaching SearXNG.
    const callsWhileOpen = fetchMock.mock.calls.length;
    await expect(fetchSearXNG("test", "text", 30, breaker)).rejects.toThrow();

    expect(fetchMock.mock.calls.length).toBe(callsWhileOpen);
  });
});

describe("per-search-type circuits", () => {
  it("keeps serving text searches after image searches open their circuit", async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 5 });
    fetchMock.mockResolvedValue(createMockResponse("", false, 503));

    for (let failure = 0; failure < 5; failure++) {
      await expect(
        fetchSearXNG("test", "images", 30, breaker),
      ).rejects.toThrow();
    }
    expect(breaker.getState("searxng:images")).toBe("OPEN");
    expect(breaker.getState("searxng:text")).toBe("CLOSED");

    // SearXNG still serves text; the image circuit must not refuse it.
    fetchMock.mockResolvedValue(successResponse());
    const callsBefore = fetchMock.mock.calls.length;
    await expect(fetchSearXNG("test", "text", 30, breaker)).resolves.toEqual({
      results: [["example", "example content", "https://example.com"]],
    });
    expect(fetchMock.mock.calls.length).toBe(callsBefore + 1);

    // And the image circuit is still open: a text success does not close it.
    expect(breaker.getState("searxng:images")).toBe("OPEN");
  });

  it("keeps serving image searches after text searches open their circuit", async () => {
    const breaker = await openTextCircuit();

    fetchMock.mockResolvedValue(
      createMockResponse(JSON.stringify({ results: [] })),
    );
    await expect(fetchSearXNG("test", "images", 30, breaker)).resolves.toEqual({
      results: [],
    });
    expect(breaker.getState("searxng:images")).toBe("CLOSED");
  });

  it("reports each search type's circuit, and the worse of the two overall", async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 1 });
    fetchMock.mockResolvedValue(createMockResponse("", false, 503));
    await expect(fetchSearXNG("test", "images", 30, breaker)).rejects.toThrow();

    expect(getSearchCircuitStats(breaker)).toEqual({
      circuitState: "OPEN",
      circuitOpens: 1,
      circuitStateByType: { text: "CLOSED", images: "OPEN" },
      circuitOpensByType: { text: 0, images: 1 },
    });
  });
});

describe("getWebSearchServiceStatus", () => {
  const healthzOk = () => fetchMock.mockResolvedValue(createMockResponse("OK"));

  const suspendedResponse = () =>
    createMockResponse(
      JSON.stringify({
        results: [],
        unresponsive_engines: [["google", "CAPTCHA"]],
      }),
    );

  /** Answered, matched nothing. Not to be confused with the empty responses
   *  elsewhere in this file, which carry unresponsive engines. */
  const respondingEmptyResponse = () =>
    createMockResponse(JSON.stringify({ results: [] }));

  /** Leaves no search type flagged, so a test starts from a known state. */
  async function clearDegradation(breaker: CircuitBreaker) {
    fetchMock.mockResolvedValue(respondingEmptyResponse());
    await fetchSearXNG("reset", "text", 30, breaker);
    await fetchSearXNG("reset", "images", 30, breaker);
    healthzOk();
    expect(await getWebSearchServiceStatus(breaker)).toBe("healthy");
  }

  /** A breaker that starts from a known, healthy state. */
  async function freshBreaker() {
    const breaker = new CircuitBreaker({ failureThreshold: 5 });
    await clearDegradation(breaker);
    return breaker;
  }

  /**
   * A fresh breaker with one text search already lost to unresponsive engines,
   * which is what flags the search type. Pass `expectedMessage` when the test
   * also checks what the rejection said.
   */
  async function degradedBreaker(expectedMessage?: string | RegExp) {
    const breaker = await freshBreaker();
    fetchMock.mockResolvedValue(suspendedResponse());
    const rejection = expect(fetchSearXNG("test", "text", 30, breaker)).rejects;
    if (expectedMessage === undefined) await rejection.toThrow();
    else await rejection.toThrow(expectedMessage);
    return breaker;
  }

  it("reports unhealthy while the circuit is open, though /healthz answers OK", async () => {
    const breaker = await openTextCircuit();

    // SearXNG is listening, so the probe passes; every search still fails,
    // because the breaker answers them without reaching SearXNG at all.
    healthzOk();

    expect(await getWebSearchServiceStatus(breaker)).toBe("unhealthy");
  });

  it("reports degraded, not unhealthy, while only the image circuit is open", async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 1 });
    await clearDegradation(breaker);
    fetchMock.mockResolvedValue(createMockResponse("", false, 503));
    await expect(fetchSearXNG("test", "images", 30, breaker)).rejects.toThrow();
    expect(breaker.getState("searxng:images")).toBe("OPEN");

    healthzOk();

    // Text searches are still served, so the instance is not down.
    expect(await getWebSearchServiceStatus(breaker)).toBe("degraded");
  });

  it("reports unhealthy when the probe fails, before it looks at the circuit", async () => {
    vi.useFakeTimers();
    try {
      const breaker = new CircuitBreaker({
        failureThreshold: 1,
        resetTimeout: 1000,
      });
      await halfOpenBreaker(breaker);

      fetchMock.mockResolvedValue(createMockResponse("NOT_OK", false));

      expect(await getWebSearchServiceStatus(breaker)).toBe("unhealthy");
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports degraded while the circuit is half-open and nothing has proven it", async () => {
    vi.useFakeTimers();
    try {
      const breaker = new CircuitBreaker({
        failureThreshold: 1,
        resetTimeout: 1000,
      });
      await clearDegradation(breaker);

      await halfOpenBreaker(breaker);

      healthzOk();

      // A 503 is not an engine failure, so nothing flagged a search type here:
      // the verdict has to come from the circuit alone.
      expect(await getWebSearchServiceStatus(breaker)).toBe("degraded");
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports degraded while only the image circuit is half-open", async () => {
    vi.useFakeTimers();
    try {
      const breaker = new CircuitBreaker({
        failureThreshold: 1,
        resetTimeout: 1000,
      });
      await clearDegradation(breaker);

      fetchMock.mockResolvedValue(createMockResponse("", false, 503));
      await expect(
        fetchSearXNG("test", "images", 30, breaker),
      ).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(1000);
      expect(breaker.getState("searxng:images")).toBe("HALF_OPEN");

      healthzOk();
      expect(await getWebSearchServiceStatus(breaker)).toBe("degraded");
      expect(getSearchCircuitStats(breaker).circuitState).toBe("HALF_OPEN");
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports degraded after a search lost to unresponsive engines", async () => {
    const breaker = await degradedBreaker("google (CAPTCHA)");
    expect(breaker.getState("searxng:text")).toBe("CLOSED");

    healthzOk();

    expect(await getWebSearchServiceStatus(breaker)).toBe("degraded");
  });

  it("stays degraded when an image search answers after a failed text search", async () => {
    const breaker = await degradedBreaker();

    // What the client actually does after a failed text search: it fires an
    // image search, which goes out to a different engine pool. Answering there
    // says nothing about the text engines that just failed.
    fetchMock.mockResolvedValue(respondingEmptyResponse());
    await fetchSearXNG("test", "images", 30, breaker);

    healthzOk();

    expect(await getWebSearchServiceStatus(breaker)).toBe("degraded");
    expect(getDegradedSearchTypes()).toEqual(["text"]);
  });

  it("reports healthy again once SearXNG answers the search type that failed", async () => {
    const breaker = await degradedBreaker();
    const tallyWhileDegraded = getUnresponsiveEngineStats();

    fetchMock.mockResolvedValue(successResponse());
    await fetchSearXNG("test", "text", 30, breaker);

    healthzOk();

    expect(await getWebSearchServiceStatus(breaker)).toBe("healthy");
    // Recovering clears the verdict, not the history: the tally is what an
    // operator reads after the fact to see which engines it was.
    expect(getUnresponsiveEngineStats()).toEqual(tallyWhileDegraded);
  });

  it("clears the degradation on zero results with no engine errors", async () => {
    const breaker = await degradedBreaker();

    // The engines replied, they just matched nothing, which is not a failure.
    fetchMock.mockResolvedValue(respondingEmptyResponse());
    await fetchSearXNG("test", "text", 30, breaker);

    healthzOk();

    expect(await getWebSearchServiceStatus(breaker)).toBe("healthy");
  });

  it("counts each engine in a response separately", async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 5 });
    const before = getUnresponsiveEngineStats().bing?.failures ?? 0;
    fetchMock.mockResolvedValue(
      createMockResponse(
        JSON.stringify({
          results: [],
          unresponsive_engines: [
            ["bing", "Suspended: Access denied"],
            ["startpage", "Suspended: CAPTCHA"],
          ],
        }),
      ),
    );

    await expect(fetchSearXNG("test", "text", 30, breaker)).rejects.toThrow();

    // SearXNG's own wording never reaches the payload: `/status` is public and
    // the string is free-form text from an upstream engine.
    expect(getUnresponsiveEngineStats().bing).toEqual({
      failures: before + 1,
      lastFailure: "blocked",
    });
    expect(getUnresponsiveEngineStats().startpage).toMatchObject({
      lastFailure: "blocked",
    });
  });

  it("classifies a timeout apart from a block, and an unknown reason apart from both", async () => {
    vi.useFakeTimers();
    try {
      const breaker = new CircuitBreaker({ failureThreshold: 5 });
      fetchMock.mockResolvedValue(
        createMockResponse(
          JSON.stringify({
            results: [],
            unresponsive_engines: [
              ["qwant", "timeout"],
              // SearXNG benches an engine for generic errors too, and those
              // recover inside the backoff, so they must not read as blocked.
              ["mojeek", "Suspended: server API error"],
            ],
          }),
        ),
      );

      // Neither is a block, so this one spends the whole retry budget before it
      // is counted, unlike the blocked engines above.
      const search = fetchSearXNG("test", "text", 30, breaker);
      const outcome = expect(search).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(7000);
      await outcome;

      expect(getUnresponsiveEngineStats().qwant?.lastFailure).toBe("timeout");
      expect(getUnresponsiveEngineStats().mojeek?.lastFailure).toBe("other");
    } finally {
      vi.useRealTimers();
    }
  });

  it("names the search types the verdict is about", async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 5 });
    await clearDegradation(breaker);
    expect(getDegradedSearchTypes()).toEqual([]);

    fetchMock.mockResolvedValue(suspendedResponse());
    await expect(fetchSearXNG("test", "images", 30, breaker)).rejects.toThrow();

    // Without this an operator alerting on a non-healthy status has no way to
    // tell which engine pool is the one still failing.
    expect(getDegradedSearchTypes()).toEqual(["images"]);
  });

  it("ignores an entry that names no engine", async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 5 });
    const searchesWithoutResults = getSearchesWithoutResultsSinceLastRestart();
    fetchMock.mockResolvedValue(
      createMockResponse(
        JSON.stringify({ results: [], unresponsive_engines: [[""]] }),
      ),
    );

    // Nothing to report, so it takes the genuinely-empty path rather than
    // retrying and tallying under an empty engine name.
    await expect(fetchSearXNG("test", "text", 30, breaker)).resolves.toEqual({
      results: [],
    });
    expect(getSearchesWithoutResultsSinceLastRestart()).toBe(
      searchesWithoutResults + 1,
    );
    expect(getUnresponsiveEngineStats()[""]).toBeUndefined();
  });
});

describe("fetchSupplementarySearXNG", () => {
  const healthBookkeeping = () => ({
    degradedSearchTypes: getDegradedSearchTypes(),
    searchesWithUnresponsiveEngines:
      getSearchesWithUnresponsiveEnginesSinceLastRestart(),
    searchesWithoutResults: getSearchesWithoutResultsSinceLastRestart(),
    circuit: getSearchCircuitStats(),
  });

  it("makes one request and records nothing when the engines come back empty", async () => {
    fetchMock.mockResolvedValue(
      createMockResponse(
        JSON.stringify({
          results: [],
          unresponsive_engines: [["google", "Timeout"]],
        }),
      ),
    );
    const before = healthBookkeeping();

    await expect(
      fetchSupplementarySearXNG("site:example.com test", 30),
    ).resolves.toEqual([]);

    // The search it supplements already succeeded, so this request may not
    // retry, mark the engines degraded, or count toward opening the circuit.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(healthBookkeeping()).toEqual(before);
  });

  it("sends the time range it is given", async () => {
    fetchMock.mockResolvedValue(
      createMockResponse(JSON.stringify({ results: [] })),
    );

    await fetchSupplementarySearXNG(
      "site:example.com test",
      30,
      undefined,
      "week",
    );

    const url = new URL(String(fetchMock.mock.calls[0]?.[0] as string));
    expect(url.searchParams.get("time_range")).toBe("week");
  });

  it("sends the language it is given", async () => {
    fetchMock.mockResolvedValue(
      createMockResponse(JSON.stringify({ results: [] })),
    );

    await fetchSupplementarySearXNG(
      "site:example.com test",
      30,
      undefined,
      undefined,
      "pt-BR",
    );

    const url = new URL(String(fetchMock.mock.calls[0]?.[0] as string));
    expect(url.searchParams.get("language")).toBe("pt-BR");
  });

  it("fails on the first error status, without retrying", async () => {
    fetchMock.mockResolvedValue(createMockResponse("", false, 500));
    const before = healthBookkeeping();

    await expect(
      fetchSupplementarySearXNG("site:example.com test", 30),
    ).rejects.toThrow("SearXNG request failed with status 500");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(healthBookkeeping()).toEqual(before);
  });

  it("returns processed text results and passes its signal to the request", async () => {
    fetchMock.mockResolvedValue(successResponse());
    const controller = new AbortController();

    await expect(
      fetchSupplementarySearXNG("site:example.com test", 30, controller.signal),
    ).resolves.toEqual([["example", "example content", "https://example.com"]]);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ signal: controller.signal }),
    );
  });
});

/** A failed answer whose body records being cancelled. */
function failedResponseWithBody(status: number) {
  const cancel = vi.fn(() => Promise.resolve());
  const response = createMockResponse("", false, status);
  Object.defineProperty(response, "body", { value: { cancel } });
  return { response, cancel };
}

describe("search deadline", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("passes the signal to every SearXNG fetch", async () => {
    fetchMock.mockResolvedValue(successResponse());
    const { signal } = new AbortController();

    await fetchSearXNG("test", "text", 30, new CircuitBreaker(), signal);

    expect(fetchMock.mock.calls[0][1]?.signal).toBe(signal);
  });

  it("ends a stalled fetch when the signal fires and counts it against the circuit", async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 1 });
    const deadline = new AbortController();
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(init.signal?.reason),
          );
        }),
    );

    const search = fetchSearXNG("test", "text", 30, breaker, deadline.signal);
    const outcome = expect(search).rejects.toThrow("timed out");
    deadline.abort(new DOMException("timed out", "TimeoutError"));
    await outcome;

    expect(breaker.getState("searxng:text")).toBe("OPEN");
  });

  it("stops retrying when the signal fires during the backoff", async () => {
    fetchMock.mockResolvedValue(createMockResponse("", false, 500));
    const deadline = new AbortController();

    const search = fetchSearXNG(
      "test",
      "text",
      30,
      new CircuitBreaker(),
      deadline.signal,
    );
    const outcome = expect(search).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(500);
    deadline.abort(new DOMException("timed out", "TimeoutError"));
    await vi.runAllTimersAsync();
    await outcome;

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("failed response bodies", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("discards the body of each 500 that is retried", async () => {
    const first = failedResponseWithBody(500);
    const second = failedResponseWithBody(500);
    fetchMock
      .mockResolvedValueOnce(first.response)
      .mockResolvedValueOnce(second.response)
      .mockResolvedValueOnce(successResponse());

    const search = fetchSearXNG("test", "text", 30, new CircuitBreaker());
    await vi.runAllTimersAsync();
    await search;

    expect(first.cancel).toHaveBeenCalledTimes(1);
    expect(second.cancel).toHaveBeenCalledTimes(1);
  });

  it("discards the body of every 500 when the retries run out", async () => {
    const answers = Array.from({ length: 4 }, () =>
      failedResponseWithBody(500),
    );
    for (const { response } of answers)
      fetchMock.mockResolvedValueOnce(response);

    const search = fetchSearXNG("test", "text", 30, new CircuitBreaker());
    const outcome = expect(search).rejects.toThrow();
    await vi.runAllTimersAsync();
    await outcome;

    for (const { cancel } of answers) expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("discards the body of a 503 and keeps its message", async () => {
    const answer = failedResponseWithBody(503);
    fetchMock.mockResolvedValueOnce(answer.response);

    await expect(
      fetchSearXNG("test", "text", 30, new CircuitBreaker()),
    ).rejects.toThrow(/^SearXNG request failed with status 503$/);

    expect(answer.cancel).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("discards the body of a failed supplementary search", async () => {
    const answer = failedResponseWithBody(503);
    fetchMock.mockResolvedValueOnce(answer.response);

    await expect(fetchSupplementarySearXNG("test", 5)).rejects.toThrow(
      "SearXNG request failed with status 503",
    );

    expect(answer.cancel).toHaveBeenCalledTimes(1);
  });
});

describe("time_range parameter", () => {
  /** The query parameters of the SearXNG request the search just made. */
  function sentParams() {
    return new URL(fetchMock.mock.calls[0][0] as string).searchParams;
  }

  it("sends no time_range when the search asks for any time", async () => {
    fetchMock.mockResolvedValue(successResponse());

    await fetchSearXNG("test", "text", 30);

    expect(sentParams().has("time_range")).toBe(false);
    expect(sentParams().get("categories")).toBe("general");
  });

  it.each(["day", "week", "month", "year"] as const)(
    "sends time_range=%s next to the categories it already sent",
    async (timeRange) => {
      fetchMock.mockResolvedValue(successResponse());

      await fetchSearXNG(
        "test",
        "text",
        30,
        new CircuitBreaker(),
        undefined,
        timeRange,
      );

      expect(sentParams().get("time_range")).toBe(timeRange);
      expect(sentParams().get("categories")).toBe("general");
    },
  );

  it("sends it on an image search too", async () => {
    fetchMock.mockResolvedValue(successResponse());

    await fetchSearXNG(
      "test",
      "images",
      30,
      new CircuitBreaker(),
      undefined,
      "week",
    );

    expect(sentParams().get("time_range")).toBe("week");
    expect(sentParams().get("categories")).toBe("images,videos");
  });
});

describe("language parameter", () => {
  /** The query parameters of the SearXNG request the search just made. */
  const sentParams = () =>
    new URL(fetchMock.mock.calls[0][0] as string).searchParams;

  it("sends no language when the search asks for none", async () => {
    fetchMock.mockResolvedValue(successResponse());

    await fetchSearXNG("test", "text", 30);

    expect(sentParams().has("language")).toBe(false);
    // The `lang` parameter this service used to send is gone: SearXNG reads its
    // locale from `language` (`parse_lang` in `searx/webadapter.py`), so
    // `lang=auto` was never read and only hid the instance's own default.
    expect(sentParams().has("lang")).toBe(false);
    expect(sentParams().get("format")).toBe("json");
  });

  it.each(["pt-BR", "en-US", "de", "all", "auto"])(
    "sends language=%s next to the categories it already sent",
    async (language) => {
      fetchMock.mockResolvedValue(successResponse());

      await fetchSearXNG(
        "test",
        "text",
        30,
        new CircuitBreaker(),
        undefined,
        undefined,
        language,
      );

      expect(sentParams().get("language")).toBe(language);
      expect(sentParams().get("categories")).toBe("general");
    },
  );

  it("sends it on an image search, next to a time range", async () => {
    fetchMock.mockResolvedValue(successResponse());

    await fetchSearXNG(
      "test",
      "images",
      30,
      new CircuitBreaker(),
      undefined,
      "week",
      "pt-BR",
    );

    const params = sentParams();
    expect(params.get("categories")).toBe("images,videos");
    expect(params.get("time_range")).toBe("week");
    expect(params.get("language")).toBe("pt-BR");
  });
});
