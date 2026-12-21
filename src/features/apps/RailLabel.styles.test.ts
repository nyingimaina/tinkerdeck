// The window's test renderer paints no CSS (vite.config.ts sets test.css false), so the label's
// fixed rectangular surface, wrap rules, reveal animation and reduced-motion guard are checked by
// reading the stylesheet raw (R1, R2, R5).
// @ts-expect-error node:fs is available test-time only
import { readFileSync } from "node:fs";
// @ts-expect-error node:path is available test-time only
import { join } from "node:path";
import { describe, expect, it } from "vitest";

declare const process: { cwd(): string };

const cwd = process.cwd();
const css = readFileSync(join(cwd, "src/features/apps/RailLabel.module.css"), "utf8");

const escapeSelector = (selector: string) => selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const rule = (selector: string): string =>
  new RegExp(`${escapeSelector(selector)}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
const declarationStart = "(?:^|;|\\*/)\\s*";
const declaration = (block: string, property: string): string =>
  new RegExp(`${declarationStart}${property}\\s*:\\s*([^;]+);`).exec(block)?.[1]?.trim() ?? "";

describe("rail label styling (R1, R2, R5)", () => {
  it("R1: is a fixed, raised rectangular panel on the theme tokens, outside the rail", () => {
    const label = rule(".label");
    expect(declaration(label, "position")).toBe("fixed");
    expect(declaration(label, "background")).toBe("var(--panel-2)");
    expect(declaration(label, "color")).toBe("var(--text)");
    expect(declaration(label, "border")).toBe("1px solid var(--border)");
    expect(declaration(label, "box-shadow")).toBe("var(--shadow)");
    expect(declaration(label, "z-index")).toBe("40");
    // Rectangular extension of the square: square left corners, rounded right corners.
    expect(declaration(label, "border-radius")).toBe("0 var(--radius) var(--radius) 0");
    expect(parseInt(declaration(label, "z-index"), 10)).toBeGreaterThanOrEqual(1);
  });

  it("R1: long names wrap inside the window instead of being clipped or ellipsized", () => {
    const label = rule(".label");
    expect(declaration(label, "white-space")).toBe("normal");
    expect(declaration(label, "overflow-wrap")).toBe("anywhere");
    expect(declaration(label, "max-height")).toBe("calc(100vh - 16px)");
    expect(declaration(label, "overflow-y")).toBe("auto");
    expect(declaration(label, "text-overflow")).toBe("");
  });

  it("R2: reveals from the square with a short keyframe that ends fully visible", () => {
    const reveal = rule(".reveal");
    expect(declaration(reveal, "animation")).toMatch(/rail-label-reveal\s+\d+ms\b/);
    const keyframes = /@keyframes\s+rail-label-reveal\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
    const from = /from\s*\{([^}]*)\}/.exec(keyframes)?.[1] ?? "";
    const to = /to\s*\{([^}]*)\}/.exec(keyframes)?.[1] ?? "";
    expect(declaration(from, "opacity")).toBe("0");
    expect(declaration(to, "opacity")).toBe("1");
    expect(declaration(to, "transform")).toBe("translateX(0) scaleX(1)");
    expect(declaration(from, "transform")).not.toBe("");
    // The resting label is never hidden, so the reveal ends readable.
    expect(rule(".label")).not.toMatch(/opacity\s*:\s*0\s*;/);
  });

  it("R2: reduced motion drops the animation but keeps the visible label", () => {
    const reduced = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
    expect(declaration(rule(".label"), "animation")).toBe("");
    expect(reduced).toMatch(/\.label\s*\{[^}]*animation:\s*none/s);
    expect(reduced).not.toMatch(/display:\s*none|visibility:\s*hidden|opacity:\s*0/);
  });

  it("R5: is pointer-transparent so it never steals clicks or extends hover", () => {
    expect(declaration(rule(".label"), "pointer-events")).toBe("none");
  });

  it("R8: pointer events aimed at the label pass through to the content underneath", () => {
    const label = rule(".label");
    expect(declaration(label, "pointer-events")).toBe("none");
    expect(css).not.toMatch(/pointer-events\s*:\s*(auto|all)\b/);
  });
});
