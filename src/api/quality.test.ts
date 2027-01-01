import { beforeEach, describe, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { qualityApi } from "./quality";

const rule = { id: "a", text: "t", severity: "low", check: "c", area: "health" };

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(null);
});

describe("R1/R2/R3/R4/R5 quality api", () => {
  it.each([
    ["R1", () => qualityApi.availability("w"), "quality_availability", { workspaceId: "w" }],
    [
      "R1/R2",
      () => qualityApi.runCheck("w", "since", "abc", "r1", false),
      "quality_run_check",
      { workspaceId: "w", mode: "since", commit: "abc", requestId: "r1", acceptSecrets: false },
    ],
    [
      "R11/R12",
      () => qualityApi.runCheck("w", "baseline", null, "r3", true),
      "quality_run_check",
      { workspaceId: "w", mode: "baseline", commit: null, requestId: "r3", acceptSecrets: true },
    ],
    ["R3", () => qualityApi.rules("w"), "quality_rules", { workspaceId: "w" }],
    [
      "R3/R4",
      () => qualityApi.saveRule("global", "w", null, rule),
      "quality_save_rule",
      { scope: "global", workspaceId: "w", originalId: null, rule },
    ],
    [
      "R3",
      () => qualityApi.deleteRule("workspace", "w", "a"),
      "quality_delete_rule",
      { scope: "workspace", workspaceId: "w", id: "a" },
    ],
    [
      "R3",
      () => qualityApi.setDefaultEnabled("w", "a", false),
      "quality_set_default_enabled",
      { workspaceId: "w", id: "a", enabled: false },
    ],
    ["R5", () => qualityApi.starterRules("w", "r2"), "quality_starter_rules", { workspaceId: "w", requestId: "r2" }],
    ["R8", () => qualityApi.sortRules("w", "r4"), "quality_sort_rules", { workspaceId: "w", requestId: "r4" }],
    ["R1/R4", () => qualityApi.historyPage("w", 2), "quality_history_page", { workspaceId: "w", page: 2 }],
    [
      "R1/R2/R4",
      () => qualityApi.historyReport("w", "e1"),
      "quality_history_report",
      { workspaceId: "w", entryId: "e1" },
    ],
    ["R3", () => qualityApi.historyTrends("w"), "quality_history_trends", { workspaceId: "w" }],
    ["R9", () => qualityApi.historyOverview("w"), "quality_history_overview", { workspaceId: "w" }],
  ])("%s calls its command with the core's argument names", async (_id, call, command, args) => {
    await call();
    expect(invoke).toHaveBeenCalledWith(command, args);
  });
});
