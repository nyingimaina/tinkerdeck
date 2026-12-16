// Characterization of the kept workspace-tab model before revision 2 adds recency ordering (USR-004).
import { describe, expect, it } from "vitest";
import {
  editorsOf,
  globalActiveTab,
  partitionTabs,
  selectedWorkspaceTab,
  selectionAfterClose,
} from "./workspaceTabs";

const app = (id: string, name: string, root: string) => ({ id, name, root });
const apps = [
  app("q", "Qonsol", "E:\\work\\Qonsol"),
  app("api", "Qonsol API", "E:\\work\\Qonsol\\api"),
];
const tab = (id: string, path: string | null, title = id) => ({ id, path, title });

describe("workspaceTabs characterization", () => {
  it("partitions editors under the deepest registered root and keeps the unowned separate", () => {
    const p = partitionTabs(
      [tab("root", "E:/work/Qonsol/a.txt"), tab("deep", "E:/work/Qonsol/api/b.cs"), tab("loose", "D:/x/c.txt")],
      apps,
    );
    expect(p.byWorkspace.q.map((t) => t.id)).toEqual(["root"]);
    expect(p.byWorkspace.api.map((t) => t.id)).toEqual(["deep"]);
    expect(p.unowned.map((t) => t.id)).toEqual(["loose"]);
    expect(editorsOf(p, "missing")).toEqual([]);
  });

  it("selects a remembered editor first, then the console group, else the selected terminal", () => {
    expect(
      selectedWorkspaceTab({
        editorId: "e1",
        editorIds: ["e1"],
        consoleTabId: "console-q",
        selectedTerminalId: "console-q:1",
      }),
    ).toBe("e1");
    expect(
      selectedWorkspaceTab({
        editorId: null,
        editorIds: [],
        consoleTabId: "console-q",
        selectedTerminalId: "console-q:1",
      }),
    ).toBe("console-q");
    expect(
      selectedWorkspaceTab({ editorId: null, editorIds: [], selectedTerminalId: "t1" }),
    ).toBe("t1");
  });

  it("selects the nearest remaining tab to the right, then left, after a close", () => {
    const tabs = ["t1", "t2", "console-q", "e1"];
    expect(selectionAfterClose(tabs, "t2", ["t2"])).toBe("console-q");
    expect(selectionAfterClose(tabs, "e1", ["e1"])).toBe("console-q");
    expect(selectionAfterClose(tabs, "t2", ["t1", "t2"])).toBe("console-q");
    expect(selectionAfterClose(tabs, "t1", ["t1", "t2", "console-q", "e1"])).toBeNull();
  });

  it("keeps an unowned active tab in the global strip and otherwise falls back to the first", () => {
    const unowned = [tab("u1", "D:/a.txt"), tab("u2", "D:/b.txt")];
    expect(globalActiveTab(unowned, "u2")).toBe("u2");
    expect(globalActiveTab(unowned, "owned")).toBe("u1");
    expect(globalActiveTab([], "owned")).toBeNull();
  });
});
