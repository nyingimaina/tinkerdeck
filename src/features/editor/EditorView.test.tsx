import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { GlobalEditorView } from "./EditorView";
import type { EditorController } from "../../state/useEditor";

const now = Math.floor(Date.now() / 1000);
const tab = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  title: `${id}.txt`,
  path: `C:/x/${id}.txt`,
  dirty: false,
  eol: "lf",
  encoding: "utf-8",
  ...over,
});

function controller(over: Partial<EditorController> = {}): EditorController {
  return {
    ready: true,
    tabs: [tab("a"), tab("b", { dirty: true })],
    activeId: "a",
    active: { content: "alpha", loaded: true, error: null },
    bin: [],
    error: null,
    select: vi.fn(),
    setContent: vi.fn(),
    openPath: vi.fn(),
    openDialog: vi.fn(),
    newDoc: vi.fn(),
    save: vi.fn(),
    saveAs: vi.fn(),
    close: vi.fn(),
    restore: vi.fn(),
    discard: vi.fn(),
    dismissError: vi.fn(),
    ...over,
  } as unknown as EditorController;
}

describe("GlobalEditorView: the plain unowned-only strip (R2, R4, R5, A2, R6)", () => {
  const apps = [{ id: "q", name: "Qonsol", root: "E:/q", terminals: [] }];
  const mixed = (over: Partial<EditorController> = {}) =>
    controller({
      tabs: [
        tab("owned", { title: "owned.ts", path: "E:/q/src/owned.ts" }),
        tab("u1", { title: "u1.txt", path: "C:/tmp/u1.txt" }),
        tab("u2", { title: "u2.txt", path: "C:/tmp/u2.txt", dirty: true }),
      ],
      activeId: "u1",
      active: { content: "loose", loaded: true, error: null },
      ...over,
    });

  it("R2/R4: lists only unowned files, never a workspace-owned one", () => {
    render(<GlobalEditorView editor={mixed()} apps={apps as never} />);
    expect(screen.getByRole("tab", { name: /u1\.txt/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /u2\.txt/ })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: /owned\.ts/ })).toBeNull();
    expect(screen.queryByText("Qonsol")).toBeNull();
  });

  it("R5: has one plain strip, no owner headings and no Open editors side pane", () => {
    render(<GlobalEditorView editor={mixed()} apps={apps as never} />);
    expect(screen.getAllByRole("tablist")).toHaveLength(1);
    expect(screen.queryByRole("group")).toBeNull();
    expect(screen.queryByText(/Open editors/)).toBeNull();
  });

  it("R6: the chrome draws no editor body of its own; the one shared stage shows the file", () => {
    render(<GlobalEditorView editor={mixed()} apps={apps as never} />);
    expect(screen.queryByTestId("surface")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("R2: marks the dirty file and closes its tab from the strip", () => {
    const c = mixed();
    render(<GlobalEditorView editor={c} apps={apps as never} />);
    expect(screen.getAllByLabelText("unsaved changes kept")).toHaveLength(1);
    fireEvent.click(screen.getByLabelText("Close u2.txt"));
    expect(c.close).toHaveBeenCalledWith("u2");
  });

  it("A2: entering the view selects an unowned tab, never the active workspace file", async () => {
    const c = mixed({ activeId: "owned", active: { content: "x", loaded: true, error: null } });
    render(<GlobalEditorView editor={c} apps={apps as never} />);
    await waitFor(() => expect(c.select).toHaveBeenCalledWith("u1"));
    expect(screen.queryByRole("tab", { name: /owned\.ts/ })).toBeNull();
  });

  it("R5: with no unowned file open it shows a clear empty message and no group headings", () => {
    const c = controller({ tabs: [tab("owned", { path: "E:/q/a.ts" })], activeId: "owned" });
    render(<GlobalEditorView editor={c} apps={apps as never} />);
    expect(screen.getByText(/Nothing is open/)).toBeTruthy();
    expect(screen.queryByRole("group")).toBeNull();
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("R2: lists the bin with days left and lets you restore or delete for good", () => {
    const c = controller({
      bin: [{ id: "x", title: "draft.txt", path: null, dirty: true, eol: "lf", encoding: "utf-8", binnedAt: now - 3 * 86400 }] as never,
    });
    render(<GlobalEditorView editor={c} apps={apps as never} />);
    fireEvent.click(screen.getByRole("button", { name: /Bin \(1\)/ }));
    expect(screen.getByText(/27 days left/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Restore draft.txt" }));
    expect(c.restore).toHaveBeenCalledWith("x");
  });
});
