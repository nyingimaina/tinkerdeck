// Vitest runs these files in Node, but the app's browser build has no Node types.
// @ts-expect-error node:fs is available test-time only
import { readFileSync } from "node:fs";
// @ts-expect-error node:path is available test-time only
import { join } from "node:path";
import { describe, expect, it } from "vitest";

declare const process: { cwd(): string };

const cssModule = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const sidebarCss = cssModule("src/features/apps/Sidebar.module.css");
const explorerCss = cssModule("src/features/explorer/ExplorerPanel.module.css");
const actionsCss = cssModule("src/features/explorer/ExplorerActionsMenu.module.css");

const block = (css: string, selector: string): string =>
  [
    ...css.matchAll(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`, "g")),
  ]
    .map((match) => match[1])
    .join(";");
const declaration = (source: string, property: string): string =>
  new RegExp(`(?:^|;|\\s)${property}\\s*:\\s*([^;]+);`).exec(source)?.[1]?.trim() ?? "";

describe("the Files tree's left guide line (R5, A3)", () => {
  it("R5: .filesBody draws no left border and keeps its 18px indent", () => {
    const body = block(sidebarCss, ".filesBody");
    expect(declaration(body, "margin-left")).toBe("18px");
    expect(declaration(body, "border-left")).toBe("");
    expect(body).not.toMatch(/border-left\s*:/);
  });

  it("A3: the style test fails if the removed line returns or the indent changes", () => {
    const body = block(sidebarCss, ".filesBody");
    expect(body).not.toContain("border-left");
    expect(declaration(body, "margin-left")).toBe("18px");
  });
});

describe("the Finder-style Files header (R7, A4)", () => {
  it("R7: the folder name is the primary 12.5px title and the context an 11px muted prefix", () => {
    const folder = block(explorerCss, ".folder");
    expect(declaration(folder, "font-size")).toBe("12.5px");
    expect(declaration(folder, "font-weight")).toBe("500");
    expect(declaration(folder, "color")).toBe("var(--text)");

    const context = block(explorerCss, ".context");
    expect(declaration(context, "font-size")).toBe("11px");
    expect(declaration(context, "color")).toBe("var(--muted)");
  });

  it("A4: the title is no longer the all-caps letter-spaced 11px label", () => {
    const title = block(explorerCss, ".title");
    expect(declaration(title, "text-transform")).not.toBe("uppercase");
    expect(declaration(title, "letter-spacing")).toBe("");
    expect(declaration(title, "font-size")).not.toBe("11px");
    expect(declaration(title, "text-transform")).toBe("");
  });

  it("R7: a long folder name truncates with an ellipsis instead of wrapping under the trigger", () => {
    const folder = block(explorerCss, ".folder");
    expect(declaration(folder, "min-width")).toBe("0");
    expect(declaration(folder, "overflow")).toBe("hidden");
    expect(declaration(folder, "text-overflow")).toBe("ellipsis");
    expect(declaration(folder, "white-space")).toBe("nowrap");
    expect(declaration(block(explorerCss, ".body"), "overflow-x")).toBe("hidden");
  });

  it("R7: the slash between context and folder is softly dimmed", () => {
    const separator = block(explorerCss, ".separator");
    expect(declaration(separator, "color")).toBe("var(--muted)");
    expect(parseFloat(declaration(separator, "opacity"))).toBeLessThan(1);
  });
});

describe("the wrapping toolbar is gone (R6)", () => {
  it("R6: the tree styles no longer define a wrapping action toolbar", () => {
    expect(explorerCss).not.toMatch(/\.toolbar\b/);
  });
});

describe("the ellipsis menu fits the narrowest sidebar (A1)", () => {
  it("A1: the popup is absolutely positioned from the trigger's right edge and stays narrow", () => {
    const popup = block(actionsCss, ".popup");
    expect(declaration(popup, "position")).toBe("absolute");
    expect(declaration(popup, "right")).toBe("0");
    expect(parseFloat(declaration(popup, "min-width"))).toBeLessThanOrEqual(146);
  });
});
