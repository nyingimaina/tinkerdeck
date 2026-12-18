import type { Diagnostic } from "@codemirror/lint";
import type { EditorState } from "@codemirror/state";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";

export const PARSED_EXTENSIONS: readonly string[] = Object.freeze([
  "js",
  "jsx",
  "mjs",
  "cjs",
  "ts",
  "tsx",
  "mts",
  "cts",
  "sql",
]);

export function fileExtension(filename: string): string {
  const base = (filename.split(/[\\/]/).pop() ?? "").trim().toLowerCase();
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1) : "";
}

export function isParseCheckedFile(filename: string): boolean {
  return PARSED_EXTENSIONS.includes(fileExtension(filename));
}

type SyntaxTree = ReturnType<typeof syntaxTree>;

const PARSE_TIMEOUT_MS = 50;
export const MAX_SYNTAX_DIAGNOSTICS = 500;

export function syntaxDiagnosticsFromTree(
  tree: SyntaxTree,
  docLength: number,
  limit = MAX_SYNTAX_DIAGNOSTICS,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  if (limit <= 0) return out;
  const cursor = tree.cursor();
  for (;;) {
    let enter = true;
    if (cursor.type.isError) {
      const from = Math.max(0, Math.min(cursor.from, docLength));
      const to = Math.max(from, Math.min(cursor.to, docLength));
      out.push({ from, to, severity: "error", message: "Syntax error", source: "syntax" });
      if (out.length >= limit) break;
      enter = false;
    }
    if (!cursor.next(enter)) break;
  }
  return out;
}

export function syntaxDiagnostics(state: EditorState, filename: string, timeoutMs = PARSE_TIMEOUT_MS): Diagnostic[] {
  if (!isParseCheckedFile(filename)) return [];
  const tree = ensureSyntaxTree(state, state.doc.length, timeoutMs);
  if (!tree) return [];
  return syntaxDiagnosticsFromTree(tree, state.doc.length);
}
