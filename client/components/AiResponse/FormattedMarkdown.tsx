import { Typography } from "@mantine/core";

import { useReasoningContent } from "./hooks/useReasoningContent";
import MarkdownRenderer from "./MarkdownRenderer";
import ReasoningSection from "./ReasoningSection";

interface FormattedMarkdownProps {
  children: string;
  className?: string;
  enableCopy?: boolean;
  /** Whether this response is still being generated. */
  isGenerating?: boolean;
}

export default function FormattedMarkdown({
  children,
  className = "",
  enableCopy = true,
  isGenerating: isResponseGenerating = false,
}: FormattedMarkdownProps) {
  const { reasoningContent, mainContent, isGenerating } = useReasoningContent(
    children,
    isResponseGenerating,
  );

  if (!children && !reasoningContent) {
    return null;
  }

  return (
    <Typography p="lg">
      {reasoningContent && (
        <ReasoningSection
          content={reasoningContent}
          isGenerating={isGenerating}
        />
      )}
      {mainContent && (
        <MarkdownRenderer
          content={mainContent}
          enableCopy={enableCopy}
          className={className}
        />
      )}
    </Typography>
  );
}
