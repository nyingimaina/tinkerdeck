import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CommitMessageSuggestion } from "../../api/tauri";
import type { FileChange } from "../../state/git";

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
vi.mock("../../api/tasks", () => ({
  withTaskProgress: (_id: string, _on: unknown, run: () => unknown) => run(),
}));

import { taskRegistry } from "../../shared/tasks/taskRegistry";
import { resetCommitRuns } from "./commitRuns";
import { ChangesView } from "./ChangesView";

const files: FileChange[] = [
  { path: "src/a.ts", status: "M", staged: false, conflict: false },
  { path: "new file.txt", status: "?", staged: false, conflict: false },
  { path: "gone.txt", status: "D", staged: true, conflict: false },
];

const suggestion = (over: Partial<CommitMessageSuggestion>): CommitMessageSuggestion => ({
  status: "ready",
  text: null,
  message: null,
  nextSteps: null,
  files: [],
  note: null,
  ...over,
});

const renderView = (onCommit = vi.fn(async () => true)) =>
  render(<ChangesView files={files} busy={false} onCommit={onCommit} repoPath={"C:\\r"} />);

beforeEach(() => {
  resetCommitRuns();
  taskRegistry.reset();
  api.hakiriGenerateCommitMessage.mockReset();
  api.hakiriCancelGenerate.mockReset();
  api.hakiriCancelGenerate.mockResolvedValue(undefined);
  api.hakiriStatus.mockReset();
  api.hakiriStatus.mockResolvedValue({ available: true, commitMessageModel: null });
  api.hakiriModels.mockReset();
  api.hakiriModels.mockResolvedValue({ listed: false, tools: [] });
  api.setHakiriCommitMessageModel.mockReset();
  api.setHakiriCommitMessageModel.mockResolvedValue(undefined);
  api.setHakiriCommitMessageSelection.mockReset();
  api.setHakiriCommitMessageSelection.mockResolvedValue(undefined);
});

describe("ChangesView characterization (A5)", () => {
  it("A3/A5 keeps the default selection, toggling, commit rule and exact committed text", async () => {
    const onCommit = vi.fn(async () => true);
    renderView(onCommit);

    expect(screen.getByText("3 of 3 selected")).toBeInTheDocument();
    const commit = screen.getByRole("button", { name: "Commit 3 files" });
    expect(commit).toBeDisabled();
    expect(screen.getByText("Write a commit message.")).toBeInTheDocument();

    await userEvent.click(screen.getByLabelText("new file.txt"));
    expect(screen.getByText("2 of 3 selected")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Commit message"), "fix: things");
    await userEvent.click(screen.getByRole("button", { name: "Commit 2 files" }));

    expect(onCommit).toHaveBeenCalledWith(["src/a.ts", "gone.txt"], "fix: things");
  });
});

describe("ChangesView Generate", () => {
  it("R1 fills the box with the proposed message for the selected files and keeps it editable", async () => {
    api.hakiriGenerateCommitMessage.mockResolvedValue(suggestion({ text: "feat: proposed" }));
    renderView();
    await screen.findByRole("button", { name: "Generate" });

    await userEvent.click(screen.getByRole("button", { name: "Generate" }));

    const box = screen.getByLabelText("Commit message");
    await waitFor(() => expect(box).toHaveValue("feat: proposed"));
    expect(api.hakiriGenerateCommitMessage).toHaveBeenCalledWith(
      "C:\\r",
      expect.any(String),
      ["src/a.ts", "new file.txt", "gone.txt"],
      false,
    );

    await userEvent.clear(box);
    await userEvent.type(box, "feat: edited by hand");
    expect(box).toHaveValue("feat: edited by hand");
  });

  it("R6/R1 a failed generation leaves existing text intact and shows the error", async () => {
    api.hakiriGenerateCommitMessage.mockResolvedValue(
      suggestion({ status: "failed", message: "Hakiri exited before replying." }),
    );
    renderView();
    await screen.findByRole("button", { name: "Generate" });
    const box = screen.getByLabelText("Commit message");
    await userEvent.type(box, "keep me");

    await userEvent.click(screen.getByRole("button", { name: "Generate" }));

    await waitFor(() => expect(screen.getByText("Hakiri exited before replying.")).toBeInTheDocument());
    expect(box).toHaveValue("keep me");
  });

  it("R1 a selection with nothing to describe leaves the box unchanged", async () => {
    api.hakiriGenerateCommitMessage.mockResolvedValue(
      suggestion({ status: "noChanges", message: "There is nothing to describe in the selected files." }),
    );
    renderView();
    await screen.findByRole("button", { name: "Generate" });
    const box = screen.getByLabelText("Commit message");
    await userEvent.type(box, "draft");

    await userEvent.click(screen.getByText(/3 of 3 selected/));
    await userEvent.click(screen.getByRole("button", { name: "Generate" }));

    await waitFor(() =>
      expect(screen.getByText("There is nothing to describe in the selected files.")).toBeInTheDocument(),
    );
    expect(box).toHaveValue("draft");
  });

  it("R4/R9 shows readiness details and nextSteps instead of putting them in the box", async () => {
    api.hakiriGenerateCommitMessage.mockResolvedValue(
      suggestion({
        status: "notReady",
        message: "Hakiri is not ready.",
        nextSteps: "Install an AI tool and sign in, then try Generate again.",
      }),
    );
    renderView();
    await screen.findByRole("button", { name: "Generate" });
    const box = screen.getByLabelText("Commit message");

    await userEvent.click(screen.getByRole("button", { name: "Generate" }));

    await waitFor(() =>
      expect(
        screen.getByText("Install an AI tool and sign in, then try Generate again."),
      ).toBeInTheDocument(),
    );
    expect(screen.getByText("Hakiri is not ready.")).toBeInTheDocument();
    expect(box).toHaveValue("");
  });

  it("R7/A1 Cancel on the secret warning sends nothing and leaves the box unchanged", async () => {
    api.hakiriGenerateCommitMessage.mockResolvedValue(
      suggestion({
        status: "needsConfirmation",
        message: "These changes look like they may contain secrets.",
        files: [".env"],
      }),
    );
    renderView();
    await screen.findByRole("button", { name: "Generate" });
    const box = screen.getByLabelText("Commit message");
    await userEvent.type(box, "typed first");

    await userEvent.click(screen.getByRole("button", { name: "Generate" }));
    await waitFor(() => expect(screen.getByText(".env")).toBeInTheDocument());
    expect(api.hakiriGenerateCommitMessage).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByText("These changes look like they may contain secrets.")).not.toBeInTheDocument();
    expect(api.hakiriGenerateCommitMessage).toHaveBeenCalledTimes(1);
    expect(box).toHaveValue("typed first");
  });

  it("R7/A1 Send anyway re-sends with acceptSecrets=true and fills the box", async () => {
    api.hakiriGenerateCommitMessage
      .mockResolvedValueOnce(
        suggestion({
          status: "needsConfirmation",
          message: "These changes look like they may contain secrets.",
          files: [".env"],
        }),
      )
      .mockResolvedValueOnce(suggestion({ text: "feat: sent anyway" }));
    renderView();
    await screen.findByRole("button", { name: "Generate" });

    await userEvent.click(screen.getByRole("button", { name: "Generate" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Send anyway" })).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "Send anyway" }));

    await waitFor(() => expect(screen.getByLabelText("Commit message")).toHaveValue("feat: sent anyway"));
    expect(api.hakiriGenerateCommitMessage).toHaveBeenCalledTimes(2);
    expect(api.hakiriGenerateCommitMessage.mock.calls[1][3]).toBe(true);
  });

  it("R7 names every flagged file while the warning never repeats secret values", async () => {
    api.hakiriGenerateCommitMessage.mockResolvedValue(
      suggestion({
        status: "needsConfirmation",
        message: "These changes look like they may contain secrets (.env, key files, id_rsa).",
        files: [".env", "deploy/key.pem", "config/id_rsa"],
      }),
    );
    renderView();
    await screen.findByRole("button", { name: "Generate" });

    await userEvent.click(screen.getByRole("button", { name: "Generate" }));

    await waitFor(() => expect(screen.getByText("deploy/key.pem")).toBeInTheDocument());
    expect(screen.getByText(".env")).toBeInTheDocument();
    expect(screen.getByText("config/id_rsa")).toBeInTheDocument();
    expect(screen.queryByText(/sk-live-|BEGIN [A-Z ]*PRIVATE KEY/)).not.toBeInTheDocument();
    expect(api.hakiriGenerateCommitMessage).toHaveBeenCalledTimes(1);
  });

  it("R7/REV-2 Send anyway re-sends the screened selection after the developer changes it", async () => {
    api.hakiriGenerateCommitMessage
      .mockResolvedValueOnce(
        suggestion({
          status: "needsConfirmation",
          message: "These changes look like they may contain secrets.",
          files: [".env"],
        }),
      )
      .mockResolvedValueOnce(suggestion({ text: "feat: sent anyway" }));
    renderView();
    await screen.findByRole("button", { name: "Generate" });

    await userEvent.click(screen.getByRole("button", { name: "Generate" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Send anyway" })).toBeInTheDocument());

    // Change the live selection while the warning is still on screen.
    await userEvent.click(screen.getByLabelText("new file.txt"));
    expect(screen.getByText("2 of 3 selected")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Send anyway" }));

    await waitFor(() => expect(api.hakiriGenerateCommitMessage).toHaveBeenCalledTimes(2));
    expect(api.hakiriGenerateCommitMessage.mock.calls[1][2]).toEqual([
      "src/a.ts",
      "new file.txt",
      "gone.txt",
    ]);
    expect(api.hakiriGenerateCommitMessage.mock.calls[1][3]).toBe(true);
  });

  it("A5 a second activation while pending sends only one request", async () => {
    let resolve!: (s: CommitMessageSuggestion) => void;
    api.hakiriGenerateCommitMessage.mockReturnValue(
      new Promise<CommitMessageSuggestion>((r) => {
        resolve = r;
      }),
    );
    renderView();
    await screen.findByRole("button", { name: "Generate" });
    const generate = screen.getByRole("button", { name: "Generate" });

    await userEvent.click(generate);
    await userEvent.click(generate);
    expect(api.hakiriGenerateCommitMessage).toHaveBeenCalledTimes(1);

    resolve(suggestion({ text: "feat: one" }));
    await waitFor(() => expect(screen.getByLabelText("Commit message")).toHaveValue("feat: one"));
  });

  it("R2 commits the generated message exactly as the developer leaves it", async () => {
    const onCommit = vi.fn(async () => true);
    api.hakiriGenerateCommitMessage.mockResolvedValue(suggestion({ text: "feat: generated" }));
    renderView(onCommit);
    await screen.findByRole("button", { name: "Generate" });

    await userEvent.click(screen.getByRole("button", { name: "Generate" }));
    const box = screen.getByLabelText("Commit message");
    await waitFor(() => expect(box).toHaveValue("feat: generated"));

    await userEvent.clear(box);
    await userEvent.type(box, "feat: edited{enter}{enter}Body paragraph.");
    await userEvent.click(screen.getByRole("button", { name: "Commit 3 files" }));

    expect(onCommit).toHaveBeenCalledWith(
      ["src/a.ts", "new file.txt", "gone.txt"],
      "feat: edited\n\nBody paragraph.",
    );
  });

  it("R2 clearing a generated message to whitespace is still refused", async () => {
    api.hakiriGenerateCommitMessage.mockResolvedValue(suggestion({ text: "feat: generated" }));
    renderView();
    await screen.findByRole("button", { name: "Generate" });

    await userEvent.click(screen.getByRole("button", { name: "Generate" }));
    const box = screen.getByLabelText("Commit message");
    await waitFor(() => expect(box).toHaveValue("feat: generated"));

    await userEvent.clear(box);
    await userEvent.type(box, "   ");

    expect(screen.getByText("Write a commit message.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Commit 3 files" })).toBeDisabled();
  });
});

describe("ChangesView waiting for a message (A1, R13, A4)", () => {
  const pendingRequest = () => {
    let resolve!: (s: CommitMessageSuggestion) => void;
    api.hakiriGenerateCommitMessage.mockReturnValueOnce(
      new Promise<CommitMessageSuggestion>((r) => {
        resolve = r;
      }),
    );
    return (s: CommitMessageSuggestion) => act(async () => resolve(s));
  };
  const generate = async () => userEvent.click(await screen.findByRole("button", { name: "Generate" }));
  const box = () => screen.getByLabelText("Commit message");

  it("A1/R13 keeps words typed while waiting and offers the suggestion behind a button", async () => {
    const finish = pendingRequest();
    renderView();
    await generate();
    await userEvent.type(box(), "my own words");
    await finish(suggestion({ text: "feat: theirs", note: "file big.txt was only partly seen" }));

    expect(box()).toHaveValue("my own words");
    expect(screen.getByRole("note")).toHaveTextContent("file big.txt was only partly seen");
    await userEvent.click(screen.getByRole("button", { name: "Use suggested message" }));
    expect(box()).toHaveValue("feat: theirs");
    expect(screen.queryByRole("button", { name: "Use suggested message" })).not.toBeInTheDocument();
  });

  it("A1 keeps a held suggestion reachable after the box is emptied to make room for it", async () => {
    const finish = pendingRequest();
    renderView();
    await generate();
    await userEvent.type(box(), "my own words");
    await finish(suggestion({ text: "feat: theirs" }));
    await userEvent.clear(box());

    expect(box()).toHaveValue("");
    await userEvent.click(screen.getByRole("button", { name: "Use suggested message" }));
    expect(box()).toHaveValue("feat: theirs");
  });

  it("A1 fills a box left as it was when Generate was pressed, as before", async () => {
    const finish = pendingRequest();
    renderView();
    await screen.findByRole("button", { name: "Generate" });
    await userEvent.type(box(), "old draft");
    await generate();
    await finish(suggestion({ text: "feat: new" }));

    expect(box()).toHaveValue("feat: new");
  });

  it("A4 a message finished while the view was away fills the box on return", async () => {
    const finish = pendingRequest();
    const first = renderView();
    await generate();
    first.unmount();
    await finish(suggestion({ text: "feat: while away" }));
    expect(api.hakiriCancelGenerate).not.toHaveBeenCalled();

    renderView();
    await waitFor(() => expect(box()).toHaveValue("feat: while away"));
  });

  it("A1/A4 words typed while waiting survive leaving the view and are not replaced on return", async () => {
    const finish = pendingRequest();
    const first = renderView();
    await generate();
    await userEvent.type(box(), "my own words");
    first.unmount();
    await finish(suggestion({ text: "feat: theirs" }));

    // A returning drawer learns its repository only after it has mounted.
    const view = (repoPath: string | null) => (
      <ChangesView files={files} busy={false} onCommit={async () => true} repoPath={repoPath} />
    );
    const second = render(view(null));
    second.rerender(view("C:\\r"));

    expect(box()).toHaveValue("my own words");
    await userEvent.click(screen.getByRole("button", { name: "Use suggested message" }));
    expect(box()).toHaveValue("feat: theirs");
  });

  it("R13 a commit drops a suggestion still on its way", async () => {
    const finish = pendingRequest();
    renderView();
    await generate();
    await userEvent.type(box(), "fix: mine");
    await userEvent.click(screen.getByRole("button", { name: "Commit 3 files" }));
    // Still running (only Stop ends it), so a second press cannot silently do nothing.
    expect(screen.getByRole("button", { name: "Generating…" })).toBeDisabled();
    await finish(suggestion({ text: "feat: stale" }));

    expect(screen.getByRole("button", { name: "Generate" })).toBeEnabled();
    expect(box()).toHaveValue("");
    expect(screen.queryByRole("button", { name: "Use suggested message" })).not.toBeInTheDocument();
  });
});

describe("ChangesView Hakiri controls (R6, R9, R10)", () => {
  it("R9 hides Generate and the picker when no hakiri is found but leaves manual commit usable", async () => {
    api.hakiriStatus.mockResolvedValue({ available: false, commitMessageModel: null });
    const onCommit = vi.fn(async () => true);
    renderView(onCommit);
    await waitFor(() => expect(api.hakiriStatus).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.queryByRole("button", { name: "Generate" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Hakiri model")).not.toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Commit message"), "fix: manual");
    await userEvent.click(screen.getByRole("button", { name: "Commit 3 files" }));
    expect(onCommit).toHaveBeenCalledWith(["src/a.ts", "new file.txt", "gone.txt"], "fix: manual");
  });

  it("R9 shows Generate and the picker beside the box when hakiri is available", async () => {
    renderView();
    await screen.findByRole("button", { name: "Generate" });
    expect(screen.getByLabelText("Hakiri model")).toBeInTheDocument();
  });

  it("R5 groups the reported models by tool and saves the picked tool with its model", async () => {
    api.hakiriModels.mockResolvedValue({
      listed: true,
      tools: [
        { id: "claude", title: "Claude", found: true, ready: true, listsModels: true, models: ["sonnet", "opus"], error: null },
        { id: "codex", title: "Codex", found: true, ready: false, listsModels: true, models: ["gpt-5"], error: null },
      ],
    });
    renderView();
    const select = await screen.findByLabelText("Hakiri model");
    await waitFor(() => expect(screen.getByRole("option", { name: "gpt-5" })).toBeInTheDocument());

    expect(screen.getAllByRole("group").map((group) => group.getAttribute("label"))).toEqual([
      "Claude",
      "Codex",
    ]);

    await userEvent.selectOptions(select, "opus");
    await waitFor(() => expect(api.setHakiriCommitMessageSelection).toHaveBeenCalledWith("claude", "opus"));
  });

  it("R5 changing the model within the same tool keeps that tool selected", async () => {
    api.hakiriModels.mockResolvedValue({
      listed: true,
      tools: [
        { id: "opencode", title: "OpenCode", found: true, ready: true, listsModels: true, models: ["gpt-4", "gpt-5"], error: null },
      ],
    });
    renderView();
    const select = await screen.findByLabelText("Hakiri model");
    await waitFor(() => expect(screen.getByRole("option", { name: "gpt-4" })).toBeInTheDocument());

    await userEvent.selectOptions(select, "gpt-4");
    await waitFor(() =>
      expect(api.setHakiriCommitMessageSelection).toHaveBeenCalledWith("opencode", "gpt-4"),
    );
    await userEvent.selectOptions(select, "gpt-5");
    await waitFor(() =>
      expect(api.setHakiriCommitMessageSelection).toHaveBeenLastCalledWith("opencode", "gpt-5"),
    );
  });

  it("R5 a model that appears under two tools keeps the tool of the group the developer picked", async () => {
    api.hakiriModels.mockResolvedValue({
      listed: true,
      tools: [
        { id: "claude", title: "Claude", found: true, ready: true, listsModels: true, models: ["shared-model"], error: null },
        { id: "opencode", title: "OpenCode", found: true, ready: true, listsModels: true, models: ["shared-model"], error: null },
      ],
    });
    renderView();
    const select = await screen.findByLabelText("Hakiri model");
    await waitFor(() => expect(screen.getAllByRole("option", { name: "shared-model" })).toHaveLength(2));

    await userEvent.selectOptions(select, screen.getAllByRole("option", { name: "shared-model" })[1]);
    await waitFor(() =>
      expect(api.setHakiriCommitMessageSelection).toHaveBeenCalledWith("opencode", "shared-model"),
    );
  });

  it("R5 clearing the choice saves Hakiri's default with no tool", async () => {
    api.hakiriStatus.mockResolvedValue({ available: true, commitMessageModel: "opus", commitMessageTool: "claude" });
    api.hakiriModels.mockResolvedValue({
      listed: true,
      tools: [
        { id: "claude", title: "Claude", found: true, ready: true, listsModels: true, models: ["opus"], error: null },
      ],
    });
    renderView();
    const select = (await screen.findByLabelText("Hakiri model")) as HTMLSelectElement;
    await waitFor(() => expect(select.selectedOptions[0]?.textContent).toBe("opus"));

    await userEvent.selectOptions(select, "");
    await waitFor(() => expect(api.setHakiriCommitMessageSelection).toHaveBeenCalledWith(null, null));
  });

  it("R5 falls back to a typed identifier sent as the model alone and generation still works", async () => {
    api.hakiriModels.mockResolvedValue({ listed: false, tools: [] });
    api.hakiriGenerateCommitMessage.mockResolvedValue(suggestion({ text: "feat: typed model" }));
    renderView();
    await screen.findByRole("button", { name: "Generate" });

    const input = await screen.findByLabelText("Model identifier");
    await userEvent.type(input, "my-model{enter}");
    await waitFor(() =>
      expect(api.setHakiriCommitMessageSelection).toHaveBeenCalledWith(null, "my-model"),
    );

    await userEvent.click(screen.getByRole("button", { name: "Generate" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Commit message")).toHaveValue("feat: typed model"),
    );
  });

  it("R10 opens the typed fallback when a saved model is no longer reported", async () => {
    api.hakiriStatus.mockResolvedValue({ available: true, commitMessageModel: "retired-model" });
    api.hakiriModels.mockResolvedValue({
      listed: true,
      tools: [
        { id: "claude", title: "Claude", found: true, ready: true, listsModels: true, models: ["opus"], error: null },
      ],
    });
    renderView();

    const input = await screen.findByLabelText("Model identifier");
    await waitFor(() => expect(input).toHaveValue("retired-model"));
  });

  it("R10 a tool that errors while the listing succeeds offers a typed identifier and still generates", async () => {
    api.hakiriModels.mockResolvedValue({
      listed: true,
      tools: [
        {
          id: "claude",
          title: "Claude",
          found: true,
          ready: false,
          listsModels: false,
          models: [],
          error: "sign in to Claude first",
        },
      ],
    });
    api.hakiriGenerateCommitMessage.mockResolvedValue(suggestion({ text: "feat: typed after error" }));
    renderView();
    const select = await screen.findByLabelText("Hakiri model");
    expect(screen.queryByRole("option", { name: "sign in to Claude first" })).not.toBeInTheDocument();

    await userEvent.selectOptions(select, "__typed__");
    const input = screen.getByLabelText("Model identifier");
    await userEvent.type(input, "claude-custom{enter}");
    await waitFor(() =>
      expect(api.setHakiriCommitMessageSelection).toHaveBeenCalledWith(null, "claude-custom"),
    );

    await userEvent.click(screen.getByRole("button", { name: "Generate" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Commit message")).toHaveValue("feat: typed after error"),
    );
  });

  it("R6 a pending generation disables only Generate and keeps typing and committing usable", async () => {
    let resolve!: (s: CommitMessageSuggestion) => void;
    api.hakiriGenerateCommitMessage.mockReturnValue(
      new Promise<CommitMessageSuggestion>((r) => {
        resolve = r;
      }),
    );
    const onCommit = vi.fn(async () => true);
    renderView(onCommit);
    await screen.findByRole("button", { name: "Generate" });

    await userEvent.click(screen.getByRole("button", { name: "Generate" }));
    expect(api.hakiriGenerateCommitMessage).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Generating…" })).toBeDisabled();

    const box = screen.getByLabelText("Commit message");
    await userEvent.type(box, "fix: typed while busy");
    expect(box).toHaveValue("fix: typed while busy");
    const commit = screen.getByRole("button", { name: "Commit 3 files" });
    expect(commit).not.toBeDisabled();
    await userEvent.click(commit);
    expect(onCommit).toHaveBeenCalledWith(
      ["src/a.ts", "new file.txt", "gone.txt"],
      "fix: typed while busy",
    );

    await act(async () => {
      resolve(suggestion({ text: "feat: later" }));
    });
  });

  it("R10 saving a model does not block typing or committing", async () => {
    let resolveSave!: () => void;
    api.setHakiriCommitMessageSelection.mockReturnValue(
      new Promise<void>((r) => {
        resolveSave = r;
      }),
    );
    api.hakiriModels.mockResolvedValue({
      listed: true,
      tools: [
        { id: "claude", title: "Claude", found: true, ready: true, listsModels: true, models: ["opus"], error: null },
      ],
    });
    const onCommit = vi.fn(async () => true);
    renderView(onCommit);
    const select = await screen.findByLabelText("Hakiri model");
    await waitFor(() => expect(screen.getByRole("option", { name: "opus" })).toBeInTheDocument());

    await userEvent.selectOptions(select, "opus");
    const box = screen.getByLabelText("Commit message");
    await userEvent.type(box, "fix: manual");
    await userEvent.click(screen.getByRole("button", { name: "Commit 3 files" }));
    expect(onCommit).toHaveBeenCalledWith(["src/a.ts", "new file.txt", "gone.txt"], "fix: manual");

    await act(async () => {
      resolveSave();
    });
  });

  it("R6 keeps the selection a running request started with while a later Generate uses the new one", async () => {
    let resolveFirst!: (s: CommitMessageSuggestion) => void;
    api.hakiriGenerateCommitMessage
      .mockReturnValueOnce(
        new Promise<CommitMessageSuggestion>((r) => {
          resolveFirst = r;
        }),
      )
      .mockResolvedValueOnce(suggestion({ text: "feat: second" }));
    renderView();
    await screen.findByRole("button", { name: "Generate" });

    await userEvent.click(screen.getByRole("button", { name: "Generate" }));
    const firstPaths = api.hakiriGenerateCommitMessage.mock.calls[0][2];
    expect(firstPaths).toEqual(["src/a.ts", "new file.txt", "gone.txt"]);

    // Change the live selection while the first request is still running.
    await userEvent.click(screen.getByLabelText("new file.txt"));
    expect(screen.getByText("2 of 3 selected")).toBeInTheDocument();

    await act(async () => {
      resolveFirst(suggestion({ text: "feat: first" }));
    });
    expect(api.hakiriGenerateCommitMessage.mock.calls[0][2]).toEqual(firstPaths);

    await userEvent.click(screen.getByRole("button", { name: "Generate" }));
    await waitFor(() => expect(api.hakiriGenerateCommitMessage).toHaveBeenCalledTimes(2));
    expect(api.hakiriGenerateCommitMessage.mock.calls[1][2]).toEqual(["src/a.ts", "gone.txt"]);
  });
});
