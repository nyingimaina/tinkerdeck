import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const loaded = vi.hoisted(() => ({ count: 0 }));
const bridge = vi.hoisted(() => ({ analyze: vi.fn() }));
vi.mock("./CodeSurface", () => {
  loaded.count += 1;
  return {
    default: (p: { docId: string; value: string; commandsRef?: { current: unknown } }) => {
      if (p.commandsRef) p.commandsRef.current = { analyze: bridge.analyze };
      return <div data-testid="surface">{p.docId}:{p.value}</div>;
    },
  };
});
vi.mock("./PreviewPane", () => ({
  default: (p: { kind: string; content: string; path: string | null }) => (
    <div data-testid="preview">
      {p.kind}:{p.content}:{p.path ?? "-"}
    </div>
  ),
}));

import { EditorStage } from "./EditorStage";
import type { EditorCommandBridge } from "./CodeSurface";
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

const stage = (editor: EditorController, over: { visible?: boolean; active?: boolean; hasDocs?: boolean } = {}) => (
  <EditorStage
    editor={editor}
    theme="light"
    visible={over.visible ?? true}
    active={over.active ?? true}
    hasDocs={over.hasDocs ?? true}
  />
);

beforeEach(() => {
  loaded.count = 0;
  bridge.analyze.mockClear();
});

describe("EditorStage: the one lazily loaded editor host (R6, A4)", () => {
  it("R6: does not load the editor until a document exists, then loads it exactly once", async () => {
    expect(loaded.count).toBe(0);
    const { rerender } = render(
      <EditorStage
        editor={controller({ tabs: [], activeId: null, active: null })}
        theme="light"
        visible={false}
        active={false}
        hasDocs={false}
      />,
    );
    expect(loaded.count, "no editor code before the first file").toBe(0);
    expect(screen.queryByTestId("surface")).toBeNull();

    const c = controller();
    rerender(stage(c));
    await waitFor(() => expect(screen.getByTestId("surface")).toBeTruthy());
    expect(loaded.count, "the first file loads the editor once").toBe(1);
    expect(screen.getByTestId("surface").textContent).toBe("a:alpha");
  });

  it("R6: opening a second file reuses the existing editor surface instead of loading another", async () => {
    const { rerender } = render(stage(controller()));
    const first = await screen.findByTestId("surface");

    rerender(
      stage(controller({ tabs: [tab("a"), tab("b")], activeId: "b", active: { content: "beta", loaded: true, error: null } })),
    );

    expect(screen.getByTestId("surface")).toBe(first);
    expect(screen.getAllByTestId("surface"), "only one editor exists").toHaveLength(1);
    expect(screen.getByTestId("surface").textContent).toBe("b:beta");
  });

  it("R6: switching to a terminal tab and back keeps the same surface mounted", async () => {
    const c = controller();
    const { rerender } = render(stage(c));
    const surface = await screen.findByTestId("surface");

    rerender(stage(c, { visible: false }));
    expect(screen.getByTestId("surface")).toBe(surface);
    expect((surface.closest('[data-hidden="true"]') as HTMLElement).style.display).toBe("none");

    rerender(stage(c, { visible: true }));
    expect(screen.getByTestId("surface")).toBe(surface);
    expect(screen.getAllByTestId("surface")).toHaveLength(1);
  });

  it("R6: while the file loads it shows the existing loading state, not a blank pane", () => {
    render(stage(controller({ active: { content: "", loaded: false, error: null } })));
    expect(screen.getByText("Opening…")).toBeTruthy();
    expect(screen.queryByTestId("surface")).toBeNull();
  });

  it("R6: Ctrl+S/N/O/W only act while the editor view is in front, so a terminal keeps its own keys", () => {
    const c = controller();
    const { rerender } = render(stage(c, { visible: false, active: false }));
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    fireEvent.keyDown(window, { key: "n", ctrlKey: true });
    expect(c.save).not.toHaveBeenCalled();
    expect(c.newDoc).not.toHaveBeenCalled();

    rerender(stage(c));
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    expect(c.save).toHaveBeenCalledWith("a");
    fireEvent.keyDown(window, { key: "n", ctrlKey: true });
    expect(c.newDoc).toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "o", ctrlKey: true });
    expect(c.openDialog).toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "w", ctrlKey: true });
    expect(c.close).toHaveBeenCalledWith("a");
  });

  it("R6: Ctrl+O and Ctrl+N still work in the empty editor view before any file is open", () => {
    const c = controller({ tabs: [], activeId: null, active: null });
    render(stage(c, { visible: false, active: true, hasDocs: false }));
    fireEvent.keyDown(window, { key: "o", ctrlKey: true });
    expect(c.openDialog).toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "n", ctrlKey: true });
    expect(c.newDoc).toHaveBeenCalled();
    expect(loaded.count, "an empty editor still does not load the editor code").toBe(0);
  });

  it("R6: Ctrl+S does nothing for a preview-only file", () => {
    const c = controller({
      tabs: [tab("i", { title: "logo.png", path: "C:/x/logo.png", encoding: "binary" })],
      activeId: "i",
      active: { content: "", loaded: true, error: null },
    });
    render(stage(c));
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    expect(c.save).not.toHaveBeenCalled();
  });

  it("A4/R6: the same surface saves, previews and reports language, EOL and encoding", async () => {
    const c = controller({
      tabs: [tab("m", { title: "README.md", path: "C:/x/README.md" })],
      activeId: "m",
      active: { content: "# Hi", loaded: true, error: null },
    });
    render(stage(c));

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(c.save).toHaveBeenCalledWith("m");

    const surface = await screen.findByTestId("surface");
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect((await screen.findByTestId("preview")).textContent).toBe("markdown:# Hi:C:/x/README.md");
    expect((surface.parentElement as HTMLElement).style.display).toBe("none");
    fireEvent.click(screen.getByRole("button", { name: "Raw" }));
    expect((screen.getByTestId("surface").parentElement as HTMLElement).style.display).not.toBe("none");

    expect(screen.getByText("Markdown", { selector: "[data-role=language]" })).toBeTruthy();
    expect(screen.getByText("Unix (LF)")).toBeTruthy();
    expect(screen.getByText("UTF-8")).toBeTruthy();
  });

  it("R11: forwards the strip-owned actions choice and Raw/Preview mode to the one surface", async () => {
    const onModeChange = vi.fn();
    const c = controller({
      tabs: [tab("m", { title: "README.md", path: "C:/x/README.md" })],
      activeId: "m",
      active: { content: "# Hi", loaded: true, error: null },
    });
    render(
      <EditorStage
        editor={c}
        theme="light"
        visible
        active
        hasDocs
        showActions={false}
        mode="preview"
        onModeChange={onModeChange}
      />,
    );

    expect((await screen.findByTestId("preview")).textContent).toBe("markdown:# Hi:C:/x/README.md");
    expect(screen.queryByRole("toolbar", { name: "Editor actions" })).toBeNull();
    expect(screen.getByText("Markdown", { selector: "[data-role=language]" })).toBeTruthy();
  });
});

describe("the shipped editor behaviour stays while R12 scopes its shortcuts (R12, A3)", () => {
  it("R12: Ctrl+S/Save as/N/O/W act only while an editor tab is visible and reach the terminal otherwise", () => {
    const c = controller();
    const { rerender } = render(stage(c, { visible: false, active: false }));

    for (const key of ["s", "n", "o", "w"]) {
      expect(fireEvent.keyDown(window, { key, ctrlKey: true }), `${key} reaches the terminal`).toBe(true);
    }
    expect(
      fireEvent.keyDown(window, { key: "S", ctrlKey: true, shiftKey: true }),
      "Save as reaches the terminal",
    ).toBe(true);
    expect(c.save).not.toHaveBeenCalled();
    expect(c.saveAs).not.toHaveBeenCalled();
    expect(c.newDoc).not.toHaveBeenCalled();
    expect(c.openDialog).not.toHaveBeenCalled();
    expect(c.close).not.toHaveBeenCalled();

    rerender(stage(c));
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    expect(c.save).toHaveBeenCalledWith("a");
    fireEvent.keyDown(window, { key: "S", ctrlKey: true, shiftKey: true });
    expect(c.saveAs).toHaveBeenCalledWith("a");
    fireEvent.keyDown(window, { key: "n", ctrlKey: true });
    expect(c.newDoc).toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "o", ctrlKey: true });
    expect(c.openDialog).toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "w", ctrlKey: true });
    expect(c.close).toHaveBeenCalledWith("a");
  });

  it("A3: the one lazy surface is reused and the status bar stays labelled as it is today", async () => {
    const c = controller();
    const { rerender } = render(stage(c));
    const surface = await screen.findByTestId("surface");
    expect(screen.getAllByTestId("surface")).toHaveLength(1);
    expect(screen.getByText("Plain text", { selector: "[data-role=language]" })).toBeTruthy();
    expect(screen.getByText("Unix (LF)")).toBeTruthy();
    expect(screen.getByText("UTF-8")).toBeTruthy();

    rerender(
      stage(controller({ tabs: [tab("a"), tab("b")], activeId: "b", active: { content: "beta", loaded: true, error: null } })),
    );
    expect(screen.getByTestId("surface")).toBe(surface);
    expect(screen.getAllByTestId("surface")).toHaveLength(1);
  });
});

describe("saving with the window shortcut checks the file (R3)", () => {
  it("R3: Ctrl+S while focus is outside the editor checks the saved file once after the save completes", async () => {
    let finish!: (ok: boolean) => void;
    const saved = new Promise<boolean>((resolve) => {
      finish = resolve;
    });
    const save = vi.fn(() => saved);
    const commands = { current: null as EditorCommandBridge | null };
    const c = controller({
      tabs: [tab("a", { title: "a.dart", path: "C:/p/a.dart" })],
      activeId: "a",
      active: { content: "void main() {}", loaded: true, error: null },
      save,
    });
    render(<EditorStage editor={c} theme="light" visible active hasDocs commandsRef={commands} />);
    await screen.findByTestId("surface");
    expect(commands.current).not.toBeNull();

    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    expect(save).toHaveBeenCalledWith("a");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(bridge.analyze).not.toHaveBeenCalled();

    await act(async () => {
      finish(true);
      await saved;
    });
    await waitFor(() => expect(bridge.analyze).toHaveBeenCalledWith("a"));
    expect(bridge.analyze).toHaveBeenCalledTimes(1);
  });

  it("R3: a Ctrl+S save that changes the file's path leaves the check to the document switch instead of running twice", async () => {
    let finish!: (ok: boolean) => void;
    const saved = new Promise<boolean>((resolve) => {
      finish = resolve;
    });
    const save = vi.fn(() => saved);
    const c = controller({
      tabs: [tab("a", { title: "a.dart", path: "C:/p/a.dart" })],
      activeId: "a",
      active: { content: "void main() {}", loaded: true, error: null },
      save,
    });
    const { rerender } = render(<EditorStage editor={c} theme="light" visible active hasDocs />);
    await screen.findByTestId("surface");

    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    rerender(
      <EditorStage
        editor={controller({
          tabs: [tab("a", { title: "b.dart", path: "C:/p/b.dart" })],
          activeId: "a",
          active: { content: "void main() {}", loaded: true, error: null },
          save,
        })}
        theme="light"
        visible
        active
        hasDocs
      />,
    );
    await act(async () => {
      finish(true);
      await saved;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(bridge.analyze).not.toHaveBeenCalled();
  });
});

describe("a new document started inside a workspace (R13)", () => {
  it("R13: Ctrl+N passes the workspace on screen as the home and reports the created tab", async () => {
    const newDoc = vi.fn().mockResolvedValue("n2");
    const onNewDoc = vi.fn();
    const c = controller({ newDoc });
    render(
      <EditorStage
        editor={c}
        theme="light"
        visible
        active
        hasDocs
        newDocHome="shop"
        onNewDoc={onNewDoc}
      />,
    );

    fireEvent.keyDown(window, { key: "n", ctrlKey: true });

    await waitFor(() => expect(newDoc).toHaveBeenCalledWith("shop"));
    await waitFor(() => expect(onNewDoc).toHaveBeenCalledWith("n2"));
  });

  it("R13: in the global view the new document has no workspace home", async () => {
    const newDoc = vi.fn().mockResolvedValue("n2");
    const c = controller({ newDoc });
    render(<EditorStage editor={c} theme="light" visible active hasDocs newDocHome={null} />);

    fireEvent.keyDown(window, { key: "n", ctrlKey: true });

    await waitFor(() => expect(newDoc).toHaveBeenCalledWith(null));
  });
});
