import { describe, expect, it, vi } from "vitest";
import type { TermState } from "../../state/model";
import {
  SHARED_TAB_MENU_ITEMS,
  blankTabMenuItems,
  tabMenuItems,
  terminalSessionMenuItems,
  type TabEditorInfo,
  type TabMenuActions,
  type TabMenuContext,
  type TabMenuTarget,
} from "./tabMenu";

const stopped: TermState = { kind: "stopped" };
const running: TermState = { kind: "running" };

const actions = (): TabMenuActions => ({
  copyTabName: vi.fn(),
  refreshTab: vi.fn(),
  closeTab: vi.fn(),
  closeOthers: vi.fn(),
  closeAll: vi.fn(),
  closeToLeft: vi.fn(),
  closeToRight: vi.fn(),
  reopenConsole: vi.fn(),
  startTerminal: vi.fn(),
  stopTerminal: vi.fn(),
  restartTerminal: vi.fn(),
  moveToFab: vi.fn(),
  newConsole: vi.fn(),
  saveEditor: vi.fn(),
  saveAsEditor: vi.fn(),
  setEditorMode: vi.fn(),
  copyPath: vi.fn(),
  copyRelativePath: vi.fn(),
  revealPath: vi.fn(),
});

const editorInfo = (over: Partial<TabEditorInfo> = {}): TabEditorInfo => ({
  title: "a.txt",
  path: "E:\\q\\a.txt",
  dirty: false,
  binary: false,
  previewable: false,
  mode: "raw",
  ...over,
});

const ctx = (over: Partial<TabMenuContext> = {}): TabMenuContext => ({
  tabs: ["t1", "t2", "console-a", "e1"],
  consolePresent: true,
  nameOf: (target) => target.id,
  terminalState: () => stopped,
  editorInfo: () => editorInfo(),
  actions: actions(),
  ...over,
});

const target = (kind: string, id: string): TabMenuTarget => ({ kind, id });
const sharedLabels = ["Copy tab name", "Close", "Close others", "Close all", "Close to the left", "Close to the right", "Reopen Console"];

describe("tabMenuItems shared set (R3, R4)", () => {
  it("R4: every tab kind inherits the same shared items in the same order, followed by its own", () => {
    for (const kind of ["terminal", "console", "editor", "browser", "brand-new-kind"]) {
      const id = kind === "console" ? "console-a" : kind === "terminal" ? "t1" : "e1";
      const items = tabMenuItems(target(kind, id), ctx());
      expect(items.slice(0, sharedLabels.length).map((i) => i.id)).toEqual(
        SHARED_TAB_MENU_ITEMS.map((i) => i.id),
      );
      expect(items.slice(0, sharedLabels.length).map((i) => i.label)).toEqual(
        kind === "console" ? sharedLabels.map((l) => (l === "Close" ? "Hide console" : l)) : sharedLabels,
      );
    }
  });

  it("R4: a newly added tab kind with no specific items still gets only the shared items", () => {
    const items = tabMenuItems(target("widget", "w1"), ctx());
    expect(items.map((i) => i.label)).toEqual(sharedLabels);
    expect(items.map((i) => i.id)).toEqual(SHARED_TAB_MENU_ITEMS.map((i) => i.id));
  });

  it("R4: the registry is a pure function of target and state, returning the same list each call", () => {
    const context = ctx();
    const a = tabMenuItems(target("terminal", "t1"), context);
    const b = tabMenuItems(target("terminal", "t1"), context);
    expect(a.map(({ id, label, disabled }) => ({ id, label, disabled }))).toEqual(
      b.map(({ id, label, disabled }) => ({ id, label, disabled })),
    );
  });

  it("R4: overriding Close's label for the Console kind leaves it unchanged on every other kind", () => {
    const consoleItems = tabMenuItems(target("console", "console-a"), ctx());
    const terminalItems = tabMenuItems(target("terminal", "t1"), ctx());
    const editorItems = tabMenuItems(target("editor", "e1"), ctx());
    expect(consoleItems.find((i) => i.id === "close")?.label).toBe("Hide console");
    expect(terminalItems.find((i) => i.id === "close")?.label).toBe("Close");
    expect(editorItems.find((i) => i.id === "close")?.label).toBe("Close");
  });

  it("R4: disabling Reopen Console for the Console kind leaves it enabled on terminal and editor kinds", () => {
    const consoleItems = tabMenuItems(target("console", "console-a"), ctx({ consolePresent: true }));
    const terminalItems = tabMenuItems(target("terminal", "t1"), ctx({ consolePresent: true }));
    const editorItems = tabMenuItems(target("editor", "e1"), ctx({ consolePresent: true }));
    expect(consoleItems.find((i) => i.id === "reopenConsole")?.disabled).toBe(true);
    expect(terminalItems.find((i) => i.id === "reopenConsole")?.disabled).toBe(false);
    expect(editorItems.find((i) => i.id === "reopenConsole")?.disabled).toBe(false);
  });
});

describe("tabMenuItems kind-specific items (R3)", () => {
  it("R3/R5: terminal adds Start, Stop, Restart and Move to FAB", () => {
    const labels = tabMenuItems(target("terminal", "t1"), ctx()).map((i) => i.label);
    expect(labels.slice(sharedLabels.length)).toEqual(["Start", "Stop", "Restart", "Move to FAB"]);

    const stoppedItems = tabMenuItems(target("terminal", "t1"), ctx({ terminalState: () => stopped }));
    expect(stoppedItems.find((i) => i.id === "start")?.disabled).toBe(false);
    expect(stoppedItems.find((i) => i.id === "stop")?.disabled).toBe(true);
    expect(stoppedItems.find((i) => i.id === "restart")?.disabled).toBe(false);

    const runningItems = tabMenuItems(target("terminal", "t1"), ctx({ terminalState: () => running }));
    expect(runningItems.find((i) => i.id === "start")?.disabled).toBe(true);
    expect(runningItems.find((i) => i.id === "stop")?.disabled).toBe(false);
    expect(runningItems.find((i) => i.id === "restart")?.disabled).toBe(false);
  });

  it("R5: only the terminal tab kind offers Move to FAB, and choosing it acts on that tab", () => {
    const acts = actions();
    const terminalItems = tabMenuItems(target("terminal", "t2"), ctx({ actions: acts }));
    const move = terminalItems.find((i) => i.id === "moveToFab");
    expect(move?.label).toBe("Move to FAB");
    expect(move?.disabled).toBe(false);
    move?.onSelect();
    expect(acts.moveToFab).toHaveBeenCalledTimes(1);
    expect(acts.moveToFab).toHaveBeenCalledWith("t2");
    expect(acts.startTerminal).not.toHaveBeenCalled();

    for (const [kind, id] of [
      ["console", "console-a"],
      ["editor", "e1"],
      ["browser", "browser:a1"],
      ["git", "git:a1"],
    ] as const) {
      const items = tabMenuItems(target(kind, id), ctx({ actions: actions() }));
      expect(items.find((i) => i.id === "moveToFab")).toBeUndefined();
    }
  });

  it("R5/R2: the terminal surface's own session menu does not gain Move to FAB", () => {
    const items = terminalSessionMenuItems(stopped, { start: vi.fn(), stop: vi.fn(), restart: vi.fn() });
    expect(items.map((i) => i.label)).toEqual(["Start", "Stop", "Restart"]);
    expect(items.find((i) => i.id === "moveToFab")).toBeUndefined();
  });

  it("R3: Restart is shown only when Start or Stop can apply (not while starting or stopping)", () => {
    for (const state of [{ kind: "starting" }, { kind: "stopping" }] as TermState[]) {
      const items = tabMenuItems(target("terminal", "t1"), ctx({ terminalState: () => state }));
      expect(items.find((i) => i.id === "start")?.disabled).toBe(true);
      expect(items.find((i) => i.id === "stop")?.disabled).toBe(true);
      expect(items.find((i) => i.id === "restart")).toBeUndefined();
    }
  });

  it("R3: Console adds New console and its own Close is labelled Hide console", () => {
    const items = tabMenuItems(target("console", "console-a"), ctx());
    expect(items.map((i) => i.label).slice(sharedLabels.length)).toEqual(["New console"]);
    expect(items.find((i) => i.id === "close")?.label).toBe("Hide console");
  });

  it("R3: editor adds Save, Save as..., preview toggle, path copies and Reveal with correct gating", () => {
    const base = tabMenuItems(target("editor", "e1"), ctx({ editorInfo: () => editorInfo() }));
    expect(base.map((i) => i.label).slice(sharedLabels.length)).toEqual([
      "Save",
      "Save as...",
      "Refresh",
      "Copy path",
      "Copy relative path",
      "Reveal in File Explorer",
    ]);
    expect(base.find((i) => i.id === "save")?.disabled).toBe(true);
    expect(base.find((i) => i.id === "saveAs")?.disabled).toBe(false);

    const dirty = tabMenuItems(target("editor", "e1"), ctx({ editorInfo: () => editorInfo({ dirty: true }) }));
    expect(dirty.find((i) => i.id === "save")?.disabled).toBe(false);

    const editorActions = actions();
    const previewable = tabMenuItems(
      target("editor", "e1"),
      ctx({
        actions: editorActions,
        editorInfo: () => editorInfo({ title: "a.md", previewable: true, mode: "raw" }),
      }),
    );
    expect(previewable.find((i) => i.id === "rawPreview")?.label).toBe("Show preview");
    previewable.find((i) => i.id === "rawPreview")?.onSelect();
    expect(editorActions.setEditorMode).toHaveBeenCalledWith("e1", "preview");

    const previewMode = tabMenuItems(
      target("editor", "e1"),
      ctx({ editorInfo: () => editorInfo({ title: "a.md", previewable: true, mode: "preview" }) }),
    );
    expect(previewMode.find((i) => i.id === "rawPreview")?.label).toBe("Show raw");

    const binary = tabMenuItems(
      target("editor", "e1"),
      ctx({ editorInfo: () => editorInfo({ title: "a.png", binary: true, previewable: false }) }),
    );
    expect(binary.find((i) => i.id === "rawPreview")).toBeUndefined();
    expect(binary.find((i) => i.id === "save")?.disabled).toBe(true);

    const unsaved = tabMenuItems(
      target("editor", "e1"),
      ctx({ editorInfo: () => editorInfo({ path: null }) }),
    );
    for (const id of ["copyPath", "copyRelativePath", "reveal"]) {
      expect(unsaved.find((i) => i.id === id)?.disabled).toBe(true);
    }
  });

  it("R5: Browser and Git each add Refresh after the shared items and act on the right-clicked tab only", () => {
    for (const [kind, id] of [
      ["browser", "browser:a1"],
      ["git", "git:a1"],
    ] as const) {
      const acts = actions();
      const items = tabMenuItems(target(kind, id), ctx({ actions: acts }));
      expect(items.map((i) => i.label).slice(sharedLabels.length)).toEqual(["Refresh"]);
      expect(items.find((i) => i.id === "refresh")?.disabled).toBe(false);
      items.find((i) => i.id === "refresh")?.onSelect();
      expect(acts.refreshTab).toHaveBeenCalledWith({ kind, id });
      expect(acts.refreshTab).toHaveBeenCalledTimes(1);
    }
  });

  it("R6: Terminal and Console menus gain no Refresh item", () => {
    for (const [kind, id] of [
      ["terminal", "t1"],
      ["console", "console-a"],
    ] as const) {
      const labels = tabMenuItems(target(kind, id), ctx()).map((i) => i.label);
      expect(labels).not.toContain("Refresh");
    }
  });

  it("R6: a clean editor tab shows Refresh after Save as... and a dirty or missing one hides it in place", () => {
    const cleanActs = actions();
    const clean = tabMenuItems(target("editor", "e1"), ctx({ actions: cleanActs }));
    const cleanLabels = clean.map((i) => i.label).slice(sharedLabels.length);
    expect(cleanLabels).toEqual([
      "Save",
      "Save as...",
      "Refresh",
      "Copy path",
      "Copy relative path",
      "Reveal in File Explorer",
    ]);
    clean.find((i) => i.id === "refresh")?.onSelect();
    expect(cleanActs.refreshTab).toHaveBeenCalledWith({ kind: "editor", id: "e1" });

    const dirty = tabMenuItems(
      target("editor", "e1"),
      ctx({ editorInfo: () => editorInfo({ dirty: true }) }),
    );
    expect(dirty.map((i) => i.label).slice(sharedLabels.length)).toEqual([
      "Save",
      "Save as...",
      "Copy path",
      "Copy relative path",
      "Reveal in File Explorer",
    ]);
    expect(dirty.find((i) => i.id === "refresh")).toBeUndefined();
    expect(dirty.map((i) => i.id)).toEqual([
      ...SHARED_TAB_MENU_ITEMS.map((i) => i.id),
      "save",
      "saveAs",
      "copyPath",
      "copyRelativePath",
      "reveal",
    ]);

    const missing = tabMenuItems(target("editor", "e1"), ctx({ editorInfo: () => null }));
    expect(missing.find((i) => i.id === "refresh")).toBeUndefined();
    expect(missing.map((i) => i.id).filter((id) => id !== "rawPreview")).toEqual(dirty.map((i) => i.id));
  });

  it("R3: every action carries the right-clicked target rather than another selected tab", () => {
    const context = ctx({ actions: actions() });
    const items = tabMenuItems(target("terminal", "t2"), context);
    items.find((i) => i.id === "start")?.onSelect();
    items.find((i) => i.id === "close")?.onSelect();
    items.find((i) => i.id === "copyTabName")?.onSelect();
    expect(context.actions.startTerminal).toHaveBeenCalledWith("t2");
    expect(context.actions.closeTab).toHaveBeenCalledWith({ kind: "terminal", id: "t2" });
    expect(context.actions.copyTabName).toHaveBeenCalledWith({ kind: "terminal", id: "t2" });

    const editorActions = actions();
    const editorItems = tabMenuItems(target("editor", "e2"), ctx({ actions: editorActions }));
    editorItems.find((i) => i.id === "save")?.onSelect();
    editorItems.find((i) => i.id === "saveAs")?.onSelect();
    expect(editorActions.saveEditor).toHaveBeenCalledWith("e2");
    expect(editorActions.saveAsEditor).toHaveBeenCalledWith("e2");
  });

  it("R3: batch close items are disabled when they cannot apply to that tab", () => {
    const only = ctx({ tabs: ["t1"] });
    const items = tabMenuItems(target("terminal", "t1"), only);
    expect(items.find((i) => i.id === "closeOthers")?.disabled).toBe(true);
    expect(items.find((i) => i.id === "closeToLeft")?.disabled).toBe(true);
    expect(items.find((i) => i.id === "closeToRight")?.disabled).toBe(true);

    const middle = tabMenuItems(target("terminal", "t2"), ctx());
    expect(middle.find((i) => i.id === "closeOthers")?.disabled).toBe(false);
    expect(middle.find((i) => i.id === "closeToLeft")?.disabled).toBe(false);
    expect(middle.find((i) => i.id === "closeToRight")?.disabled).toBe(false);
  });
});

describe("blankTabMenuItems: the blank-strip menu (R7)", () => {
  it("R7: offers only Close all and Reopen Console, with no per-tab items", () => {
    const items = blankTabMenuItems(ctx({ tabs: ["t1", "t2"] }));
    expect(items.map((i) => i.label)).toEqual(["Close all", "Reopen Console"]);
    expect(items.map((i) => i.id)).toEqual(["closeAll", "reopenConsole"]);
    expect(items.every((i) => !i.disabled)).toBe(true);
    expect(items.every((i) => i.separator !== true)).toBe(true);
  });

  it("R7: Close all is disabled when the strip is empty and the actions call the existing hooks", () => {
    const empty = blankTabMenuItems(ctx({ tabs: [] }));
    expect(empty.find((i) => i.id === "closeAll")?.disabled).toBe(true);
    expect(empty.find((i) => i.id === "reopenConsole")?.disabled).toBe(false);

    const acts = actions();
    const items = blankTabMenuItems(ctx({ tabs: ["t1"], actions: acts }));
    items.find((i) => i.id === "closeAll")?.onSelect();
    items.find((i) => i.id === "reopenConsole")?.onSelect();
    expect(acts.closeAll).toHaveBeenCalledTimes(1);
    expect(acts.reopenConsole).toHaveBeenCalledTimes(1);
  });

  it("R7: the blank menu ignores a console present, so Reopen Console still selects the Console", () => {
    const items = blankTabMenuItems(ctx({ consolePresent: true }));
    expect(items.find((i) => i.id === "reopenConsole")?.disabled).toBe(false);
  });
});

describe("terminalSessionMenuItems (R2)", () => {
  it("R2: reuses the terminal Start/Stop/Restart rules for a single terminal surface", () => {
    const start = vi.fn();
    const stop = vi.fn();
    const restart = vi.fn();
    const stoppedItems = terminalSessionMenuItems(stopped, { start, stop, restart });
    expect(stoppedItems.map((i) => i.label)).toEqual(["Start", "Stop", "Restart"]);
    expect(stoppedItems.find((i) => i.id === "start")?.disabled).toBe(false);
    expect(stoppedItems.find((i) => i.id === "stop")?.disabled).toBe(true);
    expect(stoppedItems.find((i) => i.id === "restart")?.disabled).toBe(false);
    stoppedItems.find((i) => i.id === "start")?.onSelect();
    expect(start).toHaveBeenCalledTimes(1);

    const runningItems = terminalSessionMenuItems(running, { start, stop, restart });
    expect(runningItems.find((i) => i.id === "start")?.disabled).toBe(true);
    expect(runningItems.find((i) => i.id === "stop")?.disabled).toBe(false);
    runningItems.find((i) => i.id === "stop")?.onSelect();
    runningItems.find((i) => i.id === "restart")?.onSelect();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(restart).toHaveBeenCalledTimes(1);

    for (const state of [{ kind: "starting" }, { kind: "stopping" }] as TermState[]) {
      const items = terminalSessionMenuItems(state, { start, stop, restart });
      expect(items.find((i) => i.id === "start")?.disabled).toBe(true);
      expect(items.find((i) => i.id === "stop")?.disabled).toBe(true);
      expect(items.find((i) => i.id === "restart")).toBeUndefined();
    }
  });

  it("R2: session actions without a callback are disabled instead of looking available", () => {
    const items = terminalSessionMenuItems(stopped, {});
    for (const item of items) {
      expect(item.disabled).toBe(true);
      item.onSelect();
    }
  });
});
