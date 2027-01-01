import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GitProposal, MergeOutcome, RepoInfo } from "../../state/git";
import type { GitController } from "../../state/useGit";
import { AUTO_DISMISS_MS } from "../../shared/useAutoDismiss";
import { TASK_SHOW_DELAY_MS, taskRegistry } from "../../shared/tasks/taskRegistry";
import { offerProposalStop, reportGitFailure } from "./gitTask";
import { useGitOperations } from "./useGitOperations";

const info = (o: Partial<RepoInfo> = {}): RepoInfo => ({
  toplevel: "C:\\repo",
  branch: "main",
  detached: false,
  head: "abc1234",
  dirty: false,
  hasUpstream: true,
  ahead: 0,
  behind: 0,
  ...o,
});

const controller = (o: Partial<GitController> = {}): GitController => ({
  info: info(),
  busy: null,
  message: null,
  branches: null,
  changes: null,
  commits: null,
  refresh: vi.fn(async () => {}),
  watchBranches: vi.fn(),
  loadBranches: vi.fn(async () => {}),
  loadChanges: vi.fn(async () => {}),
  loadHistory: vi.fn(async () => {}),
  loadCommitFiles: vi.fn(async () => []),
  fetch: vi.fn(async () => {}),
  pull: vi.fn(async () => {}),
  push: vi.fn(async () => {}),
  sync: vi.fn(async () => {}),
  switchBranch: vi.fn(async () => true),
  commit: vi.fn(async () => true),
  createBranch: vi.fn(async () => true),
  renameBranch: vi.fn(async () => true),
  deleteBranch: vi.fn(async () => ({ status: "deleted" as const })),
  createTag: vi.fn(async () => true),
  deleteTag: vi.fn(async () => true),
  pushTag: vi.fn(async () => true),
  deleteRemoteTag: vi.fn(async () => true),
  merge: vi.fn(async () => ({ status: "alreadyUpToDate" as const, message: "Already up to date." })),
  checkoutCommit: vi.fn(async () => true),
  stage: vi.fn(async () => true),
  unstage: vi.fn(async () => true),
  discard: vi.fn(async () => true),
  proposal: null,
  readConflictFile: vi.fn(async () => null),
  askProposal: vi.fn(async () => null),
  dismissProposal: vi.fn(),
  cancelProposal: vi.fn(),
  acceptProposal: vi.fn(async () => null),
  dismiss: vi.fn(),
  ...o,
});

describe("useGitOperations (R15, R16)", () => {
  beforeEach(() => taskRegistry.reset());

  const pendingMerge = () => {
    let finish!: (value: MergeOutcome | null) => void;
    const merge = vi.fn(() => new Promise<MergeOutcome | null>((resolve) => (finish = resolve)));
    return { merge, finish: (v: MergeOutcome | null = null) => finish(v) };
  };
  const inWorkspace = (workspaceId: string, toplevel: string, o: Partial<GitController> = {}) =>
    controller({ workspaceId, info: info({ toplevel }), ...o });

  it("A5/R14 an operation blocks actions in every workspace, also after switching, and names where it runs", async () => {
    const { merge, finish } = pendingMerge();
    const first = inWorkspace("a", "C:\\work\\alpha", { merge });
    const second = inWorkspace("b", "C:\\work\\beta");
    const { result, rerender } = renderHook(({ git }) => useGitOperations(git), {
      initialProps: { git: first },
    });

    let pending!: Promise<MergeOutcome | null>;
    await act(async () => {
      pending = result.current.git.merge("feature");
    });
    rerender({ git: second });
    await act(async () => {
      await result.current.git.commit(["a.txt"], "x");
      await result.current.git.fetch();
      await result.current.git.askProposal("a.txt");
    });

    expect(second.commit).not.toHaveBeenCalled();
    expect(second.fetch).not.toHaveBeenCalled();
    expect(second.askProposal).not.toHaveBeenCalled();
    expect(result.current.busy).toBe(true);
    expect(result.current.label).toBe("Merge in alpha");

    await act(async () => {
      finish();
      await pending;
    });
    expect(result.current.busy).toBe(false);
  });

  it("A5 a Hakiri request blocks its own repository only, as before", async () => {
    let finish!: (value: GitProposal | null) => void;
    const askProposal = vi.fn(() => new Promise<GitProposal | null>((resolve) => (finish = resolve)));
    const first = inWorkspace("a", "C:\\alpha", { askProposal });
    const second = inWorkspace("b", "C:\\beta");
    const one = renderHook(() => useGitOperations(first));
    const two = renderHook(() => useGitOperations(second));

    let pending!: Promise<GitProposal | null>;
    await act(async () => {
      pending = one.result.current.git.askProposal("a.txt");
    });
    await act(async () => {
      await two.result.current.git.stage("b.txt");
    });
    expect(second.stage).toHaveBeenCalled();
    expect(one.result.current.busy).toBe(true);
    expect(two.result.current.busy).toBe(false);

    await act(async () => {
      finish(null);
      await pending;
    });
  });

  it("R14 a running check or commit message leaves git usable", async () => {
    const forever = () => new Promise<void>(() => {});
    taskRegistry.run({ key: "quality:a", label: "Quality check", workspaceId: "a" }, forever);
    taskRegistry.run({ key: "commit-message:C:\\alpha", label: "Commit message", workspaceId: "a" }, forever);
    const git = inWorkspace("a", "C:\\alpha");
    const { result } = renderHook(() => useGitOperations(git));

    expect(taskRegistry.getSnapshot().map((t) => t.state)).toEqual(["running", "running"]);
    expect(result.current.busy).toBe(false);
    await act(async () => {
      await result.current.git.commit(["a.txt"], "x");
    });
    expect(git.commit).toHaveBeenCalledWith(["a.txt"], "x");
  });

  it("A1 starting and ending a non-Git task does not re-render while a Git task still blocks and labels", async () => {
    let finish!: (value: MergeOutcome | null) => void;
    const merge = vi.fn(() => new Promise<MergeOutcome | null>((resolve) => (finish = resolve)));
    const git = inWorkspace("a", "C:\\work\\alpha", { merge });
    let renders = 0;
    const { result } = renderHook(() => {
      renders += 1;
      return useGitOperations(git);
    });
    const quiet = () => {
      const task = taskRegistry.start({ key: "quality:a", label: "Quality check", workspaceId: "a" });
      task?.done();
    };

    await act(async () => quiet());
    const idle = renders;
    expect(idle).toBe(1);

    let pending!: Promise<MergeOutcome | null>;
    await act(async () => {
      pending = result.current.git.merge("feature");
    });
    expect(result.current.busy).toBe(true);
    expect(result.current.label).toBe("Merge");
    const blocked = renders;

    await act(async () => quiet());
    expect(renders).toBe(blocked);
    expect(result.current.busy).toBe(true);
    expect(result.current.label).toBe("Merge");
    await act(async () =>
      expect(result.current.git.commit(["a.txt"], "x")).resolves.toBe(false),
    );
    expect(git.commit).not.toHaveBeenCalled();

    await act(async () => {
      finish({ status: "alreadyUpToDate", message: "ok" });
      await pending;
    });
    expect(result.current.busy).toBe(false);
  });

  it("R14 a fast operation is busy at once, shows only after a second, and a failure stays briefly", async () => {
    vi.useFakeTimers();
    try {
      let finish!: () => void;
      const push = vi.fn(async () => {
        await new Promise<void>((resolve) => (finish = resolve));
        reportGitFailure("rejected by the remote");
      });
      const { result } = renderHook(() => useGitOperations(inWorkspace("a", "C:\\alpha", { push })));
      let pending!: Promise<void>;
      act(() => {
        pending = result.current.git.push();
      });
      expect(result.current.busy).toBe(true);
      expect(taskRegistry.getSnapshot()[0]).toMatchObject({ visible: false, cancel: null, workspaceId: "a" });

      act(() => void vi.advanceTimersByTime(TASK_SHOW_DELAY_MS));
      await act(async () => {
        finish();
        await pending;
      });
      expect(taskRegistry.getSnapshot()[0]).toMatchObject({ state: "failed", text: "rejected by the remote" });
      expect(result.current.busy).toBe(false);
      act(() => void vi.advanceTimersByTime(AUTO_DISMISS_MS));
      // Out of the strip, and kept for the progress dialog until dismissed (R3).
      expect(taskRegistry.getSnapshot()).toMatchObject([{ state: "failed", expired: true }]);
      act(() => taskRegistry.tuck());
      expect(taskRegistry.getSnapshot()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("R14 only Ask Hakiri can be stopped, and Stop reaches the request", async () => {
    let finish!: (value: GitProposal | null) => void;
    const askProposal = vi.fn(() => new Promise<GitProposal | null>((resolve) => (finish = resolve)));
    const { result } = renderHook(() => useGitOperations(controller({ askProposal })));
    const stop = vi.fn();
    offerProposalStop("C:\\repo", stop);

    let pending!: Promise<GitProposal | null>;
    await act(async () => {
      pending = result.current.git.askProposal("a.txt");
    });
    act(() => taskRegistry.getSnapshot()[0].cancel?.());
    expect(stop).toHaveBeenCalledTimes(1);

    await act(async () => {
      finish(null);
      await pending;
    });
    expect(result.current.busy).toBe(false);
  });

  it("R15 a second trigger for the same repository is ignored while the first runs", async () => {
    let finish!: (value: MergeOutcome | null) => void;
    const merge = vi.fn(() => new Promise<MergeOutcome | null>((resolve) => (finish = resolve)));
    const git = controller({ merge });
    const { result } = renderHook(() => useGitOperations(git));

    let first!: Promise<MergeOutcome | null>;
    let second: MergeOutcome | null = { status: "alreadyUpToDate", message: "not refused" };
    await act(async () => {
      first = result.current.git.merge("feature");
      second = await result.current.git.merge("feature");
    });

    expect(merge).toHaveBeenCalledTimes(1);
    expect(second).toBeNull();
    expect(result.current.busy).toBe(true);
    expect(result.current.label).toBe("Merge");
    expect(result.current.git.busy).toBe("Merge");

    await act(async () => {
      finish({ status: "alreadyUpToDate", message: "ok" });
      await first;
    });
    expect(result.current.busy).toBe(false);
    expect(result.current.label).toBeNull();
  });

  it("R15 an operation that fails still frees the slot so Git actions work again", async () => {
    const merge = vi.fn(async () => {
      throw new Error("boom");
    });
    const git = controller({ merge });
    const { result } = renderHook(() => useGitOperations(git));

    await act(async () => {
      await expect(result.current.git.merge("feature")).rejects.toThrow("boom");
    });
    expect(result.current.busy).toBe(false);

    await act(async () => {
      await result.current.git.commit(["a.txt"], "finish");
    });
    expect(git.commit).toHaveBeenCalledWith(["a.txt"], "finish");
  });

  it("R15 two panels for the same repository share the one slot", async () => {
    let finish!: (value: MergeOutcome | null) => void;
    const merge = vi.fn(() => new Promise<MergeOutcome | null>((resolve) => (finish = resolve)));
    const drawer = controller({ merge });
    const bar = controller();
    const one = renderHook(() => useGitOperations(drawer));
    const two = renderHook(() => useGitOperations(bar));

    let first!: Promise<MergeOutcome | null>;
    await act(async () => {
      first = one.result.current.git.merge("feature");
      await two.result.current.git.commit(["a.txt"], "second");
    });

    expect(bar.commit).not.toHaveBeenCalled();
    expect(two.result.current.busy).toBe(true);

    await act(async () => {
      finish(null);
      await first;
    });
    expect(two.result.current.busy).toBe(false);
  });

  it("R15 closing the panel during an operation does not free the slot, so a second trigger is still ignored", async () => {
    let finish!: (value: MergeOutcome | null) => void;
    const merge = vi.fn(() => new Promise<MergeOutcome | null>((resolve) => (finish = resolve)));
    const first = renderHook(() => useGitOperations(controller({ merge })));

    let pending!: Promise<MergeOutcome | null>;
    await act(async () => {
      pending = first.result.current.git.merge("feature");
    });
    first.unmount();

    // A remounted panel for the same repository wraps a fresh controller, but shares the one gate.
    const other = controller();
    const second = renderHook(() => useGitOperations(other));
    await act(async () => {
      await second.result.current.git.commit(["a.txt"], "second");
    });

    expect(other.commit).not.toHaveBeenCalled();
    expect(second.result.current.busy).toBe(true);

    await act(async () => {
      finish(null);
      await pending;
    });
    expect(second.result.current.busy).toBe(false);
  });

  it("R15 a conflict-proposal request occupies the same single slot as a Git operation", async () => {
    let finish!: (value: GitProposal | null) => void;
    const askProposal = vi.fn(() => new Promise<GitProposal | null>((resolve) => (finish = resolve)));
    const git = controller({ askProposal });
    const { result } = renderHook(() => useGitOperations(git));

    let first!: Promise<GitProposal | null>;
    await act(async () => {
      first = result.current.git.askProposal("a.txt");
      await result.current.git.askProposal("b.txt");
      await result.current.git.stage("a.txt");
    });

    expect(askProposal).toHaveBeenCalledTimes(1);
    expect(askProposal).toHaveBeenCalledWith("a.txt");
    expect(git.stage).not.toHaveBeenCalled();
    expect(result.current.label).toBe("Ask Hakiri");

    await act(async () => {
      finish(null);
      await first;
    });
  });

  it("R15 dismiss and cancel are never gated, so a running request can be stopped", async () => {
    let finish!: (value: GitProposal | null) => void;
    const askProposal = vi.fn(() => new Promise<GitProposal | null>((resolve) => (finish = resolve)));
    const git = controller({ askProposal });
    const { result } = renderHook(() => useGitOperations(git));

    let first!: Promise<GitProposal | null>;
    await act(async () => {
      first = result.current.git.askProposal("a.txt");
    });

    act(() => {
      result.current.git.cancelProposal();
      result.current.git.dismissProposal();
    });
    expect(git.cancelProposal).toHaveBeenCalledTimes(1);
    expect(git.dismissProposal).toHaveBeenCalledTimes(1);

    await act(async () => {
      finish(null);
      await first;
    });
  });

  it("R16 the busy value carries the running operation's text name for the status line", async () => {
    let finish!: (value: boolean) => void;
    const commit = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
    const git = controller({ commit });
    const { result } = renderHook(() => useGitOperations(git));

    let pending!: Promise<boolean>;
    await act(async () => {
      pending = result.current.git.commit(["a.txt"], "message");
    });
    expect(result.current.busy).toBe(true);
    expect(result.current.label).toBe("Commit");

    await act(async () => {
      finish(true);
      await pending;
    });
    expect(result.current.busy).toBe(false);
  });
});
