import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AcceptResolution, FileChange, GitProposal } from "../../state/git";

const { api } = vi.hoisted(() => ({
  api: {
    hakiriGenerateCommitMessage: vi.fn(),
    hakiriCancelGenerate: vi.fn(),
    hakiriStatus: vi.fn(),
    hakiriModels: vi.fn(),
    setHakiriCommitMessageSelection: vi.fn(),
  },
}));
vi.mock("../../api/tauri", () => ({ api, errorText: (e: unknown) => String(e) }));

import { ChangesView } from "./ChangesView";

const conflicted: FileChange[] = [
  { path: "src/conflict.ts", status: "U", staged: false, conflict: true },
];

const proposal = (over: Partial<GitProposal> = {}): GitProposal => ({
  status: "ready",
  path: "src/conflict.ts",
  text: "<<<<<<< ours\nours\n=======\ntheirs\n>>>>>>> theirs\n",
  rationale: "Keep both branches' edits in order.",
  digest: "abc123",
  message: null,
  nextSteps: null,
  ...over,
});

beforeEach(() => {
  api.hakiriGenerateCommitMessage.mockReset();
  api.hakiriCancelGenerate.mockReset();
  api.hakiriCancelGenerate.mockResolvedValue(undefined);
  api.hakiriStatus.mockReset();
  api.hakiriStatus.mockResolvedValue({ available: false, commitMessageModel: null, commitMessageTool: null });
  api.hakiriModels.mockReset();
  api.hakiriModels.mockResolvedValue({ listed: false, tools: [] });
  api.setHakiriCommitMessageSelection.mockReset();
  api.setHakiriCommitMessageSelection.mockResolvedValue(undefined);
});

describe("ChangesView conflict proposal (R7)", () => {
  it("R7 a conflicted file offers an Ask Hakiri action and asks nothing until it is chosen", async () => {
    const onAskProposal = vi.fn();
    render(
      <ChangesView
        files={conflicted}
        busy={false}
        onCommit={vi.fn(async () => true)}
        repoPath={"C:\\r"}
        proposal={null}
        onAskProposal={onAskProposal}
        onDismissProposal={vi.fn()}
        onAcceptProposal={vi.fn(async () => null)}
      />,
    );

    const ask = screen.getByRole("button", { name: "Ask Hakiri about src/conflict.ts" });
    expect(onAskProposal).not.toHaveBeenCalled();

    await userEvent.click(ask);
    expect(onAskProposal).toHaveBeenCalledWith("src/conflict.ts");
    expect(onAskProposal).toHaveBeenCalledTimes(1);
  });

  it("R7 a merge with no conflicts offers no proposal action and never asks Hakiri", async () => {
    const onAskProposal = vi.fn();
    render(
      <ChangesView
        files={[{ path: "src/a.ts", status: "M", staged: false, conflict: false }]}
        busy={false}
        onCommit={vi.fn(async () => true)}
        repoPath={"C:\\r"}
        proposal={null}
        onAskProposal={onAskProposal}
        onDismissProposal={vi.fn()}
        onAcceptProposal={vi.fn(async () => null)}
      />,
    );

    expect(screen.queryByRole("button", { name: /Ask Hakiri about/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Hakiri resolution for/)).not.toBeInTheDocument();
    expect(onAskProposal).not.toHaveBeenCalled();
  });

  it("R7 a likely-secret proposal warns first and only sends again when the developer confirms", async () => {
    const onAskProposal = vi.fn();
    const onDismissProposal = vi.fn();
    render(
      <ChangesView
        files={conflicted}
        busy={false}
        onCommit={vi.fn(async () => true)}
        repoPath={"C:\\r"}
        proposal={proposal({
          status: "needsConfirmation",
          text: null,
          rationale: null,
          digest: null,
          message: "This file may contain secrets (environment file). Send it to Hakiri anyway?",
        })}
        onAskProposal={onAskProposal}
        onDismissProposal={onDismissProposal}
        onAcceptProposal={vi.fn(async () => null)}
      />,
    );

    expect(
      screen.getByText("This file may contain secrets (environment file). Send it to Hakiri anyway?"),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Proposed resolution")).not.toBeInTheDocument();
    expect(onAskProposal).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Send anyway" }));
    expect(onAskProposal).toHaveBeenCalledWith("src/conflict.ts", true);

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onDismissProposal).toHaveBeenCalledTimes(1);
  });

  it("R7 asking shows a loading state for that file and applies nothing while it waits", async () => {
    const onAcceptProposal = vi.fn(async () => null);
    render(
      <ChangesView
        files={conflicted}
        busy={false}
        onCommit={vi.fn(async () => true)}
        repoPath={"C:\\r"}
        proposal={proposal({ status: "asking", text: null, rationale: null, digest: null })}
        onAskProposal={vi.fn()}
        onDismissProposal={vi.fn()}
        onCancelProposal={vi.fn()}
        onAcceptProposal={onAcceptProposal}
      />,
    );

    expect(screen.getByText(/Asking Hakiri for a proposed resolution for this file/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel request" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Proposed resolution")).not.toBeInTheDocument();
    expect(onAcceptProposal).not.toHaveBeenCalled();
  });

  it("R7 shows the rationale and whole file and Accept sends the edited text without forcing", async () => {
    const onAcceptProposal = vi.fn(async (): Promise<AcceptResolution> => ({ status: "applied", message: "Written." }));
    render(
      <ChangesView
        files={conflicted}
        busy={false}
        onCommit={vi.fn(async () => true)}
        repoPath={"C:\\r"}
        proposal={proposal()}
        onAskProposal={vi.fn()}
        onDismissProposal={vi.fn()}
        onAcceptProposal={onAcceptProposal}
      />,
    );

    expect(screen.getByText("Keep both branches' edits in order.")).toBeInTheDocument();
    const editor = screen.getByLabelText("Proposed resolution");
    expect(editor).toHaveValue(proposal().text);

    await userEvent.clear(editor);
    await userEvent.type(editor, "resolved by hand");
    await userEvent.click(screen.getByRole("button", { name: "Accept and stage" }));

    await waitFor(() => expect(onAcceptProposal).toHaveBeenCalledWith("resolved by hand", false));
  });

  it("R7 a proposal for a file changed on disk is not applied until the developer confirms again", async () => {
    const onAcceptProposal = vi
      .fn<(text: string, force?: boolean) => Promise<AcceptResolution>>()
      .mockResolvedValueOnce({ status: "changed", message: "The file changed on disk." })
      .mockResolvedValueOnce({ status: "applied", message: "Written." });
    render(
      <ChangesView
        files={conflicted}
        busy={false}
        onCommit={vi.fn(async () => true)}
        repoPath={"C:\\r"}
        proposal={proposal()}
        onAskProposal={vi.fn()}
        onDismissProposal={vi.fn()}
        onAcceptProposal={onAcceptProposal}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Accept and stage" }));
    await waitFor(() =>
      expect(screen.getByText(/This file changed on disk since the proposal was made/)).toBeInTheDocument(),
    );
    expect(onAcceptProposal).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Accept and overwrite" }));
    await waitFor(() => expect(onAcceptProposal).toHaveBeenCalledTimes(2));
    expect(onAcceptProposal.mock.calls[1][1]).toBe(true);
  });

  it("R7 a failed proposal shows its message, leaves the conflict, and offers asking again or resolving by hand", async () => {
    const onAskProposal = vi.fn();
    const onDismissProposal = vi.fn();
    render(
      <ChangesView
        files={conflicted}
        busy={false}
        onCommit={vi.fn(async () => true)}
        repoPath={"C:\\r"}
        proposal={proposal({
          status: "failed",
          text: null,
          rationale: null,
          digest: null,
          message: "Hakiri was not ready.",
        })}
        onAskProposal={onAskProposal}
        onDismissProposal={onDismissProposal}
        onAcceptProposal={vi.fn(async () => null)}
      />,
    );

    expect(screen.getByText("Hakiri was not ready.")).toBeInTheDocument();
    expect(screen.getByLabelText("src/conflict.ts")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Ask again" }));
    expect(onAskProposal).toHaveBeenCalledWith("src/conflict.ts");

    await userEvent.click(screen.getByRole("button", { name: "Resolve by hand" }));
    expect(onDismissProposal).toHaveBeenCalledTimes(1);
  });

  it("R7 the conflicted-file action, proposal text, Accept and Reject are reachable by keyboard in order", async () => {
    render(
      <ChangesView
        files={conflicted}
        busy={false}
        onCommit={vi.fn(async () => true)}
        repoPath={"C:\\r"}
        proposal={proposal()}
        onAskProposal={vi.fn()}
        onDismissProposal={vi.fn()}
        onAcceptProposal={vi.fn(async () => null)}
      />,
    );

    const ask = screen.getByRole("button", { name: "Ask Hakiri about src/conflict.ts" });
    const editor = screen.getByLabelText("Proposed resolution");
    const accept = screen.getByRole("button", { name: "Accept and stage" });
    const reject = screen.getByRole("button", { name: "Reject" });

    ask.focus();
    expect(ask).toHaveFocus();

    const user = userEvent.setup();
    await user.tab();
    expect(editor).toHaveFocus();
    await user.tab();
    expect(accept).toHaveFocus();
    await user.tab();
    expect(reject).toHaveFocus();
  });

  it("R7 the asking notice carries a live status role so assistive technology announces it", () => {
    render(
      <ChangesView
        files={conflicted}
        busy={false}
        onCommit={vi.fn(async () => true)}
        repoPath={"C:\\r"}
        proposal={proposal({ status: "asking", text: null, rationale: null, digest: null })}
        onAskProposal={vi.fn()}
        onDismissProposal={vi.fn()}
        onCancelProposal={vi.fn()}
        onAcceptProposal={vi.fn(async () => null)}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(/Asking Hakiri for a proposed resolution/);
  });

  it("R7 a failed proposal notice carries a live alert role so assistive technology announces it", () => {
    render(
      <ChangesView
        files={conflicted}
        busy={false}
        onCommit={vi.fn(async () => true)}
        repoPath={"C:\\r"}
        proposal={proposal({
          status: "failed",
          text: null,
          rationale: null,
          digest: null,
          message: "Hakiri was not ready.",
        })}
        onAskProposal={vi.fn()}
        onDismissProposal={vi.fn()}
        onAcceptProposal={vi.fn(async () => null)}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Hakiri was not ready.");
  });
});
