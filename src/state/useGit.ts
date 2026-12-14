import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorText } from "../api/tauri";
import type { AcceptResolution, BranchDelete, Branches, CommitFile, CommitInfo, ConflictedFile, FileChange, GitProposal, MergeOutcome, RepoInfo } from "./git";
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
  const [proposal, setProposal] = useState<GitProposal | null>(null);
  const proposalRequest = useRef<string | null>(null);
  const proposalSeq = useRef(0);
  const current = useRef(appId);
  current.current = appId;

  // The proposal text lives only for the open merge; when the merge ends it is dropped (R7).
  useEffect(() => {
    if (!proposal || proposal.status === "asking") return;
    if (!info || info.mergeInProgress) return;
    setProposal(null);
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

  useEffect(() => {
    setInfo(undefined);
    setBranches(null);
    setChanges(null);
    setCommits(null);
    setMessage(null);
    setBranchesOpen(false);
    proposalRequest.current = null;
    setProposal(null);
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
    askProposal: async (path, acceptSecrets = false) => {
      const repo = info?.toplevel;
      if (!appId || !repo) return null;
      proposalSeq.current += 1;
      const requestId = `conflict-${proposalSeq.current}`;
      proposalRequest.current = requestId;
      const asking: GitProposal = {
        status: "asking",
        path,
        text: null,
        rationale: null,
        digest: null,
        message: null,
        nextSteps: null,
      };
      setProposal(asking);
      try {
        const answer = await api.hakiriProposeConflictResolution(repo, requestId, path, acceptSecrets);
        if (proposalRequest.current !== requestId || current.current !== appId) return null;
        const next: GitProposal = {
          status: answer.status,
          path: answer.path,
          text: answer.text,
          rationale: answer.rationale,
          digest: answer.digest,
          message: answer.message,
          nextSteps: answer.nextSteps,
        };
        setProposal(next);
        return next;
      } catch (e) {
        if (proposalRequest.current !== requestId || current.current !== appId) return null;
        const next: GitProposal = { ...asking, status: "failed", message: errorText(e) };
        setProposal(next);
        return next;
      } finally {
        if (proposalRequest.current === requestId) proposalRequest.current = null;
      }
    },
    dismissProposal: () => {
      const id = proposalRequest.current;
      proposalRequest.current = null;
      if (id) void api.hakiriCancelGenerate(id).catch(() => undefined);
      setProposal(null);
    },
    cancelProposal: () => {
      const id = proposalRequest.current;
      if (!id) return;
      proposalRequest.current = null;
      void api.hakiriCancelGenerate(id).catch(() => undefined);
      setProposal((open) =>
        open ? { ...open, status: "cancelled", message: "The request was cancelled." } : open,
      );
    },
    acceptProposal: async (text, force = false) => {
      if (!appId || !proposal || proposal.status !== "ready" || busy) return null;
      const path = proposal.path;
      const digest = proposal.digest;
      setBusy("Accept resolution");
      setMessage(null);
      try {
        const answer = await api.gitAcceptResolution(appId, path, text, digest, force);
        if (answer.status === "applied") {
          setMessage({ kind: "ok", text: answer.message });
          setProposal(null);
          await loadChanges();
          await refresh();
        } else {
          // The file changed on disk since the proposal; keep the panel so it can be reviewed
          // and accepted again with a confirmation (R7).
          setMessage({ kind: "error", text: answer.message });
        }
        return answer;
      } catch (e) {
        setMessage({ kind: "error", text: errorText(e) });
        return null;
      } finally {
        setBusy(null);
      }
    },
    dismiss: () => setMessage(null),
  };
}
