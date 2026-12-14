import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BranchDelete, ConflictProposal, GitProposal, MergeOutcome, RepoInfo } from "./git";

vi.mock("../api/tauri", () => ({
  api: {
    gitInfo: vi.fn(async () => null),
    gitChanges: vi.fn(async () => []),
    gitLog: vi.fn(async () => []),
    gitBranches: vi.fn(async () => ({ current: "main", local: ["main"], remote: [] })),
    gitSwitch: vi.fn(async () => undefined),
    gitCreateBranch: vi.fn(async () => undefined),
    gitRenameBranch: vi.fn(async () => undefined),
    gitDeleteBranch: vi.fn(async () => ({ status: "deleted" })),
    gitCreateTag: vi.fn(async () => undefined),
    gitDeleteTag: vi.fn(async () => undefined),
    gitPushTag: vi.fn(async () => "Pushed tag v1."),
    gitDeleteRemoteTag: vi.fn(async () => "Deleted tag v1 on origin."),
    gitMerge: vi.fn(async () => ({ status: "merged" as const, message: "Merged feature into main." })),
    gitCheckoutCommit: vi.fn(async () => undefined),
    gitStage: vi.fn(async () => undefined),
    gitUnstage: vi.fn(async () => undefined),
    gitDiscard: vi.fn(async () => undefined),
    hakiriProposeConflictResolution: vi.fn(async () => ({
      status: "ready" as const,
      path: "a.txt",
      text: "resolved",
      rationale: "kept both",
      digest: "d1",
      message: null,
      nextSteps: null,
    })),
    hakiriCancelGenerate: vi.fn(async () => undefined),
    gitReadConflictFile: vi.fn(async () => ({ path: "a.txt", content: "<<<<<<<", digest: "d1" })),
    gitAcceptResolution: vi.fn(async () => ({ status: "applied" as const, message: "Wrote and staged the resolution for \"a.txt\"." })),
  },
  errorText: (e: unknown) => (typeof e === "string" ? e : String(e)),
}));

import { api } from "../api/tauri";
import { useGit } from "./useGit";

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.gitInfo).mockResolvedValue(null);
  vi.mocked(api.gitChanges).mockResolvedValue([]);
  vi.mocked(api.gitLog).mockResolvedValue([]);
  vi.mocked(api.gitBranches).mockResolvedValue({ current: "main", local: ["main"], remote: [] });
  vi.mocked(api.gitSwitch).mockResolvedValue(undefined);
  vi.mocked(api.gitCreateBranch).mockResolvedValue(undefined);
  vi.mocked(api.gitRenameBranch).mockResolvedValue(undefined);
  vi.mocked(api.gitDeleteBranch).mockResolvedValue({ status: "deleted" });
  vi.mocked(api.gitCreateTag).mockResolvedValue(undefined);
  vi.mocked(api.gitDeleteTag).mockResolvedValue(undefined);
  vi.mocked(api.gitPushTag).mockResolvedValue("Pushed tag v1.");
  vi.mocked(api.gitDeleteRemoteTag).mockResolvedValue("Deleted tag v1 on origin.");
  vi.mocked(api.gitMerge).mockResolvedValue({ status: "merged", message: "Merged feature into main." });
  vi.mocked(api.gitCheckoutCommit).mockResolvedValue(undefined);
  vi.mocked(api.gitStage).mockResolvedValue(undefined);
  vi.mocked(api.gitUnstage).mockResolvedValue(undefined);
  vi.mocked(api.gitDiscard).mockResolvedValue(undefined);
  vi.mocked(api.hakiriProposeConflictResolution).mockResolvedValue({
    status: "ready",
    path: "a.txt",
    text: "resolved",
    rationale: "kept both",
    digest: "d1",
    message: null,
    nextSteps: null,
  });
  vi.mocked(api.hakiriCancelGenerate).mockResolvedValue(undefined);
  vi.mocked(api.gitReadConflictFile).mockResolvedValue({ path: "a.txt", content: "<<<<<<<", digest: "d1" });
  vi.mocked(api.gitAcceptResolution).mockResolvedValue({
    status: "applied",
    message: 'Wrote and staged the resolution for "a.txt".',
  });
});
describe("useGit branch and tag actions", () => {
  it("R1: switching reloads the branch list, status and History so the new branch shows", async () => {
    const { result } = renderHook(() => useGit("app"));

    await act(async () => {
      await result.current.switchBranch("feature");
    });

    expect(api.gitSwitch).toHaveBeenCalledWith("app", "feature");
    expect(result.current.message).toEqual({ kind: "ok", text: "Switched to feature." });
    await waitFor(() => expect(api.gitBranches).toHaveBeenCalled());
    await waitFor(() => expect(api.gitLog).toHaveBeenCalled());
  });

  it("R1: a refused switch shows git's own message and does not refresh the lists", async () => {
    const message = "error: Your local changes to the following files would be overwritten by checkout: a.txt";
    vi.mocked(api.gitSwitch).mockRejectedValueOnce(message);

    const { result } = renderHook(() => useGit("app"));

    let ok = true;
    await act(async () => {
      ok = await result.current.switchBranch("other");
    });

    expect(ok).toBe(false);
    expect(result.current.message).toEqual({ kind: "error", text: message });
    expect(api.gitLog).not.toHaveBeenCalled();
  });

  it("A2: a safe delete refused as unmerged is returned to the window, not shown as an error", async () => {
    const answer: BranchDelete = {
      status: "unmerged",
      message: "error: The branch 'feature' is not fully merged.",
    };
    vi.mocked(api.gitDeleteBranch).mockResolvedValueOnce(answer);

    const { result } = renderHook(() => useGit("app"));

    let got: BranchDelete | null = null;
    await act(async () => {
      got = await result.current.deleteBranch("feature");
    });

    expect(got).toEqual(answer);
    expect(api.gitDeleteBranch).toHaveBeenCalledWith("app", "feature", false);
    expect(result.current.message).toBeNull();
    expect(result.current.busy).toBeNull();
  });

  it("A2: a merged branch is deleted, reported, and the branch list and history reload", async () => {
    const { result } = renderHook(() => useGit("app"));

    let got: BranchDelete | null = null;
    await act(async () => {
      got = await result.current.deleteBranch("merged");
    });

    expect(got).toEqual({ status: "deleted" });
    expect(result.current.message).toEqual({ kind: "ok", text: "Deleted branch merged." });
    await waitFor(() => expect(api.gitBranches).toHaveBeenCalled());
    await waitFor(() => expect(api.gitLog).toHaveBeenCalled());
  });

  it("A2: a confirmed force delete passes force through to the core", async () => {
    const { result } = renderHook(() => useGit("app"));

    await act(async () => {
      await result.current.deleteBranch("feature", true);
    });

    expect(api.gitDeleteBranch).toHaveBeenCalledWith("app", "feature", true);
  });

  it("A2: any other delete failure is an ordinary red message and returns no answer", async () => {
    vi.mocked(api.gitDeleteBranch).mockRejectedValueOnce("error: branch 'ghost' not found");

    const { result } = renderHook(() => useGit("app"));

    let got: BranchDelete | null = null;
    await act(async () => {
      got = await result.current.deleteBranch("ghost");
    });

    expect(got).toBeNull();
    expect(result.current.message).toEqual({ kind: "error", text: "error: branch 'ghost' not found" });
  });

  it("A1: create and rename go through the core and reload the lists", async () => {
    const { result } = renderHook(() => useGit("app"));

    await act(async () => {
      await result.current.createBranch("feature", "HEAD", true);
    });
    await act(async () => {
      await result.current.renameBranch("feature", "feature-2");
    });

    expect(api.gitCreateBranch).toHaveBeenCalledWith("app", "feature", "HEAD", true);
    expect(api.gitRenameBranch).toHaveBeenCalledWith("app", "feature", "feature-2");
    await waitFor(() => expect(api.gitBranches).toHaveBeenCalled());
  });

  it("A3: a tag is created through the core and history reloads so its label appears", async () => {
    const { result } = renderHook(() => useGit("app"));

    await act(async () => {
      await result.current.createTag("v1", "abc1234", "release 1");
    });

    expect(api.gitCreateTag).toHaveBeenCalledWith("app", "v1", "abc1234", "release 1");
    await waitFor(() => expect(api.gitLog).toHaveBeenCalled());
  });

  it("R6: deleting, pushing and deleting a tag on the remote go through the core and refresh History", async () => {
    const { result } = renderHook(() => useGit("app"));

    await act(async () => {
      await result.current.deleteTag("v1");
    });
    expect(api.gitDeleteTag).toHaveBeenCalledWith("app", "v1");
    expect(result.current.message).toEqual({ kind: "ok", text: "Deleted tag v1." });

    await act(async () => {
      await result.current.pushTag("v1");
    });
    expect(api.gitPushTag).toHaveBeenCalledWith("app", "v1");
    // The core's own wording (including "nothing to do") is what the developer sees.
    expect(result.current.message).toEqual({ kind: "ok", text: "Pushed tag v1." });

    await act(async () => {
      await result.current.deleteRemoteTag("v1");
    });
    expect(api.gitDeleteRemoteTag).toHaveBeenCalledWith("app", "v1");
    expect(result.current.message).toEqual({ kind: "ok", text: "Deleted tag v1 on origin." });

    await waitFor(() => expect(api.gitLog).toHaveBeenCalledTimes(3));
  });

  it("R6: a failed tag push shows git's message and leaves the local tag alone", async () => {
    vi.mocked(api.gitPushTag).mockRejectedValueOnce("error: failed to push some refs");
    const { result } = renderHook(() => useGit("app"));

    await act(async () => {
      await result.current.pushTag("v1");
    });

    expect(result.current.message).toEqual({ kind: "error", text: "error: failed to push some refs" });
  });
});

describe("useGit merge, checkout and changed-file actions", () => {
  it("R1: a clean merge goes through the core, is reported and reloads the lists", async () => {
    const { result } = renderHook(() => useGit("app"));

    let answer: MergeOutcome | null = null;
    await act(async () => {
      answer = await result.current.merge("feature");
    });

    expect(api.gitMerge).toHaveBeenCalledWith("app", "feature");
    expect(answer).toEqual({ status: "merged", message: "Merged feature into main." });
    expect(result.current.message).toEqual({ kind: "ok", text: "Merged feature into main." });
    await waitFor(() => expect(api.gitBranches).toHaveBeenCalled());
    expect(result.current.busy).toBeNull();
  });

  it("R1: a conflicted merge is shown as a failure, not as a clean success", async () => {
    vi.mocked(api.gitMerge).mockResolvedValueOnce({
      status: "conflicted",
      message: "Merging feature stopped with conflicts.",
    });
    const { result } = renderHook(() => useGit("app"));

    let answer: MergeOutcome | null = null;
    await act(async () => {
      answer = await result.current.merge("feature");
    });

    expect(answer).toEqual({ status: "conflicted", message: "Merging feature stopped with conflicts." });
    expect(result.current.message).toEqual({ kind: "error", text: "Merging feature stopped with conflicts." });
  });

  it("R9: a conflicted merge stays a failure and the changes reload so the conflict is visible", async () => {
    vi.mocked(api.gitMerge).mockResolvedValueOnce({
      status: "conflicted",
      message: "Merging feature stopped with conflicts.",
    });
    vi.mocked(api.gitChanges).mockResolvedValueOnce([
      { path: "a.txt", status: "U", staged: false, conflict: true },
    ]);
    const { result } = renderHook(() => useGit("app"));

    let answer: MergeOutcome | null = null;
    await act(async () => {
      answer = await result.current.merge("feature");
    });

    expect(answer).toEqual({ status: "conflicted", message: "Merging feature stopped with conflicts." });
    expect(result.current.message?.kind).toBe("error");
    await waitFor(() =>
      expect(result.current.changes).toEqual([
        { path: "a.txt", status: "U", staged: false, conflict: true },
      ]),
    );
  });

  it("R11: a merge git refuses surfaces git's own message and starts nothing else", async () => {
    const message =
      "error: Your local changes to the following files would be overwritten by merge:\n\ta.txt";
    vi.mocked(api.gitMerge).mockRejectedValueOnce(message);
    const { result } = renderHook(() => useGit("app"));

    let answer: MergeOutcome | null = { status: "merged", message: "stale" };
    await act(async () => {
      answer = await result.current.merge("feature");
    });

    expect(answer).toBeNull();
    expect(result.current.message).toEqual({ kind: "error", text: message });
    expect(result.current.busy).toBeNull();
    expect(api.gitChanges).not.toHaveBeenCalled();
    expect(api.gitLog).not.toHaveBeenCalled();
  });

  it("R1: checking out a commit goes through the core and reloads History", async () => {
    const { result } = renderHook(() => useGit("app"));

    let ok = false;
    await act(async () => {
      ok = await result.current.checkoutCommit("abc1234");
    });

    expect(ok).toBe(true);
    expect(api.gitCheckoutCommit).toHaveBeenCalledWith("app", "abc1234");
    await waitFor(() => expect(api.gitLog).toHaveBeenCalled());
  });

  it("R4: stage, unstage and discard each act on the one path and reload the changes", async () => {
    const { result } = renderHook(() => useGit("app"));

    await act(async () => {
      await result.current.stage("a.txt");
    });
    expect(api.gitStage).toHaveBeenCalledWith("app", "a.txt");

    await act(async () => {
      await result.current.unstage("a.txt");
    });
    expect(api.gitUnstage).toHaveBeenCalledWith("app", "a.txt");

    await act(async () => {
      await result.current.discard("a.txt");
    });
    expect(api.gitDiscard).toHaveBeenCalledWith("app", "a.txt");
    await waitFor(() => expect(api.gitChanges).toHaveBeenCalled());
  });

  it("R4: a refused discard shows git's message and starts nothing else", async () => {
    const refused = '"/secret.txt" is outside the repository, so it was refused.';
    vi.mocked(api.gitDiscard).mockRejectedValueOnce(refused);
    const { result } = renderHook(() => useGit("app"));

    let ok = true;
    await act(async () => {
      ok = await result.current.discard("../secret.txt");
    });

    expect(ok).toBe(false);
    expect(result.current.message).toEqual({ kind: "error", text: refused });
  });
});

// Existing behaviour this feature extends, pinned before it is changed: one git operation at a time
// and a workspace change wiping the panel's state (A2, USR-004).
describe("useGit one-operation guard and workspace reset (A2)", () => {
  it("A2: a second action is refused while one is running, so only one git operation starts", async () => {
    let release!: (v: MergeOutcome) => void;
    vi.mocked(api.gitMerge).mockReturnValueOnce(
      new Promise<MergeOutcome>((r) => {
        release = r;
      }),
    );
    const { result } = renderHook(() => useGit("app"));

    let pending!: Promise<MergeOutcome | null>;
    act(() => {
      pending = result.current.merge("feature");
    });
    await waitFor(() => expect(result.current.busy).toBe("Merge"));

    let staged = true;
    await act(async () => {
      staged = await result.current.stage("a.txt");
    });
    expect(staged).toBe(false);
    expect(api.gitStage).not.toHaveBeenCalled();

    await act(async () => {
      release({ status: "merged", message: "Merged." });
      await pending;
    });
    expect(result.current.busy).toBeNull();
  });

  it("A2: changing workspace clears the git state instead of carrying it to the next", async () => {
    const { result, rerender } = renderHook(({ id }: { id: string | null }) => useGit(id), {
      initialProps: { id: "a1" as string | null },
    });

    await act(async () => {
      await result.current.loadBranches();
      await result.current.loadChanges();
      await result.current.loadHistory();
    });
    expect(result.current.branches).not.toBeNull();
    expect(result.current.changes).not.toBeNull();
    expect(result.current.commits).not.toBeNull();

    rerender({ id: "a2" });

    expect(result.current.branches).toBeNull();
    expect(result.current.changes).toBeNull();
    expect(result.current.commits).toBeNull();
    expect(result.current.message).toBeNull();
  });
});

describe("useGit conflict proposals (R7)", () => {
  const conflicted: RepoInfo = {
    toplevel: "C:\\repo",
    branch: "main",
    detached: false,
    head: "abc1234",
    dirty: true,
    hasUpstream: true,
    ahead: 0,
    behind: 0,
    mergeInProgress: true,
  };
  const ready: ConflictProposal = {
    status: "ready",
    path: "a.txt",
    text: "resolved",
    rationale: "kept both",
    digest: "d1",
    message: null,
    nextSteps: null,
  };

  async function mounted() {
    vi.mocked(api.gitInfo).mockResolvedValue(conflicted);
    const rendered = renderHook(() => useGit("app"));
    await waitFor(() => expect(rendered.result.current.info?.toplevel).toBe("C:\\repo"));
    return rendered;
  }

  it("R7: asking for one conflicted file shows a loading state and sends only that path", async () => {
    let resolveProposal!: (p: ConflictProposal) => void;
    vi.mocked(api.hakiriProposeConflictResolution).mockReturnValueOnce(
      new Promise<ConflictProposal>((r) => {
        resolveProposal = r;
      }),
    );
    const { result } = await mounted();

    let pending!: Promise<GitProposal | null>;
    act(() => {
      pending = result.current.askProposal("a.txt");
    });
    await waitFor(() => expect(result.current.proposal?.status).toBe("asking"));
    expect(result.current.proposal?.path).toBe("a.txt");
    expect(api.hakiriProposeConflictResolution).toHaveBeenCalledWith(
      "C:\\repo",
      expect.any(String),
      "a.txt",
      false,
    );

    await act(async () => {
      resolveProposal(ready);
      await pending;
    });
    expect(result.current.proposal).toMatchObject({ status: "ready", path: "a.txt" });
  });

  it("R7: confirming a likely-secret proposal re-sends only that file with acceptSecrets=true", async () => {
    vi.mocked(api.hakiriProposeConflictResolution).mockResolvedValueOnce({
      status: "needsConfirmation",
      path: "a.txt",
      text: null,
      rationale: null,
      digest: null,
      message: "This file may contain secrets (environment file). Send it to Hakiri anyway?",
      nextSteps: null,
    });
    const { result } = await mounted();

    await act(async () => {
      await result.current.askProposal("a.txt");
    });
    expect(result.current.proposal?.status).toBe("needsConfirmation");

    await act(async () => {
      await result.current.askProposal("a.txt", true);
    });

    const calls = vi.mocked(api.hakiriProposeConflictResolution).mock.calls;
    expect(calls[calls.length - 1][2]).toBe("a.txt");
    expect(calls[calls.length - 1][3]).toBe(true);
  });

  it("R7: a proposal is shown and nothing is applied until the developer accepts", async () => {
    const { result } = await mounted();

    await act(async () => {
      await result.current.askProposal("a.txt");
    });

    expect(result.current.proposal).toMatchObject({
      status: "ready",
      text: "resolved",
      rationale: "kept both",
      digest: "d1",
    });
    expect(api.gitAcceptResolution).not.toHaveBeenCalled();
  });

  it("R7: accepting writes the edited text with the proposal digest and reloads the changes", async () => {
    const { result } = await mounted();
    await act(async () => {
      await result.current.askProposal("a.txt");
    });

    let answer: unknown = null;
    await act(async () => {
      answer = await result.current.acceptProposal("edited by hand");
    });

    expect(api.gitAcceptResolution).toHaveBeenCalledWith("app", "a.txt", "edited by hand", "d1", false);
    expect(answer).toEqual({ status: "applied", message: 'Wrote and staged the resolution for "a.txt".' });
    expect(result.current.proposal).toBeNull();
    await waitFor(() => expect(api.gitChanges).toHaveBeenCalled());
  });

  it("R7: a file that changed on disk keeps the proposal and accepts again with force", async () => {
    vi.mocked(api.gitAcceptResolution).mockResolvedValueOnce({
      status: "changed",
      message: '"a.txt" changed on disk since the proposal was made.',
    });
    const { result } = await mounted();
    await act(async () => {
      await result.current.askProposal("a.txt");
    });

    let answer: unknown = null;
    await act(async () => {
      answer = await result.current.acceptProposal("resolved", false);
    });

    expect(answer).toEqual({
      status: "changed",
      message: '"a.txt" changed on disk since the proposal was made.',
    });
    expect(result.current.proposal?.status).toBe("ready");
    expect(result.current.message).toEqual({
      kind: "error",
      text: '"a.txt" changed on disk since the proposal was made.',
    });
  });

  it("R7: a failed proposal shows its message, changes nothing and can be asked again", async () => {
    vi.mocked(api.hakiriProposeConflictResolution).mockRejectedValueOnce(
      "Hakiri was not found. Install it or set HAKIRI_BIN.",
    );
    const { result } = await mounted();

    await act(async () => {
      await result.current.askProposal("a.txt");
    });
    expect(result.current.proposal).toMatchObject({
      status: "failed",
      message: "Hakiri was not found. Install it or set HAKIRI_BIN.",
    });
    expect(api.gitAcceptResolution).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.askProposal("a.txt");
    });
    expect(result.current.proposal?.status).toBe("ready");
  });

  it("R7: dismissing a running request cancels it and keeps no proposal", async () => {
    let resolveProposal!: (p: ConflictProposal) => void;
    vi.mocked(api.hakiriProposeConflictResolution).mockReturnValueOnce(
      new Promise<ConflictProposal>((r) => {
        resolveProposal = r;
      }),
    );
    const { result } = await mounted();

    let pending!: Promise<GitProposal | null>;
    act(() => {
      pending = result.current.askProposal("a.txt");
    });
    await waitFor(() => expect(result.current.proposal?.status).toBe("asking"));

    act(() => {
      result.current.dismissProposal();
    });

    expect(api.hakiriCancelGenerate).toHaveBeenCalledWith(expect.any(String));
    expect(result.current.proposal).toBeNull();

    await act(async () => {
      resolveProposal(ready);
      await pending;
    });
    expect(result.current.proposal).toBeNull();
  });

  it("R7: cancelling a running request keeps the panel open with a cancelled status", async () => {
    let resolveProposal!: (p: ConflictProposal) => void;
    vi.mocked(api.hakiriProposeConflictResolution).mockReturnValueOnce(
      new Promise<ConflictProposal>((r) => {
        resolveProposal = r;
      }),
    );
    const { result } = await mounted();

    let pending!: Promise<GitProposal | null>;
    act(() => {
      pending = result.current.askProposal("a.txt");
    });
    await waitFor(() => expect(result.current.proposal?.status).toBe("asking"));

    act(() => {
      result.current.cancelProposal();
    });

    expect(api.hakiriCancelGenerate).toHaveBeenCalledWith(expect.any(String));
    expect(result.current.proposal?.status).toBe("cancelled");

    await act(async () => {
      resolveProposal(ready);
      await pending;
    });
    expect(result.current.proposal?.status).toBe("cancelled");
  });

  it("R7: one conflicted file can be read on request for display", async () => {
    const { result } = await mounted();

    let file: unknown = null;
    await act(async () => {
      file = await result.current.readConflictFile("a.txt");
    });

    expect(api.gitReadConflictFile).toHaveBeenCalledWith("app", "a.txt");
    expect(file).toEqual({ path: "a.txt", content: "<<<<<<<", digest: "d1" });
  });

  it("R7: the proposal is dropped when the merge ends", async () => {
    const { result } = await mounted();
    await act(async () => {
      await result.current.askProposal("a.txt");
    });
    expect(result.current.proposal?.status).toBe("ready");

    vi.mocked(api.gitInfo).mockResolvedValue({ ...conflicted, mergeInProgress: false });
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.proposal).toBeNull();
  });

  it("R7: a workspace change clears the open proposal", async () => {
    vi.mocked(api.gitInfo).mockResolvedValue(conflicted);
    const { result, rerender } = renderHook(({ id }: { id: string | null }) => useGit(id), {
      initialProps: { id: "app" as string | null },
    });
    await waitFor(() => expect(result.current.info?.toplevel).toBe("C:\\repo"));
    await act(async () => {
      await result.current.askProposal("a.txt");
    });
    expect(result.current.proposal?.status).toBe("ready");

    rerender({ id: "other" });

    expect(result.current.proposal).toBeNull();
  });
});
