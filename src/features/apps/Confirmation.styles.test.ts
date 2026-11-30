// The window's test renderer paints no CSS (vite.config.ts sets test.css false), so the card,
// action and frost rules are checked by reading the stylesheets raw, the same way
// CommandPalette.styles.test.ts does (R6). A check reads a declaration, so deleting that
// declaration fails the test even though the file still exists.
// @ts-expect-error node:fs is available test-time only
import { readFileSync } from "node:fs";
// @ts-expect-error node:path is available test-time only
import { join } from "node:path";
import { createElement } from "react";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { themeVars } from "../../themes/apply";
import { BUILTIN_THEMES } from "../../themes/builtin";
import { contrast } from "../../themes/colors";
import { Dialog } from "./Dialog";

declare const process: { cwd(): string };

const cwd = process.cwd();
const read = (path: string): string => readFileSync(join(cwd, path), "utf8");
const dialogCss = read("src/features/apps/Dialog.module.css");
const paneCss = read("src/features/apps/SidePane.module.css");

const escapeSelector = (selector: string) => selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const rule = (source: string, selector: string): string =>
  new RegExp(`${escapeSelector(selector)}\\s*\\{([^}]*)\\}`).exec(source)?.[1] ?? "";
// Anchor to a declaration start (block start, after a ";" or after a comment) so "color" does not
// match inside "border-color" and a commented declaration is still found.
const declarationStart = "(?:^|;|\\*/)\\s*";
const declaration = (block: string, property: string): string =>
  new RegExp(`${declarationStart}${property}\\s*:\\s*([^;]+);`).exec(block)?.[1]?.trim() ?? "";
// Every flat rule block (no nested @media/keyframe body), so a theme-scoped override of the overlay
// can be found and judged for the theme it applies to.
const blocks = (source: string): { selector: string; body: string }[] => {
  const found: { selector: string; body: string }[] = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source))) found.push({ selector: match[1], body: match[2] });
  return found;
};
// A rule applies to a theme when it is unscoped, or names that theme via data-theme (the app) or
// data-zest-theme (the side-pane package).
const scopedKinds = (selector: string): string[] =>
  [...selector.matchAll(/\[data-(?:zest-)?theme\s*=\s*["']?([a-z]+)["']?\]/g)].map((m) => m[1]);
const appliesTo = (selector: string, kind: string): boolean => {
  const kinds = scopedKinds(selector);
  return kinds.length === 0 || kinds.includes(kind);
};

const paneSurfaceSelector = '.overlay [class*="ZestResponsiveLayout-module_sidePane__"]';
const reducedMotion = paneCss.slice(paneCss.indexOf("@media (prefers-reduced-motion: reduce)"));

describe("confirmation card (R4, R6)", () => {
  it("R4/R6: the card is a bordered, rounded, raised, padded panel-2 surface", () => {
    const card = rule(dialogCss, ".card");
    expect(declaration(card, "border")).toBe("1px solid var(--border)");
    expect(declaration(card, "border-radius")).toBe("var(--radius)");
    expect(declaration(card, "box-shadow")).toBe("var(--shadow)");
    expect(declaration(card, "background")).toBe("var(--panel-2)");
    expect(declaration(card, "width")).toBe("100%");
    const padding = parseInt(declaration(card, "padding"), 10);
    expect(padding).toBeGreaterThanOrEqual(18);
    expect(padding).toBeLessThanOrEqual(20);
  });

  it("R4: the card surface differs from the pane and stays legible in every built-in theme", () => {
    // The card paints var(--panel-2) while the pane sits on var(--panel), so every shipped theme
    // must keep the two surfaces distinct and the card's text readable on its own surface.
    expect(declaration(rule(dialogCss, ".card"), "background")).toBe("var(--panel-2)");
    for (const theme of BUILTIN_THEMES) {
      const vars = themeVars(theme);
      expect(vars["--panel-2"], `${theme.id}: card panel-2 must differ from pane panel`).not.toBe(vars["--panel"]);
      expect(contrast(vars["--text"], vars["--panel-2"]), `${theme.id}: --text on --panel-2`).toBeGreaterThanOrEqual(7);
      expect(contrast(vars["--muted"], vars["--panel-2"]), `${theme.id}: --muted on --panel-2`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("R4: a long message wraps inside the frame and a narrow pane keeps the padding and the full-width confirm", () => {
    const card = rule(dialogCss, ".card");
    const body = rule(dialogCss, ".body");
    const confirm = rule(dialogCss, ".actions > .btn:first-child:not(:last-child)");
    // The card can shrink with the pane (min-width: 0) and wraps long words instead of overflowing.
    expect(declaration(card, "min-width")).toBe("0");
    expect(declaration(card, "overflow-wrap")).toBe("anywhere");
    expect(declaration(body, "overflow-wrap")).toBe("anywhere");
    // The full-width confirm is sized inside the card's content box, so the padding never crushes it.
    expect(declaration(confirm, "width")).toBe("100%");
    expect(declaration(card, "padding")).not.toBe("");
  });

  it("R4: the raised card is opt-in, so a plain dialog keeps the flat pane", () => {
    const props = {
      title: "Help",
      children: "Some help text.",
      actions: [{ label: "Close", onClick: () => {} }],
    };
    const { rerender } = render(createElement(Dialog, props));
    const flat = document.querySelector('[role="dialog"]');
    expect(flat?.className).not.toContain("card");
    rerender(createElement(Dialog, { ...props, card: true }));
    expect(document.querySelector('[role="dialog"]')?.className).toContain("card");
  });
});

describe("confirmation actions (R6)", () => {
  it("R6: the confirm action is full width and at least 44px tall", () => {
    const confirm = rule(dialogCss, ".actions > .btn:first-child:not(:last-child)");
    expect(declaration(confirm, "width")).toBe("100%");
    expect(declaration(confirm, "min-height")).toBe("44px");
  });

  it("R6: a destructive confirm is a solid danger fill with a readable foreground", () => {
    const danger = rule(dialogCss, ".danger");
    expect(declaration(danger, "background")).toBe("var(--red)");
    expect(declaration(danger, "border-color")).toBe("var(--red)");
    expect(declaration(danger, "color")).toBe("var(--on-danger)");
    expect(danger).not.toContain("color-mix");
  });

  it("R6: the dismiss action is plain, with no border and a transparent background", () => {
    const plain = rule(dialogCss, ".plain");
    expect(declaration(plain, "border")).toBe("0");
    expect(declaration(plain, "background")).toBe("transparent");
    expect(declaration(plain, "color")).toBe("var(--muted)");
  });
});

describe("shared overlay frost (R5, R6)", () => {
  it("R6: the shared overlay carries a webkit-prefixed backdrop blur", () => {
    const overlay = rule(paneCss, ".overlay");
    expect(declaration(overlay, "-webkit-backdrop-filter")).toBe("blur(3px)");
    expect(declaration(overlay, "backdrop-filter")).toBe("blur(3px)");
  });

  it("R5/R6: the overlay adds no second tint and still swallows clicks aimed behind it", () => {
    const overlay = rule(paneCss, ".overlay");
    // The dim comes from the package's own overlay, so no background/background-color is added.
    expect(declaration(overlay, "background")).toBe("");
    expect(declaration(overlay, "background-color")).toBe("");
    // A full-window, click-catching host: no pointer-events escape hatch.
    expect(declaration(overlay, "position")).toBe("fixed");
    expect(declaration(overlay, "inset")).toBe("0");
    expect(declaration(overlay, "z-index")).toBe("50");
    expect(declaration(overlay, "pointer-events")).toBe("");
  });

  it("R5: the frosted dim stays legible in both light and dark themes", () => {
    // R5 acceptance 4: in either theme the app adds no second tint, and nothing theme-scoped may
    // remove or strengthen the blur. That leaves the package's own theme-appropriate dim plus this
    // 3px frost as the whole composite, so it is never murkier than the built window (R5).
    const overlayRules = blocks(paneCss).filter((b) => b.selector.includes(".overlay"));
    expect(overlayRules.length).toBeGreaterThan(0);
    for (const kind of ["light", "dark"]) {
      const themed = overlayRules.filter((b) => appliesTo(b.selector, kind));
      expect(themed.length, `${kind}: a rule must frost the overlay`).toBeGreaterThan(0);
      for (const b of themed) {
        expect(declaration(b.body, "background"), `${kind}: ${b.selector}`).toBe("");
        expect(declaration(b.body, "background-color"), `${kind}: ${b.selector}`).toBe("");
        const blur = declaration(b.body, "backdrop-filter");
        if (blur) expect(blur, `${kind}: ${b.selector}`).toBe("blur(3px)");
        const webkit = declaration(b.body, "-webkit-backdrop-filter");
        if (webkit) expect(webkit, `${kind}: ${b.selector}`).toBe("blur(3px)");
      }
    }
    // The theme-agnostic base rule carries the frost for every theme.
    expect(declaration(rule(paneCss, ".overlay"), "backdrop-filter")).toBe("blur(3px)");
  });

  it("R5: the frost sits on the shared overlay, not the pane, so the pane and card stay sharp", () => {
    expect(rule(paneCss, ".overlay")).toContain("backdrop-filter");
    const surface = rule(paneCss, paneSurfaceSelector);
    expect(surface).not.toContain("backdrop-filter");
    expect(surface).not.toContain("filter");
  });

  it("R5: the frosted overlay is mounted with the confirmation and removed with it", () => {
    const { unmount } = render(
      createElement(Dialog, {
        title: "Quit?",
        children: "A terminal is running.",
        actions: [
          { label: "Quit", onClick: () => {} },
          { label: "Cancel", onClick: () => {} },
        ],
      }),
    );
    const layout = document.querySelector('[class*="ZestResponsiveLayout-module_container"]');
    expect(layout?.parentElement?.className).toContain("overlay");
    unmount();
    expect(document.querySelector('[class*="ZestResponsiveLayout-module_container"]')).toBeNull();
  });
});

describe("pane arrival animation (R6)", () => {
  it("R6: the arrival is declared at 140ms on the pane selector", () => {
    const frames = /@keyframes\s+sidePaneArrival\s*\{([\s\S]*?)\n\}/.exec(paneCss)?.[1] ?? "";
    expect(frames).toContain("translateX(24px)");
    const surface = rule(paneCss, paneSurfaceSelector);
    expect(declaration(surface, "animation")).toBe("sidePaneArrival 140ms ease-out");
  });

  it("R6: a reduced-motion block turns the arrival off", () => {
    expect(paneCss).toContain("@media (prefers-reduced-motion: reduce)");
    expect(declaration(rule(reducedMotion, paneSurfaceSelector), "animation")).toBe("none");
  });
});
