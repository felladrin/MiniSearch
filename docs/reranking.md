# Search Result Reranking

MiniSearch optionally reranks search results using a cross-encoder model running in-process via ONNX Runtime. This secondary search stage reorders initial SearXNG results based on their semantic relevance to the user's query.

## Architecture Overview

The reranking subsystem consists of four components:

| Component       | File                              | Responsibility                                                                                                |
| --------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Service Manager | `server/rerankerService.ts`       | Readiness state, reranking inference                                                                          |
| Model Loading   | `server/utils/onnxModelLoader.ts` | Shared model download, tokenizer loading, and session creation (used by both the reranker and the bi-encoder) |
| Ranking Logic   | `server/rankSearchResults.ts`     | Score-based filtering and result reordering                                                                   |
| Server Hook     | `server/rerankerServiceHook.ts`   | Startup/shutdown coordination with Vite server                                                                |

## Service Lifecycle

### Startup

The `rerankerServiceHook` starts the reranker during server initialization:

1. Downloads the model and tokenizer from HuggingFace if not present (`cross-encoder/mmarco-mMiniLMv2-L12-H384-v1`)
2. Creates an ONNX Runtime inference session
3. Performs a warmup inference (`query: "test"`, `documents: ["test document"]`) to ensure the graph is initialized
4. Sets `isReady = true`

There is no child process, port, or health endpoint: inference runs inside the Node process.

### Model Cache Integrity

`downloadFileFromHuggingFaceRepository` compares each cached file against the size the Hub reports, so a file downloaded only in part is replaced instead of being loaded. Without that check a truncated model made every later startup fail with `Protobuf parsing failed`, and only deleting `server/models/` by hand recovered.

Downloads land on a sibling `.part-<pid>` path and are renamed once the whole body is on disk, which keeps an interrupted write from being visible where the next startup would trust it. Files are also checked individually, so a missing tokenizer is fetched on its own while the 119MB model stays cached.

The size check costs one metadata request per file at startup (roughly 600ms for the three of them). When the Hub is unreachable the cached files are used as they are, so an offline server still starts with a warm cache.

### Execution Providers

The session is created with `["cpu"]`, with no configuration to set, and there is no second attempt to fall back from. This decision lives in `server/utils/onnxModelLoader.ts` and governs both the reranker and the bi-encoder.

The reranker ships as a dynamically quantized graph, and the WebGPU provider has no kernels for its integer matmuls. It registers happily and then hands every one of them back to the CPU, paying a round trip each time: 812ms against 172ms of the same work, with scores drifting by as much as 1.15 and reordering results. The bi-encoder is fp32 and was not benchmarked on accelerators, but inherits the CPU-only choice.

| Provider | Availability in the Node binding | Notes                                                                                                                   |
| -------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `cpu`    | Everywhere                       | The only provider used                                                                                                  |
| `webgpu` | Windows, Linux x64, macOS        | Not used: no integer-matmul kernels, so a quantized graph runs ~4.7x slower than on CPU and its scores drift            |
| `cuda`   | Linux x64 (CUDA v12)             | Not used: the binaries are not bundled, and would need `npm install onnxruntime-node --onnxruntime-node-install=cuda12` |
| `coreml` | macOS                            | Not used: slower than CPU for this model's dynamic shapes                                                               |

### One Document per Call

Documents are scored one at a time rather than in batches, which is what keeps a score a property of its own `(query, document)` pair.

Dynamic quantization computes each activation tensor's scale from that tensor's own range at runtime. Padding rows out to a shared width puts the pad positions inside that range, and while the attention mask keeps them out of attention it cannot keep them out of the scale, so the quantization of the real tokens shifts. Batches of 10 moved logits by up to 1.29 at ordinary snippet lengths and reordered 2 of 10 fixtures depending only on which documents shared a batch. The fp32 export of the same model shows a difference of exactly zero, so this is a property of quantization and not of the graph.

Scoring one pair at a time removes the padding, and with it the coupling. It also suits the reason batching was introduced in the first place: `onnxruntime-node` wraps a synchronous native call, and one pair holds the event loop for about 13ms instead of the 50ms a batch of 10 takes. The cost is throughput, roughly 12% more wall time for 30 documents on two threads and up to 47% more where there are cores to spare.

### Thread Count

The session runs on `min(availableParallelism(), 4)` intra-op threads. Left at its default, ONNX Runtime sizes the pool from the host's cores and ignores a container's CPU quota, so on a 2-vCPU host its threads fight over two CPUs: one pair took 138ms there, against 5.6ms with two threads. The public demo, on a 2-vCPU Hugging Face Space, averaged 2131ms per text rerank before the cap. Above four threads a pair this small gets no faster: on 32 unconstrained cores, four threads scored a pair in 3.8ms and the default in 5.6ms. The measurements are in a comment above `MAX_INTRA_OP_THREADS` in `server/rerankerService.ts`.

### Shutdown

On server close, `stopRerankerService()` clears the readiness flag and releases the inference session.

## Health Monitoring

`getRerankerStatus()` reports whether the model finished loading. The search endpoint checks it before attempting ranking and falls back to unranked SearXNG results if the reranker is unavailable.

## Reranking Process

### Document Preparation

Each result is formatted as `` `${title}\n${snippet}` ``: the cased title and snippet on either side of a newline, with no URL. The query keeps its original casing too. Unicode surrogates in both are sanitized before tokenization.

Documents are sent to the reranker whole. Truncation happens by tokens inside the reranker, not by characters here: `score()` caps each encoded `(query, document)` pair at `MAX_SEQUENCE_LENGTH` tokens, dropping tokens from the end of the document only, so the query and the trailing separator are preserved.

`MAX_SEQUENCE_LENGTH` is 512 because the model has 514 learned position embeddings and XLM-RoBERTa reserves two of them. It is a limit, not a preference: a 513-token pair fails outright with `indices element out of data bounds` at the position-embedding gather. Web snippets land around 33-63 tokens per pair, so truncation is rare in practice.

### Unicode Sanitization

`sanitizeUnicodeSurrogates()` validates Unicode surrogate pairs in input strings. Invalid surrogates are replaced with the Unicode replacement character (`�`). This prevents failures when processing malformed UTF-8 from web search results.

### Scoring and Filtering

The reranker returns the classifier's raw relevance logit for each document. Scores are deliberately not passed through a sigmoid, because the filter below is calibrated against the raw scale. Results are then filtered using a two-stage statistical approach:

1. **Score Normalization**: Scores are shifted to positive range by adding the absolute value of the minimum score
2. **Standard Deviation Filter**: Results below `mean - kStandardDeviationFactor * standardDeviation` are filtered out
   - `kStandardDeviationFactor = 0.3`
3. **Percentage Fallback**: If fewer than 40% of results pass the standard deviation filter, a fallback threshold is applied:
   - `minPercentageFallback = 0.4` (40% of the highest normalized score)

This filter is invariant to linear rescaling of the scores, since both the scores and the threshold scale together.

### Preserve Top Results Mode

When `preserveTopResults = true`, the ranking algorithm:

1. Keeps the original top result (first from SearXNG) at position 1
2. Filters remaining results by score
3. Takes up to 9 next-best results, sorted by reranker score
4. Appends remaining filtered results

This mode ensures the original top result is never displaced by the reranker, while still improving the ordering of subsequent results.

The pin only affects the order the result list shows. The six results the AI answer reads are picked by score on the client (`client/modules/searchResultSelection.ts`), so a pinned result with a low score shows first but does not take one of the six places.

### Domain Priority

A page from the site the query names gets a small bonus on its semantic score before the filter runs (`server/authorityRanking.ts`, applied in `server/rankSearchResults.ts`). The reranker never sees the URL, so a query like "disney plus next month" ranks a blog roundup and disneyplus.com on their prose alone; the bonus lets the named site overtake a page whose snippet merely talks about it.

The bonus is added, not multiplied, because the reranker returns a raw cross-encoder logit: most documents score below zero, and a factor above one would push a negative score further down and demote the very site it means to promote.

The rule is narrow enough to explain in a sentence:

| Situation                                   | Bonus | Example                                |
| ------------------------------------------- | ----- | -------------------------------------- |
| A query word equals the domain's label      | +0.5  | `disney` → disney.com, `wwe` → wwe.com |
| The label is the query's words joined       | +0.75 | `disney plus` → disneyplus.com         |
| The label is the query's words with hyphens | +0.75 | `coca cola` → coca-cola.com            |
| The label merely contains a query word      | 0     | `disney` → disneyfan.com               |

Subdomains share their registrable domain's label, so investor.disney.com and www.disney.com both answer "disney". The label comes from the public suffix list, private section included (`tldts`), so bbc.co.uk answers "bbc", ministry.go.jp answers "ministry", and a tenant of a shared host such as someone.github.io answers its own name instead of "github". "+" is read as " plus ", because a hostname cannot contain it and a user typing "disney+" means the same brand.

Three guards keep the nudge from promoting the wrong page:

- Filler words never match on their own, so "plus size guide" does not promote plus.com and "news about disney" does not promote news.com. A label split into the query's words counts only when one part is four characters or more, unless a hyphen marks the split.
- The joined-label bonus needs the words the query is actually about: a label that spells only the start of the query leaves the remaining words unused, so "tesla investor relations" does not promote teslainvestor.com, and a label that starts with a filler word is skipped, so "the disney store" does not promote thedisney.com.
- When the query names a year, a page that states a different year is left alone: a brand's recap of last year's event is not the page the query meant, and fresher reporting should keep the top spot. A page that states no year at all keeps the bonus, because relative-time queries are anchored to a year before they reach the search ("next month December 2026") and the page that answers them often writes only "December".

The filler-word list is English. In another language, the other words of the query count as leftover, so the joined-label bonus rarely applies there, while the single-word bonus still does.

The bonus is applied before the standard-deviation filter, so it can also rescue a page the filter would have dropped. It cannot add a result the search did not return; that is a retrieval problem, not a ranking one. The pinned top result of a search is never boosted, so the score distribution the client reads relevance tags from keeps its shape.

### Official Page Lane

A bonus can reorder what a search returned, but it cannot summon a page the search never returned. When a query asks for an official page and the engine's results contain only aggregators and fan pages, there is nothing to promote, so the endpoint asks for the page directly: a second SearXNG query scoped to `site:<domain>`, whose results are merged into the set before ranking (`server/officialLane.ts`, wired in `server/searchEndpointServerHook.ts`).

The lane is off by default, because it sends the engines a second request; `SEARCH_OFFICIAL_LANE_ENABLED=true` turns it on. When it is on, two conditions have to hold, because a scoped second query costs latency and must not guess:

- The query carries navigation intent. Chinese has no word boundaries to split on, so the phrases are matched in the raw query (`官网`, `官方网站`, `官方站`, `官方网页`, `官方页面`, `片单`, `排片`, `场次`, `票价`, `营业时间`, `上映时间`, `购票`, `订票`); English matches whole words (`official`, `hours`, `opening`, `schedule`, `showtime`, `showtimes`, `timetable`, `ticket`, `tickets`, `pricing`, `prices`). Other languages have no intent words yet, so their queries get no lane. The site has to appear in the query in the letters of its domain: "迪士尼 官网" does not reach disney.com, while "disney 官网" does. Words that name the intent do not count as leftover for the domain match, so "disney plus showtimes" reaches disneyplus.com.
- One of the returned results already names the site, by the same rule the bonus uses (`namedDomain`). The domain is evidence from the search itself; no domain is derived from the query alone, since probing `<token>.com` would turn a search box into a scanner. A query that names a brand whose official site did not appear anywhere in the results gets no lane. The rule matches names, not ownership: for "disney world ticket prices", a third-party disneyworld.eu answers "disney world", while Disney's own disneyworld.disney.go.com answers "go", so the lane scopes the third-party site.

The lane adds at most three results, deduplicated by URL and kept to the registrable domain it scoped to, so an engine that ignores `site:` cannot smuggle an unrelated host in. They are placed behind the pinned first result: the ranking keeps the top result where it is and re-sorts only what follows, so a page appended past that window would never be re-sorted at all.

Every failure is the search it already has. The lane runs only when SearXNG served the search, since results from the fallback mean SearXNG has just failed. It never uses the last five seconds of the 25-second search deadline, and its request is canceled at eight seconds. The request goes through `fetchSupplementarySearXNG` (`server/webSearchService.ts`): one request with no retry, which counts toward neither the circuit breaker nor the engine-health counters, so a `site:` query that comes back empty cannot slow down, open the circuit for, or mark degraded the searches users are waiting on. SearXNG itself still sees the request, so an engine that suspends the instance after a CAPTCHA does so for every search. A failure or a timeout only logs and increments a counter: it can add results, never turn a served search into a 502. `/status` reports `searches.officialLane` with how often the lane ran, how many results it added, and how often it failed.

## Integration with Search Pipeline

The search endpoint coordinates reranking in `searchEndpointServerHook.ts`:

```
1. fetchSearXNG(query, searchType, limit) - internally fetches from SearXNG, deduplicates, and cleans results
2. Text search only, when `SEARCH_OFFICIAL_LANE_ENABLED` is on: the official page lane may merge results from a `site:`-scoped second query (see above)
3. Check getRerankerStatus()
   - If healthy: rankSearchResults(query, searchType, results, preserveTopResults)
   - If unhealthy: return unranked results (fallback)
4. Return structured JSON response
```

Reranking is applied to both text and image search results. For image results, titles and URLs are reformatted into the same text-tuple shape used for text search before being sent through the reranker, then the original image data (including thumbnails) is re-matched to the reranked order. The reranker still gets the page URL, because the authority boost reads its host, so each ranked row takes an image from that page that has not been placed yet, preferring one with the same title; several images from one page all keep their own place. Text search passes `preserveTopResults: true` to keep the original top SearXNG result pinned, while image search does not.

## Model Details

| Property            | Value                                                                                                          |
| ------------------- | -------------------------------------------------------------------------------------------------------------- |
| Model               | mmarco-mMiniLMv2-L12-H384-v1                                                                                   |
| Format              | ONNX, dynamically quantized (`model_quint8_avx2.onnx`, or `model_qint8_avx512_vnni.onnx` on VNNI hosts, 119MB) |
| HuggingFace Repo    | cross-encoder/mmarco-mMiniLMv2-L12-H384-v1                                                                     |
| Type                | Cross-encoder reranker (XLM-RoBERTa, one relevance logit)                                                      |
| Size                | 12 layers, 118M parameters, of which 96M are the 250k-token vocabulary                                         |
| Max sequence length | 512 tokens, the model's own limit, enforced via `MAX_SEQUENCE_LENGTH`                                          |
| Storage             | `server/models/cross-encoder/mmarco-mMiniLMv2-L12-H384-v1/`                                                    |

It is trained on mMARCO, the machine-translated multilingual MS MARCO, and is genuinely multilingual: a 250k-token sentencepiece vocabulary shared across languages, which is also where most of the parameter count goes.

The model it replaced, `jina-reranker-v1-tiny-en`, was chosen on the belief that an English model ranked other languages well enough. Measured against 240 MIRACL queries across English, Spanish, French, German, Russian and Japanese, it scored 0.4636 nDCG@10, below the 0.4963 of the un-reranked first-stage order: on non-English content it was not adding ranking signal. This model scores 0.7992 on the same set. Part of the mechanism is the tokenizer, since an English WordPiece vocabulary spends 2.17x as many tokens on Russian and about 1.4x on Spanish, German and Japanese, so the English model paid more compute to see worse-fragmented subwords.

### Choosing the Quantized Export

The repository ships one build per CPU kernel family from the same weights: `qint8_arm64`, `qint8_avx512`, `qint8_avx512_vnni` and `quint8_avx2`. `quint8_avx2` is the portable default, because unsigned activations sidestep the signed-int8 saturation that x64 without VNNI otherwise has to work around, and it measured no slower than the arm64 build when run on arm64. The `qint8_arm64` and `qint8_avx512` builds are bit-identical in output and score 0.8039, marginally above `quint8_avx2`, but that margin is inside the noise of a 240-query set and does not buy predictable behaviour on hosts whose instruction set cannot be known in advance.

On a host whose instruction set can be known in advance, the choice is made at startup: `selectModelFile()` reads the CPU flags from `/proc/cpuinfo` and picks `qint8_avx512_vnni` on a Linux x64 host that reports `avx512_vnni` on every processor's flags line (the intersection, because on a hybrid CPU an E-core without the instruction would take a `SIGILL`), where the signed-int8 kernels have the saturating multiply-add they need and the saturation workaround is not paid for. Measured on a 2-core pin of a Ryzen AI MAX+ 395, the VNNI build scored a 17-candidate text pool in 138ms against the portable build's 182ms, a 1.32x speedup on identical weights, with scores within noise (0.8039 against 0.7992 nDCG@10 on the MIRACL set). The Space runs on two shared vCPUs: the absolute milliseconds do not transfer, the ratio is what is claimed. Hosts without the flag, and anything that is not Linux x64, load the portable build exactly as before; the startup log line names the file that was chosen.

Quantization costs nothing measurable here: 0.7992 against 0.7973 nDCG@10 for the fp32 export, for a quarter of the download and half the latency. That is a different conclusion from the one that held for the previous 33M-parameter model, where the `q8` export did measurably degrade ranking; the loss does not carry over to a model with 12 layers and a large embedding table.

The `O4` (fp16) export loads without complaint but is slower than fp32 on CPU, so it is not used either.

## Testing

`server/rerankerService.test.ts` runs in the default suite and covers Unicode sanitization, token truncation, which quantized build the host CPU's flags select, and that every document is sent as its own unpadded row, with the ONNX Runtime session, the tokenizer, and the model download all mocked. `server/rerankerServiceHook.test.ts` covers startup error handling and shutdown cleanup with the service dependencies mocked.

`server/rerankerService.integration.test.ts` loads the real model and asserts ranking quality against English and Portuguese fixtures. It downloads ~136MB, the model plus a 17MB sentencepiece tokenizer, so it is excluded from the default suite:

```sh
npx vp test run --config vitest.integration.config.ts
```

## Error Handling

| Scenario                                  | Behavior                                                                       |
| ----------------------------------------- | ------------------------------------------------------------------------------ |
| Reranker not ready                        | Falls back to unranked SearXNG results                                         |
| Model fails to load                       | Logged by the hook; reranker stays unready and search returns unranked results |
| Cached file of the wrong size             | Logged, then downloaded again before the session is created                    |
| Download shorter than the reported size   | Throws before anything is written, so the cache keeps no partial file          |
| HuggingFace unreachable with a warm cache | Metadata failure is logged and the cached files are used unchanged             |
| Empty documents array                     | Returns empty array without running inference                                  |
| Unicode sanitization needed               | Logs warning, continues with sanitized input                                   |

## Observability

`/status` reports what reranking costs and what it changes, under `reranker`:
how long a rerank takes, the share of results that survive the score filter,
how often the percentage fallback has to rescue a batch, and how often a search
was served in SearXNG's own order because the model was not loaded or threw.
The existing top-level fields remain combined totals. `byType.text` and
`byType.images` each report `reranks`, `averageMs`, `considered`, `kept` and
`keptRate`, so text snippets and image titles can be assessed separately.
For example, two text reranks taking 100 ms and 300 ms and one image rerank
taking 20 ms produce:

```json
{
  "reranker": {
    "reranks": 3,
    "averageMs": 140,
    "considered": 22,
    "kept": 7,
    "keptRate": 31.8,
    "fallbackApplied": 1,
    "skippedUnhealthy": 0,
    "failed": 0,
    "byType": {
      "text": {
        "reranks": 2,
        "averageMs": 200,
        "considered": 20,
        "kept": 5,
        "keptRate": 25
      },
      "images": {
        "reranks": 1,
        "averageMs": 20,
        "considered": 2,
        "kept": 2,
        "keptRate": 100
      }
    }
  }
}
```

`averageMs` divides elapsed time by completed, non-empty reranks and rounds to
whole milliseconds; it includes score filtering and sorting. `keptRate` is the
percentage of considered results kept, rounded to one decimal place. Combined
values use summed durations and counts, not an average of the two category
averages or percentages. Empty categories report zeros, and an empty ranking
batch does not increment either category or the combined totals.

`fallbackApplied`, `skippedUnhealthy` and `failed` stay at the top level.
An unhealthy or throwing model increments the existing skip or failure counter
without counting a completed rerank. All counters reset on server restart.
The search endpoint passes an explicit `"text"` or `"images"` category through
ranking to the counters; it is independent of whether the top result is pinned.
Only the category, counts, duration and fallback flag are recorded, never a
query, URL or result text.

See the `/status` section of `docs/overview.md` for the full field reference.

## Related Topics

- **Search System**: `docs/overview.md` - Search pipeline overview
- **Server Hooks**: `docs/overview.md#server-hook-system` - Hook registration
- **Web Search Service**: `server/webSearchService.ts` - SearXNG integration
