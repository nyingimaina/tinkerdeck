import { act, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { GitController } from "../../state/useGit";
import { GitDialogs, useGitDialogs } from "./GitDialogs";

vi.mock("../../api/tauri", () => ({ api: {}, errorText: (e: unknown) => String(e) }));

const controller = (o: Partial<GitController> = {}): GitController => ({
  info: null,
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

describe("GitDialogs tag form (A3)", () => {
  it("A3: an annotated tag with a blank message is refused before git runs", async () => {
    const git = controller();
    const onClose = vi.fn();
    render(<GitDialogs git={git} request={{ kind: "tag", commit: "abc1234" }} onClose={onClose} />);

    await userEvent.type(screen.getByLabelText("Tag name"), "v1");
    await userEvent.click(screen.getByRole("checkbox", { name: /Annotated tag/ }));
    await userEvent.type(screen.getByLabelText("Tag message"), "   ");
    await userEvent.click(screen.getByRole("button", { name: "Create tag" }));

    expect(git.createTag).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/message/i);
    expect(screen.getByRole("dialog", { name: "New tag" })).toBeInTheDocument();
  });

  it("A3: a lightweight tag needs no message and is created on the chosen commit", async () => {
    const git = controller();
    const onClose = vi.fn();
    render(<GitDialogs git={git} request={{ kind: "tag", commit: "abc1234" }} onClose={onClose} />);

    await userEvent.type(screen.getByLabelText("Tag name"), "v1");
    await userEvent.click(screen.getByRole("button", { name: "Create tag" }));

    expect(git.createTag).toHaveBeenCalledWith("v1", "abc1234", null);
    expect(onClose).toHaveBeenCalled();
  });

  it("A3: an annotated tag with a message stores that message", async () => {
    const git = controller();
    render(<GitDialogs git={git} request={{ kind: "tag", commit: "abc1234" }} onClose={vi.fn()} />);

    await userEvent.type(screen.getByLabelText("Tag name"), "v1");
    await userEvent.click(screen.getByRole("checkbox", { name: /Annotated tag/ }));
    await userEvent.type(screen.getByLabelText("Tag message"), "release 1");
    await userEvent.click(screen.getByRole("button", { name: "Create tag" }));

    expect(git.createTag).toHaveBeenCalledWith("v1", "abc1234", "release 1");
  });

  it("A3: a blank tag name is refused before git runs", async () => {
    const git = controller();
    render(<GitDialogs git={git} request={{ kind: "tag", commit: "abc1234" }} onClose={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: "Create tag" }));
    expect(git.createTag).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/tag name/i);
  });
});

describe("GitDialogs branch forms (R2)", () => {
  it("R2: creating a branch passes the start point and the switch choice", async () => {
    const git = controller();
    const onClose = vi.fn();
    render(
      <GitDialogs
        git={git}
        request={{ kind: "create-branch", startPoint: "abc1234", label: "New branch from this commit" }}
        onClose={onClose}
      />,
    );

    await userEvent.type(screen.getByLabelText("Branch name"), "feature");
    await userEvent.click(screen.getByRole("checkbox", { name: /Switch to it/ }));
    await userEvent.click(screen.getByRole("button", { name: "Create branch" }));

    expect(git.createBranch).toHaveBeenCalledWith("feature", "abc1234", true);
    expect(onClose).toHaveBeenCalled();
  });

  it("R2: renaming a branch defaults to its name and passes the new name", async () => {
    const git = controller();
    const onClose = vi.fn();
    render(<GitDialogs git={git} request={{ kind: "rename-branch", name: "feature" }} onClose={onClose} />);

    const input = screen.getByLabelText("New branch name");
    expect(input).toHaveValue("feature");
    await userEvent.clear(input);
    await userEvent.type(input, "feature-2");
    await userEvent.click(screen.getByRole("button", { name: "Rename" }));

    expect(git.renameBranch).toHaveBeenCalledWith("feature", "feature-2");
    expect(onClose).toHaveBeenCalled();
  });

  it("R2/A2: a merged branch is deleted on the safe attempt", async () => {
    const git = controller();
    const onClose = vi.fn();
    render(<GitDialogs git={git} request={{ kind: "delete-branch", name: "merged" }} onClose={onClose} />);

    await userEvent.click(screen.getByRole("button", { name: "Delete branch" }));
    expect(git.deleteBranch).toHaveBeenCalledWith("merged");
    expect(onClose).toHaveBeenCalled();
  });

  it("R2/A2: an unmerged answer warns with git's message before the force delete", async () => {
    const message = "error: The branch 'feature' is not fully merged.";
    const git = controller({
      deleteBranch: vi
        .fn()
        .mockResolvedValueOnce({ status: "unmerged", message })
        .mockResolvedValueOnce({ status: "deleted" }),
    });
    const onClose = vi.fn();
    render(<GitDialogs git={git} request={{ kind: "delete-branch", name: "feature" }} onClose={onClose} />);

    await userEvent.click(screen.getByRole("button", { name: "Delete branch" }));
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Delete anyway" }));
    expect(git.deleteBranch).toHaveBeenLastCalledWith("feature", true);
    expect(onClose).toHaveBeenCalled();
  });
});

describe("GitDialogs tag actions on a label (R6)", () => {
  it("R6: Delete tag confirms and deletes only that tag locally", async () => {
    const git = controller();
    const onClose = vi.fn();
    render(<GitDialogs git={git} request={{ kind: "delete-tag", name: "v1" }} onClose={onClose} />);

    await userEvent.click(screen.getByRole("button", { name: "Delete tag" }));
    expect(git.deleteTag).toHaveBeenCalledWith("v1");
    expect(onClose).toHaveBeenCalled();
  });

  it("R6: Push tag sends exactly the chosen tag", async () => {
    const git = controller();
    const onClose = vi.fn();
    render(<GitDialogs git={git} request={{ kind: "push-tag", name: "v1" }} onClose={onClose} />);

    await userEvent.click(screen.getByRole("button", { name: "Push tag" }));
    expect(git.pushTag).toHaveBeenCalledWith("v1");
    expect(onClose).toHaveBeenCalled();
  });

  it("R6: Delete tag on remote asks first and cancelling changes nothing", async () => {
    const git = controller();
    const onClose = vi.fn();
    render(<GitDialogs git={git} request={{ kind: "delete-remote-tag", name: "v1" }} onClose={onClose} />);

    expect(screen.getByText(/local tag stays/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(git.deleteRemoteTag).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Delete on remote" }));
    expect(git.deleteRemoteTag).toHaveBeenCalledWith("v1");
  });
});

describe("GitDialogs branch defaults (R2, R7)", () => {
  it("R2: New branch here starts with 'switch to it' on so the developer is back on a branch", async () => {
    const git = controller();
    render(
      <GitDialogs
        git={git}
        request={{ kind: "create-branch", startPoint: "abc1234", label: "New branch here", switchTo: true }}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole("checkbox", { name: /Switch to it/ })).toBeChecked();
    await userEvent.type(screen.getByLabelText("Branch name"), "rescued");
    await userEvent.click(screen.getByRole("button", { name: "Create branch" }));
    expect(git.createBranch).toHaveBeenCalledWith("rescued", "abc1234", true);
  });

  it("R2: while a write is already running the form refuses a second submit", async () => {
    const git = controller({ busy: "Create branch" });
    render(
      <GitDialogs git={git} request={{ kind: "create-branch", startPoint: "HEAD", label: "New branch" }} onClose={vi.fn()} />,
    );

    await userEvent.type(screen.getByLabelText("Branch name"), "feature");
    await userEvent.click(screen.getByRole("button", { name: "Create branch" }));
    expect(git.createBranch).not.toHaveBeenCalled();
  });
});

describe("useGitDialogs", () => {
  it("opens one request at a time and closes it", () => {
    const { result } = renderHook(() => useGitDialogs("a1"));
    expect(result.current.dialog).toBeNull();
    act(() => result.current.request({ kind: "tag", commit: "abc1234" }));
    expect(result.current.dialog).toEqual({ kind: "tag", commit: "abc1234" });
    act(() => result.current.close());
    expect(result.current.dialog).toBeNull();
  });

  it("SEC-1/R2: a pending request is dropped once the active workspace changes", () => {
    const { result, rerender } = renderHook(({ id }: { id: string | null }) => useGitDialogs(id), {
      initialProps: { id: "a1" },
    });

    act(() => result.current.request({ kind: "delete-branch", name: "feature" }));
    expect(result.current.dialog).toEqual({ kind: "delete-branch", name: "feature" });

    rerender({ id: "a2" });
    expect(result.current.dialog).toBeNull();

    // Going back does not resurrect a request the user has already left behind.
    rerender({ id: "a1" });
    expect(result.current.dialog).toBeNull();
  });
});

describe("GitDialogs checkout and discard confirmations (R1, R4)", () => {
  it("R1: checking out a commit asks first, then checks it out and closes", async () => {
    const git = controller();
    const onClose = vi.fn();
    render(<GitDialogs git={git} request={{ kind: "checkout-commit", commit: "abc1234" }} onClose={onClose} />);

    expect(screen.getByRole("dialog", { name: "Check out abc1234?" })).toHaveTextContent(/leaves the current branch/i);
    expect(git.checkoutCommit).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Check out commit" }));
    expect(git.checkoutCommit).toHaveBeenCalledWith("abc1234");
    expect(onClose).toHaveBeenCalled();
  });

  it("R4: cancelling Discard changes nothing", async () => {
    const git = controller();
    const onClose = vi.fn();
    render(<GitDialogs git={git} request={{ kind: "discard-file", path: "src/a.ts" }} onClose={onClose} />);

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(git.discard).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("R4: confirming Discard reverts only the named file", async () => {
    const git = controller();
    const onClose = vi.fn();
    render(<GitDialogs git={git} request={{ kind: "discard-file", path: "src/a.ts" }} onClose={onClose} />);

    await userEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(git.discard).toHaveBeenCalledWith("src/a.ts");
    expect(git.discard).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
  });
});
