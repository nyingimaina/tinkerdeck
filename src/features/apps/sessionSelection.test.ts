import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isKnownWorkspaceTabId,
  parseSessionTabs,
  parseSessionView,
  readSessionSelection,
  readSessionTabs,
  readSessionView,
  readSessionWorkspace,
  resolveSessionView,
  resolveWorkspaceId,
  resolveWorkspaceTab,
  sessionRestoreNeedsEditor,
  SESSION_TABS_KEY,
  SESSION_VIEW_KEY,
  SESSION_WORKSPACE_KEY,
  withWorkspaceTab,
  withoutWorkspaceTab,
  writeSessionTabs,
  writeSessionView,
  writeSessionWorkspace,
} from "./sessionSelection";

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("session selection storage (R1, R2, R3)", () => {
  it("R1: reads and writes the selected workspace, falling back to null when missing or unreadable", () => {
    expect(readSessionWorkspace()).toBeNull();
    writeSessionWorkspace("a2");
    expect(localStorage.getItem(SESSION_WORKSPACE_KEY)).toBe("a2");
    expect(readSessionWorkspace()).toBe("a2");
    localStorage.setItem(SESSION_WORKSPACE_KEY, "");
    expect(readSessionWorkspace()).toBeNull();

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readSessionWorkspace()).toBeNull();
  });

  it("R1: keeps writes working for the session when storage refuses them", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(() => writeSessionWorkspace("a1")).not.toThrow();
    expect(() => writeSessionView("app")).not.toThrow();
    expect(() => writeSessionTabs({ a1: "t1" })).not.toThrow();
  });

  it("R2: accepts only known views and treats malformed saved views as absent", () => {
    expect(parseSessionView("home")).toBe("home");
    expect(parseSessionView("app")).toBe("app");
    expect(parseSessionView("editor")).toBe("editor");
    expect(parseSessionView("settings")).toBeNull();
    expect(parseSessionView(null)).toBeNull();
    expect(parseSessionView("")).toBeNull();

    writeSessionView("editor");
    expect(localStorage.getItem(SESSION_VIEW_KEY)).toBe("editor");
    expect(readSessionView()).toBe("editor");
  });

  it("R3: parses only non-empty string tab entries and ignores malformed maps", () => {
    expect(parseSessionTabs(null)).toEqual({});
    expect(parseSessionTabs("not json")).toEqual({});
    expect(parseSessionTabs("[]")).toEqual({});
    expect(parseSessionTabs('"str"')).toEqual({});
    expect(parseSessionTabs('{"a1":"t1","a2":5,"a3":"","": "t4","a4":null}')).toEqual({ a1: "t1" });

    writeSessionTabs({ a1: "t2", a2: "console-a2" });
    expect(JSON.parse(localStorage.getItem(SESSION_TABS_KEY) ?? "null")).toEqual({
      a1: "t2",
      a2: "console-a2",
    });
    expect(readSessionTabs()).toEqual({ a1: "t2", a2: "console-a2" });

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readSessionSelection()).toEqual({ view: null, workspaceId: null, tabs: {} });
  });

  it("R3: updates one workspace's entry while preserving every other entry", () => {
    const before = { a1: "t2", a2: "console-a2" };
    expect(withWorkspaceTab(before, "a1", "t2")).toBe(before);
    expect(withWorkspaceTab(before, "a3", "t3")).toEqual({ a1: "t2", a2: "console-a2", a3: "t3" });
    expect(withWorkspaceTab(before, "a1", "t1")).toEqual({ a1: "t1", a2: "console-a2" });
    expect(before).toEqual({ a1: "t2", a2: "console-a2" });

    expect(withoutWorkspaceTab(before, "gone")).toBe(before);
    expect(withoutWorkspaceTab(before, "a1")).toEqual({ a2: "console-a2" });
    expect(before).toEqual({ a1: "t2", a2: "console-a2" });
  });
});

describe("session selection resolution (R1, R2, R3)", () => {
  const apps = [{ id: "a1" }, { id: "a2" }];

  it("R1: restores the saved workspace when present and otherwise the first configured one", () => {
    expect(resolveWorkspaceId(apps, "a2")).toBe("a2");
    expect(resolveWorkspaceId(apps, "gone")).toBe("a1");
    expect(resolveWorkspaceId(apps, null)).toBe("a1");
    expect(resolveWorkspaceId([], "a1")).toBeNull();
  });

  it("R2: restores the saved view only when it can still be shown, else Home", () => {
    expect(resolveSessionView({ savedView: "home", apps, savedWorkspaceId: "a2", hasUnownedEditorTab: true })).toBe(
      "home",
    );
    expect(resolveSessionView({ savedView: "app", apps, savedWorkspaceId: "a2", hasUnownedEditorTab: false })).toBe(
      "app",
    );
    expect(resolveSessionView({ savedView: "app", apps, savedWorkspaceId: "gone", hasUnownedEditorTab: true })).toBe(
      "home",
    );
    expect(resolveSessionView({ savedView: "app", apps, savedWorkspaceId: null, hasUnownedEditorTab: true })).toBe(
      "home",
    );
    expect(resolveSessionView({ savedView: "editor", apps, savedWorkspaceId: "a1", hasUnownedEditorTab: true })).toBe(
      "editor",
    );
    expect(resolveSessionView({ savedView: "editor", apps, savedWorkspaceId: "a1", hasUnownedEditorTab: false })).toBe(
      "home",
    );
    expect(resolveSessionView({ savedView: null, apps, savedWorkspaceId: "a1", hasUnownedEditorTab: true })).toBe(
      "home",
    );
    expect(
      resolveSessionView({ savedView: "editor", apps: [], savedWorkspaceId: "a1", hasUnownedEditorTab: true }),
    ).toBe("editor");
    expect(
      resolveSessionView({ savedView: "app", apps: [], savedWorkspaceId: "a1", hasUnownedEditorTab: true }),
    ).toBe("home");
  });

  it("R3: restores a saved tab only when it belongs to this workspace and still exists", () => {
    const base = {
      workspaceId: "a1",
      terminalIds: ["t1", "t2"],
      editorTabIds: ["e1"],
    };
    expect(resolveWorkspaceTab("t2", base)).toBe("t2");
    expect(resolveWorkspaceTab("console-a1", base)).toBe("console-a1");
    expect(resolveWorkspaceTab("browser:a1", base)).toBe("browser:a1");
    expect(resolveWorkspaceTab("git:a1", base)).toBe("git:a1");
    expect(resolveWorkspaceTab("e1", base)).toBe("e1");

    expect(resolveWorkspaceTab("gone", base)).toBe("t1");
    expect(resolveWorkspaceTab("console-a2", base)).toBe("t1");
    expect(resolveWorkspaceTab("browser:a2", base)).toBe("t1");
    expect(resolveWorkspaceTab("git:a2", base)).toBe("t1");
    expect(resolveWorkspaceTab("e2", base)).toBe("t1");
    expect(resolveWorkspaceTab(null, base)).toBe("t1");
  });

  it("R3: skips hidden terminals and falls back to the workspace default, or no tab for a zero-terminal workspace", () => {
    const base = { workspaceId: "a1", terminalIds: ["t1", "t2"] };
    expect(resolveWorkspaceTab("t1", { ...base, hiddenTerminalIds: ["t1"] })).toBe("t2");
    expect(resolveWorkspaceTab("t2", { ...base, hiddenTerminalIds: ["t2"] })).toBe("t1");
    expect(resolveWorkspaceTab("gone", { ...base, hiddenTerminalIds: ["t1"] })).toBe("t2");
    expect(resolveWorkspaceTab("console-a1", { ...base, consoleOpen: false })).toBe("t1");
    expect(resolveWorkspaceTab("browser:a1", { ...base, browserOpen: false })).toBe("t1");
    expect(resolveWorkspaceTab("git:a1", { ...base, gitOpen: false })).toBe("t1");
    expect(resolveWorkspaceTab("gone", { workspaceId: "a1", terminalIds: [] })).toBeNull();
    expect(resolveWorkspaceTab("browser:a1", { workspaceId: "a1", terminalIds: [] })).toBe("browser:a1");
    expect(resolveWorkspaceTab(null, { workspaceId: "a1", terminalIds: [], consoleOpen: false, browserOpen: false, gitOpen: false })).toBeNull();
  });

  it("R15: a saved tab that is now Show in FAB is skipped and falls back to the first Show In Tab terminal", () => {
    const base = {
      workspaceId: "a1",
      terminalIds: ["t1", "t2", "t3"],
      hiddenTerminalIds: ["t1"],
      editorTabIds: [],
      consoleOpen: false,
      browserOpen: false,
      gitOpen: false,
    };
    expect(resolveWorkspaceTab("t1", base)).toBe("t2");
    expect(resolveWorkspaceTab("t1", { ...base, hiddenTerminalIds: ["t1", "t2"] })).toBe("t3");
    expect(
      resolveWorkspaceTab("t1", { ...base, hiddenTerminalIds: ["t1", "t2", "t3"] }),
    ).toBeNull();
  });

  it("R2, R3: asks for the editor's open list only when the saved view or tab needs it", () => {
    const valid = { savedWorkspaceId: "a2", savedTabId: null, workspaceId: "a2", terminalIds: ["t1", "t2"] };
    expect(sessionRestoreNeedsEditor({ savedView: "editor", apps, ...valid })).toBe(true);
    expect(sessionRestoreNeedsEditor({ savedView: "home", apps, ...valid })).toBe(false);
    expect(sessionRestoreNeedsEditor({ savedView: null, apps, ...valid })).toBe(false);
    expect(sessionRestoreNeedsEditor({ savedView: "app", apps, ...valid })).toBe(false);
    expect(sessionRestoreNeedsEditor({ savedView: "app", apps, ...valid, savedTabId: "t2" })).toBe(false);
    expect(sessionRestoreNeedsEditor({ savedView: "app", apps, ...valid, savedTabId: "console-a2" })).toBe(false);
    expect(sessionRestoreNeedsEditor({ savedView: "app", apps, ...valid, savedTabId: "browser:a2" })).toBe(false);
    expect(sessionRestoreNeedsEditor({ savedView: "app", apps, ...valid, savedTabId: "git:a2" })).toBe(false);
    expect(sessionRestoreNeedsEditor({ savedView: "app", apps, ...valid, savedTabId: "e1" })).toBe(true);
    expect(sessionRestoreNeedsEditor({ savedView: "app", apps, ...valid, savedTabId: "gone" })).toBe(true);
    // A removed saved workspace falls back to Home, so its stale tab needs no editor check.
    expect(
      sessionRestoreNeedsEditor({ savedView: "app", apps, ...valid, savedWorkspaceId: "gone", savedTabId: "e1" }),
    ).toBe(false);
    expect(
      sessionRestoreNeedsEditor({ savedView: "app", apps, ...valid, savedWorkspaceId: null, savedTabId: "e1" }),
    ).toBe(false);
    expect(
      sessionRestoreNeedsEditor({ savedView: "app", apps: [], savedWorkspaceId: "a2", savedTabId: "e1", workspaceId: null, terminalIds: [] }),
    ).toBe(false);
  });

  it("R3: recognises terminal, Console, Browser and Git ids without the editor list", () => {
    expect(isKnownWorkspaceTabId("t2", "a1", ["t1", "t2"])).toBe(true);
    expect(isKnownWorkspaceTabId("console-a1", "a1", ["t1"])).toBe(true);
    expect(isKnownWorkspaceTabId("browser:a1", "a1", ["t1"])).toBe(true);
    expect(isKnownWorkspaceTabId("git:a1", "a1", ["t1"])).toBe(true);
    expect(isKnownWorkspaceTabId("e1", "a1", ["t1"])).toBe(false);
    expect(isKnownWorkspaceTabId("console-a2", "a1", ["t1"])).toBe(false);
    expect(isKnownWorkspaceTabId("", "a1", [])).toBe(false);
  });
});
