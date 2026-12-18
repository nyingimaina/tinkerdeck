import { beforeEach, describe, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { diagnosticsApi, type AnalyzerDiagnostic } from "./diagnostics";

const sample: AnalyzerDiagnostic[] = [
  { line: 2, column: 3, endColumn: 7, message: "Type 'string' is not assignable to type 'number'.", severity: "error", source: "tsc" },
];

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(sample);
});

describe("R2/R3/R4 diagnostics api", () => {
  it("R2/R3/R4: runs the analyzer for one path through editor_analyze and returns its diagnostics", async () => {
    await expect(diagnosticsApi.analyze("C:\\work\\src\\a.ts")).resolves.toEqual(sample);
    expect(invoke).toHaveBeenCalledWith("editor_analyze", { path: "C:\\work\\src\\a.ts" });
  });

  it("R4: returns an empty list when the analyzer produced nothing positioned", async () => {
    invoke.mockResolvedValue([]);
    await expect(diagnosticsApi.analyze("C:\\work\\src\\a.cs")).resolves.toEqual([]);
  });
});
