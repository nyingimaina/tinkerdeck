// Typed wrappers for the quality commands. The types mirror the core's camelCase JSON.
import { invoke } from "@tauri-apps/api/core";

export type Severity = "high" | "medium" | "low";
export type RuleScope = "global" | "workspace";
export type Area = "security" | "health" | "efficiency";

export interface Rule {
  id: string;
  text: string;
  severity: Severity;
  check: string;
  /** Null is "No area yet". */
  area: Area | null;
}

/** A rule as typed; the core validates it and names what is missing. */
export type RuleInput = { id: string; text: string; severity: string; check: string; area: string };

export interface RulesView {
  notice: string | null;
  defaults: { rule: Rule; enabled: boolean; overridden: boolean }[];
  global: { rule: Rule; overridden: boolean }[];
  workspace: Rule[];
  starterDone: boolean;
}

export interface Availability {
  /** Why no check is offered; null when one can run. */
  reason: string | null;
  /** What kinds of change a check includes. */
  included: string;
}

export interface Finding {
  ruleId: string;
  ruleName: string | null;
  /** How that rule is judged; null for an unknown rule. */
  ruleCheck: string | null;
  file: string;
  line: number;
  severity: Severity;
  reason: string;
  fix: string | null;
  /** The rule's area when it was checked; null for an unknown rule or one with no area. */
  area: Area | null;
}

/** Computed by the app from the findings, never by Hakiri. */
export type Verdict = "good" | "needsAttention" | "blocking";

export interface SeverityCounts {
  high: number;
  medium: number;
  low: number;
}

export interface FileCounts extends SeverityCounts {
  file: string;
}

export interface CheckResult {
  status: "done" | "nothing" | "skipped" | "failed" | "needsConfirmation" | "notReady" | "cancelled";
  message: string | null;
  findings: Finding[];
  counts: SeverityCounts;
  /** Null unless the check finished. */
  verdict: Verdict | null;
  /** Most findings first; counts every finding, also those not listed. */
  fileCounts: FileCounts[];
  files: string[];
  skippedBinary: string[];
  secretFiles: string[];
  /** True whenever anything in the range was not checked. */
  truncated: boolean;
  /** Whether whole files were judged, not changed lines. */
  baseline: boolean;
  /** What was not checked and why. */
  notes: string[];
  /** Files too big to send whole. */
  partlyChecked: string[];
  /** Every finding counted by its rule's area, also those not listed. */
  byArea: AreaCounts;
  /** How many rules of each area were in force. */
  rulesByArea: AreaRules;
  included: string;
  /** Why this check could not be saved to history; absent when it was (R11). */
  notSaved?: string;
}

export interface SortResult {
  status: "sorted" | "notNeeded" | "failed" | "notReady" | "cancelled";
  message: string | null;
  /** How many rules were given an area. */
  sorted: number;
}

export interface StarterResult {
  status: "generated" | "notNeeded" | "skipped" | "failed" | "notReady" | "cancelled";
  message: string | null;
  rules: Rule[];
  /** True when something was written to the store in this run. */
  saved: boolean;
}

export type CheckMode = "uncommitted" | "since" | "baseline";

/** Finding counts for each area; `unsorted` holds those of rules with no area. */
export interface AreaCounts {
  security: SeverityCounts;
  health: SeverityCounts;
  efficiency: SeverityCounts;
  unsorted: SeverityCounts;
}

/** How many rules of each area were in force. */
export type AreaRules = { security: number; health: number; efficiency: number; unsorted: number };

/** One saved check, as kept after its full report is gone too. */
export interface HistoryEntry {
  id: string;
  /** Milliseconds since 1970. */
  finishedAt: number;
  mode: CheckMode;
  /** The commit of a `since` check. */
  commit: string | null;
  verdict: Verdict;
  counts: SeverityCounts;
  byArea: AreaCounts;
  /** How many rules of each area were in force. */
  rulesByArea: AreaRules;
  partly: boolean;
  stopped: boolean;
  failed: boolean;
  /** What was not checked, kept short. */
  missed: string;
}

export interface HistoryPage {
  /** At most 20, newest first. */
  entries: HistoryEntry[];
  /** Counted from 1. */
  page: number;
  pages: number;
  total: number;
}

export interface SavedReport {
  state: "full" | "summaryOnly" | "gone";
  /** Null when the check is no longer kept. */
  entry: HistoryEntry | null;
  /** Only when `state` is `full`. */
  result: CheckResult | null;
}

/** One whole-project check on the graphs; an area is null when it had no rules. */
export interface TrendPoint {
  id: string;
  finishedAt: number;
  partly: boolean;
  missed: string;
  security: SeverityCounts | null;
  health: SeverityCounts | null;
  efficiency: SeverityCounts | null;
  unsorted: SeverityCounts;
  /** Rule changes since the point before; empty for the first (R10). */
  changes?: AreaChanges;
}

/** What happened to one rule, as one area sees it. */
export interface RuleChange {
  rule: string;
  what: "added" | "removed" | "movedIn" | "movedOut" | "severity";
  /** The severity before a severity change, or the area a moved rule came from. */
  from: Severity | Area | null;
  to: Severity | Area | null;
}

export interface ChangeList {
  items: RuleChange[];
  /** Changes left out of `items`. */
  more: number;
}

export type AreaChanges = Record<Area, ChangeList>;

/** What the overview cards are drawn from (R9). */
export interface HistoryOverview {
  /** The newest whole-project check that was neither stopped nor had a failed part. */
  latest: HistoryEntry | null;
  /** The one that counts before it. */
  previous: HistoryEntry | null;
  /** Whether a whole-project check newer than `latest` does not count. */
  newerNotCounted: boolean;
  /** Per area, whether the rules of `latest` and `previous` differ. */
  rulesDiffer: Record<Area, boolean>;
}

export const qualityApi = {
  availability: (workspaceId: string) => invoke<Availability>("quality_availability", { workspaceId }),
  rules: (workspaceId: string) => invoke<RulesView>("quality_rules", { workspaceId }),
  saveRule: (scope: RuleScope, workspaceId: string, originalId: string | null, rule: RuleInput) =>
    invoke<RulesView>("quality_save_rule", { scope, workspaceId, originalId, rule }),
  deleteRule: (scope: RuleScope, workspaceId: string, id: string) =>
    invoke<RulesView>("quality_delete_rule", { scope, workspaceId, id }),
  setDefaultEnabled: (workspaceId: string, id: string, enabled: boolean) =>
    invoke<RulesView>("quality_set_default_enabled", { workspaceId, id, enabled }),
  runCheck: (workspaceId: string, mode: CheckMode, commit: string | null, requestId: string, acceptSecrets: boolean) =>
    invoke<CheckResult>("quality_run_check", { workspaceId, mode, commit, requestId, acceptSecrets }),
  starterRules: (workspaceId: string, requestId: string) =>
    invoke<StarterResult>("quality_starter_rules", { workspaceId, requestId }),
  sortRules: (workspaceId: string, requestId: string) =>
    invoke<SortResult>("quality_sort_rules", { workspaceId, requestId }),
  historyPage: (workspaceId: string, page: number) =>
    invoke<HistoryPage>("quality_history_page", { workspaceId, page }),
  historyReport: (workspaceId: string, entryId: string) =>
    invoke<SavedReport>("quality_history_report", { workspaceId, entryId }),
  historyTrends: (workspaceId: string) => invoke<TrendPoint[]>("quality_history_trends", { workspaceId }),
  historyOverview: (workspaceId: string) => invoke<HistoryOverview>("quality_history_overview", { workspaceId }),
};
