import { render, screen, waitFor } from "@testing-library/react";
import { diagnosticCount, forEachDiagnostic } from "@codemirror/lint";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnalyzerDiagnostic } from "../../api/diagnostics";
import CodeSurface from "./CodeSurface";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

// jsdom has no layout, so CodeMirror's measuring pass needs these Range methods to exist.
const emptyRect = () =>
  ({ x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) }) as DOMRect;
Range.prototype.getClientRects = () =>
  ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = emptyRect;

const analyzer: AnalyzerDiagnostic = {
  line: 1,
  column: 7,
  endColumn: 13,
  message: "Type 'string' is not assignable to type 'number'.",
  severity: "error",
  source: "tsc",
};

describe("A5 privacy of the real checking path", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    invoke.mockReset();
    invoke.mockResolvedValue([analyzer]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("A5: checking a file through CodeSurface and diagnosticsApi sends no network request and writes no storage", async () => {
    const hadFetch = "fetch" in globalThis;
    const originalFetch = globalThis.fetch;
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    const xhrOpen = vi.spyOn(XMLHttpRequest.prototype, "open").mockImplementation(() => {});
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const removeItem = vi.spyOn(Storage.prototype, "removeItem");
    const clear = vi.spyOn(Storage.prototype, "clear");
    const storedBefore = { local: localStorage.length, session: sessionStorage.length };

    try {
      render(
        <CodeSurface
          docId="a"
          value="const n: number = 'x';\n"
          filename="a.ts"
          path="C:/p/a.ts"
          dark={false}
          liveIds={["a"]}
          onChange={vi.fn()}
          onSave={vi.fn()}
        />,
      );

      const host = await screen.findByTestId("code-surface");
      await waitFor(() => expect(host.querySelector(".cm-content")).not.toBeNull());
      const view = EditorView.findFromDOM(host) as EditorView;
      expect(view).not.toBeNull();

      await waitFor(() => expect(diagnosticCount(view.state)).toBe(1));
      const messages: string[] = [];
      forEachDiagnostic(view.state, (d) => messages.push(d.message));
      expect(messages).toEqual([analyzer.message]);

      expect(invoke).toHaveBeenCalledTimes(1);
      expect(invoke).toHaveBeenCalledWith("editor_analyze", { path: "C:/p/a.ts" });
      expect(invoke.mock.calls.every(([command]) => command === "editor_analyze")).toBe(true);
    } finally {
      if (hadFetch) globalThis.fetch = originalFetch;
      else delete (globalThis as { fetch?: unknown }).fetch;
    }

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrOpen).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(storedBefore.local);
    expect(sessionStorage.length).toBe(storedBefore.session);
  });
});
