import type { IncomingMessage } from "node:http";

import { describe, expect, it, vi } from "vite-plus/test";

// jscpd:ignore-start
// Each file writes its own vi.mock calls, because vitest hoists them above the
// imports, and each needs its own `vi.hoisted` handle above them, so there is
// no shared body left to extract. The pinned-request seam is the same in every
// endpoint test that mocks one.
const lookupMock = vi.hoisted(() => vi.fn());

vi.mock("node:dns/promises", () => ({
  default: { lookup: lookupMock },
  lookup: lookupMock,
}));

vi.mock("./handleTokenVerification", () => ({
  handleTokenVerification: vi.fn(),
}));

// The hook's connect goes through the pinned request, so that is the seam
// under test here; the capped reader stays real so the size-cap semantics
// this file asserts are the shipped ones. The pin itself is covered by
// pinnedFetch.test.ts.
const pinnedRequestMock = vi.hoisted(() => vi.fn());

vi.mock("./utils/pinnedFetch", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./utils/pinnedFetch.ts")>();
  return {
    ...actual,
    requestPinnedToVettedAddress: pinnedRequestMock,
  };
});
// jscpd:ignore-end

import { faviconEndpointServerHook } from "./faviconEndpointServerHook";
import { handleTokenVerification } from "./handleTokenVerification";
import {
  createRequest,
  createResponse,
  expectBadHostRejected,
  fakeIncoming,
  getRegisteredHookHandler,
  sendThroughHook,
  endpointTestCase,
} from "./hookTestUtils";
import { getFaviconStats } from "./searchesSinceLastRestart";

function getRegisteredHandler() {
  return getRegisteredHookHandler(faviconEndpointServerHook);
}

function requestUrlFor(origin: string): string {
  return `/favicon?u=${encodeURIComponent(origin)}&token=abc`;
}

/**
 * Sends `path` through the hook; returns the response and the `next` it was
 * given. Registers a fresh hook per call; the icon cache is module state, so
 * calls still share it.
 */
async function requestPath(path: string) {
  return await sendThroughHook(getRegisteredHandler(), path);
}

/** The icon cache is keyed on the origin, so each test aims at its own. */
let originCounter = 0;
function publicOrigin(): string {
  originCounter += 1;
  return `https://site${originCounter}.example.com`;
}

async function requestFavicon(origin = publicOrigin()) {
  return (await requestPath(requestUrlFor(origin))).response;
}

function iconResponse(
  bytes: Uint8Array<ArrayBuffer> = new Uint8Array([1, 2, 3]),
  contentType = "image/x-icon",
): IncomingMessage {
  return fakeIncoming(bytes, 200, { "content-type": contentType });
}

function htmlResponse(html: string): IncomingMessage {
  return fakeIncoming(new TextEncoder().encode(html), 200, {
    "content-type": "text/html; charset=utf-8",
  });
}

function notFound(): IncomingMessage {
  return fakeIncoming(new Uint8Array(), 404, {});
}

/** Answers by path, so one test can shape a whole favicon chain. */
function answerWith(
  routes: Record<string, IncomingMessage | (() => IncomingMessage)>,
) {
  pinnedRequestMock.mockImplementation(async (url: URL) => {
    const route = routes[url.pathname];
    if (!route) throw new Error(`Unexpected request: ${url.pathname}`);
    return typeof route === "function" ? route() : route;
  });
}

function requestedPaths(): string[] {
  return pinnedRequestMock.mock.calls.map(([url]) => url.pathname);
}

describe("faviconEndpointServerHook", () => {
  const logged = endpointTestCase({
    pinnedRequest: pinnedRequestMock,
    dnsLookup: lookupMock,
    handleTokenVerification: vi.mocked(handleTokenVerification),
  });

  it("passes through requests that aren't under /favicon", async () => {
    const { next } = await requestPath("/");
    expect(next).toHaveBeenCalledTimes(1);

    // The app's own icons live beside the endpoint, not on it.
    await requestPath("/favicon.png");
    await requestPath("/favicon.svg");
    expect(pinnedRequestMock).not.toHaveBeenCalled();
  });

  it("rejects a request whose Host header cannot be parsed", async () => {
    await expectBadHostRejected(
      getRegisteredHandler(),
      requestUrlFor(publicOrigin()),
      handleTokenVerification as never,
    );
  });

  it("verifies through the favicon's own rate-limit budget", async () => {
    answerWith({ "/favicon.ico": iconResponse() });
    const { faviconRateLimiter } = await import("./verifyTokenAndRateLimit");

    await requestFavicon();

    // The separate budget rests on this wiring: drop the options argument and
    // a page of icons draws from the search budget again.
    expect(vi.mocked(handleTokenVerification)).toHaveBeenCalledWith(
      "abc",
      expect.anything(),
      expect.anything(),
      { limiter: faviconRateLimiter },
    );
  });

  it("answers 400 when the origin is missing", async () => {
    const { response } = await requestPath("/favicon?token=abc");

    expect(response.statusCode).toBe(400);
    expect(response.end).toHaveBeenCalledWith(
      JSON.stringify({ error: "Missing favicon URL" }),
    );
    expect(pinnedRequestMock).not.toHaveBeenCalled();
  });

  it("answers 400 when the origin is longer than an origin can be", async () => {
    const { response } = await requestPath(
      requestUrlFor(`https://${"a".repeat(600)}.example.com`),
    );

    expect(response.statusCode).toBe(400);
    expect(response.end).toHaveBeenCalledWith(
      JSON.stringify({ error: "Favicon URL too long" }),
    );
    expect(pinnedRequestMock).not.toHaveBeenCalled();
  });

  it("answers 400 when u carries a path, a query or credentials", async () => {
    // The endpoint takes an origin, so a result's URL — which is what a
    // caller would otherwise pass — never reaches the site it names.
    for (const value of [
      "https://example.com/page",
      "https://example.com/?q=secret",
      "https://example.com/#fragment",
      "https://user:pass@example.com",
    ]) {
      const { response } = await requestPath(requestUrlFor(value));

      expect(response.statusCode, value).toBe(400);
      expect(response.end).toHaveBeenCalledWith(
        JSON.stringify({ error: "Favicon URL must be an http(s) origin" }),
      );
    }

    expect(pinnedRequestMock).not.toHaveBeenCalled();
  });

  it("answers 400 when u is not an http(s) URL", async () => {
    for (const value of [
      "file:///etc/passwd",
      "not a url",
      "data:text/plain,x",
    ]) {
      const { response } = await requestPath(requestUrlFor(value));

      expect(response.statusCode, value).toBe(400);
    }

    expect(pinnedRequestMock).not.toHaveBeenCalled();
  });

  it("refuses an origin in private space before any request", async () => {
    const response = await requestFavicon("http://169.254.169.254");

    expect(response.statusCode).toBe(403);
    expect(pinnedRequestMock).not.toHaveBeenCalled();
  });

  it("refuses a redirect into private space", async () => {
    answerWith({
      "/favicon.ico": () =>
        fakeIncoming(new Uint8Array(), 302, {
          location: "http://10.0.0.1/favicon.ico",
        }),
    });

    const response = await requestFavicon();

    expect(response.statusCode).toBe(403);
  });

  it("serves the site's own /favicon.ico", async () => {
    answerWith({ "/favicon.ico": iconResponse() });

    const response = await requestFavicon();

    expect(response.statusCode).toBe(200);
    expect(response.setHeader).toHaveBeenCalledWith(
      "Content-Type",
      "image/x-icon",
    );
    expect(response.setHeader).toHaveBeenCalledWith(
      "X-Content-Type-Options",
      "nosniff",
    );
    expect(response.setHeader).toHaveBeenCalledWith(
      "Content-Security-Policy",
      "default-src 'none'; sandbox",
    );
    expect(response.setHeader).toHaveBeenCalledWith(
      "Cache-Control",
      "private, max-age=86400",
    );
    expect(response.end).toHaveBeenCalledWith(Buffer.from([1, 2, 3]));
  });

  it("asks the origin once for an icon another search also asked for", async () => {
    const origin = publicOrigin();
    answerWith({ "/favicon.ico": iconResponse });

    const first = await requestFavicon(origin);
    const second = await requestFavicon(origin);

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(pinnedRequestMock).toHaveBeenCalledTimes(1);
    expect(pinnedRequestMock.mock.calls[0][0].href).toBe(
      `${origin}/favicon.ico`,
    );
  });

  it("reads the icons a site declares when it serves no /favicon.ico", async () => {
    const origin = publicOrigin();
    answerWith({
      "/favicon.ico": notFound,
      "/": () =>
        htmlResponse(
          `<html><head><link rel="apple-touch-icon" href="/touch.png">` +
            `<link rel="stylesheet" href="/app.css"></head></html>`,
        ),
      "/touch.png": iconResponse(new Uint8Array([9]), "image/png"),
    });

    const response = await requestFavicon(origin);

    expect(response.statusCode).toBe(200);
    expect(response.setHeader).toHaveBeenCalledWith(
      "Content-Type",
      "image/png",
    );
    expect(response.end).toHaveBeenCalledWith(Buffer.from([9]));
  });

  it("resolves a declared icon against the origin and stops at the first one", async () => {
    answerWith({
      "/favicon.ico": notFound,
      "/": () =>
        htmlResponse(
          `<link rel="icon" href="static/favicon.png">` +
            `<link rel="shortcut icon" href="/other.png">`,
        ),
      "/static/favicon.png": iconResponse(new Uint8Array([7]), "image/png"),
    });

    const response = await requestFavicon();

    expect(response.statusCode).toBe(200);
    expect(requestedPaths()).toEqual([
      "/favicon.ico",
      "/",
      "/static/favicon.png",
    ]);
    expect(response.end).toHaveBeenCalledWith(Buffer.from([7]));
  });

  it("answers 404 when a site declares only icons it may not serve", async () => {
    // An SVG is a script-carrying document once served on this origin.
    answerWith({
      "/favicon.ico": notFound,
      "/": () =>
        htmlResponse(`<link rel="icon" type="image/svg+xml" href="/icon.svg">`),
      "/icon.svg": () =>
        fakeIncoming(
          new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"),
          200,
          { "content-type": "image/svg+xml" },
        ),
    });

    const response = await requestFavicon();

    expect(response.statusCode).toBe(404);
    expect(response.end).toHaveBeenCalledWith(
      JSON.stringify({ error: "No favicon found for this site" }),
    );
    expect(response.setHeader).toHaveBeenCalledWith(
      "Cache-Control",
      "no-store",
    );
  });

  it("answers 404 when the site declares no icon at all", async () => {
    answerWith({ "/favicon.ico": notFound, "/": () => htmlResponse("<html>") });

    const response = await requestFavicon();

    expect(response.statusCode).toBe(404);
  });

  it("answers 404 when the site has no document to read either", async () => {
    // It answered, so there is nothing to fetch: not a failure to reach it.
    answerWith({ "/favicon.ico": notFound, "/": notFound });

    const response = await requestFavicon();

    expect(response.statusCode).toBe(404);
  });

  it("answers 502 when the site cannot be reached", async () => {
    pinnedRequestMock.mockRejectedValue(new Error("ECONNREFUSED"));

    const response = await requestFavicon();

    expect(response.statusCode).toBe(502);
    expect(response.end).toHaveBeenCalledWith(
      JSON.stringify({ error: "Favicon could not be fetched" }),
    );
    expect(response.setHeader).toHaveBeenCalledWith(
      "Cache-Control",
      "no-store",
    );
  });

  it("refuses an icon over the byte cap instead of serving it cut off", async () => {
    answerWith({ "/favicon.ico": () => iconResponse(new Uint8Array(200_001)) });

    const response = await requestFavicon();

    expect(response.statusCode).toBe(502);
  });

  it("still reads the links of a page cut off at its cap", async () => {
    // Only the head is wanted, so a page past the cap is read as far as it
    // goes rather than refused.
    const padding = "a".repeat(64 * 1024);
    answerWith({
      "/favicon.ico": notFound,
      "/": () =>
        htmlResponse(`<link rel="icon" href="/late.png">${padding}<p>body</p>`),
      "/late.png": iconResponse(new Uint8Array([5]), "image/png"),
    });

    const response = await requestFavicon();

    expect(response.statusCode).toBe(200);
    expect(response.end).toHaveBeenCalledWith(Buffer.from([5]));
  });

  it("answers 502 once the whole chain has run out of time", async () => {
    vi.useFakeTimers();
    pinnedRequestMock.mockImplementation(
      (_url: URL, _address: string, options: { signal?: AbortSignal }) =>
        new Promise<IncomingMessage>((_resolve, reject) => {
          options.signal?.addEventListener("abort", () =>
            reject(new Error("aborted")),
          );
        }),
    );

    const response = createResponse();
    const handled = getRegisteredHandler()(
      createRequest(requestUrlFor(publicOrigin())),
      response,
      vi.fn(),
    );
    await vi.advanceTimersByTimeAsync(3000);
    await handled;

    expect(response.statusCode).toBe(502);
    vi.useRealTimers();
  });

  it("skips mask-icon, which is always an SVG, when picking candidates", async () => {
    answerWith({
      "/favicon.ico": notFound,
      "/": () =>
        htmlResponse(
          `<link rel="mask-icon" href="/a.svg">` +
            `<link rel="mask-icon" href="/b.svg">` +
            `<link rel="mask-icon" href="/c.svg">` +
            `<link rel="icon" href="/real.png">`,
        ),
      "/real.png": iconResponse(new Uint8Array([4]), "image/png"),
    });

    const response = await requestFavicon();

    expect(response.statusCode).toBe(200);
    expect(requestedPaths()).toEqual(["/favicon.ico", "/", "/real.png"]);
  });

  it("answers 404 when the only declared icon is a data: URI", async () => {
    answerWith({
      "/favicon.ico": notFound,
      "/": () =>
        htmlResponse(`<link rel="icon" href="data:image/png;base64,AA==">`),
    });

    const response = await requestFavicon();

    expect(response.statusCode).toBe(404);
    expect(pinnedRequestMock).toHaveBeenCalledTimes(2);
  });

  it("answers 404 when the site's root is not an HTML document", async () => {
    answerWith({
      "/favicon.ico": notFound,
      "/": () =>
        fakeIncoming(new TextEncoder().encode("{}"), 200, {
          "content-type": "application/json",
        }),
    });

    const response = await requestFavicon();

    expect(response.statusCode).toBe(404);
  });

  it("remembers a site with no icon instead of probing it on every search", async () => {
    const origin = publicOrigin();
    answerWith({ "/favicon.ico": notFound, "/": () => htmlResponse("<html>") });

    expect((await requestFavicon(origin)).statusCode).toBe(404);
    expect((await requestFavicon(origin)).statusCode).toBe(404);

    expect(pinnedRequestMock).toHaveBeenCalledTimes(2);
  });

  it("probes a site with no icon again once the hour is up", async () => {
    vi.useFakeTimers();
    const origin = publicOrigin();
    answerWith({ "/favicon.ico": notFound, "/": () => htmlResponse("<html>") });

    await requestFavicon(origin);
    vi.setSystemTime(Date.now() + 60 * 60 * 1000 + 1);
    await requestFavicon(origin);

    expect(pinnedRequestMock).toHaveBeenCalledTimes(4);
    vi.useRealTimers();
  });

  it("does not remember a site that could not be reached", async () => {
    const origin = publicOrigin();
    pinnedRequestMock.mockRejectedValueOnce(new Error("ECONNREFUSED"));
    pinnedRequestMock.mockRejectedValueOnce(new Error("ECONNREFUSED"));

    expect((await requestFavicon(origin)).statusCode).toBe(502);

    answerWith({ "/favicon.ico": iconResponse() });
    expect((await requestFavicon(origin)).statusCode).toBe(200);
  });

  it("does not remember a site whose declared icon could not be reached", async () => {
    const origin = publicOrigin();
    answerWith({
      "/favicon.ico": notFound,
      "/": () => htmlResponse(`<link rel="icon" href="/icon.png">`),
      "/icon.png": () => {
        throw new Error("ECONNRESET");
      },
    });

    expect((await requestFavicon(origin)).statusCode).toBe(502);
    await requestFavicon(origin);

    expect(pinnedRequestMock).toHaveBeenCalledTimes(6);
  });

  it("counts requests, drops, blocks and probe failures for /status", async () => {
    const before = getFaviconStats();
    answerWith({ "/favicon.ico": notFound, "/": () => htmlResponse("<html>") });

    await requestFavicon();
    await requestFavicon("http://10.0.0.1");

    const after = getFaviconStats();
    expect(after.requested - before.requested).toBe(2);
    expect(after.dropped - before.dropped).toBe(2);
    expect(after.blocked - before.blocked).toBe(1);
    expect(after.failedBy.upstreamStatus - before.failedBy.upstreamStatus).toBe(
      1,
    );
  });

  it("leaves nothing about the origin in the log", async () => {
    const origin = publicOrigin();
    answerWith({ "/favicon.ico": iconResponse() });

    await requestFavicon(origin);

    expect(logged.lines()).toEqual([]);
  });
});
