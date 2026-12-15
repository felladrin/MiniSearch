import { MantineProvider } from "@mantine/core";
import { act, fireEvent, render, screen } from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import ExpandableLink from "./ExpandableLink";

/**
 * Tracking ResizeObserver stub: records every instance ever constructed and the
 * union of observed targets, so tests can assert the component shares a single
 * observer across all mounted links.
 */
const createdObservers: FakeResizeObserver[] = [];
const observedTargets = new Set<Element>();

class FakeResizeObserver {
  callback: ResizeObserverCallback;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    createdObservers.push(this);
  }

  observe = vi.fn((target: Element) => {
    observedTargets.add(target);
  });

  unobserve = vi.fn((target: Element) => {
    observedTargets.delete(target);
  });

  disconnect = vi.fn(() => {
    observedTargets.clear();
  });
}

function renderLink(label = "Example Domain", href = "https://example.com") {
  return render(
    <MantineProvider>
      <ExpandableLink href={href}>{label}</ExpandableLink>
    </MantineProvider>,
  );
}

function getPill() {
  const pill = screen
    .getByRole("link")
    .querySelectorAll<HTMLElement>('[aria-hidden="true"]');
  expect(pill).toHaveLength(1);
  return pill[0];
}

function getFullText() {
  return screen.getByTestId("expandable-link-full");
}

// jsdom resolves the overlay's 0.75em inline padding to 12px per side (24px
// total), so the inner span's scrollWidth is the full overlay width minus 24.
const JSDOM_OVERLAY_PADDING = 24;

interface LayoutSpec {
  clipping: { left: number; right: number };
  anchor: { left: number; right: number };
  fullTextWidth: number;
}

function mockLayout({ clipping, anchor, fullTextWidth }: LayoutSpec) {
  const rect = (left: number, right: number): DOMRect =>
    ({
      x: left,
      y: 0,
      left,
      top: 0,
      right,
      bottom: 24,
      width: right - left,
      height: 24,
      toJSON: () => ({}),
    }) as DOMRect;

  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      if (this.getAttribute("data-testid") === "clipping-ancestor") {
        return rect(clipping.left, clipping.right);
      }
      if (this.getAttribute("href") === "https://dictionary.cambridge.org") {
        return rect(anchor.left, anchor.right);
      }
      return rect(0, 0);
    },
  );
  vi.spyOn(Element.prototype, "clientLeft", "get").mockImplementation(function (
    this: Element,
  ) {
    return this.getAttribute("data-testid") === "clipping-ancestor" ? 1 : 0;
  });
  vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(
    function (this: Element) {
      return this.getAttribute("data-testid") === "clipping-ancestor"
        ? clipping.right - clipping.left - 2
        : 0;
    },
  );
  vi.spyOn(Element.prototype, "scrollWidth", "get").mockImplementation(
    function (this: Element) {
      return this.getAttribute("data-testid") === "expandable-link-full"
        ? 0
        : fullTextWidth - JSDOM_OVERLAY_PADDING;
    },
  );
}

function renderClippedLink() {
  return render(
    <MantineProvider>
      <div data-testid="clipping-ancestor" style={{ overflow: "hidden" }}>
        <ExpandableLink href="https://dictionary.cambridge.org">
          dictionary.cambridge.org
        </ExpandableLink>
      </div>
    </MantineProvider>,
  );
}

describe("ExpandableLink", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    observedTargets.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("starts expanded and auto-collapses after 3 s", () => {
    renderLink();

    expect(getFullText()).toHaveStyle({ opacity: 1 });

    act(() => {
      vi.advanceTimersByTime(3000);
    });

    expect(getFullText()).toHaveStyle({ opacity: 0 });
  });

  it("expands on mouseenter", () => {
    renderLink();
    const link = screen.getByRole("link");

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    fireEvent.mouseEnter(link);

    expect(getFullText()).toHaveStyle({ opacity: 1 });
  });

  it("expands on focus", () => {
    renderLink();
    const link = screen.getByRole("link");

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    fireEvent.focus(link);

    expect(getFullText()).toHaveStyle({ opacity: 1 });
  });

  it("re-collapses 3 s after mouseleave", () => {
    renderLink();
    const link = screen.getByRole("link");

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    fireEvent.mouseEnter(link);
    fireEvent.mouseLeave(link);

    act(() => {
      vi.advanceTimersByTime(2999);
    });
    expect(getFullText()).toHaveStyle({ opacity: 1 });

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(getFullText()).toHaveStyle({ opacity: 0 });
  });

  it("cancels the pending auto-collapse while hovered", () => {
    renderLink();
    const link = screen.getByRole("link");

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    fireEvent.mouseEnter(link);
    act(() => {
      vi.advanceTimersByTime(5000);
    });

    // No timer is pending while hovered, so it must stay expanded.
    expect(getFullText()).toHaveStyle({ opacity: 1 });
  });

  it("shares one ResizeObserver across all links and drops every target on unmount", () => {
    const view = render(
      <MantineProvider>
        {["Alpha", "Beta", "Gamma"].map((label) => (
          <ExpandableLink
            key={label}
            href={`https://example.com/${label.toLowerCase()}`}
          >
            {label}
          </ExpandableLink>
        ))}
      </MantineProvider>,
    );

    expect(createdObservers).toHaveLength(1);
    expect(observedTargets).toHaveLength(3);
    for (const overlay of screen.getAllByTestId("expandable-link-full")) {
      expect(observedTargets.has(overlay)).toBe(true);
    }

    view.unmount();
    expect(observedTargets).toHaveLength(0);
    renderLink();
    expect(createdObservers).toHaveLength(1);
    expect(observedTargets).toHaveLength(1);
  });

  it("keeps the clipping ancestor observed while another link still uses it", () => {
    const renderClippedLinks = (labels: string[]) => (
      <MantineProvider>
        <div data-testid="clipping-ancestor" style={{ overflow: "hidden" }}>
          {labels.map((label) => (
            <ExpandableLink
              key={label}
              href={`https://example.com/${label.toLowerCase()}`}
            >
              {label}
            </ExpandableLink>
          ))}
        </div>
      </MantineProvider>
    );

    const view = render(renderClippedLinks(["Alpha", "Beta", "Gamma"]));
    expect(observedTargets.has(screen.getByTestId("clipping-ancestor"))).toBe(
      true,
    );

    view.rerender(renderClippedLinks(["Beta", "Gamma"]));
    const clippingAncestor = screen.getByTestId("clipping-ancestor");
    expect(observedTargets.has(clippingAncestor)).toBe(true);

    view.unmount();
    expect(observedTargets.has(clippingAncestor)).toBe(false);
  });

  it("animates only transform and opacity", () => {
    renderLink();
    const link = screen.getByRole("link");

    const transitions = [link, ...link.querySelectorAll<HTMLElement>("*")]
      .map((element) => element.style.transition)
      .filter((transition) => transition.length > 0);

    expect(transitions.length).toBeGreaterThan(0);
    for (const transition of transitions) {
      const properties = transition
        .split(",")
        .map((part) => part.trim().split(/\s+/)[0]);
      expect(
        properties.every(
          (property) => property === "transform" || property === "opacity",
        ),
      ).toBe(true);
    }
  });

  it("degrades gracefully when ResizeObserver is missing", () => {
    vi.stubGlobal("ResizeObserver", undefined);

    expect(() => renderLink()).not.toThrow();
    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      "https://example.com",
    );

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(getFullText()).toHaveStyle({ opacity: 0 });
  });

  it("keeps the full text accessible while visually collapsed", () => {
    renderLink();

    act(() => {
      vi.advanceTimersByTime(3000);
    });

    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", "https://example.com");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "nofollow noopener noreferrer");
    expect(link).toHaveAccessibleName("Example Domain");

    // Opacity-only hiding: never `visibility: hidden`, which would remove the
    // full text from assistive tech.
    const fullText = getFullText();
    expect(fullText).toHaveTextContent("Example Domain");
    expect(fullText.style.visibility).not.toBe("hidden");
  });

  it("shows the first character of plain link text in the pill", () => {
    renderLink("Example Domain");

    expect(getPill().textContent).toBe("E");
  });

  it("shows the first visible character of formatted link text in the pill", () => {
    render(
      <MantineProvider>
        <ExpandableLink href="https://www.reuters.com/">
          <strong>Reuters</strong>
        </ExpandableLink>
      </MantineProvider>,
    );

    expect(getPill().textContent).toBe("R");
  });

  it.each([
    ["😀 Emoji Site", "😀"],
    ["🇨🇭 Swiss Site", "🇨🇭"],
    ["👩‍💻 Dev Site", "👩‍💻"],
  ])("keeps the leading emoji of %s whole in the pill", (label, expected) => {
    renderLink(label);

    expect(getPill().textContent).toBe(expected);
  });

  it("flips the overlay leftward at the clipping ancestor's edge, not just the viewport", () => {
    // The Card's padding box ends at 975, well before the 1024px viewport.
    // The bare 126px text fits on the right (136px available); only counting
    // the 24px overlay padding makes it 150px, which overflows the Card.
    mockLayout({
      clipping: { left: 48, right: 976 },
      anchor: { left: 831, right: 855 },
      fullTextWidth: 150,
    });

    renderClippedLink();

    const fullText = getFullText();
    expect(fullText.style.right).toBe("0px");
    expect(fullText.style.left).toBe("");
    expect(fullText.style.maxWidth).toBe("");
  });

  it("leaves the uncapped inner span unclipped", () => {
    mockLayout({
      clipping: { left: 48, right: 976 },
      anchor: { left: 700, right: 724 },
      fullTextWidth: 150,
    });

    renderClippedLink();

    const fullText = getFullText();
    expect(fullText.style.maxWidth).toBe("");

    const inner = fullText.firstElementChild as HTMLElement;
    expect(inner.style.overflow).toBe("");
    expect(inner.style.textOverflow).toBe("");
  });

  it("does not cap the overlay while the anchor has no width", () => {
    mockLayout({
      clipping: { left: 48, right: 976 },
      anchor: { left: 0, right: 0 },
      fullTextWidth: 1432,
    });

    renderClippedLink();

    const fullText = getFullText();
    expect(fullText.style.maxWidth).toBe("");
    expect(fullText.style.left).toBe("0px");
    expect(fullText.style.right).toBe("");
  });

  it("skips an inline ancestor that reports no clipping box", () => {
    mockLayout({
      clipping: { left: 48, right: 976 },
      anchor: { left: 831, right: 855 },
      fullTextWidth: 150,
    });

    render(
      <MantineProvider>
        <div data-testid="clipping-ancestor" style={{ overflow: "hidden" }}>
          <span
            data-testid="inline-ancestor"
            style={{ display: "inline", overflow: "hidden" }}
          >
            <ExpandableLink href="https://dictionary.cambridge.org">
              dictionary.cambridge.org
            </ExpandableLink>
          </span>
        </div>
      </MantineProvider>,
    );

    expect(getFullText().style.right).toBe("0px");
  });

  it("re-measures when the clipping ancestor resizes", () => {
    mockLayout({
      clipping: { left: 48, right: 976 },
      anchor: { left: 700, right: 724 },
      fullTextWidth: 150,
    });

    renderClippedLink();
    expect(getFullText().style.right).toBe("");

    const clippingAncestor = screen.getByTestId("clipping-ancestor");
    expect(observedTargets.has(clippingAncestor)).toBe(true);

    mockLayout({
      clipping: { left: 48, right: 976 },
      anchor: { left: 831, right: 855 },
      fullTextWidth: 150,
    });

    act(() => {
      createdObservers[0].callback(
        [{ target: clippingAncestor } as unknown as ResizeObserverEntry],
        createdObservers[0] as unknown as ResizeObserver,
      );
    });

    expect(getFullText().style.right).toBe("0px");
  });

  it("caps the overlay and ellipsizes when the full text is wider than the clipping ancestor", () => {
    mockLayout({
      clipping: { left: 48, right: 976 },
      anchor: { left: 831, right: 855 },
      fullTextWidth: 1432,
    });

    renderClippedLink();

    const fullText = getFullText();
    expect(fullText.style.right).toBe("0px");
    expect(fullText.style.maxWidth).toBe("798px");

    const inner = fullText.firstElementChild as HTMLElement;
    expect(inner.style.overflow).toBe("hidden");
    expect(inner.style.textOverflow).toBe("ellipsis");
  });

  it("caps the overlay to the roomier side when the link is near the left edge", () => {
    mockLayout({
      clipping: { left: 48, right: 976 },
      anchor: { left: 405, right: 429 },
      fullTextWidth: 1432,
    });

    renderClippedLink();

    const fullText = getFullText();
    expect(fullText.style.left).toBe("0px");
    expect(fullText.style.right).toBe("");
    expect(fullText.style.maxWidth).toBe("562px");
  });

  it("falls back to the first code point without Intl.Segmenter", () => {
    vi.stubGlobal(
      "Intl",
      Object.assign(Object.create(Intl), { Segmenter: undefined }),
    );

    renderLink("😀 Emoji Site");

    expect(getPill().textContent).toBe("😀");
  });
});
