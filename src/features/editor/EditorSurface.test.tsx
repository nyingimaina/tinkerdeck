import { act, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const loaded = vi.hoisted(() => ({ count: 0 }));
const bridge = vi.hoisted(() => ({
  hasSelection: vi.fn(() => false),
  cut: vi.fn(async () => {}),
  copy: vi.fn(async () => {}),
  paste: vi.fn(async () => {}),
  selectAll: vi.fn(),
  focus: vi.fn(),
  analyze: vi.fn(),
  toggleLintPanel: vi.fn(),
}));
type SurfaceProps = {
  docId: string;
  value: string;
  filename?: string;
  path?: string | null;
  commandsRef?: { current: unknown };
  onProblemCountChange?: (count: number) => void;
  reloadRevision?: number;
};
const surfaceProps = vi.hoisted(() => ({ current: null as SurfaceProps | null }));
const explorer = vi.hoisted(() => ({ reveal: vi.fn(async () => {}) }));
vi.mock("../../api/explorer", () => ({ explorerApi: explorer }));
vi.mock("./CodeSurface", () => {
  loaded.count += 1;
  return {
    default: (p: SurfaceProps) => {
      surfaceProps.current = p;
      if (p.commandsRef) p.commandsRef.current = bridge;
      return (
        <div data-testid="surface">
          {p.docId}:{p.value}
        </div>
      );
    },
  };
});
vi.mock("./PreviewPane", () => ({
  default: (p: { kind: string; content: string; path: string | null; reloadRevision?: number }) => (
    <div data-testid="preview" data-reload={String(p.reloadRevision ?? 0)}>
      {p.kind}:{p.content}:{p.path ?? "-"}
    </div>
  ),
}));

import { EditorSurface } from "./EditorSurface";
import type { EditorController } from "../../state/useEditor";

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
    tabs: [tab("a")],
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

describe("EditorSurface", () => {
  it("R1: fetches the editor only when a file is on screen, then saves the active file", async () => {
    expect(loaded.count).toBe(0);
    const c = controller();
    render(<EditorSurface editor={c} theme="light" />);
    await waitFor(() => expect(screen.getByTestId("surface")).toBeTruthy());
    expect(loaded.count).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(c.save).toHaveBeenCalledWith("a");
    fireEvent.click(screen.getByRole("button", { name: "Save as…" }));
    expect(c.saveAs).toHaveBeenCalledWith("a");
  });

  it("R1: opening another file reuses the one editor surface instead of loading a second", async () => {
    const { rerender } = render(<EditorSurface editor={controller()} theme="light" />);
    await waitFor(() => expect(screen.getByTestId("surface")).toBeTruthy());
    const first = screen.getByTestId("surface");

    rerender(
      <EditorSurface
        editor={controller({ tabs: [tab("a"), tab("b")], activeId: "b", active: { content: "beta", loaded: true, error: null } })}
        theme="light"
      />,
    );

    expect(screen.getByTestId("surface")).toBe(first);
    expect(loaded.count).toBe(1);
  });

  it("R1: shows the too-large message and opens no editor, with a way to close the tab", () => {
    const c = controller({ active: { content: "", loaded: true, error: "The file is too large to edit (over 5 MB)." } });
    render(<EditorSurface editor={c} theme="light" />);
    expect(screen.getByText(/too large/)).toBeTruthy();
    expect(screen.queryByTestId("surface")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close this tab" }));
    expect(c.close).toHaveBeenCalledWith("a");
  });

  it("R2: a binary preview shows the render only and cannot be saved", async () => {
    const c = controller({
      tabs: [tab("i", { title: "logo.png", path: "C:/x/logo.png", encoding: "binary" })],
      activeId: "i",
      active: { content: "", loaded: true, error: null },
    });
    render(<EditorSurface editor={c} theme="light" />);
    expect((await screen.findByTestId("preview")).textContent).toBe("image::C:/x/logo.png");
    expect(screen.queryByTestId("surface")).toBeNull();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Save as…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("R5/A2: passes the active document's reload revision to the text surface and the preview", async () => {
    const c = controller({
      tabs: [tab("a", { title: "a.md", path: "C:/x/a.md" })],
      activeId: "a",
      active: { content: "# Hi", loaded: true, error: null, reloadRevision: 2 },
    });
    render(<EditorSurface editor={c} theme="light" />);
    await waitFor(() => expect(screen.getByTestId("surface")).toBeTruthy());
    expect(surfaceProps.current?.reloadRevision).toBe(2);

    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const preview = await screen.findByTestId("preview");
    expect(preview).toHaveAttribute("data-reload", "2");
  });

  it("R5: the surface draws no editor tab list and no owner grouping", () => {
    render(<EditorSurface editor={controller({ tabs: [tab("a"), tab("b")] })} theme="light" />);
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("group")).toBeNull();
    expect(screen.queryByText(/Open editors/)).toBeNull();
  });

  it("R1: markdown offers Raw and Preview and keeps the one editor mounted underneath", async () => {
    const c = controller({
      tabs: [tab("m", { title: "README.md", path: "C:/x/README.md" })],
      activeId: "m",
      active: { content: "# Hi", loaded: true, error: null },
    });
    render(<EditorSurface editor={c} theme="light" />);
    const surface = await screen.findByTestId("surface");

    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect((await screen.findByTestId("preview")).textContent).toBe("markdown:# Hi:C:/x/README.md");
    expect((surface.parentElement as HTMLElement).style.display).toBe("none");

    fireEvent.click(screen.getByRole("button", { name: "Raw" }));
    expect(screen.queryByTestId("preview")).toBeNull();
    expect((surface.parentElement as HTMLElement).style.display).not.toBe("none");
    expect(screen.getByTestId("surface")).toBe(surface);
  });

  it("A1: hiding the surface for a terminal tab keeps the same editor mounted", async () => {
    const { rerender } = render(<EditorSurface editor={controller()} theme="light" />);
    const surface = await screen.findByTestId("surface");

    rerender(<EditorSurface editor={controller()} theme="light" hidden />);

    expect(screen.getByTestId("surface")).toBe(surface);
    const root = surface.closest('[data-hidden="true"]') as HTMLElement;
    expect(root.style.display).toBe("none");
  });

  it("R11: with showActions off the strip's actions are the only ones, but the status bar stays", async () => {
    const c = controller({
      tabs: [tab("m", { title: "README.md", path: "C:/x/README.md" })],
      activeId: "m",
      active: { content: "# Hi", loaded: true, error: null },
    });
    render(<EditorSurface editor={c} theme="light" showActions={false} />);

    expect(await screen.findByTestId("surface")).toBeTruthy();
    expect(screen.queryByRole("toolbar", { name: "Editor actions" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save as…" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Raw" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Preview" })).toBeNull();

    expect(screen.getByText("Markdown", { selector: "[data-role=language]" })).toBeTruthy();
    expect(screen.getByText("Unix (LF)")).toBeTruthy();
    expect(screen.getByText("UTF-8")).toBeTruthy();
  });

  it("R2: a search reveal shows the Raw editor instead of a preview", async () => {
    const c = controller({
      tabs: [tab("m", { title: "README.md", path: "C:/x/README.md" })],
      activeId: "m",
      active: { content: "# Hi", loaded: true, error: null },
      reveal: { id: "m", line: 2, nonce: 1 },
      clearReveal: vi.fn(),
    });
    render(<EditorSurface editor={c} theme="light" mode="preview" />);

    expect(await screen.findByTestId("surface")).toBeTruthy();
    expect(screen.queryByTestId("preview")).toBeNull();
  });

  it("R2: a search reveal keeps the Raw editor on screen after the one-shot reveal is cleared", async () => {
    const clearReveal = vi.fn();
    const withReveal = controller({
      tabs: [tab("m", { title: "README.md", path: "C:/x/README.md" })],
      activeId: "m",
      active: { content: "# Hi", loaded: true, error: null },
      reveal: { id: "m", line: 2, nonce: 1 },
      clearReveal,
    });
    const { rerender } = render(
      <EditorSurface
        editor={controller({
          tabs: [tab("m", { title: "README.md", path: "C:/x/README.md" })],
          activeId: "m",
          active: { content: "# Hi", loaded: true, error: null },
        })}
        theme="light"
      />,
    );

    expect(await screen.findByTestId("surface")).toBeTruthy();
    // The user had chosen Preview for this tab before the search hit.
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect((await screen.findByTestId("preview")).textContent).toBe("markdown:# Hi:C:/x/README.md");

    // The hit arrives; the matched line must be shown in Raw.
    rerender(<EditorSurface editor={withReveal} theme="light" />);
    expect(screen.queryByTestId("preview")).toBeNull();

    // The editor has applied the reveal and clears it; the matched line must stay visible in Raw
    // (not flip back to the Preview the user had chosen) (A3). This surface owns its mode, so its
    // own Raw/Preview buttons are the way back.
    rerender(<EditorSurface editor={controller({ tabs: withReveal.tabs, activeId: "m", active: withReveal.active })} theme="light" />);

    expect(screen.queryByTestId("preview")).toBeNull();
    expect((screen.getByTestId("surface").parentElement as HTMLElement).style.display).toBe("block");
  });

  it("R2: a search reveal does not pin a controlled workspace tab in Raw, so the strip's Preview still works", async () => {
    const withReveal = controller({
      tabs: [tab("m", { title: "README.md", path: "C:/x/README.md" })],
      activeId: "m",
      active: { content: "# Hi", loaded: true, error: null },
      reveal: { id: "m", line: 2, nonce: 1 },
    });
    const { rerender } = render(<EditorSurface editor={withReveal} theme="light" showActions={false} mode="raw" />);

    expect(await screen.findByTestId("surface")).toBeTruthy();
    expect(screen.queryByTestId("preview")).toBeNull();

    // The reveal has been applied and cleared; the workspace strip owns the mode (R11).
    const cleared = controller({ tabs: withReveal.tabs, activeId: "m", active: withReveal.active });
    rerender(<EditorSurface editor={cleared} theme="light" showActions={false} mode="raw" />);
    expect(screen.queryByTestId("preview")).toBeNull();

    // Choosing Preview in the strip must be honoured, not overridden by a pinned Raw (REV-8).
    rerender(<EditorSurface editor={cleared} theme="light" showActions={false} mode="preview" />);
    expect((await screen.findByTestId("preview")).textContent).toBe("markdown:# Hi:C:/x/README.md");
    expect((screen.getByTestId("surface").parentElement as HTMLElement).style.display).toBe("none");
  });

  it("R11: a controlled Raw/Preview choice is honoured and reported back to the owner", async () => {
    const onModeChange = vi.fn();
    const c = controller({
      tabs: [tab("m", { title: "README.md", path: "C:/x/README.md" })],
      activeId: "m",
      active: { content: "# Hi", loaded: true, error: null },
    });
    const { rerender } = render(<EditorSurface editor={c} theme="light" mode="preview" onModeChange={onModeChange} />);

    expect((await screen.findByTestId("preview")).textContent).toBe("markdown:# Hi:C:/x/README.md");
    fireEvent.click(screen.getByRole("button", { name: "Raw" }));
    expect(onModeChange).toHaveBeenCalledWith("raw");

    // The owner, not the surface, decides; a re-render with Raw hides the preview.
    rerender(<EditorSurface editor={c} theme="light" mode="raw" onModeChange={onModeChange} />);
    expect(screen.queryByTestId("preview")).toBeNull();
  });
});

describe("EditorSurface context menu (R1, R2, A5)", () => {
  const readText = vi.fn(async () => "clipboard text");

  beforeEach(() => {
    loaded.count = 0;
    surfaceProps.current = null;
    bridge.hasSelection.mockReset();
    bridge.hasSelection.mockReturnValue(false);
    for (const fn of [bridge.cut, bridge.copy, bridge.paste, bridge.selectAll, bridge.focus, bridge.analyze, bridge.toggleLintPanel]) fn.mockClear();
    explorer.reveal.mockClear();
    readText.mockReset();
    readText.mockResolvedValue("clipboard text");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { readText, writeText: vi.fn(async () => {}) },
    });
  });

  const openMenu = async () => {
    fireEvent.contextMenu(await screen.findByTestId("surface"), { clientX: 12, clientY: 12 });
    return screen.findByRole("menu", { name: "Editor actions" });
  };

  it("R1: right-clicking the editor suppresses the native menu and opens the app menu without changing the tab", async () => {
    const c = controller();
    render(<EditorSurface editor={c} theme="light" />);
    const surface = await screen.findByTestId("surface");
    const event = createEvent.contextMenu(surface, { clientX: 12, clientY: 12 });
    expect(event.defaultPrevented).toBe(false);
    fireEvent(surface, event);
    expect(event.defaultPrevented).toBe(true);
    const menu = await screen.findByRole("menu", { name: "Editor actions" });
    expect(within(menu).getByRole("menuitem", { name: "Cut" })).toBeInTheDocument();
    expect(c.select).not.toHaveBeenCalled();
    expect(c.activeId).toBe("a");
    expect(bridge.cut).not.toHaveBeenCalled();
  });

  it("R2: each menu action runs against the mounted editor and the existing save/reveal paths", async () => {
    bridge.hasSelection.mockReturnValue(true);
    const c = controller();
    render(<EditorSurface editor={c} theme="light" />);
    await screen.findByTestId("surface");

    let menu = await openMenu();
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Cut" }));
    await waitFor(() => expect(bridge.cut).toHaveBeenCalledTimes(1));

    menu = await openMenu();
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Copy" }));
    await waitFor(() => expect(bridge.copy).toHaveBeenCalledTimes(1));

    menu = await openMenu();
    await waitFor(() =>
      expect(within(menu).getByRole("menuitem", { name: "Paste" })).not.toHaveAttribute("aria-disabled", "true"),
    );
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Paste" }));
    await waitFor(() => expect(bridge.paste).toHaveBeenCalledTimes(1));

    menu = await openMenu();
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Select all" }));
    await waitFor(() => expect(bridge.selectAll).toHaveBeenCalledTimes(1));

    menu = await openMenu();
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Save" }));
    expect(c.save).toHaveBeenCalledWith("a");

    menu = await openMenu();
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Save as" }));
    expect(c.saveAs).toHaveBeenCalledWith("a");

    menu = await openMenu();
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Reveal in File Explorer" }));
    expect(explorer.reveal).toHaveBeenCalledWith("C:/x/a.txt");
  });

  it("R2: a file with no path can still Save as while Reveal is disabled", async () => {
    const c = controller({
      tabs: [tab("u", { path: null })],
      activeId: "u",
      active: { content: "untitled", loaded: true, error: null },
    });
    render(<EditorSurface editor={c} theme="light" />);
    await screen.findByTestId("surface");
    const menu = await openMenu();
    expect(within(menu).getByRole("menuitem", { name: "Reveal in File Explorer" })).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Save as" }));
    expect(c.saveAs).toHaveBeenCalledWith("u");
    expect(explorer.reveal).not.toHaveBeenCalled();
  });

  it("R2: Save and Save as are disabled while the active tab is loading or failed", async () => {
    const states = [
      { content: "", loaded: false, error: null },
      { content: "alpha", loaded: true, error: "The file is too large to edit (over 5 MB)." },
    ];
    for (const active of states) {
      const c = controller({ active });
      const { container, unmount } = render(<EditorSurface editor={c} theme="light" />);
      const surface = container.querySelector<HTMLElement>('[tabindex="-1"]') as HTMLElement;
      fireEvent.contextMenu(surface, { clientX: 12, clientY: 12 });
      const menu = await screen.findByRole("menu", { name: "Editor actions" });
      expect(within(menu).getByRole("menuitem", { name: "Save" })).toHaveAttribute("aria-disabled", "true");
      expect(within(menu).getByRole("menuitem", { name: "Save as" })).toHaveAttribute("aria-disabled", "true");
      unmount();
    }
  });

  it("R2: an action belongs to the editor that was right-clicked even if another tab becomes active afterwards", async () => {
    const c = controller({
      tabs: [tab("a"), tab("b")],
      activeId: "b",
      active: { content: "beta", loaded: true, error: null },
    });
    const { rerender } = render(<EditorSurface editor={c} theme="light" />);
    await screen.findByTestId("surface");
    await openMenu();

    const c2 = controller({
      tabs: [tab("a"), tab("b")],
      activeId: "a",
      active: { content: "alpha", loaded: true, error: null },
    });
    rerender(<EditorSurface editor={c2} theme="light" />);
    expect(screen.queryByRole("menu", { name: "Editor actions" })).not.toBeNull();
    await userEvent.click(within(screen.getByRole("menu", { name: "Editor actions" })).getByRole("menuitem", { name: "Save" }));
    expect(c2.save).toHaveBeenCalledWith("b");
    expect(c2.save).not.toHaveBeenCalledWith("a");
    expect(c.save).not.toHaveBeenCalled();
  });

  it("R2: Cut, Copy, Paste and Select all follow the right-clicked editor after another tab becomes active", async () => {
    const cases = [
      ["Cut", bridge.cut],
      ["Copy", bridge.copy],
      ["Paste", bridge.paste],
      ["Select all", bridge.selectAll],
    ] as const;
    for (const [name, fn] of cases) {
      bridge.hasSelection.mockReturnValue(true);
      const first = controller({
        tabs: [tab("a"), tab("b")],
        activeId: "b",
        active: { content: "beta", loaded: true, error: null },
      });
      const { rerender, unmount } = render(<EditorSurface editor={first} theme="light" />);
      await screen.findByTestId("surface");
      await openMenu();
      rerender(
        <EditorSurface
          editor={controller({
            tabs: [tab("a"), tab("b")],
            activeId: "a",
            active: { content: "alpha", loaded: true, error: null },
          })}
          theme="light"
        />,
      );
      const menu = screen.getByRole("menu", { name: "Editor actions" });
      const item = within(menu).getByRole("menuitem", { name });
      await waitFor(() => expect(item).not.toHaveAttribute("aria-disabled", "true"));
      await userEvent.click(item);
      await waitFor(() => expect(fn).toHaveBeenCalledTimes(1));
      expect(fn).toHaveBeenCalledWith("b");
      expect(fn).not.toHaveBeenCalledWith("a");
      unmount();
    }
  });

  it("A5: the Menu key opens the menu on the focused editor and closing returns focus to it", async () => {
    const c = controller();
    render(<EditorSurface editor={c} theme="light" />);
    const surface = await screen.findByTestId("surface");
    const trigger = surface.closest<HTMLElement>('[tabindex="-1"]') as HTMLElement;
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ContextMenu" });
    expect(await screen.findByRole("menu", { name: "Editor actions" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(bridge.focus).toHaveBeenCalledTimes(1);
  });

  it("A5: without a CodeMirror bridge (binary preview) closing the menu focuses the surface itself", async () => {
    const c = controller({
      tabs: [tab("i", { title: "logo.png", path: "C:/x/logo.png", encoding: "binary" })],
      activeId: "i",
      active: { content: "", loaded: true, error: null },
    });
    render(<EditorSurface editor={c} theme="light" />);
    const preview = await screen.findByTestId("preview");
    const surface = preview.closest<HTMLElement>('[tabindex="-1"]') as HTMLElement;
    fireEvent.contextMenu(preview, { clientX: 12, clientY: 12 });
    expect(await screen.findByRole("menu", { name: "Editor actions" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(surface).toHaveFocus();
  });
});

describe("EditorSurface diagnostics status and analyzer triggers (R3, R4, A2, A5)", () => {
  beforeEach(() => {
    loaded.count = 0;
    surfaceProps.current = null;
    bridge.hasSelection.mockReset();
    bridge.hasSelection.mockReturnValue(false);
    for (const fn of [bridge.cut, bridge.copy, bridge.paste, bridge.selectAll, bridge.focus, bridge.analyze, bridge.toggleLintPanel]) fn.mockClear();
  });

  const tsTab = (id: string) => tab(id, { title: `${id}.ts`, path: `C:/x/${id}.ts` });
  const active = (content = "const x = 1;") => ({ content, loaded: true, error: null });

  it("R4: always shows the problem count next to language/EOL/encoding and toggles the panel from it", async () => {
    const c = controller({ tabs: [tsTab("a")], activeId: "a", active: active() });
    render(<EditorSurface editor={c} theme="light" />);
    await screen.findByTestId("surface");

    const count = screen.getByRole("button", { name: "0 problems" });
    const language = screen.getByText("TypeScript", { selector: "[data-role=language]" });
    expect(count.parentElement).toBe(language.parentElement);
    expect(screen.getByText("Unix (LF)")).toBeTruthy();
    expect(screen.getByText("UTF-8")).toBeTruthy();

    act(() => surfaceProps.current?.onProblemCountChange?.(3));
    const three = await screen.findByRole("button", { name: "3 problems" });
    expect(surfaceProps.current?.path).toBe("C:/x/a.ts");

    fireEvent.click(three);
    expect(bridge.toggleLintPanel).toHaveBeenCalledTimes(1);
    fireEvent.click(three);
    expect(bridge.toggleLintPanel).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "3 problems" })).toBeTruthy();

    three.focus();
    await userEvent.keyboard("{Enter}");
    expect(bridge.toggleLintPanel).toHaveBeenCalledTimes(3);
  });

  it("R3: Save, Save as and the context-menu Save trigger one analyzer run for the active file after saving", async () => {
    let finishSave!: (ok: boolean) => void;
    const pendingSave = new Promise<boolean>((resolve) => {
      finishSave = resolve;
    });
    const save = vi.fn(() => pendingSave);
    const saveAs = vi.fn(async () => true);
    const c = controller({ tabs: [tsTab("a")], activeId: "a", active: active(), save, saveAs });
    render(<EditorSurface editor={c} theme="light" />);
    await screen.findByTestId("surface");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(save).toHaveBeenCalledWith("a");
    expect(bridge.analyze).not.toHaveBeenCalled();
    await act(async () => {
      finishSave(true);
      await pendingSave;
    });
    await waitFor(() => expect(bridge.analyze).toHaveBeenCalledWith("a"));

    bridge.analyze.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Save as…" }));
    expect(saveAs).toHaveBeenCalledWith("a");
    await waitFor(() => expect(bridge.analyze).toHaveBeenCalledWith("a"));

    bridge.analyze.mockClear();
    fireEvent.contextMenu(screen.getByTestId("surface"), { clientX: 12, clientY: 12 });
    const menu = await screen.findByRole("menu", { name: "Editor actions" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Save" }));
    expect(save).toHaveBeenCalledTimes(2);
    await act(async () => {
      finishSave(true);
    });
    await waitFor(() => expect(bridge.analyze).toHaveBeenCalledWith("a"));
  });

  it("R3/A2: a save that changes path or title leaves the check to the editor instead of running twice", async () => {
    let finishSave!: (ok: boolean) => void;
    const pendingSave = new Promise<boolean>((resolve) => {
      finishSave = resolve;
    });
    const save = vi.fn(() => pendingSave);
    const c = controller({ tabs: [tsTab("a")], activeId: "a", active: active(), save });
    const { rerender } = render(<EditorSurface editor={c} theme="light" />);
    await screen.findByTestId("surface");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(save).toHaveBeenCalledWith("a");
    await act(async () => {
      finishSave(true);
      await pendingSave;
    });

    rerender(
      <EditorSurface
        editor={controller({
          tabs: [tab("a", { title: "renamed.ts", path: "C:/x/renamed.ts" })],
          activeId: "a",
          active: active(),
          save,
        })}
        theme="light"
      />,
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(bridge.analyze).not.toHaveBeenCalled();
  });

  it("A2: a stale problem count from another tab does not overwrite the active tab's count", async () => {
    const tabs = [tsTab("a"), tsTab("b")];
    const { rerender } = render(<EditorSurface editor={controller({ tabs, activeId: "a", active: active("a") })} theme="light" />);
    await screen.findByTestId("surface");
    const callbackForA = surfaceProps.current?.onProblemCountChange;

    act(() => callbackForA?.(4));
    await screen.findByRole("button", { name: "4 problems" });

    rerender(<EditorSurface editor={controller({ tabs, activeId: "b", active: active("b") })} theme="light" />);
    await screen.findByRole("button", { name: "0 problems" });
    const callbackForB = surfaceProps.current?.onProblemCountChange;

    act(() => callbackForB?.(1));
    await screen.findByRole("button", { name: "1 problem" });
    act(() => callbackForA?.(9));
    expect(screen.getByRole("button", { name: "1 problem" })).toBeTruthy();
  });

  it("A5: closing a tab drops its stored count and shows the remaining active document's count", async () => {
    const tabs = [tsTab("a"), tsTab("b")];
    const { rerender } = render(<EditorSurface editor={controller({ tabs, activeId: "a", active: active("a") })} theme="light" />);
    await screen.findByTestId("surface");
    act(() => surfaceProps.current?.onProblemCountChange?.(2));
    await screen.findByRole("button", { name: "2 problems" });

    rerender(<EditorSurface editor={controller({ tabs, activeId: "b", active: active("b") })} theme="light" />);
    await screen.findByTestId("surface");
    act(() => surfaceProps.current?.onProblemCountChange?.(1));
    await screen.findByRole("button", { name: "1 problem" });

    rerender(<EditorSurface editor={controller({ tabs: [tsTab("a")], activeId: "a", active: active("a") })} theme="light" />);
    await screen.findByRole("button", { name: "2 problems" });

    rerender(
      <EditorSurface
        editor={controller({ tabs: [tab("c", { title: "c.ts", path: "C:/x/c.ts" })], activeId: "c", active: active("c") })}
        theme="light"
      />,
    );
    await screen.findByRole("button", { name: "0 problems" });
  });
});
