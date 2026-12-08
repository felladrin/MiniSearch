import { Container, Stack, VisuallyHidden } from "@mantine/core";
import { usePubSub } from "create-pubsub/react";
import { lazy, Suspense } from "react";

import SearchForm from "@/components/Search/Form/SearchForm";
import { useHistoryRestore } from "@/hooks/useHistoryRestore";
import {
  imageSearchStatePubSub,
  queryPubSub,
  settingsPubSub,
  textGenerationStatePubSub,
  textSearchStatePubSub,
} from "@/modules/pubSub";
import { searchAndRespond } from "@/modules/textGeneration";

import HomePage from "./HomePage";
import MenuButton from "./Menu/MenuButton";

const AiResponseSection = lazy(
  () => import("@/components/AiResponse/AiResponseSection"),
);
const SearchResultsSection = lazy(
  () => import("@/components/Search/Results/SearchResultsSection"),
);
const EnableAiResponsePrompt = lazy(
  () => import("@/components/AiResponse/EnableAiResponsePrompt"),
);

export default function MainPage() {
  const [query, updateQuery] = usePubSub(queryPubSub);
  const [textSearchState] = usePubSub(textSearchStatePubSub);
  const [imageSearchState] = usePubSub(imageSearchStatePubSub);
  const [textGenerationState] = usePubSub(textGenerationStatePubSub);
  const [settings, setSettings] = usePubSub(settingsPubSub);
  // The menu's Search History item restores a search into this page, which is
  // where the search field used to offer it.
  const { restoreSearch } = useHistoryRestore(updateQuery);

  const isQueryEmpty = query.length === 0;

  return (
    <Container>
      <VisuallyHidden>
        <h1>MiniSearch — Private AI search with sources</h1>
      </VisuallyHidden>
      <Stack
        component="main"
        py="md"
        mih="100vh"
        justify={isQueryEmpty ? "center" : undefined}
      >
        {isQueryEmpty ? (
          <HomePage query={query} updateQuery={updateQuery} />
        ) : (
          <>
            <SearchForm
              query={query}
              updateQuery={updateQuery}
              additionalButtons={<MenuButton onSearchSelect={restoreSearch} />}
            />
            {settings.showEnableAiResponsePrompt && (
              <Suspense>
                <EnableAiResponsePrompt
                  onAccept={() => {
                    setSettings({
                      ...settings,
                      showEnableAiResponsePrompt: false,
                      enableAiResponse: true,
                    });
                    void searchAndRespond();
                  }}
                  onDecline={() =>
                    setSettings({
                      ...settings,
                      showEnableAiResponsePrompt: false,
                      enableAiResponse: false,
                    })
                  }
                />
              </Suspense>
            )}
            {!settings.showEnableAiResponsePrompt &&
              textGenerationState !== "idle" && (
                <Suspense>
                  <AiResponseSection />
                </Suspense>
              )}
            {(textSearchState !== "idle" || imageSearchState !== "idle") && (
              <Suspense>
                <SearchResultsSection />
              </Suspense>
            )}
          </>
        )}
      </Stack>
    </Container>
  );
}
