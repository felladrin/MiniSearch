import { MantineProvider } from "@mantine/core";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import ChatInputArea from "@/components/AiResponse/ChatInputArea";
import { ENTER_TO_SUBMIT_CASES } from "@/enterToSubmitCases";
import {
  chatGenerationStatePubSub,
  chatInputPubSub,
  followUpQuestionPubSub,
  settingsPubSub,
} from "@/modules/pubSub";
import { defaultSettings } from "@/modules/settings";
import { getDictationEngine, startDictation } from "@/modules/speechToText";

// jscpd:ignore-start
// Vitest hoists every vi.mock call above the imports, so the registration has
// to be written out in each file; only the factory body can be shared, and it
// is. The duplication is the framework's, not the tests'.
vi.mock("@/modules/speechToText", async () =>
  (await import("@/testMocks")).speechToTextMock(),
);
vi.mock("@mantine/notifications", async () =>
  (await import("@/testMocks")).notificationsStub(),
);
vi.mock("create-pubsub/react", async () =>
  (await import("@/testMocks")).pubSubReactMock(),
);
// jscpd:ignore-end

const stopFn = vi.fn();
const cancelFn = vi.fn();

function renderChatInputArea() {
  return render(
    <MantineProvider>
      <ChatInputArea onKeyDown={() => {}} handleSend={() => {}} />
    </MantineProvider>,
  );
}

beforeEach(() => {
  vi.mocked(getDictationEngine).mockReturnValue("wasm");
  vi.mocked(startDictation).mockResolvedValue({
    stop: stopFn,
    cancel: cancelFn,
  });
  chatInputPubSub[0]("");
  chatGenerationStatePubSub[0]({
    isGeneratingResponse: false,
    isGeneratingFollowUpQuestion: false,
  });
});

it("places the dictation button left of the send button", () => {
  chatInputPubSub[0]("some typed text");
  renderChatInputArea();

  const dictate = screen.getByRole("button", {
    name: "Dictate a follow-up question",
  });
  const clear = screen.getByRole("button", {
    name: "Clear the follow-up question",
  });
  const send = screen.getByRole("button", { name: "Send message" });

  // Send keeps the field's right edge. Dictation sits inside it, past the
  // strip the browser keeps for the scrollbar, and the clear button inside
  // that again, so the microphone keeps its place whether or not the clear
  // button shows, and neither icon ends up on top of the scrollbar once the
  // text scrolls. The browser's own gutter is 0 under jsdom.
  expect(send).toHaveStyle({ right: "0px" });
  expect(dictate).toHaveStyle({ right: "55px" });
  expect(clear).toHaveStyle({ right: "93px" });

  // And the tab order follows the same left-to-right reading.
  expect(
    clear.compareDocumentPosition(dictate) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    dictate.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

it("keeps the typed text clear of both icons", () => {
  renderChatInputArea();

  // 34 + 4 + 34 for the two buttons and the gap between them, plus 4 of
  // gutter. The clear button's slot is reserved even while it is hidden, so
  // the text does not reflow under it when it appears.
  expect(screen.getByRole("textbox", { name: "Chat input" })).toHaveStyle({
    paddingRight: "76px",
  });
  // And the scrollbar gets a strip of its own at the field's right edge,
  // always reserved, so the icons do not jump when the ninth line arrives.
  expect(
    screen
      .getByRole("textbox", { name: "Chat input" })
      .style.getPropertyValue("scrollbar-gutter"),
  ).toBe("stable");
});

it("shows the clear button only while there is something to clear", async () => {
  const user = userEvent.setup();
  renderChatInputArea();

  expect(
    screen.queryByRole("button", { name: "Clear the follow-up question" }),
  ).not.toBeInTheDocument();

  await user.type(screen.getByRole("textbox", { name: "Chat input" }), "hi");

  expect(
    screen.getByRole("button", { name: "Clear the follow-up question" }),
  ).toBeInTheDocument();
});

it("empties the field when the clear button is pressed", async () => {
  chatInputPubSub[0]("a question to throw away");
  const user = userEvent.setup();
  renderChatInputArea();

  await user.click(
    screen.getByRole("button", { name: "Clear the follow-up question" }),
  );

  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "Chat input" })).toHaveValue(""),
  );
  // Nothing left to clear, so the button is gone with the text.
  expect(
    screen.queryByRole("button", { name: "Clear the follow-up question" }),
  ).not.toBeInTheDocument();
});

it("writes the transcript into the chat input", async () => {
  chatInputPubSub[0]("tell me");
  let onTranscript: (text: string) => void = () => {};
  vi.mocked(startDictation).mockImplementation(async (callbacks) => {
    onTranscript = callbacks.onTranscript;
    return { stop: stopFn, cancel: cancelFn };
  });

  const user = userEvent.setup();
  renderChatInputArea();

  await user.click(
    screen.getByRole("button", { name: "Dictate a follow-up question" }),
  );
  await waitFor(() => expect(startDictation).toHaveBeenCalledTimes(1));

  onTranscript("more about this");

  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "Chat input" })).toHaveValue(
      "tell me more about this",
    ),
  );
});

it("disables dictation while a response is generating", async () => {
  renderChatInputArea();

  chatGenerationStatePubSub[0]({
    isGeneratingResponse: true,
    isGeneratingFollowUpQuestion: false,
  });

  // Disabled rather than hidden: the control keeps its place in the field
  // instead of the send button jumping left for the length of an answer.
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Dictate a follow-up question" }),
    ).toBeDisabled(),
  );
});

it("stops a running session when a response starts generating", async () => {
  const user = userEvent.setup();
  renderChatInputArea();

  await user.click(
    screen.getByRole("button", { name: "Dictate a follow-up question" }),
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", {
        name: "Stop dictating a follow-up question",
      }),
    ).toBeInTheDocument(),
  );

  chatGenerationStatePubSub[0]({
    isGeneratingResponse: true,
    isGeneratingFollowUpQuestion: false,
  });

  // The field goes read-only while the answer streams, and `handleSend`
  // clears it: a session still running would splice its transcript onto an
  // input the user cannot see or correct.
  await waitFor(() => expect(cancelFn).toHaveBeenCalledTimes(1));
});

describe("sending the suggested follow-up question", () => {
  afterEach(() => {
    followUpQuestionPubSub[0]("");
    settingsPubSub[0]({ ...defaultSettings });
  });

  it.each(ENTER_TO_SUBMIT_CASES)(
    "with enterToSubmit %s, pressing %s sends it: %s",
    async (enterToSubmit, keys, sends) => {
      settingsPubSub[0]({ ...defaultSettings, enterToSubmit });
      followUpQuestionPubSub[0]("What happened next?");
      const handleSend = vi.fn();
      const user = userEvent.setup();
      render(
        <MantineProvider>
          <ChatInputArea onKeyDown={() => {}} handleSend={handleSend} />
        </MantineProvider>,
      );

      await user.click(screen.getByRole("textbox"));
      await user.keyboard(keys);

      if (sends) {
        expect(handleSend).toHaveBeenCalledWith("What happened next?");
      } else {
        expect(handleSend).not.toHaveBeenCalled();
      }
    },
  );
});
