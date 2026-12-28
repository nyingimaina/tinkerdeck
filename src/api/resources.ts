// Typed wrapper for the core's resource monitor. Features import this, never Tauri (R6-R10).
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

/** Waiting for a baseline, live numbers, or a failed sample (R10). */
export type UsageState = "measuring" | "ready" | "unavailable";

/** A CPU percentage and memory size pair. */
export interface UsageFigures {
  cpuPercent: number;
  memoryBytes: number;
}

/** One breakdown row; `workspaceId` is null for the separate Tinkerdeck base group (R9). */
export interface GroupUsage extends UsageFigures {
  workspaceId: string | null;
}

/** The latest whole-tree reading and its per-group breakdown (R6, R10). */
export interface ResourceUsage {
  state: UsageState;
  total: UsageFigures;
  breakdown: GroupUsage[];
}

/** The only event the resource monitor emits, to the main webview only. */
export const RESOURCE_USAGE_EVENT = "resource-usage";

export const resourceApi = {
  /** The current reading, including Measuring/Unavailable, for the window's first mount (R6, R10). */
  usage: (): Promise<ResourceUsage> => invoke("resource_usage"),

  /** Save the resource-readout preference and switch sampling to match (R7). */
  setReadout: (enabled: boolean): Promise<void> => invoke("set_resource_readout", { enabled }),

  /** Listen for each new sample; the core emits one every 2 seconds while enabled (R6, R8). */
  onUsage: (cb: (usage: ResourceUsage) => void): Promise<UnlistenFn> =>
    listen<ResourceUsage>(RESOURCE_USAGE_EVENT, (e) => cb(e.payload)),
};
