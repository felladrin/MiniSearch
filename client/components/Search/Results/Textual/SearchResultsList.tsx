import {
  Box,
  em,
  Flex,
  rem,
  Stack,
  Text,
  Tooltip,
  Transition,
  UnstyledButton,
} from "@mantine/core";
import { useMediaQuery, useReducedMotion } from "@mantine/hooks";
import { IconGlobe } from "@tabler/icons-react";
import { useEffect, useState } from "react";

import { getFaviconSrc } from "@/modules/faviconUrls";
import { addLogEntry } from "@/modules/logEntries";
import { getHostname } from "@/modules/stringFormatters";
import type { TextSearchResult } from "@/modules/types";

const FAVICON_SIZE = rem(16);

/**
 * Decorative, because the domain is right beside it. The box holds its size
 * while the icon loads, so the domain does not shift when it arrives.
 */
function ResultFavicon({ url }: { url: string }) {
  const [src, setSrc] = useState<string | null>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getFaviconSrc(url).then(
      (resolved) => {
        if (!cancelled) setSrc(resolved);
      },
      () => {
        if (!cancelled) setSrc(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [url]);

  return (
    <Box
      aria-hidden
      component="span"
      data-testid="result-favicon"
      h={FAVICON_SIZE}
      w={FAVICON_SIZE}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      {src && !failed ? (
        <img
          alt=""
          height={16}
          onError={() => setFailed(true)}
          src={src}
          width={16}
        />
      ) : null}
      {src === null || failed ? <IconGlobe size={FAVICON_SIZE} /> : null}
    </Box>
  );
}

export default function SearchResultsList({
  searchResults,
}: {
  searchResults: TextSearchResult[];
}) {
  const shouldDisplayDomainBelowTitle = useMediaQuery(
    `(max-width: ${em(720)})`,
  );
  const shouldReduceMotion = useReducedMotion();
  const [canStartTransition, setCanStartTransition] = useState(false);

  useEffect(() => {
    setCanStartTransition(true);
  }, []);

  return (
    <Stack gap={40}>
      {searchResults.map(([title, snippet, url], index) => (
        <Transition
          key={url}
          mounted={canStartTransition}
          transition="fade"
          timingFunction="ease"
          enterDelay={shouldReduceMotion ? 0 : Math.min(index, 5) * 40}
          duration={shouldReduceMotion ? 0 : 250}
        >
          {(styles) => (
            <Stack gap={16} style={styles}>
              <Flex
                gap={shouldDisplayDomainBelowTitle ? 0 : 16}
                align="flex-start"
                direction={shouldDisplayDomainBelowTitle ? "column" : "row"}
              >
                <Box
                  w={shouldDisplayDomainBelowTitle ? "100%" : "auto"}
                  flex={shouldDisplayDomainBelowTitle ? 0 : 1}
                  style={{ overflow: "hidden" }}
                >
                  <UnstyledButton
                    variant="transparent"
                    component="a"
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="search-result-link"
                    onClick={() => {
                      addLogEntry("User clicked a text result");
                    }}
                  >
                    <Text
                      fw="bold"
                      c="var(--mantine-color-blue-3)"
                      style={{
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {title}
                    </Text>
                  </UnstyledButton>
                </Box>
                <Tooltip label={url}>
                  <UnstyledButton
                    variant="transparent"
                    component="a"
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    fs="italic"
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: rem(6),
                    }}
                    onClick={() => {
                      addLogEntry("User clicked a text result");
                    }}
                  >
                    {getHostname(url)}
                    <ResultFavicon url={url} />
                  </UnstyledButton>
                </Tooltip>
              </Flex>
              <Text size="sm" c="dimmed" style={{ wordWrap: "break-word" }}>
                {snippet}
              </Text>
            </Stack>
          )}
        </Transition>
      ))}
    </Stack>
  );
}
