import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../api/editor", () => ({
  editorApi: {
    list: vi.fn(),
    open: vi.fn(),
    newDoc: vi.fn(),
    load: vi.fn(),
    snapshot: vi.fn(),
    save: vi.fn(),
    close: vi.fn(),
    restore: vi.fn(),
    discard: vi.fn(),
    takePending: vi.fn(),
    touch: vi.fn(),
    pickOpenPaths: vi.fn(),
    pickSavePath: vi.fn(),
    onOpen: vi.fn(),
  },
}));

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));

import { editorApi } from "../api/editor";
import { taskRegistry } from "../shared/tasks/taskRegistry";
import { useEditor, type EditorController } from "./useEditor";

const m = editorApi as unknown as Record<string, ReturnType<typeof vi.fn>>;

const entry = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  path: `C:/x/${id}.txt`,
  title: `${id}.txt`,
  dirty: false,
  eol: "lf",
  encoding: "utf-8",
  lastUsed: 1,
  binnedAt: null,
  ...over,
});
const doc = (id: string, content: string, over: Record<string, unknown> = {}) => ({
  id,
  path: `C:/x/${id}.txt`,
  title: `${id}.txt`,
  content,
  dirty: false,
  eol: "lf",
  encoding: "utf-8",
  ...over,
});

let ctl: { current: EditorController };
let openedCb: ((p: string) => void) | null;
const onOpened = vi.fn();

function Probe() {
  ctl.current = useEditor({ onOpened });
  return null;
}
const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const mount = async () => {
  render(<Probe />);
  await flush();
};

beforeEach(() => {
  vi.useFakeTimers();
  taskRegistry.reset();
  ctl = { current: undefined as unknown as EditorController };
  openedCb = null;
  onOpened.mockReset();
  for (const k of Object.keys(m)) m[k].mockReset();
  m.list.mockResolvedValue({ open: [], bin: [] });
  m.takePending.mockResolvedValue([]);
  m.snapshot.mockResolvedValue(undefined);
  m.close.mockResolvedValue(undefined);
  m.touch.mockResolvedValue(undefined);
  m.onOpen.mockImplementation(async (cb: (p: string) => void) => {
    openedCb = cb;
    return () => {};
  });
  try {
    localStorage.clear();
  } catch {
    /* none */
  }
});
afterEach(() => vi.useRealTimers());

describe("useEditor", () => {
  it("brings back the editors from last time and loads the one in front", async () => {
    m.list.mockResolvedValue({ open: [entry("a"), entry("b", { dirty: true })], bin: [] });
    m.load.mockImplementation(async (id: string) => doc(id, id === "a" ? "alpha" : "beta draft", { dirty: id === "b" }));
    await mount();
    expect(ctl.current.tabs.map((t) => t.title)).toEqual(["a.txt", "b.txt"]);
    expect(ctl.current.tabs[1].dirty).toBe(true);
    expect(ctl.current.activeId).toBe("a");
    expect(ctl.current.active?.content).toBe("alpha");
    await act(async () => ctl.current.select("b"));
    await flush();
    expect(ctl.current.active?.content).toBe("beta draft");
  });

  it("snapshots unsaved typing after a quiet moment, once, with the latest text", async () => {
    m.list.mockResolvedValue({ open: [entry("a")], bin: [] });
    m.load.mockResolvedValue(doc("a", "alpha"));
    await mount();
    act(() => ctl.current.setContent("a", "alpha1"));
    await flush(300);
    act(() => ctl.current.setContent("a", "alpha12"));
    await flush(500);
    expect(m.snapshot).not.toHaveBeenCalled();
    await flush(400);
    expect(m.snapshot).toHaveBeenCalledTimes(1);
    expect(m.snapshot).toHaveBeenCalledWith("a", "alpha12");
    expect(ctl.current.tabs[0].dirty).toBe(true);
  });

  it("saves in place and clears the unsaved mark", async () => {
    m.list.mockResolvedValue({ open: [entry("a")], bin: [] });
    m.load.mockResolvedValue(doc("a", "alpha"));
    m.save.mockResolvedValue(doc("a", "alpha!"));
    await mount();
    act(() => ctl.current.setContent("a", "alpha!"));
    await act(async () => ctl.current.save("a"));
    expect(m.save).toHaveBeenCalledWith("a", "alpha!", null);
    expect(ctl.current.tabs[0].dirty).toBe(false);
    await flush(2000);
    expect(m.snapshot).not.toHaveBeenCalled(); // nothing left to snapshot after saving
  });

  it("R11: tracks the document whose save failed, clears it on a later save and on dismiss", async () => {
    m.list.mockResolvedValue({ open: [entry("a")], bin: [] });
    m.load.mockResolvedValue(doc("a", "alpha"));
    m.save.mockRejectedValueOnce(new Error("The file is locked.")).mockResolvedValue(doc("a", "alpha"));
    await mount();

    await act(async () => ctl.current.save("a"));
    expect(ctl.current.saveError).toEqual({ id: "a", message: "The file is locked." });
    expect(ctl.current.error).toBe("The file is locked.");

    // A later successful save of that document clears the saved failure.
    await act(async () => ctl.current.save("a"));
    expect(ctl.current.saveError).toBeNull();

    // A fresh failure is cleared together with the other editor error when dismissed.
    m.save.mockRejectedValueOnce(new Error("Still locked."));
    await act(async () => ctl.current.save("a"));
    expect(ctl.current.saveError?.message).toBe("Still locked.");
    act(() => ctl.current.dismissError());
    expect(ctl.current.saveError).toBeNull();
    expect(ctl.current.error).toBeNull();
  });

  it("asks where to save a new document, and does nothing if the dialog is cancelled", async () => {
    m.newDoc.mockResolvedValue(doc("n", "", { path: null, title: "new 1" }));
    m.pickSavePath.mockResolvedValueOnce(null).mockResolvedValueOnce("C:/x/notes.md");
    m.save.mockResolvedValue(doc("n", "hi", { path: "C:/x/notes.md", title: "notes.md" }));
    await mount();
    await act(async () => ctl.current.newDoc());
    act(() => ctl.current.setContent("n", "hi"));

    let pending: Promise<boolean> = Promise.resolve(true);
    act(() => {
      pending = ctl.current.save("n");
    });
    await act(async () => ctl.current.answerExtension("md"));
    await act(async () => {
      await pending;
    });
    expect(m.pickSavePath).toHaveBeenCalledWith("new 1.md");
    expect(m.save).not.toHaveBeenCalled();

    act(() => {
      pending = ctl.current.save("n");
    });
    await act(async () => ctl.current.answerExtension("md"));
    await act(async () => {
      await pending;
    });
    expect(m.save).toHaveBeenCalledWith("n", "hi", "C:/x/notes.md");
    expect(ctl.current.tabs[0].title).toBe("notes.md");
  });

  it("closing keeps unsaved text: it is snapshotted first, then the tab goes and the bin refreshes", async () => {
    m.list.mockResolvedValueOnce({ open: [entry("a")], bin: [] });
    m.load.mockResolvedValue(doc("a", "alpha"));
    await mount();
    act(() => ctl.current.setContent("a", "precious"));
    m.list.mockResolvedValue({ open: [], bin: [entry("a", { dirty: true, binnedAt: 5 })] });
    await act(async () => ctl.current.close("a"));
    expect(m.snapshot).toHaveBeenCalledWith("a", "precious");
    expect(m.close).toHaveBeenCalledWith("a");
    expect(ctl.current.tabs).toEqual([]);
    expect(ctl.current.bin.map((b) => b.id)).toEqual(["a"]);
  });

  it("opens files named on the command line at start and while running", async () => {
    m.takePending.mockResolvedValue(["C:/x/one.txt"]);
    m.open.mockImplementation(async (p: string) => doc(p.includes("one") ? "one" : "two", "text"));
    await mount();
    expect(m.open).toHaveBeenCalledWith("C:/x/one.txt");
    expect(onOpened).toHaveBeenCalledTimes(1);
    await act(async () => openedCb?.("C:/x/two.txt"));
    // The most recently opened tab comes first (R13).
    expect(ctl.current.tabs.map((t) => t.id)).toEqual(["two", "one"]);
    expect(ctl.current.activeId).toBe("two");
    expect(onOpened).toHaveBeenCalledTimes(2);
  });

  it("opening a file that is already open just brings its tab forward", async () => {
    m.open.mockResolvedValue(doc("a", "text"));
    await mount();
    await act(async () => ctl.current.openPath("C:/x/a.txt"));
    await act(async () => ctl.current.openPath("C:/x/a.txt"));
    expect(ctl.current.tabs).toHaveLength(1);
  });

  it("restores from the bin and can discard for good", async () => {
    m.list.mockResolvedValue({ open: [], bin: [entry("old", { dirty: true, binnedAt: 1 }), entry("older", { binnedAt: 1 })] });
    m.restore.mockResolvedValue(doc("old", "my draft", { dirty: true }));
    m.discard.mockResolvedValue(undefined);
    await mount();
    expect(ctl.current.bin).toHaveLength(2);
    m.list.mockResolvedValue({ open: [], bin: [entry("older", { binnedAt: 1 })] });
    await act(async () => ctl.current.restore("old"));
    expect(ctl.current.tabs.map((t) => t.id)).toEqual(["old"]);
    expect(ctl.current.active?.content).toBe("my draft");
    m.list.mockResolvedValue({ open: [], bin: [] });
    await act(async () => ctl.current.discard("older"));
    expect(m.discard).toHaveBeenCalledWith("older");
    expect(ctl.current.bin).toEqual([]);
  });

  it("shows a plain message when a remembered file has gone, instead of crashing", async () => {
    m.list.mockResolvedValue({ open: [entry("gone")], bin: [] });
    m.load.mockRejectedValue("The file was not found: C:/x/gone.txt");
    await mount();
    expect(ctl.current.active?.error).toContain("not found");
  });

  it("flushes pending typing at once when the window is hidden", async () => {
    m.list.mockResolvedValue({ open: [entry("a")], bin: [] });
    m.load.mockResolvedValue(doc("a", "alpha"));
    await mount();
    act(() => ctl.current.setContent("a", "typed"));
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(m.snapshot).toHaveBeenCalledWith("a", "typed");
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  });
});

describe("opening reports the file so the window can route it (R1, R2, R4)", () => {
  it("R1: opening a second file adds another tab and reports each file's own id and path", async () => {
    m.open.mockImplementation(async (path: string) =>
      path.includes("a.txt") ? doc("a", "alpha", { path: "C:/x/a.txt" }) : doc("b", "beta", { path: "D:/loose/b.txt" }),
    );
    await mount();
    await act(async () => ctl.current.openPath("C:/x/a.txt"));
    await act(async () => ctl.current.openPath("D:/loose/b.txt"));

    // Both tabs are kept, most recently opened first (R13).
    expect(ctl.current.tabs.map((t) => t.id)).toEqual(["b", "a"]);
    expect(onOpened.mock.calls.map(([opened]) => opened)).toEqual([
      { id: "a", path: "C:/x/a.txt" },
      { id: "b", path: "D:/loose/b.txt" },
    ]);
  });

  it("R2: an unowned file keeps its own path when reported, so it can go to the global view", async () => {
    m.open.mockResolvedValue(doc("loose", "text", { path: "C:/tmp/loose.txt", title: "loose.txt" }));
    await mount();
    await act(async () => ctl.current.openPath("C:/tmp/loose.txt"));
    expect(onOpened).toHaveBeenCalledWith({ id: "loose", path: "C:/tmp/loose.txt" });
  });

  it("R4: opening the same path again reuses its one tab and still reports it", async () => {
    m.open.mockResolvedValue(doc("a", "text", { path: "C:/x/a.txt" }));
    await mount();
    await act(async () => ctl.current.openPath("C:/x/a.txt"));
    await act(async () => ctl.current.openPath("C:/x/a.txt"));

    expect(ctl.current.tabs.map((t) => t.id)).toEqual(["a"]);
    expect(onOpened).toHaveBeenCalledTimes(2);
    expect(onOpened).toHaveBeenLastCalledWith({ id: "a", path: "C:/x/a.txt" });
  });

  it("R1: a failed open reports no file, so nothing is routed to a strip", async () => {
    m.open.mockRejectedValue("The file is too large to edit: C:/x/huge.bin");
    await mount();
    await act(async () => ctl.current.openPath("C:/x/huge.bin"));
    expect(onOpened).not.toHaveBeenCalled();
    expect(ctl.current.error).toContain("too large");
    expect(ctl.current.tabs).toEqual([]);
  });

  it("R2: an unsaved document is not reported as an opened file", async () => {
    m.newDoc.mockResolvedValue(doc("n", "", { path: null, title: "new 1" }));
    await mount();
    await act(async () => ctl.current.newDoc());
    expect(ctl.current.tabs.map((t) => t.id)).toEqual(["n"]);
    expect(onOpened).not.toHaveBeenCalled();
  });
});

describe("explorer file operations keep the editor in step (R9)", () => {
  it("R9: flushPending sends the latest typing at once and waits for the snapshot", async () => {
    m.list.mockResolvedValue({ open: [entry("a")], bin: [] });
    m.load.mockResolvedValue(doc("a", "alpha"));
    await mount();
    let release: () => void = () => {};
    m.snapshot.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    act(() => ctl.current.setContent("a", "typed"));

    let done = false;
    await act(async () => {
      const pending = ctl.current.flushPending().then(() => {
        done = true;
      });
      await Promise.resolve();
      expect(m.snapshot).toHaveBeenCalledWith("a", "typed");
      expect(done).toBe(false);
      release();
      await pending;
    });
    expect(done).toBe(true);
    // The timer was cleared, so the quiet moment cannot send the same text a second time.
    await flush(2000);
    expect(m.snapshot).toHaveBeenCalledTimes(1);
  });

  it("R9: applyRepaths re-points a tab to its new path and title and keeps its unsaved text", async () => {
    m.list.mockResolvedValue({ open: [entry("a")], bin: [] });
    m.load.mockResolvedValue(doc("a", "alpha"));
    await mount();
    act(() => ctl.current.setContent("a", "a draft"));

    act(() => ctl.current.applyRepaths([{ id: "a", path: "C:/x/lib/b.txt", title: "b.txt" }]));

    const tab = ctl.current.tabs[0];
    expect(tab).toMatchObject({ id: "a", path: "C:/x/lib/b.txt", title: "b.txt", dirty: true });
    expect(ctl.current.active?.content).toBe("a draft");
  });

  it("R9: applyRepaths ignores a tab that is not open", async () => {
    m.list.mockResolvedValue({ open: [entry("a")], bin: [] });
    m.load.mockResolvedValue(doc("a", "alpha"));
    await mount();
    act(() => ctl.current.applyRepaths([{ id: "other", path: "C:/x/z.txt", title: "z.txt" }]));
    expect(ctl.current.tabs.map((t) => t.title)).toEqual(["a.txt"]);
  });

  it("R9: applyClosed drops the closed tabs and reloads the bin without closing them again", async () => {
    m.list.mockResolvedValueOnce({ open: [entry("a"), entry("b")], bin: [] });
    m.load.mockImplementation(async (id: string) => doc(id, id));
    await mount();
    expect(ctl.current.activeId).toBe("a");

    m.list.mockResolvedValue({ open: [entry("b")], bin: [entry("a", { dirty: true, binnedAt: 5 })] });
    act(() => ctl.current.applyClosed(["a"]));
    await flush();

    expect(ctl.current.tabs.map((t) => t.id)).toEqual(["b"]);
    expect(ctl.current.activeId).toBe("b");
    expect(ctl.current.bin.map((b) => b.id)).toEqual(["a"]);
    expect(m.close).not.toHaveBeenCalled();
  });

  it("R9: dirtyTitlesUnder lists only open tabs with unsaved text at or under the folder", async () => {
    m.list.mockResolvedValue({
      open: [
        entry("a", { path: "C:/x/lib/a.ts", title: "a.ts" }),
        entry("b", { path: "C:/x/lib/b.ts", title: "b.ts" }),
        entry("c", { path: "C:/x/other/c.ts", title: "c.ts" }),
        entry("d", { path: "C:/x/lib2/d.ts", title: "d.ts" }),
        entry("n", { path: null, title: "Untitled" }),
      ],
      bin: [],
    });
    m.load.mockImplementation(async (id: string) => doc(id, id, { path: "C:/x/lib/a.ts", title: "a.ts" }));
    await mount();
    act(() => {
      ctl.current.setContent("a", "edited");
      ctl.current.setContent("c", "edited");
      ctl.current.setContent("d", "edited");
    });

    expect(ctl.current.dirtyTitlesUnder("C:/x/lib")).toEqual(["a.ts"]);
  });
});

describe("a new document's home workspace (R13, A2, A1)", () => {
  it("R13: newDoc records the workspace on screen as the home and returns the new tab id", async () => {
    m.newDoc.mockResolvedValue(doc("n", "", { path: null, title: "new 1", homeWorkspaceId: "shop" }));
    await mount();

    let created: string | null = null;
    await act(async () => {
      created = await ctl.current.newDoc("shop");
    });

    expect(m.newDoc).toHaveBeenCalledWith("shop");
    expect(created).toBe("n");
    expect(ctl.current.tabs[0]).toMatchObject({ id: "n", path: null, title: "new 1", homeWorkspaceId: "shop" });
  });

  it("A2: newDoc with no home behaves like the existing new document (unowned)", async () => {
    m.newDoc.mockResolvedValue(doc("n", "", { path: null, title: "new 1", homeWorkspaceId: null }));
    await mount();

    await act(async () => {
      await ctl.current.newDoc();
    });

    expect(m.newDoc).toHaveBeenCalledWith(undefined);
    expect(ctl.current.tabs[0].homeWorkspaceId ?? null).toBeNull();
  });

  it("R13: cancelling Save as leaves the document with its home and its typed text", async () => {
    m.newDoc.mockResolvedValue(doc("n", "", { path: null, title: "new 1", homeWorkspaceId: "shop" }));
    m.pickSavePath.mockResolvedValue(null);
    await mount();

    await act(async () => {
      await ctl.current.newDoc("shop");
    });
    act(() => ctl.current.setContent("n", "not saved yet"));
    let pending: Promise<boolean> = Promise.resolve(true);
    act(() => {
      pending = ctl.current.save("n");
    });
    await act(async () => ctl.current.answerExtension("md"));
    await act(async () => {
      await pending;
    });

    expect(m.pickSavePath).toHaveBeenCalledWith("new 1.md");
    expect(m.save).not.toHaveBeenCalled();
    expect(ctl.current.tabs[0]).toMatchObject({ id: "n", path: null, homeWorkspaceId: "shop", dirty: true });
    expect(ctl.current.active?.content).toBe("not saved yet");
  });

  it("A1: a never-saved document remembered from last time keeps its home when the window starts", async () => {
    m.list.mockResolvedValue({
      open: [entry("n", { path: null, title: "new 1", homeWorkspaceId: "shop" })],
      bin: [],
    });
    m.load.mockResolvedValue(doc("n", "", { path: null, title: "new 1", dirty: true, homeWorkspaceId: "shop" }));
    await mount();

    expect(ctl.current.tabs[0]).toMatchObject({ id: "n", homeWorkspaceId: "shop", dirty: true });
  });
});

describe("the ten open tabs, most recently used first (R13)", () => {
  const openPaths = async (paths: string[]) => {
    for (const path of paths) await act(async () => ctl.current.openPath(path));
  };
  const opened = () =>
    m.open.mockImplementation(async (path: string) => {
      const name = path.split("/").pop() ?? path;
      return doc(name, `text of ${name}`, { path, title: name });
    });

  it("R13: opening fewer than ten files closes nothing", async () => {
    opened();
    await mount();
    await openPaths(["C:/x/a.txt", "C:/x/b.txt", "C:/x/c.txt"]);

    expect(ctl.current.tabs.map((t) => t.id)).toEqual(["c.txt", "b.txt", "a.txt"]);
    expect(m.close).not.toHaveBeenCalled();
  });

  it("R13: opening an eleventh file closes the least recently used tab through the normal close path", async () => {
    opened();
    await mount();
    await openPaths(Array.from({ length: 11 }, (_, i) => `C:/x/t${i}.txt`));

    expect(ctl.current.tabs).toHaveLength(10);
    expect(ctl.current.tabs.map((t) => t.id)).toEqual([
      "t10.txt", "t9.txt", "t8.txt", "t7.txt", "t6.txt", "t5.txt", "t4.txt", "t3.txt", "t2.txt", "t1.txt",
    ]);
    expect(m.close).toHaveBeenCalledTimes(1);
    expect(m.close).toHaveBeenCalledWith("t0.txt");
  });

  it("R13: opening a file that is already open moves it leftmost with no duplicate and no close", async () => {
    opened();
    await mount();
    await openPaths(["C:/x/a.txt", "C:/x/b.txt"]);
    expect(ctl.current.tabs.map((t) => t.id)).toEqual(["b.txt", "a.txt"]);

    await openPaths(["C:/x/a.txt"]);

    expect(ctl.current.tabs.map((t) => t.id)).toEqual(["a.txt", "b.txt"]);
    expect(ctl.current.activeId).toBe("a.txt");
    expect(m.close).not.toHaveBeenCalled();
  });

  it("R13: clicking an open tab makes it leftmost and leaves the selection on it, closing nothing", async () => {
    opened();
    await mount();
    await openPaths(["C:/x/a.txt", "C:/x/b.txt", "C:/x/c.txt"]);

    await act(async () => ctl.current.select("a.txt"));

    expect(ctl.current.tabs.map((t) => t.id)).toEqual(["a.txt", "c.txt", "b.txt"]);
    expect(ctl.current.activeId).toBe("a.txt");
    expect(m.close).not.toHaveBeenCalled();
  });

  it("R13: a dirty tab evicted by the limit has its latest text snapshotted and goes to the bin", async () => {
    opened();
    await mount();
    await openPaths(["C:/x/t0.txt"]);
    act(() => ctl.current.setContent("t0.txt", "precious draft"));
    m.list.mockResolvedValue({ open: [], bin: [entry("t0.txt", { dirty: true, binnedAt: 9 })] });

    await openPaths(Array.from({ length: 10 }, (_, i) => `C:/x/t${i + 1}.txt`));

    expect(ctl.current.tabs).toHaveLength(10);
    expect(m.snapshot).toHaveBeenCalledWith("t0.txt", "precious draft");
    expect(m.close).toHaveBeenCalledWith("t0.txt");
    await flush();
    expect(ctl.current.bin.map((b) => b.id)).toContain("t0.txt");
  });

  it("R13: an unsaved new document counts as a tab and its text goes to the bin when evicted", async () => {
    opened();
    m.newDoc.mockResolvedValue(doc("n", "", { path: null, title: "new 1" }));
    await mount();
    await act(async () => {
      await ctl.current.newDoc();
    });
    act(() => ctl.current.setContent("n", "unsaved thought"));
    m.list.mockResolvedValue({ open: [], bin: [entry("n", { path: null, title: "new 1", dirty: true, binnedAt: 9 })] });

    await openPaths(Array.from({ length: 10 }, (_, i) => `C:/x/t${i}.txt`));

    expect(ctl.current.tabs).toHaveLength(10);
    expect(ctl.current.tabs.map((t) => t.id)).not.toContain("n");
    expect(m.snapshot).toHaveBeenCalledWith("n", "unsaved thought");
    expect(m.close).toHaveBeenCalledWith("n");
    await flush();
    expect(ctl.current.bin.map((b) => b.id)).toContain("n");
  });

  it("R13: startup keeps the ten most recently used tabs and closes the older ones to the bin", async () => {
    const restored = Array.from({ length: 12 }, (_, i) => entry(`t${i}`, { lastUsed: i }));
    m.list
      .mockResolvedValueOnce({ open: restored, bin: [] })
      .mockResolvedValue({ open: [], bin: [entry("t1", { dirty: true, binnedAt: 3 }), entry("t0", { dirty: true, binnedAt: 2 })] });
    m.load.mockImplementation(async (id: string) => doc(id, "text"));

    await mount();

    expect(ctl.current.tabs.map((t) => t.id)).toEqual([
      "t11", "t10", "t9", "t8", "t7", "t6", "t5", "t4", "t3", "t2",
    ]);
    expect(m.close).toHaveBeenCalledWith("t1");
    expect(m.close).toHaveBeenCalledWith("t0");
    expect(ctl.current.bin.map((b) => b.id)).toEqual(expect.arrayContaining(["t0", "t1"]));
  });
});

describe("opening a search hit at its line (R2, A3)", () => {
  it("R2: openAt opens the file, selects it and sets a one-shot reveal for the line", async () => {
    m.open.mockResolvedValue(doc("a", "one\ntwo\nthree"));
    await mount();

    await act(async () => {
      await ctl.current.openAt("C:/x/a.txt", 2);
    });

    expect(m.open).toHaveBeenCalledWith("C:/x/a.txt");
    expect(ctl.current.activeId).toBe("a");
    expect(ctl.current.reveal).toMatchObject({ id: "a", line: 2 });
    const nonce = ctl.current.reveal?.nonce ?? 0;
    act(() => ctl.current.clearReveal(nonce));
    expect(ctl.current.reveal).toBeNull();
  });

  it("R2: opening a file that is already open selects its existing tab instead of a second one", async () => {
    m.list.mockResolvedValue({ open: [entry("a")], bin: [] });
    m.load.mockResolvedValue(doc("a", "one\ntwo"));
    m.open.mockResolvedValue(doc("a", "one\ntwo"));
    await mount();

    await act(async () => {
      await ctl.current.openAt("C:/x/a.txt", 2);
    });

    expect(ctl.current.tabs).toHaveLength(1);
    expect(ctl.current.activeId).toBe("a");
  });
});

const realEditorApi = () => vi.importActual<typeof import("../api/editor")>("../api/editor");

describe("first-save extension prompt for untitled documents (R10, A1)", () => {
  function startUntitledSave(id: string) {
    let pending: Promise<boolean> = Promise.resolve(true);
    act(() => {
      pending = ctl.current.save(id);
    });
    return pending;
  }

  it("R10/A1: waits for the extension before opening the save dialog and puts it on the default name", async () => {
    m.newDoc.mockResolvedValue(doc("n", "", { path: null, title: "new 1" }));
    m.pickSavePath.mockResolvedValue("C:/x/new 1.md");
    m.save.mockResolvedValue(doc("n", "hi", { path: "C:/x/new 1.md", title: "new 1.md" }));
    await mount();
    await act(async () => ctl.current.newDoc());
    act(() => ctl.current.setContent("n", "hi"));

    const pending = startUntitledSave("n");
    expect(ctl.current.extensionPrompt).toEqual({ id: "n", title: "new 1" });
    expect(m.pickSavePath).not.toHaveBeenCalled();
    expect(m.save).not.toHaveBeenCalled();

    await act(async () => ctl.current.answerExtension("md"));
    await act(async () => {
      await pending;
    });

    expect(ctl.current.extensionPrompt).toBeNull();
    expect(m.pickSavePath).toHaveBeenCalledTimes(1);
    expect(m.pickSavePath).toHaveBeenCalledWith("new 1.md");
    expect(m.save).toHaveBeenCalledWith("n", "hi", "C:/x/new 1.md");
    expect(ctl.current.tabs[0]).toMatchObject({ path: "C:/x/new 1.md", title: "new 1.md", dirty: false });
  });

  it("R10: later saves of the now-named document do not ask for an extension again", async () => {
    m.newDoc.mockResolvedValue(doc("n", "", { path: null, title: "new 1" }));
    m.pickSavePath.mockResolvedValue("C:/x/new 1.txt");
    m.save.mockResolvedValue(doc("n", "hi", { path: "C:/x/new 1.txt", title: "new 1.txt" }));
    await mount();
    await act(async () => ctl.current.newDoc());
    act(() => ctl.current.setContent("n", "hi"));
    const first = startUntitledSave("n");
    await act(async () => ctl.current.answerExtension("txt"));
    await act(async () => {
      await first;
    });
    m.pickSavePath.mockClear();
    m.save.mockClear();

    act(() => ctl.current.setContent("n", "hi again"));
    await act(async () => {
      await ctl.current.save("n");
    });

    expect(ctl.current.extensionPrompt).toBeNull();
    expect(m.pickSavePath).not.toHaveBeenCalled();
    expect(m.save).toHaveBeenCalledWith("n", "hi again", null);
  });

  it("R10: Save as on an untitled document asks for the extension too and uses it in the default name", async () => {
    m.newDoc.mockResolvedValue(doc("n", "", { path: null, title: "new 2" }));
    m.pickSavePath.mockResolvedValue(null);
    await mount();
    await act(async () => ctl.current.newDoc());
    act(() => ctl.current.setContent("n", "text"));

    let pending: Promise<boolean> = Promise.resolve(true);
    act(() => {
      pending = ctl.current.saveAs("n");
    });
    expect(ctl.current.extensionPrompt).toEqual({ id: "n", title: "new 2" });
    expect(m.pickSavePath).not.toHaveBeenCalled();

    await act(async () => ctl.current.answerExtension("rs"));
    await act(async () => {
      await pending;
    });
    expect(m.pickSavePath).toHaveBeenCalledWith("new 2.rs");
  });

  it("A1: cancelling the prompt leaves the untitled document unsaved and keeps its typed text", async () => {
    m.newDoc.mockResolvedValue(doc("n", "", { path: null, title: "new 1" }));
    await mount();
    await act(async () => ctl.current.newDoc());
    act(() => ctl.current.setContent("n", "not saved yet"));

    const pending = startUntitledSave("n");
    await act(async () => ctl.current.answerExtension(null));
    await act(async () => {
      await pending;
    });

    expect(ctl.current.extensionPrompt).toBeNull();
    expect(m.pickSavePath).not.toHaveBeenCalled();
    expect(m.save).not.toHaveBeenCalled();
    expect(ctl.current.tabs[0]).toMatchObject({ id: "n", path: null, title: "new 1", dirty: true });
    expect(ctl.current.active?.content).toBe("not saved yet");
  });

  it("A1: a malformed extension never reaches the OS save dialog and the document stays unsaved", async () => {
    m.newDoc.mockResolvedValue(doc("n", "", { path: null, title: "new 1" }));
    await mount();
    await act(async () => ctl.current.newDoc());
    act(() => ctl.current.setContent("n", "draft"));

    const pending = startUntitledSave("n");
    await act(async () => ctl.current.answerExtension("bad ext"));
    await act(async () => {
      await pending;
    });

    expect(m.pickSavePath).not.toHaveBeenCalled();
    expect(m.save).not.toHaveBeenCalled();
    expect(ctl.current.tabs[0]).toMatchObject({ path: null, dirty: true });
    expect(ctl.current.active?.content).toBe("draft");
  });
});

describe("clean editor tab reload (R5, R6, A1, A2)", () => {
  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };

  const openTwo = async () => {
    m.list.mockResolvedValue({ open: [entry("a"), entry("b")], bin: [] });
    m.load.mockImplementation(async (id: string) => doc(id, id === "a" ? "alpha" : "beta"));
    await mount();
  };

  it("R5/A2: a clean reload re-reads disk, replaces that document only and never snapshots or reorders", async () => {
    await openTwo();
    expect(ctl.current.active?.content).toBe("alpha");
    m.load.mockClear();
    m.load.mockResolvedValueOnce(doc("a", "alpha from disk", { eol: "crlf", encoding: "utf-8-bom" }));

    await act(async () => {
      await ctl.current.reload("a");
    });

    expect(m.load).toHaveBeenCalledWith("a");
    expect(ctl.current.active?.content).toBe("alpha from disk");
    expect(ctl.current.active?.loaded).toBe(true);
    expect(ctl.current.active?.error).toBeNull();
    expect(ctl.current.active?.reloadRevision).toBe(1);
    expect(ctl.current.tabs.find((t) => t.id === "a")).toMatchObject({ dirty: false, eol: "crlf", encoding: "utf-8-bom" });
    expect(ctl.current.tabs.map((t) => t.id)).toEqual(["a", "b"]);
    expect(ctl.current.activeId).toBe("a");
    expect(m.snapshot).not.toHaveBeenCalled();
    expect(m.save).not.toHaveBeenCalled();
  });

  it("R5/A2: reloading a clean non-active tab does not move the selection or the active content", async () => {
    await openTwo();
    await act(async () => ctl.current.select("b"));
    await flush();
    expect(ctl.current.activeId).toBe("b");
    m.load.mockClear();
    m.load.mockResolvedValueOnce(doc("a", "alpha from disk"));

    await act(async () => {
      await ctl.current.reload("a");
    });

    expect(ctl.current.activeId).toBe("b");
    expect(ctl.current.active?.content).toBe("beta");
    expect(ctl.current.tabs.map((t) => t.id)).toEqual(["b", "a"]);
    await act(async () => ctl.current.select("a"));
    expect(ctl.current.active?.content).toBe("alpha from disk");
    expect(ctl.current.active?.reloadRevision).toBe(1);
  });

  it("R6/A1: reload is a no-op for missing, untitled and dirty documents", async () => {
    await openTwo();
    m.load.mockClear();

    await ctl.current.reload("missing");
    expect(m.load).not.toHaveBeenCalled();

    m.newDoc.mockResolvedValue(doc("n", "", { path: null, title: "new 1" }));
    await act(async () => {
      await ctl.current.newDoc();
    });
    await ctl.current.reload("n");
    expect(m.load).not.toHaveBeenCalled();
    expect(ctl.current.active?.content).toBe("");
    expect(ctl.current.active?.reloadRevision).toBe(0);

    act(() => ctl.current.setContent("n", "unsaved typing"));
    await ctl.current.reload("n");
    expect(m.load).not.toHaveBeenCalled();
    expect(ctl.current.active?.content).toBe("unsaved typing");
    expect(ctl.current.tabs.find((t) => t.id === "n")?.dirty).toBe(true);
    expect(ctl.current.active?.reloadRevision).toBe(0);
    expect(m.snapshot).not.toHaveBeenCalled();
    expect(m.save).not.toHaveBeenCalled();
  });

  it("R5/A1: a reload that is overtaken by a newer one ignores the stale reply", async () => {
    await openTwo();
    m.load.mockClear();
    const first = deferred<ReturnType<typeof doc>>();
    const second = deferred<ReturnType<typeof doc>>();
    m.load.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    let firstRun!: Promise<void>;
    let secondRun!: Promise<void>;
    act(() => {
      firstRun = ctl.current.reload("a");
      secondRun = ctl.current.reload("a");
    });

    await act(async () => {
      second.resolve(doc("a", "newer disk text"));
      await secondRun;
    });
    expect(ctl.current.active?.content).toBe("newer disk text");
    expect(ctl.current.active?.reloadRevision).toBe(1);

    await act(async () => {
      first.resolve(doc("a", "older disk text"));
      await firstRun;
    });
    expect(ctl.current.active?.content).toBe("newer disk text");
    expect(ctl.current.active?.reloadRevision).toBe(1);
  });

  it("A1: text typed while a reload is in flight keeps the typed text dirty and ignores the disk result", async () => {
    await openTwo();
    m.load.mockClear();
    const pending = deferred<ReturnType<typeof doc>>();
    m.load.mockReturnValueOnce(pending.promise);
    let run!: Promise<void>;
    act(() => {
      run = ctl.current.reload("a");
    });
    act(() => ctl.current.setContent("a", "typed while loading"));

    await act(async () => {
      pending.resolve(doc("a", "disk changed"));
      await run;
    });

    expect(ctl.current.active?.content).toBe("typed while loading");
    expect(ctl.current.tabs.find((t) => t.id === "a")?.dirty).toBe(true);
    expect(ctl.current.active?.reloadRevision).toBe(0);
  });

  it("R5: a failed reload records that document's error without moving or closing tabs", async () => {
    await openTwo();
    m.load.mockClear();
    m.load.mockRejectedValueOnce(new Error("The file was not found."));

    await act(async () => {
      await ctl.current.reload("a");
    });

    expect(ctl.current.active?.error).toContain("not found");
    expect(ctl.current.error).toBeNull();
    expect(ctl.current.activeId).toBe("a");
    expect(ctl.current.tabs.map((t) => t.id)).toEqual(["a", "b"]);
    expect(m.close).not.toHaveBeenCalled();
  });

  it("R6: restoring a dirty tab keeps its unsaved text without saving, snapshotting or discarding it", async () => {
    m.list.mockResolvedValue({ open: [entry("a", { dirty: true })], bin: [] });
    m.load.mockResolvedValue(doc("a", "draft kept", { dirty: true }));
    await mount();

    expect(ctl.current.tabs[0]).toMatchObject({ id: "a", dirty: true });
    expect(ctl.current.active?.content).toBe("draft kept");
    await ctl.current.reload("a");
    expect(m.load).toHaveBeenCalledTimes(1);
    expect(ctl.current.active?.content).toBe("draft kept");
    expect(ctl.current.tabs[0]).toMatchObject({ id: "a", dirty: true });
    expect(m.snapshot).not.toHaveBeenCalled();
    expect(m.save).not.toHaveBeenCalled();
    expect(m.discard).not.toHaveBeenCalled();
  });
});

describe("every file call is listed as a task (R6)", () => {
  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
  const running = () => taskRegistry.getSnapshot().filter((t) => t.state === "running");

  it("R6: opening a file and a search hit list the file while pending and still open it", async () => {
    await mount();
    const first = deferred<ReturnType<typeof doc>>();
    m.open.mockReturnValueOnce(first.promise);
    let opening!: Promise<void>;
    act(() => {
      opening = ctl.current.openPath("C:/x/big.txt");
    });
    expect(taskRegistry.getSnapshot()).toMatchObject([{ label: "Opening big.txt", state: "running" }]);
    await act(async () => {
      first.resolve(doc("big", "text"));
      await opening;
    });
    expect(running()).toEqual([]);
    expect(ctl.current.tabs.map((t) => t.id)).toEqual(["big"]);

    const second = deferred<ReturnType<typeof doc>>();
    m.open.mockReturnValueOnce(second.promise);
    let openingAt!: Promise<void>;
    act(() => {
      openingAt = ctl.current.openAt("C:/x/hit.txt", 3);
    });
    expect(taskRegistry.getSnapshot()).toMatchObject([{ label: "Opening hit.txt", state: "running" }]);
    await act(async () => {
      second.resolve(doc("hit", "a\nb\nc"));
      await openingAt;
    });
    expect(running()).toEqual([]);
    expect(ctl.current.reveal).toMatchObject({ id: "hit", line: 3 });
  });

  it("R6: loading the file in front lists it while pending and still loads its text", async () => {
    m.list.mockResolvedValue({ open: [entry("a")], bin: [] });
    const pendingLoad = deferred<ReturnType<typeof doc>>();
    m.load.mockReturnValue(pendingLoad.promise);
    await mount();
    expect(taskRegistry.getSnapshot()).toMatchObject([{ label: "Loading a.txt", state: "running" }]);
    await act(async () => {
      pendingLoad.resolve(doc("a", "alpha"));
    });
    await flush();
    expect(ctl.current.active?.content).toBe("alpha");
    expect(running()).toEqual([]);
  });

  it("R6: saving lists the document while pending, and a failure leaves the same message", async () => {
    m.list.mockResolvedValue({ open: [entry("a")], bin: [] });
    m.load.mockResolvedValue(doc("a", "alpha"));
    await mount();
    act(() => ctl.current.setContent("a", "alpha!"));
    const pendingSave = deferred<ReturnType<typeof doc>>();
    m.save.mockReturnValue(pendingSave.promise);
    let saving!: Promise<boolean>;
    act(() => {
      saving = ctl.current.save("a");
    });
    expect(taskRegistry.getSnapshot()).toMatchObject([{ label: "Saving a.txt", state: "running" }]);
    await act(async () => {
      pendingSave.resolve(doc("a", "alpha!"));
      expect(await saving).toBe(true);
    });
    expect(ctl.current.tabs[0].dirty).toBe(false);
    expect(running()).toEqual([]);

    act(() => ctl.current.setContent("a", "alpha!!"));
    const failing = deferred<ReturnType<typeof doc>>();
    m.save.mockReturnValue(failing.promise);
    let failingSave!: Promise<boolean>;
    act(() => {
      failingSave = ctl.current.save("a");
    });
    await flush(1000);
    await act(async () => {
      failing.reject("Disk is full");
      expect(await failingSave).toBe(false);
    });
    expect(ctl.current.error).toBe("Disk is full");
    expect(ctl.current.saveError).toEqual({ id: "a", message: "Disk is full" });
    expect(taskRegistry.getSnapshot()).toMatchObject([
      { label: "Saving a.txt", state: "failed", text: "Disk is full" },
    ]);
  });

  it("R6: restoring from the bin lists the file while pending and still restores it", async () => {
    m.list.mockResolvedValue({ open: [], bin: [entry("old", { dirty: true, binnedAt: 1 })] });
    await mount();
    expect(ctl.current.bin.map((b) => b.id)).toEqual(["old"]);
    const pendingRestore = deferred<ReturnType<typeof doc>>();
    m.restore.mockReturnValue(pendingRestore.promise);
    m.list.mockResolvedValue({ open: [], bin: [] });
    let restoring!: Promise<void>;
    act(() => {
      restoring = ctl.current.restore("old");
    });
    expect(taskRegistry.getSnapshot()).toMatchObject([{ label: "Restoring old.txt", state: "running" }]);
    await act(async () => {
      pendingRestore.resolve(doc("old", "draft", { dirty: true }));
      await restoring;
    });
    expect(ctl.current.tabs.map((t) => t.id)).toEqual(["old"]);
    expect(running()).toEqual([]);
  });

  it("R6: a failed open is marked failed with the same reason the screen shows", async () => {
    await mount();
    const pendingOpen = deferred<ReturnType<typeof doc>>();
    m.open.mockReturnValue(pendingOpen.promise);
    let opening!: Promise<void>;
    act(() => {
      opening = ctl.current.openPath("C:/x/gone.txt");
    });
    await flush(1000);
    await act(async () => {
      pendingOpen.reject("The file was not found: C:/x/gone.txt");
      await opening;
    });
    expect(ctl.current.error).toBe("The file was not found: C:/x/gone.txt");
    expect(taskRegistry.getSnapshot()).toMatchObject([
      { label: "Opening gone.txt", state: "failed", text: "The file was not found: C:/x/gone.txt" },
    ]);
  });
});

describe("the editor api boundary (A2, QA-1)", () => {
  it("A2: newDoc calls editor_new_in with the home workspace id and returns the created document", async () => {
    const { editorApi: real } = await realEditorApi();
    const created = doc("n", "", { path: null, title: "new 1", homeWorkspaceId: "shop" });
    invoke.mockResolvedValue(created);

    await expect(real.newDoc("shop")).resolves.toEqual(created);
    expect(invoke).toHaveBeenCalledWith("editor_new_in", { home: "shop" });
  });

  it("A2: newDoc sends home null when called with no workspace or an explicit null", async () => {
    const { editorApi: real } = await realEditorApi();
    invoke.mockResolvedValue(doc("n", "", { path: null, title: "new 1" }));

    await real.newDoc();
    expect(invoke).toHaveBeenLastCalledWith("editor_new_in", { home: null });

    await real.newDoc(null);
    expect(invoke).toHaveBeenLastCalledWith("editor_new_in", { home: null });
  });
});
