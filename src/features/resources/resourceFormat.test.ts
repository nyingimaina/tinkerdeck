import { describe, expect, it } from "vitest";
import type { ResourceUsage } from "../../api/resources";
import type { AppDef } from "../../state/model";
import {
  BASE_GROUP_NAME,
  buildBreakdownRows,
  formatCpuPercent,
  formatMemory,
  MEASURING_TEXT,
  UNAVAILABLE_TEXT,
  usageStateText,
  workspaceDisplayName,
} from "./resourceFormat";

const workspace = (id: string, name: string): AppDef => ({
  id,
  name,
  root: "C:\\work",
  terminals: [],
});

const reading = (over: Partial<ResourceUsage> = {}): ResourceUsage => ({
  state: "ready",
  total: { cpuPercent: 20, memoryBytes: 2 * 1024 ** 3 },
  breakdown: [
    { workspaceId: "ws-2", cpuPercent: 6, memoryBytes: 512 * 1024 ** 2 },
    { workspaceId: "ws-1", cpuPercent: 10, memoryBytes: 1024 ** 3 },
    { workspaceId: null, cpuPercent: 4, memoryBytes: 512 * 1024 ** 2 },
  ],
  ...over,
});

describe("resource formatting (R8, R9, R10)", () => {
  it("R10: returns the exact Measuring… and Usage unavailable messages and none while ready", () => {
    expect(usageStateText("measuring")).toBe("Measuring…");
    expect(usageStateText("unavailable")).toBe("Usage unavailable");
    expect(usageStateText("ready")).toBeNull();
    expect(MEASURING_TEXT).toBe("Measuring…");
    expect(UNAVAILABLE_TEXT).toBe("Usage unavailable");
  });

  it("R8/R9: formats CPU and memory compactly and safely clamps invalid values to zero", () => {
    expect(formatCpuPercent(12.5)).toBe("12.5%");
    expect(formatCpuPercent(1234.56)).toBe("1234.6%");
    expect(formatCpuPercent(Number.NaN)).toBe("0.0%");
    expect(formatCpuPercent(-5)).toBe("0.0%");
    expect(formatMemory(1024 ** 3 * 1.25)).toBe("1.3 GB");
    expect(formatMemory(512 * 1024 ** 2)).toBe("512.0 MB");
    expect(formatMemory(1536)).toBe("1.5 KB");
    expect(formatMemory(10)).toBe("10 B");
    expect(formatMemory(Number.POSITIVE_INFINITY)).toBe("0 B");
  });

  it("R9: uses trimmed workspace display names and falls back to the id only when blank", () => {
    expect(workspaceDisplayName({ id: "a1", name: "  Shop  " })).toBe("Shop");
    expect(workspaceDisplayName({ id: "a1", name: "   " })).toBe("a1");
  });
});

describe("breakdown rows (R9)", () => {
  it("R9: orders the current workspace first, other active workspaces in config order, then the Tinkerdeck base row", () => {
    const workspaces = [workspace("ws-1", "Shop"), workspace("ws-2", "Api"), workspace("ws-3", "Idle")];
    const rows = buildBreakdownRows(reading(), "ws-2", workspaces);

    expect(rows.map((r) => r.label)).toEqual(["Api", "Shop", "Tinkerdeck"]);
    expect(rows.map((r) => r.kind)).toEqual(["workspace", "workspace", "base"]);
    expect(rows[0]).toMatchObject({ workspaceId: "ws-2", current: true, cpuPercent: 6, memoryBytes: 512 * 1024 ** 2 });
    expect(rows[1]).toMatchObject({ workspaceId: "ws-1", current: false, cpuPercent: 10, memoryBytes: 1024 ** 3 });
    expect(rows[2]).toMatchObject({ workspaceId: null, label: BASE_GROUP_NAME, cpuPercent: 4 });
  });

  it("R9: always shows the current workspace even with no processes, and omits idle other workspaces", () => {
    const workspaces = [workspace("ws-1", "Shop"), workspace("ws-2", "Api")];
    const rows = buildBreakdownRows(
      reading({
        total: { cpuPercent: 4, memoryBytes: 512 * 1024 ** 2 },
        breakdown: [{ workspaceId: null, cpuPercent: 4, memoryBytes: 512 * 1024 ** 2 }],
      }),
      "ws-1",
      workspaces,
    );

    expect(rows.map((r) => r.label)).toEqual(["Shop", "Tinkerdeck"]);
    expect(rows[0]).toMatchObject({ workspaceId: "ws-1", current: true, cpuPercent: 0, memoryBytes: 0 });
  });

  it("R9: keeps the base group separate and never adds its figures to the current workspace", () => {
    const workspaces = [workspace("ws-1", "Shop")];
    const rows = buildBreakdownRows(reading(), "ws-1", workspaces);
    const current = rows.find((r) => r.workspaceId === "ws-1");
    const base = rows.find((r) => r.kind === "base");

    expect(current).toMatchObject({ cpuPercent: 10, memoryBytes: 1024 ** 3 });
    expect(base).toMatchObject({ cpuPercent: 4, memoryBytes: 512 * 1024 ** 2 });
    expect(base?.label).toBe("Tinkerdeck");
  });

  it("R9: combines repeated groups for one workspace and includes the base row even when absent", () => {
    const workspaces = [workspace("ws-1", "Shop")];
    const rows = buildBreakdownRows(
      reading({
        breakdown: [
          { workspaceId: "ws-1", cpuPercent: 3, memoryBytes: 100 },
          { workspaceId: "ws-1", cpuPercent: 7, memoryBytes: 300 },
        ],
      }),
      "ws-1",
      workspaces,
    );
    expect(rows[0]).toMatchObject({ workspaceId: "ws-1", cpuPercent: 10, memoryBytes: 400 });
    expect(rows[1]).toMatchObject({ kind: "base", label: "Tinkerdeck", cpuPercent: 0, memoryBytes: 0 });
  });
});
