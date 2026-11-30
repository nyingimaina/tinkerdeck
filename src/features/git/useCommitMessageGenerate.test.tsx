import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CommitMessageSuggestion } from "../../api/tauri";

const { api } = vi.hoisted(() => ({
  api: {
    hakiriGenerateCommitMessage: vi.fn(),
    hakiriCancelGenerate: vi.fn(),
  },
}));
vi.mock("../../api/tauri", () => ({ api, errorText: (e: unknown) => String(e) }));

import { useCommitMessageGenerate } from "./useCommitMessageGenerate";

const ready = (text: string): CommitMessageSuggestion => ({
  status: "ready",
  text,
  message: null,
  nextSteps: null,
  files: [],
});
const secret = (): CommitMessageSuggestion => ({
  status: "needsConfirmation",
  text: null,
  message: "These changes look like they may contain secrets.",
  nextSteps: null,
  files: [".env"],
});

beforeEach(() => {
  api.hakiriGenerateCommitMessage.mockReset();
  api.hakiriCancelGenerate.mockReset();
  api.hakiriCancelGenerate.mockResolvedValue(undefined);
});

describe("useCommitMessageGenerate", () => {
  it("R1 stores a ready suggestion and forwards the repo, selection and acceptSecrets=false", async () => {
    api.hakiriGenerateCommitMessage.mockResolvedValue(ready("feat: proposed"));
    const { result } = renderHook(() => useCommitMessageGenerate({ repoPath: "C:\\r", active: true }));

    let outcome: CommitMessageSuggestion | null = null;
    await act(async () => {
      outcome = await result.current.run(["src/a.ts", "new file.txt"]);
    });

    expect(outcome).toMatchObject({ status: "ready", text: "feat: proposed" });
    expect(result.current.status).toBe("ready");
    expect(result.current.text).toBe("feat: proposed");
    expect(result.current.pending).toBe(false);

    const [repo, id, paths, accept] = api.hakiriGenerateCommitMessage.mock.calls[0];
    expect(repo).toBe("C:\\r");
    expect(typeof id).toBe("string");
    expect(id.length).toBeGreaterThan(0);
    expect(paths).toEqual(["src/a.ts", "new file.txt"]);
    expect(accept).toBe(false);
  });

  it("A1 confirm re-sends the same selection with acceptSecrets=true", async () => {
    api.hakiriGenerateCommitMessage
      .mockResolvedValueOnce(secret())
      .mockResolvedValueOnce(ready("feat: sent anyway"));
    const { result } = renderHook(() => useCommitMessageGenerate({ repoPath: "C:\\r", active: true }));

    await act(async () => {
      await result.current.run(["config.env"]);
    });
    expect(result.current.status).toBe("needsConfirmation");
    expect(result.current.files).toEqual([".env"]);

    await act(async () => {
      await result.current.confirm();
    });
    expect(result.current.text).toBe("feat: sent anyway");
    expect(api.hakiriGenerateCommitMessage.mock.calls[1][3]).toBe(true);
    expect(api.hakiriGenerateCommitMessage.mock.calls[1][2]).toEqual(["config.env"]);
  });

  it("R4 turns a rejected generation into a visible failed message", async () => {
    api.hakiriGenerateCommitMessage.mockRejectedValue("the sidecar died");
    const { result } = renderHook(() => useCommitMessageGenerate({ repoPath: "C:\\r", active: true }));

    await act(async () => {
      await result.current.run(["a.txt"]);
    });

    expect(result.current.status).toBe("failed");
    expect(result.current.message).toBe("the sidecar died");
    expect(result.current.text).toBeNull();
  });

  it("R1 does not start a request when no repository is known", async () => {
    const { result } = renderHook(() => useCommitMessageGenerate({ repoPath: null, active: true }));

    await act(async () => {
      await result.current.run(["a.txt"]);
    });

    expect(api.hakiriGenerateCommitMessage).not.toHaveBeenCalled();
    expect(result.current.status).toBe("failed");
    expect(result.current.message).toMatch(/not a git repository/i);
  });

  it("A4 cancels an in-flight request when the drawer hides and ignores its late reply", async () => {
    let resolve!: (s: CommitMessageSuggestion) => void;
    api.hakiriGenerateCommitMessage.mockReturnValue(
      new Promise<CommitMessageSuggestion>((r) => {
        resolve = r;
      }),
    );
    const { result, rerender } = renderHook(
      ({ active }: { active: boolean }) => useCommitMessageGenerate({ repoPath: "C:\\r", active }),
      { initialProps: { active: true } },
    );

    let pending!: Promise<CommitMessageSuggestion | null>;
    act(() => {
      pending = result.current.run(["a.txt"]);
    });
    const id = api.hakiriGenerateCommitMessage.mock.calls[0][1];

    rerender({ active: false });
    await waitFor(() => expect(api.hakiriCancelGenerate).toHaveBeenCalledWith(id));

    await act(async () => {
      resolve(ready("too late"));
      await pending;
    });
    expect(result.current.text).toBeNull();
    expect(result.current.status).toBe("idle");
  });

  it("A4 cancels when the repository changes and again on unmount", async () => {
    api.hakiriGenerateCommitMessage.mockReturnValue(new Promise<CommitMessageSuggestion>(() => {}));
    const { result, rerender, unmount } = renderHook(
      ({ repoPath }: { repoPath: string }) => useCommitMessageGenerate({ repoPath, active: true }),
      { initialProps: { repoPath: "C:\\r1" } },
    );

    act(() => {
      result.current.run(["a.txt"]);
    });
    const first = api.hakiriGenerateCommitMessage.mock.calls[0][1];
    rerender({ repoPath: "C:\\r2" });
    await waitFor(() => expect(api.hakiriCancelGenerate).toHaveBeenCalledWith(first));

    act(() => {
      result.current.run(["b.txt"]);
    });
    const second = api.hakiriGenerateCommitMessage.mock.calls[1][1];
    unmount();
    await waitFor(() => expect(api.hakiriCancelGenerate).toHaveBeenCalledWith(second));
  });
});
