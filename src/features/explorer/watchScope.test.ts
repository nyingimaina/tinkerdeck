import { describe, expect, it } from "vitest";
import type { ExplorerEntry, ExplorerListing } from "../../api/explorer";
import { HIDDEN_NAMES, watchKey, watchPathsFor, type WatchScopeLevel } from "./watchScope";

const folder = (name: string, dir: string): ExplorerEntry => ({
  name,
  path: `${dir}\\${name}`,
  isDir: true,
  locked: false,
});
const file = (name: string, dir: string): ExplorerEntry => ({
  name,
  path: `${dir}\\${name}`,
  isDir: false,
  locked: false,
});
const listing = (path: string, entries: ExplorerEntry[] = []): ExplorerListing => ({
  path,
  entries,
  total: entries.length,
  truncated: false,
  locked: false,
});
const level = (path: string, entries: ExplorerEntry[] = []): WatchScopeLevel => ({
  listing: listing(path, entries),
});

describe("watchScope", () => {
  it("R2 includes the root and every visibly expanded folder, nested through the shown chain", () => {
    const root = "C:\\proj";
    const levels: Record<string, WatchScopeLevel> = {
      [root]: level(root, [folder("src", root), folder("docs", root)]),
      "C:\\proj\\src": level("C:\\proj\\src", [folder("inner", "C:\\proj\\src")]),
      "C:\\proj\\src\\inner": level("C:\\proj\\src\\inner", [folder("leaf", "C:\\proj\\src\\inner")]),
    };
    const expanded = {
      "C:\\proj\\src": true,
      "C:\\proj\\src\\inner": true,
      "C:\\proj\\src\\inner\\leaf": true,
      "C:\\proj\\docs\\stale": true,
    };

    expect(
      watchPathsFor({
        root,
        atDrives: false,
        showHidden: false,
        rootListing: levels[root].listing,
        levels,
        expanded,
      }),
    ).toEqual([
      "C:\\proj",
      "C:\\proj\\src",
      "C:\\proj\\src\\inner",
      "C:\\proj\\src\\inner\\leaf",
    ]);
  });

  it("R2 a folder inside a collapsed ancestor is not watched even when its expanded flag is set", () => {
    const root = "C:\\proj";
    const levels = {
      [root]: level(root, [folder("src", root)]),
      "C:\\proj\\src": level("C:\\proj\\src", [folder("inner", "C:\\proj\\src")]),
    };
    expect(
      watchPathsFor({
        root,
        atDrives: false,
        showHidden: false,
        rootListing: levels[root].listing,
        levels,
        expanded: { "C:\\proj\\src\\inner": true },
      }),
    ).toEqual([root]);
  });

  it("R3/R8 filters hidden names and their subtrees while Show hidden is off and includes them when on", () => {
    const root = "C:\\proj";
    const levels = {
      [root]: level(root, [folder("node_modules", root), folder("src", root)]),
      "C:\\proj\\node_modules": level("C:\\proj\\node_modules", [folder("target", "C:\\proj\\node_modules")]),
      "C:\\proj\\src": level("C:\\proj\\src", []),
    };
    const expanded = {
      "C:\\proj\\node_modules": true,
      "C:\\proj\\node_modules\\target": true,
      "C:\\proj\\src": true,
    };
    const base = {
      root,
      atDrives: false,
      rootListing: levels[root].listing,
      levels,
      expanded,
    };
    expect(HIDDEN_NAMES).toContain("node_modules");
    expect(watchPathsFor({ ...base, showHidden: false })).toEqual([root, "C:\\proj\\src"]);
    expect(watchPathsFor({ ...base, showHidden: true })).toEqual([
      root,
      "C:\\proj\\node_modules",
      "C:\\proj\\node_modules\\target",
      "C:\\proj\\src",
    ]);
  });

  it("R2 watches no folder while the drive list is shown or when no root applies", () => {
    const root = "C:\\proj";
    const rootListing = listing(root, [folder("src", root)]);
    expect(
      watchPathsFor({
        root,
        atDrives: true,
        showHidden: false,
        rootListing,
        levels: {},
        expanded: { "C:\\proj\\src": true },
      }),
    ).toEqual([]);
    expect(
      watchPathsFor({
        root: null,
        atDrives: false,
        showHidden: false,
        rootListing: null,
        levels: {},
        expanded: { "C:\\proj\\src": true },
      }),
    ).toEqual([]);
  });

  it("R2 watches every shown folder with no fixed count cap and no duplicates", () => {
    const root = "C:\\proj";
    const entries: ExplorerEntry[] = [];
    const expanded: Record<string, boolean> = {};
    for (let i = 0; i < 250; i += 1) {
      const name = `f${i}`;
      entries.push(folder(name, root));
      expanded[`C:\\proj\\${name}`] = true;
    }
    // A stale differently-cased duplicate flag for one shown folder must not add it twice.
    expanded["c:/PROJ/F0/"] = true;
    const paths = watchPathsFor({
      root,
      atDrives: false,
      showHidden: false,
      rootListing: listing(root, entries),
      levels: {},
      expanded,
    });
    expect(paths).toHaveLength(251);
    expect(paths[0]).toBe(root);
    expect(paths).toContain("C:\\proj\\f249");
  });

  it("R1 ignores files and rows from an old root when computing the shown watch set", () => {
    const root = "C:\\new";
    const levels = {
      [root]: level(root, [folder("src", root), file("a.txt", root)]),
    };
    const paths = watchPathsFor({
      root,
      atDrives: false,
      showHidden: false,
      rootListing: levels[root].listing,
      levels,
      expanded: { "C:\\old\\src": true, "C:\\new\\src": true },
    });
    expect(paths).toEqual([root, "C:\\new\\src"]);
    expect(watchKey("C:/New/SRC/")).toBe(watchKey("c:\\new\\src"));
  });
});
