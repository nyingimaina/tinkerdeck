import { describe, expect, it } from "vitest";
import { APP_SHORTCUTS, isAppShortcut, matchShortcut, shortcutKeys, type KeyEventLike } from "./shortcuts";

const key = (k: string, mods: Partial<Omit<KeyEventLike, "key">> = {}): KeyEventLike => ({
  key: k,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  ...mods,
});

describe("app shortcut registry", () => {
  it("R6: maps Ctrl+B, F5, Ctrl+Shift+P and Ctrl+Alt+T to their actions", () => {
    expect(matchShortcut(key("b", { ctrlKey: true }))).toBe("toggleSidebar");
    expect(matchShortcut(key("F5"))).toBe("toggleApp");
    expect(matchShortcut(key("P", { ctrlKey: true, shiftKey: true }))).toBe("commandPalette");
    expect(matchShortcut(key("t", { ctrlKey: true, altKey: true }))).toBe("toggleTheme");
  });

  it("R6: F5 is the app toggle and refresh has no key at all", () => {
    expect(APP_SHORTCUTS.map((s) => [s.id, s.keys])).toEqual([
      ["toggleSidebar", "Ctrl+B"],
      ["toggleApp", "F5"],
      ["commandPalette", "Ctrl+Shift+P"],
      ["toggleTheme", "Ctrl+Alt+T"],
      ["toggleZen", "Ctrl+Alt+Z"],
      ["newTab", "Ctrl+T"],
      ["quickOpen", "Ctrl+P"],
      ["workspaceSearch", "Ctrl+Shift+F"],
    ]);
    expect(shortcutKeys("commandPalette")).toBe("Ctrl+Shift+P");
  });

  it("R2: maps Ctrl+Alt+Z to the zen toggle and leaves the six existing shortcuts unchanged", () => {
    expect(matchShortcut(key("z", { ctrlKey: true, altKey: true }))).toBe("toggleZen");
    expect(matchShortcut(key("Z", { ctrlKey: true, altKey: true }))).toBe("toggleZen");
    expect(shortcutKeys("toggleZen")).toBe("Ctrl+Alt+Z");
    expect(isAppShortcut(key("z", { ctrlKey: true, altKey: true }))).toBe(true);
    expect(matchShortcut(key("b", { ctrlKey: true }))).toBe("toggleSidebar");
    expect(matchShortcut(key("F5"))).toBe("toggleApp");
    expect(matchShortcut(key("p", { ctrlKey: true, shiftKey: true }))).toBe("commandPalette");
    expect(matchShortcut(key("t", { ctrlKey: true, altKey: true }))).toBe("toggleTheme");
    expect(matchShortcut(key("p", { ctrlKey: true }))).toBe("quickOpen");
    expect(matchShortcut(key("f", { ctrlKey: true, shiftKey: true }))).toBe("workspaceSearch");
  });

  it("R2: near misses such as Ctrl+Z, Ctrl+Shift+Z or Ctrl+Alt+Shift+Z are not the zen toggle", () => {
    expect(matchShortcut(key("z", { ctrlKey: true }))).toBeNull();
    expect(matchShortcut(key("z", { ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(matchShortcut(key("z", { ctrlKey: true, altKey: true, shiftKey: true }))).toBeNull();
    expect(matchShortcut(key("z"))).toBeNull();
    expect(isAppShortcut(key("z", { ctrlKey: true }))).toBe(false);
  });

  it("R5: Ctrl+Shift+E is no longer an app shortcut and every other shortcut is unchanged", () => {
    expect(matchShortcut(key("e", { ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(isAppShortcut(key("e", { ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(APP_SHORTCUTS).toHaveLength(8);
    // No existing shortcut moves, and a near miss is not claimed.
    expect(matchShortcut(key("b", { ctrlKey: true }))).toBe("toggleSidebar");
    expect(matchShortcut(key("F5"))).toBe("toggleApp");
    expect(matchShortcut(key("p", { ctrlKey: true, shiftKey: true }))).toBe("commandPalette");
    expect(matchShortcut(key("t", { ctrlKey: true, altKey: true }))).toBe("toggleTheme");
    expect(matchShortcut(key("e", { ctrlKey: true }))).toBeNull();
    expect(matchShortcut(key("e", { ctrlKey: true, shiftKey: true, altKey: true }))).toBeNull();
    expect(matchShortcut(key("e", { shiftKey: true }))).toBeNull();
  });

  it("R6: every modifier combination of F5 still means the app toggle, never refresh", () => {
    for (const e of [
      key("F5"),
      key("F5", { shiftKey: true }),
      key("F5", { ctrlKey: true }),
      key("F5", { altKey: true }),
      key("F5", { ctrlKey: true, shiftKey: true, altKey: true }),
    ]) {
      expect(matchShortcut(e)).toBe("toggleApp");
    }
  });

  it("A3: forwards exactly the app shortcuts and leaves shell keys alone", () => {
    for (const e of [
      key("b", { ctrlKey: true }),
      key("F5"),
      key("p", { ctrlKey: true, shiftKey: true }),
      key("t", { ctrlKey: true, altKey: true }),
    ]) {
      expect(isAppShortcut(e)).toBe(true);
    }

    for (const e of [
      key("e", { ctrlKey: true, shiftKey: true }),
      key("b"),
      key("c", { ctrlKey: true }),
      key("c", { ctrlKey: true, shiftKey: true }),
      key("v", { ctrlKey: true }),
      key("b", { ctrlKey: true, shiftKey: true }),
      key("s", { ctrlKey: true }),
      key("o", { ctrlKey: true }),
      key("w", { ctrlKey: true }),
    ]) {
      expect(isAppShortcut(e)).toBe(false);
    }
  });

  it("R4: registers quick open as Ctrl+P and content search as Ctrl+Shift+F", () => {
    expect(shortcutKeys("quickOpen")).toBe("Ctrl+P");
    expect(shortcutKeys("workspaceSearch")).toBe("Ctrl+Shift+F");
    expect(matchShortcut(key("p", { ctrlKey: true }))).toBe("quickOpen");
    expect(matchShortcut(key("P", { ctrlKey: true }))).toBe("quickOpen");
    expect(matchShortcut(key("f", { ctrlKey: true, shiftKey: true }))).toBe("workspaceSearch");
    expect(isAppShortcut(key("p", { ctrlKey: true }))).toBe(true);
    expect(isAppShortcut(key("f", { ctrlKey: true, shiftKey: true }))).toBe(true);
  });

  it("R4: a near miss such as Ctrl+Alt+P or Ctrl+Shift+P is not quick open", () => {
    expect(matchShortcut(key("p", { ctrlKey: true, altKey: true }))).toBeNull();
    expect(matchShortcut(key("p", { ctrlKey: true, shiftKey: true }))).toBe("commandPalette");
    expect(matchShortcut(key("p", { ctrlKey: true, shiftKey: true, altKey: true }))).toBeNull();
    expect(matchShortcut(key("f", { ctrlKey: true }))).toBeNull();
    expect(matchShortcut(key("f", { ctrlKey: true, shiftKey: true, altKey: true }))).toBeNull();
    expect(matchShortcut(key("f", { shiftKey: true }))).toBeNull();
  });

  it("R4: does not claim the editor's Ctrl+O or a near-miss theme chord", () => {
    expect(matchShortcut(key("o", { ctrlKey: true }))).toBeNull();
    expect(matchShortcut(key("t", { ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(APP_SHORTCUTS.find((s) => s.id === "toggleSidebar")?.keys).toBe("Ctrl+B");
    expect(APP_SHORTCUTS.find((s) => s.id === "commandPalette")?.keys).toBe("Ctrl+Shift+P");
    expect(APP_SHORTCUTS.find((s) => s.id === "toggleTheme")?.keys).toBe("Ctrl+Alt+T");
  });

  it("R8: registers Ctrl+T as the new-tab chooser and leaves near misses and the editor keys alone", () => {
    expect(shortcutKeys("newTab")).toBe("Ctrl+T");
    expect(matchShortcut(key("t", { ctrlKey: true }))).toBe("newTab");
    expect(matchShortcut(key("T", { ctrlKey: true }))).toBe("newTab");
    expect(isAppShortcut(key("t", { ctrlKey: true }))).toBe(true);
    // Ctrl+Alt+T still switches the theme; the other modifier combinations stay with the shell.
    expect(matchShortcut(key("t", { ctrlKey: true, altKey: true }))).toBe("toggleTheme");
    for (const e of [
      key("t"),
      key("t", { ctrlKey: true, shiftKey: true }),
      key("t", { ctrlKey: true, altKey: true, shiftKey: true }),
      key("s", { ctrlKey: true }),
      key("n", { ctrlKey: true }),
      key("o", { ctrlKey: true }),
      key("w", { ctrlKey: true }),
    ]) {
      expect(matchShortcut(e)).not.toBe("newTab");
    }
  });
});
