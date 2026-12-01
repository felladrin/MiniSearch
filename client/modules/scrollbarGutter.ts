/**
 * The strip a browser keeps at the inline end of a scrollable box for its
 * scrollbar, in pixels.
 *
 * A scrollbar is painted inside the box's padding box, at its inline end, so
 * the box's own `padding-right` does not move it: an icon floating over that
 * padding lands on top of the bar. A field that floats icons there asks for
 * the strip to be reserved (`scrollbar-gutter: stable`) and offsets them by
 * this much, which puts them left of the bar whatever the platform draws. It
 * measured 15px in Chrome on macOS, and 0 where the browser reserves nothing,
 * which leaves the layout as it was.
 *
 * Measured rather than assumed, because the width is the platform's and not
 * the page's. Cached: it cannot change within a page's lifetime.
 */
let cachedWidth: number | null = null;

export function getScrollbarGutterWidth(): number {
  if (cachedWidth !== null) return cachedWidth;

  const probe = document.createElement("div");
  probe.setAttribute("aria-hidden", "true");
  // `overflow: scroll` alone reports 0 wherever the platform's scrollbars
  // float over the content instead of taking space; `scrollbar-gutter` is
  // what makes the browser hand back the width it would reserve for them.
  probe.style.cssText =
    "position:absolute;top:0;left:0;width:100px;height:100px;" +
    "overflow:scroll;scrollbar-gutter:stable;visibility:hidden";
  document.body.append(probe);
  cachedWidth = Math.max(0, probe.offsetWidth - probe.clientWidth);
  probe.remove();

  return cachedWidth;
}
