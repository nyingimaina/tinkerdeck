// The window's test renderer paints no CSS (vite.config.ts sets test.css false), so the close
// control's geometry, warm pill, red hover, one short pop and reduced-motion guard are checked by
// reading the stylesheets raw (R2).
// @ts-expect-error node:fs is available test-time only
import { readFileSync } from "node:fs";
// @ts-expect-error node:path is available test-time only
import { join } from "node:path";
import { describe, expect, it } from "vitest";

declare const process: { cwd(): string };

const cwd = process.cwd();
const closeCss = readFileSync(join(cwd, "src/features/terminals/TabCloseButton.module.css"), "utf8");
const sideListCss = readFileSync(join(cwd, "src/features/terminals/ConsoleNav.module.css"), "utf8");

const escapeSelector = (selector: string) => selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const rule = (selector: string, source = closeCss): string =>
  new RegExp(`${escapeSelector(selector)}\\s*\\{([^}]*)\\}`).exec(source)?.[1] ?? "";
const declarationStart = "(?:^|;|\\*/)\\s*";
const declaration = (block: string, property: string): string =>
  new RegExp(`${declarationStart}${property}\\s*:\\s*([^;]+);`).exec(block)?.[1]?.trim() ?? "";

describe("tab close control look and motion (R2)", () => {
  it("R2: the control is a fixed flex-centred box with a soft warm pill at rest", () => {
    const close = rule(".close");
    expect(declaration(close, "display")).toBe("inline-flex");
    expect(declaration(close, "align-items")).toBe("center");
    expect(declaration(close, "justify-content")).toBe("center");
    expect(declaration(close, "width")).toBe("20px");
    expect(declaration(close, "height")).toBe("20px");
    expect(declaration(close, "border-radius")).toContain("999");
    expect(declaration(close, "background")).toContain("var(--amber)");
    expect(declaration(close, "background")).toContain("var(--panel-2)");
  });

  it("R2: hover warms the pill, turns the drawn X red with --red and plays one short pop", () => {
    const hover = rule(".close:hover");
    expect(declaration(hover, "background")).toContain("var(--amber)");
    expect(declaration(hover, "background")).toContain("var(--hover)");
    expect(declaration(hover, "color")).toBe("var(--red)");

    const pop = rule(".close:hover .glyph");
    expect(declaration(pop, "animation")).toContain("pop");
    expect(declaration(pop, "animation")).toContain("140ms");
    const keyframes = /@keyframes\s+pop\s*\{([\s\S]*?)\n\}/.exec(closeCss)?.[1] ?? "";
    expect(keyframes).toContain("transform: scale(");
    expect(keyframes).toContain("opacity:");
    const scales = [...keyframes.matchAll(/scale\(([^)]+)\)/g)].map((m) => parseFloat(m[1] ?? ""));
    expect(Math.max(...scales)).toBeGreaterThan(1);
    expect(Math.max(...scales)).toBeLessThanOrEqual(1.25);
  });

  it("R2: resting state has no animation, no red and only the soft warm pill; reduced motion keeps colour but drops motion", () => {
    const close = rule(".close");
    expect(declaration(close, "color")).toBe("var(--muted)");
    const glyph = rule(".glyph");
    expect(declaration(glyph, "animation")).toBe("");
    const reduced = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\n\}/.exec(closeCss)?.[1] ?? "";
    expect(reduced).toContain("animation: none");
    expect(reduced).toContain("transition: none");
    expect(reduced).not.toContain("color: transparent");
  });

  it("R2: the side-list X keeps its own styling untouched", () => {
    const sideClose = rule(".close", sideListCss);
    expect(declaration(sideClose, "width")).toBe("22px");
    expect(declaration(sideClose, "height")).toBe("22px");
    expect(declaration(sideClose, "border-radius")).toBe("6px");
    expect(declaration(rule(".close:hover:not(:disabled)", sideListCss), "color")).toBe("var(--red)");
  });
});
