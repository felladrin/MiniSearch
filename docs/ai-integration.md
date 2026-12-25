# AI Integration

MiniSearch supports four AI inference backends, each with different trade-offs between privacy, performance, and setup complexity.

## Inference Types Overview

| Type                 | Privacy                         | Speed                      | Setup           | Best For                                 |
| -------------------- | ------------------------------- | -------------------------- | --------------- | ---------------------------------------- |
| **Browser** (Wllama) | Maximum (no data leaves device) | Fast (WebGPU) / Slow (CPU) | None            | Personal use, privacy-critical scenarios |
| **OpenAI**           | Low (data sent to OpenAI)       | Very Fast                  | API Key         | Maximum quality, convenience             |
| **AI Horde**         | Medium (distributed volunteers) | Variable                   | Anonymous       | Free GPU access, no setup                |
| **Internal**         | High (your infrastructure)      | Depends on hardware        | Self-hosted API | Teams, compliance requirements           |

## Browser-Based Inference

Runs AI models entirely in the browser using WebAssembly or WebGPU. No data leaves the user's device.

### Wllama

Uses `@wllama/wllama` for browser-based inference. Automatically uses WebGPU when available, falling back to CPU via WebAssembly.

**Requirements:**

- Any modern browser
- ~300MB-2GB free RAM
- WebGPU optional (Chrome 113+, Edge 113+) - enables GPU acceleration

**How It Works:**

1. Checks WebGPU availability via `"gpu" in navigator`
2. Downloads model from HuggingFace (GGUF format, cached in the browser's Origin Private File System)
3. Loads model with `n_gpu_layers: 99999` if WebGPU is present, else `0` for CPU-only
4. Runs a single-token warmup completion on the loaded model (one load only: a second load right after `exit()` doubled the peak memory, and Safari on iOS closed the tab)
5. Streams tokens via the OAI-compatible `createChatCompletion` API

One answer runs at a time: every caller that answers with the browser model queues behind the previous one in `client/modules/textGenerationWithWllama.ts`, because two loads at once fail on the browser's exclusive file lock and two cached copies double the memory. A queued answer therefore waits for the one ahead of it to finish and release its model.

**Pre-configured Models:**
Several, on HuggingFace. The full, authoritative list with HuggingFace repo IDs and sizes lives in `client/modules/wllama.ts` (`wllamaModels`) and is rendered in the Settings dropdown; refer to that file rather than a static table here, since models are added/swapped frequently.

Two constraints decide what can join that list, both measured against the shipped wasm build:

- **Every model file must stay under 2000 MiB.** In an incognito window, Chromium's OPFS stops each file at 2000 MiB, and wllama fails the download with `QuotaExceededError`. The limit is per file: in the same window, eight 512 MiB files (4000 MiB in all) were written without error, and a normal profile took a single 4000 MiB file. A model under 2000 MiB can therefore be the single GGUF from its original HuggingFace repo, since wllama 4 loads a GGUF as-is. A bigger one must be split (`llama-gguf-split --split --size`) and published to a `Felladrin/gguf-sharded-<QUANT>-<Name>` repo. The existing sharded entries stay as they are: moving them to single files would make every user download those models again.
- **The wasm linear memory ceiling is 4 GiB.** Models at ~3.5 GB and above OOM during buffer reserve, so the practical catalog ceiling is around 3.7 GB of weights.

One entry is the exception to "measured against the shipped wasm": Raon-1 nano 3B sits in the catalog and the dropdown, labeled "(wllama support pending)", because the `raon1nano` architecture is not yet in the llama.cpp build the wasm ships (upstream [ggml-org/llama.cpp#32200](https://github.com/ggml-org/llama.cpp/pull/32200) is open). It cannot answer until wllama ships that support; the sharded files and the entry are published so it starts working the day it does.

Models whose chat template thinks by default (Granite 4.2, Gemma 4, Spark X2.6, Qwen 3 and 3.5, Polaris, DeepSeek R1 Distill, LittleLamb, Raon-1 nano) keep thinking: wllama splits their chain of thought into a `reasoning_content` channel, and MiniSearch wraps it in the configured reasoning markers so the thinking UI shows it while the answer follows. Thinking spends the same token budget as the answer, so these models are slower. To keep a long-winded model from thinking its way out of the context window without ever answering, thinking models ship with `reasoningBudgetTokens` (wllama's `reasoning_budget_tokens`, currently 1024): once the chain of thought runs that long, the engine closes the reasoning channel and forces the final answer. A cut-off chain of thought degrades the answer, so the budget is a backstop, not a target: every model also gets `reasoning_effort: "low"` in its chat template variables, which templates that support it (Granite 4.2, Spark X2.6) answer by thinking less, and the others ignore.

`node scripts/wllama-catalog-check.cjs` HEADs every file of every catalog model on HuggingFace (each shard of a split model) and verifies the claimed sizes; run it after adding or re-sharding a model.

**Adding a model:**

1. Check that the wasm build can run it: the architecture must exist in `node_modules/@wllama/wllama/esm/wasm/wllama.wasm` (grep the binary for the architecture name), and the quant must stay under the two ceilings above. Then run it for real with `npm run bench:wllama -- --model owner/repo/file.gguf` ([wllama benchmark](development-commands.md#wllama-benchmark)), on both devices: speed and answer quality can rank differently on WebGPU and on CPU.
2. Under 2000 MiB, point the entry at the single GGUF in its original repo. At 2000 MiB or more, shard it (`llama-gguf-split --split --size`, or an equivalent) and publish it to a `Felladrin/gguf-sharded-<QUANT>-<Name>` repo.
3. Add it to `client/modules/wllama.ts`. A template that thinks by default needs nothing extra (its `reasoning_content` channel is streamed into the thinking UI), but it does need `reasoningBudgetTokens`, so it cannot think past the context without answering.
4. Run `node scripts/wllama-catalog-check.cjs` and `npx vp test run client/modules/wllama.test.ts`.
5. Update this document and the defaults in `docs/configuration.md`.

**Configuration:**

- Settings → Inference Type: `Browser`
- Settings → Wllama Model: Select from dropdown
- Settings → CPU threads: Relevant only when the model runs on the CPU (always the case on iOS, see below)

**WebGPU Detection:**

`webGpuSupport` in `client/modules/webGpu.ts` decides once per page load whether models run on the GPU (`n_gpu_layers: 99999`) or the CPU (`0`), and which default model a new profile gets. Having the WebGPU API is not enough, because wllama's shaders use subgroups and the `subgroup_id` builtin. The GPU is used only when all of these hold:

- `navigator.gpu` exists, and `navigator.gpu.wgslLanguageFeatures` has `subgroup_id` (Chrome 137 has the API but not this, and every model aborted there).
- `navigator.gpu.requestAdapter()` returns an adapter within 5 seconds.
- The adapter is not a software fallback (`adapter.info.isFallbackAdapter`).
- The adapter has the `subgroups` feature.

The result and its reason go to the app's logs.

**Safari on iOS:**

Measured on an iPhone 12 Pro (iOS 27.2.1, Safari 27.2) on 2026-12-12. Check these first when the browser model misbehaves on an iPhone or iPad:

- Models run on the CPU. Safari has the WebGPU API and an Apple adapter, but no `subgroups` feature and no `subgroup_id` builtin, so the detection above falls back.
- wllama runs its compat build, downloaded from jsDelivr. Safari has JSPI but no wasm relaxed SIMD, and wllama needs both for its main build (`needCompat` in `@wllama/wllama`).
- A page can hold only one 4 GiB wasm memory reservation at a time, and the compat worker asks for exactly that (`maximum: 65536` pages, `shared: true`). Any other wasm memory alive on the page makes the model load fail with `RangeError: Out of memory` ("Failed to generate response" in the UI). So client code must not run wasm on the main thread: SHA digests use `crypto.subtle`, argon2 runs in a worker that is closed after each call (`client/modules/argon2.ts`), and `scripts/architectural-linter.cjs` rejects `hash-wasm` imported anywhere else in `client/`. A second wllama instance (dictation while an answer runs) hits the same limit.
- Two model instances in memory at once make iOS close the tab, so `initializeWllama` loads the model only once.
- Safari reports 4 processors on that 6-core chip, and the chip has no SMT, so `getDefaultCpuThreads` uses all of them on iPhone and iPad. With a 927-token prompt, 4 threads processed 20 to 22 tokens/s, 2 threads 8 to 13, and 6 threads were no faster than 4.

To test on a real device, see [Testing on an iPhone](development-commands.md#testing-on-an-iphone).

**Limitations:**

- First load requires model download (progressive via sharded files)
- Limited to smaller models (~4B params max due to browser memory)
- CPU mode is 2-5x slower than WebGPU

## OpenAI API Integration

Uses OpenAI's API or any OpenAI-compatible service.

**Setup:**

1. Get API key from OpenAI or compatible provider
2. Settings → Inference Type: `OpenAI`
3. Settings → OpenAI API Key: Enter key
4. Settings → OpenAI Model: Select or enter model ID

**Supported Providers:**

- OpenAI (gpt-4, gpt-3.5-turbo)
- Anthropic (via OpenAI-compatible endpoint)
- Google (Gemini via OpenAI-compatible endpoint)
- Any custom provider with OpenAI-compatible API

**Features:**

- Streaming responses, built on the Vercel AI SDK (`ai` + `@ai-sdk/openai-compatible`)
- Auto model selection (if blank)
- On a request error, automatically retries up to 5 times, switching to a different model fetched from the provider's `/models` endpoint each time (100ms × attempt backoff between retries)
- Reasoning content support: reasoning/thinking output is wrapped between configurable `reasoningStartMarker`/`reasoningEndMarker` settings (default `<think>` / `</think>`). The wrapped block stays in the stored response for the thinking UI, but prompts built from earlier turns (the chat continuation, conversation summaries, follow-up questions and related search queries) send only the answer, via `answerOnly` / `withoutReasoning` in `textGenerationUtilities.ts`

**Configuration:**

```typescript
{
  inferenceType: 'openai',
  openAiApiKey: 'sk-xxx',
  openAiApiModel: 'gpt-4', // Optional: auto-detected if empty
  openAiContextLength: 4096
}
```

**Privacy Considerations:**

- Search queries and results sent to OpenAI
- Not suitable for sensitive data
- Consider internal API for private data

## AI Horde Integration

Uses aihorde.net, a distributed volunteer GPU network.

**Setup:**

1. Settings → Inference Type: `AI Horde`
2. (Optional) Settings → AI Horde API Key: Get from aihorde.net
3. Settings → AI Horde Model: Select preferred model

**How It Works:**

1. With no model selected, the five text models with the most requests this month are picked, counting only models with an online worker that writes at least 1024 tokens (cached for 5 minutes)
2. Request sent to AI Horde API
3. Distributed to volunteer workers
4. Multiple workers may process in parallel
5. First response wins (race condition handling)
6. Results streamed back

**Features:**

- Free to use (anonymous or authenticated)
- Kudos-based priority system
- Large model selection (70B+ params available)
- No API key required (but recommended for priority)

**Configuration:**

```typescript
{
  inferenceType: 'horde',
  hordeApiKey: '0000000000', // Default anonymous key; set your own for priority
  hordeModel: '' // Optional; empty asks for the five most requested models this month and races two requests, using the first one that answers; one that fails is ignored while the other is still running
}
```

**Limitations:**

- Anonymous requests ask for 1024 output tokens and allow Horde to lower them to the available free allowance. A smaller allowance or worker limit can still produce a truncated answer.
- Variable latency (depends on worker availability)
- Quality varies by worker
- May queue during high demand
- Requires internet connection

## Internal API Integration

Self-hosted OpenAI-compatible API for teams and compliance.

**Setup:**

1. Host an OpenAI-compatible API (e.g., vLLM, llama.cpp server, Ollama with OpenAI compat)
2. Configure environment variables (see `docs/configuration.md`)
3. Settings → Inference Type: `Internal`

**Environment Variables:**

```bash
INTERNAL_OPENAI_COMPATIBLE_API_BASE_URL="https://llm.company.com/v1"
INTERNAL_OPENAI_COMPATIBLE_API_KEY="sk-internal-xxx"
INTERNAL_OPENAI_COMPATIBLE_API_MODEL="llama-3.1-8b"
INTERNAL_OPENAI_COMPATIBLE_API_NAME="Company LLM"
```

**Server-Side Proxy:**
The internal API uses a server-side proxy to:

- Hide API keys from client
- Add request logging/auditing
- Apply rate limiting
- Enable token-based authentication

**Endpoint:**

```
POST /inference?token=<argon2-hashed-search-token>
Content-Type: application/json

{
  "messages": [...],
  "temperature": 0.35,
  "top_p": 1.0,
  "max_tokens": 4096,
  "stream": true
}
```

The token is passed as a URL query parameter (`?token=`), verified server-side with Argon2 against the token the server is holding, not as an `Authorization: Bearer` header. The model field is optional; if `INTERNAL_OPENAI_COMPATIBLE_API_MODEL` is unset, the server fetches and randomly selects from the upstream's available models.

**Observability:** what happens to these requests is counted on `/status`
under `inference`: how many answers finished, how many failed before or after
the first token, how many models were tried, and which model ids failed. See
the `/status` section of `docs/overview.md` for the field reference.

**Features:**

- Private data stays in your infrastructure
- Custom model selection
- Server-side logging
- Compatible with any OpenAI-compatible API

**Recommended Self-Hosted Options:**

- **vLLM**: High-performance, production-ready
- **llama.cpp server**: Single binary, easy setup
- **Ollama**: Simple, Docker-friendly
- **text-generation-webui**: Feature-rich, UI included

## Text Generation Flow

### Search-Triggered Generation

```
User Query
    ↓
searchAndRespond() [client/modules/textGeneration.ts]
    ↓
startTextSearch() → searchText() [search.ts]
    ↓
Wait for search results
    ↓
canStartResponding() checks state
    ↓
Load AI model (if browser-based)
    ↓
Generate system prompt with search results
    ↓
Stream response via selected inference type
    ↓
Update PubSub channels (response, textGenerationState)
```

The AI context includes the 6 best-scored text search results (a fixed value, `searchResultsToConsider` in `client/modules/textGenerationUtilities.ts`, picked by `client/modules/searchResultSelection.ts`), not a user-configurable setting. Without reranker scores, the first 6 are used.

### Chat Generation

```
User sends message
    ↓
generateChatResponse() [textGeneration.ts]
    ↓
Manage token budget (75% of 4096 = ~3072 tokens)
    ↓
Create conversation summary if needed (800-token limit)
    ↓
Build context: System prompt + Summary + Recent turns
    ↓
Call inference API (streaming)
    ↓
Update PubSub (chatMessages, response)
    ↓
Save to history database
```

Before the answer, a follow-up question gets its own web search, and the query for it is written by `generateRelatedSearchQuery` (`client/modules/relatedSearchQuery.ts`). That call goes through `generateReplyToMessages`, not `generateChatResponse`: it sends the conversation with the same 75% token budget, but without the system prompt and the search results. Those carry pages in many languages: with them in front and the instruction to name the subject, Gemma 3 4B wrote the query for a Chinese question in another language (Turkish, Persian) in 4 of 9 runs, and without them in 2 of 9 (the old prompt, which did not ask for the subject, stayed in Chinese in 9 of 9). The prompt also asks for a query that makes sense on its own, so "why did they delay the release" becomes a query that names what "they" delayed. It also asks the model to copy a relative date ("next month", 明年) as written: `runFollowUpSearch` then anchors it, while a 4B model given today's date wrote "November 2026" for "next month" on 2026-11-19. The model still drops the phrase at times, writing a year of its own ("苹果 2025 新手机 发布时间" for 明年的呢), so the anchors come from the question the user typed: `normalizeFollowUpDates` (`shared/relativeDates.ts`) removes the years the model wrote and the user did not type in any message, then appends the question's anchors. A month the model writes without a year ("November releases") stays in the query next to the anchor. A query that still comes out in another script than the question's (Turkish or Persian for a Chinese question) gets one more call that translates it, naming the language: that held where asking harder in the main prompt did not. The question's script is the non-Latin one with the most words, since brand names can outnumber the Chinese letters ("iPhone呢"). A CJK character or a Hangul syllable counts as a word, while the other scripts need three letters in a row, because English questions write Greek letters as symbols, alone or in pairs ("α and β error", "γδ T cells"). Latin counts only when nothing else is there, and then any Latin letter in the query is enough ("Tencent founder 马化腾"). A question whose script serves several languages (Arabic, Bengali, Cyrillic, Devanagari) or is Latin cannot be named safely, so its query falls back to the typed question, as does a translation that misses again. Known gaps: Latin-script drift (English to French) is not caught; a Chinese query passes for a Japanese question, since kanji and kana count as one script; a Japanese question in kanji only is translated as Chinese; and an English question that quotes a word in another script gets its query translated into that language ("who is 雷军") or searched as typed when the script has no single language ("who is Путин").

After the answer, the follow-up question suggested in the chat input is written by `generateFollowUpQuestion` (`client/modules/followUpQuestions.ts`), also through `generateReplyToMessages`. Its prompt carries the topic and the answer itself, so it needs neither the system prompt nor the search results, and it never reads or writes the conversation summary. A prompt over the 75% budget yields no suggestion.

### Text Generation State Machine

`textGenerationStatePubSub` drives the AI response UI through these states:

| State                            | Description                                                                                                 |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `idle`                           | No response yet, waiting for user input                                                                     |
| `awaitingModelDownloadAllowance` | Browser inference only: waiting for user consent to download the model (when `allowAiModelDownload` is off) |
| `loadingModel`                   | Downloading/loading the AI model (browser inference only)                                                   |
| `awaitingSearchResults`          | Waiting for search results before generating                                                                |
| `preparingToGenerate`            | Search results ready, request being sent to the inference backend                                           |
| `generating`                     | Response generation in progress; Horde may still be queued before the first token                           |
| `interrupted`                    | User clicked Stop; generation aborts without overwriting the partial response                               |
| `completed`                      | Full response received                                                                                      |
| `failed`                         | Error occurred during generation                                                                            |

While `generating` has no response text yet, the answer card shows the same skeleton as `preparingToGenerate` and keeps the Stop button available. This covers Horde's queued wait without hiding the response card.

For non-browser inference types (`openai`, `internal`, `horde`), the state skips `loadingModel` and `awaitingModelDownloadAllowance`, going from `awaitingSearchResults` straight to `preparingToGenerate` then `generating` or `failed`.

### Response Throttling

Two PubSub update functions are throttled to 12 updates per second to ensure UI performance during high-frequency streaming:

- `updateResponse` &rarr; `responsePubSub`
- `updateReasoningContent` &rarr; `reasoningContentPubSub`

### Inference Backend Dispatch

When search results are ready, `searchAndRespond()` selects the inference backend based on `settings.inferenceType`:

```
settings.inferenceType
  ├── 'browser'  → generateTextWithBrowser()    [client/modules/textGenerationWithWllama.ts]
  ├── 'openai'   → generateTextWithOpenAi()     [client/modules/textGenerationWithOpenAi.ts]
  ├── 'horde'    → generateTextWithHorde()      [client/modules/textGenerationWithHorde.ts]
  └── 'internal' → generateTextWithInternalApi() [client/modules/textGenerationWithInternalApi.ts]
```

For browser inference, the system first loads the model from HuggingFace with a warmup pass, then streams tokens via the OAI-compatible `createChatCompletion` API. Each backend module implements the same contract: build context from search results + system prompt, call the inference API, stream tokens via PubSub updates.

### Cancellation

Every call to a backend takes an `AbortSignal` from its caller (`generateText(signal)`, `generateChat(messages, onUpdate, signal)`), and that signal is the only thing a backend stops on. No backend reads `textGenerationState` or keeps cancel state of its own between calls, so one generation can never stop another.

- `searchAndRespond()` holds one controller for the current search and aborts it when a new search starts.
- The Stop button calls `interruptSearch()`, which sets the state to `interrupted` and aborts that search's controller.
- `ChatInterface` creates one controller per send and per regenerate, and aborts the ones still running when it unmounts.
- A history restore calls `cancelSearchAnswer()`, which aborts the search's controller without writing a state, since the restore publishes its own answer and state.
- An answer that returns after its signal was aborted saves nothing and writes no state. An answer that finishes is saved under the query and search run id captured when its search started, not under whatever search is current when it returns.

## Conversation Memory

### Token Budget Management

- **Context Window:** 4096 tokens
- **Reserved for Response:** 25% (~1024 tokens)
- **Available for Context:** 75% (~3072 tokens)

**Allocation Priority:**

1. System prompt (with search results)
2. Conversation summary (if exists)
3. Recent chat messages (newest first)
4. Older messages (summarized or dropped)

### Rolling Summaries

When conversation exceeds token budget:

1. **Detect Overflow:** Current tokens > 3072
2. **Generate Summary:** Call LLM with 800-token limit
3. **Store Summary:** Save in conversationSummaryPubSub
4. **Drop Old Messages:** Remove summarized messages from chatMessages
5. **Continue:** Use summary + remaining messages for context

**Summary Prompt:**

```
Summarize this conversation in 3-5 sentences, preserving key facts
and user intent. Be concise but informative.
```

## Text-to-Speech

The "Listen to response" button reads the answer aloud. Two engines back it:

| Engine       | Setting value     | Voice source                                                               | Works offline                                                                                                         |
| ------------ | ----------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Local neural | `local` (default) | Piper (VITS) models run in the browser through `@diffusionstudio/vits-web` | No: only the voice model is stored in OPFS, so the voice index, the ONNX runtime and the phonemizer are fetched again |
| System       | `system`          | `speechSynthesis`, whatever the OS provides                                | Yes                                                                                                                   |

### Flow

1. `speak()` in `client/modules/textToSpeech.ts` strips reasoning blocks, link
   targets and markdown punctuation, then splits the answer into sentences.
2. The sentences go to `client/modules/textToSpeechWorker.ts`, which synthesizes
   them one at a time and posts each WAV buffer back, so playback starts on the
   first sentence instead of waiting for the whole answer.
3. The main thread queues the buffers and plays them in order.

`client/modules/piper.ts` is the only module that imports the package, so
replacing it with a bespoke `onnxruntime-web` setup is a one-file change.

### Falling back

The system voices take over when the local engine cannot run: the voice
catalogue is unreachable, no local voice matches the language, the worker fails
before anything is audible, or synthesis succeeds but no chunk could be played
(a browser that no longer counts the click as a gesture allowing audio, for
instance). Once a sentence has been heard, or while one is playing, the
fallback is skipped, because restarting would repeat it. Stopping playback is
not a failure and never falls back.

### Voices

The catalogue is fetched at runtime from the published voice index rather than
hardcoded: it already lists more voices than the package's own `VoiceId` union,
and a stale copy would offer voices that fail to download. The settings form
lists every local voice, grouped by language, with the browser's language
first. It lists the OS voices only when the system engine is selected.

With no voice chosen, `speak()` picks one for the language of the answer,
which follows the question's language rather than the browser's. `franc-min`
detects it, loaded on the first Listen press rather than with the page. The
pick prefers a `medium` voice of that language over `low` and `x_low`, and
takes a `high` one only when the language publishes nothing else, since a high
voice costs up to 137 MB against the 63 MB of a typical medium one; among
voices of the same quality, one of the browser's region wins when the answer
is in the browser's language. With the system engine, or when no local voice
speaks that language (Japanese, Korean and Hindi have none), the language is
passed to `speechSynthesis` so the OS picks its own voice. The browser's
language is used instead when the detector cannot tell, fails to load, or does
not know the browser's language at all (Danish, Finnish and Catalan among
them), since it would then read an answer in that language as a neighbouring
one. A chosen voice reads every answer, whatever its language.

### Third-party requests

The local engine contacts four hosts, when Listen is pressed and when the Voice
settings panel lists the local voices. Two of them are new to this feature: the
ONNX runtime and the phonemizer come from CDNs, while browser inference already
downloads its models from HuggingFace. See the privacy note in
`docs/security.md`.

The speech models wllama can run since 3.13.0 were measured against Piper and
turned down; the numbers and reasons are in
[speech-model-evaluation.md](speech-model-evaluation.md).

## Dictation

The microphone button inside the search field and the chat follow-up field
fills the field from speech. Two engines back it, chosen by the
`enableLocalDictationModel` setting:

| Engine    | Model                                       | Where the audio goes                    | When the text appears |
| --------- | ------------------------------------------- | --------------------------------------- | --------------------- |
| On-device | Qwen3-ASR 0.6B (Q4_K_M), run through wllama | Nowhere: it is transcribed in the page  | When the user stops   |
| Browser   | The browser's own `SpeechRecognition`       | To the browser vendor, in most browsers | While the user speaks |

### Flow

1. Each press creates a wllama instance of its own, separate from the chat
   model's, and loads the model from a Hugging Face URL pinned to one commit.
   The first press downloads about 700 MB, which OPFS keeps for the next ones.
   The microphone opens only once the model is ready.
2. `client/modules/speechToText.ts` records 16 kHz mono audio through an
   `AudioContext`, for at most two minutes, so the recording fits the model's
   4096-token context.
3. When the user stops, the recording is wrapped in a WAV file and passed to
   `createTranscription`. The model's `language <name><asr_text>` prefix is
   stripped, the text is spliced into the field, and the model is unloaded.

The model is not kept loaded between presses, so a second dictation costs a
load from OPFS (about 2 seconds) instead of holding hundreds of megabytes of
memory next to the chat model. When it cannot load, the button falls back to
the browser's recognizer and says so, because the audio's destination changes.
Why Qwen3-ASR replaced Moonshine, and which other models were tried, is in
[speech-model-evaluation.md](speech-model-evaluation.md).

## Error Handling and Fallbacks

### Browser Inference Failures

Wllama handles both WebGPU and CPU paths internally. If the model fails to load or generation fails, the error propagates to `textGeneration.ts`, which sets `textGenerationState` to `failed` and surfaces a retry option to the user. A generation whose signal was aborted (Stop, or a newer search) sets no state of its own: Stop has already set `interrupted`, and a newer search owns the state. There is no separate fallback engine to switch to.

### API Failures

- **OpenAI:** Retry with exponential backoff, fallback to cheaper model
- **AI Horde:** Queue with timeout, retry with different model
- **Internal:** Log error, return user-friendly message

### State Recovery

If generation fails mid-stream:

1. Set `textGenerationState` to `failed`
2. Preserve partial response in `responsePubSub`
3. Allow user to retry or modify query

## Performance Optimization

### Model Caching

Wllama model shards are cached in the browser's Origin Private File System after the first download. Subsequent loads are instant with no re-download required.

### Streaming Strategy

- Tokens streamed at 12 updates/second max (throttled)
- UI updates batched via React's automatic batching
- Web Workers used for non-blocking inference

### Progressive Model Loading

Wllama models are sharded (split into chunks):

1. Download metadata first (small, fast)
2. Download required shards progressively
3. Start inference when first shards available
4. Continue downloading remaining shards in background

## Best Practices

### For Privacy-Critical Use

- Use Browser inference (Wllama)
- Set `historyRetentionDays: 0` (no persistence)

### For Maximum Quality

- Use OpenAI GPT-4 or Internal API with large model
- Adjust temperature: 0.5-0.7 for factual, 0.8-1.0 for creative

### For Cost Efficiency

- Use AI Horde (free) or Browser inference - Wllama (one-time download)
- Limit `inferenceMaxTokens: 2048`

### For Teams/Enterprise

- Deploy Internal API with vLLM
- Set `ACCESS_KEYS` for access control
- Enable server-side logging
- Use consistent `INTERNAL_OPENAI_COMPATIBLE_API_MODEL`

## Related Topics

- **Configuration**: `docs/configuration.md` - Environment variables and settings
- **Conversation Memory**: `docs/conversation-memory.md` - Detailed token budgeting
- **UI Components**: `docs/ui-components.md` - How AI response UI works
- **Security**: `docs/security.md` - Privacy implications of each inference type
