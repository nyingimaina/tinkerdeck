import { describe, expect, it } from "vitest";
import { groupTabs, ownerIdOf, ownerOf, MISC } from "./editorGroups";

const app = (id: string, name: string, root: string) => ({ id, name, root, terminals: [] });
const apps = [app("q", "Qonsol", "E:\\work\\Qonsol"), app("api", "Qonsol API", "E:\\work\\Qonsol\\api"), app("l", "Lite", "D:/lite")];
const tab = (id: string, path: string | null, title = id) => ({ id, path, title, dirty: false, eol: "lf", encoding: "utf-8" });

describe("ownerOf", () => {
  it("finds the app whose folder holds the file, ignoring case and slash style", () => {
    expect(ownerOf("e:/WORK/qonsol/readme.md", apps)?.id).toBe("q");
    expect(ownerOf("D:\\lite\\src\\a.rs", apps)?.id).toBe("l");
  });

  it("picks the deepest folder when apps are nested", () => {
    expect(ownerOf("E:\\work\\Qonsol\\api\\Program.cs", apps)?.id).toBe("api");
    expect(ownerOf("E:\\work\\Qonsol\\web\\x.ts", apps)?.id).toBe("q");
  });

  it("matches whole folders only, never a shared name prefix", () => {
    expect(ownerOf("E:\\work\\Qonsol-old\\a.txt", apps)).toBeNull();
    expect(ownerOf("D:\\lite2\\a.txt", apps)).toBeNull();
  });

  it("has no owner for unknown places, unsaved documents and apps without a folder", () => {
    expect(ownerOf("C:\\Windows\\hosts", apps)).toBeNull();
    expect(ownerOf(null, apps)).toBeNull();
    expect(ownerOf("C:\\x\\a.txt", [app("n", "No folder", "")])).toBeNull();
  });
});

describe("groupTabs", () => {
  it("puts each editor under its app, in the apps' order, and the rest under Misc last", () => {
    const g = groupTabs(
      [tab("1", "D:/lite/a.rs"), tab("2", "C:/tmp/x.txt"), tab("3", "E:/work/Qonsol/b.md"), tab("4", null, "new 1"), tab("5", "E:/work/Qonsol/api/c.cs")],
      apps,
    );
    expect(g.map((x) => x.name)).toEqual(["Qonsol", "Qonsol API", "Lite", MISC]);
    expect(g.map((x) => x.tabs.map((t) => t.id))).toEqual([["3"], ["5"], ["1"], ["2", "4"]]);
    expect(g[3].workspaceId).toBeNull();
    expect(g[0].workspaceId).toBe("q");
  });

  it("leaves out apps with nothing open, and Misc when everything has an owner", () => {
    const g = groupTabs([tab("1", "D:/lite/a.rs")], apps);
    expect(g.map((x) => x.name)).toEqual(["Lite"]);
    expect(groupTabs([], apps)).toEqual([]);
  });

  it("keeps tabs in their original order inside a group", () => {
    const g = groupTabs([tab("b", "C:/b"), tab("a", "C:/a")], []);
    expect(g[0].tabs.map((t) => t.id)).toEqual(["b", "a"]);
  });
});

describe("the workspace rename (R7)", () => {
  it("R7: renaming app to workspace leaves which folder each workspace owns unchanged", () => {
    // The workspaces' own user-given names may contain App or Project and are never rewritten.
    const named = [
      { id: "old", name: "Old App Project", root: "E:\\work\\Qonsol" },
      { id: "deep", name: "Project Panel App", root: "E:\\work\\Qonsol\\api" },
    ];
    expect(ownerOf("E:\\work\\Qonsol\\api\\Program.cs", named)).toMatchObject({ id: "deep", name: "Project Panel App", root: "E:\\work\\Qonsol\\api" });
    expect(ownerOf("E:\\work\\Qonsol\\readme.md", named)).toMatchObject({ id: "old", name: "Old App Project" });
    expect(ownerOf("C:\\elsewhere\\a.txt", named)).toBeNull();

    // The grouped result names each group with the untouched user-given workspace name.
    const g = groupTabs([tab("1", "E:/work/Qonsol/readme.md"), tab("2", "E:/work/Qonsol/api/a.cs")], named);
    expect(g.map((x) => x.name)).toEqual(["Old App Project", "Project Panel App"]);
    expect(g.map((x) => x.workspaceId)).toEqual(["old", "deep"]);
  });
});

describe("a never-saved document's home workspace (R13, A1)", () => {
  it("R13: a path-less document is grouped under its home while that workspace exists", () => {
    const unsaved = { ...tab("n", null, "new 1"), homeWorkspaceId: "q" };
    const g = groupTabs([unsaved, tab("loose", "C:/tmp/a.txt")], apps);
    expect(ownerIdOf(unsaved, apps)).toBe("q");
    expect(g.find((x) => x.workspaceId === "q")?.tabs.map((t) => t.id)).toEqual(["n"]);
    expect(g.find((x) => x.workspaceId === null)?.tabs.map((t) => t.id)).toEqual(["loose"]);
  });

  it("R13: several never-saved documents return to their own workspaces, not Misc", () => {
    const shop = { ...tab("s", null, "new 1"), homeWorkspaceId: "q" };
    const lite = { ...tab("l", null, "new 2"), homeWorkspaceId: "l" };
    const g = groupTabs([shop, lite], apps);
    expect(g.map((x) => x.name)).toEqual(["Qonsol", "Lite"]);
    expect(g.map((x) => x.tabs.map((t) => t.id))).toEqual([["s"], ["l"]]);
    expect(g.some((x) => x.workspaceId === null)).toBe(false);
  });

  it("A1: a home workspace that no longer exists leaves the document unowned (global)", () => {
    const orphan = { ...tab("n", null, "new 1"), homeWorkspaceId: "gone" };
    expect(ownerIdOf(orphan, apps)).toBeNull();
    expect(groupTabs([orphan], apps)).toHaveLength(1);
    expect(groupTabs([orphan], apps)[0]).toMatchObject({ workspaceId: null, name: MISC });
  });

  it("A1: once a document has a path the path decides, even with a stale home recorded", () => {
    const saved = { ...tab("n", "D:/lite/a.rs"), homeWorkspaceId: "q" };
    expect(ownerIdOf(saved, apps)).toBe("l");
    expect(groupTabs([saved], apps).map((x) => x.workspaceId)).toEqual(["l"]);

    const outside = { ...tab("n", "C:/tmp/a.txt"), homeWorkspaceId: "q" };
    expect(ownerIdOf(outside, apps)).toBeNull();
  });
});
