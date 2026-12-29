# UI Components

## Architecture Overview

MiniSearch uses a **PubSub-based reactive architecture**. Components subscribe to state changes via channels rather than props drilling or Context API.

### PubSub Pattern

Each PubSub channel is a three-element tuple returned by `createPubSub`:

| Index | Name                                       | Role                                                    |
| ----- | ------------------------------------------ | ------------------------------------------------------- |
| `[0]` | `update*`                                  | Setter — publishes a new value to all subscribers       |
| `[1]` | `onValueChange` / `subscribe*` / `listen*` | Subscription registration — receives every future value |
| `[2]` | `get*`                                     | Getter — reads the current value synchronously          |

These are destructured at module level in `pubSub.ts` and exported under descriptive names (e.g., `updateTextGenerationState`, `listenToSettingsChanges`, `getQuery`).

```typescript
// Component subscribes to state
const query = usePubSub(queryPubSub);

// Any module can update state
updateQuery("new query");

// All subscribers automatically re-render
```

**Benefits:**

- **Decoupling** — Modules (text generation, search, React components) read and write shared state without importing each other directly
- **No provider boilerplate** — Unlike React Context or Redux, no `Provider` wrapper needed; any module imports a channel from `pubSub.ts`
- **Selective subscriptions** — Components subscribe only to channels they use; a streaming token update throttling `responsePubSub` does not trigger re-renders in unrelated components
- **Persistence as a decorator** — `createLocalStoragePubSub` layers persistence transparently onto the same interface; consumers don't need to know whether a channel is persisted or ephemeral

### localStorage Persistence

Some state must survive page reloads. The `createLocalStoragePubSub` helper wraps `createPubSub` with two behaviors:

1. **Hydration** — On first call, reads existing value from `localStorage` via `localStorage.getItem(key)`. If a stored JSON string is found, it is parsed and used as the initial value; otherwise the default value is used
2. **Persistence** — A subscriber is immediately registered on the inner PubSub that calls `localStorage.setItem` with the JSON-serialized new value on every state change

Channels using this pattern: `settingsPubSub`, `querySuggestionsPubSub`, `lastSearchTokenHashPubSub`.

### Throttling High-Frequency Updates

Streaming LLM output produces token-by-token state changes that would overwhelm React's rendering pipeline. Two channels cap subscriber notification rate to ~12 updates/sec (83ms interval):

| Export                                   | Raw Updater         | Throttle                            |
| ---------------------------------------- | ------------------- | ----------------------------------- |
| `updateResponse`                         | `responsePubSub[0]` | 1000 / 12 ms, plus a trailing write |
| `updateResponseImmediately`              | `responsePubSub[0]` | none — drops the trailing write     |
| `updateStreamedResponse` (ChatInterface) | local React state   | `throttleit`, 1000 / 12 ms          |

Callers write streaming token output directly to these exports without awareness of internal throttling; the generation flow publishes the final answer through `updateResponseImmediately`, so the last chunk is never lost.

### Side Effects

Three channels register built-in side-effect subscribers at module load time, independently of any React component lifecycle, for automatic logging via `addLogEntry`:

| Channel                     | Side Effect            |
| --------------------------- | ---------------------- |
| `textGenerationStatePubSub` | Logs state transitions |
| `textSearchStatePubSub`     | Logs state transitions |
| `imageSearchStatePubSub`    | Logs state transitions |

## PubSub Channel Reference

All state channels are defined in `client/modules/pubSub.ts`:

| Channel                          | Type                                                   | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Primary Consumers                       |
| -------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `queryPubSub`                    | `string`                                               | Current search query                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | SearchForm, SearchButton                |
| `responsePubSub`                 | `string`                                               | AI response content (throttled: 12/sec)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | AiResponseSection                       |
| `generationRatePubSub`           | `string \| undefined`                                  | Generation speed of the finished answer, for example `42 tokens/s`; nothing arrives while it is generating, and none at all when the token count is not known exactly                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | AiResponseContent                       |
| `textToSpeechStatePubSub`        | `TextToSpeechState`                                    | Whether an answer is being read aloud: `"idle" \| "speaking"`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | AiResponseContent                       |
| `reasoningContentPubSub`         | `string`                                               | AI reasoning/thinking content (throttled: 12/sec)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | AiResponseSection                       |
| `settingsPubSub`                 | `Settings`                                             | Application settings                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | SettingsForm, various components        |
| `textSearchResultsPubSub`        | `TextSearchResults`                                    | Text search results                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | SearchResultsSection                    |
| `llmTextSearchResultsPubSub`     | `TextSearchResults`                                    | LLM-reranked text results                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Internal use                            |
| `imageSearchResultsPubSub`       | `ImageSearchResults`                                   | Image search results                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | ImageResultsSection                     |
| `textSearchStatePubSub`          | `SearchState`                                          | Text search state: `"idle" \| "running" \| "failed" \| "completed"`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | SearchResultsSection, LoadingIndicators |
| `textSearchStalePubSub`          | `boolean`                                              | Whether the text results on screen came from the cache because the live search failed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | TextSearchResults                       |
| `textSearchTimeFilterPubSub`     | `boolean`                                              | Whether the text results on screen carry no time filter although one was asked for, because a fallback provider answered; a follow-up can set it but never clear it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | TextSearchResults                       |
| `textSearchLanguagePubSub`       | `boolean`                                              | Whether the text results on screen carry no language although one was asked for, because a fallback provider answered; a follow-up can set it but never clear it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | TextSearchResults                       |
| `textSearchUnitConversionPubSub` | `string \| null`                                       | The unit conversion SearXNG worked out for the query, for example `16.4041994751 ft`, shown above the results; `null` when the search had none, and a restore from History clears it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | TextSearchResults                       |
| `imageSearchStatePubSub`         | `SearchState`                                          | Image search state: `"idle" \| "running" \| "failed" \| "completed"`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | ImageResultsSection                     |
| `textGenerationStatePubSub`      | `TextGenerationState`                                  | AI generation state                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | AiResponseSection, StatusIndicators     |
| `modelLoadingProgressPubSub`     | `number`                                               | Model download progress (0-100)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | AiResponseSection                       |
| `modelSizeInMegabytesPubSub`     | `number`                                               | Model size in MB for progress calc                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | AiResponseSection                       |
| `chatMessagesPubSub`             | `ChatMessage[]`                                        | Chat conversation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | ChatInterface                           |
| `chatInputPubSub`                | `string`                                               | Current chat input content                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | ChatInputArea                           |
| `chatGenerationStatePubSub`      | `{isGeneratingResponse, isGeneratingFollowUpQuestion}` | Chat generation states. Each flag has one owner: the send and regenerate handlers write `isGeneratingResponse`, `regenerateFollowUpQuestion` writes `isGeneratingFollowUpQuestion`, and every writer merges `getChatGenerationState()` so a concurrent flow is not clobbered. A boolean cannot represent two follow-up calls at once, so each carries an invocation token, and a completion that is no longer the current one writes nothing. Unmounting is the exception to the merge: it replaces both flags outright, bumps the token, and stops the response writers touching the channel at all, so an orphaned flow cannot write into the instance that replaced it | ChatInterface                           |
| `conversationSummaryPubSub`      | `{id, summary}`                                        | Rolling conversation summary                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | TextGeneration module                   |
| `followUpQuestionPubSub`         | `string`                                               | Generated follow-up question                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | AiResponseSection                       |
| `suppressNextFollowUpPubSub`     | `boolean`                                              | One-shot flag set when restoring a saved AI response from history so the restored answer skips follow-up generation; cleared on first read by `ChatInterface` (cancelling any in-flight follow-up) and reset by `searchAndRespond`                                                                                                                                                                                                                                                                                                                                                                                                                                        | ChatInterface, ChatInputArea            |
| `isRestoringFromHistoryPubSub`   | `boolean`                                              | History restoration in progress                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | SearchForm, components                  |
| `chatSessionPubSub`              | `number`                                               | Bumped when a history restore switches to another search; `AiResponseSection` keys `ChatInterface` on it, so the old chat unmounts, which aborts its follow-up and drops its pending suggestion                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | AiResponseSection, useHistoryRestore    |
| `querySuggestionsPubSub`         | `string[]`                                             | Query suggestions history                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | SearchForm                              |
| `lastSearchTokenHashPubSub`      | `string`                                               | Hash of last search token                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Security/validation                     |
| `logEntriesPubSub`               | `LogEntry[]`                                           | Application log entries                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | LogsModal, MenuButton                   |

## Component Hierarchy

```
App
├── AccessPage (if access keys enabled)
└── MainPage
    ├── SearchForm
    │   ├── clear button (floats inside the query field, left of the microphone)
    │   ├── DictationButton (floats inside the query field, at its right end)
    │   └── SearchSettingsMenu (popover opened from the button row)
    │       └── AI Response, Text results and Image results switches, then results limit, time range, language
    ├── MenuButton (popover opened from the button row)
    │   └── MenuDrawers (lazy-loaded, one per menu item)
    │       ├── AISettingsForm
    │       ├── InterfaceSettingsForm
    │       ├── VoiceSettingsForm
    │       ├── HistoryDrawer
    │       │   └── HistorySettings (its own tab)
    │       ├── AppDataDrawer
    │       │   └── ClearDataButton
    │       └── LogsModal
    ├── SearchResultsSection
    │   ├── TextSearchResults
    │   │   └── SearchResultsList
    │   └── ImageSearchResults
    │       └── ImageResultsList
    └── AiResponseSection
        ├── AiResponseContent
        │   └── FormattedMarkdown
        └── ChatInterface (shown once generation is completed)
            ├── ChatHeader
            ├── MessageList
            └── ChatInputArea
                └── DictationButton (floats inside the follow-up field)
```

## Key Components

### App (`client/components/App/`)

**Responsibility:** Application shell and routing

**Logic:**

```typescript
// App.tsx
// Access key validation is handled via useAccessKeyValidation hook
// which checks localStorage for a stored key hash and verifies it server-side
// Renders <AccessPage /> if validation fails, <MainPage /> otherwise
```

**Subscribes to:** None directly; validation state managed by `useAccessKeyValidation` hook

### SearchForm (`client/components/Search/Form/`)

**Responsibility:** Query input and search initiation

**Props:**

- `query: string` — Current query passed from `MainPage` / `HomePage`
- `updateQuery: (query: string) => void` — Publishes to `queryPubSub` on submit, URL auto-search, and history restore (typing only updates local `textAreaValue` state)
- `additionalButtons?: ReactNode` — Optional buttons rendered in the action row (e.g. `MenuButton`)

**PubSub:**

- **Subscribes:** `settingsPubSub`, `isRestoringFromHistoryPubSub`
- **Updates:** calls `updateQuery(...)` on submit, URL auto-search, and history restore; triggers `searchAndRespond()` on submit and URL auto-search

The query field is wrapped in its own `position: relative` element so
`DictationButton` anchors to the field rather than to the form, and stays put
when the row of buttons below the field changes height. The microphone takes
the field's right edge, where it stays whether or not the field holds text, so
a transcript arriving in an empty field cannot slide it out from under the
pointer. The clear button floats in the same element, to the microphone's
left, and shows only while there is text; the space it takes is reserved even
when it is hidden, so the text does not reflow under it.

The button row keeps only `SearchSettingsMenu`, `Search` and whatever the page
adds (`MenuButton`). Everything else that used to sit there lives in a panel of
its own.

**Logic:**

```typescript
function SearchForm({ query, updateQuery, additionalButtons }: SearchFormProps) {
  const [state, setState] = useState({
    textAreaValue: query,
    suggestedQuery: DEFAULT_QUERY_SUGGESTION,
  });
  const [pubSubSettings] = usePubSub(settingsPubSub);
  const [isRestoringFromHistory] = usePubSub(isRestoringFromHistoryPubSub);
  const [textSearchResults] = usePubSub(textSearchResultsPubSub);
  const [imageSearchResults] = usePubSub(imageSearchResultsPubSub);
  const [responseValue] = usePubSub(responsePubSub);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Publishes to queryPubSub via updateQuery, updates URL & history, then runs searchAndRespond()
    startSearching();
  };

  return (
    <form onSubmit={handleSubmit}>
      <Textarea
        value={state.textAreaValue}
        onChange={(e) => setState((prev) => ({ ...prev, textAreaValue: e.target.value }))}
      />
      <Group gap="xs">
        <SearchSettingsMenu />
        <Button type="submit" size="xs" variant="default" flex={1}>
          Search
        </Button>
        {additionalButtons}
      </Group>
    </form>
  );
}
```

### SearchSettingsMenu (`client/components/Search/Form/SearchSettingsMenu.tsx`)

**Responsibility:** Holds every search option, behind one button next to Search

A `Popover` whose anchor is an icon button labelled "Search parameters". Pressing
it shows the panel; pressing it again, clicking outside, or pressing Escape
hides it. `Popover` rather than `Collapse` because the panel must not shove the
answer down while it is being read, and rather than `Menu` because its rows
hold controls, not menu items.

It holds the settings a search reads: the AI Response, Text results and
Image results switches, then the results limit, the time range and the
language. The switches come first, so they are quicker to reach; the selects
follow. The three selects and the Text results and Image results switches are
the five the menu's Search Settings section held, and each is built with
`useSettingsForm`, so a change writes only the key that changed. The AI
Response switch is the one the AI settings also show: it reads and writes
`settingsPubSub` directly, so it always shows the state the AI settings form
holds. All six are kept to their labels, because the panel is a quick stop over
the results and not a place to read.

### DropdownPanel (`client/components/DropdownPanel.tsx`)

**Responsibility:** The panel both dropdowns open

The `Popover` itself: the anchor, the panel that stays mounted while hidden (so
an item can open a drawer of its own without losing it), the rows, and an
optional footer. The caller owns the open state, the trigger and the logging.

- `items: DropdownPanelItem[]` — each one `{ id, control, closeOnAction? }`, one option per entry. A new option is one more entry in the list the caller passes; `closeOnAction` closes the panel when that option is used, which is what a control opening a drawer or a modal of its own needs

### DictationButton (`client/components/DictationButton.tsx`)

**Responsibility:** Fills a text field from the microphone

Shared by `SearchForm` and `ChatInputArea`, which is why it sits at the top of
`client/components/` rather than under one feature folder. It owns the whole
dictation session: the engine choice, the microphone lifecycle, and the splice
that appends each transcript without clobbering what the user typed meanwhile.
The on-device model writes the text only after the recording stops, so the
button has a fourth state between "recording" and "idle": "transcribing",
with a spinner and the label "Transcribing <field>". Stopping waits for the
transcript; a field that goes away or turns read-only cancels instead, which
drops the transcript, and aborts the model download when the press is still
loading.

**PubSub:**

- **Subscribes:** `settingsPubSub` (`enableDictation`, `enableLocalDictationModel`)

**Props:**

| Prop                    | Role                                                                                                                                      |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `getValue` / `setValue` | Reads and replaces the field's content. The caller owns the field, so the button never touches the DOM itself                             |
| `labelScope`            | Names the field in the accessible labels, as the object of "Dictate" and "Stop dictating": `"the search query"`, `"a follow-up question"` |
| `rightOffset`           | Distance from the right edge of the positioned ancestor, for a field that already has a button at its edge                                |
| `disabled`              | Blocks a new session and cancels one already running or transcribing, for a field that has gone read-only                                 |

The button renders itself absolutely positioned, so each caller wraps its field
in a `position: relative` element and reserves `dictationButtonWidth` of right
padding on the input. It renders nothing when `enableDictation` is off or no
engine can run, which is also why the setting and the disabled prop each cancel a
session of their own accord: returning `null` is not an unmount, so the cleanup
effect never runs.

### SearchResultsSection (`client/components/Search/Results/`)

**Responsibility:** Display search results (text and images)

**PubSub:**

- **Subscribes:** `textSearchResultsPubSub`, `imageSearchResultsPubSub`, `textSearchStatePubSub`

**Logic:**

```typescript
function SearchResultsSection() {
  const [textResults] = usePubSub(textSearchResultsPubSub);
  const [imageResults] = usePubSub(imageSearchResultsPubSub);
  const [searchState] = usePubSub(textSearchStatePubSub);

  if (searchState === 'running') return <LoadingSkeleton />;
  if (searchState === 'failed') return <ErrorMessage />;

  return (
    <>
      <SearchResultsList searchResults={textResults} />
      {settings.enableImageSearch && <ImageResultsList searchResults={imageResults} />}
    </>
  );
}
```

### AiResponseSection (`client/components/AiResponse/`)

**Responsibility:** AI response display and chat interface

**PubSub:**

- **Subscribes:** `responsePubSub`, `textGenerationStatePubSub`, `chatMessagesPubSub`, `generationRatePubSub`

**State Machine (`textGenerationStatePubSub`):**

| State                            | Description                                | UI Display                                            |
| -------------------------------- | ------------------------------------------ | ----------------------------------------------------- |
| `idle`                           | No active generation                       | Hidden or empty                                       |
| `awaitingModelDownloadAllowance` | Waiting for user to confirm model download | `AiModelDownloadAllowanceContent` confirmation prompt |
| `loadingModel`                   | Downloading or initializing AI model       | `LoadingModelContent` with progress                   |
| `awaitingSearchResults`          | Waiting for search to complete             | `PreparingContent` indicator                          |
| `preparingToGenerate`            | Search done, response not yet started      | `PreparingContent` indicator                          |
| `generating`                     | Streaming response tokens                  | Active response with streaming text                   |
| `interrupted`                    | Generation manually stopped by user        | Response retained, with a yellow "Interrupted" badge  |
| `completed`                      | Full response received                     | Complete response with chat interface                 |
| `failed`                         | Error occurred                             | Error message with retry option                       |

**Generation speed line:**

Once an answer finishes, `AiResponseContent` shows a muted line with how fast it
streamed in, for example `42 tokens/s`, read from `generationRatePubSub`.
`client/modules/generationRate.ts` publishes a rate only when it is exact. The
browser model's last chunk carries llama.cpp's own measured decode speed
(`timings.predicted_per_second`), with model load and the prompt left out. An
OpenAI-compatible API shows one only when its backend reports the token count
(the request asks for it with `stream_options.include_usage`); the clock then
runs from the first streamed text to the last, and when the server streamed no
reasoning only its text tokens count. The Internal API and AI Horde show none:
the `/inference` proxy forwards no token count, and AI Horde delivers the whole
answer on one poll. A new search and a history restore clear it, so an answer
never wears the previous one's speed.

**Reasoning Content Extraction:**

When models output internal thought processes, the UI extracts reasoning content bounded by `reasoningStartMarker` and `reasoningEndMarker` markers. Reasoning is displayed separately from the final response in a collapsible section.

**Logic:**

```typescript
function AiResponseSection() {
  const [response] = usePubSub(responsePubSub);
  const [textGenerationState] = usePubSub(textGenerationStatePubSub);
  const [chatMessages] = usePubSub(chatMessagesPubSub);

  if (["generating", "interrupted", "completed", "failed"].includes(textGenerationState)) {
    return (
      <>
        <AiResponseContent textGenerationState={textGenerationState} response={response} />
        {textGenerationState === "completed" && (
          <ChatInterface initialResponse={response} initialMessages={chatMessages} />
        )}
      </>
    );
  }

  if (textGenerationState === "loadingModel") return <LoadingModelContent />;
  if (["preparingToGenerate", "awaitingSearchResults"].includes(textGenerationState)) {
    return <PreparingContent textGenerationState={textGenerationState} />;
  }
  if (textGenerationState === "awaitingModelDownloadAllowance") {
    return <AiModelDownloadAllowanceContent />;
  }

  return null;
}
```

### MenuButton (`client/components/Pages/Main/Menu/MenuButton.tsx`)

**Responsibility:** The app's settings and data, behind one dropdown

A `DropdownPanel` anchored on the icon-only `Menu` button, listing what it
opens:

- **AI Settings** — `AISettingsForm`: model selection, inference type, reasoning markers (sampling parameters such as temperature are hardcoded, not user-configurable)
- **Interface Settings** — `InterfaceSettingsForm`: UI preferences
- **Voice Settings** — `VoiceSettingsForm`: dictation toggle, on-device dictation model toggle, text-to-speech engine and voice selection
- **Search History** — `HistoryDrawer`, which carries `HistorySettings` (retention days, max entries) as its own tab
- **App Data** — `AppDataDrawer`: what the browser holds (`client/modules/storedDataStats.ts`) and `ClearDataButton`
- **App Logs** — `LogsModal`

The search settings are not here: they live in `SearchSettingsMenu`, next to
the Search button, because they are what a search reads.

The app's name, version and the GitHub link, which used to head the menu
drawer, sit in the panel's footer.

`MenuDrawers` is the one lazy module behind all six items, so opening the menu
loads a single chunk, as the old drawer did.

**PubSub:**

- **Subscribes/Updates:** `settingsPubSub` (full settings object)
- **Form state:** each form is built with `useSettingsForm(keys)` (`client/hooks/useSettingsForm.ts`), which holds only that form's own settings and writes only the keys that changed, merged into the settings as they are at that moment. Forms that are open together, and the settings the app writes while the menu is open, therefore cannot undo each other.

**Persistence:**

```typescript
// client/modules/pubSub.ts
export const settingsPubSub = createLocalStoragePubSub(
  "settings",
  defaultSettings,
);
```

`createLocalStoragePubSub` registers the localStorage-writing subscriber internally, so components just read and write `settingsPubSub` like any other channel.

### HistoryDrawer (`client/components/Search/History/`)

**Responsibility:** Search history display and management

**PubSub:**

- **Subscribes:** History loaded from IndexedDB (not via PubSub, via custom hook)

**Hook:** `useSearchHistory()`

```typescript
const {
  filteredSearches,
  groupedSearches,
  togglePin,
  deleteEntry,
  searchHistory,
} = useSearchHistory({ limit: 100, enableGrouping: true });
```

Restoring a past search (re-running its query) is handled separately by `useHistoryRestore`, used by both pages and handed to `MenuButton`, which is where the history drawer now lives:

```typescript
const { restoreSearch } = useHistoryRestore(updateQuery);
```

`restoreSearch` marks the entry's query as handled in `modules/autoSearch.ts` before it changes the URL, the same mark the URL auto-search and a submit set, so an entry that restores empty (a failed search, zero results with AI off, an abandoned search) does not fall through to the URL auto-search and get a duplicate history entry.

It replaces the chat with the entry's stored conversation, except when the entry is the search already on screen and one of its follow-ups is still being answered: that chat stays mounted and saves the answer when it lands, so the stored list, which lacks the turn, is not published over it.

**Features:**

- Fuzzy search through history
- Date-based grouping (Today, Yesterday, Last Week, etc.)
- Pin/unpin searches
- Restore previous search (re-runs query)
- Analytics: Search frequency, cache hit rate

## State Flow Examples

### Search Flow

```
User types query
    ↓
SearchForm updates local textAreaValue state (queryPubSub is not updated while typing)
    ↓
User submits
    ↓
SearchForm calls updateQuery() → queryPubSub, updates URL & history, calls searchAndRespond()
    ↓
startTextSearch() updates textSearchStatePubSub → "running"
    ↓
SearchResultsSection shows loading skeleton
    ↓
searchText() returns results (or throws → textSearchStatePubSub → "failed")
    ↓
startTextSearch() updates textSearchStalePubSub and sets textSearchStatePubSub → "completed"
    ↓
textSearchResultsPubSub updated with results
    ↓
SearchResultsSection renders results
```

### AI Response Flow

```
searchAndRespond() starts (with enableAiResponse enabled)
    ↓
Browser (Wllama) path only: canDownloadModels() → "awaitingModelDownloadAllowance" (if consent needed) → "loadingModel"
    ↓
Strategy awaits canStartResponding() → textGenerationStatePubSub → "awaitingSearchResults"
    ↓
Search promise resolves → textGenerationStatePubSub → "preparingToGenerate"
    ↓
First streamed token arrives → textGenerationStatePubSub → "generating"
    ↓
Response tokens stream in → responsePubSub updated (throttled 12/sec)
    ↓
AiResponseSection updates content
    ↓
Generation complete → response saved to history → textGenerationStatePubSub → "completed" (or "failed" / "interrupted")
```

### Chat Flow

```
User sends message
    ↓
Message added to chatMessagesPubSub
    ↓
generateChatResponse() called
    ↓
Token budget calculated
    ↓
If overflow: generate summary → conversationSummaryPubSub
    ↓
Inference API called
    ↓
Response tokens stream to responsePubSub
    ↓
Full response added to chatMessagesPubSub
    ↓
Saved to IndexedDB
```

## Custom Hooks

### usePubSub

Subscribes to a PubSub channel:

```typescript
const [value, setValue] = usePubSub(channel);
```

### useSearchHistory

Manages search history from IndexedDB:

```typescript
const { searchHistory, groupedSearches, deleteEntry, togglePin } =
  useSearchHistory();
```

### useScreenWakeLock

Holds the [Screen Wake Lock](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API)
while the flag is true, so a phone left untouched during a long answer does not
lock while the text streams in:

```typescript
useScreenWakeLock(statesKeepingTheScreenAwake.includes(textGenerationState));
```

The lock is requested by `AiResponseSection` for the initial answer and by
`ChatInterface` for follow-up turns and for the follow-up question that follows
them, and dropped as soon as generation ends. Browsers without the API get no
lock and no error.

## Styling

**Framework:** Mantine UI v9

**Theme Configuration:**

```typescript
// client/components/App/App.tsx
<MantineProvider defaultColorScheme="dark">
```

**Dark Mode:**

- Default color scheme is dark
- All components support dark mode via Mantine

## Accessibility

**Standards:** WCAG 2.1 AA compliance

**Features:**

- All interactive elements keyboard accessible
- ARIA labels on select interactive elements (e.g. chat input, message list, history actions, logs modal)
- Focus management in drawers and modals
- Screen reader announcements for loading states

**Implementation:**

```typescript
// Using Mantine's accessibility props
<Button aria-label="Search the web">
  <SearchIcon />
</Button>

<TextInput
  label="Search query"
  aria-describedby="search-help"
/>
<span id="search-help">Enter keywords to search</span>
```

## Component Design Principles

1. **Single Responsibility:** Components do one thing well
2. **PubSub-First:** Use channels for cross-component communication
3. **Lazy Loading:** `React.lazy()` is used for code not needed on first paint (`AccessPage`, the result and AI sections inside `MainPage`, drawers, modals, and `WllamaModelSelect`), while `MainPage` itself is a static import in `App.tsx`
4. **Error Boundaries:** Used selectively -- `SearchResultsSection` wraps each result type, and `MarkdownRenderer` wraps syntax-highlighted code blocks (falling back to plain text on failure). AI response and chat components are not currently wrapped in error boundaries.

## File Organization

Most components are single `.tsx` files directly under their feature directory (e.g. `client/components/AiResponse/ChatInterface.tsx`); a component shared by two feature directories sits at the top of `client/components/` instead (currently just `DictationButton.tsx`). There is no `index.tsx` re-export convention. CSS Modules are used only where needed (currently just `ImageResultsList.module.css`). Tests, when present, are co-located as `ComponentName.test.tsx` alongside the component, but not every component has one.

## Related Topics

- **Search Module**: `docs/search-history.md` - History implementation
- **AI Integration**: `docs/ai-integration.md` - Text generation flow
- **State Management**: `docs/overview.md` - PubSub architecture
- **Design**: `docs/design.md` - UI/UX principles
