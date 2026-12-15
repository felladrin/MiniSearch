import { Button } from "@mantine/core";
import React from "react";

interface ExpandableLinkProps {
  href: string;
  children: React.ReactNode;
}

/** Gap kept between the expanded overlay and the clipping edge before flipping. */
const CLIPPING_EDGE_MARGIN = 8;

/**
 * One module-level ResizeObserver shared by every mounted ExpandableLink, so a
 * 30-link answer does not register 30 listeners, each forcing a `scrollWidth`
 * read.
 */
const resizeCallbacks = new Map<Element, Set<() => void>>();
let sharedObserver: ResizeObserver | null = null;

/**
 * Lazily creates the shared observer, or returns null when the environment has
 * no `ResizeObserver` (e.g. jsdom) so callers can degrade to a one-shot measure.
 */
function getSharedObserver(): ResizeObserver | null {
  if (typeof ResizeObserver === "undefined") {
    return null;
  }
  if (!sharedObserver) {
    sharedObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        resizeCallbacks.get(entry.target)?.forEach((callback) => callback());
      }
    });
  }
  return sharedObserver;
}

/**
 * Registers `onResize` with the shared observer for `element` and returns an
 * unregister function. Multiple callbacks can share an element (one answer's
 * links all watch the same clipping ancestor); the observer stops watching it
 * only when the last callback leaves. The observer instance used at
 * registration is captured, so cleanup is correct even if the global disappears
 * in between.
 */
function registerResizeListener(
  element: Element,
  onResize: () => void,
): () => void {
  const observer = getSharedObserver();
  let callbacks = resizeCallbacks.get(element);
  if (!callbacks) {
    callbacks = new Set();
    resizeCallbacks.set(element, callbacks);
    observer?.observe(element);
  }
  callbacks.add(onResize);

  return () => {
    const current = resizeCallbacks.get(element);
    if (!current) {
      return;
    }
    current.delete(onResize);
    if (current.size === 0) {
      resizeCallbacks.delete(element);
      observer?.unobserve(element);
    }
  };
}

/**
 * Collects the visible text of React children. Formatted link text such as
 * `**Reuters**` arrives as elements, whose `toString()` is "[object Object]".
 */
function getTextContent(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(getTextContent).join("");
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return getTextContent(node.props.children);
  }
  return "";
}

/**
 * Returns the first user-perceived character, so an emoji, a flag or a ZWJ
 * sequence is never split into a lone surrogate or a partial glyph.
 */
function getFirstGrapheme(text: string): string {
  if (typeof Intl.Segmenter === "function") {
    const [first] = new Intl.Segmenter().segment(text);
    return first?.segment ?? "";
  }
  return Array.from(text)[0] ?? "";
}

/**
 * Nearest ancestor that clips overflow, skipping inline and `display: contents`
 * boxes that report no clipping box of their own. Returns null when no ancestor
 * clips and the viewport is the boundary.
 */
function findClippingAncestor(element: Element): Element | null {
  let ancestor = element.parentElement;
  while (ancestor) {
    const { display, overflowX } = getComputedStyle(ancestor);
    if (
      overflowX &&
      overflowX !== "visible" &&
      display !== "inline" &&
      display !== "contents"
    ) {
      return ancestor;
    }
    ancestor = ancestor.parentElement;
  }
  return null;
}

/**
 * Horizontal bounds of the clipping ancestor's padding box, or the viewport
 * when no ancestor clips. The expanded pill must stay inside this boundary: the
 * answer Card clips its contents, so checking the viewport alone lets a link
 * near the Card's right edge overflow the Card.
 */
function getClippingBounds(clippingAncestor: Element | null): {
  left: number;
  right: number;
} {
  if (!clippingAncestor) {
    return { left: 0, right: window.innerWidth };
  }
  const rect = clippingAncestor.getBoundingClientRect();
  const left = rect.left + clippingAncestor.clientLeft;
  return { left, right: left + clippingAncestor.clientWidth };
}

/**
 * Citation link that collapses to a first-character pill and reveals the full
 * link text on hover/focus, auto-collapsing after 3 s.
 *
 * The reveal is an absolutely positioned overlay with its own pill background,
 * so the anchor keeps a fixed collapsed width in layout and the animation only
 * touches `transform` and `opacity` — compositor-only, no per-frame layout.
 * The full text always stays in the DOM (opacity only, never `visibility`), so
 * assistive tech always reads the complete link.
 */
export default function ExpandableLink({
  href,
  children,
}: ExpandableLinkProps) {
  const firstChar = getFirstGrapheme(getTextContent(children));
  const [isExpanded, setIsExpanded] = React.useState(true);
  const timerRef = React.useRef<number | null>(null);
  const anchorRef = React.useRef<HTMLAnchorElement>(null);
  const fullTextRef = React.useRef<HTMLSpanElement>(null);
  const fullTextContentRef = React.useRef<HTMLSpanElement>(null);
  const [expandLeftward, setExpandLeftward] = React.useState(false);
  const [overlayMaxWidth, setOverlayMaxWidth] = React.useState<number | null>(
    null,
  );

  React.useEffect(() => {
    timerRef.current = window.setTimeout(() => {
      setIsExpanded(false);
      timerRef.current = null;
    }, 3000);

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleMouseEnter = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setIsExpanded(true);
  };

  const handleMouseLeave = () => {
    timerRef.current = window.setTimeout(() => {
      setIsExpanded(false);
      timerRef.current = null;
    }, 3000);
  };

  React.useEffect(() => {
    const textElement = fullTextRef.current;
    const contentElement = fullTextContentRef.current;
    const anchorElement = anchorRef.current;
    if (!textElement || !contentElement || !anchorElement) {
      return;
    }

    const clippingAncestor = findClippingAncestor(anchorElement);

    const measure = () => {
      // Measure the inner span so a cap does not shrink the full text width, and
      // compare the anchor against the nearest clipping ancestor so a link near
      // its right edge reveals leftward instead of being clipped.
      const overlayStyle = getComputedStyle(textElement);
      const fullTextWidth =
        contentElement.scrollWidth +
        (parseFloat(overlayStyle.paddingLeft) || 0) +
        (parseFloat(overlayStyle.paddingRight) || 0);
      const anchorRect = anchorElement.getBoundingClientRect();
      const bounds = getClippingBounds(clippingAncestor);
      // A hidden or collapsed container has no room to measure against; keep
      // the last state until it becomes visible and the overlay or clipping
      // ancestor resizes.
      if (anchorRect.width === 0 || bounds.right <= bounds.left) {
        return;
      }
      const availableRight =
        bounds.right - anchorRect.left - CLIPPING_EDGE_MARGIN;
      const availableLeft =
        anchorRect.right - bounds.left - CLIPPING_EDGE_MARGIN;
      const fitsRight = fullTextWidth <= availableRight;
      const fitsLeft = fullTextWidth <= availableLeft;
      const flip = !fitsRight && (fitsLeft || availableLeft > availableRight);
      const available = flip ? availableLeft : availableRight;

      setExpandLeftward(flip);
      setOverlayMaxWidth(fitsRight || fitsLeft ? null : Math.max(0, available));
    };

    // Measure once even when ResizeObserver is missing, so the flip state is set.
    measure();
    const unregisterOverlay = registerResizeListener(textElement, measure);
    const unregisterClipping = clippingAncestor
      ? registerResizeListener(clippingAncestor, measure)
      : null;

    return () => {
      unregisterOverlay();
      unregisterClipping?.();
    };
  }, []);

  // Slide the overlay in from the pill side it grows out of.
  const collapsedSlide = expandLeftward
    ? "translateX(8px)"
    : "translateX(-8px)";

  return (
    <Button
      ref={anchorRef}
      component="a"
      href={href}
      target="_blank"
      rel="nofollow noopener noreferrer"
      variant="light"
      color="gray"
      size="compact-xs"
      radius="xl"
      style={{
        textDecoration: "none",
        transform: "translateY(-2px)",
        // Fixed collapsed width: the reveal is an overlay, so expanding never
        // changes layout and never pushes neighbouring text around.
        width: "2em",
        overflow: "visible",
        position: "relative",
      }}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onFocus={handleMouseEnter}
      onBlur={handleMouseLeave}
    >
      <span
        aria-hidden="true"
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          opacity: isExpanded ? 0 : 1,
          transition: "opacity 0.2s ease-in-out",
          pointerEvents: "none",
        }}
      >
        {firstChar}
      </span>
      <span
        ref={fullTextRef}
        data-testid="expandable-link-full"
        style={{
          position: "absolute",
          top: 0,
          ...(expandLeftward ? { right: 0 } : { left: 0 }),
          height: "100%",
          maxWidth:
            overlayMaxWidth === null ? undefined : `${overlayMaxWidth}px`,
          display: "flex",
          alignItems: "center",
          whiteSpace: "nowrap",
          paddingInline: "0.75em",
          borderRadius: "var(--mantine-radius-xl)",
          background: "var(--mantine-color-gray-light)",
          color: "var(--mantine-color-gray-light-color)",
          boxShadow: "var(--mantine-shadow-md)",
          opacity: isExpanded ? 1 : 0,
          transform: isExpanded ? "translateX(0)" : collapsedSlide,
          transition: "opacity 0.3s ease-in-out, transform 0.3s ease-in-out",
          // While collapsed the overlay is invisible but still covers neighbouring
          // text; keep pointer events on the pill only.
          pointerEvents: isExpanded ? "auto" : "none",
        }}
      >
        <span
          ref={fullTextContentRef}
          style={{
            minWidth: 0,
            ...(overlayMaxWidth === null
              ? {}
              : {
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }),
          }}
        >
          {children}
        </span>
      </span>
    </Button>
  );
}
