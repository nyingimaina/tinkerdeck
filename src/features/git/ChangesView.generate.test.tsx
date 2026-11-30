import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CommitMessageSuggestion } from "../../api/tauri";
import type { FileChange } from "../../state/git";

const { api } = vi.hoisted(() => ({
  api: {
    hakiriGenerateCommitMessage: vi.fn(),
    hakiriCancelGenerate: vi.fn(),
  },
}));
vi.mock("../../api/tauri", () => ({ api, errorText: (e: unknown) => String(e) }));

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
  ...over,
});

const renderView = (onCommit = vi.fn(async () => true)) =>
  render(<ChangesView files={files} busy={false} onCommit={onCommit} repoPath={"C:\\r"} />);

beforeEach(() => {
  api.hakiriGenerateCommitMessage.mockReset();
  api.hakiriCancelGenerate.mockReset();
  api.hakiriCancelGenerate.mockResolvedValue(undefined);
});

describe("ChangesView characterization (A5)", () => {
  it("A5 keeps the default selection, toggling, commit rule and exact committed text", async () => {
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

  it("R1 a failed generation leaves existing text intact and shows the error", async () => {
    api.hakiriGenerateCommitMessage.mockResolvedValue(
      suggestion({ status: "failed", message: "Hakiri exited before replying." }),
    );
    renderView();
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
    const box = screen.getByLabelText("Commit message");
    await userEvent.type(box, "draft");

    await userEvent.click(screen.getByText(/3 of 3 selected/));
    await userEvent.click(screen.getByRole("button", { name: "Generate" }));

    await waitFor(() =>
      expect(screen.getByText("There is nothing to describe in the selected files.")).toBeInTheDocument(),
    );
    expect(box).toHaveValue("draft");
  });

  it("R4 shows readiness details and nextSteps instead of putting them in the box", async () => {
    api.hakiriGenerateCommitMessage.mockResolvedValue(
      suggestion({
        status: "notReady",
        message: "Hakiri is not ready.",
        nextSteps: "Install an AI tool and sign in, then try Generate again.",
      }),
    );
    renderView();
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

  it("A1 Cancel on the secret warning sends nothing and leaves the box unchanged", async () => {
    api.hakiriGenerateCommitMessage.mockResolvedValue(
      suggestion({
        status: "needsConfirmation",
        message: "These changes look like they may contain secrets.",
        files: [".env"],
      }),
    );
    renderView();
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

  it("A1 Send anyway re-sends with acceptSecrets=true and fills the box", async () => {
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

    await userEvent.click(screen.getByRole("button", { name: "Generate" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Send anyway" })).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "Send anyway" }));

    await waitFor(() => expect(screen.getByLabelText("Commit message")).toHaveValue("feat: sent anyway"));
    expect(api.hakiriGenerateCommitMessage).toHaveBeenCalledTimes(2);
    expect(api.hakiriGenerateCommitMessage.mock.calls[1][3]).toBe(true);
  });

  it("REV-2 Send anyway re-sends the screened selection after the developer changes it", async () => {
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

    await userEvent.click(screen.getByRole("button", { name: "Generate" }));
    const box = screen.getByLabelText("Commit message");
    await waitFor(() => expect(box).toHaveValue("feat: generated"));

    await userEvent.clear(box);
    await userEvent.type(box, "   ");

    expect(screen.getByText("Write a commit message.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Commit 3 files" })).toBeDisabled();
  });
});
