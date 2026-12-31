// Thin wrappers around Tauri `invoke`, events and the dialog plugin. Nothing else in the UI imports Tauri.
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import type { AppDef, Config, ConfigView, StatePayload, Suggestion, UpdateInfo } from "../state/model";
import type { BranchDelete, Branches, CommitFile, CommitInfo, ConflictProposal, ConflictedFile, AcceptResolution, FileChange, MergeOutcome, RepoInfo } from "../state/git";

export interface ShellInfo {
  id: string;
  name: string;
  path: string;
}

/** Where a generation attempt left things; only `ready` carries proposed text. */
export type CommitMessageStatus =
  | "ready"
  | "notReady"
  | "needsConfirmation"
  | "noChanges"
  | "failed"
  | "cancelled";

/** The core's answer to a Generate request (R1, R4). */
export interface CommitMessageSuggestion {
  status: CommitMessageStatus;
  text: string | null;
  message: string | null;
  nextSteps: string | null;
  files: string[];
  /** What a message written in batches may have missed; null when it saw everything (R13). */
  note: string | null;
}

/** Whether the commit screen may show Generate, plus the saved choice and resolved Hakiri (R5, R6, R9, R10). */
export interface HakiriStatus {
  available: boolean;
  /** The saved commit-message tool, or null when the choice has no known tool (R5). */
  commitMessageTool: string | null;
  commitMessageModel: string | null;
  /** The saved Hakiri executable, or null when automatic discovery is in use (R7). */
  executablePath: string | null;
  /** The executable the app resolved, saved or discovered (R6, A2). */
  resolvedPath: string | null;
  /** The version the resolved executable reported, or null when it could not be read (R6, A2). */
  version: string | null;
  /** True only when the reported version is older than 0.3.2 (A2). */
  versionOutdated: boolean;
  /** A note when the version is older or could not be read (A2). */
  versionNote: string | null;
}

/** One AI tool and the models Hakiri reports for it (R10). */
export interface HakiriToolModels {
  id: string;
  title: string;
  found: boolean;
  ready: boolean;
  listsModels: boolean;
  models: string[];
  error: string | null;
}

/** The models Hakiri reports grouped by tool; `listed:false` means the window types one (R10). */
export interface ModelListing {
  listed: boolean;
  tools: HakiriToolModels[];
}

/** Rust stores and serialises the saved list as `workspaces`; the window's model still calls them apps. */
interface WorkspaceConfig extends Omit<Config, "apps"> {
  workspaces: AppDef[];
}
interface WorkspaceConfigView extends Omit<ConfigView, "config"> {
  config: WorkspaceConfig;
}

export const api = {
  getConfig: async () => {
    const view = await invoke<WorkspaceConfigView>("get_config");
    const { workspaces, ...rest } = view.config;
    return { ...view, config: { ...rest, apps: workspaces } } as ConfigView;
  },
  saveWorkspaces: (workspaces: AppDef[]) => invoke<void>("save_workspaces", { workspaces }),
  setTheme: (theme: string) => invoke<void>("set_theme", { theme }),
  setShell: (shell: string) => invoke<void>("set_shell", { shell }),
  setLastRunning: (ids: string[]) => invoke<void>("set_last_running", { ids }),
  ackConfig: () => invoke<void>("ack_config"),
  terminalStates: () => invoke<StatePayload[]>("terminal_states"),
  startTerminal: (workspaceId: string, terminalId: string) => invoke<void>("start_terminal", { workspaceId, terminalId }),
  stopTerminal: (workspaceId: string, terminalId: string) => invoke<void>("stop_terminal", { workspaceId, terminalId }),
  restartTerminal: (workspaceId: string, terminalId: string) => invoke<void>("restart_terminal", { workspaceId, terminalId }),
  startAll: (workspaceId: string) => invoke<void>("start_all", { workspaceId }),
  stopAll: (workspaceId: string) => invoke<void>("stop_all", { workspaceId }),
  writeInput: (terminalId: string, data: number[]) => invoke<void>("write_input", { terminalId, data }),
  resize: (terminalId: string, cols: number, rows: number) => invoke<void>("resize", { terminalId, cols, rows }),
  openConfigFolder: () => invoke<void>("open_config_folder"),
  // 'app' here means Tinkerdeck itself, so the wording stays (R7).
  quitApp: (stop: boolean) => invoke<void>("quit_app", { stop }),
  detectWorkspace: (root: string) => invoke<Suggestion[]>("detect_workspace", { root }),
  suggestCommands: (folder: string) => invoke<Suggestion[]>("suggest_commands", { folder }),
  listSubfolders: (root: string) => invoke<string[]>("list_subfolders", { root }),
  dockerContainers: () => invoke<string[]>("docker_containers"),
  listShells: () => invoke<ShellInfo[]>("list_shells"),
  checkUpdate: (force: boolean) => invoke<UpdateInfo | null>("check_update", { force }),
  downloadUpdate: () => invoke<string>("download_update"),
  applyUpdate: () => invoke<void>("apply_update"),
  setUpdateSettings: (p: { autoCheck?: boolean; skippedVersion?: string | null }) =>
    invoke<void>("set_update_settings", {
      autoCheck: p.autoCheck ?? null,
      skippedVersion: p.skippedVersion ?? null,
      clearSkipped: p.skippedVersion === null ? true : null,
    }),
  setSwitchAnimations: (p: { workspaceSwitchAnimation?: boolean; tabSwitchAnimation?: boolean }) =>
    invoke<void>("set_switch_animations", {
      workspaceSwitchAnimation: p.workspaceSwitchAnimation ?? null,
      tabSwitchAnimation: p.tabSwitchAnimation ?? null,
    }),
  setFavourite: (workspaceId: string, favourite: boolean) => invoke<void>("set_favourite", { workspaceId, favourite }),
  touchWorkspace: (workspaceId: string) => invoke<void>("touch_workspace", { workspaceId }),
  pathsExist: (paths: string[]) => invoke<boolean[]>("paths_exist", { paths }),
  gitInfo: (workspaceId: string) => invoke<RepoInfo | null>("git_info", { workspaceId }),
  gitChanges: (workspaceId: string) => invoke<FileChange[]>("git_changes", { workspaceId }),
  gitBranches: (workspaceId: string) => invoke<Branches>("git_branches", { workspaceId }),
  gitSwitch: (workspaceId: string, branch: string) => invoke<void>("git_switch", { workspaceId, branch }),
  gitCommit: (workspaceId: string, paths: string[], message: string) =>
    invoke<string>("git_commit", { workspaceId, paths, message }),
  hakiriGenerateCommitMessage: (
    repoPath: string,
    requestId: string,
    paths: string[],
    acceptSecrets: boolean,
  ) =>
    invoke<CommitMessageSuggestion>("hakiri_generate_commit_message", {
      repoPath,
      requestId,
      paths,
      acceptSecrets,
    }),
  hakiriCancelGenerate: (requestId: string) =>
    invoke<void>("hakiri_cancel_generate", { requestId }),
  hakiriStatus: () => invoke<HakiriStatus>("hakiri_status"),
  hakiriModels: () => invoke<ModelListing>("hakiri_models"),
  setHakiriCommitMessageModel: (model: string | null) =>
    invoke<void>("set_hakiri_commit_message_model", { model }),
  setHakiriCommitMessageSelection: (tool: string | null, model: string | null) =>
    invoke<void>("set_hakiri_commit_message_selection", { tool, model }),
  hakiriProposeConflictResolution: (
    repoPath: string,
    requestId: string,
    path: string,
    acceptSecrets: boolean,
  ) =>
    invoke<ConflictProposal>("hakiri_propose_conflict_resolution", {
      repoPath,
      requestId,
      path,
      acceptSecrets,
    }),
  setHakiriExecutable: (path: string | null) =>
    invoke<void>("set_hakiri_executable", { path }),
  gitLog: (workspaceId: string, limit: number) => invoke<CommitInfo[]>("git_log", { workspaceId, limit }),
  gitCommitFiles: (workspaceId: string, hash: string) =>
    invoke<CommitFile[]>("git_commit_files", { workspaceId, hash }),
  gitFetch: (workspaceId: string) => invoke<string>("git_fetch", { workspaceId }),
  gitPull: (workspaceId: string) => invoke<string>("git_pull", { workspaceId }),
  gitPush: (workspaceId: string) => invoke<string>("git_push", { workspaceId }),
  gitSync: (workspaceId: string) => invoke<string>("git_sync", { workspaceId }),
  gitCreateBranch: (workspaceId: string, name: string, startPoint: string, switchTo: boolean) =>
    invoke<void>("git_create_branch", { workspaceId, name, startPoint, switchTo }),
  gitRenameBranch: (workspaceId: string, oldName: string, newName: string) =>
    invoke<void>("git_rename_branch", { workspaceId, oldName, newName }),
  gitDeleteBranch: (workspaceId: string, name: string, force: boolean) =>
    invoke<BranchDelete>("git_delete_branch", { workspaceId, name, force }),
  gitCreateTag: (workspaceId: string, name: string, commit: string, message: string | null) =>
    invoke<void>("git_create_tag", { workspaceId, name, commit, message }),
  gitDeleteTag: (workspaceId: string, name: string) =>
    invoke<void>("git_delete_tag", { workspaceId, name }),
  gitPushTag: (workspaceId: string, name: string) =>
    invoke<string>("git_push_tag", { workspaceId, name }),
  gitDeleteRemoteTag: (workspaceId: string, name: string) =>
    invoke<string>("git_delete_remote_tag", { workspaceId, name }),
  gitMerge: (workspaceId: string, target: string) =>
    invoke<MergeOutcome>("git_merge", { workspaceId, target }),
  gitCheckoutCommit: (workspaceId: string, commit: string) =>
    invoke<void>("git_checkout_commit", { workspaceId, commit }),
  gitStage: (workspaceId: string, path: string) => invoke<void>("git_stage", { workspaceId, path }),
  gitUnstage: (workspaceId: string, path: string) => invoke<void>("git_unstage", { workspaceId, path }),
  gitDiscard: (workspaceId: string, path: string) => invoke<void>("git_discard", { workspaceId, path }),
  gitReadConflictFile: (workspaceId: string, path: string) =>
    invoke<ConflictedFile>("git_read_conflict_file", { workspaceId, path }),
  gitAcceptResolution: (
    workspaceId: string,
    path: string,
    content: string,
    expectedDigest: string | null,
    force: boolean,
  ) =>
    invoke<AcceptResolution>("git_accept_resolution", {
      workspaceId,
      path,
      content,
      expectedDigest,
      force,
    }),
};

/** Replay the buffered output, then stream live output as raw bytes. */
export function attachTerminal(workspaceId: string, terminalId: string, onData: (bytes: Uint8Array) => void) {
  const channel = new Channel<ArrayBuffer>();
  channel.onmessage = (buf) => onData(new Uint8Array(buf));
  return invoke<void>("attach", { workspaceId, terminalId, onOutput: channel });
}

export const onTerminalState = (cb: (p: StatePayload) => void): Promise<UnlistenFn> =>
  listen<StatePayload>("terminal-state", (e) => cb(e.payload));

export const onUpdateProgress = (cb: (p: { done: number; total: number }) => void): Promise<UnlistenFn> =>
  listen<{ done: number; total: number }>("update-progress", (e) => cb(e.payload));

/** The control a program's opt-in stdin request declares (R12, A1); `clear` ends a hooked wait. */
export type StdinPromptInputType = "text" | "number" | "date" | "select" | "clear";

/** One validated opt-in stdin request from a running terminal (R10, R12, A6). */
export interface StdinPromptEvent {
  terminalId: string;
  workspaceId: string;
  prompt: string;
  inputType: StdinPromptInputType;
  options: string[];
}

export const onStdinPrompt = (cb: (p: StdinPromptEvent) => void): Promise<UnlistenFn> =>
  listen<StdinPromptEvent>("stdin-prompt", (e) => cb(e.payload));

/** What the core reports when the window is asked to close (R10, A2). */
export interface CloseRequestedPayload {
  running: number;
  unsaved: number;
}

export const onCloseRequested = (cb: (payload: CloseRequestedPayload) => void): Promise<UnlistenFn> =>
  listen<CloseRequestedPayload>("close-requested", (e) => cb(e.payload));

export async function pickFolder(defaultPath?: string): Promise<string | null> {
  const r = await open({ directory: true, multiple: false, defaultPath });
  return typeof r === "string" ? r : null;
}

/** Pick the Hakiri executable with the file picker; null when the developer cancels (R7). */
export async function pickExecutable(defaultPath?: string): Promise<string | null> {
  const r = await open({
    directory: false,
    multiple: false,
    defaultPath,
    filters: [{ name: "Hakiri executable", extensions: ["exe"] }],
  });
  return typeof r === "string" ? r : null;
}

export const errorText = (e: unknown): string => (typeof e === "string" ? e : e instanceof Error ? e.message : String(e));
