import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BranchDelete } from "./git";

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
