import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorText } from "../api/tauri";
import type { AcceptResolution, BranchDelete, Branches, CommitFile, CommitInfo, ConflictedFile, FileChange, GitProposal, MergeOutcome, RepoInfo } from "./git";
import { usePoller } from "./usePoller";
import { trackTask } from "../shared/tasks/trackTask";
import { reportGitFailure } from "../features/git/gitTask";
import { askForProposal, cancelProposalRun, dismissProposalRun, useProposalRun } from "../features/git/proposalRuns";

export interface GitMessage {
  kind: "ok" | "error";
  text: string;
}

export interface GitController {
  /** The workspace the controller is showing. */
  workspaceId?: string | null;
  /** undefined = still loading, null = not a repository. */
  info: RepoInfo | null | undefined;
  /** What is running; set by useGitOperations, the one place git actions are claimed (R14). */
  busy: string | null;
  message: GitMessage | null;
  branches: Branches | null;
  changes: FileChange[] | null;
  commits: CommitInfo[] | null;
  refresh: () => Promise<void>;
  /** Keep the branch list fresh while its menu is open. */
  watchBranches: (open: boolean) => void;
  loadBranches: () => Promise<void>;
  loadChanges: () => Promise<void>;
  loadHistory: () => Promise<void>;
  loadCommitFiles: (hash: string) => Promise<CommitFile[]>;
  fetch: () => Promise<void>;
  pull: () => Promise<void>;
  push: () => Promise<void>;
  sync: () => Promise<void>;
  switchBranch: (name: string) => Promise<boolean>;
  commit: (paths: string[], message: string) => Promise<boolean>;
  createBranch: (name: string, startPoint: string, switchTo: boolean) => Promise<boolean>;
  renameBranch: (oldName: string, newName: string) => Promise<boolean>;
  /** Safe delete first; an unmerged answer is returned so the window can confirm, not shown as an error. */
  deleteBranch: (name: string, force?: boolean) => Promise<BranchDelete | null>;
  createTag: (name: string, commit: string, message: string | null) => Promise<boolean>;
  deleteTag: (name: string) => Promise<boolean>;
  pushTag: (name: string) => Promise<boolean>;
  deleteRemoteTag: (name: string) => Promise<boolean>;
  /** Merge a branch or commit into the checked-out branch; a conflicted answer is returned, not lost. */
  merge: (target: string) => Promise<MergeOutcome | null>;
  checkoutCommit: (commit: string) => Promise<boolean>;
  stage: (path: string) => Promise<boolean>;
  unstage: (path: string) => Promise<boolean>;
  discard: (path: string) => Promise<boolean>;
  /** The open conflict proposal, or null; its text lives only in memory (R7). */
  proposal: GitProposal | null;
  /** Read one conflicted file with its markers, for display (R7). */
  readConflictFile: (path: string) => Promise<ConflictedFile | null>;
  /** Ask Hakiri about exactly one conflicted file, on request, and keep the proposal (R7). */
  askProposal: (path: string, acceptSecrets?: boolean) => Promise<GitProposal | null>;
  /** Drop the open proposal, cancelling the request if it is still running (R7). */
  dismissProposal: () => void;
  /** Stop the in-flight proposal request but keep the panel open (R7). */
  cancelProposal: () => void;
  /** Write and stage the accepted text; a changed file is returned, never applied blind (R7). */
  acceptProposal: (text: string, force?: boolean) => Promise<AcceptResolution | null>;
  dismiss: () => void;
}

/** The history read on the task list; a newer read of the same workspace takes its place (R6). */
const readHistory = (id: string) =>
  trackTask({ key: `history:${id}`, label: "Loading history", workspaceId: id }, () => api.gitLog(id, 200));

/** Git state for one app. Refreshes on app change, window focus and after every action; never on a timer. */
export interface GitWatch {
  /** Poll the changed-files list (Changes tab open). */
  changes?: boolean;
  /** Poll the commit history (History tab open). */
  history?: boolean;
  /** Bump to refresh everything now (the manual refresh button). */
  refreshKey?: number;
}

export function useGit(appId: string | null, watch: GitWatch = {}): GitController {
  const [branchesOpen, setBranchesOpen] = useState(false);
  const [info, setInfo] = useState<RepoInfo | null | undefined>(undefined);
  const [message, setMessage] = useState<GitMessage | null>(null);
  const [branches, setBranches] = useState<Branches | null>(null);
  const [changes, setChanges] = useState<FileChange[] | null>(null);
  const [commits, setCommits] = useState<CommitInfo[] | null>(null);
  const current = useRef(appId);
  current.current = appId;
  /** The workspace whose history has arrived once, so its later polls stay silent. */
  const historyRead = useRef<string | null>(null);
  // Kept per repository outside the hook, so a workspace switch loses neither the run nor its answer (A4).
  const repo = info?.toplevel ?? null;
  const proposal = useProposalRun(repo);

  // The proposal text lives only for the open merge; when the merge ends it is dropped (R7).
  useEffect(() => {
    if (!proposal || proposal.status === "asking") return;
    if (!info?.toplevel || info.mergeInProgress) return;
    dismissProposalRun(info.toplevel);
  }, [info, proposal]);

  const refresh = useCallback(async () => {
    if (!appId) return setInfo(null);
    try {
      const i = await api.gitInfo(appId);
      if (current.current === appId) setInfo(i);
    } catch (e) {
      if (current.current === appId) {
        setInfo(null);
        setMessage({ kind: "error", text: errorText(e) });
      }
    }
  }, [appId]);

  // Reset while rendering, not in an effect, so no view ever draws another workspace's repository.
  const [shownApp, setShownApp] = useState(appId);
  if (shownApp !== appId) {
    setShownApp(appId);
    setInfo(undefined);
    setBranches(null);
    setChanges(null);
    setCommits(null);
    setMessage(null);
    setBranchesOpen(false);
    historyRead.current = null;
  }

  // An answer that arrives after a switch belongs to the other workspace and is dropped.
  const askFor = <T,>(ask: (id: string) => Promise<T>) => {
    const id = appId ?? "";
    return ask(id).then((value) => ({ id, value }));
  };
  const ifCurrent = <T,>(answer: { id: string; value: T }, apply: (value: T) => void) => {
    if (answer.id === current.current) apply(answer.value);
  };

  // Live state (BRS 7.9): only for the open app, paused while the window is hidden, backing off when unchanged.
  const pollError = (e: unknown, n: number) => {
    if (n >= 5) setMessage({ kind: "error", text: `Could not refresh git. ${errorText(e)}` });
  };
  usePoller<{ id: string; value: RepoInfo | null }>({
    enabled: !!appId,
    func: () => askFor(api.gitInfo),
    onResult: (v, changed) => {
      if (changed || info === undefined) ifCurrent(v, setInfo);
    },
    onError: pollError,
    intervalMs: 5000,
    maxIntervalMs: 30000,
    refreshKey: watch.refreshKey,
  });
  usePoller<{ id: string; value: FileChange[] }>({
    enabled: !!appId && !!watch.changes,
    func: () => askFor(api.gitChanges),
    onResult: (v, changed) => {
      if (changed || changes === null) ifCurrent(v, setChanges);
    },
    onError: pollError,
    intervalMs: 3000,
    maxIntervalMs: 20000,
    refreshKey: watch.refreshKey,
  });
  usePoller<{ id: string; value: CommitInfo[] }>({
    enabled: !!appId && !!watch.history,
    func: () =>
      askFor(async (id) => {
        if (historyRead.current === id) return api.gitLog(id, 200);
        const log = await readHistory(id);
        historyRead.current = id;
        return log;
      }),
    onResult: (v, changed) => {
      if (changed || commits === null) ifCurrent(v, setCommits);
    },
    onError: pollError,
    intervalMs: 10000,
    maxIntervalMs: 60000,
    refreshKey: watch.refreshKey,
  });
  usePoller<{ id: string; value: Branches }>({
    enabled: !!appId && branchesOpen,
    func: () => askFor(api.gitBranches),
    onResult: (v, changed) => {
      if (changed || branches === null) ifCurrent(v, setBranches);
    },
    onError: pollError,
    intervalMs: 5000,
    maxIntervalMs: 30000,
    refreshKey: watch.refreshKey,
  });

  const guarded = useCallback(
    async (label: string, work: () => Promise<string | void>, okText?: string): Promise<boolean> => {
      if (!appId) return false;
      setMessage(null);
      try {
        const r = await work();
        setMessage({ kind: "ok", text: okText ?? (typeof r === "string" && r ? r : `${label} done.`) });
        return true;
      } catch (e) {
        reportGitFailure(errorText(e));
        setMessage({ kind: "error", text: errorText(e) });
        return false;
      } finally {
        await refresh();
      }
    },
    [appId, refresh],
  );

  const loadBranches = useCallback(async () => {
    if (!appId) return;
    try {
      const value = await api.gitBranches(appId);
      if (current.current === appId) setBranches(value);
    } catch (e) {
      if (current.current === appId) setMessage({ kind: "error", text: errorText(e) });
    }
  }, [appId]);

  const loadChanges = useCallback(async () => {
    if (!appId) return;
    try {
      const value = await api.gitChanges(appId);
      if (current.current === appId) setChanges(value);
    } catch (e) {
      if (current.current === appId) setMessage({ kind: "error", text: errorText(e) });
    }
  }, [appId]);

  const loadHistory = useCallback(async () => {
    if (!appId) return;
    try {
      const value = await readHistory(appId);
      if (current.current === appId) setCommits(value);
    } catch (e) {
      if (current.current === appId) setMessage({ kind: "error", text: errorText(e) });
    }
  }, [appId]);

  const reloadLists = useCallback(() => {
    void loadBranches();
    void loadChanges();
    void loadHistory();
  }, [loadBranches, loadChanges, loadHistory]);

  return {
    workspaceId: appId,
    info,
    busy: null,
    message,
    branches,
    changes,
    commits,
    refresh,
    watchBranches: setBranchesOpen,
    loadBranches,
    loadChanges,
    loadHistory,
    loadCommitFiles: (hash) =>
      appId
        ? trackTask({ label: "Loading commit files", workspaceId: appId }, () => api.gitCommitFiles(appId, hash))
        : Promise.resolve([]),
    fetch: async () => void (await guarded("Fetch", () => api.gitFetch(appId ?? ""))),
    pull: async () => void (await guarded("Pull", () => api.gitPull(appId ?? ""))),
    push: async () => void (await guarded("Push", () => api.gitPush(appId ?? ""))),
    sync: async () => void (await guarded("Sync", () => api.gitSync(appId ?? ""))),
    switchBranch: async (name) => {
      const ok = await guarded("Switch", () => api.gitSwitch(appId ?? "", name), `Switched to ${name}.`);
      if (ok) {
        void loadBranches();
        void loadChanges();
        void loadHistory();
      }
      return ok;
    },
    commit: async (paths, text) => {
      const ok = await guarded("Commit", async () => `Committed ${await api.gitCommit(appId ?? "", paths, text)}.`);
      if (ok) {
        void loadChanges();
        void loadHistory();
      }
      return ok;
    },
    createBranch: async (name, startPoint, switchTo) => {
      const ok = await guarded(
        "Create branch",
        () => api.gitCreateBranch(appId ?? "", name, startPoint, switchTo),
        switchTo ? `Created and switched to ${name}.` : `Created branch ${name}.`,
      );
      if (ok) reloadLists();
      return ok;
    },
    renameBranch: async (oldName, newName) => {
      const ok = await guarded(
        "Rename branch",
        () => api.gitRenameBranch(appId ?? "", oldName, newName),
        `Renamed ${oldName} to ${newName}.`,
      );
      if (ok) reloadLists();
      return ok;
    },
    deleteBranch: async (name, force = false) => {
      if (!appId) return null;
      setMessage(null);
      try {
        const answer = await api.gitDeleteBranch(appId, name, force);
        if (answer.status === "deleted") {
          setMessage({ kind: "ok", text: `Deleted branch ${name}.` });
          await refresh();
          reloadLists();
        }
        return answer;
      } catch (e) {
        reportGitFailure(errorText(e));
        setMessage({ kind: "error", text: errorText(e) });
        return null;
      }
    },
    createTag: async (name, commit, message) => {
      const ok = await guarded(
        "Create tag",
        () => api.gitCreateTag(appId ?? "", name, commit, message),
        `Created tag ${name}.`,
      );
      if (ok) void loadHistory();
      return ok;
    },
    deleteTag: async (name) => {
      const ok = await guarded("Delete tag", () => api.gitDeleteTag(appId ?? "", name), `Deleted tag ${name}.`);
      if (ok) void loadHistory();
      return ok;
    },
    pushTag: async (name) => {
      const ok = await guarded("Push tag", () => api.gitPushTag(appId ?? "", name));
      if (ok) void loadHistory();
      return ok;
    },
    deleteRemoteTag: async (name) => {
      // A remote delete never touches the local tag; History refreshes because the message says so.
      const ok = await guarded("Delete tag on remote", () => api.gitDeleteRemoteTag(appId ?? "", name));
      if (ok) void loadHistory();
      return ok;
    },
    merge: async (target) => {
      if (!appId) return null;
      setMessage(null);
      try {
        const answer = await api.gitMerge(appId, target);
        // A conflict is an answer, not a clean success, so it is shown as a failure and the merge
        // stays in progress for the developer to resolve.
        if (answer.status === "conflicted") reportGitFailure(answer.message);
        setMessage({ kind: answer.status === "conflicted" ? "error" : "ok", text: answer.message });
        await refresh();
        reloadLists();
        return answer;
      } catch (e) {
        reportGitFailure(errorText(e));
        setMessage({ kind: "error", text: errorText(e) });
        return null;
      }
    },
    checkoutCommit: async (commit) => {
      const ok = await guarded(
        "Check out",
        () => api.gitCheckoutCommit(appId ?? "", commit),
        `Checked out ${commit}.`,
      );
      if (ok) reloadLists();
      return ok;
    },
    stage: async (path) => {
      const ok = await guarded("Stage", () => api.gitStage(appId ?? "", path), `Staged ${path}.`);
      if (ok) void loadChanges();
      return ok;
    },
    unstage: async (path) => {
      const ok = await guarded("Unstage", () => api.gitUnstage(appId ?? "", path), `Unstaged ${path}.`);
      if (ok) void loadChanges();
      return ok;
    },
    discard: async (path) => {
      const ok = await guarded("Discard", () => api.gitDiscard(appId ?? "", path), `Discarded changes in ${path}.`);
      if (ok) void loadChanges();
      return ok;
    },
    proposal,
    readConflictFile: async (path) => {
      if (!appId) return null;
      try {
        return await api.gitReadConflictFile(appId, path);
      } catch (e) {
        setMessage({ kind: "error", text: errorText(e) });
        return null;
      }
    },
    askProposal: async (path, acceptSecrets = false) =>
      appId && repo ? askForProposal(repo, path, acceptSecrets) : null,
    dismissProposal: () => {
      if (repo) dismissProposalRun(repo);
    },
    cancelProposal: () => {
      if (repo) cancelProposalRun(repo);
    },
    acceptProposal: async (text, force = false) => {
      if (!appId || !proposal || proposal.status !== "ready") return null;
      const path = proposal.path;
      const digest = proposal.digest;
      setMessage(null);
      try {
        const answer = await api.gitAcceptResolution(appId, path, text, digest, force);
        if (answer.status === "applied") {
          setMessage({ kind: "ok", text: answer.message });
          if (repo) dismissProposalRun(repo);
          await loadChanges();
          await refresh();
        } else {
          // The file changed on disk since the proposal; keep the panel so it can be reviewed
          // and accepted again with a confirmation (R7).
          reportGitFailure(answer.message);
          setMessage({ kind: "error", text: answer.message });
        }
        return answer;
      } catch (e) {
        reportGitFailure(errorText(e));
        setMessage({ kind: "error", text: errorText(e) });
        return null;
      }
    },
    dismiss: () => setMessage(null),
  };
}
