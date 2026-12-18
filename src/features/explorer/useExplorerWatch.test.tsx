import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExplorerEntry, ExplorerFsChanged, ExplorerListing } from "../../api/explorer";

const api = vi.hoisted(() => ({
  list: vi.fn(),
  drives: vi.fn(),
  watch: vi.fn(),
  onFsChanged: vi.fn(),
}));
vi.mock("../../api/explorer", () => ({ explorerApi: api }));

import { useExplorer } from "./useExplorer";
import { useExplorerWatch } from "./useExplorerWatch";

type Handler = (changed: ExplorerFsChanged) => void;

let handlers: Handler[] = [];
let unlisten: ReturnType<typeof vi.fn>;

const file = (path: string): ExplorerEntry => ({
  name: path.split("\\").pop() ?? path,
  path,
  isDir: false,
  locked: false,
});
const folder = (path: string): ExplorerEntry => ({
  name: path.split("\\").pop() ?? path,
  path,
  isDir: true,
  locked: false,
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
    await Promise.resolve();
  });

interface WatchProps {
  root: string | null;
  active?: boolean;
  source?: "workspace" | "misc" | "home" | "none";
  resetKey?: string;
}

const useWatched = (props: WatchProps) => {
  const explorer = useExplorer({
    root: props.root,
    source: props.source ?? "workspace",
    resetKey: props.resetKey,
  });
  useExplorerWatch({ explorer, active: props.active ?? true });
  return explorer;
};

const mount = async (root: string, extra: Partial<WatchProps> = {}) => {
  const hook = renderHook((props: WatchProps) => useWatched(props), {
    initialProps: { root, ...extra },
  });
  await flush();
  return hook;
};

const emit = async (changes: ExplorerFsChanged["changes"]) => {
  await act(async () => {
    for (const handler of [...handlers]) handler({ changes });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
};

const callsTo = (path: string) => api.list.mock.calls.filter((call) => call[0] === path);
const lastWatched = () => {
  const calls = api.watch.mock.calls;
  return calls.length ? (calls[calls.length - 1][0] as string[]) : null;
};

beforeEach(() => {
  api.list.mockReset();
  api.drives.mockReset();
  api.watch.mockReset();
  api.onFsChanged.mockReset();
  handlers = [];
  unlisten = vi.fn();
  api.drives.mockResolvedValue([]);
  api.watch.mockResolvedValue(undefined);
  api.onFsChanged.mockImplementation(async (cb: Handler) => {
    handlers.push(cb);
    return unlisten;
  });
  api.list.mockImplementation(async (path: string) => listing(path));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useExplorerWatch", () => {
  it("R1/R3 an external notice re-reads only the affected shown folder and updates its rows", async () => {
    const root = "C:\\proj";
    const lib = `${root}\\lib`;
    const src = `${root}\\src`;
    api.list.mockImplementation(async (path: string) => {
      if (path === root) return listing(root, [folder(lib), folder(src)]);
      if (path === lib) return listing(lib, [file(`${lib}\\b.ts`)]);
      return listing(src, [file(`${src}\\a.ts`)]);
    });
    const { result } = await mount(root);
    act(() => result.current.toggleFolder(src));
    act(() => result.current.ensure(src));
    act(() => result.current.toggleFolder(lib));
    act(() => result.current.ensure(lib));
    await flush();
    expect(result.current.isExpanded(src)).toBe(true);
    expect(result.current.isExpanded(lib)).toBe(true);

    api.list.mockClear();
    api.list.mockImplementation(async (path: string) =>
      path === src ? listing(src, [folder(`${src}\\sub`), file(`${src}\\new.ts`)]) : listing(path),
    );
    await emit([{ path: src, gone: false }]);

    expect(callsTo(src)).toHaveLength(1);
    expect(callsTo(root)).toHaveLength(0);
    expect(callsTo(lib)).toHaveLength(0);
    expect(result.current.levelOf(src).listing?.entries.map((e) => e.name)).toEqual(["sub", "new.ts"]);
    expect(result.current.isExpanded(src)).toBe(true);
    expect(result.current.isExpanded(lib)).toBe(true);
  });

  it("R3 a notice batch re-reads each affected folder once and never untouched expanded ones", async () => {
    const root = "C:\\proj";
    const a = `${root}\\a`;
    const b = `${root}\\b`;
    const c = `${root}\\c`;
    api.list.mockImplementation(async (path: string) =>
      path === root ? listing(root, [folder(a), folder(b), folder(c)]) : listing(path, [file(`${path}\\x.ts`)]),
    );
    const { result } = await mount(root);
    for (const folderPath of [a, b, c]) {
      act(() => result.current.toggleFolder(folderPath));
      act(() => result.current.ensure(folderPath));
    }
    await flush();
    api.list.mockClear();

    await emit([
      { path: a, gone: false },
      { path: a, gone: false },
      { path: b, gone: false },
    ]);
    expect(callsTo(a)).toHaveLength(1);
    expect(callsTo(b)).toHaveLength(1);
    expect(callsTo(c)).toHaveLength(0);
    expect(callsTo(root)).toHaveLength(0);
  });

  it("R2 collapsing stops watching the folder, discards its notices, and re-expanding reads it fresh", async () => {
    const root = "C:\\proj";
    const src = `${root}\\src`;
    let srcEntries = [file(`${src}\\a.ts`)];
    api.list.mockImplementation(async (path: string) =>
      path === root ? listing(root, [folder(src)]) : listing(path, srcEntries),
    );
    const { result } = await mount(root);
    act(() => result.current.toggleFolder(src));
    act(() => result.current.ensure(src));
    await flush();
    expect(lastWatched()).toEqual([root, src]);

    act(() => result.current.toggleFolder(src));
    await flush();
    expect(lastWatched()).toEqual([root]);

    api.list.mockClear();
    await emit([{ path: src, gone: false }]);
    expect(api.list).not.toHaveBeenCalled();

    srcEntries = [file(`${src}\\fresh.ts`)];
    act(() => result.current.toggleFolder(src));
    act(() => result.current.ensure(src));
    await flush();
    expect(callsTo(src)).toHaveLength(1);
    expect(result.current.levelOf(src).listing?.entries.map((e) => e.name)).toEqual(["fresh.ts"]);
    expect(lastWatched()).toEqual([root, src]);
  });

  it("R2 Show hidden stops watching a hidden folder and turning it on watches it again", async () => {
    const root = "C:\\proj";
    const hidden = `${root}\\node_modules`;
    api.list.mockImplementation(async (path: string, showHidden: boolean) => {
      if (path === root) return listing(root, showHidden ? [folder(hidden)] : []);
      return listing(path, [file(`${path}\\x.js`)]);
    });
    const { result } = await mount(root);
    act(() => result.current.setShowHidden(true));
    await flush();
    act(() => result.current.toggleFolder(hidden));
    act(() => result.current.ensure(hidden));
    await flush();
    expect(lastWatched()).toEqual([root, hidden]);

    act(() => result.current.setShowHidden(false));
    await flush();
    expect(lastWatched()).toEqual([root]);
    api.list.mockClear();
    await emit([{ path: hidden, gone: false }]);
    expect(api.list).not.toHaveBeenCalled();

    act(() => result.current.setShowHidden(true));
    await flush();
    expect(lastWatched()).toEqual([root, hidden]);
    api.list.mockClear();
    await emit([{ path: hidden, gone: false }]);
    expect(callsTo(hidden)).toHaveLength(1);
  });

  it("R2 a root change watches only the new root and ignores stale notices for the old one", async () => {
    const oldRoot = "C:\\old";
    const newRoot = "C:\\new";
    api.list.mockImplementation(async (path: string) => {
      if (path === oldRoot) return listing(oldRoot, [folder(`${oldRoot}\\src`)]);
      if (path === newRoot) return listing(newRoot, [folder(`${newRoot}\\sub`)]);
      return listing(path, [file(`${path}\\a.ts`)]);
    });
    const { result, rerender } = await mount(oldRoot);
    act(() => result.current.toggleFolder(`${oldRoot}\\src`));
    act(() => result.current.ensure(`${oldRoot}\\src`));
    await flush();
    expect(lastWatched()).toEqual([oldRoot, `${oldRoot}\\src`]);

    rerender({ root: newRoot, active: true, resetKey: "other-workspace" });
    await flush();
    expect(lastWatched()).toEqual([newRoot]);

    api.list.mockClear();
    await emit([
      { path: oldRoot, gone: false },
      { path: `${oldRoot}\\src`, gone: false },
    ]);
    expect(api.list).not.toHaveBeenCalled();

    await emit([{ path: newRoot, gone: false }]);
    expect(callsTo(newRoot)).toHaveLength(1);
  });

  it("R1/R2 while the drive list is shown no folder is watched and notices do not update rows", async () => {
    const drive = "D:\\";
    const { result } = await mount(drive, { source: "misc" });
    expect(lastWatched()).toEqual([drive]);

    act(() => result.current.up());
    await flush();
    expect(result.current.atDrives).toBe(true);
    expect(lastWatched()).toEqual([]);

    api.list.mockClear();
    await emit([{ path: drive, gone: false }]);
    expect(api.list).not.toHaveBeenCalled();
  });

  it("R3 an automatic re-read keeps the listing's folders-first order and truncated caps", async () => {
    const root = "C:\\proj";
    const src = `${root}\\src`;
    let entries = [folder(`${src}\\bin`), file(`${src}\\A.txt`)];
    api.list.mockImplementation(async (path: string) => {
      if (path === root) return listing(root, [folder(src)]);
      return listing(src, entries, { total: 1200, truncated: true });
    });
    const { result } = await mount(root);
    act(() => result.current.toggleFolder(src));
    act(() => result.current.ensure(src));
    await flush();
    expect(result.current.levelOf(src).listing?.entries.map((e) => e.name)).toEqual(["bin", "A.txt"]);
    expect(result.current.levelOf(src).listing?.truncated).toBe(true);

    entries = [folder(`${src}\\aaa`), file(`${src}\\B.txt`)];
    api.list.mockClear();
    await emit([{ path: src, gone: false }]);
    expect(callsTo(src)).toHaveLength(1);
    expect(api.list).toHaveBeenCalledWith(src, false);
    const read = result.current.levelOf(src).listing;
    expect(read?.entries.map((e) => e.name)).toEqual(["aaa", "B.txt"]);
    expect(read?.total).toBe(1200);
    expect(read?.truncated).toBe(true);
  });

  it("R3 an automatic re-read still filters hidden names when Show hidden is off", async () => {
    const root = "C:\\proj";
    api.list.mockImplementation(async (path: string, showHidden: boolean) =>
      listing(path, path === root && showHidden ? [folder(`${root}\\node_modules`)] : [file(`${root}\\a.ts`)]),
    );
    const { result } = await mount(root);
    expect(result.current.rootLevel.listing?.entries.map((e) => e.name)).toEqual(["a.ts"]);
    expect(result.current.showHidden).toBe(false);

    await emit([{ path: root, gone: false }]);
    expect(result.current.rootLevel.listing?.entries.map((e) => e.name)).toEqual(["a.ts"]);
    expect(result.current.showHidden).toBe(false);
    expect(result.current.isExpanded(`${root}\\node_modules`)).toBe(false);
  });

  it("R5 an external delete of a deep expanded folder drops its subtree, its rows and its watch", async () => {
    const root = "C:\\proj";
    const lib = `${root}\\lib`;
    const sub = `${lib}\\sub`;
    const deep = `${sub}\\deep`;
    api.list.mockImplementation(async (path: string) => {
      if (path === root) return listing(root, [folder(lib)]);
      if (path === lib) return listing(lib, [folder(sub)]);
      if (path === sub) return listing(sub, [folder(deep)]);
      return listing(deep, [file(`${deep}\\x.ts`)]);
    });
    const { result } = await mount(root);
    for (const path of [lib, sub, deep]) {
      act(() => result.current.toggleFolder(path));
      act(() => result.current.ensure(path));
    }
    await flush();
    expect(lastWatched()).toEqual([root, lib, sub, deep]);

    api.list.mockClear();
    api.list.mockImplementation(async (path: string) => listing(path, []));
    await emit([
      { path: root, gone: false },
      { path: lib, gone: true },
      { path: sub, gone: true },
      { path: deep, gone: true },
    ]);

    expect(callsTo(root)).toHaveLength(1);
    expect(result.current.isExpanded(lib)).toBe(false);
    expect(result.current.isExpanded(sub)).toBe(false);
    expect(result.current.isExpanded(deep)).toBe(false);
    expect(result.current.levelOf(lib).listing).toBeNull();
    expect(result.current.levelOf(sub).listing).toBeNull();
    expect(result.current.watchPaths).toEqual([root]);
    expect(lastWatched()).toEqual([root]);
  });

  it("R5 a case-only external rename leaves one fresh collapsed row and drops the old expansion", async () => {
    const root = "C:\\proj";
    const oldPath = `${root}\\Foo`;
    const newPath = `${root}\\foo`;
    let rootEntries = [folder(oldPath)];
    api.list.mockImplementation(async (path: string) =>
      path === root ? listing(root, rootEntries) : listing(path, [file(`${path}\\a.ts`)]),
    );
    const { result } = await mount(root);
    act(() => result.current.toggleFolder(oldPath));
    act(() => result.current.ensure(oldPath));
    await flush();
    expect(result.current.isExpanded(oldPath)).toBe(true);

    rootEntries = [folder(newPath)];
    await emit([{ path: root, gone: false }]);

    expect(result.current.rootLevel.listing?.entries.map((e) => e.path)).toEqual([newPath]);
    expect(result.current.isExpanded(oldPath)).toBe(false);
    expect(result.current.isExpanded(newPath)).toBe(false);
    expect(result.current.levelOf(oldPath).listing).toBeNull();
    expect(result.current.watchPaths).toEqual([root]);
  });

  it("R5 a gone root keeps its configured path and shows the locked state on the next read", async () => {
    const root = "C:\\proj";
    api.list.mockImplementation(async (path: string) =>
      path === root ? listing(root, [folder(`${root}\\lib`)]) : listing(path, []),
    );
    const { result } = await mount(root);
    act(() => result.current.toggleFolder(`${root}\\lib`));
    act(() => result.current.ensure(`${root}\\lib`));
    await flush();

    api.list.mockImplementation(async (path: string) =>
      path === root ? listing(root, [], { locked: true }) : listing(path, []),
    );
    await emit([{ path: root, gone: true }]);

    expect(result.current.currentRoot).toBe(root);
    expect(result.current.rootLevel.locked).toBe(true);
    expect(result.current.rootLevel.listing?.locked).toBe(true);
    expect(result.current.isExpanded(`${root}\\lib`)).toBe(false);
  });

  it("R8 an automatic re-read that becomes empty or unreadable shows that state without disturbing siblings", async () => {
    const root = "C:\\proj";
    const a = `${root}\\a`;
    const b = `${root}\\b`;
    api.list.mockImplementation(async (path: string) => {
      if (path === root) return listing(root, [folder(a), folder(b)]);
      return listing(path, [file(`${path}\\x.ts`)]);
    });
    const { result } = await mount(root);
    for (const path of [a, b]) {
      act(() => result.current.toggleFolder(path));
      act(() => result.current.ensure(path));
    }
    await flush();

    api.list.mockImplementation(async (path: string) => listing(path, []));
    await emit([{ path: a, gone: false }]);
    expect(result.current.levelOf(a).listing?.entries).toEqual([]);
    expect(result.current.levelOf(a).loading).toBe(false);
    expect(result.current.levelOf(b).listing?.entries.map((e) => e.name)).toEqual(["x.ts"]);

    api.list.mockImplementation(async (path: string) => {
      if (path === a) throw new Error("Access denied");
      return listing(path, [file(`${b}\\x.ts`)]);
    });
    await emit([{ path: a, gone: false }]);
    expect(result.current.levelOf(a).locked).toBe(true);
    expect(result.current.levelOf(a).listing).toBeNull();
    expect(result.current.levelOf(b).listing?.entries.map((e) => e.name)).toEqual(["x.ts"]);
  });

  it("R4/R8 a manual Refresh during an automatic read is not overwritten by the older reply", async () => {
    const root = "C:\\proj";
    const { result } = await mount(root);
    expect(result.current.rootLevel.listing?.entries).toEqual([]);

    const pending: Array<(value: ExplorerListing) => void> = [];
    api.list.mockImplementation(
      () =>
        new Promise<ExplorerListing>((resolve) => {
          pending.push(resolve);
        }),
    );

    await act(async () => {
      for (const handler of [...handlers]) handler({ changes: [{ path: root, gone: false }] });
      await Promise.resolve();
    });
    expect(pending).toHaveLength(1);
    expect(result.current.rootLevel.listing).not.toBeNull(); // previous rows stay while the read runs

    act(() => result.current.refresh());
    await flush();
    expect(pending.length).toBeGreaterThanOrEqual(2);
    const autoResolve = pending[0];
    const manualResolve = pending[pending.length - 1];

    await act(async () => {
      manualResolve(listing(root, [file(`${root}\\manual.txt`)]));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.rootLevel.listing?.entries.map((e) => e.name)).toEqual(["manual.txt"]);

    await act(async () => {
      autoResolve(listing(root, [file(`${root}\\stale.txt`)]));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.rootLevel.listing?.entries.map((e) => e.name)).toEqual(["manual.txt"]);
  });

  it("A2/R8 an automatic level re-read keeps its previous rows until the replacement arrives", async () => {
    const root = "C:\\proj";
    const src = `${root}\\src`;
    api.list.mockImplementation(async (path: string) =>
      path === root ? listing(root, [folder(src)]) : listing(src, [file(`${src}\\old.ts`)]),
    );
    const { result } = await mount(root);
    act(() => result.current.toggleFolder(src));
    act(() => result.current.ensure(src));
    await flush();

    let release!: (value: ExplorerListing) => void;
    api.list.mockImplementation(
      (path: string) =>
        new Promise<ExplorerListing>((resolve) => {
          if (path === src) release = resolve;
        }),
    );
    await act(async () => {
      for (const handler of [...handlers]) handler({ changes: [{ path: src, gone: false }] });
    });
    expect(result.current.levelOf(src).listing?.entries.map((e) => e.name)).toEqual(["old.ts"]);
    expect(result.current.isExpanded(src)).toBe(true);

    await act(async () => {
      release(listing(src, [file(`${src}\\new.ts`)]));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.levelOf(src).listing?.entries.map((e) => e.name)).toEqual(["new.ts"]);
  });

  it("R4 a change notice naming a source and destination folder reloads both watched levels", async () => {
    const root = "C:\\proj";
    const src = `${root}\\src`;
    const dest = `${root}\\dest`;
    let srcEntries = [file(`${src}\\a.txt`)];
    let destEntries: ExplorerEntry[] = [];
    api.list.mockImplementation(async (path: string) => {
      if (path === root) return listing(root, [folder(src), folder(dest)]);
      if (path === src) return listing(src, srcEntries);
      if (path === dest) return listing(dest, destEntries);
      return listing(path);
    });
    const { result } = await mount(root);
    for (const path of [src, dest]) {
      act(() => result.current.toggleFolder(path));
      act(() => result.current.ensure(path));
    }
    await flush();

    srcEntries = [];
    destEntries = [file(`${dest}\\a.txt`)];
    api.list.mockClear();
    await emit([
      { path: src, gone: false },
      { path: dest, gone: false },
    ]);
    expect(callsTo(src)).toHaveLength(1);
    expect(callsTo(dest)).toHaveLength(1);
    expect(callsTo(root)).toHaveLength(0);
    expect(result.current.levelOf(src).listing?.entries).toEqual([]);
    expect(result.current.levelOf(dest).listing?.entries.map((e) => e.name)).toEqual(["a.txt"]);
  });

  it("R5 an external move between two shown watched folders drops the row from the source parent and adds it to the destination parent", async () => {
    const root = "C:\\proj";
    const src = `${root}\\src`;
    const dest = `${root}\\dest`;
    let srcEntries = [folder(`${src}\\moved`), file(`${src}\\stay.txt`)];
    let destEntries: ExplorerEntry[] = [file(`${dest}\\existing.txt`)];
    api.list.mockImplementation(async (path: string) => {
      if (path === root) return listing(root, [folder(src), folder(dest)]);
      if (path === src) return listing(src, srcEntries);
      if (path === dest) return listing(dest, destEntries);
      return listing(path);
    });
    const { result } = await mount(root);
    for (const path of [src, dest]) {
      act(() => result.current.toggleFolder(path));
      act(() => result.current.ensure(path));
    }
    await flush();
    expect([...(lastWatched() ?? [])].sort()).toEqual([root, src, dest].sort());
    expect(result.current.levelOf(src).listing?.entries.map((e) => e.path)).toEqual([
      `${src}\\moved`,
      `${src}\\stay.txt`,
    ]);

    srcEntries = [file(`${src}\\stay.txt`)];
    destEntries = [file(`${dest}\\existing.txt`), folder(`${dest}\\moved`)];
    api.list.mockClear();
    await emit([
      { path: src, gone: false },
      { path: dest, gone: false },
    ]);

    expect(callsTo(src)).toHaveLength(1);
    expect(callsTo(dest)).toHaveLength(1);
    expect(callsTo(root)).toHaveLength(0);
    expect(result.current.levelOf(src).listing?.entries.map((e) => e.path)).toEqual([`${src}\\stay.txt`]);
    expect(result.current.levelOf(dest).listing?.entries.map((e) => e.path)).toEqual([
      `${dest}\\existing.txt`,
      `${dest}\\moved`,
    ]);
    expect(result.current.isExpanded(src)).toBe(true);
    expect(result.current.isExpanded(dest)).toBe(true);
    expect([...(lastWatched() ?? [])].sort()).toEqual([root, src, dest].sort());
  });

  it("R6 repeated notices for one folder never start overlapping reloads", async () => {
    const root = "C:\\proj";
    const src = `${root}\\src`;
    api.list.mockImplementation(async (path: string) =>
      path === root ? listing(root, [folder(src)]) : listing(src, [file(`${src}\\initial.ts`)]),
    );
    const { result } = await mount(root);
    act(() => result.current.toggleFolder(src));
    act(() => result.current.ensure(src));
    await flush();

    let active = 0;
    let maxActive = 0;
    const pending: Array<(value: ExplorerListing) => void> = [];
    api.list.mockClear();
    api.list.mockImplementation(
      () =>
        new Promise<ExplorerListing>((resolve) => {
          active += 1;
          maxActive = Math.max(maxActive, active);
          pending.push((value) => {
            active -= 1;
            resolve(value);
          });
        }),
    );

    await act(async () => {
      for (const handler of [...handlers]) handler({ changes: [{ path: src, gone: false }] });
    });
    await act(async () => {
      for (const handler of [...handlers]) handler({ changes: [{ path: src, gone: false }] });
    });
    expect(callsTo(src)).toHaveLength(1);
    expect(maxActive).toBe(1);

    await act(async () => {
      pending[0](listing(src, [file(`${src}\\mid.ts`)]));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(callsTo(src)).toHaveLength(2);
    expect(maxActive).toBe(1);

    await act(async () => {
      pending[1](listing(src, [file(`${src}\\final.ts`)]));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(maxActive).toBe(1);
    expect(result.current.levelOf(src).listing?.entries.map((e) => e.name)).toEqual(["final.ts"]);
  });

  it("R6 idle explorers issue no listing requests on a timer", async () => {
    await mount("C:\\proj");
    const calls = api.list.mock.calls.length;
    vi.useFakeTimers();
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(api.list.mock.calls.length).toBe(calls);
  });

  it("R6/R8 a failing or missing watcher API leaves listing and manual Refresh usable", async () => {
    api.watch.mockRejectedValueOnce(new Error("watch failed"));
    api.onFsChanged.mockRejectedValueOnce(new Error("listen failed"));
    const first = await mount("C:\\proj");
    expect(callsTo("C:\\proj")).toHaveLength(1);
    act(() => first.result.current.refresh());
    await flush();
    expect(callsTo("C:\\proj")).toHaveLength(2);

    const original = api.onFsChanged;
    (api as Record<string, unknown>).onFsChanged = undefined;
    try {
      const second = await mount("C:\\other");
      expect(callsTo("C:\\other")).toHaveLength(1);
      act(() => second.result.current.refresh());
      await flush();
      expect(callsTo("C:\\other")).toHaveLength(2);
    } finally {
      (api as Record<string, unknown>).onFsChanged = original;
    }
  });

  it("R7 unmounting releases the listener and watchers and ignores a pending reply", async () => {
    const root = "C:\\proj";
    const src = `${root}\\src`;
    api.list.mockImplementation(async (path: string) =>
      path === root ? listing(root, [folder(src)]) : listing(src, [file(`${src}\\a.ts`)]),
    );
    const view = await mount(root);
    act(() => view.result.current.toggleFolder(src));
    act(() => view.result.current.ensure(src));
    await flush();
    api.list.mockClear();

    let release!: (value: ExplorerListing) => void;
    api.list.mockImplementation(
      () =>
        new Promise<ExplorerListing>((resolve) => {
          release = resolve;
        }),
    );
    await act(async () => {
      for (const handler of [...handlers]) handler({ changes: [{ path: src, gone: false }] });
    });

    view.unmount();
    await flush();
    expect(unlisten).toHaveBeenCalledTimes(1);
    expect(lastWatched()).toEqual([]);

    await act(async () => {
      release(listing(src, [file(`${src}\\late.ts`)]));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(callsTo(src)).toHaveLength(1);
  });

  it("A3 hiding releases the watch set and showing again re-reads root and expanded folders", async () => {
    const root = "C:\\proj";
    const src = `${root}\\src`;
    let srcEntries = [file(`${src}\\old.ts`)];
    api.list.mockImplementation(async (path: string) =>
      path === root ? listing(root, [folder(src)]) : listing(src, srcEntries),
    );
    const { result, rerender } = await mount(root);
    expect(callsTo(root)).toHaveLength(1); // initial mount is not an extra reset read
    act(() => result.current.toggleFolder(src));
    act(() => result.current.ensure(src));
    await flush();
    expect(lastWatched()).toEqual([root, src]);

    rerender({ root, active: false });
    await flush();
    expect(lastWatched()).toEqual([]);

    api.list.mockClear();
    srcEntries = [file(`${src}\\new.ts`)];
    rerender({ root, active: true });
    await flush();
    expect(callsTo(root)).toHaveLength(1);
    expect(callsTo(src)).toHaveLength(1);
    expect(result.current.isExpanded(src)).toBe(true);
    expect(result.current.levelOf(src).listing?.entries.map((e) => e.name)).toEqual(["new.ts"]);
    expect(lastWatched()).toEqual([root, src]);
  });

  it("A4 each visible panel contributes to the shared watch set and reacts only to its own folders", async () => {
    const rootA = "C:\\a";
    const rootB = "C:\\b";
    api.list.mockImplementation(async (path: string) => {
      if (path === rootA) return listing(rootA, [file(`${rootA}\\a.txt`)]);
      if (path === rootB) return listing(rootB, [file(`${rootB}\\b.txt`)]);
      return listing(path);
    });
    const useTwo = (props: { showA: boolean; showB: boolean }) => {
      const a = useExplorer({ root: rootA, source: "workspace" });
      const b = useExplorer({ root: rootB, source: "workspace" });
      useExplorerWatch({ explorer: a, active: props.showA });
      useExplorerWatch({ explorer: b, active: props.showB });
      return { a, b };
    };
    const { result, rerender } = renderHook((props: { showA: boolean; showB: boolean }) => useTwo(props), {
      initialProps: { showA: true, showB: true },
    });
    await flush();
    expect(lastWatched()).toEqual([rootA, rootB]);

    api.list.mockClear();
    await emit([{ path: rootA, gone: false }]);
    expect(callsTo(rootA)).toHaveLength(1);
    expect(callsTo(rootB)).toHaveLength(0);
    expect(result.current.a.rootLevel.listing?.entries.map((e) => e.name)).toEqual(["a.txt"]);

    rerender({ showA: false, showB: true });
    await flush();
    expect(lastWatched()).toEqual([rootB]);

    api.list.mockClear();
    await emit([{ path: rootA, gone: false }]);
    expect(api.list).not.toHaveBeenCalled();

    rerender({ showA: false, showB: false });
    await flush();
    expect(lastWatched()).toEqual([]);
  });

  it("R1/R2/R3 performance: the root plus 100 expanded folders makes one targeted request and shows the change within 1 second", async () => {
    const root = "C:\\proj";
    const children = Array.from({ length: 100 }, (_, i) => `${root}\\f${i}`);
    const rootFolders = children.map(folder);
    api.list.mockImplementation(async (path: string) =>
      path === root ? listing(root, rootFolders) : listing(path, [file(`${path}\\a.txt`)]),
    );
    const { result } = await mount(root);
    act(() => {
      for (const child of children) {
        result.current.toggleFolder(child);
        result.current.ensure(child);
      }
    });
    await flush();
    expect(result.current.isExpanded(children[99])).toBe(true);
    const watched = lastWatched() ?? [];
    expect(watched).toHaveLength(101);
    expect(new Set(watched).size).toBe(101);
    expect(watched).toContain(root);
    expect(watched).toContain(children[99]);

    const target = children[50];
    api.list.mockClear();
    api.list.mockImplementation(async (path: string) =>
      path === target
        ? listing(target, [file(`${target}\\a.txt`), file(`${target}\\new.ts`)])
        : listing(path, []),
    );
    const started = Date.now();
    await emit([{ path: target, gone: false }]);
    const elapsed = Date.now() - started;

    expect(elapsed).toBeLessThan(1000);
    expect(callsTo(target)).toHaveLength(1);
    expect(api.list).toHaveBeenCalledTimes(1);
    expect(callsTo(root)).toHaveLength(0);
    expect(result.current.levelOf(target).listing?.entries.map((e) => e.name)).toContain("new.ts");
  });

  it("R2/R7 resource lifecycle: 100 expanded folders collapse to root-only and root switches, drive list and close release watches and timers", async () => {
    vi.useFakeTimers();
    const root = "C:\\proj";
    const children = Array.from({ length: 100 }, (_, i) => `${root}\\f${i}`);
    const rootFolders = children.map(folder);
    const other = "C:\\other";
    const third = "C:\\third";
    api.list.mockImplementation(async (path: string) => {
      if (path === root) return listing(root, rootFolders);
      if (path === other) return listing(other, [folder(`${other}\\inner`)]);
      if (path === third) return listing(third, []);
      return listing(path, [file(`${path}\\a.txt`)]);
    });

    const view = await mount(root);
    expect(lastWatched()).toEqual([root]);
    const timersAtRest = vi.getTimerCount();

    act(() => {
      for (const child of children) {
        view.result.current.toggleFolder(child);
        view.result.current.ensure(child);
      }
    });
    await flush();
    expect(lastWatched()).toHaveLength(101);

    act(() => {
      for (const child of children) view.result.current.toggleFolder(child);
    });
    await flush();
    expect(lastWatched()).toEqual([root]);
    expect(vi.getTimerCount()).toBe(timersAtRest);

    for (const next of [other, third, root, other]) {
      view.rerender({ root: next, active: true, resetKey: `root-${next}` });
      await flush();
      expect(lastWatched()).toEqual([next]);
      expect(new Set(lastWatched()).size).toBe(1);
      expect(vi.getTimerCount()).toBe(timersAtRest);
    }

    view.rerender({ root: "D:\\", active: true, source: "misc", resetKey: "drive" });
    await flush();
    act(() => view.result.current.up());
    await flush();
    expect(view.result.current.atDrives).toBe(true);
    expect(lastWatched()).toEqual([]);
    expect(vi.getTimerCount()).toBe(timersAtRest);

    view.unmount();
    await flush();
    expect(lastWatched()).toEqual([]);
    expect(vi.getTimerCount()).toBe(timersAtRest);

    const reopened = await mount(root);
    expect(lastWatched()).toEqual([root]);
    expect(vi.getTimerCount()).toBe(timersAtRest);
    reopened.unmount();
    await flush();
    expect(lastWatched()).toEqual([]);
  });

  it("R3/R8 a window batch of 1000 changes in one folder causes exactly one re-read of that folder", async () => {
    const root = "C:\\proj";
    const src = `${root}\\src`;
    api.list.mockImplementation(async (path: string) =>
      path === root ? listing(root, [folder(src)]) : listing(src, [file(`${src}\\a.ts`)]),
    );
    const { result } = await mount(root);
    act(() => result.current.toggleFolder(src));
    act(() => result.current.ensure(src));
    await flush();
    expect(result.current.isExpanded(src)).toBe(true);

    api.list.mockClear();
    api.list.mockImplementation(async () => listing(src, [file(`${src}\\final.ts`)]));
    const changes = Array.from({ length: 1000 }, () => ({ path: src, gone: false }));
    await emit(changes);

    expect(callsTo(src)).toHaveLength(1);
    expect(callsTo(root)).toHaveLength(0);
    expect(api.list).toHaveBeenCalledTimes(1);
    expect(result.current.levelOf(src).listing?.entries.map((e) => e.name)).toEqual(["final.ts"]);
  });

  it("R2 an unreadable expanded folder stays locked without a watch or retry loop", async () => {
    const root = "C:\\proj";
    const secret = `${root}\\secret`;
    api.list.mockImplementation(async (path: string) => {
      if (path === root) return listing(root, [folder(secret)]);
      if (path === secret) throw new Error("Access denied");
      return listing(path);
    });
    const { result } = await mount(root);
    act(() => result.current.toggleFolder(secret));
    act(() => result.current.ensure(secret));
    await flush();
    expect(result.current.levelOf(secret).locked).toBe(true);
    expect(lastWatched()).toEqual([root, secret]);

    const listCalls = callsTo(secret).length;
    const watchCalls = api.watch.mock.calls.length;
    vi.useFakeTimers();
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(callsTo(secret)).toHaveLength(listCalls);
    expect(api.watch.mock.calls.length).toBe(watchCalls);
  });

  it("R7 a notice delivered after unmount is ignored by the watch bridge", async () => {
    const root = "C:\\proj";
    const applyExternalChanges = vi.fn();
    const explorer = {
      watchPaths: [root],
      applyExternalChanges,
      reexplore: vi.fn(),
    } as unknown as Parameters<typeof useExplorerWatch>[0]["explorer"];
    const { unmount } = renderHook(() => useExplorerWatch({ explorer, active: true }));
    await flush();
    const captured = [...handlers];
    expect(captured).toHaveLength(1);

    unmount();
    await flush();
    expect(unlisten).toHaveBeenCalledTimes(1);

    await act(async () => {
      for (const handler of captured) handler({ changes: [{ path: root, gone: false }] });
      await Promise.resolve();
    });
    expect(applyExternalChanges).not.toHaveBeenCalled();
  });
});
