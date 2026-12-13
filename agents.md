# MiniSearch Agent Guidelines

This is your navigation hub. Start here, follow the links, and return when you need orientation.

## Before You Start

**New to this codebase?** Read in this order:

1. `docs/quick-start.md` - Get it running
2. `docs/overview.md` - Understand the system
3. `docs/project-structure.md` - Navigate the code

**Making changes?** Check:

- `docs/coding-conventions.md` - Code style
- `docs/development-commands.md` - Available commands
- `docs/pull-requests.md` - How to submit

## Repository Map

### Getting Started

- **`docs/quick-start.md`** - Installation, first run, verification
- **`docs/overview.md`** - System architecture and data flow
- **`docs/project-structure.md`** - Directory layout and component organization

### Configuration & Setup

- **`docs/configuration.md`** - Environment variables and settings reference
- **`docs/configuration.md#tuning-the-search-engines`** - Replacing the SearXNG settings file at container start: engine selection, engines blocked from an IP, the `TMPDIR` requirement
- **`docs/security.md`** - Access control, privacy, and security model

### Core Functionality

- **`docs/api.md`** - HTTP endpoint reference: parameters, responses, and error codes
- **`docs/ai-integration.md`** - AI inference types (Wllama, OpenAI, AI Horde, Internal)
- **`docs/wllama-model-evaluation.md`** - How in-browser models are scored on MiniSearch's task
- **`docs/speech-model-evaluation.md`** - The speech models tried for dictation and reading aloud, and why only Qwen3-ASR made it in
- **`docs/ui-components.md`** - Component architecture and PubSub patterns
- **`docs/search-history.md`** - History database schema and management
- **`docs/conversation-memory.md`** - Token budgeting and rolling summaries
- **`docs/reranking.md`** - Reranker subsystem and model lifecycle
- **`docs/page-content.md`** - Reading result pages to ground AI answers
- **`docs/glossary.md`** - Codebase-specific terms and domain concepts

### Development

- **`docs/development-commands.md`** - Docker, npm, and testing commands
- **`docs/failure-injection.md`** - Graceful-degradation test matrix
- **`docs/development-commands.md#testing-on-an-iphone`** - Driving Safari on an iPhone from a Mac; read Safari on iOS in `docs/ai-integration.md` first
- **`docs/coding-conventions.md`** - Style guide and patterns
- **`docs/pull-requests.md`** - PR process and merge philosophy
- **`docs/core-technologies.md`** - Technology stack and dependencies
- **`docs/design.md`** - UI/UX design principles

## Agent Decision Tree

```
Need to:
├── Add a feature?
│   ├── UI component → docs/ui-components.md
│   ├── AI integration → docs/ai-integration.md
│   ├── Search functionality → client/modules/search.ts
│   └── Settings option → docs/configuration.md
├── Fix a bug?
│   ├── UI issue → Check component + PubSub channels
│   ├── AI not working → docs/ai-integration.md + browser console
│   ├── Search failing → Check SearXNG + server hooks
│   └── Build error → docs/development-commands.md
├── Configure deployment?
│   ├── Environment variables → docs/configuration.md
│   ├── Access control → docs/security.md
│   └── Docker setup → docs/overview.md
└── Understand data flow?
    ├── Search flow → client/modules/search.ts
    ├── AI generation → client/modules/textGeneration.ts
    ├── State management → docs/ui-components.md
    └── History/Chat → docs/search-history.md + docs/conversation-memory.md
```

## Key Files Reference

### Entry Points

- `client/index.tsx` - React app initialization
- `vite.config.ts` - Vite dev server with hooks. There is no standalone server entry point: every `server/*ServerHook.ts` is a connect middleware this file mounts through `configureServer` (dev) and/or `configurePreviewServer` (preview and production). To exercise an endpoint locally, run `npm run dev`, or `npm run build && npm run preview`; the Docker image serves `vp preview` directly, without npm. The file is also the single source of truth for the Vite+ toolchain: its `lint`, `fmt` and `staged` blocks configure Oxlint, Oxfmt and the pre-commit hook.
- `Dockerfile` - Two-stage container build: `development` (used by `docker-compose.yml`, keeps npm) and `production` (published, npm removed)

### Business Logic Modules

- `client/modules/search.ts` - Search orchestration and caching
- `client/modules/textGeneration.ts` - AI response flow
- `client/modules/pubSub.ts` - All PubSub channels
- `client/modules/settings.ts` - Settings management
- `client/modules/history.ts` - Search history database

### Server-Side Modules

- `server/searchEndpointServerHook.ts` - `/search` endpoints
- `server/pageContentEndpointServerHook.ts` - `/page-content` endpoint
- `server/internalApiEndpointServerHook.ts` - `/inference` proxy
- `server/webSearchService.ts` - SearXNG integration
- `server/rerankerService.ts` - Local result reranking

### UI Components

- `client/components/DictationButton.tsx` - Microphone control shared by the search field and the chat follow-up field
- `client/components/App/` - Application shell with error boundaries
- `client/components/Search/Form/` - Search input and form
- `client/components/Search/Form/SearchSettingsMenu.tsx` - The search settings panel next to the Search button
- `client/modules/storedDataStats.ts` - Reads what the app holds in the browser, for the App Data drawer
- `client/components/Search/Results/` - Textual and graphical results display
- `client/components/Search/History/` - History drawer, opened from the menu
- `client/components/AiResponse/` - AI response display and chat interface
- `client/components/Pages/Main/` - Main page layout
- `client/components/Pages/Main/Menu/` - The Menu dropdown and the drawers its items open (AI, Interface, Voice settings, Search History, App Data, App Logs)
- `client/components/Pages/Main/Menu/AppDataDrawer.tsx` - What the browser holds, and the button that clears it
- `client/components/DropdownPanel.tsx` - The popover panel both the search settings and the menu open
- `client/components/Pages/AccessPage.tsx` - Access key validation page
- `client/components/Analytics/SearchStats.tsx` - Search analytics cards
- `client/components/Logs/` - Application logging modal
- `client/components/Settings/HistorySettings.tsx` - History configuration UI, a tab of the history drawer

### Client Modules

- `client/modules/pubSub.ts` - All PubSub channels for state management
- `client/modules/search.ts` - Search orchestration and IndexedDB caching
- `client/modules/textGeneration.ts` - AI response generation and chat handling
- `client/modules/textGenerationWithWllama.ts` - Browser-based inference
- `client/modules/textGenerationWithOpenAi.ts` - OpenAI-compatible API inference
- `client/modules/textGenerationWithHorde.ts` - AI Horde distributed inference
- `client/modules/textGenerationWithInternalApi.ts` - Internal API proxy inference
- `client/modules/settings.ts` - Default settings and inference type definitions
- `client/modules/history.ts` - IndexedDB persistence for searches and chat
- `client/modules/wllama.ts` - Wllama model configuration and management
- `client/modules/webGpu.ts` - Whether the GPU can run wllama's shaders (API, `subgroup_id`, a real adapter with `subgroups`); decides GPU or CPU and the default model
- `client/modules/querySuggestions.ts` - Search suggestion UI, stored in IndexedDB
- `client/modules/relatedSearchQuery.ts` - Generates related search queries
- `client/modules/searchResultSelection.ts` - Picks the results the answer reads, by score when they carry one
- `client/modules/imageResultKey.ts` - Identifies an image result tuple through `shared/imageIdentity.ts`: its full-size source, then its thumbnail, then its page, since one page can hold several images. The server's dedupe and the history merge use the same function
- `client/modules/searchAttempts.ts` - The newest search attempt per search run, so a late result can tell it was replaced by a retry that kept the run id
- `client/modules/followUpQuestions.ts` - Generates follow-up questions via `followUpQuestionPubSub`
- `client/modules/accessKey.ts` - Validates and stores access keys using argon2id hashing and localStorage
- `client/modules/parentWindow.ts` - PostMessage API for embedding in parent windows
- `client/modules/searchTokenHash.ts` - CSRF protection token generation
- `client/modules/argon2.ts` - Runs each argon2 hash or check in a worker closed right after: hash-wasm's WebAssembly memory on the main thread stops iOS Safari from reserving the memory wllama needs. The architectural linter rejects `hash-wasm` imported anywhere else in `client/`, except in worker files and tests
- `client/modules/pageContent.ts` - Requests extracted page text from `/page-content`
- `client/modules/pageExcerptAllocation.ts` - Pure page-excerpt budget logic, shared by the worker and the synchronous fallback
- `client/modules/pageExcerptWorker.ts` - Tokenizes page bodies off the main thread at the search-to-generation handoff
- `client/modules/pageExcerptWorkerProtocol.ts` - Message types shared by both sides of the excerpt worker
- `client/modules/systemPrompt.ts` - System prompt templates
- `client/modules/logEntries.ts` - Application logging with unique IDs
- `client/modules/appInfo.ts` - Application metadata and version info
- `client/modules/textToSpeech.ts` - Reads answers aloud: engine selection, fallback, and the playback queue
- `client/modules/textToSpeechWorker.ts` - Synthesizes sentences off the main thread
- `client/modules/textToSpeechWorkerProtocol.ts` - Message types shared by both sides of the worker
- `client/modules/piper.ts` - The only module that imports `@diffusionstudio/vits-web`
- `client/modules/speechToText.ts` - Dictation: microphone capture, the on-device Qwen3-ASR model's lifecycle, and engine selection between it and `SpeechRecognition`
- `client/modules/keyboard.ts` - Keyboard shortcut handling
- `client/modules/stringFormatters.ts` - Text formatting utilities
- `client/modules/types.ts` - Shared TypeScript type definitions

### Server Modules

- `server/searchEndpointServerHook.ts` - `/search/text` and `/search/images` endpoints
- `server/thumbnailEndpointServerHook.ts` - `/thumbnail` endpoint: one search-result thumbnail at a time, token-gated, with an in-process LRU in front of the upstream host
- `server/internalApiEndpointServerHook.ts` - `/inference` proxy to self-hosted API
- `server/internalApiConfig.ts` - Reads and validates every Internal API environment variable; the `/inference`, `/api/config` and `/status` hooks all go through it
- `server/internalApiModelPicker.ts` - Chooses the model for each `/inference` attempt: the configured list twice, or random picks from `/models` with one refetch
- `server/utils/readJsonBody.ts` - Reads a JSON request body up to a byte limit, reporting too large or invalid instead of throwing
- `server/utils/chatCompletionSse.ts` - Writes OpenAI `chat.completion.chunk` events, the `[DONE]` end, and in-stream errors
- `server/validateAccessKeyServerHook.ts` - Access key validation endpoint
- `server/statusEndpointServerHook.ts` - `/status` health check endpoint
- `server/configEndpointServerHook.ts` - `/api/config` runtime client configuration
- `server/rerankerServiceHook.ts` - Reranker model lifecycle management
- `server/biEncoderServiceHook.ts` - Starts and stops the bi-encoder service with the server; the bi-encoder scores query-passage relevance for page reading (`server/pageContentService.ts`)
- `server/compressionServerHook.ts` - gzip/brotli compression for responses
- `server/crossOriginServerHook.ts` - COOP/COEP headers for SharedArrayBuffer
- `server/cacheServerHook.ts` - Cache-Control headers (preview server only)
- `server/webSearchService.ts` - SearXNG integration with circuit breaker and retry logic
- `server/fallbackSearchService.ts` - Fallback text-search cascade over Parallel, You.com, Keenable and the operator-configured `custom` HTTP provider for when SearXNG fails and `SEARCH_FALLBACK_ENABLED` is on, with a per-provider pause after a 429
- `server/pageContentService.ts` - Reads result pages and extracts query-relevant passages
- `server/pageReadHostBreaker.ts` - Per-host circuit breaker for page reads: skips a host that refused the last three reads, then probes it once
- `server/utils/publicUrl.ts` - Blocks private and reserved addresses before a server-side fetch
- `server/utils/requestUrl.ts` - Parses a request URL against a fixed base and refuses a malformed `Host` header, so the endpoint hooks cannot crash on one
- `server/rerankerService.ts` - Reranker service (ONNX Runtime inference)
- `server/rankSearchResults.ts` - Score-based filtering and result reordering
- `server/searchToken.ts` - CSRF token generation and storage
- `server/verifiedTokens.ts` - In-memory `Set<string>` of verified session tokens
- `server/verifyTokenAndRateLimit.ts` - Token verification and rate limiting
- `server/handleTokenVerification.ts` - Search token validation logic
- `server/searchesSinceLastRestart.ts` - In-memory search counters for analytics
- `server/downloadFileFromHuggingFaceRepository.ts` - Downloads model files from HuggingFace

### Hooks

- `client/hooks/useSearchHistory.ts` - Search history management from IndexedDB
- `client/hooks/useHistoryRestore.ts` - Restores full search state from history
- `client/hooks/useSettingsForm.ts` - Mantine form over a list of settings keys that writes only the keys that changed
- `client/hooks/useScreenWakeLock.ts` - Keeps the screen awake while a response is generating

## Common Tasks Quick Reference

### Add a new AI model

1. Check the wasm build can run it: the architecture must exist in `node_modules/@wllama/wllama/esm/wasm/wllama.wasm` (grep the binary for the arch name), and the quant must stay under the ceilings in `docs/ai-integration.md` (every file under 2000 MiB; total weights under ~3.7 GB). Then run it for real with `npm run bench:wllama -- --model owner/repo/file.gguf` (see `docs/development-commands.md#wllama-benchmark`), on both devices: speed and answer quality can rank differently on WebGPU and on CPU
2. Under 2000 MiB, point the entry at the single GGUF in its original repo. At 2000 MiB or more, shard it (`llama-gguf-split --split --size`, or an equivalent) and publish to a `Felladrin/gguf-sharded-<QUANT>-<Name>` repo
3. Add to `client/modules/wllama.ts`; thinking-by-default templates need nothing extra (their `reasoning_content` channel is streamed into the thinking UI) but do need `reasoningBudgetTokens` so they cannot think past the context without answering
4. Run `node scripts/wllama-catalog-check.cjs` and `npx vp test run client/modules/wllama.test.ts`
5. Update `docs/ai-integration.md`
6. Update `docs/configuration.md` defaults

### Add a new setting

1. Add to `client/modules/settings.ts` default object
2. Add UI in `client/components/Pages/Main/Menu/`, and add its key to that form's `useSettingsForm` keys
3. Update `docs/configuration.md` settings table

### Modify search behavior

1. Edit `client/modules/search.ts`
2. Update `server/webSearchService.ts` if server-side changes needed
3. Check `server/rerankerService.ts` if reranking affected

### Fix UI state issues

1. Check PubSub channels in `client/modules/pubSub.ts`
2. Verify component subscriptions in `docs/ui-components.md`
3. Ensure proper state updates in business logic modules

### Analyze test coverage

1. Run `npm run test:coverage` to generate reports
2. Check `coverage/coverage-summary.json` for quick metrics
3. See `docs/development-commands.md` for full coverage analysis guide

## Quality Gates

Before any change:

```bash
npm run lint
npm run test
```

Inside the dev container, prefix either command with `docker compose exec development-server`.

On the host, first check that `node_modules` is the host's own install, and run `git` on the host, never in the container (see `docs/development-commands.md#docker`).

`npm run lint` runs:

- Vite+ check (Oxfmt formatting, Oxlint linting with type-aware rules)
- TypeScript (type checking)
- knip (dead code detection)
- jscpd (copy-paste detection)
- Custom architectural linter
- Doc gardening and documentation validator scripts

A nonzero exit names no stage: read which one printed the error. The architectural linter also fails on warnings.

### A bare `tsc` is not a full typecheck

The project is split across three TypeScript configs, and the default one covers less than its name suggests:

| Config               | Covers                                                              |
| -------------------- | ------------------------------------------------------------------- |
| `tsconfig.json`      | `client`, `shared`, `test`                                          |
| `tsconfig.node.json` | `vite.config.ts`, `server`, `shared`, `e2e`, `playwright.config.ts` |
| `tsconfig.eval.json` | `eval`, `shared`                                                    |

So `npx tsc --noEmit` reports success while type errors sit in `server/` or `eval/`, and CI then fails on a change that looked clean locally. Only `npm run lint` runs all three configs. Never treat a bare `tsc` as a green typecheck. `vp check` does not type-check in this repo (`lint.options.typeCheck` is off: tsrs checks file subsets and misreports ambient declarations outside them), so the three `tsc` runs are the typecheck gate.

### node_modules can be stale relative to the lockfile

When you verify behavior by reading a dependency's source in `node_modules`, check the installed version against the lockfile first:

```bash
node -p "require('./node_modules/<dep>/package.json').version"
node -p "require('./package-lock.json').packages['node_modules/<dep>'].version"
```

A checkout can lag the lockfile by a major version, and the behavior you read is then not the behavior CI runs. Run `npm ci` when the two disagree.

Some dependencies also ship their own `AGENTS.md` (for example `node_modules/@wllama/wllama/AGENTS.md`). That is the dependency's contributor guide, not this repository's. Ignore it.

## Agent-First Principles

**Repository as System of Record:**

- All knowledge lives in versioned docs/ structure
- This file is your entry point - start here
- Follow links, don't assume - verify in code

**Context Efficiency:**

- Use this map to navigate quickly
- Return to this file when context drifts
- Follow the decision tree for common tasks

**Architecture & Boundaries:**

- Respect PubSub boundaries - don't cross concerns
- Client vs server - keep them separate
- Feature-based organization - one folder per feature

**Documentation Maintenance:**

- Update these docs when you learn something new
- Add cross-references when linking concepts
- Keep examples current with actual code

## Technology Stack

React + TypeScript + Mantine UI v9, with privacy-first architecture.
See `docs/core-technologies.md` for complete dependency list and selection criteria.

## Need Help?

1. Check relevant doc in `docs/`
2. Read the module code in `client/modules/` or `server/`
3. Look at similar existing implementations
4. Run `npm run lint` to validate changes
