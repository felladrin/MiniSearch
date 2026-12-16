# HTTP API Reference

Every server-side route is a Vite middleware hook declared in `vite.config.ts`
(see the server hook system section of `docs/overview.md`), so the endpoints
below behave identically in dev (`vp dev`) and in the production preview
(`vp preview`) that the Docker image runs.

These endpoints exist for the browser app rather than as a public API: they are
unversioned, and their shapes are the ones the client happens to need. They are
documented here because the owner of an instance can reach them, and because
reading middleware should not be the only way to learn what a request has to
carry.

| Method | Path                       | Token    | Rate limit | Purpose                                                  |
| ------ | -------------------------- | -------- | ---------- | -------------------------------------------------------- |
| `GET`  | `/search/text`             | required | shared     | Text results from SearXNG, reranked                      |
| `GET`  | `/search/images`           | required | shared     | Image results from SearXNG, reranked                     |
| `GET`  | `/page-content`            | required | shared     | Readable text from result pages, for answer grounding    |
| `GET`  | `/thumbnail`               | required | own budget | One image-result thumbnail, fetched server-side          |
| `GET`  | `/favicon`                 | required | own budget | A result site's icon, fetched server-side from the site  |
| `POST` | `/inference`               | required | shared     | Streaming chat completion from the internal API          |
| `GET`  | `/status`                  | none     | none       | Uptime, counters, and service health                     |
| `GET`  | `/api/config`              | none     | none       | Runtime client configuration, including the search token |
| `POST` | `/api/validate-access-key` | none     | shared     | Access key check                                         |

A path that matches no hook falls through to Vite's static handler, which is
also what a method mismatch does on `/api/config` and `/api/validate-access-key`:
those two answer only their documented method and call `next()` otherwise, so a
`GET` on the validation endpoint returns the app shell, not a 405.

Those two compare the whole request target, query string included, so
`/api/config?v=2` falls through as well. The `GET` endpoints in the table above
do not check the method at all: a `POST` to `/search/text` is served like a
`GET`. Only `/inference` answers `405`.

A path under `/search/` never reaches Vite's static handler: the search hook
claims the whole prefix and answers `404` to any path other than `/search/text`
and `/search/images`.

## Authentication

### Search token

The token is CSRF protection, not authorization: it proves a request came from
a page this server served. `server/searchToken.ts` generates it on first use
in each process and holds it for that process's life, and `/api/config` hands
it out. It is not a build artifact: a token written during an image build
would be shared by every container of that build.

A client never sends the raw token. It hashes it with argon2id using the
parameters in `shared/argon2Parameters.ts` (`m=512, t=16, p=1`, 32-byte output,
encoded form) and sends the resulting hash as the `token` query parameter:

```bash
TOKEN=$(curl -s http://localhost:7860/api/config | jq -r .searchToken)
# hash $TOKEN with argon2id using the parameters above; see
# client/modules/searchTokenHash.ts
curl "http://localhost:7860/search/text?q=hello&token=$ARGON2_HASH"
```

The hash is salted per client, so it differs between browsers and every one of
them verifies. The server checks the encoded parameter block before running
`argon2Verify`, so a hash carrying different parameters is refused for free.
The whole lifecycle is in
the search token lifecycle section of `docs/security.md`.

Verification runs before parameters are parsed, so a malformed request from an
unauthenticated caller still costs a rate-limit point. The exception is
`/inference`, which answers `405` and `415` before it looks at the token, so
those two rejections need no token and spend no rate-limit point. The failures
below are the same on every token-gated endpoint:

| Status | Body                             | When                                                 |
| ------ | -------------------------------- | ---------------------------------------------------- |
| `429`  | `{"error":"Too many requests."}` | The bucket for this client is empty                  |
| `400`  | `{"error":"Malformed request"}`  | Malformed `Host` header, checked before the token    |
| `400`  | `{"error":"Missing token."}`     | No `token` parameter                                 |
| `401`  | `{"error":"Invalid token."}`     | The hash does not verify against this server's token |

A 401 that persists across reloads usually means two processes hold different
tokens: the server logs that once, on the way out.

The `400` and `401` rejections have a second shape for a person rather than a
program. The token rides in the query string, so a search URL can be
bookmarked, shared or set as a browser's search engine, and every such URL
dies when the instance rotates its token. When the request's `Accept` header
names `text/html`, which is what a browser sends when it navigates to a URL,
the same status comes back with `Content-Type: text/html; charset=utf-8` and a
short static page that says the token was rotated and links to `/`, where the
app takes a current token through `/api/config`. The page carries no token,
sets no cookie and redirects nowhere, and nothing from the request is echoed
into it. Any other `Accept`, including `*/*` and none at all, gets the JSON
body above, so API clients see no change; `429` is JSON either way. The
rejection is counted the same whichever shape it is answered with.

### Access keys

`ACCESS_KEYS` gates the app's UI, not these endpoints. The client asks
`/api/validate-access-key` before rendering and stores the accepted hash
locally; nothing about that key travels on a later search or inference request.
An instance that must not answer unauthenticated callers needs something in
front of it.

### Rate limits

`server/verifyTokenAndRateLimit.ts` keeps three in-memory buckets, all keyed by
client IP:

| Bucket    | Budget             | Consumed by                                                                                 |
| --------- | ------------------ | ------------------------------------------------------------------------------------------- |
| shared    | 10 requests / 10 s | `/search/text`, `/search/images`, `/page-content`, `/inference`, `/api/validate-access-key` |
| thumbnail | 60 requests / 10 s | `/thumbnail`                                                                                |
| favicon   | 60 requests / 10 s | `/favicon`                                                                                  |

`/thumbnail` has its own budget because one image search fans out into up to 30
tile loads, which would otherwise consume a user's whole search budget.
`/favicon` fans out the same way over the sites a page of text results comes
from, and is cached per origin, so a repeated search spends far fewer. The
point is consumed before token verification and before any argon2 work, so a
flood of bogus tokens is bounded too.

The key is the TCP peer address. `X-Forwarded-For` and `X-Real-IP` are honored
only when `TRUST_PROXY` is `true` or `1`; on a directly-exposed instance they
are client-controlled, and trusting them would hand every request a fresh
identity.

## Endpoints

Every response from `/search/text`, `/search/images`, `/page-content`, `/inference`,
`/status`, `/api/config` and `/api/validate-access-key`, errors included, carries
`Cache-Control: no-store`, so no shared cache keeps a result, a token verdict or a
rate-limit answer. `/thumbnail` and `/favicon` set their own headers, described
below.

### `GET /search/text`

Query parameters:

| Name         | Required | Description                                                                                                                                                                                                                                                                           |
| ------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `q`          | yes      | Search query, trimmed, 1 to 2000 characters                                                                                                                                                                                                                                           |
| `token`      | yes      | Search token hash                                                                                                                                                                                                                                                                     |
| `limit`      | no       | How many of SearXNG's results to consider, default and maximum 30; a value that is not a positive integer falls back to the default. SearXNG is not sent this number: it caps a single SearXNG response after duplicate URLs are dropped, and the score filter below can return fewer |
| `time_range` | no       | Only results published within this period: `day`, `week`, `month` or `year`. Absent means any time, and the request to SearXNG then carries no `time_range` at all                                                                                                                    |
| `language`   | no       | Which language the results come back in: a locale with an optional region (`pt`, `pt-BR`, `en-US`), `all` for no preference, or `auto`. Absent means the request to SearXNG carries no `language` at all, leaving SearXNG on its own default                                          |

Responds with a JSON array of tuples, in the order the client renders them:

```json
[["Result title", "Snippet text", "https://example.com/page", 3.7]]
```

Between SearXNG and the response the server drops duplicate URLs, keeps the
first `limit` of what remains, and discards results with no title or no snippet.
Index 0 is the first result that survives that.

The order is not a score sort. That first surviving result is pinned at index 0
and is the one result the score filter never drops; the next nine are the first
nine survivors in SearXNG's order, sorted by score among themselves; everything
after them is sorted by score too. So a result SearXNG ranked eleventh can
outscore index 1 and still arrive at index 10 (`server/rankSearchResults.ts`,
and the preserve top results section of `docs/reranking.md`).

Reranking drops results rather than only reordering them. Every score is first
shifted by the absolute value of the lowest score in the batch, which puts the
lowest at zero only when it is negative; everything below
`mean - 0.3 * standardDeviation` on that shifted scale is filtered out. If that
leaves fewer than 40% of the batch, the threshold becomes 40% of the highest
shifted score instead, so the fallback keeps far more of an all-positive batch
than of one whose lowest score is negative. The response carries only the survivors, so
neither threshold can be recomputed from it. On `/search/text` the filter sees
results 2..N only, since index 0 is exempt; on `/search/images` it sees all of
them. Fewer results than `limit` is therefore normal on both, not a sign of an
outage.

The fourth element is the reranker's raw relevance logit, deliberately not
passed through a sigmoid (see `docs/reranking.md`). It is absent when the
reranker is unhealthy or a rerank call fails, in which case SearXNG's own order
is returned unranked and unfiltered, so a client must treat the score as
optional.

Failures:

| Status | Body                                                          | When                                                                                                                             |
| ------ | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `400`  | `{"error":"Missing query parameter"}`                         | `q` missing or blank                                                                                                             |
| `400`  | `{"error":"Query parameter must not exceed 2000 characters"}` | `q` too long                                                                                                                     |
| `400`  | `{"error":"Invalid time_range parameter"}`                    | `time_range` is not `day`, `week`, `month` or `year`                                                                             |
| `400`  | `{"error":"Invalid language parameter"}`                      | `language` is not a locale SearXNG takes: `^[a-z]{2,3}(-[a-zA-Z]{2})?$`, or `all`, or `auto`                                     |
| `502`  | `{"error":"Search service unavailable"}`                      | SearXNG failed and the text-search fallback was off or failed too, so an outage is distinguishable from a search with no matches |
| `500`  | `{"error":"Internal server error"}`                           | Anything else                                                                                                                    |

With `SEARCH_FALLBACK_ENABLED` on (see `docs/configuration.md`), a text search
whose SearXNG attempt failed is retried against the configured fallback
providers before this endpoint gives up. They are tried one after the other, in
a random order on every search, until one returns results; a provider that
answers with nothing usable or fails hands the search to the next. The whole
cascade runs under one 15-second budget, or what is left of the search's own
deadline when that is shorter, and each attempt gets the remaining budget
divided by the number of providers still untried and not paused. A provider
paused after a `429` is skipped without a request. The cascade runs only after SearXNG has
failed, and never on an image search. The one case where SearXNG answered is a
unit conversion that only the plugin could answer, described below. It is
skipped when less than two seconds of the search's own 25-second deadline
remain, since an answer that late cannot reach the client before its 30-second
timeout, and that skip answers the `502` above (or, for that conversion, a
`200` with no results) and counts as a fallback that failed. So that a stalled SearXNG cannot use up that deadline, the SearXNG
request, its retries and their backoff are canceled after 15 seconds when the
fallback could follow, which leaves it the last 10, and after the full 25
seconds otherwise; a canceled request counts as a SearXNG failure toward the
circuit breaker. If at least one provider answers with nothing usable and none returns
results, this endpoint responds `200` with `[]`, so the client shows the
"No results found" alert rather than the "Text search unavailable" one; only
when every provider tried fails, or none could be tried at all, does the
search fall through to the same `502`, except for a unit conversion the plugin
answered, which stays a `200` with `[]` and its header.

Those providers take a query and a count, so none of them can apply a
`time_range` or a `language`. When one answers a search that asked for either,
the response carries `X-Search-Time-Range-Applied: false` and
`X-Search-Language-Applied: false` for whichever was lost, and the body is
unchanged: the headers are the only signal, so a client that ignores them still
parses the results. A header is absent on every other response, including a
search that asked for no time range and no language, and the client names
whichever was lost above the results it got that way: "Time filter not applied
to these results", "Language not applied to these results", or "Time filter and
language not applied to these results". The client shows the language half only
when Search Language names a language the user chose; on the default Browser
language, and on Detect from the query and Any language, a language the fallback
could not apply goes unmentioned, since no particular language was asked for.

A text search can also carry a unit conversion, in
`X-Search-Unit-Conversion`. SearXNG runs a `unit_converter` plugin over the
query itself, which answers a query shaped `<number> <unit> to|in|as <unit>`
(`5 m to ft` gives `16.4041994751 ft`), and the plugin needs no search engine.
Only its answers are sent, and only its own: the same `answers` field carries
answers from search engines, and those misread such queries (the currency
engine read `5 m to ft` as `5.0 LSL = 97.4461855875 HUF`). The body is an array
of results and has no room for the value, so the header is the only place it
goes, percent-encoded with `encodeURIComponent` because a header value cannot
carry every character the answer can; read it back with `decodeURIComponent`. It
is absent whenever the plugin answered nothing, which is every search that is
not a conversion.

Because the plugin answered, such a search is served rather than failed even
when its engines returned nothing or reported themselves unresponsive: the
`502` above is not the answer to a query that was answered, and the body is then
`[]`. When the engines were the ones that failed and the fallback above is
switched on, the fallback is asked for web results as it would be for any other
failed search, and the header stays. If the fallback fails, the answer is still
the `200` with `[]` and the header, not the `502`. The client shows the value above the
results in a "Unit conversion" card, and keeps it with the cached results, so a
search served from the cache shows it too.

The conversion needs the request to reach SearXNG. While the text circuit
breaker is open, which is most of the time on a Hugging Face Space where every
web engine is blocked, the request never gets there and carries no conversion.
An image search never carries one.

### `GET /search/images`

Same parameters and failures as `/search/text`, except that the text-search
fallback above never applies here: an image search has no second source, so its
`502` still means SearXNG failed. The hook claims the whole
`/search/` prefix but serves only the exact paths `/search/text` and
`/search/images`. Any other path under it, such as `/search/anything` or
`/search/text/`, answers `404` with `{"error":"Not found"}` before the token is
checked, so it costs no rate-limit point and runs no search.

The ordering above does not carry over: image results are a plain score sort,
nothing is pinned at index 0, and no result is exempt from the score filter
(`preserveTopResults` is only passed for text, see `docs/reranking.md`).

Responds with a JSON array of four-element tuples:

```json
[
  [
    "Image title",
    "https://example.com/page-that-embeds-it",
    "https://example.com/thumb.jpg",
    "https://example.com/full.jpg"
  ]
]
```

In order: the title, cut to 100 characters because that is the length the
reranker sees, the page the image was found on, the thumbnail URL exactly as
SearXNG returned it, and the full image. The last is the embeddable player
URL for a video result, and an empty string when there is nothing to link to.

The response never waits on a thumbnail host; the client loads each tile
through `/thumbnail`. A result SearXNG returned without a thumbnail URL is
dropped before `limit` applies, since the grid would have nothing to show for
it, so it never takes the place of one that has a thumbnail.

### `GET /page-content`

Reads the pages behind a handful of results and returns the passages that match
the query. Unlike `/search/`, this endpoint fetches URLs the caller chose, so it
is SSRF-guarded, byte-capped and timed out per page
(see `docs/page-content.md`).

The path is matched exactly, so `/page-content/anything` falls through.

| Name    | Required | Description                                                                                                                                                                                     |
| ------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `q`     | yes      | Query the passages are ranked against, 1 to 2000 characters                                                                                                                                     |
| `token` | yes      | Search token hash                                                                                                                                                                               |
| `url`   | yes      | Page to read, `http` or `https`, up to 2048 characters. Repeat for more; at most 6 per request, counted before duplicates are removed, so 7 URLs are refused even when two of them are the same |

Responds with an object keyed by URL:

```json
{
  "https://example.com/page": "The passage that best covers the query.\nThe next best passage from the same page."
}
```

A page that could not be read, was refused by the SSRF guard, or yielded too
little text is simply absent from the object; `{}` means nothing was read. That
is not an error, and the client degrades to snippet-only answers for those
results.

Failures: `400` with the first validation message (`Missing query parameter`,
`Query parameter must not exceed 2000 characters`, `Missing url parameter`,
`Invalid URL parameter`, `No more than 6 URLs can be read per request`), or
`500` `{"error":"Internal server error"}`. A `url` over 2048 characters is
answered `Invalid URL parameter`, the same as any other unusable URL.

### `GET /thumbnail`

Fetches one image-result thumbnail server-side, so the browser never requests a
search-result URL directly.

| Name    | Required | Description                          |
| ------- | -------- | ------------------------------------ |
| `u`     | yes      | Thumbnail URL, up to 2048 characters |
| `token` | yes      | Search token hash                    |

A hit responds with the image bytes and the upstream's content type, restricted
to `image/avif`, `image/bmp`, `image/gif`, `image/jpeg`, `image/png`,
`image/webp`, `image/x-icon` and `image/vnd.microsoft.icon`. SVG is refused
because it would be a scriptable document on this origin. Responses carry
`X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`,
and `Cache-Control: private, max-age=3600`.

The fetch is bounded by a 3 s deadline covering DNS and every hop, at most 3
redirects, each of them re-validated, and 500 KB of body; a larger image is
refused rather than served cut off. Successful fetches are held in an
in-process LRU (100 entries, 50 MB); failures never are. The upstream request
carries the same `User-Agent` as page reads (name, version and repository URL
from `package.json`), since some image hosts, such as `upload.wikimedia.org`,
answer a request without one with 403.

| Status | Body                                                                                  | When                                                                                                                                                                                  |
| ------ | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `400`  | `{"error":"Missing thumbnail URL"}`                                                   | `u` missing                                                                                                                                                                           |
| `400`  | `{"error":"Thumbnail URL too long"}`                                                  | `u` over 2048 characters                                                                                                                                                              |
| `403`  | `{"error":"Refusing to fetch a thumbnail from a non-public or unresolvable address"}` | The host is in private space, does not resolve, or `u` is not a parseable `http`/`https` URL. `/page-content` answers `400` for that last case; this endpoint does not distinguish it |
| `502`  | `{"error":"Thumbnail could not be fetched"}`                                          | Upstream failed, timed out, redirected more than 3 times, answered with a type outside the list, or sent an empty body or one over 500 KB                                             |
| `500`  | `{"error":"Internal server error"}`                                                   | Anything the hook itself threw, caught so Vite's connect stack does not see an unhandled rejection                                                                                    |

Error responses carry `Cache-Control: no-store`, since neither a refusal nor an
upstream failure is a stable property of the URL.

### `GET /favicon`

Fetches the icon of one result's site server-side, so the browser never
requests a search-result URL and no third-party favicon service sees which
sites a search returned.

| Name    | Required | Description                                                                                   |
| ------- | -------- | --------------------------------------------------------------------------------------------- |
| `u`     | yes      | The result's origin, up to 512 characters. A path, query, fragment or credentials are refused |
| `token` | yes      | Search token hash                                                                             |

`u` is an origin and nothing else: `https://example.com/wiki/Page` is answered
`400`, so the page a result was found at never reaches the endpoint, let alone
the site it names. Only the origin is sent to that site, in a request that
carries no cookie, no query and nothing a search asked for.

A hit responds with the icon bytes and their content type, from the same
raster-only allowlist as `/thumbnail`, SVG refused for the same reason. The
icon is looked for at `<origin>/favicon.ico` first; a site that serves none
has its root document read for `<link>` tags whose `rel` has an `icon`,
`apple-touch-icon` or `apple-touch-icon-precomposed` token, and the first three
of them are tried in the page's order, resolved against the origin.
`mask-icon` is skipped, since it is always an SVG. The document read is capped
at 64 KiB and a read that ends at the cap is still scanned, since only the head
is wanted; an icon over 200 KB is refused rather than served cut off.

Icons are held in an in-process LRU keyed on the origin (200 entries, 16 MB),
so a site is asked again only after its entry is evicted or the process
restarts. A site that answered without an icon this endpoint may serve is held
in the same LRU as icon-less for an hour, so it is not probed on every search.
A site that could not be reached is not remembered. Responses carry
`X-Content-Type-Options: nosniff`,
`Content-Security-Policy: default-src 'none'; sandbox`, and
`Cache-Control: private, max-age=86400`.

The whole chain shares one 3 s deadline covering DNS, `/favicon.ico`, the
document and every candidate, with at most 3 redirects per request, each
re-validated and pinned as on `/thumbnail`.

| Status | Body                                                                                | When                                                                                                                 |
| ------ | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `400`  | `{"error":"Missing favicon URL"}`                                                   | `u` missing                                                                                                          |
| `400`  | `{"error":"Favicon URL too long"}`                                                  | `u` over 512 characters                                                                                              |
| `400`  | `{"error":"Favicon URL must be an http(s) origin"}`                                 | `u` is not a parseable `http`/`https` origin: it carries a path, a query, a fragment, credentials, or another scheme |
| `403`  | `{"error":"Refusing to fetch a favicon from a non-public or unresolvable address"}` | The origin, a redirect, or an icon the site declares is in private space or does not resolve                         |
| `404`  | `{"error":"No favicon found for this site"}`                                        | The site answered and offers no icon this endpoint may serve, `/favicon.ico` and the declared ones included          |
| `502`  | `{"error":"Favicon could not be fetched"}`                                          | No icon was served and the root document or a declared icon was not reached: out of time or a connection failed      |
| `500`  | `{"error":"Internal server error"}`                                                 | Anything the hook itself threw, caught so Vite's connect stack does not see an unhandled rejection                   |

Error responses carry `Cache-Control: no-store`, so the browser asks again on
the next search, and the server answers from its LRU when it holds the origin.
A client that gets any of these shows its generic icon for that result.

### `POST /inference`

Streams a chat completion from the API configured through
`INTERNAL_OPENAI_COMPATIBLE_API_*` (see `docs/configuration.md`), so
an instance can offer a model without publishing its key.

Requires `Content-Type: application/json` and the token as the `token` query
parameter. The body is at most 1 MiB:

```json
{
  "messages": [{ "role": "user", "content": "Hello" }],
  "temperature": 0.7,
  "top_p": 0.9,
  "max_tokens": 512
}
```

`messages` needs at least one entry, each with a `role` of `system`, `user` or
`assistant` and a string `content`. `temperature` is clamped to 0-2, `top_p` to
0-1, and `max_tokens` to `MODEL_DEFAULT_MAX_TOKENS` (8192 by default,
`server/internalApiConfig.ts`).

The response is an OpenAI-compatible SSE stream of
`chat.completion.chunk` objects, ending with a chunk whose `finish_reason` is
the upstream's reason for stopping (`"stop"`, or `"length"` when the answer hit
`max_tokens`) and then `data: [DONE]`:

```
data: {"id":"chatcmpl-1730000000000","object":"chat.completion.chunk","created":1730000000,"model":"some-model","choices":[{"index":0,"delta":{"content":"Hel"},"finish_reason":null}]}

data: {"id":"chatcmpl-1730000000000","object":"chat.completion.chunk","created":1730000000,"model":"some-model","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}

data: [DONE]
```

When a model stalls or fails before the first token, the server retries with
another model, up to 5 attempts. With `INTERNAL_OPENAI_COMPATIBLE_API_MODEL`
empty, the next model is a random one from the provider's list. With it set,
the next model is the next one in that comma-separated list, and the list is
walked twice, so a single configured model gets one retry. Once bytes have been
written the status line is already sent, so a later failure arrives as a data
frame carrying an `error` field, followed by `[DONE]`, rather than as a status
code.

The stream carries `Content-Type: text/event-stream`, `Cache-Control: no-store`
and `Connection: keep-alive`.

Failures before the stream starts:

| Status | Body                                                                                        | When                                                                                                                            |
| ------ | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `405`  | `{"error":"Method Not Allowed"}`                                                            | Not a `POST`; the response carries `Allow: POST`. Checked before the token, so it needs no token and spends no rate-limit point |
| `415`  | `{"error":"Unsupported Media Type"}`                                                        | `Content-Type` is not JSON; also checked before the token                                                                       |
| `400`  | `{"error":"Invalid request body"}` or `{"error":"Invalid request body: <field> <message>"}` | Unparseable or schema-invalid body                                                                                              |
| `413`  | `{"error":"Request body too large"}`                                                        | Body over 1 MiB                                                                                                                 |
| `500`  | `{"error":"OpenAI API configuration is missing"}`                                           | `INTERNAL_OPENAI_COMPATIBLE_API_BASE_URL` or `_API_KEY` unset                                                                   |
| `500`  | `{"error":"Failed to fetch available models"}`                                              | No model configured and the provider's listing failed                                                                           |
| `500`  | `{"error":"No model available"}`                                                            | The listing succeeded but was empty                                                                                             |
| `503`  | `{"error":"Service unavailable - all models failed","lastError":"..."}`                     | Every attempt failed before the first token                                                                                     |
| `500`  | `{"error":"Internal server error","message":"..."}`                                         | Anything else the hook threw                                                                                                    |

### `GET /status`

The path is matched exactly, so `/status/anything` falls through.

Unauthenticated and not rate-limited: uptime, the counters accumulated since
the last restart, and the health of the reranker, the bi-encoder and SearXNG.
The field reference is the `/status` section of `docs/overview.md`.

Two of those counters belong to the text-search fallback: `searchesServedByFallback`
counts searches answered with fallback results, and `searchesFailedOnFallback`
counts the other attempts: those the fallback itself failed, and those where
SearXNG's retries had left so little of the 25-second search deadline that the
fallback was never asked. A rising `searchesFailedOnFallback` is therefore not
by itself a sign that the fallback providers are failing. Both are plain counts,
and neither carries a query.

`searches.fallbackProviders` breaks the cascade down per provider name. Each
entry counts the attempts that provider `served` with results, answered
`empty`, or `failed`, the subset of those failures that were a `429`
(`rateLimited`, also counted in `failed`), and the searches that skipped it
while it was paused (`skippedWhilePaused`); `pausedForMs` is
the time left on its current pause, or `0` when it is not paused. The names are
configured infrastructure, not anything a user typed, and no field carries a
query or a provider's error text.

Nothing in the response is per-user: queries, URLs and client addresses are
never recorded, only aggregate outcomes
(see the privacy section of `docs/security.md`).

### `GET /api/config`

Unauthenticated by design: the client needs it before it can prove anything,
and the access key page depends on it. Served with `Cache-Control: no-store`, so
a restart with different environment variables takes effect on the next reload.

```json
{
  "accessKeysEnabled": false,
  "accessKeyTimeoutHours": 0,
  "wllamaDefaultModelId": "...",
  "wllamaDefaultGpuModelId": "...",
  "internalApiEnabled": false,
  "internalApiName": "...",
  "defaultInferenceType": "...",
  "searchToken": "..."
}
```

The shape is `ServerConfig` in `shared/serverConfig.ts`. It reports whether a
feature is on plus its display defaults, and never `ACCESS_KEYS`,
`INTERNAL_OPENAI_COMPATIBLE_API_KEY`, or any other secret: a field added to that
interface is published to anyone who can reach the instance
(see the `/api/config` exposure section of `docs/security.md`).

### `POST /api/validate-access-key`

Checks a client-hashed access key against `ACCESS_KEYS`. Consumes a point from
the shared bucket before the argon2 loop, since a wrong hash costs one full
verification per configured key.

```json
{ "accessKeyHash": "$argon2id$v=19$m=512,t=16,p=1$..." }
```

Responds `{"valid":true}` or `{"valid":false}`. A hash whose parameter block
differs from `shared/argon2Parameters.ts` is answered `{"valid":false}` without
any verification running.

The body is capped at 4 KiB, which one encoded hash is nowhere near. Past that
the answer is a `413` sent while the caller is still uploading, so it carries
`Connection: close` and the socket is dropped once it has flushed.

| Status | Body                                        | When                                                                       |
| ------ | ------------------------------------------- | -------------------------------------------------------------------------- |
| `429`  | `{"error":"Too many requests."}`            | Rate limited, kept distinct from a wrong key so the UI can say "try again" |
| `400`  | `{"valid":false,"error":"Invalid request"}` | Body is not JSON                                                           |
| `413`  | `{"error":"Request body too large"}`        | Body over 4 KiB                                                            |

## Related Topics

- **Overview**: `docs/overview.md` - Server hook system and the `/status` field reference
- **Security**: `docs/security.md` - Token lifecycle, access control, and privacy model
- **Configuration**: `docs/configuration.md` - Environment variables the endpoints read
- **Page Content**: `docs/page-content.md` - What `/page-content` does with the pages it reads
- **Reranking**: `docs/reranking.md` - Where the search score comes from
