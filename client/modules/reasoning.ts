/**
 * Splits a response that may carry a reasoning block into the reasoning and
 * the answer. Text counts as reasoning only when it starts with the start
 * marker after trimming, and the end marker is searched after the start
 * marker; without an end marker the reasoning runs to the end of the text and
 * `isOpen` reports the unterminated block. A cleared end marker closes
 * nothing, so the text is all answer. A cleared start marker means the
 * reasoning starts with the text, as when a chat template opens the block in
 * the prompt or a reasoning channel is wrapped in the markers; then only the
 * end marker tells reasoning apart from a plain answer, so text without it is
 * all answer. This is the single parser shared by the UI hook and plain
 * modules like text-to-speech, which cannot import a React hook.
 */
export function splitReasoning(
  text: string,
  startMarker: string,
  endMarker: string,
): { reasoning: string; answer: string; isOpen: boolean } {
  if (!text) return { reasoning: "", answer: "", isOpen: false };

  if (!endMarker) return { reasoning: "", answer: text, isOpen: false };

  const trimmedText = text.trim();

  if (
    !trimmedText.startsWith(startMarker) ||
    (!startMarker && !trimmedText.includes(endMarker))
  )
    return { reasoning: "", answer: text, isOpen: false };

  const startIndex = trimmedText.indexOf(startMarker);
  const endIndex = trimmedText.indexOf(
    endMarker,
    startIndex + startMarker.length,
  );

  if (endIndex === -1) {
    return {
      reasoning: trimmedText.slice(startIndex + startMarker.length),
      answer: "",
      isOpen: true,
    };
  }

  return {
    reasoning: trimmedText.slice(startIndex + startMarker.length, endIndex),
    answer: trimmedText.slice(endIndex + endMarker.length),
    isOpen: false,
  };
}
