import { Button, Group, Textarea } from "@mantine/core";
import { IconSend } from "@tabler/icons-react";
import { usePubSub } from "create-pubsub/react";

import ClearFieldButton, {
  clearButtonWidth,
} from "@/components/ClearFieldButton";
import DictationButton, {
  dictationButtonWidth,
} from "@/components/DictationButton";
import { handleEnterKeyDown } from "@/modules/keyboard";
import {
  chatGenerationStatePubSub,
  chatInputPubSub,
  followUpQuestionPubSub,
  getChatInput,
  isRestoringFromHistoryPubSub,
  settingsPubSub,
  suppressNextFollowUpPubSub,
} from "@/modules/pubSub";
import { getScrollbarGutterWidth } from "@/modules/scrollbarGutter";

/**
 * Width of the send button, pinned rather than left to Mantine's padding: the
 * field reserves this much room beside itself and the dictation button is
 * offset by it, so a change in the button's intrinsic width would otherwise
 * slide the two controls on top of each other.
 */
const sendButtonWidth = 54;
/** Keeps the typed text off the icons floating over the field's right end. */
const dictationGutter = 4;
/** Keeps the dictation and clear buttons from being mis-clicked for one another. */
const iconGap = 4;

interface ChatInputAreaProps {
  onKeyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  handleSend: (textToSend?: string) => void;
}

function ChatInputArea({ onKeyDown, handleSend }: ChatInputAreaProps) {
  const [input, setInput] = usePubSub(chatInputPubSub);
  const [generationState] = usePubSub(chatGenerationStatePubSub);
  const [followUpQuestion] = usePubSub(followUpQuestionPubSub);
  const [isRestoringFromHistory] = usePubSub(isRestoringFromHistoryPubSub);
  const [suppressNextFollowUp] = usePubSub(suppressNextFollowUpPubSub);
  const [settings] = usePubSub(settingsPubSub);

  const isGenerating =
    generationState.isGeneratingResponse &&
    !generationState.isGeneratingFollowUpQuestion;

  const defaultPlaceholder = "Anything else you would like to know?";
  const placeholder =
    isRestoringFromHistory || suppressNextFollowUp
      ? defaultPlaceholder
      : followUpQuestion || defaultPlaceholder;

  const onChange = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInput(event.target.value);
  };
  const handleKeyDownWithPlaceholder = (
    event: React.KeyboardEvent<HTMLTextAreaElement>,
  ) => {
    // With an empty input the suggested follow-up question is sent on the
    // same keys that submit typed text, so the Enter setting and the IME
    // guard both apply; handleEnterKeyDown prevents the default when it sends.
    if (
      input.trim() === "" &&
      followUpQuestion &&
      !isRestoringFromHistory &&
      !suppressNextFollowUp
    ) {
      handleEnterKeyDown(event, settings, () => handleSend(followUpQuestion));
      if (event.defaultPrevented) return;
    }

    onKeyDown(event);
  };

  const handleSendWithPlaceholder = () => {
    if (
      input.trim() === "" &&
      followUpQuestion &&
      !isRestoringFromHistory &&
      !suppressNextFollowUp
    ) {
      handleSend(followUpQuestion);
    } else {
      handleSend();
    }
  };

  // The scrollbar is painted at the field's right edge, inside its own
  // padding, so the field reserves the strip the browser keeps for it (see
  // `scrollbarGutter`) and the icons start left of that strip instead of
  // floating on top of the bar once the text is long enough to scroll.
  const scrollbarGutter = getScrollbarGutterWidth();
  // The dictation button sits next to the send button, where it stays whether
  // or not there is text, and the clear button shows to its left only while
  // there is something to clear. Its slot is reserved even when it is hidden,
  // so the text does not reflow under it the moment it appears.
  const iconsWidth = clearButtonWidth + iconGap + dictationButtonWidth;

  return (
    <Group align="flex-end" style={{ position: "relative" }}>
      <Textarea
        size="sm"
        aria-label="Chat input"
        placeholder={placeholder}
        value={input}
        onChange={onChange}
        onKeyDown={handleKeyDownWithPlaceholder}
        autosize
        minRows={1}
        maxRows={8}
        style={{ flexGrow: 1, paddingRight: `${sendButtonWidth}px` }}
        styles={{
          // Square on the right, where the send button attaches, so the two
          // read as one control instead of meeting at a rounded notch.
          input: {
            paddingRight: iconsWidth + dictationGutter,
            scrollbarGutter: "stable",
            borderTopRightRadius: 0,
            borderBottomRightRadius: 0,
          },
        }}
        disabled={isGenerating}
      />
      {input.length > 0 && (
        <ClearFieldButton
          label="Clear the follow-up question"
          onClear={() => setInput("")}
          rightOffset={
            sendButtonWidth + scrollbarGutter + dictationButtonWidth + iconGap
          }
          disabled={isGenerating}
        />
      )}
      <DictationButton
        getValue={getChatInput}
        setValue={setInput}
        labelScope="a follow-up question"
        rightOffset={sendButtonWidth + scrollbarGutter}
        disabled={isGenerating}
      />
      <Button
        aria-label="Send message"
        size="sm"
        variant="default"
        w={sendButtonWidth}
        onClick={handleSendWithPlaceholder}
        loading={isGenerating}
        style={{
          height: "100%",
          position: "absolute",
          right: 0,
          top: 0,
          bottom: 0,
          borderTopLeftRadius: 0,
          borderBottomLeftRadius: 0,
          borderLeft: 0,
        }}
      >
        <IconSend size={16} />
      </Button>
    </Group>
  );
}

export default ChatInputArea;
