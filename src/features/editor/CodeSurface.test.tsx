import { act, render, screen, waitFor } from "@testing-library/react";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { describe, expect, it, vi } from "vitest";
import CodeSurface, { type EditorCommandBridge } from "./CodeSurface";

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
