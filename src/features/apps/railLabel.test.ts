import { describe, expect, it } from "vitest";
import {
  activeRailLabelId,
  RAIL_LABEL_MARGIN,
  railLabelBox,
  railLabelText,
  type RailLabelRect,
} from "./railLabel.ts";

const rect = (left: number, top: number, width = 36, height = 36): RailLabelRect => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});

describe("rail label text (R1)", () => {
  it("R1: keeps the full stored name, including spaces, punctuation and non-English characters", () => {
    expect(railLabelText("Café: build (2/3) — 日本語")).toBe("Café: build (2/3) — 日本語");
    expect(railLabelText("pdfer")).toBe("pdfer");
    expect(railLabelText("projects")).toBe("projects");
  });

  it("R1: falls back to ? for a blank or whitespace-only stored name", () => {
    expect(railLabelText("")).toBe("?");
    expect(railLabelText("   \t\n")).toBe("?");
  });
});

describe("rail label box (R1)", () => {
  it("R1: attaches to the square's right edge at its top, inside the viewport", () => {
    const box = railLabelBox(rect(6, 50), { width: 1024, height: 768 });
    expect(box).toEqual({
      left: 42,
      top: 50,
      maxWidth: 1024 - RAIL_LABEL_MARGIN - 42,
      maxHeight: 768 - RAIL_LABEL_MARGIN - 50,
    });
  });

  it("R1: clamps a long name to wrap inside a narrow window and never runs off-screen", () => {
    const viewport = { width: 320, height: 600 };
    // A square near the right edge still gets a readable label fully inside the window.
    const box = railLabelBox(rect(390, 120), viewport);
    expect(box.maxWidth).toBeGreaterThan(0);
    expect(box.left).toBeGreaterThanOrEqual(RAIL_LABEL_MARGIN);
    expect(box.left + box.maxWidth).toBeLessThanOrEqual(viewport.width - RAIL_LABEL_MARGIN);
    expect(box.top).toBe(120);
    expect(box.top + box.maxHeight).toBeLessThanOrEqual(viewport.height - RAIL_LABEL_MARGIN);

    // A tiny window shrinks the minimum width rather than overflowing.
    const tiny = railLabelBox(rect(6, 4), { width: 60, height: 40 });
    expect(tiny.left).toBeGreaterThanOrEqual(RAIL_LABEL_MARGIN);
    expect(tiny.left + tiny.maxWidth).toBeLessThanOrEqual(60 - RAIL_LABEL_MARGIN);
    expect(tiny.top).toBe(RAIL_LABEL_MARGIN);
    expect(tiny.top + tiny.maxHeight).toBeLessThanOrEqual(40 - RAIL_LABEL_MARGIN);
  });

  it("R1: moves a label for a square near the bottom up so its full wrapped height stays inside the window", () => {
    const viewport = { height: 600, width: 1024 };
    // A three-line label (~60px) anchored at 560 would run past the 600px window bottom.
    const box = railLabelBox(rect(6, 560), viewport, 60);
    expect(box.top).toBe(viewport.height - RAIL_LABEL_MARGIN - 60);
    expect(box.maxHeight).toBe(60);
    expect(box.top + box.maxHeight).toBe(viewport.height - RAIL_LABEL_MARGIN);

    // Even a name taller than the window is capped to the space between the margins.
    const huge = railLabelBox(rect(6, 560), viewport, 900);
    expect(huge.top).toBe(RAIL_LABEL_MARGIN);
    expect(huge.maxHeight).toBe(viewport.height - RAIL_LABEL_MARGIN * 2);
    expect(huge.top + huge.maxHeight).toBe(viewport.height - RAIL_LABEL_MARGIN);

    // A square near the top keeps its label attached at the square's top.
    const top = railLabelBox(rect(6, 20), viewport, 60);
    expect(top.top).toBe(20);
    expect(top.top + top.maxHeight).toBeLessThanOrEqual(viewport.height - RAIL_LABEL_MARGIN);
  });
});

describe("rail label precedence (R4, A1)", () => {
  it("R4/A1: hover wins over keyboard focus and focus returns when nothing is hovered", () => {
    expect(activeRailLabelId("a", "b")).toBe("a");
    expect(activeRailLabelId(null, "b")).toBe("b");
    expect(activeRailLabelId("a", null)).toBe("a");
    expect(activeRailLabelId(null, null)).toBeNull();
  });
});
