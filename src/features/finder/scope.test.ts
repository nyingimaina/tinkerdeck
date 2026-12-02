import { describe, expect, it } from "vitest";
import type { AppDef } from "../../state/model";
import { finderRoots, rootPaths } from "./scope";

const app = (id: string, name: string, root: string): AppDef => ({ id, name, root, terminals: [] });

describe("the shared finder scope (R3)", () => {
  it("R3: defaults to the current workspace only", () => {
    const apps = [app("one", "One", "C:\\one"), app("two", "Two", "C:\\two")];

    const roots = finderRoots(apps, "two", false);

    expect(roots.map((r) => r.id)).toEqual(["two"]);
    expect(rootPaths(roots)).toEqual(["C:\\two"]);
  });

  it("R3: widening includes every registered workspace, current first", () => {
    const apps = [app("one", "One", "C:\\one"), app("two", "Two", "C:\\two"), app("three", "Three", "C:\\three")];

    const roots = finderRoots(apps, "two", true);

    expect(roots.map((r) => r.id)).toEqual(["two", "one", "three"]);
  });

  it("R3: a shared or differently-cased root is only walked once", () => {
    const apps = [
      app("one", "One", "C:\\work\\proj"),
      app("two", "Two", "c:/work/proj/"),
      app("three", "Three", "C:\\work\\other"),
    ];

    const roots = finderRoots(apps, "one", true);

    expect(roots.map((r) => r.id)).toEqual(["one", "three"]);
  });

  it("R3: no current workspace means no roots instead of every workspace", () => {
    const apps = [app("one", "One", "C:\\one")];

    expect(finderRoots(apps, null, false)).toEqual([]);
  });
});
