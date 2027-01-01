import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { undo } from "@codemirror/commands";
import { diagnosticCount, forEachDiagnostic } from "@codemirror/lint";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnalyzerDiagnostic } from "../../api/diagnostics";
import { taskRegistry } from "../../shared/tasks/taskRegistry";
import CodeSurface, { type EditorCommandBridge } from "./CodeSurface";

const analyze = vi.hoisted(() => vi.fn(async (_path: string) => [] as AnalyzerDiagnostic[]));
vi.mock("../../api/diagnostics", () => ({ diagnosticsApi: { analyze } }));

// jsdom has no layout, so CodeMirror's measuring pass needs these Range methods to exist.
const emptyRect = () =>
  ({ x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) }) as DOMRect;
Range.prototype.getClientRects = () =>
  ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = emptyRect;

/**
 * Render the real CodeMirror surface (not a mock) so the per-document state map in CodeSurface
 * (undo history and caret, keyed by doc id) is exercised for real.
 */
function surface(
  docId: string,
  value: string,
  onChange = vi.fn(),
  reveal: { id: string; line: number; nonce: number } | null = null,
  onRevealDone = vi.fn(),
) {
  return (
    <CodeSurface
      docId={docId}
      value={value}
      filename={`${docId}.txt`}
      dark={false}
      liveIds={["a", "b"]}
      onChange={onChange}
      onSave={vi.fn()}
      reveal={reveal}
      onRevealDone={onRevealDone}
    />
  );
}

async function mountedView(): Promise<EditorView> {
  const host = await screen.findByTestId("code-surface");
  await waitFor(() => expect(host.querySelector(".cm-content")).not.toBeNull());
  const view = EditorView.findFromDOM(host);
  expect(view).not.toBeNull();
  return view as EditorView;
}

describe("CodeSurface per-document state (R6, A4)", () => {
  it("R6/A4: each document keeps its own caret and undo history while another tab is displayed", async () => {
    const { rerender } = render(surface("a", "alpha"));
    const v = await mountedView();

    // An edit in "a" (one undo step) with the caret left at offset 2.
    act(() => {
      v.dispatch({ changes: { from: 5, insert: "!" }, selection: { anchor: 2 } });
    });
    expect(v.state.doc.toString()).toBe("alpha!");
    expect(v.state.selection.main.head).toBe(2);

    // Switch to the other tab: the same one surface now shows "b".
    rerender(surface("b", "beta"));
    await waitFor(() => expect(v.state.doc.toString()).toBe("beta"));

    // Switch back: "a" came back with its edit and its caret exactly where they were.
    rerender(surface("a", "alpha"));
    await waitFor(() => expect(v.state.doc.toString()).toBe("alpha!"));
    expect(v.state.selection.main.head).toBe(2);

    // Its undo history survived too, so the edit made before the switch can be undone.
    let undone = false;
    act(() => {
      undone = undo(v);
    });
    expect(undone).toBe(true);
    expect(v.state.doc.toString()).toBe("alpha");
  });

  it("R2: a reveal lands the caret on its line and is reported done once", async () => {
    const done = vi.fn();
    render(surface("a", "one\ntwo\nthree\nfour", vi.fn(), { id: "a", line: 3, nonce: 1 }, done));
    const v = await mountedView();

    await waitFor(() => expect(v.state.doc.lineAt(v.state.selection.main.head).number).toBe(3));
    expect(done).toHaveBeenCalled();
  });

  it("R2: a reveal past the end of the file clamps to the last line instead of throwing", async () => {
    render(surface("a", "one\ntwo", vi.fn(), { id: "a", line: 99, nonce: 1 }, vi.fn()));
    const v = await mountedView();

    await waitFor(() => expect(v.state.doc.lineAt(v.state.selection.main.head).number).toBe(2));
  });

  it("R6: a document opened for the first time starts from the current value, not another tab's state", async () => {
    const { rerender } = render(surface("a", "alpha"));
    const v = await mountedView();
    act(() => {
      v.dispatch({ changes: { from: 5, insert: "!" }, selection: { anchor: 2 } });
    });

    rerender(surface("b", "beta"));
    await waitFor(() => expect(v.state.doc.toString()).toBe("beta"));
    expect(v.state.selection.main.head).toBe(0);
    expect(v.state.doc.toString()).not.toContain("!");
  });
});

describe("CodeSurface clean reload display (R5, A2, A1)", () => {
  const make = (docId: string, value: string, onChange: (id: string, text: string) => void, reloadRevision: number) => (
    <CodeSurface
      docId={docId}
      value={value}
      filename={`${docId}.txt`}
      dark={false}
      liveIds={["a", "b"]}
      onChange={onChange}
      onSave={vi.fn()}
      reloadRevision={reloadRevision}
    />
  );

  it("A2/R5: a changed revision replaces only this document's text with no onChange and leaves the other tab's cached state", async () => {
    const onChange = vi.fn();
    const { rerender } = render(make("a", "alpha", onChange, 0));
    const v = await mountedView();
    act(() => {
      v.dispatch({ changes: { from: 5, insert: "A" } });
    });
    await new Promise((resolve) => setTimeout(resolve, 220));
    expect(onChange).toHaveBeenLastCalledWith("a", "alphaA");
    onChange.mockClear();

    rerender(make("b", "beta", onChange, 0));
    await waitFor(() => expect(v.state.doc.toString()).toBe("beta"));
    act(() => {
      v.dispatch({ changes: { from: 4, insert: "B" } });
    });
    await new Promise((resolve) => setTimeout(resolve, 220));
    expect(onChange).toHaveBeenLastCalledWith("b", "betaB");
    onChange.mockClear();

    rerender(make("a", "alphaA", onChange, 0));
    await waitFor(() => expect(v.state.doc.toString()).toBe("alphaA"));

    rerender(make("a", "disk alpha", onChange, 1));
    await waitFor(() => expect(v.state.doc.toString()).toBe("disk alpha"));
    expect(onChange).not.toHaveBeenCalled();

    rerender(make("b", "betaB", onChange, 0));
    await waitFor(() => expect(v.state.doc.toString()).toBe("betaB"));
  });

  it("A2/R5: selecting a document reloaded while another tab was shown displays its new disk text", async () => {
    const onChange = vi.fn();
    const { rerender } = render(make("a", "alpha", onChange, 0));
    const v = await mountedView();
    rerender(make("b", "beta", onChange, 0));
    await waitFor(() => expect(v.state.doc.toString()).toBe("beta"));
    rerender(make("a", "alpha", onChange, 0));
    await waitFor(() => expect(v.state.doc.toString()).toBe("alpha"));

    rerender(make("b", "beta from disk", onChange, 1));
    await waitFor(() => expect(v.state.doc.toString()).toBe("beta from disk"));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("A1: a revision arriving while typing is still unreported keeps the typed text and reports it", async () => {
    const onChange = vi.fn();
    const { rerender } = render(make("a", "alpha", onChange, 0));
    const v = await mountedView();
    act(() => {
      v.dispatch({ changes: { from: 5, insert: "!" } });
    });

    rerender(make("a", "disk alpha", onChange, 1));
    expect(v.state.doc.toString()).toBe("alpha!");
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("a", "alpha!"), { timeout: 1000 });
  });
});

describe("CodeSurface command bridge (A1, R2)", () => {
  const mount = async (value = "alpha") => {
    const commands: { current: EditorCommandBridge | null } = { current: null };
    render(
      <CodeSurface
        docId="a"
        value={value}
        filename="a.txt"
        dark={false}
        liveIds={["a"]}
        onChange={vi.fn()}
        onSave={vi.fn()}
        commandsRef={commands}
      />,
    );
    const v = await mountedView();
    await waitFor(() => expect(commands.current).not.toBeNull());
    return { v, commands: commands as { current: EditorCommandBridge } };
  };

  const clipboard = (over: { writeText?: ReturnType<typeof vi.fn>; readText?: ReturnType<typeof vi.fn> } = {}) => {
    const writeText = over.writeText ?? vi.fn(async () => {});
    const readText = over.readText ?? vi.fn(async () => "XY");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText, readText },
    });
    return { writeText, readText };
  };

  it("A1/R2: select all selects the whole document, Copy copies the selection and Cut copies then deletes it", async () => {
    const { v, commands } = await mount();
    const { writeText } = clipboard();

    expect(commands.current.hasSelection()).toBe(false);
    act(() => commands.current.selectAll());
    expect(v.state.selection.main.from).toBe(0);
    expect(v.state.selection.main.to).toBe(5);
    expect(commands.current.hasSelection()).toBe(true);

    await act(async () => {
      await commands.current.copy();
    });
    expect(writeText).toHaveBeenLastCalledWith("alpha");
    expect(v.state.doc.toString()).toBe("alpha");

    act(() => {
      v.dispatch({ selection: { anchor: 0, head: 2 } });
    });
    await act(async () => {
      await commands.current.cut();
    });
    expect(writeText).toHaveBeenLastCalledWith("al");
    expect(v.state.doc.toString()).toBe("pha");
    expect(commands.current.hasSelection()).toBe(false);
  });

  it("A1/R2: paste reads the clipboard and replaces the current selection", async () => {
    const { v, commands } = await mount();
    clipboard({ readText: vi.fn(async () => "XY") });
    act(() => {
      v.dispatch({ selection: { anchor: 1, head: 3 } });
    });
    await act(async () => {
      await commands.current.paste();
    });
    expect(v.state.doc.toString()).toBe("aXYha");
    expect(commands.current.hasSelection()).toBe(false);
  });

  it("A1/R2: with no selection Cut and Copy do nothing and a failed paste leaves the document alone", async () => {
    const { v, commands } = await mount();
    const { writeText } = clipboard({ readText: vi.fn(async () => Promise.reject(new Error("nope"))) });

    await act(async () => {
      await commands.current.copy();
      await commands.current.cut();
      await commands.current.paste();
    });
    expect(writeText).not.toHaveBeenCalled();
    expect(v.state.doc.toString()).toBe("alpha");
  });

  it("A1: focus puts keyboard focus back in the CodeMirror document", async () => {
    const { v, commands } = await mount();
    act(() => commands.current.focus());
    await waitFor(() => expect(v.hasFocus).toBe(true));
  });

  it("A1/R2: cut leaves the document unchanged when the clipboard write fails", async () => {
    const { v, commands } = await mount();
    clipboard({ writeText: vi.fn(async () => Promise.reject(new Error("denied"))) });
    act(() => commands.current.selectAll());
    await act(async () => {
      await commands.current.cut();
    });
    expect(v.state.doc.toString()).toBe("alpha");
  });

  it("R2: Cut, Copy, Paste and Select all ignore a different document than the one requested", async () => {
    const commands: { current: EditorCommandBridge | null } = { current: null };
    const { rerender } = render(
      <CodeSurface
        docId="a"
        value="alpha"
        filename="a.txt"
        dark={false}
        liveIds={["a", "b"]}
        onChange={vi.fn()}
        onSave={vi.fn()}
        commandsRef={commands}
      />,
    );
    const v = await mountedView();
    await waitFor(() => expect(commands.current).not.toBeNull());
    const { writeText, readText } = clipboard({ readText: vi.fn(async () => "XY") });

    rerender(
      <CodeSurface
        docId="b"
        value="beta"
        filename="b.txt"
        dark={false}
        liveIds={["a", "b"]}
        onChange={vi.fn()}
        onSave={vi.fn()}
        commandsRef={commands}
      />,
    );
    await waitFor(() => expect(v.state.doc.toString()).toBe("beta"));
    act(() => {
      v.dispatch({ selection: { anchor: 1, head: 3 } });
    });

    await act(async () => {
      commands.current?.selectAll("a");
      await commands.current?.copy("a");
      await commands.current?.cut("a");
      await commands.current?.paste("a");
    });
    expect(v.state.doc.toString()).toBe("beta");
    expect(v.state.selection.main.from).toBe(1);
    expect(v.state.selection.main.to).toBe(3);
    expect(writeText).not.toHaveBeenCalled();
    expect(readText).not.toHaveBeenCalled();

    act(() => commands.current?.selectAll("b"));
    expect(v.state.selection.main.from).toBe(0);
    expect(v.state.selection.main.to).toBe(4);
  });
});

describe("CodeSurface syntax checking and diagnostics (R1, R2, R3, R4, A2, A3, A5)", () => {
  beforeEach(() => {
    analyze.mockReset();
    analyze.mockResolvedValue([]);
  });

  const diagnosticsOf = (view: EditorView) => {
    const list: { from: number; to: number; severity: string; message: string; source?: string }[] = [];
    forEachDiagnostic(view.state, (d, from, to) =>
      list.push({ from, to, severity: d.severity, message: d.message, source: d.source }),
    );
    return list;
  };

  const delay = (ms: number) => act(async () => await new Promise((resolve) => setTimeout(resolve, ms)));

  const pressKey = (
    target: Element,
    init: { key: string; code: string; keyCode: number; ctrlKey?: boolean; shiftKey?: boolean },
  ) => {
    const event = new KeyboardEvent("keydown", {
      key: init.key,
      code: init.code,
      bubbles: true,
      cancelable: true,
      ctrlKey: init.ctrlKey ?? false,
      shiftKey: init.shiftKey ?? false,
    });
    Object.defineProperty(event, "keyCode", { value: init.keyCode });
    Object.defineProperty(event, "which", { value: init.keyCode });
    fireEvent(target, event);
  };

  const analyzerError = (over: Partial<AnalyzerDiagnostic> = {}): AnalyzerDiagnostic => ({
    line: 1,
    column: 1,
    endColumn: 2,
    message: "analyzer error",
    severity: "error",
    source: "dart",
    ...over,
  });

  const defer = <T,>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  };

  const lintSurface = (opts: {
    docId?: string;
    value?: string;
    filename?: string;
    path?: string | null;
    liveIds?: string[];
    onSave?: () => Promise<unknown> | void;
    commandsRef?: { current: EditorCommandBridge | null };
    onProblemCountChange?: (count: number) => void;
  }) => (
    <CodeSurface
      docId={opts.docId ?? "a"}
      value={opts.value ?? ""}
      filename={opts.filename ?? "a.js"}
      path={opts.path === undefined ? "C:/p/a.js" : opts.path}
      dark={false}
      liveIds={opts.liveIds ?? ["a"]}
      onChange={vi.fn()}
      onSave={opts.onSave ?? vi.fn()}
      commandsRef={opts.commandsRef}
      onProblemCountChange={opts.onProblemCountChange}
    />
  );

  const mountAndLoad = async (filename: string, value: string, path = "C:/p/a.ts") => {
    render(lintSurface({ filename, value, path }));
    const v = await mountedView();
    return v;
  };

  it("R1: shows a live syntax diagnostic for JavaScript and clears it when the code becomes valid", async () => {
    const v = await mountAndLoad("a.js", "const x = ;\n", "C:/p/a.js");
    await waitFor(() => expect(diagnosticCount(v.state)).toBeGreaterThan(0));
    expect(diagnosticsOf(v).some((d) => d.severity === "error" && d.source === "syntax")).toBe(true);

    act(() => {
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: "const x = 1;\n" } });
    });
    await waitFor(() => expect(diagnosticCount(v.state)).toBe(0));

    act(() => {
      v.dispatch({ changes: { from: v.state.doc.length, insert: "const y = ;\n" } });
    });
    await waitFor(() => expect(diagnosticCount(v.state)).toBeGreaterThan(0));
  });

  it("R1/R2: shows a SQL syntax diagnostic from the loaded parser without an analyzer call", async () => {
    const v = await mountAndLoad("a.sql", "SELECT (1;\n", "C:/p/a.sql");
    await waitFor(() => expect(diagnosticCount(v.state)).toBeGreaterThan(0));
    expect(analyze).not.toHaveBeenCalled();
  });

  it("R1/R2: a valid file has no false syntax error while its analyzer is still running", async () => {
    const pending = defer<AnalyzerDiagnostic[]>();
    analyze.mockReturnValue(pending.promise);
    const v = await mountAndLoad("a.ts", "const x: number = 1;\n", "C:/p/a.ts");
    await delay(180);
    expect(diagnosticCount(v.state)).toBe(0);
  });

  it("R4: Mod-Shift-m toggles the built-in diagnostics panel without clearing diagnostics", async () => {
    const v = await mountAndLoad("a.js", "const x = ;\n", "C:/p/a.js");
    await waitFor(() => expect(diagnosticCount(v.state)).toBeGreaterThan(0));

    pressKey(v.contentDOM, { key: "M", code: "KeyM", keyCode: 77, ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(document.querySelector(".cm-panel-lint")).not.toBeNull());
    const before = diagnosticCount(v.state);

    pressKey(v.contentDOM, { key: "M", code: "KeyM", keyCode: 77, ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(document.querySelector(".cm-panel-lint")).toBeNull());
    expect(diagnosticCount(v.state)).toBe(before);
  });

  it("R4: the built-in panel lists a diagnostic and clicking it jumps to the error", async () => {
    const v = await mountAndLoad("a.js", "const a = 1;\nconst b = ;\n", "C:/p/a.js");
    await waitFor(() => expect(diagnosticCount(v.state)).toBeGreaterThan(0));

    pressKey(v.contentDOM, { key: "M", code: "KeyM", keyCode: 77, ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(document.querySelector(".cm-panel-lint .cm-diagnostic")).not.toBeNull());

    const item = document.querySelector(".cm-panel-lint .cm-diagnostic") as HTMLElement;
    fireEvent.click(item);
    await waitFor(() => expect(v.state.doc.lineAt(v.state.selection.main.head).number).toBe(2));
  });

  it("R4: the bridge toggle opens and closes the panel for the active document", async () => {
    const commands: { current: EditorCommandBridge | null } = { current: null };
    render(lintSurface({ commandsRef: commands }));
    const v = await mountedView();
    await waitFor(() => expect(commands.current).not.toBeNull());

    act(() => commands.current?.toggleLintPanel());
    await waitFor(() => expect(document.querySelector(".cm-panel-lint")).not.toBeNull());
    act(() => commands.current?.toggleLintPanel());
    await waitFor(() => expect(document.querySelector(".cm-panel-lint")).toBeNull());
    expect(v.state).toBeTruthy();
  });

  it("R3: loading a Dart file and switching tabs each trigger analyzer runs", async () => {
    const { rerender } = render(lintSurface({ filename: "a.dart", path: "C:/p/a.dart", value: "void main() {}" }));
    await mountedView();
    await waitFor(() => expect(analyze).toHaveBeenCalledWith("C:/p/a.dart"));
    analyze.mockClear();

    rerender(lintSurface({ docId: "b", filename: "b.dart", path: "C:/p/b.dart", liveIds: ["a", "b"], value: "void other() {}" }));
    await waitFor(() => expect(analyze).toHaveBeenCalledWith("C:/p/b.dart"));
    await mountedView();
    analyze.mockClear();

    rerender(lintSurface({ docId: "a", filename: "a.dart", path: "C:/p/a.dart", liveIds: ["a", "b"], value: "void main() {}" }));
    await waitFor(() => expect(analyze).toHaveBeenCalledWith("C:/p/a.dart"));
  });

  it("R3: focusing the editor and saving trigger analyzer runs", async () => {
    const onSave = vi.fn();
    render(lintSurface({ filename: "a.cs", path: "C:/p/a.cs", value: "class A {}", onSave }));
    const v = await mountedView();
    await waitFor(() => expect(analyze).toHaveBeenCalledWith("C:/p/a.cs"));
    analyze.mockClear();

    fireEvent.focus(v.contentDOM);
    await waitFor(() => expect(analyze).toHaveBeenCalledWith("C:/p/a.cs"));
    analyze.mockClear();

    pressKey(v.contentDOM, { key: "s", code: "KeyS", keyCode: 83, ctrlKey: true });
    expect(onSave).toHaveBeenCalled();
    await waitFor(() => expect(analyze).toHaveBeenCalledWith("C:/p/a.cs"));
  });

  it("R3: typing in a Dart or C# file never starts an analyzer run", async () => {
    const v = await mountAndLoad("a.dart", "void main() {}\n", "C:/p/a.dart");
    await waitFor(() => expect(analyze).toHaveBeenCalledWith("C:/p/a.dart"));
    analyze.mockClear();

    act(() => {
      v.dispatch({ changes: { from: 0, insert: "// typed\n" } });
    });
    await delay(200);

    expect(analyze).not.toHaveBeenCalled();
  });

  it("R3: typing in a C# file never starts an analyzer run", async () => {
    const v = await mountAndLoad("a.cs", "class A {}\n", "C:/p/a.cs");
    await waitFor(() => expect(analyze).toHaveBeenCalledWith("C:/p/a.cs"));
    analyze.mockClear();

    act(() => {
      v.dispatch({ changes: { from: 0, insert: "// typed\n" } });
    });
    await delay(200);

    expect(analyze).not.toHaveBeenCalled();
  });

  it("R3: saving runs the analyzer once, only after the save completes", async () => {
    let finishSave!: () => void;
    const saved = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    const onSave = vi.fn(() => saved);
    render(lintSurface({ docId: "a", filename: "a.dart", path: "C:/p/a.dart", value: "void main() {}", onSave }));
    const v = await mountedView();
    await waitFor(() => expect(analyze).toHaveBeenCalledWith("C:/p/a.dart"));
    analyze.mockClear();

    pressKey(v.contentDOM, { key: "s", code: "KeyS", keyCode: 83, ctrlKey: true });
    expect(onSave).toHaveBeenCalledTimes(1);
    await delay(20);
    expect(analyze).not.toHaveBeenCalled();

    await act(async () => {
      finishSave();
      await saved;
    });
    await waitFor(() => expect(analyze).toHaveBeenCalledTimes(1));
    expect(analyze).toHaveBeenCalledWith("C:/p/a.dart");
  });

  it("R3/A2: a save that changes the file's path does not start a second analyzer run", async () => {
    let finishSave!: () => void;
    const saved = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    const onSave = vi.fn(() => saved);
    const { rerender } = render(
      lintSurface({ docId: "a", filename: "a.dart", path: "C:/p/a.dart", value: "void main() {}", onSave }),
    );
    const v = await mountedView();
    await waitFor(() => expect(analyze).toHaveBeenCalledWith("C:/p/a.dart"));
    analyze.mockClear();

    pressKey(v.contentDOM, { key: "s", code: "KeyS", keyCode: 83, ctrlKey: true });
    expect(onSave).toHaveBeenCalledTimes(1);
    await act(async () => {
      finishSave();
      await saved;
    });

    rerender(
      lintSurface({ docId: "a", filename: "b.dart", path: "C:/p/b.dart", value: "void main() {}", onSave }),
    );
    await waitFor(() => expect(analyze).toHaveBeenCalledWith("C:/p/b.dart"));
    await delay(30);
    expect(analyze).toHaveBeenCalledTimes(1);
  });

  it("R3/A2: a first save that sets the path starts one analyzer run for the new file", async () => {
    const onSave = vi.fn(async () => true);
    const { rerender } = render(lintSurface({ docId: "a", filename: "Untitled", path: null, value: "void main() {}", onSave }));
    const v = await mountedView();
    await delay(20);
    expect(analyze).not.toHaveBeenCalled();

    pressKey(v.contentDOM, { key: "s", code: "KeyS", keyCode: 83, ctrlKey: true });
    expect(onSave).toHaveBeenCalledTimes(1);
    await delay(10);
    rerender(lintSurface({ docId: "a", filename: "a.dart", path: "C:/p/a.dart", value: "void main() {}", onSave }));
    await waitFor(() => expect(analyze).toHaveBeenCalledWith("C:/p/a.dart"));
    await delay(80);
    expect(analyze).toHaveBeenCalledTimes(1);
  });

  it("R3/A2: a Save As completion that arrives before the new path renders still checks only the new path once", async () => {
    const onSave = vi.fn(async () => true);
    const { rerender } = render(lintSurface({ docId: "a", filename: "a.dart", path: "C:/p/a.dart", value: "void a() {}", onSave }));
    const v = await mountedView();
    await waitFor(() => expect(analyze).toHaveBeenCalledWith("C:/p/a.dart"));
    analyze.mockClear();

    pressKey(v.contentDOM, { key: "s", code: "KeyS", keyCode: 83, ctrlKey: true });
    expect(onSave).toHaveBeenCalledTimes(1);
    await delay(10);
    expect(analyze).not.toHaveBeenCalled();

    rerender(lintSurface({ docId: "a", filename: "b.dart", path: "C:/p/b.dart", value: "void a() {}", onSave }));
    await waitFor(() => expect(analyze).toHaveBeenCalledWith("C:/p/b.dart"));
    await delay(80);
    expect(analyze).toHaveBeenCalledTimes(1);
  });

  it("R3/A2: a save that completes after switching tabs does not analyze the other tab", async () => {
    let finishSave!: () => void;
    const saved = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    const onSave = vi.fn(() => saved);
    const { rerender } = render(
      lintSurface({ docId: "a", filename: "a.dart", path: "C:/p/a.dart", value: "void a() {}", onSave }),
    );
    const v = await mountedView();
    await waitFor(() => expect(analyze).toHaveBeenCalledWith("C:/p/a.dart"));
    analyze.mockClear();

    pressKey(v.contentDOM, { key: "s", code: "KeyS", keyCode: 83, ctrlKey: true });
    expect(onSave).toHaveBeenCalledTimes(1);

    rerender(
      lintSurface({
        docId: "b",
        filename: "b.dart",
        path: "C:/p/b.dart",
        liveIds: ["a", "b"],
        value: "void b() {}",
        onSave,
      }),
    );
    await waitFor(() => expect(v.state.doc.toString()).toBe("void b() {}"));
    await waitFor(() => expect(analyze).toHaveBeenCalledWith("C:/p/b.dart"));
    analyze.mockClear();

    await act(async () => {
      finishSave();
      await saved;
    });
    await delay(30);
    expect(analyze).not.toHaveBeenCalled();
  });

  it("R3: an unrelated extension, SQL and unsaved files do not call the analyzer", async () => {
    const { rerender } = render(lintSurface({ filename: "a.txt", path: "C:/p/a.txt", value: "hello" }));
    await mountedView();
    rerender(lintSurface({ docId: "b", filename: "b.sql", path: "C:/p/b.sql", value: "SELECT 1;", liveIds: ["a", "b"] }));
    await waitFor(() => expect(analyze).not.toHaveBeenCalled());
    rerender(lintSurface({ docId: "c", filename: "c.dart", path: null, value: "", liveIds: ["a", "b", "c"] }));
    await waitFor(() => expect(analyze).not.toHaveBeenCalled());
  });

  it("R3: regaining focus of the whole app window does not start an analyzer run", async () => {
    const v = await mountAndLoad("a.dart", "void main() {}\n", "C:/p/a.dart");
    await waitFor(() => expect(analyze).toHaveBeenCalledWith("C:/p/a.dart"));
    analyze.mockClear();

    act(() => {
      window.dispatchEvent(new Event("focus"));
      fireEvent.focus(v.contentDOM);
    });
    await delay(30);

    expect(analyze).not.toHaveBeenCalled();
  });

  it("R3/A2: an older analyzer result that finishes later does not replace the newer diagnostics", async () => {
    const first = defer<AnalyzerDiagnostic[]>();
    const second = defer<AnalyzerDiagnostic[]>();
    analyze.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);
    const commands: { current: EditorCommandBridge | null } = { current: null };
    render(lintSurface({ filename: "a.dart", path: "C:/p/a.dart", value: "void main() {}\n", commandsRef: commands }));
    const v = await mountedView();
    await waitFor(() => expect(analyze).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(commands.current).not.toBeNull());

    act(() => {
      commands.current?.analyze();
    });
    await waitFor(() => expect(analyze).toHaveBeenCalledTimes(2));

    await act(async () => {
      second.resolve([analyzerError({ message: "newer" })]);
    });
    await waitFor(() => expect(diagnosticsOf(v).some((d) => d.message === "newer")).toBe(true));

    await act(async () => {
      first.resolve([analyzerError({ message: "older" })]);
    });
    await delay(20);
    expect(diagnosticsOf(v).map((d) => d.message)).toEqual(["newer"]);
  });

  it("R3/A2: a result for a tab that is no longer active is ignored", async () => {
    const first = defer<AnalyzerDiagnostic[]>();
    analyze.mockImplementationOnce(() => first.promise).mockResolvedValue([]);
    const { rerender } = render(lintSurface({ filename: "a.dart", path: "C:/p/a.dart", value: "void a() {}" }));
    const v = await mountedView();
    await waitFor(() => expect(analyze).toHaveBeenCalledWith("C:/p/a.dart"));

    rerender(lintSurface({ docId: "b", filename: "b.dart", path: "C:/p/b.dart", liveIds: ["a", "b"], value: "void b() {}" }));
    await waitFor(() => expect(v.state.doc.toString()).toBe("void b() {}"));

    await act(async () => {
      first.resolve([analyzerError({ message: "from tab a" })]);
    });
    await delay(20);
    expect(diagnosticsOf(v).some((d) => d.message === "from tab a")).toBe(false);
  });

  it("R2/R3: a failed or missing SDK analyzer shows no diagnostics and no notice", async () => {
    analyze.mockRejectedValue(new Error("dart SDK not found"));
    const v = await mountAndLoad("a.dart", "void main() {}\n", "C:/p/a.dart");
    await delay(30);
    expect(diagnosticCount(v.state)).toBe(0);
    expect(document.body.textContent).not.toContain("dart SDK not found");
  });

  it("R4/A3: analyzer diagnostics with a location appear mapped, and warning diagnostics do not", async () => {
    analyze.mockResolvedValue([
      analyzerError({ line: 2, column: 7, endColumn: 11, message: "compile error", source: "dart" }),
      analyzerError({ line: 2, column: 1, endColumn: 2, message: "just a warning", severity: "warning" }),
    ]);
    const v = await mountAndLoad("a.dart", "void main() {\n  bad name();\n}\n", "C:/p/a.dart");
    await waitFor(() => expect(diagnosticCount(v.state)).toBe(1));
    const [mapped] = diagnosticsOf(v);
    expect(mapped.message).toBe("compile error");
    expect(mapped.source).toBe("dart");
    expect(v.state.doc.lineAt(mapped.from).number).toBe(2);
  });

  it("R4/A3: an analyzer diagnostic past the end of the document clamps safely", async () => {
    analyze.mockResolvedValue([analyzerError({ line: 999, column: 50, endColumn: 60, message: "far away" })]);
    const v = await mountAndLoad("a.dart", "void main() {}\n", "C:/p/a.dart");
    await waitFor(() => expect(diagnosticCount(v.state)).toBe(1));
    const [mapped] = diagnosticsOf(v);
    expect(mapped.from).toBe(v.state.doc.length);
    expect(mapped.to).toBe(v.state.doc.length);
  });

  it("R4/A5: reports the active document's problem count, including zero, and drops a closed tab's diagnostics", async () => {
    const counts: number[] = [];
    analyze.mockImplementation(async (path) =>
      path === "C:/p/a.dart" ? [analyzerError({ message: "problem in a" })] : [],
    );
    const { rerender } = render(
      lintSurface({
        filename: "a.dart",
        path: "C:/p/a.dart",
        value: "void a() {}",
        liveIds: ["a", "b"],
        onProblemCountChange: (n) => counts.push(n),
      }),
    );
    const v = await mountedView();
    await waitFor(() => expect(counts[counts.length - 1]).toBe(1));

    rerender(
      lintSurface({
        docId: "b",
        filename: "b.dart",
        path: "C:/p/b.dart",
        value: "void b() {}",
        liveIds: ["a", "b"],
        onProblemCountChange: (n) => counts.push(n),
      }),
    );
    await waitFor(() => expect(v.state.doc.toString()).toBe("void b() {}"));
    await waitFor(() => expect(counts[counts.length - 1]).toBe(0));

    rerender(
      lintSurface({
        docId: "b",
        filename: "b.dart",
        path: "C:/p/b.dart",
        value: "void b() {}",
        liveIds: ["b"],
        onProblemCountChange: (n) => counts.push(n),
      }),
    );
    analyze.mockImplementation(() => new Promise<AnalyzerDiagnostic[]>(() => {}));
    rerender(
      lintSurface({
        docId: "a",
        filename: "a.dart",
        path: "C:/p/a.dart",
        value: "void a() {}",
        liveIds: ["a", "b"],
        onProblemCountChange: (n) => counts.push(n),
      }),
    );
    await waitFor(() => expect(v.state.doc.toString()).toBe("void a() {}"));
    await delay(30);
    expect(diagnosticCount(v.state)).toBe(0);
  });
});

describe("CodeSurface after-save analysis task (R7)", () => {
  beforeEach(() => {
    analyze.mockReset();
    analyze.mockResolvedValue([]);
    taskRegistry.reset();
  });
  afterEach(() => {
    taskRegistry.reset();
  });

  const analyzeTasks = () => taskRegistry.getSnapshot().filter((t) => t.key === "analyze:a");

  const defer = <T,>() => {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    return { promise, resolve, reject };
  };

  const pressSave = (target: Element) => {
    const event = new KeyboardEvent("keydown", {
      key: "s",
      code: "KeyS",
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
    });
    Object.defineProperty(event, "keyCode", { value: 83 });
    Object.defineProperty(event, "which", { value: 83 });
    fireEvent(target, event);
  };

  const surfaceOf = (opts: { liveIds?: string[]; onSave?: () => Promise<unknown> | void } = {}) => (
    <CodeSurface
      docId="a"
      value="void a() {}"
      filename="a.dart"
      path="C:/p/a.dart"
      dark={false}
      liveIds={opts.liveIds ?? ["a"]}
      onChange={vi.fn()}
      onSave={opts.onSave ?? vi.fn(async () => true)}
    />
  );

  it("R7: the analysis after a save is listed as one strip-only task named for the file", async () => {
    render(surfaceOf());
    const v = await mountedView();
    await waitFor(() => expect(analyze).toHaveBeenCalledWith("C:/p/a.dart"));
    await waitFor(() => expect(analyzeTasks()).toHaveLength(0));
    analyze.mockClear();

    const answer = defer<AnalyzerDiagnostic[]>();
    analyze.mockReturnValue(answer.promise);
    pressSave(v.contentDOM);
    await waitFor(() => expect(analyze).toHaveBeenCalledWith("C:/p/a.dart"));

    const listed = analyzeTasks();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      key: "analyze:a",
      label: "Checking code: a.dart",
      stripOnly: true,
      state: "running",
    });

    await act(async () => {
      answer.resolve([]);
      await answer.promise;
    });
    await waitFor(() => expect(analyzeTasks()).toHaveLength(0));
  });

  it("R7: saving again while an analysis of the same file runs analyses the latest save and leaves one entry", async () => {
    render(surfaceOf());
    const v = await mountedView();
    await waitFor(() => expect(analyze).toHaveBeenCalledWith("C:/p/a.dart"));
    await waitFor(() => expect(analyzeTasks()).toHaveLength(0));
    analyze.mockClear();

    const first = defer<AnalyzerDiagnostic[]>();
    const second = defer<AnalyzerDiagnostic[]>();
    analyze.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);

    pressSave(v.contentDOM);
    await waitFor(() => expect(analyze).toHaveBeenCalledTimes(1));
    pressSave(v.contentDOM);
    await waitFor(() => expect(analyze).toHaveBeenCalledTimes(2));
    expect(analyzeTasks()).toHaveLength(1);
    expect(analyzeTasks()[0]).toMatchObject({ state: "running", label: "Checking code: a.dart", stripOnly: true });

    await act(async () => {
      second.resolve([
        { line: 1, column: 1, endColumn: 2, message: "newer", severity: "error", source: "dart" },
      ]);
      await second.promise;
    });
    await act(async () => {
      first.resolve([
        { line: 1, column: 1, endColumn: 2, message: "older", severity: "error", source: "dart" },
      ]);
      await first.promise;
    });

    const messages: string[] = [];
    forEachDiagnostic(v.state, (d) => messages.push(d.message));
    expect(messages).toEqual(["newer"]);
  });

  it("R7: a failed analysis and a closed file do not leave a running entry", async () => {
    const closed = defer<AnalyzerDiagnostic[]>();
    analyze.mockReturnValue(closed.promise);
    const { rerender, unmount } = render(surfaceOf({ liveIds: ["a", "b"] }));
    await mountedView();
    await waitFor(() => expect(analyzeTasks()).toHaveLength(1));

    rerender(surfaceOf({ liveIds: ["b"] }));
    await waitFor(() => expect(analyzeTasks()).toHaveLength(0));
    await act(async () => {
      closed.resolve([]);
      await closed.promise;
    });
    unmount();

    analyze.mockReset();
    analyze.mockRejectedValue(new Error("dart SDK not found"));
    render(surfaceOf());
    const v = await mountedView();
    await waitFor(() => expect(analyze).toHaveBeenCalled());
    await waitFor(() => expect(analyzeTasks().some((t) => t.state === "running")).toBe(false));
    expect(v.state).toBeTruthy();

    const reopened = defer<AnalyzerDiagnostic[]>();
    analyze.mockReset();
    analyze.mockReturnValue(reopened.promise);
    const later = render(surfaceOf());
    await waitFor(() => expect(analyze).toHaveBeenCalled());
    await waitFor(() => expect(analyzeTasks()).toHaveLength(1));
    later.unmount();
    expect(analyzeTasks()).toHaveLength(0);
  });
});
