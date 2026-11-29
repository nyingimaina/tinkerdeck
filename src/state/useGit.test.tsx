import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BranchDelete } from "./git";

vi.mock("../api/tauri", () => ({
  api: {
    gitInfo: vi.fn(async () => null),
    gitChanges: vi.fn(async () => []),
    gitLog: vi.fn(async () => []),
    gitBranches: vi.fn(async () => ({ current: "main", local: ["main"], remote: [] })),
    gitCreateBranch: vi.fn(async () => undefined),
    gitRenameBranch: vi.fn(async () => undefined),
    gitDeleteBranch: vi.fn(async () => ({ status: "deleted" })),
    gitCreateTag: vi.fn(async () => undefined),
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
  vi.mocked(api.gitCreateBranch).mockResolvedValue(undefined);
  vi.mocked(api.gitRenameBranch).mockResolvedValue(undefined);
  vi.mocked(api.gitDeleteBranch).mockResolvedValue({ status: "deleted" });
  vi.mocked(api.gitCreateTag).mockResolvedValue(undefined);
});

describe("useGit branch and tag actions", () => {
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
});
