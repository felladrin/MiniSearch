import type { PinnedResourceFailure } from "./utils/pinnedResource.ts";

/** The two engine pools SearXNG is asked for, which fail independently. */
export type SearchType = "text" | "images";

let textualSearchesSinceLastRestart = 0;
let graphicalSearchesSinceLastRestart = 0;

/** Textual searches since the last restart; the counter stands in for a log line and the query is never recorded. */
export function getTextualSearchesSinceLastRestart() {
  return textualSearchesSinceLastRestart;
}

export function incrementTextualSearchesSinceLastRestart() {
  textualSearchesSinceLastRestart++;
}

export function getGraphicalSearchesSinceLastRestart() {
  return graphicalSearchesSinceLastRestart;
}

export function incrementGraphicalSearchesSinceLastRestart() {
  graphicalSearchesSinceLastRestart++;
}

// The three counters below stand in for per-search log lines, which would carry
// the query text: how often each case happens is what anyone acts on, and that
// survives without recording what was searched for.

let searchesWithoutResultsSinceLastRestart = 0;
let searchesWithUnresponsiveEnginesSinceLastRestart = 0;
let searchesWithAllResultsDiscardedSinceLastRestart = 0;

export function getSearchesWithoutResultsSinceLastRestart() {
  return searchesWithoutResultsSinceLastRestart;
}

export function incrementSearchesWithoutResultsSinceLastRestart() {
  searchesWithoutResultsSinceLastRestart++;
}

export function getSearchesWithUnresponsiveEnginesSinceLastRestart() {
  return searchesWithUnresponsiveEnginesSinceLastRestart;
}

export function incrementSearchesWithUnresponsiveEnginesSinceLastRestart() {
  searchesWithUnresponsiveEnginesSinceLastRestart++;
}

export function getSearchesWithAllResultsDiscardedSinceLastRestart() {
  return searchesWithAllResultsDiscardedSinceLastRestart;
}

export function incrementSearchesWithAllResultsDiscardedSinceLastRestart() {
  searchesWithAllResultsDiscardedSinceLastRestart++;
}

// The fallback is only consulted after SearXNG has already failed, so these two
// say whether the second source pulls its weight: served is a search the caller
// got anyway, failed is one that still ended as a 502, including a search whose
// SearXNG retries left the deadline too little time to ask the fallback at all.
// A search with the fallback off, or an image search, lands in neither.
let searchesServedByFallback = 0;
let searchesFailedOnFallback = 0;

export function getSearchesServedByFallback() {
  return searchesServedByFallback;
}

export function incrementSearchesServedByFallback() {
  searchesServedByFallback++;
}

export function getSearchesFailedOnFallback() {
  return searchesFailedOnFallback;
}

export function incrementSearchesFailedOnFallback() {
  searchesFailedOnFallback++;
}

// The official lane (`server/officialLane.ts`) asks SearXNG a second, scoped
// question when a search both names a site and asks for its official pages.
// These say how often that question was asked, how many pages it added to the
// set ranking sees, and how often it failed; a failed lane never costs the
// search, which is why the failure count sits next to a served one.
let officialLaneSearches = 0;
let officialLaneResultsAdded = 0;
let officialLaneFailures = 0;

export function incrementOfficialLaneSearches() {
  officialLaneSearches++;
}

export function addOfficialLaneResults(amount: number) {
  officialLaneResultsAdded += amount;
}

export function incrementOfficialLaneFailures() {
  officialLaneFailures++;
}

export function getOfficialLaneStats() {
  return {
    searches: officialLaneSearches,
    resultsAdded: officialLaneResultsAdded,
    failures: officialLaneFailures,
  };
}

export interface UnresponsiveEngine {
  engine: string;
  reason: string;
}

/**
 * What an engine failed with, as a closed vocabulary. `/status` is
 * unauthenticated, and SearXNG's reason strings are free-form text from
 * upstream engines, which an engine could build from the request URL and so
 * from the query. Classifying at the boundary keeps the distinction the field
 * is read for, one engine timing out against every engine being blocked,
 * without publishing a string this repo does not control.
 *
 * `blocked` is named for what it is tested for, a CAPTCHA, a rate limit or an
 * access denial, rather than for SearXNG's own "Suspended" wording: SearXNG
 * benches an engine for generic errors too, and those are short enough to
 * recover inside the retry backoff, so they are deliberately not in this class.
 */
export type EngineFailure = "blocked" | "timeout" | "other";

const unresponsiveEngines = new Map<
  string,
  { failures: number; lastFailure: EngineFailure }
>();

/**
 * The search types whose last search was lost to unresponsive engines. Keyed by
 * type because text and image searches go out to different engine pools: with
 * one shared flag, the image search the client fires after a failed text search
 * would clear the degradation the text engines are still in.
 */
const searchTypesFailingOnEngines = new Set<SearchType>();

export function recordUnresponsiveEngines(
  searchType: SearchType,
  failures: { engine: string; failure: EngineFailure }[],
): void {
  searchTypesFailingOnEngines.add(searchType);

  for (const { engine, failure } of failures) {
    const seen = unresponsiveEngines.get(engine);
    unresponsiveEngines.set(engine, {
      failures: (seen?.failures ?? 0) + 1,
      lastFailure: failure,
    });
  }
}

/**
 * SearXNG answered this search type, so whatever was failing for it is not
 * failing now. Zero results with no engine errors counts as responding: the
 * engines replied. Without this the flag would stay set for the rest of the
 * process after one bad minute, and `/status` would report a degradation that
 * had already passed.
 */
export function recordRespondingEngines(searchType: SearchType): void {
  searchTypesFailingOnEngines.delete(searchType);
}

/** Which pools are unproven, so a `degraded` status is actionable. */
export function getDegradedSearchTypes(): SearchType[] {
  return [...searchTypesFailingOnEngines];
}

/** Copied out, so a caller holding the payload cannot see later counts change. */
export function getUnresponsiveEngineStats() {
  return Object.fromEntries(
    [...unresponsiveEngines].map(([engine, counts]) => [engine, { ...counts }]),
  );
}

// The counters below are the numbers behind the constants in the search path:
// the client's request timeout, the thumbnail timeout and byte cap, and whether
// the pages behind the results contribute anything. Same basis as the rest of
// this file: totals and running sums, never a query and never a URL.

let textualSearchMs = 0;
let graphicalSearchMs = 0;
// The searches behind those sums. Not the "searches served" counters above:
// those also count a search the fallback served, which has no SearXNG duration,
// so dividing by them made the average sink during an outage.
let textualSearchesTimed = 0;
let graphicalSearchesTimed = 0;
let thumbnailsRequested = 0;
let thumbnailsDropped = 0;
let thumbnailsBlocked = 0;

/**
 * Why a thumbnail fetch ran and still produced no image, as a closed
 * vocabulary. `/status` is unauthenticated, so only the category is kept, the
 * same line `EngineFailure` draws for engine reasons. These are the buckets the
 * thumbnail constants are tuned against: `timeout` against
 * `THUMBNAIL_TIMEOUT_MS`, `tooLarge` against `MAX_THUMBNAIL_BYTES`,
 * `contentType` against the raster allowlist.
 */
export type ThumbnailFailure = PinnedResourceFailure;

const thumbnailFailures: Record<ThumbnailFailure, number> = {
  timeout: 0,
  network: 0,
  upstreamStatus: 0,
  contentType: 0,
  tooLarge: 0,
  empty: 0,
  redirect: 0,
};

/** One SearXNG round trip, retries and backoff included, so it stays comparable with the timeouts it is there to tune. */
export function recordSearchDuration(
  searchType: SearchType,
  durationMs: number,
): void {
  if (searchType === "text") {
    textualSearchMs += durationMs;
    textualSearchesTimed++;
  } else {
    graphicalSearchMs += durationMs;
    graphicalSearchesTimed++;
  }
}

export function recordThumbnailRequested(): void {
  thumbnailsRequested++;
}

/** Counts every thumbnail that never reached the client, `blocked` ones included. */
export function recordThumbnailDropped(): void {
  thumbnailsDropped++;
}

/**
 * Counts a fetch that ran and produced no image, by category. Together with
 * `blocked` these are what `dropped` is made of, and they stand in for the
 * per-failure log line, which could never carry the URL anyway.
 */
export function recordThumbnailFailed(failure: ThumbnailFailure): void {
  thumbnailFailures[failure]++;
}

/**
 * Refused before any request was made: malformed, non-HTTP, unresolvable, or
 * resolving outside public space. The SSRF guard does not distinguish them, so
 * a dead thumbnail host lands here next to a genuine private-address attempt.
 */
export function recordThumbnailBlocked(): void {
  thumbnailsBlocked++;
}

export function getSearchStats() {
  return {
    averageTextualMs: Math.round(textualSearchMs / textualSearchesTimed || 0),
    averageGraphicalMs: Math.round(
      graphicalSearchMs / graphicalSearchesTimed || 0,
    ),
  };
}

export function getThumbnailStats() {
  return {
    requested: thumbnailsRequested,
    dropped: thumbnailsDropped,
    blocked: thumbnailsBlocked,
    failedBy: { ...thumbnailFailures },
  };
}

// `/favicon`'s counterparts of the thumbnail counters above, tuned against
// `FAVICON_TIMEOUT_MS`, `MAX_FAVICON_BYTES` and the same raster allowlist.
let faviconsRequested = 0;
let faviconsDropped = 0;
let faviconsBlocked = 0;

const faviconFailures: Record<PinnedResourceFailure, number> = {
  timeout: 0,
  network: 0,
  upstreamStatus: 0,
  contentType: 0,
  tooLarge: 0,
  empty: 0,
  redirect: 0,
};

export function recordFaviconRequested(): void {
  faviconsRequested++;
}

/** Counts every request that did not serve an icon, `blocked` ones included. */
export function recordFaviconDropped(): void {
  faviconsDropped++;
}

export function recordFaviconBlocked(): void {
  faviconsBlocked++;
}

/**
 * Counts each probe that produced no icon, not each request: one request tries
 * `/favicon.ico`, the page and up to three declared icons, and a site without
 * `/favicon.ico` adds an `upstreamStatus` even when a declared icon is served.
 */
export function recordFaviconFailed(failure: PinnedResourceFailure): void {
  faviconFailures[failure]++;
}

export function getFaviconStats() {
  return {
    requested: faviconsRequested,
    dropped: faviconsDropped,
    blocked: faviconsBlocked,
    failedBy: { ...faviconFailures },
  };
}
