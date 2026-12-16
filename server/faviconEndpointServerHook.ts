import type { PreviewServer, ViteDevServer } from "vite";

import { fetchFavicon } from "./faviconService.ts";
import { handleTokenVerification } from "./handleTokenVerification.ts";
import {
  recordFaviconBlocked,
  recordFaviconDropped,
  recordFaviconRequested,
} from "./searchesSinceLastRestart.ts";
import {
  sendFetchedResource,
  sendUncacheableJsonError,
} from "./utils/httpResponse.ts";
import { parseRequestUrl } from "./utils/requestUrl.ts";
import { safeEndResponse } from "./utils/streamUtils.ts";
import { faviconRateLimiter } from "./verifyTokenAndRateLimit.ts";

/**
 * An origin is a scheme, a host and at most a port. The SSRF guard is
 * `fetchPinnedResource`'s; this endpoint only narrows its input to an origin.
 */
const MAX_FAVICON_ORIGIN_LENGTH = 512;

/**
 * `raw` as an origin, or `null` when it carries anything more: a result's path
 * and query are downstream of what someone searched for, so they are refused
 * here rather than dropped, and never reach the site.
 */
function toFaviconOrigin(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (url.pathname !== "" && url.pathname !== "/") return null;
  if (url.search || url.hash) return null;

  return url.origin;
}

/**
 * Serves `/favicon?u=<origin>`: the icon of one search result's site, behind
 * the same token verification as `/search` and on its own rate-limit budget,
 * since a page of results fans out into up to 30 of these.
 */
export function faviconEndpointServerHook<
  T extends ViteDevServer | PreviewServer,
>(server: T) {
  server.middlewares.use(async (request, response, next) => {
    // jscpd:ignore-start
    // The same head `/thumbnail` runs.
    if (!request.url?.startsWith("/favicon")) return next();
    if (new URL(request.url, "http://localhost").pathname !== "/favicon") {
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
        { limiter: faviconRateLimiter },
      );

      if (!shouldContinue) return;
      // jscpd:ignore-end

      const rawOrigin = url.searchParams.get("u");
      if (!rawOrigin) {
        sendUncacheableJsonError(response, 400, "Missing favicon URL");
        return;
      }

      if (rawOrigin.length > MAX_FAVICON_ORIGIN_LENGTH) {
        sendUncacheableJsonError(response, 400, "Favicon URL too long");
        return;
      }

      const origin = toFaviconOrigin(rawOrigin);
      if (!origin) {
        sendUncacheableJsonError(
          response,
          400,
          "Favicon URL must be an http(s) origin",
        );
        return;
      }

      recordFaviconRequested();
      const outcome = await fetchFavicon(origin);
      if (outcome.kind !== "icon") recordFaviconDropped();

      if (outcome.kind === "blocked") {
        recordFaviconBlocked();
        sendUncacheableJsonError(
          response,
          403,
          "Refusing to fetch a favicon from a non-public or unresolvable address",
        );
        return;
      }

      if (outcome.kind === "missing") {
        sendUncacheableJsonError(
          response,
          404,
          "No favicon found for this site",
        );
        return;
      }

      if (outcome.kind === "failed") {
        sendUncacheableJsonError(response, 502, "Favicon could not be fetched");
        return;
      }

      // A day rather than the hour `/thumbnail` allows: an icon changes when a
      // site rebrands, not when it edits a page.
      sendFetchedResource(response, outcome, "private, max-age=86400");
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
