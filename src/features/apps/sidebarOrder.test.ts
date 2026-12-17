import { describe, expect, it } from "vitest";
import type { AppDef } from "../../state/model";
import { orderWorkspaces, RECENT_WORKSPACE_LIMIT } from "./sidebarOrder";

const ws = (id: string, name: string, lastOpened?: number): AppDef => ({
  id,
  name,
  root: `E:\\${id}`,
  terminals: [],
  ...(lastOpened === undefined ? {} : { lastOpened }),
});

const ids = (workspaces: AppDef[]) => workspaces.map((workspace) => workspace.id);

describe("the expanded workspace order (R1)", () => {
  it("R1: lists the three most recently used workspaces newest first, then the rest alphabetically", () => {
    const list = [
      ws("a", "Alpha", 100),
      ws("b", "Bravo", 500),
      ws("c", "Charlie", 200),
      ws("d", "Delta", 400),
      ws("e", "Echo", 300),
      ws("f", "Foxtrot"),
    ];
    expect(RECENT_WORKSPACE_LIMIT).toBe(3);
    expect(ids(orderWorkspaces(list))).toEqual(["b", "d", "e", "a", "c", "f"]);
  });

  it("R1: workspaces without a lastOpened value stay in the alphabetical remainder even when fewer than three are used", () => {
    const list = [ws("z", "Zulu", 30), ws("b", "Bravo"), ws("a", "Alpha"), ws("m", "Mike", 10)];
    expect(ids(orderWorkspaces(list))).toEqual(["z", "m", "a", "b"]);
  });

  it("R1: equal lastOpened values are ordered alphabetically, including the top-three boundary", () => {
    const list = [
      ws("d", "Delta", 100),
      ws("b", "Bravo", 100),
      ws("c", "Charlie", 500),
      ws("a", "alpha", 100),
      ws("e", "Echo", 50),
    ];
    // Echo (50) and Delta (100) lose the alphabetical tie at the boundary and join the remainder.
    expect(ids(orderWorkspaces(list))).toEqual(["c", "a", "b", "d", "e"]);
  });

  it("R1: a recency update moves the workspace without dropping or duplicating it, including across the boundary", () => {
    const original = [ws("a", "Alpha", 100), ws("b", "Bravo", 200), ws("c", "Charlie", 300), ws("d", "Delta", 400)];
    const updated = original.map((workspace) => (workspace.id === "a" ? { ...workspace, lastOpened: 500 } : workspace));
    const ordered = orderWorkspaces(updated);
    expect(ids(ordered)).toEqual(["a", "d", "c", "b"]);
    expect(new Set(ids(ordered)).size).toBe(4);

    const fallen = updated.map((workspace) => (workspace.id === "d" ? { ...workspace, lastOpened: 50 } : workspace));
    expect(ids(orderWorkspaces(fallen))).toEqual(["a", "c", "b", "d"]);
  });

  it("R1: ordering returns a copy and never mutates the configuration's stored workspace array", () => {
    const list = [ws("a", "Alpha", 10), ws("b", "Bravo"), ws("c", "Charlie", 20), ws("d", "Delta", 30)];
    const before = list.map((workspace) => workspace.id);
    const ordered = orderWorkspaces(list);
    ordered.reverse();
    expect(ids(list)).toEqual(before);
    expect(orderWorkspaces(list)).not.toBe(list);
  });

  it("R5: the shared rail and expanded order puts fewer than three used workspaces first, then the rest alphabetically", () => {
    const list = [ws("z", "Zulu", 30), ws("b", "Bravo"), ws("a", "Alpha"), ws("m", "Mike", 10)];
    expect(ids(orderWorkspaces(list))).toEqual(["z", "m", "a", "b"]);
  });

  it("R5: the shared rail and expanded order breaks equal and missing lastOpened ties alphabetically", () => {
    const list = [ws("d", "Delta", 100), ws("b", "Bravo", 100), ws("a", "Alpha"), ws("c", "Charlie", 50)];
    expect(ids(orderWorkspaces(list))).toEqual(["b", "d", "c", "a"]);
  });

  it("R1: orders 500 workspaces promptly", () => {
    const list = Array.from({ length: 500 }, (_, i) =>
      ws(`w${i}`, `Workspace ${String(499 - i).padStart(3, "0")}`, i < 120 ? i + 1 : undefined),
    );
    const started = performance.now();
    const ordered = orderWorkspaces(list);
    const elapsed = performance.now() - started;
    expect(ordered).toHaveLength(500);
    expect(ordered.slice(0, 3).map((workspace) => workspace.id)).toEqual(["w119", "w118", "w117"]);
    expect(elapsed).toBeLessThan(100);
  });
});
