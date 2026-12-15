import { describe, expect, it } from "vitest";
import {
  editorsOf,
  globalActiveTab,
  partitionTabs,
  selectedWorkspaceTab,
  selectionAfterClose,
  workspaceTabOrder,
} from "./workspaceTabs";

const app = (id: string, name: string, root: string) => ({ id, name, root });
const apps = [app("q", "Qonsol", "E:\\work\\Qonsol"), app("api", "Qonsol API", "E:\\work\\Qonsol\\api"), app("l", "Lite", "D:/lite")];
const tab = (id: string, path: string | null, title = id) => ({ id, path, title });

describe("partitionTabs: one owner per editor (R2, R3, R4)", () => {
  it("R3: files under a workspace root go to that workspace, deepest root winning", () => {
    const p = partitionTabs(
      [tab("root", "E:/work/Qonsol/readme.md"), tab("deep", "E:/work/Qonsol/api/Program.cs"), tab("other", "D:/lite/a.rs")],
      apps,
    );
    expect(p.byWorkspace.q.map((t) => t.id)).toEqual(["root"]);
    expect(p.byWorkspace.api.map((t) => t.id)).toEqual(["deep"]);
    expect(p.byWorkspace.l.map((t) => t.id)).toEqual(["other"]);
    expect(p.unowned).toEqual([]);
  });

  it("R3: two roots that tie for depth give the file to the first saved workspace", () => {
    const equal = [app("first", "First", "C:/same"), app("second", "Second", "C:\\same\\")];
    const p = partitionTabs([tab("x", "C:/same/x.txt")], equal);
    expect(p.byWorkspace.first.map((t) => t.id)).toEqual(["x"]);
    expect(p.byWorkspace).not.toHaveProperty("second");
    expect(editorsOf(p, "second")).toEqual([]);
  });

  it("R3: a path outside every root (or unsaved) belongs to no workspace", () => {
    const p = partitionTabs([tab("loose", "C:/tmp/x.txt"), tab("new", null, "new 1")], apps);
    expect(p.unowned.map((t) => t.id)).toEqual(["loose", "new"]);
    expect(Object.keys(p.byWorkspace)).toEqual([]);
  });

  it("R3: slash direction, trailing separators and capitalisation do not change the owner", () => {
    const p = partitionTabs(
      [tab("a", "e:\\WORK\\qonsol\\A.TXT"), tab("b", "E:/work/Qonsol/api/")],
      apps,
    );
    expect(p.byWorkspace.q.map((t) => t.id)).toEqual(["a"]);
    expect(p.byWorkspace.api.map((t) => t.id)).toEqual(["b"]);
    expect(p.unowned).toEqual([]);
  });

  it("R2: the unowned list holds only files with no workspace home, never an owned file", () => {
    const p = partitionTabs(
      [tab("owned", "E:/work/Qonsol/a.txt"), tab("loose", "C:/tmp/b.txt"), tab("new", null)],
      apps,
    );
    expect(p.unowned.map((t) => t.id)).toEqual(["loose", "new"]);
    expect(p.unowned.some((t) => t.id === "owned")).toBe(false);
  });

  it("R4: every open editor lands in exactly one bucket, with no copy", () => {
    const tabs = [
      tab("a", "E:/work/Qonsol/a.txt"),
      tab("b", "E:/work/Qonsol/api/b.cs"),
      tab("c", "D:/lite/c.rs"),
      tab("d", "C:/tmp/d.txt"),
      tab("n", null),
    ];
    const p = partitionTabs(tabs, apps);
    const all = [...Object.values(p.byWorkspace).flat(), ...p.unowned].map((t) => t.id);
    expect(all.sort()).toEqual(["a", "b", "c", "d", "n"]);
    expect(new Set(all).size).toBe(tabs.length);
  });

  it("R4: a tab that moves roots moves to the new strip without being duplicated", () => {
    const before = partitionTabs([tab("a", "E:/work/Qonsol/api/a.txt")], apps);
    expect(before.byWorkspace.api.map((t) => t.id)).toEqual(["a"]);

    const after = partitionTabs([tab("a", "D:/lite/a.txt")], apps);
    expect(after.byWorkspace.api).toBeUndefined();
    expect(after.byWorkspace.l.map((t) => t.id)).toEqual(["a"]);
    expect(after.unowned).toEqual([]);
  });

  it("R4: a tab re-pointed from a workspace root to an unowned path and back keeps its text and dirty mark in one strip", () => {
    const doc = { id: "a", path: "E:/work/Qonsol/api/a.txt", title: "a.txt", content: "a draft", dirty: true };

    // Saved outside every root: the same single tab moves to the global (unowned) list.
    const unowned = partitionTabs([{ ...doc, path: "C:/tmp/a.txt" }], apps);
    expect(unowned.byWorkspace).toEqual({});
    expect(unowned.unowned.map((t) => t.id)).toEqual(["a"]);
    expect(unowned.unowned).toHaveLength(1);
    expect(unowned.unowned[0]).toMatchObject({ content: "a draft", dirty: true });

    // Saved back under a root: still one tab, now only in that workspace's strip.
    const owned = partitionTabs([{ ...doc, path: "E:/work/Qonsol/api/a.txt" }], apps);
    expect(owned.unowned).toEqual([]);
    expect(owned.byWorkspace.api.map((t) => t.id)).toEqual(["a"]);
    expect(owned.byWorkspace.api).toHaveLength(1);
    expect(owned.byWorkspace.q).toBeUndefined();
    expect(owned.byWorkspace.l).toBeUndefined();
    expect(owned.byWorkspace.api[0]).toMatchObject({ content: "a draft", dirty: true });
  });

  it("R3/R4: changing a workspace root re-files the tab under the new owner with its text and dirty mark intact", () => {
    const doc = { id: "a", path: "E:/work/Qonsol/api/a.txt", title: "a.txt", content: "a draft", dirty: true };
    expect(partitionTabs([doc], apps).byWorkspace.api.map((t) => t.id)).toEqual(["a"]);

    // The deepest workspace's root moves away, so the file now belongs to its parent workspace.
    const moved = apps.map((a) => (a.id === "api" ? { ...a, root: "E:/work/Qonsol2" } : a));
    const afterMove = partitionTabs([doc], moved);
    expect(afterMove.byWorkspace.api).toBeUndefined();
    expect(afterMove.byWorkspace.q.map((t) => t.id)).toEqual(["a"]);
    expect(afterMove.byWorkspace.q).toHaveLength(1);
    expect(afterMove.unowned).toEqual([]);
    expect(afterMove.byWorkspace.q[0]).toMatchObject({ content: "a draft", dirty: true });

    // The parent root moves away too, so the same single tab has no workspace home at all.
    const gone = moved.map((a) => (a.id === "q" ? { ...a, root: "F:/elsewhere" } : a));
    const afterRootGone = partitionTabs([doc], gone);
    expect(afterRootGone.byWorkspace).toEqual({});
    expect(afterRootGone.unowned.map((t) => t.id)).toEqual(["a"]);
    expect(afterRootGone.unowned).toHaveLength(1);
    expect(afterRootGone.unowned[0]).toMatchObject({ content: "a draft", dirty: true });
  });

  it("R1/R3: deleting a workspace re-files its tabs under the remaining owner or the global view, never both", () => {
    const tabs = [tab("a", "E:/work/Qonsol/api/a.txt"), tab("b", "E:/work/Qonsol/readme.md")];
    expect(partitionTabs(tabs, apps).byWorkspace.api.map((t) => t.id)).toEqual(["a"]);

    // Delete the deepest workspace: its file now belongs to the parent workspace.
    const withoutApi = partitionTabs(tabs, [apps[0], apps[2]]);
    expect(withoutApi.byWorkspace.api).toBeUndefined();
    expect(withoutApi.byWorkspace.q.map((t) => t.id)).toEqual(["a", "b"]);

    // Delete that workspace too: both files now have no home.
    const withoutQ = partitionTabs(tabs, [apps[2]]);
    expect(withoutQ.byWorkspace).toEqual({});
    expect(withoutQ.unowned.map((t) => t.id)).toEqual(["a", "b"]);
  });
});

describe("selectedWorkspaceTab: one selected tab per workspace (R1)", () => {
  const base = { editorId: null, editorIds: [], selectedTerminalId: "t1" };

  it("uses the remembered editor tab while it is still open", () => {
    expect(selectedWorkspaceTab({ ...base, editorId: "e1", editorIds: ["e1", "e2"] })).toBe("e1");
  });

  it("falls back to the terminal when the remembered editor is gone or not open", () => {
    expect(selectedWorkspaceTab({ ...base, editorId: "gone", editorIds: ["e1"] })).toBe("t1");
    expect(selectedWorkspaceTab({ ...base, editorId: "gone", editorIds: [] })).toBe("t1");
  });

  it("shows the Console group when a Console instance is the selected terminal", () => {
    expect(
      selectedWorkspaceTab({ ...base, selectedTerminalId: "console-q:1", consoleTabId: "console-q" }),
    ).toBe("console-q");
    // A remembered editor still wins over the Console.
    expect(
      selectedWorkspaceTab({ ...base, editorId: "e1", editorIds: ["e1"], selectedTerminalId: "console-q:1", consoleTabId: "console-q" }),
    ).toBe("e1");
  });

  it("has no selection when nothing is selected and no editor is open", () => {
    expect(selectedWorkspaceTab({ editorId: null, editorIds: [], selectedTerminalId: null })).toBeNull();
  });

  it("A2: a removed Console never leaves a console instance selected", () => {
    expect(
      selectedWorkspaceTab({ editorId: null, editorIds: [], selectedTerminalId: "console-q:1" }),
    ).toBeNull();
    expect(
      selectedWorkspaceTab({
        editorId: null,
        editorIds: [],
        consoleTabId: "console-q",
        selectedTerminalId: "console-q:1",
      }),
    ).toBe("console-q");
  });
});

describe("workspace strip order and close selection (R1, R3, A2)", () => {
  it("R1/R3: tabs are ordered terminals, Console, editors, then Browser", () => {
    expect(
      workspaceTabOrder({
        terminalIds: ["t1", "t2"],
        consoleTabId: "console-q",
        editorIds: ["e1"],
        browserTabId: "browser-q",
      }),
    ).toEqual(["t1", "t2", "console-q", "e1", "browser-q"]);
    expect(workspaceTabOrder({ terminalIds: [], editorIds: [] })).toEqual([]);
  });

  it("R1/A2: closing the selected tab moves to the right neighbour, then left, or clears", () => {
    const tabs = ["t1", "t2", "console-q", "e1"];
    expect(selectionAfterClose(tabs, "t2", ["t2"])).toBe("console-q");
    expect(selectionAfterClose(tabs, "e1", ["e1"])).toBe("console-q");
    expect(selectionAfterClose(tabs, "t1", ["t1", "t2", "console-q", "e1"])).toBeNull();
    expect(selectionAfterClose(tabs, "t1", ["t2"])).toBe("t1");
  });

  it("R3: closing a batch around the selected tab picks the nearest remaining tab", () => {
    const tabs = ["t1", "t2", "console-q", "e1"];
    expect(selectionAfterClose(tabs, "t2", ["t1", "t2"])).toBe("console-q");
    expect(selectionAfterClose(tabs, "console-q", ["t1", "t2", "console-q"])).toBe("e1");
  });
});

describe("globalActiveTab: the global strip stays on an unowned file (A2)", () => {
  const unowned = [tab("u1", "C:/tmp/a.txt"), tab("u2", "C:/tmp/b.txt")];

  it("keeps an unowned active tab, otherwise picks the first unowned tab", () => {
    expect(globalActiveTab(unowned, "u2")).toBe("u2");
    expect(globalActiveTab(unowned, "owned")).toBe("u1");
    expect(globalActiveTab([], "owned")).toBeNull();
  });
});

describe("home workspace and ownership changes (R13, R14)", () => {
  it("R13: a never-saved document is filed under its home, and an unknown home falls to the global view", () => {
    const home = { id: "n", path: null, title: "new 1", homeWorkspaceId: "q" };
    expect(partitionTabs([home], apps).byWorkspace.q.map((t) => t.id)).toEqual(["n"]);
    expect(partitionTabs([home], apps).unowned).toEqual([]);

    const orphan = { ...home, id: "o", homeWorkspaceId: "gone" };
    const orphaned = partitionTabs([orphan], apps);
    expect(orphaned.byWorkspace).toEqual({});
    expect(orphaned.unowned.map((t) => t.id)).toEqual(["o"]);
  });

  it("R13: a first save re-files the document by its path, never by its old home", () => {
    const unsaved = { id: "n", path: null, title: "new 1", homeWorkspaceId: "q" };
    expect(partitionTabs([unsaved], apps).byWorkspace.q.map((t) => t.id)).toEqual(["n"]);

    const savedInShop = { ...unsaved, path: "E:/work/Qonsol/api/a.ts", title: "a.ts" };
    const inShop = partitionTabs([savedInShop], apps);
    expect(inShop.byWorkspace.api.map((t) => t.id)).toEqual(["n"]);
    expect(inShop.byWorkspace).not.toHaveProperty("q");

    const savedOutside = { ...unsaved, path: "C:/tmp/a.ts", title: "a.ts" };
    const outside = partitionTabs([savedOutside], apps);
    expect(outside.byWorkspace).toEqual({});
    expect(outside.unowned.map((t) => t.id)).toEqual(["n"]);
  });

  it("R14: a dirty tab moved by an explorer rename keeps its text and mark in exactly one new strip", () => {
    const doc = { id: "a", path: "E:/work/Qonsol/api/a.ts", title: "a.ts", content: "a draft", dirty: true };
    expect(partitionTabs([doc], apps).byWorkspace.api.map((t) => t.id)).toEqual(["a"]);

    const renamed = { ...doc, path: "D:/lite/a.ts" };
    const moved = partitionTabs([renamed], apps);
    expect(moved.byWorkspace.api).toBeUndefined();
    expect(moved.unowned).toEqual([]);
    expect(moved.byWorkspace.l.map((t) => t.id)).toEqual(["a"]);
    expect(moved.byWorkspace.l).toHaveLength(1);
    expect(moved.byWorkspace.l[0]).toMatchObject({ content: "a draft", dirty: true });
  });

  it("R14: moving a folder re-files every open tab inside it at once", () => {
    const docs = [
      { id: "a", path: "E:/work/Qonsol/api/a.ts", title: "a.ts", content: "a", dirty: true },
      { id: "b", path: "E:/work/Qonsol/api/b.ts", title: "b.ts", content: "b", dirty: false },
      { id: "c", path: "E:/work/Qonsol/api/deep/c.ts", title: "c.ts", content: "c", dirty: true },
    ];
    expect(partitionTabs(docs, apps).byWorkspace.api.map((t) => t.id)).toEqual(["a", "b", "c"]);

    // The explorer's move re-points the whole folder in one step (A3), so every tab moves together.
    const moved = partitionTabs(
      docs.map((d) => ({ ...d, path: d.path.replace("E:/work/Qonsol/api", "D:/lite") })),
      apps,
    );
    expect(moved.byWorkspace.api).toBeUndefined();
    expect(moved.byWorkspace.l.map((t) => t.id)).toEqual(["a", "b", "c"]);
    expect(moved.byWorkspace.l).toHaveLength(3);
    expect(moved.unowned).toEqual([]);
  });

  it("R14: a workspace root change or deletion never leaves a tab under a root that no longer holds it", () => {
    const doc = { id: "a", path: "E:/work/Qonsol/api/a.ts", title: "a.ts", content: "a", dirty: true };

    const apiRootMoved = apps.map((a) => (a.id === "api" ? { ...a, root: "F:/moved" } : a));
    const afterRoot = partitionTabs([doc], apiRootMoved);
    expect(afterRoot.byWorkspace.api).toBeUndefined();
    expect(afterRoot.byWorkspace.q.map((t) => t.id)).toEqual(["a"]);

    const deleted = partitionTabs([doc], [apps[0], apps[2]]);
    expect(deleted.byWorkspace).not.toHaveProperty("api");
    expect(deleted.byWorkspace.q.map((t) => t.id)).toEqual(["a"]);
    expect(deleted.unowned).toEqual([]);

    const noQonsol = partitionTabs([doc], [apps[2]]);
    expect(noQonsol.byWorkspace).toEqual({});
    expect(noQonsol.unowned.map((t) => t.id)).toEqual(["a"]);
    expect(noQonsol.unowned[0]).toMatchObject({ content: "a", dirty: true });
  });
});
