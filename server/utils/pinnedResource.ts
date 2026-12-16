import type { IncomingMessage } from "node:http";

import {
  readCappedStream,
  requestPinnedToVettedAddress,
} from "./pinnedFetch.ts";
import {
  resolvePublicUrlAndAddress,
  resolveWithinDeadline,
} from "./publicUrl.ts";

/**
 * Why a pinned fetch ran and still produced no bytes, as a closed vocabulary.
 * The raw detail behind any of them (a status, a content type, a socket error
 * name) is upstream-controlled text, so a caller that publishes a reason
 * publishes the category and keeps the string to itself.
 */
export type PinnedResourceFailure =
  | "timeout"
  | "network"
  | "upstreamStatus"
  | "contentType"
  | "tooLarge"
  | "empty"
  | "redirect";

export type PinnedResourceOutcome =
  | { kind: "resource"; bytes: Uint8Array; contentType: string }
  | { kind: "blocked" }
  | { kind: "failed"; failure: PinnedResourceFailure };

/**
 * Raster types only, by name: the body goes back to a browser on this
 * instance's own origin, and an SVG loaded by direct navigation is a document
 * whose scripts would run there.
 */
export const RASTER_IMAGE_CONTENT_TYPES = [
  "image/avif",
  "image/bmp",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/vnd.microsoft.icon",
  "image/webp",
  "image/x-icon",
];

export interface PinnedResourceOptions {
  /**
   * Bounds DNS and every redirect hop together, so a host that answers 302s
   * cannot buy a fresh budget per hop.
   */
  timeoutMs: number;
  maxRedirects: number;
  maxBytes: number;
  /**
   * Accepted types, lowercase and without parameters, so `image/png; charset=
   * utf-8` matches `image/png`. A type outside the list is refused rather than
   * served: the response goes back to a browser on this instance's own origin.
   */
  contentTypes: readonly string[];
  /**
   * Set when only the head of the body is wanted, where a read that ends at the
   * cap is the expected result rather than a failure. An image cut at the cap
   * is a damaged image, so a caller fetching one leaves this off.
   */
  allowTruncated?: boolean;
  /**
   * A caller that fetches several resources for one answer passes its own
   * deadline, so the chain shares one budget instead of each fetch buying a
   * fresh `timeoutMs`.
   */
  deadline?: AbortSignal;
}

/**
 * GETs `rawUrl` and returns the body it answered with, or why it did not.
 *
 * Redirects are followed by hand, the way `pageContentService` follows them:
 * `redirect: "follow"` would let a public host bounce the server into a private
 * address. Every hop is vetted again under one shared deadline and pinned to
 * the address that was vetted, so the address checked is the address reached.
 *
 * The URL is usually caller-supplied, so a failure is reported as a category
 * and nothing about it is logged here: the URL may be downstream of something
 * private, and this module is the one place every caller shares.
 */
export async function fetchPinnedResource(
  rawUrl: string,
  options: PinnedResourceOptions,
): Promise<PinnedResourceOutcome> {
  let target = rawUrl;
  const timeout = AbortSignal.timeout(options.timeoutMs);
  const deadline = options.deadline
    ? AbortSignal.any([timeout, options.deadline])
    : timeout;
  // Whichever of the two fired, the fetch was lost to running out of time.
  const ranOutOfTime = () =>
    timeout.aborted || options.deadline?.aborted === true;

  for (let hop = 0; hop <= options.maxRedirects; hop++) {
    let url: URL;
    let address: string;
    try {
      ({ url, address } = await resolveWithinDeadline(
        deadline,
        resolvePublicUrlAndAddress(target),
      ));
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") {
        return { kind: "failed", failure: "timeout" };
      }
      return { kind: "blocked" };
    }

    let response: IncomingMessage;
    try {
      response = await requestPinnedToVettedAddress(url, address, {
        signal: deadline,
      });
    } catch {
      // Once the shared deadline has fired, whatever the socket called it,
      // the body was lost to the timeout the constant is there to tune.
      return {
        kind: "failed",
        failure: ranOutOfTime() ? "timeout" : "network",
      };
    }

    const location = response.headers.location;
    if (isRedirect(response.statusCode ?? 0) && location) {
      // Tear the socket down rather than drain a body nobody asked for.
      response.destroy();
      try {
        target = new URL(location, url).toString();
      } catch {
        return { kind: "failed", failure: "redirect" };
      }
      continue;
    }

    const status = response.statusCode ?? 0;
    if (status < 200 || status >= 300) {
      response.destroy();
      return { kind: "failed", failure: "upstreamStatus" };
    }

    const normalizedType = (response.headers["content-type"] ?? "")
      .split(";")[0]
      .trim()
      .toLowerCase();
    if (!options.contentTypes.includes(normalizedType)) {
      response.destroy();
      return { kind: "failed", failure: "contentType" };
    }

    let bytes: Uint8Array;
    let truncated: boolean;
    try {
      ({ bytes, truncated } = await readCappedStream(
        response,
        options.maxBytes,
      ));
    } catch {
      return {
        kind: "failed",
        failure: ranOutOfTime() ? "timeout" : "network",
      };
    }

    if (truncated && !options.allowTruncated) {
      return { kind: "failed", failure: "tooLarge" };
    }

    if (bytes.byteLength === 0) {
      return { kind: "failed", failure: "empty" };
    }

    return { kind: "resource", bytes, contentType: normalizedType };
  }

  return { kind: "failed", failure: "redirect" };
}

function isRedirect(status: number): boolean {
  return status >= 300 && status < 400 && status !== 304;
}
