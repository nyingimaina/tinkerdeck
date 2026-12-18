import { invoke } from "@tauri-apps/api/core";

export type AnalyzerSeverity = "error" | "warning" | "info" | "hint";

export interface AnalyzerDiagnostic {
  line: number;
  column: number;
  endColumn: number;
  message: string;
  severity: AnalyzerSeverity;
  source: string;
}

export const diagnosticsApi = {
  analyze: (path: string): Promise<AnalyzerDiagnostic[]> => invoke<AnalyzerDiagnostic[]>("editor_analyze", { path }),
};
