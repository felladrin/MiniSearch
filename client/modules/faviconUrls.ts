import { getSearchTokenHashOnce } from "./searchTokenHash";

/**
 * The `/favicon` URL for a result's site, or `null` when the result has no
 * origin to ask. Only the origin is sent: the path and query of a result are
 * downstream of what someone searched for.
 */
export async function getFaviconSrc(pageUrl: string): Promise<string | null> {
  let origin: string;

  try {
    origin = new URL(pageUrl).origin;
  } catch {
    return null;
  }

  // What a `data:` or `blob:` URL has for an origin.
  if (origin === "null") return null;

  const endpointUrl = new URL("/favicon", self.location.origin);
  endpointUrl.searchParams.set("u", origin);
  endpointUrl.searchParams.set("token", await getSearchTokenHashOnce());

  return endpointUrl.toString();
}
