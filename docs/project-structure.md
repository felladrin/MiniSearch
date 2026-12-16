# Project Structure

## Directory Layout

- **`client/`**: Frontend React application
  - **`components/`**: Feature-based UI components, plus the few shared across features at its top level (`DictationButton.tsx`, the microphone control that fills both the search field and the follow-up field)
    - **`App/`**: Main application component with error boundaries
    - **`AiResponse/`**: AI response display and chat interface components
    - **`Analytics/`**: Search analytics and statistics components
    - **`Logs/`**: Application logging and debug modal components
    - **`Pages/`**: Route-level page components
      - **`Main/`**: Main search interface with menu and settings
        - **`Search/`**: Search functionality components
          - **`Form/`**: Search input and form components
          - **`History/`**: Search history and saved searches
          - **`Results/`**: Search results display (textual and graphical) - **`Settings/`**: Application settings and configuration
  - **`hooks/`**: Custom React hooks
  - **`modules/`**: Core business logic (PubSub stores, search services, database layers)
  - **`public/`**: Static assets
- **`server/`**: Server hooks for search endpoints, caching, compression, CORS, and API validation
- **`shared/`**: Utilities shared between client and server
- **`vite.config.ts`**: Build and server configuration with environment-driven feature flags

## Component Organization

Components are organized by feature domain. Each component folder contains:

- Component implementation
- Related styles
- Custom hooks
- Utility functions
- Tests

This self-contained structure makes it easy for agents to understand and modify components without navigating across the codebase.

## Key Modules Reference

The `client/modules/` directory contains core business logic organized by domain:

| Module                          | Purpose                                                                                                                           |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `pubSub.ts`                     | All PubSub channels for state management                                                                                          |
| `search.ts`                     | Search orchestration, caching, and reranking                                                                                      |
| `textGeneration.ts`             | AI response generation and chat handling                                                                                          |
| `textGenerationWith*.ts`        | Provider-specific inference implementations (Wllama, OpenAI, Horde, Internal API)                                                 |
| `history.ts`                    | IndexedDB persistence for searches and chat                                                                                       |
| `autoSearch.ts`                 | The query the URL belongs to (auto-searched, submitted or restored), so the URL auto-search runs once                             |
| `settings.ts`                   | Default settings and inference type definitions                                                                                   |
| `followUpQuestions.ts`          | Generates contextual follow-up questions                                                                                          |
| `relatedSearchQuery.ts`         | Creates related search queries from conversation                                                                                  |
| `querySuggestions.ts`           | Query suggestion UI data management                                                                                               |
| `webGpu.ts`                     | Whether the GPU can run wllama                                                                                                    |
| `wllama.ts`                     | Wllama model configuration and management                                                                                         |
| `accessKey.ts`                  | Access key validation and storage                                                                                                 |
| `searchTokenHash.ts`            | CSRF protection token generation                                                                                                  |
| `parentWindow.ts`               | PostMessage API for parent window embedding                                                                                       |
| `logEntries.ts`                 | Application logging with unique IDs                                                                                               |
| `appInfo.ts`                    | Application metadata and version info                                                                                             |
| `textToSpeech.ts`               | Reads answers aloud: engine selection, fallback, and the playback queue                                                           |
| `textToSpeechWorker.ts`         | Synthesizes sentences off the main thread                                                                                         |
| `textToSpeechWorkerProtocol.ts` | Message types shared by both sides of the worker                                                                                  |
| `piper.ts`                      | The only module that imports `@diffusionstudio/vits-web`                                                                          |
| `speechToText.ts`               | Dictation: microphone capture, the on-device Qwen3-ASR model's lifecycle, and engine selection between it and `SpeechRecognition` |
| `keyboard.ts`                   | Keyboard shortcut handling                                                                                                        |
| `pageContent.ts`                | Requests extracted result-page text used to ground answers                                                                        |
| `faviconUrls.ts`                | Builds the `/favicon` URL for a result's origin, and nothing else of the result URL                                               |
| `systemPrompt.ts`               | System prompt templates                                                                                                           |
| `stringFormatters.ts`           | Text formatting utilities                                                                                                         |
| `types.ts`                      | Shared TypeScript type definitions                                                                                                |

More modules in `client/modules/`:

- `argon2.ts` - Runs each argon2 hash or check in a worker closed right after: hash-wasm's WebAssembly memory on the main thread stops iOS Safari from reserving the memory wllama needs. The architectural linter rejects `hash-wasm` imported anywhere else in `client/`, except in worker files and tests
- `imageResultKey.ts` - Identifies an image result tuple through `shared/imageIdentity.ts`: its full-size source, then its thumbnail, then its page, since one page can hold several images. The server's dedupe and the history merge use the same function
- `searchAttempts.ts` - The newest search attempt per search run, so a late result can tell it was replaced by a retry that kept the run id
- `searchResultSelection.ts` - Picks the results the answer reads, by score when they carry one
- `pageExcerptAllocation.ts` - Pure page-excerpt budget logic, shared by the worker and the synchronous fallback
- `pageExcerptWorker.ts` - Tokenizes page bodies off the main thread at the search-to-generation handoff
- `pageExcerptWorkerProtocol.ts` - Message types shared by both sides of the excerpt worker
- `storedDataStats.ts` - Reads what the app holds in the browser, for the App Data drawer

## Entry Points

- `client/index.tsx` - React app initialization
- `vite.config.ts` - There is no standalone server entry point: every `server/*ServerHook.ts` is a connect middleware this file mounts through `configureServer` (dev) and/or `configurePreviewServer` (preview and production). To exercise an endpoint locally, run `npm run dev`, or `npm run build && npm run start` (`start` is `vp preview`); the Docker image serves `vp preview` directly, without npm. The file is also the single source of truth for the Vite+ toolchain: its `lint`, `fmt` and `staged` blocks configure Oxlint, Oxfmt and the pre-commit hook.
- `Dockerfile` - Two-stage container build: `development` (used by `docker-compose.yml`, keeps npm) and `production` (published, npm removed)

## UI Components

- `client/components/DictationButton.tsx` - Microphone control shared by the search field and the chat follow-up field
- `client/components/DropdownPanel.tsx` - The popover panel both the search settings and the menu open
- `client/components/Search/Form/SearchSettingsMenu.tsx` - The search settings panel next to the Search button
- `client/components/Pages/Main/Menu/` - The Menu dropdown and the drawers its items open (AI, Interface, Voice settings, Search History, App Data, App Logs)
- `client/components/Pages/Main/Menu/AppDataDrawer.tsx` - What the browser holds, and the button that clears it
- `client/components/Pages/AccessPage.tsx` - Access key validation page
- `client/components/Analytics/SearchStats.tsx` - Search analytics cards
- `client/components/Settings/HistorySettings.tsx` - History configuration UI, a tab of the history drawer

## Hooks

- `client/hooks/useSearchHistory.ts` - Search history management from IndexedDB
- `client/hooks/useHistoryRestore.ts` - Restores full search state from history
- `client/hooks/useSettingsForm.ts` - Mantine form over a list of settings keys that writes only the keys that changed
- `client/hooks/useScreenWakeLock.ts` - Keeps the screen awake while a response is generating

## Server Modules

- `server/searchEndpointServerHook.ts` - `/search/text` and `/search/images` endpoints
- `server/thumbnailEndpointServerHook.ts` - `/thumbnail` endpoint: one search-result thumbnail at a time, token-gated, with an in-process LRU in front of the upstream host
- `server/faviconEndpointServerHook.ts` - `/favicon` endpoint: a result site's icon, token-gated, taking an origin rather than a result URL
- `server/faviconService.ts` - Finds that icon at `/favicon.ico` or in the site's declared `<link rel="icon">` tags, and caches it per origin
- `server/utils/pinnedResource.ts` - The vetted, pinned, capped fetch `/thumbnail` and `/favicon` share, redirects and all
- `server/utils/lruCache.ts` - The bounded entry-and-byte cache both of them hold fetched bytes in
- `server/pageContentEndpointServerHook.ts` - `/page-content` endpoint
- `server/internalApiEndpointServerHook.ts` - `/inference` proxy to self-hosted API
- `server/internalApiConfig.ts` - Reads and validates every Internal API environment variable; the `/inference`, `/api/config` and `/status` hooks all go through it
- `server/internalApiModelPicker.ts` - Chooses the model for each `/inference` attempt: the configured list twice, or random picks from `/models` with one refetch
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
- `server/rerankerService.ts` - Reranker service (ONNX Runtime inference)
- `server/rankSearchResults.ts` - Score-based filtering and result reordering
- `server/searchToken.ts` - CSRF token generation and storage
- `server/verifiedTokens.ts` - In-memory `Set<string>` of verified session tokens
- `server/verifyTokenAndRateLimit.ts` - Token verification and rate limiting
- `server/handleTokenVerification.ts` - Search token validation logic
- `server/searchesSinceLastRestart.ts` - In-memory search counters for analytics
- `server/downloadFileFromHuggingFaceRepository.ts` - Downloads model files from HuggingFace
- `server/utils/readJsonBody.ts` - Reads a JSON request body up to a byte limit, reporting too large or invalid instead of throwing
- `server/utils/chatCompletionSse.ts` - Writes OpenAI `chat.completion.chunk` events, the `[DONE]` end, and in-stream errors
- `server/utils/publicUrl.ts` - Blocks private and reserved addresses before a server-side fetch
- `server/utils/requestUrl.ts` - Parses a request URL against a fixed base and refuses a malformed `Host` header, so the endpoint hooks cannot crash on one

## Where to Start

- Add a UI component: `docs/ui-components.md`
- Add an AI backend or a model: `docs/ai-integration.md`
- Add a setting: `docs/configuration.md#adding-a-setting`
- Change the search: `client/modules/search.ts`, then `server/webSearchService.ts` for the server side, and `server/rerankerService.ts` when the ranking changes
- Fix a UI state bug: the channels in `client/modules/pubSub.ts`, then the subscriptions described in `docs/ui-components.md`
- AI not answering: `docs/ai-integration.md` and the App Logs drawer
- Search failing: SearXNG first (`docs/configuration.md#tuning-the-search-engines`), then the server hooks
- Build error: `docs/development-commands.md`
- Deployment: `docs/configuration.md` (environment), `docs/security.md` (access control), `docs/overview.md` (Docker)
- Data flow: `client/modules/search.ts` (search), `client/modules/textGeneration.ts` (answers), `docs/search-history.md` and `docs/conversation-memory.md` (history and chat)
- Test coverage: `npm run test:coverage`, then `coverage/coverage-summary.json` (`docs/development-commands.md`)

## Related Topics

- **Overview**: `docs/overview.md` - System architecture and data flow
- **UI Components**: `docs/ui-components.md` - Component architecture and PubSub patterns
- **Quick Start**: `docs/quick-start.md` - Installation and setup
