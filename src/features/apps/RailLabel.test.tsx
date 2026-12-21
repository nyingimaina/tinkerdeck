import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RailLabel, type RailLabelTarget } from "./RailLabel.tsx";

const target = (overrides: Partial<RailLabelTarget> = {}): RailLabelTarget => ({
  id: "a1",
  name: "pdfer",
  rect: { left: 6, top: 50, right: 42, bottom: 86 },
  seq: 1,
  ...overrides,
});

const labelNode = () => document.body.querySelector<HTMLElement>("[data-rail-label]");

afterEach(() => {
  vi.restoreAllMocks();
});

describe("RailLabel (R1, R2, R5, A2)", () => {
  it("R1: portals the full name to the body as a fixed label beside the square", () => {
    render(<RailLabel target={target({ name: "Café: build (2/3) — 日本語" })} />);
    const label = labelNode();
    expect(label).not.toBeNull();
    expect(label?.parentElement).toBe(document.body);
    expect(label?.closest("nav")).toBeNull();
    expect(label).toHaveTextContent("Café: build (2/3) — 日本語");
    expect(label?.style.left).toBe("42px");
    expect(label?.style.top).toBe("50px");
    expect(label?.style.maxWidth).toBe(`${window.innerWidth - 8 - 42}px`);
  });

  it("R1: shows ? for a blank stored name instead of an empty label", () => {
    render(<RailLabel target={target({ name: "   " })} />);
    expect(labelNode()).toHaveTextContent("?");
  });

  it("R1: clamps a long name inside a narrow window", () => {
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(300);
    render(<RailLabel target={target({ name: "a very long workspace name that keeps going", rect: { left: 6, top: 20, right: 42, bottom: 56 } })} />);
    const label = labelNode();
    expect(label).toHaveTextContent("a very long workspace name that keeps going");
    const left = parseFloat(label?.style.left ?? "0");
    const maxWidth = parseFloat(label?.style.maxWidth ?? "0");
    const top = parseFloat(label?.style.top ?? "0");
    const maxHeight = parseFloat(label?.style.maxHeight ?? "0");
    expect(left).toBeGreaterThanOrEqual(8);
    expect(left + maxWidth).toBeLessThanOrEqual(300 - 8);
    expect(top).toBe(20);
    expect(top + maxHeight).toBeLessThanOrEqual(window.innerHeight - 8);
  });

  it("R1: moves a label near the bottom of the window up so its full wrapped height is visible", () => {
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 120,
      bottom: 60,
      width: 120,
      height: 60,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
    render(<RailLabel target={target({ rect: { left: 6, top: 560, right: 42, bottom: 596 } })} />);
    const label = labelNode();
    const top = parseFloat(label?.style.top ?? "-1");
    const maxHeight = parseFloat(label?.style.maxHeight ?? "-1");
    expect(top).toBe(600 - 8 - 60);
    expect(maxHeight).toBe(60);
    expect(top + maxHeight).toBeLessThanOrEqual(600 - 8);
  });

  it("R2: plays the reveal animation normally and skips it under reduced motion", () => {
    const view = render(<RailLabel target={target()} />);
    expect(labelNode()?.className).toMatch(/reveal/);

    window.matchMedia = ((query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    view.rerender(<RailLabel target={target({ seq: 2 })} />);
    expect(labelNode()).not.toBeNull();
    expect(labelNode()?.className).not.toMatch(/reveal/);
  });

  it("R2: a new activation remounts the label so the reveal replays from the start", () => {
    const view = render(<RailLabel target={target()} />);
    const first = labelNode();
    view.rerender(<RailLabel target={target({ seq: 2 })} />);
    const second = labelNode();
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
  });

  it("R5: is decorative for assistive technology and adds no focus stop or tooltip", () => {
    render(<RailLabel target={target()} />);
    const label = labelNode();
    expect(label).toHaveAttribute("aria-hidden", "true");
    expect(label).not.toHaveAttribute("tabindex");
    expect(label).not.toHaveAttribute("title");
    expect(label?.tagName).toBe("DIV");
    expect(label?.getAttribute("role")).toBeNull();
  });

  it("A2: unmounts the portal node while idle", () => {
    const view = render(<RailLabel target={target()} />);
    expect(labelNode()).not.toBeNull();
    view.rerender(<RailLabel target={null} />);
    expect(labelNode()).toBeNull();
    view.unmount();
    expect(document.body.querySelector("[data-rail-label]")).toBeNull();
  });

  it("R8: cannot receive keyboard focus and carries no tabindex", () => {
    render(<RailLabel target={target()} />);
    const label = labelNode();
    expect(label).not.toBeNull();
    expect(label).not.toHaveAttribute("tabindex");
    expect(label?.tabIndex).toBe(-1);
    label?.focus();
    expect(document.activeElement).not.toBe(label);
  });

  it("R9: renders no label node and no workspace name in the DOM while no square is hovered or focused", () => {
    render(<RailLabel target={null} />);
    expect(labelNode()).toBeNull();
    expect(document.body.textContent).not.toContain("pdfer");
  });

  it("R9: removing the target removes the previously shown workspace name from the DOM", () => {
    const view = render(<RailLabel target={target()} />);
    expect(document.body.textContent).toContain("pdfer");
    view.rerender(<RailLabel target={null} />);
    expect(labelNode()).toBeNull();
    expect(document.body.textContent).not.toContain("pdfer");
  });
});
