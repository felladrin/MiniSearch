import type { ServerResponse } from "node:http";

import type { ZodError } from "zod";

import { safeEndResponse } from "./streamUtils.ts";

/**
 * Sends a JSON error response, guarding against a response that already began
 * writing.
 */
export function sendJsonError(
  response: ServerResponse,
  statusCode: number,
  payload: Record<string, unknown>,
): void {
  if (response.headersSent) {
    safeEndResponse(response);
    return;
  }

  response.statusCode = statusCode;
  response.setHeader("Content-Type", "application/json");
  safeEndResponse(response, JSON.stringify(payload));
}

/**
 * A JSON error an endpoint whose answers must not be cached: a refusal or an
 * upstream failure is not a stable property of what was asked for, so the
 * browser has to ask again rather than replay the last verdict.
 */
export function sendUncacheableJsonError(
  response: ServerResponse,
  statusCode: number,
  error: string,
): void {
  response.setHeader("Cache-Control", "no-store");
  sendJsonError(response, statusCode, { error });
}

/**
 * Serves bytes another host sent, back on this origin. `nosniff` and a sandbox
 * CSP sit on top of the caller's content-type allowlist, because the browser
 * would otherwise read them as a document of this origin, and an SVG among
 * them would run its scripts here.
 *
 * Private, so one browser does not hand another user's bytes to it: the
 * in-process cache in front of these endpoints is shared across sessions, but
 * it only holds bytes the upstream already published.
 */
export function sendFetchedResource(
  response: ServerResponse,
  resource: { bytes: Uint8Array; contentType: string },
  cacheControl: string,
): void {
  response.statusCode = 200;
  response.setHeader("Content-Type", resource.contentType);
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
  response.setHeader("Cache-Control", cacheControl);
  response.end(Buffer.from(resource.bytes));
}

export function sendValidationError(
  response: ServerResponse,
  error: ZodError,
): void {
  sendJsonError(response, 400, { error: error.issues[0].message });
}
