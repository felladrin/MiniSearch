import type { PreviewServer, ViteDevServer } from "vite";

import { handleTokenVerification } from "./handleTokenVerification.ts";
import {
  recordThumbnailBlocked,
  recordThumbnailDropped,
  recordThumbnailFailed,
  recordThumbnailRequested,
} from "./searchesSinceLastRestart.ts";
import {
  sendFetchedResource,
  sendUncacheableJsonError,
} from "./utils/httpResponse.ts";
import { createLruCache } from "./utils/lruCache.ts";
import {
  RASTER_IMAGE_CONTENT_TYPES,
  fetchPinnedResource,
} from "./utils/pinnedResource.ts";
import { parseRequestUrl } from "./utils/requestUrl.ts";
import { safeEndResponse } from "./utils/streamUtils.ts";
import { thumbnailRateLimiter } from "./verifyTokenAndRateLimit.ts";

/**
 * Where each SSRF defense of this endpoint lives:
 *
 * - Private ranges (10/8, 172.16/12, 192.168/16), link-local including
 *   the cloud metadata address 169.254.169.254, loopback (127/8, ::1),
 *   CGNAT 100.64/10, multicast and reserved space, and the IPv4-mapped /
 *   IPv4-compatible IPv6 spellings: `BLOCKED_CIDRS` and `isBlockedAddress`
 *   in `server/utils/publicUrl.ts`, enforced per hop by
 *   `resolvePublicUrlAndAddress`. NAT64/6to4/Teredo are refused wholesale
 *   because an embedded IPv4 cannot be vetted.
 * - DNS rebinding: closed. The vetted address is pinned to the socket by
 *   `requestPinnedToVettedAddress` (`server/utils/pinnedFetch.ts`); the
 *   connect never re-resolves, so a second, private DNS answer cannot be
 *   reached. TLS SNI and certificate verification still run against the
 *   original hostname, as does the `Host` header.
 * - URL length: `MAX_THUMBNAIL_URL_LENGTH` (2048), refused before any
 *   work is done.
 * - Schemes: http/https only, in `resolvePublicUrlAndAddress`.
 * - Redirects: followed by hand in `fetchPinnedResource`
 *   (`server/utils/pinnedFetch.ts`), every hop re-validated under one shared
 *   deadline.
 * - Content-Type: `RASTER_IMAGE_CONTENT_TYPES`, raster only; SVG is deliberately
 *   excluded because served same-origin it is a script-carrying document.
 * - Response size: `MAX_THUMBNAIL_BYTES`, read through `readCappedStream`
 *   inside `fetchPinnedResource`; a body over the cap is refused, never
 *   served or cached cut off.
 * - Timeout: `THUMBNAIL_TIMEOUT_MS`, shared across DNS and every hop.
 * - Rate limiting: per client IP via `thumbnailRateLimiter`, a dedicated
 *   60-per-10s budget so a grid of tiles cannot exhaust the search
 *   budget. There is no separate global limiter: the per-client limiter
 *   plus the shared token gate bound the total, and a global cap would let
 *   one caller's grid starve every other user's tiles.
 *
 * Residual risk: the endpoint fetches arbitrary public URLs, so a caller can
 * use it to GET any public host — bounded by the rate limiter, the size cap
 * and the timeout, and useful only for raster images. The pinned address is
 * the one DNS gave at vetting time; a host whose DNS later repoints stays
 * unreachable here until its records are re-checked, which is the pin
 * working, not failing. Content itself is untrusted: served same-origin, it
 * carries `nosniff` and a sandbox CSP, and only raster types pass the
 * allowlist, so no script-carrying format reaches a browser. `/page-content`
 * does not pin, so it keeps the rebinding window (see `resolvePublicUrl`'s
 * docstring).
 */

/**
 * Off the critical path: the search response does not wait on a thumbnail,
 * so the budget is set against how long a user tolerates a placeholder tile,
 * not against the whole grid. It bounds the redirect hops too, DNS included.
 */
const THUMBNAIL_TIMEOUT_MS = 3000;
const MAX_THUMBNAIL_REDIRECTS = 3;
const MAX_THUMBNAIL_BYTES = 500_000;
/** Matches the cap `/page-content` puts on its client-supplied URLs. */
const MAX_THUMBNAIL_URL_LENGTH = 2048;

/**
 * In-process LRU in front of the upstream hosts: re-running a search,
 * restoring history and the browser's own cache all miss at the same time
 * after a restart, and a thumbnail host should not be asked for the same
 * bytes twice while they are still held.
 */
const MAX_CACHE_ENTRIES = 100;
const MAX_CACHE_BYTES = 50 * 1024 * 1024;

interface CachedThumbnail {
  bytes: Uint8Array;
  contentType: string;
}

const thumbnailCache = createLruCache<CachedThumbnail>({
  maxEntries: MAX_CACHE_ENTRIES,
  maxBytes: MAX_CACHE_BYTES,
  sizeOf: (entry) => entry.bytes.byteLength,
});

export function getThumbnailCacheLimits(): {
  entries: number;
  bytes: number;
} {
  return { entries: MAX_CACHE_ENTRIES, bytes: MAX_CACHE_BYTES };
}

/**
 * Drops the in-process cache. The cache is module state, so tests that care
 * about exact entry counts need a clean slate.
 */
export function resetThumbnailCache(): void {
  thumbnailCache.clear();
}

/**
 * Serves `/thumbnail?u=<url>`: one search-result thumbnail at a time, behind
 * the same token verification as `/search` (on its own rate-limit budget,
 * since one grid fans out into up to 30 of these), with an in-process LRU in
 * front of the upstream host. The search endpoint returns thumbnail URLs as
 * they came back from SearXNG; the client loads each tile from here, so a
 * dead thumbnail host delays one tile instead of the whole grid.
 */
export function thumbnailEndpointServerHook<
  T extends ViteDevServer | PreviewServer,
>(server: T) {
  server.middlewares.use(async (request, response, next) => {
    if (!request.url?.startsWith("/thumbnail")) return next();
    if (new URL(request.url, "http://localhost").pathname !== "/thumbnail") {
      return next();
    }

    try {
      const url = parseRequestUrl(request);
      if (!url) {
        sendUncacheableJsonError(response, 400, "Malformed request");
        return;
      }

      const { shouldContinue } = await handleTokenVerification(
        url.searchParams.get("token"),
        response,
        request,
        { limiter: thumbnailRateLimiter },
      );

      if (!shouldContinue) return;

      const rawTarget = url.searchParams.get("u");
      if (!rawTarget) {
        sendUncacheableJsonError(response, 400, "Missing thumbnail URL");
        return;
      }

      if (rawTarget.length > MAX_THUMBNAIL_URL_LENGTH) {
        sendUncacheableJsonError(response, 400, "Thumbnail URL too long");
        return;
      }

      recordThumbnailRequested();

      const cached = thumbnailCache.get(rawTarget);
      if (cached) {
        sendFetchedResource(response, cached, "private, max-age=3600");
        return;
      }

      const outcome = await fetchPinnedResource(rawTarget, {
        timeoutMs: THUMBNAIL_TIMEOUT_MS,
        maxRedirects: MAX_THUMBNAIL_REDIRECTS,
        maxBytes: MAX_THUMBNAIL_BYTES,
        contentTypes: RASTER_IMAGE_CONTENT_TYPES,
      });

      if (outcome.kind === "blocked") {
        recordThumbnailBlocked();
        // `dropped` is the total of what never reached the client, blocked
        // included, so `requested` minus `dropped` stays the served count.
        recordThumbnailDropped();
        // Covers both refusals resolvePublicUrlAndAddress reports the same
        // way: a host in private space and a host that does not resolve.
        sendUncacheableJsonError(
          response,
          403,
          "Refusing to fetch a thumbnail from a non-public or unresolvable address",
        );
        return;
      }

      if (outcome.kind === "failed") {
        recordThumbnailDropped();
        recordThumbnailFailed(outcome.failure);
        sendUncacheableJsonError(
          response,
          502,
          "Thumbnail could not be fetched",
        );
        return;
      }

      // Failures are never cached: a transient upstream refusal must be able
      // to recover on the next tile load.
      const entry: CachedThumbnail = {
        bytes: outcome.bytes,
        contentType: outcome.contentType,
      };
      thumbnailCache.set(rawTarget, entry);
      sendFetchedResource(response, entry, "private, max-age=3600");
    } catch {
      // Vite's connect stack does not await async middleware, so a throw here
      // would be an unhandled rejection that takes the process down.
      response.statusCode = 500;
      safeEndResponse(
        response,
        JSON.stringify({ error: "Internal server error" }),
      );
    }
  });
}
