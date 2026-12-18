import type { Diagnostic } from "@codemirror/lint";
import type { Text } from "@codemirror/state";
import type { AnalyzerDiagnostic } from "../../api/diagnostics";

function clampPosition(doc: Text, lineNumber: number, column: number): number {
  const rawLine = Number.isFinite(lineNumber) ? Math.floor(lineNumber) : 1;
  if (rawLine > doc.lines) return doc.length;
  const line = doc.line(Math.max(rawLine, 1));
  const rawColumn = Number.isFinite(column) ? Math.floor(column) : 1;
  const columnIndex = Math.max(rawColumn, 1) - 1;
  return Math.min(line.to, line.from + columnIndex);
}

export function mapAnalyzerDiagnostics(doc: Text, diagnostics: readonly AnalyzerDiagnostic[]): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const diagnostic of diagnostics) {
    if (!diagnostic) continue;
    if (String(diagnostic.severity).toLowerCase() !== "error") continue;
    if (!Number.isFinite(diagnostic.line) || !Number.isFinite(diagnostic.column)) continue;
    const from = clampPosition(doc, diagnostic.line, diagnostic.column);
    const end = clampPosition(doc, diagnostic.line, diagnostic.endColumn);
    out.push({
      from,
      to: Math.max(from, end),
      severity: "error",
      message: diagnostic.message,
      source: diagnostic.source,
    });
  }
  return out;
}

export function problemCountLabel(count: number): string {
  const n = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  return `${n} ${n === 1 ? "problem" : "problems"}`;
}
