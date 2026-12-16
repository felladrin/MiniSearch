import { recordFaviconFailed } from "./searchesSinceLastRestart.ts";
import { createLruCache } from "./utils/lruCache.ts";
import {
  type PinnedResourceOptions,
  type PinnedResourceOutcome,
  RASTER_IMAGE_CONTENT_TYPES,
  fetchPinnedResource,
} from "./utils/pinnedResource.ts";

/**
 * One budget for the whole chain, DNS and every hop included, so a site that
 * answers nothing cannot hold an icon open for three seconds per probe.
 */
const FAVICON_TIMEOUT_MS = 3000;
const MAX_FAVICON_REDIRECTS = 3;

/**
 * Far below `/thumbnail`'s cap, since icons are a few kilobytes. A body over it
 * is refused rather than served cut off: every allowed raster format is
 * damaged by a cut.
 */
const MAX_FAVICON_BYTES = 200_000;

/**
 * Only the head is wanted and the icon links sit near its top, so a read that
 * ends at the cap still names them.
 */
const MAX_ICON_PAGE_BYTES = 64 * 1024;
const ICON_PAGE_CONTENT_TYPES = ["text/html", "application/xhtml+xml"];

const MAX_ICON_CANDIDATES = 3;

/**
 * `mask-icon` and the like are left out on purpose: Safari's pinned-tab icon
 * is always an SVG, which the raster allowlist refuses, so it would only spend
 * a candidate slot.
 */
const ICON_REL_TOKENS = new Set([
  "icon",
  "apple-touch-icon",
  "apple-touch-icon-precomposed",
]);

const MAX_CACHE_ENTRIES = 200;
const MAX_CACHE_BYTES = 16 * 1024 * 1024;

/**
 * A site that answered with no icon is remembered for a while, so it is not
 * probed again on every search; one that could not be reached is not, since
 * that is usually momentary.
 */
const MISSING_ICON_TTL_MS = 60 * 60 * 1000;

type CachedFavicon =
  | { kind: "icon"; bytes: Uint8Array; contentType: string }
  | { kind: "missing"; expiresAt: number };

const faviconCache = createLruCache<CachedFavicon>({
  maxEntries: MAX_CACHE_ENTRIES,
  maxBytes: MAX_CACHE_BYTES,
  sizeOf: (entry) => (entry.kind === "icon" ? entry.bytes.byteLength : 0),
});

export type FaviconOutcome =
  | { kind: "icon"; bytes: Uint8Array; contentType: string }
  | { kind: "blocked" }
  /** The site answered and declares no icon this endpoint may serve. */
  | { kind: "missing" }
  /** Nothing answerable arrived: a refusal, a timeout, or an empty body. */
  | { kind: "failed" };

const LINK_TAG = /<link\b[^>]*>/gi;
const REL_ATTRIBUTE = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;
const HREF_ATTRIBUTE = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;

function attributeValue(match: RegExpMatchArray | null): string {
  return (match?.[1] ?? match?.[2] ?? match?.[3] ?? "").trim();
}

/**
 * Browsers scale an icon to the size they draw it at, so the page's order is
 * the only preference: the first candidate that comes back as a raster image
 * wins.
 */
function collectDeclaredIconUrls(html: string, origin: string): string[] {
  const urls: string[] = [];

  for (const tag of html.matchAll(LINK_TAG)) {
    const rel = attributeValue(tag[0].match(REL_ATTRIBUTE)).toLowerCase();
    if (!rel.split(/\s+/).some((token) => ICON_REL_TOKENS.has(token))) continue;

    const href = attributeValue(tag[0].match(HREF_ATTRIBUTE));
    if (!href) continue;

    let url: URL;
    try {
      url = new URL(href, origin);
    } catch {
      continue;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") continue;
    if (!urls.includes(url.href)) urls.push(url.href);
  }

  return urls.slice(0, MAX_ICON_CANDIDATES);
}

async function probe(
  url: string,
  options: PinnedResourceOptions,
): Promise<PinnedResourceOutcome> {
  const outcome = await fetchPinnedResource(url, options);
  if (outcome.kind === "failed") recordFaviconFailed(outcome.failure);
  return outcome;
}

/**
 * The icon `origin` serves, or why there is none: `/favicon.ico` first, since
 * it is one request with no parsing, then the icons the site's document
 * declares. Only the origin is ever requested from; a result's path and query
 * are downstream of what someone searched for.
 */
export async function fetchFavicon(origin: string): Promise<FaviconOutcome> {
  const cached = faviconCache.get(origin);
  if (cached?.kind === "icon") return cached;
  if (cached && cached.expiresAt > Date.now()) return { kind: "missing" };

  const deadline = AbortSignal.timeout(FAVICON_TIMEOUT_MS);
  const iconOptions = {
    timeoutMs: FAVICON_TIMEOUT_MS,
    maxRedirects: MAX_FAVICON_REDIRECTS,
    maxBytes: MAX_FAVICON_BYTES,
    contentTypes: RASTER_IMAGE_CONTENT_TYPES,
    deadline,
  };

  const standard = await probe(`${origin}/favicon.ico`, iconOptions);
  if (standard.kind === "blocked") return standard;
  if (standard.kind === "resource") return rememberIcon(origin, standard);

  const page = await probe(`${origin}/`, {
    ...iconOptions,
    maxBytes: MAX_ICON_PAGE_BYTES,
    contentTypes: ICON_PAGE_CONTENT_TYPES,
    allowTruncated: true,
  });
  if (page.kind === "blocked") return page;
  if (page.kind === "failed") {
    return wasUnreached(page) ? { kind: "failed" } : rememberMissing(origin);
  }

  let unreached = false;
  for (const href of collectDeclaredIconUrls(
    new TextDecoder().decode(page.bytes),
    origin,
  )) {
    const candidate = await probe(href, iconOptions);
    if (candidate.kind === "blocked") return candidate;
    if (candidate.kind === "resource") return rememberIcon(origin, candidate);
    unreached ||= wasUnreached(candidate);
  }

  return unreached ? { kind: "failed" } : rememberMissing(origin);
}

/**
 * A site that answered with a refusal or with something other than what was
 * asked for has no icon to give; one that never answered may next time, so
 * it is not remembered as icon-less.
 */
function wasUnreached(
  outcome: Extract<PinnedResourceOutcome, { kind: "failed" }>,
): boolean {
  return outcome.failure === "timeout" || outcome.failure === "network";
}

function rememberIcon(
  origin: string,
  { bytes, contentType }: Extract<PinnedResourceOutcome, { kind: "resource" }>,
): FaviconOutcome {
  const icon = { kind: "icon" as const, bytes, contentType };
  faviconCache.set(origin, icon);
  return icon;
}

function rememberMissing(origin: string): FaviconOutcome {
  faviconCache.set(origin, {
    kind: "missing",
    expiresAt: Date.now() + MISSING_ICON_TTL_MS,
  });
  return { kind: "missing" };
}
