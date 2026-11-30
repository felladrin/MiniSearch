import {
  ActionIcon,
  Button,
  Group,
  Select,
  Stack,
  Textarea,
  Tooltip,
} from "@mantine/core";
import { searchTimeRangeOptions } from "@shared/searchTimeRange";
import { IconX } from "@tabler/icons-react";
import { usePubSub } from "create-pubsub/react";
import {
  type ChangeEvent,
  type KeyboardEvent,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useLocation } from "wouter";
import DictationButton, {
  dictationButtonWidth,
  fieldBorderWidth,
} from "@/components/DictationButton";
import { useHistoryRestore } from "@/hooks/useHistoryRestore";
import { useSearchHistory } from "@/hooks/useSearchHistory";
import { isQueryHandled, markQueryAsHandled } from "@/modules/autoSearch";
import { resetSearchRunId } from "@/modules/history";
import { handleEnterKeyDown } from "@/modules/keyboard";
import { addLogEntry } from "@/modules/logEntries";
import { postMessageToParentWindow } from "@/modules/parentWindow";
import { isRestoringFromHistoryPubSub, settingsPubSub } from "@/modules/pubSub";
import {
  DEFAULT_QUERY_SUGGESTION,
  getRandomQuerySuggestion,
} from "@/modules/querySuggestions";
import { sleepUntilIdle } from "@/modules/sleep";
import { searchAndRespond } from "@/modules/textGeneration";
import HistoryButton from "../History/HistoryButton";
import QuickSettingsMenu, { type QuickSettingsItem } from "./QuickSettingsMenu";

/** Keeps the query text off the buttons that float over the field's end. */
const dictationGutter = 4;

/**
 * The clear button's own width. It is reserved whether or not the field holds
 * text, so the dictation button never moves when the clear button appears:
 * a transcript landing in an empty field would otherwise slide the microphone
 * out from under a finger already aimed at it, into the clear button's place.
 */
const clearButtonWidth = 34;

/**
 * Air between the two icons that float over the field. Their centers end up
 * 42px apart, which is what keeps a press meant for the microphone from
 * landing on the clear button, and the other way round.
 */
const trailingIconGap = 8;

/** How far the field's end is given up to the icons floating over it. */
const trailingIconsWidth =
  clearButtonWidth + trailingIconGap + dictationButtonWidth + dictationGutter;

/** One string for the tooltip and the accessible name of the clear button. */
const clearQueryLabel = "Clear the search query";

function getUrlQuery() {
  return new URLSearchParams(window.location.search).get("q");
}

interface SearchFormState {
  textAreaValue: string;
  suggestedQuery: string;
}

export default memo(function SearchForm({
  query,
  updateQuery,
  additionalButtons,
}: {
  query: string;
  updateQuery: (query: string) => void;
  additionalButtons?: ReactNode;
}) {
  const textAreaRef = useRef<HTMLTextAreaElement>(null);
  /**
   * The text the dictation button last asked for, held until React has
   * committed it. `getDictationBase` reads the DOM, which trails the state by
   * one commit, and the button strips its previous transcript out of what it
   * reads before appending the new one. Read a stale value and that strip
   * misses, so the whole transcript gets appended again on top of itself.
   * Cleared after every commit, so typing, Clear and history restore take over
   * as soon as the DOM disagrees with what dictation last wrote.
   */
  const pendingDictationRef = useRef<string | null>(null);
  useEffect(() => {
    pendingDictationRef.current = null;
  });
  const [state, setState] = useState<SearchFormState>({
    textAreaValue: query,
    suggestedQuery: DEFAULT_QUERY_SUGGESTION,
  });
  const [dictationSessionKey, setDictationSessionKey] = useState(0);

  const [, navigate] = useLocation();
  const [pubSubSettings, setPubSubSettings] = usePubSub(settingsPubSub);
  const [isRestoringFromHistory] = usePubSub(isRestoringFromHistoryPubSub);
  const { addToHistory } = useSearchHistory();
  const { restoreSearch } = useHistoryRestore((newQuery) => {
    setState((prev) => ({ ...prev, textAreaValue: newQuery }));
    updateQuery(newQuery);
  }, textAreaRef);
  const fetchQuerySuggestion = useCallback(async () => {
    try {
      return await getRandomQuerySuggestion();
    } catch {
      return DEFAULT_QUERY_SUGGESTION;
    }
  }, []);

  useEffect(() => {
    const initializeComponent = async () => {
      const urlQuery = getUrlQuery();
      const normalizedUrlQuery = urlQuery?.trim();

      if (
        urlQuery &&
        normalizedUrlQuery &&
        !isQueryHandled(normalizedUrlQuery) &&
        !isRestoringFromHistory
      ) {
        markQueryAsHandled(normalizedUrlQuery);
        updateQuery(urlQuery);
        setState((prevState) => ({
          ...prevState,
          textAreaValue: urlQuery,
        }));
        await sleepUntilIdle();

        try {
          resetSearchRunId();
          await addToHistory(normalizedUrlQuery, {
            type: "text" as const,
            items: [],
          });
        } catch (error) {
          addLogEntry(`Failed to add search to history: ${error}`);
        }

        searchAndRespond();
      }
    };

    void initializeComponent();
  }, [updateQuery, isRestoringFromHistory, addToHistory]);

  // The only place a suggestion is taken when the field empties, whether by
  // typing or by Clear. An answer that arrives after the field was filled again
  // is dropped, so it cannot replace a newer one.
  useEffect(() => {
    if (state.textAreaValue.length !== 0) return;

    let isCurrent = true;
    fetchQuerySuggestion()
      .then((suggestion) => {
        if (isCurrent)
          setState((prev) => ({ ...prev, suggestedQuery: suggestion }));
      })
      .catch(() => {
        if (isCurrent)
          setState((prev) => ({
            ...prev,
            suggestedQuery: DEFAULT_QUERY_SUGGESTION,
          }));
      });

    return () => {
      isCurrent = false;
    };
  }, [state.textAreaValue.length, fetchQuerySuggestion]);

  const handleInputChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    const text = event.target.value;

    setState((prev) => ({ ...prev, textAreaValue: text }));
  };

  const handleClearButtonClick = () => {
    textAreaRef.current?.focus();
    setState((prev) => ({
      ...prev,
      textAreaValue: "",
    }));
    addLogEntry("User cleaned the search query field");
  };

  const quickSettingsItems: QuickSettingsItem[] = [
    ...(pubSubSettings.enableHistory
      ? [
          {
            id: "history",
            // The drawer it opens is modal, so the panel has to step aside.
            closeOnAction: true,
            control: <HistoryButton onSearchSelect={restoreSearch} />,
          },
        ]
      : []),
    {
      id: "time-range",
      control: (
        <Select
          // Compact by design: the panel is a quick stop over the results, and
          // the period it sets is spelled out in the search settings too.
          size="xs"
          w={104}
          aria-label="Time range"
          data={searchTimeRangeOptions}
          value={pubSubSettings.searchTimeRange}
          allowDeselect={false}
          // The option list stays inside the panel's own element: portaled to
          // the document, choosing a period would read as a click outside the
          // panel and close it before the choice lands.
          comboboxProps={{ withinPortal: false }}
          onChange={(timeRange) => {
            if (!timeRange) return;
            setPubSubSettings({
              ...pubSubSettings,
              searchTimeRange: timeRange,
            });
          }}
        />
      ),
    },
  ];

  // Stable identities, so `memo` on the dictation button actually holds.
  const getDictationBase = useCallback(
    () => pendingDictationRef.current ?? textAreaRef.current?.value ?? "",
    [],
  );
  const setDictatedText = useCallback((text: string) => {
    pendingDictationRef.current = text;
    setState((prev) => ({ ...prev, textAreaValue: text }));
  }, []);

  const startSearching = useCallback(async () => {
    const queryToEncode =
      state.textAreaValue.trim().length >= 1
        ? state.textAreaValue
        : state.suggestedQuery;
    const normalizedQuery = queryToEncode.trim();

    if (normalizedQuery.length > 0) {
      markQueryAsHandled(normalizedQuery);
    }

    setDictationSessionKey((key) => key + 1);
    setState((prev) => ({ ...prev, textAreaValue: queryToEncode }));
    updateQuery(queryToEncode);

    const queryString = `q=${encodeURIComponent(queryToEncode)}`;

    postMessageToParentWindow({ queryString, hash: "" });
    navigate(`/?${queryString}`, { replace: true });

    try {
      resetSearchRunId();
      await addToHistory(queryToEncode, {
        type: "text" as const,
        items: [],
      });
    } catch (error) {
      addLogEntry(`Failed to add search to history: ${error}`);
    }

    searchAndRespond();

    addLogEntry(
      `User submitted a search with ${queryToEncode.length} characters length`,
    );
  }, [
    state.textAreaValue,
    state.suggestedQuery,
    updateQuery,
    navigate,
    addToHistory,
  ]);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    startSearching();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    handleEnterKeyDown(event, pubSubSettings, startSearching);
  };

  return (
    <form
      onSubmit={handleSubmit}
      style={{ width: "100%", position: "relative" }}
    >
      <Stack gap="xs">
        {/* Anchored to the field rather than to the form, so the button keeps
            its place when the button row below it changes height. */}
        <div style={{ position: "relative" }}>
          <Textarea
            value={state.textAreaValue}
            placeholder={
              state.textAreaValue.length === 0 ? state.suggestedQuery : ""
            }
            ref={textAreaRef}
            onKeyDown={handleKeyDown}
            onChange={handleInputChange}
            autosize
            minRows={1}
            maxRows={8}
            autoFocus
            styles={{
              input: { paddingRight: trailingIconsWidth },
            }}
          />
          <DictationButton
            key={dictationSessionKey}
            getValue={getDictationBase}
            setValue={setDictatedText}
            labelScope="the search query"
            rightOffset={clearButtonWidth + trailingIconGap}
          />
          {state.textAreaValue.length >= 1 && (
            <Tooltip label={clearQueryLabel} withArrow position="top">
              <ActionIcon
                aria-label={clearQueryLabel}
                size="lg"
                variant="subtle"
                color="gray"
                onClick={handleClearButtonClick}
                // Same as the dictation button: pressing it must not take the
                // caret out of the field, which is where it goes right back.
                onMouseDown={(event) => event.preventDefault()}
                style={{
                  position: "absolute",
                  right: fieldBorderWidth,
                  top: fieldBorderWidth,
                  bottom: fieldBorderWidth,
                  height: `calc(100% - ${2 * fieldBorderWidth}px)`,
                  width: clearButtonWidth,
                }}
              >
                <IconX size={18} />
              </ActionIcon>
            </Tooltip>
          )}
        </div>
        <Group gap="xs">
          <QuickSettingsMenu items={quickSettingsItems} />
          {/* Wraps to its own line on a narrow screen instead of shrinking
              below its label, now that the quick settings button shares it. */}
          <Button
            type="submit"
            size="xs"
            variant="default"
            flex={1}
            miw="fit-content"
          >
            Search
          </Button>
          {additionalButtons}
        </Group>
      </Stack>
    </form>
  );
});
