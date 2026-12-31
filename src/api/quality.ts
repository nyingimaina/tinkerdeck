// Typed wrappers for the quality commands. The types mirror the core's camelCase JSON.
import { invoke } from "@tauri-apps/api/core";

export type Severity = "high" | "medium" | "low";
export type RuleScope = "global" | "workspace";

export interface Rule {
  id: string;
  text: string;
  severity: Severity;
  check: string;
}

/** A rule as typed; the core validates it and names what is missing. */
export type RuleInput = { id: string; text: string; severity: string; check: string };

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
  file: string;
  line: number;
  severity: Severity;
  reason: string;
}

export interface CheckResult {
  status: "done" | "nothing" | "skipped" | "failed" | "needsConfirmation" | "notReady" | "cancelled";
  message: string | null;
  findings: Finding[];
  counts: { high: number; medium: number; low: number };
  files: string[];
  skippedBinary: string[];
  secretFiles: string[];
  truncated: boolean;
  included: string;
}

export interface StarterResult {
  status: "generated" | "notNeeded" | "skipped" | "failed" | "notReady" | "cancelled";
  message: string | null;
  rules: Rule[];
}

export type CheckMode = "uncommitted" | "since";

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
};
