import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Card,
  Group,
  ScrollArea,
  Text,
  Tooltip,
} from "@mantine/core";
import {
  IconArrowsMaximize,
  IconArrowsMinimize,
  IconHandStop,
  IconInfoCircle,
  IconRefresh,
  IconVolume2,
} from "@tabler/icons-react";
import { usePubSub } from "create-pubsub/react";
import { type ReactNode, useMemo } from "react";

import {
  generationRatePubSub,
  settingsPubSub,
  textToSpeechStatePubSub,
} from "@/modules/pubSub";
import { interruptSearch, searchAndRespond } from "@/modules/textGeneration";
import { speak } from "@/modules/textToSpeech";

import CopyIconButton from "./CopyIconButton";
import FormattedMarkdown from "./FormattedMarkdown";
import { ResponseSkeleton } from "./PreparingContent";

export default function AiResponseContent({
  textGenerationState,
  response,
}: {
  textGenerationState: string;
  response: string;
}) {
  const [settings, setSettings] = usePubSub(settingsPubSub);
  const [textToSpeechState] = usePubSub(textToSpeechStatePubSub);
  const [generationRate] = usePubSub(generationRatePubSub);
  const isSpeaking = textToSpeechState === "speaking";
  const isGenerating = textGenerationState === "generating";

  const ConditionalScrollArea = useMemo(
    () =>
      ({ children }: { children: ReactNode }) => {
        return settings.enableAiResponseScrolling ? (
          <ScrollArea.Autosize
            mah={300}
            type="auto"
            scrollbars="y"
            offsetScrollbars
          >
            {children}
          </ScrollArea.Autosize>
        ) : (
          <Box>{children}</Box>
        );
      },
    [settings.enableAiResponseScrolling],
  );

  return (
    <Card withBorder shadow="sm" radius="md">
      <Card.Section withBorder inheritPadding py="xs">
        <Group justify="space-between">
          <Group gap="xs" align="center">
            <Text fw={500}>
              {textGenerationState === "generating"
                ? "Generating AI Response..."
                : "AI Response"}
            </Text>
            {textGenerationState === "interrupted" && (
              <Badge variant="light" color="yellow" size="xs">
                Interrupted
              </Badge>
            )}
          </Group>
          <Group gap="xs" align="center">
            {textGenerationState === "generating" ? (
              <Tooltip label="Interrupt generation">
                <ActionIcon
                  aria-label="Interrupt generation"
                  onClick={interruptSearch}
                  variant="subtle"
                  color="gray"
                >
                  <IconHandStop size={16} />
                </ActionIcon>
              </Tooltip>
            ) : (
              <Tooltip label="Regenerate response">
                <ActionIcon
                  aria-label="Regenerate response"
                  onClick={() => searchAndRespond()}
                  variant="subtle"
                  color="gray"
                >
                  <IconRefresh size={16} />
                </ActionIcon>
              </Tooltip>
            )}
            <Tooltip
              label={isSpeaking ? "Stop speaking" : "Listen to response"}
            >
              <ActionIcon
                aria-label={isSpeaking ? "Stop speaking" : "Listen to response"}
                onClick={() => speak(response)}
                variant="subtle"
                color={isSpeaking ? "blue" : "gray"}
              >
                <IconVolume2 size={16} />
              </ActionIcon>
            </Tooltip>
            {settings.enableAiResponseScrolling ? (
              <Tooltip label="Show full response without scroll bar">
                <ActionIcon
                  aria-label="Show full response without scroll bar"
                  onClick={() => {
                    setSettings({
                      ...settings,
                      enableAiResponseScrolling: false,
                    });
                  }}
                  variant="subtle"
                  color="gray"
                >
                  <IconArrowsMaximize size={16} />
                </ActionIcon>
              </Tooltip>
            ) : (
              <Tooltip label="Enable scroll bar">
                <ActionIcon
                  aria-label="Enable scroll bar"
                  onClick={() => {
                    setSettings({
                      ...settings,
                      enableAiResponseScrolling: true,
                    });
                  }}
                  variant="subtle"
                  color="gray"
                >
                  <IconArrowsMinimize size={16} />
                </ActionIcon>
              </Tooltip>
            )}
            <CopyIconButton value={response} tooltipLabel="Copy response" />
          </Group>
        </Group>
      </Card.Section>
      <Card.Section withBorder>
        <ConditionalScrollArea>
          <Box aria-live="polite" aria-busy={isGenerating}>
            {isGenerating && response.length === 0 ? (
              <Box p="lg">
                <ResponseSkeleton />
              </Box>
            ) : (
              <FormattedMarkdown isGenerating={isGenerating}>
                {response}
              </FormattedMarkdown>
            )}
          </Box>
        </ConditionalScrollArea>
        {generationRate && textGenerationState !== "generating" && (
          <Text size="xs" c="dimmed" px="lg" pb="sm">
            {generationRate}
          </Text>
        )}
        {textGenerationState === "failed" && (
          <Alert
            variant="light"
            color="yellow"
            title="Failed to generate response"
            icon={<IconInfoCircle />}
          >
            Could not generate response. Please try refreshing the page.
          </Alert>
        )}
      </Card.Section>
    </Card>
  );
}
