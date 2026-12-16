// Characterization of the existing editor save and persistence flow before the first-save
// extension prompt is added (USR-004, R10, A1).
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

import { editorApi } from "../api/editor";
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

function Probe() {
  ctl.current = useEditor();
  return null;
}

const flush = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
};

const mount = async () => {
  render(<Probe />);
  await flush();
};

beforeEach(() => {
  vi.useFakeTimers();
  ctl = { current: undefined as unknown as EditorController };
  for (const key of Object.keys(m)) m[key].mockReset();
  m.list.mockResolvedValue({ open: [], bin: [] });
  m.takePending.mockResolvedValue([]);
  m.snapshot.mockResolvedValue(undefined);
  m.close.mockResolvedValue(undefined);
  m.touch.mockResolvedValue(undefined);
  m.onOpen.mockResolvedValue(() => {});
});

afterEach(() => vi.useRealTimers());

describe("editor state characterization (R10, A1)", () => {
  it("R10: an already named document saves in place without asking for a path", async () => {
    m.list.mockResolvedValue({ open: [entry("a")], bin: [] });
    m.load.mockResolvedValue(doc("a", "alpha"));
    m.save.mockResolvedValue(doc("a", "alpha edited"));
    await mount();

    await act(async () => {
      await ctl.current.save("a");
    });

    expect(m.pickSavePath).not.toHaveBeenCalled();
    expect(m.save).toHaveBeenCalledWith("a", "alpha", null);
    expect(ctl.current.tabs[0]).toMatchObject({ id: "a", path: "C:/x/a.txt", title: "a.txt", dirty: false });
  });

  it("R10: Save as on an already named document picks a new path and saves to it", async () => {
    m.list.mockResolvedValue({ open: [entry("a")], bin: [] });
    m.load.mockResolvedValue(doc("a", "alpha"));
    m.pickSavePath.mockResolvedValue("C:/y/renamed.txt");
    m.save.mockResolvedValue(doc("a", "alpha", { path: "C:/y/renamed.txt", title: "renamed.txt" }));
    await mount();

    await act(async () => {
      await ctl.current.saveAs("a");
    });

    expect(m.pickSavePath).toHaveBeenCalledWith("a.txt");
    expect(m.save).toHaveBeenCalledWith("a", "alpha", "C:/y/renamed.txt");
  });

  it("R10: closing a dirty document snapshots its latest text before closing", async () => {
    m.list.mockResolvedValue({ open: [entry("a")], bin: [] });
    m.load.mockResolvedValue(doc("a", "alpha"));
    await mount();
    act(() => ctl.current.setContent("a", "draft"));
    m.list.mockResolvedValue({ open: [], bin: [entry("a", { dirty: true, binnedAt: 2 })] });

    await act(async () => {
      await ctl.current.close("a");
    });

    expect(m.snapshot).toHaveBeenCalledWith("a", "draft");
    expect(m.close).toHaveBeenCalledWith("a");
  });

  it("R10: closing an untitled document keeps its typed text and home in the bin, and restoring it brings the text back", async () => {
    m.newDoc.mockResolvedValue(doc("n", "", { path: null, title: "new 1", homeWorkspaceId: "shop" }));
    await mount();
    await act(async () => {
      await ctl.current.newDoc("shop");
    });
    act(() => ctl.current.setContent("n", "draft notes"));
    m.list.mockResolvedValue({
      open: [],
      bin: [entry("n", { path: null, title: "new 1", dirty: true, binnedAt: 2, homeWorkspaceId: "shop" })],
    });

    await act(async () => {
      await ctl.current.close("n");
    });

    expect(m.snapshot).toHaveBeenCalledWith("n", "draft notes");
    expect(m.close).toHaveBeenCalledWith("n");
    expect(ctl.current.tabs).toEqual([]);
    expect(ctl.current.bin[0]).toMatchObject({
      id: "n",
      path: null,
      title: "new 1",
      dirty: true,
      homeWorkspaceId: "shop",
    });

    m.restore.mockResolvedValue(
      doc("n", "draft notes", { path: null, title: "new 1", dirty: true, homeWorkspaceId: "shop" }),
    );
    m.list.mockResolvedValue({ open: [], bin: [] });
    await act(async () => {
      await ctl.current.restore("n");
    });

    expect(ctl.current.tabs[0]).toMatchObject({
      id: "n",
      path: null,
      title: "new 1",
      dirty: true,
      homeWorkspaceId: "shop",
    });
    expect(ctl.current.activeId).toBe("n");
    expect(ctl.current.active?.content).toBe("draft notes");
  });

  it("R10: newDoc creates an untitled document with an empty content and editable text", async () => {
    m.newDoc.mockResolvedValue(doc("n", "", { path: null, title: "new 1" }));
    await mount();

    let created: string | null = null;
    await act(async () => {
      created = await ctl.current.newDoc();
    });
    act(() => ctl.current.setContent("n", "hello"));

    expect(created).toBe("n");
    expect(ctl.current.tabs[0]).toMatchObject({ id: "n", path: null, title: "new 1", dirty: true });
    expect(ctl.current.active?.content).toBe("hello");
  });
});
