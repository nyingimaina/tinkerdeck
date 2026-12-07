// The window's test renderer paints no CSS (vite.config.ts sets test.css false), so the completion
// card's click-through surface, its clickable close control and its clipping are checked by reading
// the stylesheet raw, the same way Confirmation.styles.test.ts does (R2, R3, R4).
// @ts-expect-error node:fs is available test-time only
import { readFileSync } from "node:fs";
// @ts-expect-error node:path is available test-time only
import { join } from "node:path";
import { describe, expect, it } from "vitest";

declare const process: { cwd(): string };

const cwd = process.cwd();
const css = readFileSync(join(cwd, "src/features/terminals/ConsoleCompletion.module.css"), "utf8");

const escapeSelector = (selector: string) => selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const rule = (selector: string): string =>
  new RegExp(`${escapeSelector(selector)}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
const declarationStart = "(?:^|;|\\*/)\\s*";
const declaration = (block: string, property: string): string =>
  new RegExp(`${declarationStart}${property}\\s*:\\s*([^;]+);`).exec(block)?.[1]?.trim() ?? "";

describe("completion card surface (R3)", () => {
  it("R3: the card surface is click-through so typing, scrolling and selection reach the terminal", () => {
    const card = rule(".completion");
    expect(declaration(card, "pointer-events")).toBe("none");
  });

  it("R3: the card stays confined to a small bounded area over the terminal", () => {
    const card = rule(".completion");
    expect(declaration(card, "position")).toBe("absolute");
    expect(declaration(card, "max-width")).not.toBe("");
  });
});

describe("completion close control (R2)", () => {
  it("R2: only the close control opts back into pointer events", () => {
    expect(declaration(rule(".close"), "pointer-events")).toBe("auto");
  });

  it("R2: the close control is reachable with the keyboard and shows a focus ring", () => {
    const focus = rule(".close:focus-visible");
    expect(declaration(focus, "outline")).not.toBe("");
    expect(declaration(focus, "outline-offset")).not.toBe("");
  });

  it("R2: the close control has a small but comfortable hit area", () => {
    const close = rule(".close");
    expect(parseInt(declaration(close, "min-width"), 10)).toBeGreaterThanOrEqual(20);
    expect(parseInt(declaration(close, "min-height"), 10)).toBeGreaterThanOrEqual(20);
  });
});

describe("completion results stay bounded (R4)", () => {
  it("R4: the results list is height-bounded and clips instead of growing over the terminal", () => {
    const reports = rule(".reports");
    expect(declaration(reports, "max-height")).not.toBe("");
    expect(declaration(reports, "overflow")).toBe("hidden");
  });

  it("R4: a very long result is clipped inside the card rather than widening it", () => {
    const verdict = rule(".verdict");
    expect(declaration(verdict, "overflow")).toBe("hidden");
    expect(declaration(verdict, "text-overflow")).toBe("ellipsis");
    expect(declaration(verdict, "white-space")).toBe("nowrap");
  });
});
