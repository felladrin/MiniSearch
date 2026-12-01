import { getScrollbarGutterWidth } from "@/modules/scrollbarGutter";

it("measures the scrollbar gutter without leaving the probe in the page", () => {
  const bodyChildren = document.body.childElementCount;

  const width = getScrollbarGutterWidth();

  expect(Number.isInteger(width)).toBe(true);
  expect(width).toBeGreaterThanOrEqual(0);
  expect(document.body.childElementCount).toBe(bodyChildren);
});

it("answers the same width every time it is asked", () => {
  expect(getScrollbarGutterWidth()).toBe(getScrollbarGutterWidth());
});
