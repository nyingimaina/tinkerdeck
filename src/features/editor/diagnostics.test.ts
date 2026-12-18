import { EditorState } from "@codemirror/state";
import { ensureSyntaxTree, LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { describe, expect, it, vi } from "vitest";
import type { AnalyzerDiagnostic } from "../../api/diagnostics";
import {
  analyzerForFile,
  createAnalyzerTracker,
  createSaveAnalyzer,
  isAnalyzerFile,
  saveTargetSignature,
} from "./analyzerTrigger";
import { mapAnalyzerDiagnostics, problemCountLabel } from "./diagnosticMapping";
import {
  fileExtension,
  isParseCheckedFile,
  MAX_SYNTAX_DIAGNOSTICS,
  PARSED_EXTENSIONS,
  syntaxDiagnostics,
  syntaxDiagnosticsFromTree,
} from "./syntaxDiagnostics";

async function stateFor(filename: string, doc: string): Promise<EditorState> {
  const description = LanguageDescription.matchFilename(languages, filename);
  if (!description) throw new Error(`No language description for ${filename}`);
  const support = await description.load();
  return EditorState.create({ doc, extensions: [support] });
}

const error = (over: Partial<AnalyzerDiagnostic> = {}): AnalyzerDiagnostic => ({
  line: 1,
  column: 1,
  endColumn: 2,
  message: "problem",
  severity: "error",
  source: "tsc",
  ...over,
});

describe("R1 syntax diagnostics from the loaded Lezer parsers", () => {
  it("R1: reports a syntax error in JavaScript and TypeScript and none for valid code", async () => {
    const brokenJs = await stateFor("a.js", "const x = ;\n");
    expect(syntaxDiagnostics(brokenJs, "a.js").length).toBeGreaterThan(0);

    const brokenTs = await stateFor("a.ts", "const n: number = ;\n");
    expect(syntaxDiagnostics(brokenTs, "a.ts").length).toBeGreaterThan(0);

    const validJs = await stateFor("a.js", "const x = 1;\nconsole.log(x);\n");
    expect(syntaxDiagnostics(validJs, "a.js")).toEqual([]);

    const validTs = await stateFor("a.ts", "const n: number = 1;\nexport default n;\n");
    expect(syntaxDiagnostics(validTs, "a.ts")).toEqual([]);
  });

  it("R1: reports a syntax error in SQL and none for valid SQL", async () => {
    const broken = await stateFor("a.sql", "SELECT (1;\n");
    expect(syntaxDiagnostics(broken, "a.sql").length).toBeGreaterThan(0);

    const valid = await stateFor("a.sql", "SELECT id, name FROM users WHERE id = 1;\n");
    expect(syntaxDiagnostics(valid, "a.sql")).toEqual([]);
  });

  it("R1: an error on a later line keeps its own position", async () => {
    const state = await stateFor("a.js", "const a = 1;\nconst b = 2;\nconst c = ;\nconst d = 4;\n");
    const diagnostics = syntaxDiagnostics(state, "a.js");
    const line3 = state.doc.line(3);
    expect(diagnostics.length).toBeGreaterThan(0);
    expect(diagnostics.some((d) => d.from >= line3.from && d.from <= line3.to)).toBe(true);
  });

  it("R1: an empty file and a comment-only file are valid", async () => {
    const empty = await stateFor("a.js", "");
    expect(syntaxDiagnostics(empty, "a.js")).toEqual([]);

    const comments = await stateFor("a.sql", "-- just a comment\n");
    expect(syntaxDiagnostics(comments, "a.sql")).toEqual([]);

    const jsComments = await stateFor("a.js", "// just a comment\n");
    expect(syntaxDiagnostics(jsComments, "a.js")).toEqual([]);
  });

  it("R1: a file with an unrelated extension is not syntax-checked", async () => {
    const broken = await stateFor("a.js", "const x = ;\n");
    expect(isParseCheckedFile("a.txt")).toBe(false);
    expect(syntaxDiagnostics(broken, "a.txt")).toEqual([]);
    expect(isParseCheckedFile("a.dart")).toBe(false);
    expect(isParseCheckedFile("a.cs")).toBe(false);
    expect(PARSED_EXTENSIONS).toEqual(expect.arrayContaining(["js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts", "sql"]));
  });

  it("R2: only the already-loaded parser produces JS/TS and SQL syntax errors", async () => {
    const state = await stateFor("a.ts", "const x = ;\n");
    const diagnostics = syntaxDiagnostics(state, "a.ts");
    expect(diagnostics.length).toBeGreaterThan(0);
    expect(diagnostics.every((d) => d.severity === "error" && d.source === "syntax")).toBe(true);
  });

  it("R1: extracts error nodes from a tree and clamps them to the document", async () => {
    const state = await stateFor("a.js", "const x = ;\n");
    const tree = ensureSyntaxTree(state, state.doc.length, 50);
    expect(tree).not.toBeNull();
    expect(syntaxDiagnosticsFromTree(tree!, state.doc.length).length).toBeGreaterThan(0);
    const clamped = syntaxDiagnosticsFromTree(tree!, 0);
    expect(clamped.length).toBeGreaterThan(0);
    expect(clamped.every((d) => d.from === 0 && d.to === 0)).toBe(true);
    expect(fileExtension("C:\\src\\A.TS")).toBe("ts");
    expect(fileExtension("Makefile")).toBe("");
  });

  it("R1: caps syntax diagnostics for a large malformed file and stops collecting at the limit", async () => {
    const state = await stateFor("a.js", "const a = ;\n".repeat(700));
    const diagnostics = syntaxDiagnostics(state, "a.js", 5000);
    expect(diagnostics.length).toBe(MAX_SYNTAX_DIAGNOSTICS);
    const tree = ensureSyntaxTree(state, state.doc.length, 5000);
    expect(tree).not.toBeNull();
    expect(syntaxDiagnosticsFromTree(tree!, state.doc.length)).toHaveLength(MAX_SYNTAX_DIAGNOSTICS);
    expect(syntaxDiagnosticsFromTree(tree!, state.doc.length, 3)).toHaveLength(3);
  });

  it("R2: Dart and C# are not parsed by a homemade checker", () => {
    expect(isParseCheckedFile("a.dart")).toBe(false);
    expect(isParseCheckedFile("a.cs")).toBe(false);
  });
});

describe("R1/R4 analyzer diagnostic mapping", () => {
  const doc = EditorState.create({ doc: "one\ntwelve\nthree" }).doc;

  it("R1/R4: maps one-based line and columns to the exact document offsets", () => {
    const [mapped] = mapAnalyzerDiagnostics(doc, [error({ line: 2, column: 3, endColumn: 5, message: "bad", source: "dart" })]);
    const line = doc.line(2);
    expect(mapped).toMatchObject({
      from: line.from + 2,
      to: line.from + 4,
      severity: "error",
      message: "bad",
      source: "dart",
    });
  });

  it("R4: clamps a diagnostic past the end of the document to a valid position", () => {
    const [pastLine] = mapAnalyzerDiagnostics(doc, [error({ line: 99, column: 4, endColumn: 6 })]);
    expect(pastLine.from).toBe(doc.length);
    expect(pastLine.to).toBe(doc.length);

    const [pastColumn] = mapAnalyzerDiagnostics(doc, [error({ line: 2, column: 99, endColumn: 120 })]);
    expect(pastColumn.from).toBe(doc.line(2).to);
    expect(pastColumn.to).toBe(doc.line(2).to);
  });

  it("R4: keeps only error-severity diagnostics with a real position", () => {
    const mapped = mapAnalyzerDiagnostics(doc, [
      error({ severity: "warning", message: "warning" }),
      error({ severity: "info", message: "info" }),
      error({ line: Number.NaN, message: "no line" }),
      error({ message: "real error" }),
    ]);
    expect(mapped.map((d) => d.message)).toEqual(["real error"]);
  });

  it("R4: formats the status-bar problem count for zero, one and many", () => {
    expect(problemCountLabel(0)).toBe("0 problems");
    expect(problemCountLabel(1)).toBe("1 problem");
    expect(problemCountLabel(3)).toBe("3 problems");
  });
});

describe("R3/A2 analyzer files and stale-run tokens", () => {
  it("R3: chooses the SDK analyzer by file extension and skips SQL and plain text", () => {
    expect(analyzerForFile("a.ts")).toBe("tsc");
    expect(analyzerForFile("C:\\src\\A.JSX")).toBe("tsc");
    expect(analyzerForFile("a.mts")).toBe("tsc");
    expect(analyzerForFile("a.cts")).toBe("tsc");
    expect(analyzerForFile("a.dart")).toBe("dart");
    expect(analyzerForFile("a.cs")).toBe("dotnet");
    expect(analyzerForFile("a.sql")).toBeNull();
    expect(analyzerForFile("a.txt")).toBeNull();
    expect(isAnalyzerFile("a.dart")).toBe(true);
    expect(isAnalyzerFile("a.sql")).toBe(false);
  });

  it("R3/A2: only the newest token for a document is current", () => {
    const tracker = createAnalyzerTracker();
    const first = tracker.begin("a");
    const second = tracker.begin("a");
    expect(tracker.isCurrent("a", first)).toBe(false);
    expect(tracker.isCurrent("a", second)).toBe(true);
  });

  it("R3/A2: forgetting or closing a document discards its latest token", () => {
    const tracker = createAnalyzerTracker();
    const a = tracker.begin("a");
    const b = tracker.begin("b");
    expect(tracker.isCurrent("a", a)).toBe(true);
    expect(tracker.isCurrent("b", b)).toBe(true);

    tracker.forget("a");
    expect(tracker.isCurrent("a", a)).toBe(false);

    tracker.retain(["b"]);
    expect(tracker.isCurrent("b", b)).toBe(true);
    tracker.retain([]);
    expect(tracker.isCurrent("b", b)).toBe(false);
  });

  it("R3: the post-save check runs only for the same still-active document and unchanged target", async () => {
    const saves = createSaveAnalyzer();
    const state = { activeId: "a", tabs: [{ id: "a", title: "a.dart", path: "C:/p/a.dart" }] };
    const before = saveTargetSignature("a", state);
    const analyze = vi.fn();
    saves.afterSave("a", before, () => state, analyze);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(analyze).toHaveBeenCalledWith("a");

    analyze.mockClear();
    const moved = { activeId: "a", tabs: [{ id: "a", title: "b.dart", path: "C:/p/b.dart" }] };
    saves.afterSave("a", before, () => moved, analyze);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(analyze).not.toHaveBeenCalled();

    const other = {
      activeId: "b",
      tabs: [...state.tabs, { id: "b", title: "b.dart", path: "C:/p/b.dart" }],
    };
    saves.afterSave("a", before, () => other, analyze);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(analyze).not.toHaveBeenCalled();
    saves.dispose();
  });

  it("R3: disposing the save analyzer cancels a pending post-save check", async () => {
    const saves = createSaveAnalyzer();
    const state = { activeId: "a", tabs: [{ id: "a", title: "a.dart", path: "C:/p/a.dart" }] };
    const analyze = vi.fn();
    saves.afterSave("a", saveTargetSignature("a", state), () => state, analyze);
    saves.dispose();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(analyze).not.toHaveBeenCalled();
  });
});

describe("A5 transient in-memory diagnostics", () => {
  it("A5: checking keeps diagnostics in memory only, with no network or storage writes", async () => {
    const fetchSpy = vi.fn();
    const hadFetch = "fetch" in globalThis;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    const storedBefore = { local: localStorage.length, session: sessionStorage.length };
    try {
      const state = await stateFor("a.js", "const x = ;\n");
      const diagnostics = syntaxDiagnostics(state, "a.js");
      const mapped = mapAnalyzerDiagnostics(state.doc, [error({ message: "m" })]);
      const tracker = createAnalyzerTracker();
      const token = tracker.begin("a");
      tracker.forget("a");
      expect(diagnostics.length).toBeGreaterThan(0);
      expect(mapped).toHaveLength(1);
      expect(tracker.isCurrent("a", token)).toBe(false);
      expect(diagnostics).not.toBe(syntaxDiagnostics(state, "a.js"));
    } finally {
      if (hadFetch) globalThis.fetch = originalFetch;
      else delete (globalThis as { fetch?: unknown }).fetch;
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(storedBefore.local);
    expect(sessionStorage.length).toBe(storedBefore.session);
  });
});
