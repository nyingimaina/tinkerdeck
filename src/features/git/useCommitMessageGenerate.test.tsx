import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CommitMessageSuggestion } from "../../api/tauri";

const { api } = vi.hoisted(() => ({
  api: {
    hakiriGenerateCommitMessage: vi.fn(),
    hakiriCancelGenerate: vi.fn(),
    hakiriStatus: vi.fn(),
    hakiriModels: vi.fn(),
    setHakiriCommitMessageModel: vi.fn(),
    setHakiriCommitMessageSelection: vi.fn(),
  },
}));
vi.mock("../../api/tauri", () => ({ api, errorText: (e: unknown) => String(e) }));
const progress = vi.hoisted(() => ({ say: (_done: number, _total: number) => {} }));
vi.mock("../../api/tasks", () => ({
  withTaskProgress: (_id: string, onProgress: (done: number, total: number) => void, run: () => unknown) => {
    progress.say = onProgress;
    return run();
  },
}));

import { taskRegistry } from "../../shared/tasks/taskRegistry";
import { resetCommitRuns } from "./commitRuns";
import { useCommitMessageGenerate } from "./useCommitMessageGenerate";

const ready = (text: string): CommitMessageSuggestion => ({
  status: "ready",
  text,
  message: null,
  nextSteps: null,
  files: [],
  note: null,
});
const secret = (): CommitMessageSuggestion => ({
  status: "needsConfirmation",
  text: null,
  message: "These changes look like they may contain secrets.",
  nextSteps: null,
  files: [".env"],
  note: null,
});

beforeEach(() => {
  resetCommitRuns();
  taskRegistry.reset();
  api.hakiriGenerateCommitMessage.mockReset();
  api.hakiriCancelGenerate.mockReset();
  api.hakiriCancelGenerate.mockResolvedValue(undefined);
  api.hakiriStatus.mockReset();
  api.hakiriStatus.mockResolvedValue({ available: false, commitMessageModel: null });
  api.hakiriModels.mockReset();
  api.hakiriModels.mockResolvedValue({ listed: false, tools: [] });
  api.setHakiriCommitMessageModel.mockReset();
  api.setHakiriCommitMessageModel.mockResolvedValue(undefined);
  api.setHakiriCommitMessageSelection.mockReset();
  api.setHakiriCommitMessageSelection.mockResolvedValue(undefined);
});

describe("useCommitMessageGenerate", () => {
  it("R1 stores a ready suggestion and forwards the repo, selection and acceptSecrets=false", async () => {
    api.hakiriGenerateCommitMessage.mockResolvedValue(ready("feat: proposed"));
    const { result } = renderHook(() => useCommitMessageGenerate({ repoPath: "C:\\r" }));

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
    const { result } = renderHook(() => useCommitMessageGenerate({ repoPath: "C:\\r" }));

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
    const { result } = renderHook(() => useCommitMessageGenerate({ repoPath: "C:\\r" }));

    await act(async () => {
      await result.current.run(["a.txt"]);
    });

    expect(result.current.status).toBe("failed");
    expect(result.current.message).toBe("the sidecar died");
    expect(result.current.text).toBeNull();
  });

  it("R1 does not start a request when no repository is known", async () => {
    const { result } = renderHook(() => useCommitMessageGenerate({ repoPath: null }));

    await act(async () => {
      await result.current.run(["a.txt"]);
    });

    expect(api.hakiriGenerateCommitMessage).not.toHaveBeenCalled();
    expect(result.current.status).toBe("failed");
    expect(result.current.message).toMatch(/not a git repository/i);
  });

  const deferred = () => {
    let resolve!: (s: CommitMessageSuggestion) => void;
    api.hakiriGenerateCommitMessage.mockReturnValueOnce(
      new Promise<CommitMessageSuggestion>((r) => {
        resolve = r;
      }),
    );
    return (s: CommitMessageSuggestion) => resolve(s);
  };
  const inRepo = () =>
    renderHook(({ repoPath }: { repoPath: string }) => useCommitMessageGenerate({ repoPath, workspaceId: "w1" }), {
      initialProps: { repoPath: "C:\\r1" },
    });

  it("A4 leaving the screen stops nothing, and each repository sees only its own run", async () => {
    const finish = deferred();
    const first = inRepo();
    let pending!: Promise<CommitMessageSuggestion | null>;
    act(() => {
      pending = first.result.current.run(["a.txt"]);
    });
    first.rerender({ repoPath: "C:\\r2" });
    expect(first.result.current.status).toBe("idle");
    first.unmount();
    expect(api.hakiriCancelGenerate).not.toHaveBeenCalled();

    const back = inRepo();
    expect(back.result.current.pending).toBe(true);
    await act(async () => {
      finish(ready("feat: waited"));
      await pending;
    });
    expect(back.result.current.offer).toBe("feat: waited");
  });

  it("R13/R14 a second press starts one run, on the task strip with its batch step", async () => {
    const finish = deferred();
    const { result } = inRepo();
    let pending!: Promise<CommitMessageSuggestion | null>;
    let second: CommitMessageSuggestion | null = ready("x");
    await act(async () => {
      pending = result.current.run(["a.txt"]);
      second = await result.current.run(["a.txt"]);
    });
    expect(second).toBeNull();
    expect(api.hakiriGenerateCommitMessage).toHaveBeenCalledTimes(1);
    act(() => progress.say(1, 3));
    expect(taskRegistry.getSnapshot()[0]).toMatchObject({
      key: "commit-message:C:\\r1",
      workspaceId: "w1",
      step: { done: 1, total: 3 },
    });
    await act(async () => {
      finish({ ...ready("feat: x"), note: "may miss part of the change" });
      await pending;
    });
    expect(result.current.note).toBe("may miss part of the change");
  });

  it("R14 Stop cancels the request and leaves no message, even if the answer still arrives", async () => {
    const finish = deferred();
    const { result } = inRepo();
    let pending!: Promise<CommitMessageSuggestion | null>;
    act(() => {
      pending = result.current.run(["a.txt"]);
    });
    act(() => taskRegistry.getSnapshot()[0].cancel?.());
    expect(api.hakiriCancelGenerate).toHaveBeenCalledWith(api.hakiriGenerateCommitMessage.mock.calls[0][1]);
    await act(async () => {
      finish(ready("too late"));
      await pending;
    });
    expect(result.current.status).toBe("cancelled");
    expect(result.current.offer).toBeNull();
  });

  it("R9 reports availability without listing models when Hakiri cannot be found", async () => {
    api.hakiriStatus.mockResolvedValue({ available: false, commitMessageModel: null });
    const { result } = renderHook(() => useCommitMessageGenerate({ repoPath: "C:\\r" }));

    await waitFor(() => expect(result.current.available).toBe(false));
    expect(api.hakiriModels).not.toHaveBeenCalled();
  });

  it("R9 and R10 list the reported models once and expose the saved model", async () => {
    api.hakiriStatus.mockResolvedValue({ available: true, commitMessageModel: "claude-3-5-sonnet" });
    api.hakiriModels.mockResolvedValue({
      listed: true,
      tools: [
        { id: "claude", title: "Claude", found: true, ready: true, listsModels: true, models: ["claude-3-5-sonnet", "claude-3-opus"], error: null },
        { id: "codex", title: "Codex", found: true, ready: false, listsModels: true, models: ["gpt-5"], error: null },
      ],
    });
    const { result, rerender } = renderHook(() => useCommitMessageGenerate({ repoPath: "C:\\r" }));

    await waitFor(() => expect(result.current.modelsLoaded).toBe(true));
    expect(result.current.available).toBe(true);
    expect(result.current.model).toBe("claude-3-5-sonnet");
    expect(result.current.listed).toBe(true);
    expect(result.current.models.map((tool) => tool.id)).toEqual(["claude", "codex"]);

    // Re-rendering keeps the listing instead of running the command again.
    rerender();
    expect(api.hakiriModels).toHaveBeenCalledTimes(1);
  });

  it("R10 saves a trimmed model identifier and clears a blank choice to null", async () => {
    const { result } = renderHook(() => useCommitMessageGenerate({ repoPath: "C:\\r" }));

    await act(async () => {
      await result.current.chooseSelection("claude", "  gpt-5  ");
    });
    expect(api.setHakiriCommitMessageSelection).toHaveBeenLastCalledWith("claude", "gpt-5");
    expect(result.current.model).toBe("gpt-5");
    expect(result.current.tool).toBe("claude");
    expect(result.current.savingModel).toBe(false);

    await act(async () => {
      await result.current.chooseSelection("claude", "   ");
    });
    expect(api.setHakiriCommitMessageSelection).toHaveBeenLastCalledWith(null, null);
    expect(result.current.model).toBeNull();
    expect(result.current.tool).toBeNull();
  });

  it("R5 saves a typed model with no known tool as a null tool", async () => {
    const { result } = renderHook(() => useCommitMessageGenerate({ repoPath: "C:\\r" }));

    await act(async () => {
      await result.current.chooseSelection(null, "  my-model  ");
    });

    expect(api.setHakiriCommitMessageSelection).toHaveBeenLastCalledWith(null, "my-model");
    expect(result.current.model).toBe("my-model");
    expect(result.current.tool).toBeNull();
  });

  it("R10 a failed save keeps the previous model and shows the error without blocking generation", async () => {
    api.hakiriStatus.mockResolvedValue({ available: true, commitMessageModel: "gpt-5", commitMessageTool: "codex" });
    api.setHakiriCommitMessageSelection.mockRejectedValue("could not save");
    const { result } = renderHook(() => useCommitMessageGenerate({ repoPath: "C:\\r" }));

    await waitFor(() => expect(result.current.model).toBe("gpt-5"));
    await act(async () => {
      await result.current.chooseSelection("codex", "gpt-6");
    });

    expect(result.current.model).toBe("gpt-5");
    expect(result.current.tool).toBe("codex");
    expect(result.current.modelError).toBe("could not save");
    expect(result.current.savingModel).toBe(false);
  });

  it("A1 a failed model listing is not a generation failure and offers the typed fallback", async () => {
    api.hakiriStatus.mockResolvedValue({ available: true, commitMessageModel: null });
    api.hakiriModels.mockResolvedValue({ listed: false, tools: [] });
    api.hakiriGenerateCommitMessage.mockResolvedValue(ready("feat: still works"));
    const { result } = renderHook(() => useCommitMessageGenerate({ repoPath: "C:\\r" }));

    await waitFor(() => expect(result.current.modelsLoaded).toBe(true));
    expect(result.current.listed).toBe(false);

    await act(async () => {
      await result.current.run(["a.txt"]);
    });
    expect(result.current.status).toBe("ready");
    expect(result.current.text).toBe("feat: still works");
  });

  it("A1 a status check that fails hides the controls but leaves generation usable", async () => {
    api.hakiriStatus.mockRejectedValue("ipc down");
    api.hakiriGenerateCommitMessage.mockResolvedValue(ready("feat: fallback"));
    const { result } = renderHook(() => useCommitMessageGenerate({ repoPath: "C:\\r" }));

    await waitFor(() => expect(result.current.available).toBe(false));
    await act(async () => {
      await result.current.run(["a.txt"]);
    });
    expect(result.current.status).toBe("ready");
  });
});
