import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExplorerEntry, ExplorerListing } from "../../api/explorer";

const api = vi.hoisted(() => ({ list: vi.fn(), drives: vi.fn() }));
vi.mock("../../api/explorer", () => ({ explorerApi: api }));

import { TASK_SHOW_DELAY_MS, taskRegistry } from "../../shared/tasks/taskRegistry";
import { useExplorer, MAX_CACHED_LEVELS, type ExploreOptions } from "./useExplorer";

const file = (path: string): ExplorerEntry => ({ name: path.split("\\").pop() ?? path, path, isDir: false, locked: false });
const folder = (path: string, locked = false): ExplorerEntry => ({
  name: path.split("\\").pop() ?? path,
  path,
  isDir: true,
  locked,
});
const listing = (path: string, entries: ExplorerEntry[] = [], extra: Partial<ExplorerListing> = {}): ExplorerListing => ({
  path,
  entries,
  total: extra.total ?? entries.length,
  truncated: extra.truncated ?? false,
  locked: extra.locked ?? false,
});

const flush = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

const mount = async (options: ExploreOptions) => {
  const hook = renderHook((props: ExploreOptions) => useExplorer(props), { initialProps: options });
  await flush();
  return hook;
};

const mountExceptFlush = (options: ExploreOptions) =>
  renderHook((props: ExploreOptions) => useExplorer(props), { initialProps: options });

const callsTo = (path: string) => api.list.mock.calls.filter((c) => c[0] === path);

beforeEach(() => {
  api.list.mockReset();
  api.drives.mockReset();
  api.list.mockImplementation(async (path: string) => listing(path));
  api.drives.mockResolvedValue([{ name: "C:", path: "C:\\", isDir: true, locked: false }]);
});

describe("useExplorer", () => {
  it("R2 reads exactly one level: only the root folder, never its descendants", async () => {
    api.list.mockImplementation(async (path: string) =>
      listing(path, path === "C:\\proj" ? [folder("C:\\proj\\src"), file("C:\\proj\\README.md")] : []),
    );
    const { result } = await mount({ root: "C:\\proj", source: "workspace" });

    expect(api.list).toHaveBeenCalledTimes(1);
    expect(api.list).toHaveBeenCalledWith("C:\\proj", false);
    expect(result.current.rootLevel.listing?.entries.map((e) => e.name)).toEqual(["src", "README.md"]);
  });

  it("R1/R2 a folder's children are requested only when expanded, and re-expanded fresh", async () => {
    let reads = 0;
    api.list.mockImplementation(async (path: string) => {
      if (path === "C:\\proj") return listing(path, [folder("C:\\proj\\src")]);
      reads += 1;
      return listing(path, [file(reads === 1 ? "C:\\proj\\src\\a.ts" : "C:\\proj\\src\\b.ts")]);
    });
    const { result } = await mount({ root: "C:\\proj", source: "workspace" });

    expect(callsTo("C:\\proj\\src")).toHaveLength(0); // not read before the user opens it

    act(() => result.current.toggleFolder("C:\\proj\\src"));
    act(() => result.current.ensure("C:\\proj\\src"));
    await flush();
    expect(callsTo("C:\\proj\\src")).toHaveLength(1);
    expect(result.current.levelOf("C:\\proj\\src").listing?.entries.map((e) => e.name)).toEqual(["a.ts"]);

    act(() => result.current.toggleFolder("C:\\proj\\src"));
    act(() => result.current.toggleFolder("C:\\proj\\src"));
    act(() => result.current.ensure("C:\\proj\\src"));
    await flush();
    expect(callsTo("C:\\proj\\src")).toHaveLength(2); // re-expanding reads current contents (R1)
    expect(result.current.levelOf("C:\\proj\\src").listing?.entries.map((e) => e.name)).toEqual(["b.ts"]);
  });

  it("R2 toggling Show hidden re-reads the shown levels with the hidden names on, and off again", async () => {
    api.list.mockImplementation(async (path: string, showHidden: boolean) =>
      listing(path, path === "C:\\proj" ? [folder("C:\\proj\\src")] : showHidden ? [folder("C:\\proj\\src\\node_modules")] : []),
    );
    const { result } = await mount({ root: "C:\\proj", source: "workspace" });
    act(() => result.current.toggleFolder("C:\\proj\\src"));
    act(() => result.current.ensure("C:\\proj\\src"));
    await flush();

    act(() => result.current.setShowHidden(true));
    await flush();
    expect(api.list).toHaveBeenCalledWith("C:\\proj", true);
    expect(api.list).toHaveBeenCalledWith("C:\\proj\\src", true);
    expect(result.current.levelOf("C:\\proj\\src").listing?.entries.map((e) => e.name)).toEqual(["node_modules"]);

    act(() => result.current.setShowHidden(false));
    await flush();
    expect(callsTo("C:\\proj\\src").some((c) => c[1] === false)).toBe(true);
    expect(result.current.levelOf("C:\\proj\\src").listing?.entries).toEqual([]);
  });

  it("R4: Refresh re-reads the root and every expanded folder, leaving collapsed folders alone", async () => {
    let srcReads = 0;
    api.list.mockImplementation(async (path: string) => {
      if (path === "C:\\proj") return listing(path, [folder("C:\\proj\\src"), folder("C:\\proj\\closed")]);
      if (path === "C:\\proj\\closed") return listing(path, [file("C:\\proj\\closed\\inClosed.ts")]);
      srcReads += 1;
      return listing(path, [file(srcReads === 1 ? "C:\\proj\\src\\a.ts" : "C:\\proj\\src\\b.ts")]);
    });
    const { result } = await mount({ root: "C:\\proj", source: "workspace" });
    act(() => result.current.toggleFolder("C:\\proj\\src"));
    act(() => result.current.ensure("C:\\proj\\src"));
    await flush();
    expect(callsTo("C:\\proj")).toHaveLength(1);
    expect(callsTo("C:\\proj\\src")).toHaveLength(1);
    expect(result.current.levelOf("C:\\proj\\src").listing?.entries.map((e) => e.name)).toEqual(["a.ts"]);

    api.list.mockClear();
    act(() => result.current.refresh());
    await flush();
    expect(callsTo("C:\\proj")).toHaveLength(1);
    expect(callsTo("C:\\proj\\src")).toHaveLength(1);
    expect(callsTo("C:\\proj\\closed")).toHaveLength(0);
    expect(result.current.levelOf("C:\\proj\\src").listing?.entries.map((e) => e.name)).toEqual(["b.ts"]);
  });

  it("R2 a folder that cannot be read becomes a locked level instead of a thrown error", async () => {
    api.list.mockImplementation(async (path: string) => {
      if (path === "C:\\proj\\secret") throw new Error("Access denied");
      return listing(path, path === "C:\\proj" ? [folder("C:\\proj\\secret", true)] : []);
    });
    const { result } = await mount({ root: "C:\\proj", source: "workspace" });

    act(() => result.current.toggleFolder("C:\\proj\\secret"));
    act(() => result.current.ensure("C:\\proj\\secret"));
    await flush();
    expect(result.current.levelOf("C:\\proj\\secret").locked).toBe(true);
    expect(result.current.levelOf("C:\\proj\\secret").listing).toBeNull();
  });

  it("A1 keeps the visible total and truncated flag and does not re-read a level on re-render", async () => {
    api.list.mockImplementation(async (path: string) =>
      listing(path, [file("C:\\proj\\a.ts")], { total: 1200, truncated: true }),
    );
    const { result, rerender } = await mount({ root: "C:\\proj", source: "workspace" });
    expect(result.current.rootLevel.listing?.total).toBe(1200);
    expect(result.current.rootLevel.listing?.truncated).toBe(true);
    expect(api.list).toHaveBeenCalledTimes(1);

    rerender({ root: "C:\\proj", source: "workspace" });
    await flush();
    expect(api.list).toHaveBeenCalledTimes(1); // cached, not read on every render
  });

  it("A1 caches at most 100 levels and evicts the least recently used", async () => {
    const { result } = await mount({ root: "C:\\proj", source: "workspace" });
    await act(async () => {
      for (let i = 0; i < MAX_CACHED_LEVELS + 1; i += 1) result.current.ensure(`C:\\proj\\f${i}`);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.levelOf(`C:\\proj\\f${MAX_CACHED_LEVELS}`).listing).not.toBeNull();
    expect(result.current.levelOf("C:\\proj\\f0").listing).toBeNull(); // the oldest was dropped
  });

  it("R5 Up climbs a Misc folder one level at a time until the drive list", async () => {
    const { result } = await mount({ root: "C:\\Users\\me\\proj", source: "misc" });
    expect(result.current.canGoUp).toBe(true);

    act(() => result.current.up());
    expect(result.current.currentRoot).toBe("C:\\Users\\me");
    act(() => result.current.up());
    act(() => result.current.up());
    expect(result.current.currentRoot).toBe("C:\\");
    act(() => result.current.up());
    await flush();

    expect(result.current.atDrives).toBe(true);
    expect(result.current.canGoUp).toBe(false);
    expect(api.drives).toHaveBeenCalledTimes(1);
    expect(result.current.drives.map((d) => d.name)).toEqual(["C:"]);

    act(() => result.current.openDrive({ name: "D:", path: "D:\\", isDir: true, locked: false }));
    await flush();
    expect(result.current.atDrives).toBe(false);
    expect(result.current.currentRoot).toBe("D:\\");
  });

  it("R5 a Misc file at the root of a drive reaches the drive list in one Up", async () => {
    const { result } = await mount({ root: "D:\\", source: "misc" });
    act(() => result.current.up());
    await flush();
    expect(result.current.atDrives).toBe(true);
  });

  it("R4 an app root offers no Up, so its top folder stays the app root", async () => {
    const { result } = await mount({ root: "C:\\proj", source: "workspace" });
    expect(result.current.canGoUp).toBe(false);
    act(() => result.current.up());
    expect(result.current.currentRoot).toBe("C:\\proj");
    expect(result.current.atDrives).toBe(false);
  });

  it("R4/R5 a change of view, app or active tab discards Up navigation and returns to the automatic root", async () => {
    const { result, rerender } = await mount({ root: "C:\\a\\b", source: "misc", resetKey: "editor:tab1" });
    act(() => result.current.up());
    expect(result.current.currentRoot).toBe("C:\\a");

    rerender({ root: "C:\\c\\d", source: "misc", resetKey: "editor:tab2" });
    await flush();
    expect(result.current.currentRoot).toBe("C:\\c\\d");
    expect(result.current.atDrives).toBe(false);
    expect(api.list).toHaveBeenLastCalledWith("C:\\c\\d", false);
  });

  it("R13 a home root offers Up that climbs one folder at a time until the drive list", async () => {
    const { result } = await mount({ root: "C:\\Users\\me", source: "home" });
    expect(result.current.canGoUp).toBe(true);

    act(() => result.current.up());
    expect(result.current.currentRoot).toBe("C:\\Users");
    act(() => result.current.up());
    expect(result.current.currentRoot).toBe("C:\\");
    act(() => result.current.up());
    await flush();

    expect(result.current.atDrives).toBe(true);
    expect(result.current.canGoUp).toBe(false);
    expect(api.drives).toHaveBeenCalledTimes(1);
    expect(result.current.drives.map((d) => d.name)).toEqual(["C:"]);
  });

  it("R13 a drive that cannot be read shows as locked when opened instead of raising", async () => {
    api.list.mockImplementation(async (path: string) => {
      if (path === "D:\\") throw new Error("The device is not ready");
      return listing(path);
    });
    const { result } = await mount({ root: "C:\\Users\\me", source: "home" });

    act(() => result.current.openDrive({ name: "D:", path: "D:\\", isDir: true, locked: false }));
    await flush();

    expect(result.current.atDrives).toBe(false);
    expect(result.current.currentRoot).toBe("D:\\");
    expect(result.current.rootLevel.locked).toBe(true);
  });

  it("R13 a drive removed between listing and opening is reported without breaking the tree", async () => {
    api.list.mockImplementation(async (path: string) => {
      if (path === "D:\\") throw new Error("The system cannot find the drive specified.");
      return listing(path);
    });
    const { result, rerender } = await mount({ root: "C:\\Users\\me", source: "home" });

    act(() => result.current.openDrive({ name: "D:", path: "D:\\", isDir: true, locked: false }));
    await flush();
    expect(result.current.rootLevel.locked).toBe(true);

    // Browsing elsewhere still works: the removed drive left a locked level, not a broken tree.
    rerender({ root: "C:\\Users\\me", source: "home", resetKey: "back" });
    await flush();
    expect(result.current.currentRoot).toBe("C:\\Users\\me");
    expect(result.current.rootLevel.locked).toBe(false);
  });

  it("R13 an unreadable home folder shows a locked level and the rest keeps working", async () => {
    api.list.mockImplementation(async (path: string) => {
      if (path === "C:\\Users\\me") throw new Error("Access denied");
      return listing(path);
    });
    const { result } = await mount({ root: "C:\\Users\\me", source: "home" });
    expect(result.current.rootLevel.locked).toBe(true);
    expect(result.current.canGoUp).toBe(true);

    act(() => result.current.up());
    await flush();
    expect(result.current.currentRoot).toBe("C:\\Users");
    expect(result.current.rootLevel.locked).toBe(false);
  });

  it("A1 with no root nothing applies, so no folder is read", async () => {
    const { result } = await mount({ root: null, source: "none" });
    expect(result.current.currentRoot).toBeNull();
    expect(result.current.rootLevel.listing).toBeNull();
    expect(api.list).not.toHaveBeenCalled();
    expect(api.drives).not.toHaveBeenCalled();
  });

  it("R9 reloadFolder re-reads only the folder an operation touched", async () => {
    api.list.mockImplementation(async (path: string) =>
      listing(path, path === "C:\\proj" ? [folder("C:\\proj\\a"), folder("C:\\proj\\b")] : []),
    );
    const { result } = await mount({ root: "C:\\proj", source: "workspace" });
    act(() => result.current.toggleFolder("C:\\proj\\a"));
    act(() => result.current.ensure("C:\\proj\\a"));
    act(() => result.current.toggleFolder("C:\\proj\\b"));
    act(() => result.current.ensure("C:\\proj\\b"));
    await flush();

    api.list.mockClear();
    act(() => result.current.reloadFolder("C:\\proj\\a"));
    await flush();
    expect(callsTo("C:\\proj\\a")).toHaveLength(1);
    expect(callsTo("C:\\proj\\b")).toHaveLength(0);
    expect(callsTo("C:\\proj")).toHaveLength(0);

    api.list.mockClear();
    act(() => result.current.reloadFolder("C:\\proj"));
    await flush();
    expect(callsTo("C:\\proj")).toHaveLength(1);
    expect(callsTo("C:\\proj\\a")).toHaveLength(0);
  });

  it("R9 reloadFolder leaves an unshown folder and the drive list alone", async () => {
    const { result } = await mount({ root: "D:\\", source: "misc" });
    api.list.mockClear();

    act(() => result.current.reloadFolder("D:\\never"));
    await flush();
    expect(callsTo("D:\\never")).toHaveLength(0);

    act(() => result.current.up());
    await flush();
    expect(result.current.atDrives).toBe(true);
    api.list.mockClear();
    act(() => result.current.reloadFolder("D:\\"));
    await flush();
    expect(api.list).not.toHaveBeenCalled();
  });

  it("R9 forgetUnder drops the cached subtree under a renamed, moved or deleted item", async () => {
    api.list.mockImplementation(async (path: string) =>
      listing(path, path === "C:\\proj" ? [folder("C:\\proj\\lib"), folder("C:\\proj\\other")] : []),
    );
    const { result } = await mount({ root: "C:\\proj", source: "workspace" });
    act(() => result.current.toggleFolder("C:\\proj\\lib"));
    act(() => result.current.ensure("C:\\proj\\lib"));
    act(() => result.current.toggleFolder("C:\\proj\\other"));
    act(() => result.current.ensure("C:\\proj\\other"));
    await flush();
    expect(result.current.levelOf("C:\\proj\\lib").listing).not.toBeNull();

    act(() => result.current.forgetUnder("C:\\proj\\lib"));
    expect(result.current.levelOf("C:\\proj\\lib").listing).toBeNull();
    expect(result.current.isExpanded("C:\\proj\\lib")).toBe(false);
    expect(result.current.levelOf("C:\\proj\\other").listing).not.toBeNull();
    expect(result.current.isExpanded("C:\\proj\\other")).toBe(true);
  });

  it("R3: the root starts as loading on mount so its first paint is not blank", async () => {
    api.list.mockImplementation(() => new Promise(() => {}));
    const { result } = mountExceptFlush({ root: "C:\\proj", source: "workspace" });

    expect(result.current.rootLevel.loading).toBe(true);
    expect(result.current.rootLevel.listing).toBeNull();
    await flush();
    expect(api.list).toHaveBeenCalledWith("C:\\proj", false);
  });

  it("R3: expanding a folder seeds a loading level before its read is even requested", async () => {
    api.list.mockImplementation(async (path: string) =>
      listing(path, path === "C:\\proj" ? [folder("C:\\proj\\src")] : [file("C:\\proj\\src\\a.ts")]),
    );
    const { result } = await mount({ root: "C:\\proj", source: "workspace" });

    act(() => result.current.toggleFolder("C:\\proj\\src"));
    // Seeded in the same update, so Loading shows even before FolderBody's ensure() runs.
    expect(result.current.levelOf("C:\\proj\\src").loading).toBe(true);
    expect(result.current.levelOf("C:\\proj\\src").listing).toBeNull();
    expect(callsTo("C:\\proj\\src")).toHaveLength(0);

    act(() => result.current.ensure("C:\\proj\\src"));
    await flush();
    expect(callsTo("C:\\proj\\src")).toHaveLength(1);
    expect(result.current.levelOf("C:\\proj\\src").listing?.entries.map((e) => e.name)).toEqual(["a.ts"]);
  });

  it("R1/R2 a re-expanded parent whose nested folder is still marked expanded reads the nested subtree fresh", async () => {
    const parent = "C:\\proj\\parent";
    const child = `${parent}\\child`;
    let childReads = 0;
    api.list.mockImplementation(async (path: string) => {
      if (path === "C:\\proj") return listing(path, [folder(parent)]);
      if (path === parent) return listing(path, [folder(child)]);
      childReads += 1;
      return listing(child, [file(childReads === 1 ? `${child}\\old.ts` : `${child}\\new.ts`)]);
    });
    const { result } = await mount({ root: "C:\\proj", source: "workspace" });
    act(() => result.current.toggleFolder(parent));
    act(() => result.current.ensure(parent));
    await flush();
    act(() => result.current.toggleFolder(child));
    act(() => result.current.ensure(child));
    await flush();
    expect(result.current.watchPaths).toEqual(["C:\\proj", parent, child]);
    expect(result.current.levelOf(child).listing?.entries.map((e) => e.name)).toEqual(["old.ts"]);

    act(() => result.current.toggleFolder(parent)); // collapse parent: nested child is not watched
    expect(result.current.watchPaths).toEqual(["C:\\proj"]);
    expect(result.current.isExpanded(child)).toBe(true); // nested flag retained, as the nested row stays marked

    act(() => result.current.toggleFolder(parent)); // re-expand parent
    act(() => result.current.ensure(parent));
    await flush();
    expect(result.current.watchPaths).toEqual(["C:\\proj", parent, child]);
    act(() => result.current.ensure(child)); // nested FolderBody mounts again and reads fresh
    await flush();
    expect(result.current.levelOf(child).listing?.entries.map((e) => e.name)).toEqual(["new.ts"]);
    expect(childReads).toBe(2);
  });

  it("R8: a locked or truncated automatic listing keeps expanded children and their cached levels", async () => {
    const src = "C:\\proj\\src";
    let rootListing: ExplorerListing | null = null;
    api.list.mockImplementation(async (path: string) => {
      if (path === "C:\\proj") return rootListing ?? listing(path, [folder(src)]);
      if (path === src) return listing(path, [file(`${src}\\a.ts`)]);
      return listing(path);
    });
    const { result } = await mount({ root: "C:\\proj", source: "workspace" });
    act(() => result.current.toggleFolder(src));
    act(() => result.current.ensure(src));
    await flush();
    expect(result.current.isExpanded(src)).toBe(true);
    expect(result.current.levelOf(src).listing?.entries.map((e) => e.name)).toEqual(["a.ts"]);

    rootListing = listing("C:\\proj", [], { locked: true });
    act(() => result.current.applyExternalChange("C:\\proj"));
    await flush();
    expect(result.current.rootLevel.locked).toBe(true);
    expect(result.current.isExpanded(src)).toBe(true);
    expect(result.current.levelOf(src).listing?.entries.map((e) => e.name)).toEqual(["a.ts"]);

    rootListing = listing("C:\\proj", [file("C:\\proj\\zzz.ts")], { total: 1500, truncated: true });
    act(() => result.current.applyExternalChange("C:\\proj"));
    await flush();
    expect(result.current.rootLevel.listing?.truncated).toBe(true);
    expect(result.current.isExpanded(src)).toBe(true);
    expect(result.current.levelOf(src).listing?.entries.map((e) => e.name)).toEqual(["a.ts"]);
  });

  it("R1: reopening a collapsed folder reads current on-disk contents instead of the cached listing", async () => {
    let reads = 0;
    api.list.mockImplementation(async (path: string) => {
      if (path === "C:\\proj") return listing(path, [folder("C:\\proj\\src")]);
      reads += 1;
      return listing(path, [file(reads === 1 ? "C:\\proj\\src\\a.ts" : "C:\\proj\\src\\fresh.ts")], {
        total: 1,
      });
    });
    const { result } = await mount({ root: "C:\\proj", source: "workspace" });
    act(() => result.current.toggleFolder("C:\\proj\\src"));
    act(() => result.current.ensure("C:\\proj\\src"));
    await flush();

    act(() => result.current.toggleFolder("C:\\proj\\src")); // collapse
    act(() => result.current.toggleFolder("C:\\proj\\src")); // reopen
    act(() => result.current.ensure("C:\\proj\\src"));
    await flush();

    expect(result.current.levelOf("C:\\proj\\src").loading).toBe(false);
    expect(result.current.levelOf("C:\\proj\\src").listing?.entries.map((e) => e.name)).toEqual(["fresh.ts"]);
    expect(callsTo("C:\\proj\\src")).toHaveLength(2);
  });

  it("R8/R7 an older in-flight level reply is discarded when a newer notice is already pending", async () => {
    const root = "C:\\proj";
    const src = `${root}\\src`;
    api.list.mockImplementation(async (path: string) =>
      path === root ? listing(root, [folder(src)]) : listing(src, [file(`${src}\\old.ts`)]),
    );
    const { result } = await mount({ root, source: "workspace" });
    act(() => result.current.toggleFolder(src));
    act(() => result.current.ensure(src));
    await flush();

    const pending: Array<(value: ExplorerListing) => void> = [];
    api.list.mockImplementation(
      (path: string) =>
        new Promise<ExplorerListing>((resolve) => {
          if (path === src) pending.push(resolve);
        }),
    );
    await act(async () => {
      result.current.applyExternalChange(src);
      await Promise.resolve();
    });
    expect(pending).toHaveLength(1);

    act(() => result.current.applyExternalChange(src)); // newer notice while first read runs
    expect(pending).toHaveLength(1);

    await act(async () => {
      pending[0](listing(src, [file(`${src}\\stale.ts`)]));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.levelOf(src).listing?.entries.map((e) => e.name)).toEqual(["old.ts"]);
    expect(pending).toHaveLength(2);

    await act(async () => {
      pending[1](listing(src, [file(`${src}\\fresh.ts`)]));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.levelOf(src).listing?.entries.map((e) => e.name)).toEqual(["fresh.ts"]);
  });

  it("R8 an older in-flight root reply is discarded when a newer notice is already pending", async () => {
    const root = "C:\\proj";
    api.list.mockImplementation(async () => listing(root, [file(`${root}\\old.ts`)]));
    const { result } = await mount({ root, source: "workspace" });
    expect(result.current.rootLevel.listing?.entries.map((e) => e.name)).toEqual(["old.ts"]);

    const pending: Array<(value: ExplorerListing) => void> = [];
    api.list.mockImplementation(
      () =>
        new Promise<ExplorerListing>((resolve) => {
          pending.push(resolve);
        }),
    );
    await act(async () => {
      result.current.applyExternalChange(root);
      await Promise.resolve();
    });
    expect(pending).toHaveLength(1);

    act(() => result.current.applyExternalChange(root));
    await act(async () => {
      pending[0](listing(root, [file(`${root}\\stale.ts`)]));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.rootLevel.listing?.entries.map((e) => e.name)).toEqual(["old.ts"]);
    expect(pending).toHaveLength(2);

    await act(async () => {
      pending[1](listing(root, [file(`${root}\\fresh.ts`)]));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.rootLevel.listing?.entries.map((e) => e.name)).toEqual(["fresh.ts"]);
  });

  it("R5/R8 a change under a folder reported gone in the same batch is never re-listed", async () => {
    const root = "C:\\proj";
    const lib = `${root}\\lib`;
    const sub = `${lib}\\sub`;
    api.list.mockImplementation(async (path: string) => {
      if (path === root) return listing(root, [folder(lib)]);
      if (path === lib) return listing(lib, [folder(sub)]);
      return listing(sub, [file(`${sub}\\a.ts`)]);
    });
    const { result } = await mount({ root, source: "workspace" });
    for (const path of [lib, sub]) {
      act(() => result.current.toggleFolder(path));
      act(() => result.current.ensure(path));
    }
    await flush();
    expect(result.current.isExpanded(sub)).toBe(true);

    api.list.mockClear();
    api.list.mockImplementation(async (path: string) => listing(path, []));
    await act(async () => {
      result.current.applyExternalChanges([
        { path: lib, gone: true },
        { path: sub, gone: false },
      ]);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(callsTo(root)).toHaveLength(1);
    expect(callsTo(lib)).toHaveLength(0);
    expect(callsTo(sub)).toHaveLength(0);
    expect(result.current.isExpanded(lib)).toBe(false);
    expect(result.current.isExpanded(sub)).toBe(false);
  });

  it("R7 a notice or re-read after unmount starts no listing", async () => {
    const root = "C:\\proj";
    const src = `${root}\\src`;
    api.list.mockImplementation(async (path: string) =>
      path === root ? listing(root, [folder(src)]) : listing(src, [file(`${src}\\a.ts`)]),
    );
    const view = await mount({ root, source: "workspace" });
    view.unmount();
    await flush();
    api.list.mockClear();

    await act(async () => {
      view.result.current.applyExternalChanges([{ path: root, gone: false }]);
      view.result.current.ensure(src);
      await Promise.resolve();
    });
    expect(api.list).not.toHaveBeenCalled();
  });
});

describe("useExplorer: listing calls as tasks (R6)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    taskRegistry.reset();
  });
  afterEach(() => {
    act(() => taskRegistry.reset());
    vi.useRealTimers();
  });

  it("R6: a folder listing the user waits on is a task, and a background re-read stays silent", async () => {
    let answerRoot!: (v: ExplorerListing) => void;
    api.list.mockImplementationOnce(
      () =>
        new Promise<ExplorerListing>((resolve) => {
          answerRoot = resolve;
        }),
    );
    const { result } = mountExceptFlush({ root: "C:\\proj", source: "home" });

    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "explorer:list:C:\\proj", label: "Listing proj", state: "running" }),
      ]),
    );
    act(() => void vi.advanceTimersByTime(TASK_SHOW_DELAY_MS));
    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: "explorer:list:C:\\proj", visible: true })]),
    );
    await act(async () => answerRoot(listing("C:\\proj", [folder("C:\\proj\\src")])));
    await flush();
    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: "explorer:list:C:\\proj", state: "done" })]),
    );

    let answerChild!: (v: ExplorerListing) => void;
    api.list.mockImplementationOnce(
      () =>
        new Promise<ExplorerListing>((resolve) => {
          answerChild = resolve;
        }),
    );
    act(() => result.current.toggleFolder("C:\\proj\\src"));
    act(() => result.current.ensure("C:\\proj\\src"));
    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "explorer:list:C:\\proj\\src", label: "Listing src", state: "running" }),
      ]),
    );
    act(() => void vi.advanceTimersByTime(TASK_SHOW_DELAY_MS));
    await act(async () => answerChild(listing("C:\\proj\\src", [file("C:\\proj\\src\\a.ts")])));
    await flush();
    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: "explorer:list:C:\\proj\\src", state: "done" })]),
    );

    act(() => taskRegistry.reset());
    api.list.mockImplementationOnce(() => new Promise<ExplorerListing>(() => {}));
    await act(async () => {
      result.current.applyExternalChanges([{ path: "C:\\proj", gone: false }]);
      await Promise.resolve();
    });
    expect(api.list).toHaveBeenCalledWith("C:\\proj", false);
    expect(taskRegistry.getSnapshot()).toEqual([]);
  });

  it("R6: the drive list is a task while it is being read", async () => {
    let answerDrives!: (v: ExplorerEntry[]) => void;
    api.drives.mockImplementationOnce(
      () =>
        new Promise<ExplorerEntry[]>((resolve) => {
          answerDrives = resolve;
        }),
    );
    const { result } = await mount({ root: "C:\\", source: "home" });

    act(() => result.current.up());
    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "explorer:drives", label: "Listing drives", state: "running" }),
      ]),
    );
    act(() => void vi.advanceTimersByTime(TASK_SHOW_DELAY_MS));
    await act(async () => answerDrives([{ name: "C:", path: "C:\\", isDir: true, locked: false }]));
    await flush();
    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: "explorer:drives", state: "done" })]),
    );
    expect(result.current.drives).toHaveLength(1);
  });
});
