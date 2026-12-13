import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorText } from "../api/tauri";
import type { BranchDelete, Branches, CommitFile, CommitInfo, FileChange, MergeOutcome, RepoInfo } from "./git";
import { usePoller } from "./usePoller";

export interface GitMessage {
  kind: "ok" | "error";
  text: string;
}

export interface GitController {
  /** undefined = still loading, null = not a repository. */
  info: RepoInfo | null | undefined;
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
  dismiss: () => void;
}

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
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<GitMessage | null>(null);
  const [branches, setBranches] = useState<Branches | null>(null);
  const [changes, setChanges] = useState<FileChange[] | null>(null);
  const [commits, setCommits] = useState<CommitInfo[] | null>(null);
  const current = useRef(appId);
  current.current = appId;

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

  useEffect(() => {
    setInfo(undefined);
    setBranches(null);
    setChanges(null);
    setCommits(null);
    setMessage(null);
    setBranchesOpen(false);
  }, [appId]);

  // Live state (BRS 7.9): only for the open app, paused while the window is hidden, backing off when unchanged.
  const pollError = (e: unknown, n: number) => {
    if (n >= 5) setMessage({ kind: "error", text: `Could not refresh git. ${errorText(e)}` });
  };
  usePoller<RepoInfo | null>({
    enabled: !!appId,
    func: () => api.gitInfo(appId ?? ""),
    onResult: (v, changed) => {
      if (changed || info === undefined) setInfo(v);
    },
    onError: pollError,
    intervalMs: 5000,
    maxIntervalMs: 30000,
    refreshKey: watch.refreshKey,
  });
  usePoller<FileChange[]>({
    enabled: !!appId && !!watch.changes,
    func: () => api.gitChanges(appId ?? ""),
    onResult: (v, changed) => {
      if (changed || changes === null) setChanges(v);
    },
    onError: pollError,
    intervalMs: 3000,
    maxIntervalMs: 20000,
    refreshKey: watch.refreshKey,
  });
  usePoller<CommitInfo[]>({
    enabled: !!appId && !!watch.history,
    func: () => api.gitLog(appId ?? "", 200),
    onResult: (v, changed) => {
      if (changed || commits === null) setCommits(v);
    },
    onError: pollError,
    intervalMs: 10000,
    maxIntervalMs: 60000,
    refreshKey: watch.refreshKey,
  });
  usePoller<Branches>({
    enabled: !!appId && branchesOpen,
    func: () => api.gitBranches(appId ?? ""),
    onResult: (v, changed) => {
      if (changed || branches === null) setBranches(v);
    },
    onError: pollError,
    intervalMs: 5000,
    maxIntervalMs: 30000,
    refreshKey: watch.refreshKey,
  });

  const guarded = useCallback(
    async (label: string, work: () => Promise<string | void>, okText?: string): Promise<boolean> => {
      if (!appId || busy) return false;
      setBusy(label);
      setMessage(null);
      try {
        const r = await work();
        setMessage({ kind: "ok", text: okText ?? (typeof r === "string" && r ? r : `${label} done.`) });
        return true;
      } catch (e) {
        setMessage({ kind: "error", text: errorText(e) });
        return false;
      } finally {
        setBusy(null);
        await refresh();
      }
    },
    [appId, busy, refresh],
  );

  const loadBranches = useCallback(async () => {
    if (!appId) return;
    try {
      setBranches(await api.gitBranches(appId));
    } catch (e) {
      setMessage({ kind: "error", text: errorText(e) });
    }
  }, [appId]);

  const loadChanges = useCallback(async () => {
    if (!appId) return;
    try {
      setChanges(await api.gitChanges(appId));
    } catch (e) {
      setMessage({ kind: "error", text: errorText(e) });
    }
  }, [appId]);

  const loadHistory = useCallback(async () => {
    if (!appId) return;
    try {
      setCommits(await api.gitLog(appId, 200));
    } catch (e) {
      setMessage({ kind: "error", text: errorText(e) });
    }
  }, [appId]);

  const reloadLists = useCallback(() => {
    void loadBranches();
    void loadChanges();
    void loadHistory();
  }, [loadBranches, loadChanges, loadHistory]);

  return {
    info,
    busy,
    message,
    branches,
    changes,
    commits,
    refresh,
    watchBranches: setBranchesOpen,
    loadBranches,
    loadChanges,
    loadHistory,
    loadCommitFiles: (hash) => (appId ? api.gitCommitFiles(appId, hash) : Promise.resolve([])),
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
      if (!appId || busy) return null;
      setBusy("Delete branch");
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
        setMessage({ kind: "error", text: errorText(e) });
        return null;
      } finally {
        setBusy(null);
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
      if (!appId || busy) return null;
      setBusy("Merge");
      setMessage(null);
      try {
        const answer = await api.gitMerge(appId, target);
        // A conflict is an answer, not a clean success, so it is shown as a failure and the merge
        // stays in progress for the developer to resolve.
        setMessage({ kind: answer.status === "conflicted" ? "error" : "ok", text: answer.message });
        await refresh();
        reloadLists();
        return answer;
      } catch (e) {
        setMessage({ kind: "error", text: errorText(e) });
        return null;
      } finally {
        setBusy(null);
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
    dismiss: () => setMessage(null),
  };
}
