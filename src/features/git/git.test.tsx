// @ts-expect-error -- Node's fs is available to the test runner; the window build ships no Node types.
import { readFileSync } from "node:fs";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BranchMenu } from "./BranchMenu";
import { ChangesView } from "./ChangesView";
import { GitDialogs, type GitDialogRequest } from "./GitDialogs";
import { HistoryView } from "./HistoryView";
import type { CommitInfo, FileChange, RepoInfo } from "../../state/git";
import type { GitController } from "../../state/useGit";

const { invokeBoundary, clip } = vi.hoisted(() => ({
  invokeBoundary: vi.fn(),
  clip: { copyText: vi.fn(async (_text: string) => true) },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeBoundary, Channel: class {} }));
vi.mock("../explorer/clipboard", () => ({ copyText: clip.copyText }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

vi.mock("../../api/tauri", () => ({ api: {}, errorText: (e: unknown) => String(e) }));

beforeEach(() => clip.copyText.mockClear());

const info = (o: Partial<RepoInfo> = {}): RepoInfo => ({
  toplevel: "C:\\r", branch: "main", detached: false, head: "abc1234", dirty: false, hasUpstream: true, ahead: 1, behind: 2, ...o,
});

const controller = (o: Partial<GitController> = {}): GitController => ({
  info: info(),
  busy: null,
  message: null,
  branches: { current: "main", local: ["main", "feature/login"], remote: ["release"] },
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

describe("BranchMenu", () => {
  const branches = { current: "main", local: ["main", "feature/login", "fix-login"], remote: ["release", "login-v2"] };
  const menu = () => within(screen.getByRole("dialog", { name: "Switch branch" }));

  it("A4: marks the current branch, disables it, and offers remote branches separately", async () => {
    const onPick = vi.fn();
    render(<BranchMenu branches={branches} onPick={onPick} onClose={vi.fn()} />);
    expect(menu().getByRole("button", { name: /✓ main/ })).toBeDisabled();
    expect(menu().getByText(/On the remote/)).toBeInTheDocument();
    await userEvent.click(menu().getByRole("button", { name: /release/ }));
    expect(onPick).toHaveBeenCalledWith("release");
  });

  it("A4: filters both lists as you type", async () => {
    render(<BranchMenu branches={branches} onPick={vi.fn()} onClose={vi.fn()} />);
    await userEvent.type(screen.getByLabelText("Filter branches"), "LOGIN");
    expect(menu().getAllByRole("button").map((b) => b.textContent)).toEqual(["feature/login", "fix-login", "⇣ login-v2"]);
    await userEvent.type(screen.getByLabelText("Filter branches"), "zzz");
    expect(menu().getByText("No branch matches.")).toBeInTheDocument();
  });

  it("A4: the filter box is focused and Escape closes the menu", async () => {
    const onClose = vi.fn();
    render(<BranchMenu branches={branches} onPick={vi.fn()} onClose={onClose} />);
    expect(screen.getByLabelText("Filter branches")).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("A4: shows loading until branches arrive", () => {
    render(<BranchMenu branches={null} onPick={vi.fn()} onClose={vi.fn()} />);
    expect(menu().getByText("Loading…")).toBeInTheDocument();
  });

  it("R8/A3: the branch menu is a side pane whose named close control closes it", async () => {
    const onClose = vi.fn();
    render(<BranchMenu branches={branches} onPick={vi.fn()} onClose={onClose} />);
    expect(document.querySelector('[class*="ZestResponsiveLayout-module_sidePane"]')).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Close Switch branch" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("R2/R7: the branch pane offers New branch, Rename and Delete as visible controls", async () => {
    const onPick = vi.fn();
    const onCreate = vi.fn();
    const onRename = vi.fn();
    const onDelete = vi.fn();
    render(
      <BranchMenu
        branches={branches}
        onPick={onPick}
        onClose={vi.fn()}
        onCreate={onCreate}
        onRename={onRename}
        onDelete={onDelete}
      />,
    );

    await userEvent.click(menu().getByRole("button", { name: "New branch" }));
    expect(onCreate).toHaveBeenCalledWith("main", "New branch");

    await userEvent.click(menu().getByRole("button", { name: "Rename feature/login" }));
    expect(onRename).toHaveBeenCalledWith("feature/login");

    await userEvent.click(menu().getByRole("button", { name: "Delete feature/login" }));
    expect(onDelete).toHaveBeenCalledWith("feature/login");

    // The checked-out branch can never be deleted, so it has no Delete control (R2, R7).
    expect(menu().queryByRole("button", { name: "Delete main" })).toBeNull();

    // The pick control still switches.
    await userEvent.click(menu().getByRole("button", { name: "fix-login" }));
    expect(onPick).toHaveBeenCalledWith("fix-login");
  });

  it("R2/R7: right-clicking a branch row offers Switch, Rename and Delete, and no Delete for the current branch", async () => {
    const onPick = vi.fn();
    const onRename = vi.fn();
    const onDelete = vi.fn();
    render(
      <BranchMenu
        branches={branches}
        onPick={onPick}
        onClose={vi.fn()}
        onRename={onRename}
        onDelete={onDelete}
      />,
    );

    fireEvent.contextMenu(menu().getByRole("button", { name: "feature/login" }), { clientX: 10, clientY: 10 });
    const open = await screen.findByRole("menu", { name: "Branch actions" });
    for (const name of ["Switch", "Rename", "Delete"]) {
      expect(within(open).getByRole("menuitem", { name })).toBeInTheDocument();
    }
    await userEvent.click(within(open).getByRole("menuitem", { name: "Rename" }));
    expect(onRename).toHaveBeenCalledWith("feature/login");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    fireEvent.contextMenu(menu().getByRole("button", { name: /✓ main/ }), { clientX: 10, clientY: 10 });
    const current = await screen.findByRole("menu", { name: "Branch actions" });
    expect(within(current).queryByRole("menuitem", { name: "Delete" })).toBeNull();
    expect(within(current).getByRole("menuitem", { name: "Switch" })).toHaveAttribute("aria-disabled", "true");
  });

  it("R2: in detached HEAD the branch pane offers New branch here at the current commit", async () => {
    const onCreate = vi.fn();
    render(
      <BranchMenu
        branches={{ current: null, local: ["main"], remote: [] }}
        onPick={vi.fn()}
        onClose={vi.fn()}
        head="abc1234"
        onCreate={onCreate}
      />,
    );

    await userEvent.click(menu().getByRole("button", { name: "New branch here" }));
    expect(onCreate).toHaveBeenCalledWith("abc1234", "New branch here");
  });

  it("R1: the branch picker offers Merge into current branch for another branch, not the current one", async () => {
    const onMerge = vi.fn();
    render(<BranchMenu branches={branches} onPick={vi.fn()} onClose={vi.fn()} onMerge={onMerge} />);

    fireEvent.contextMenu(menu().getByRole("button", { name: "feature/login" }), { clientX: 10, clientY: 10 });
    const ctx = await screen.findByRole("menu");
    await userEvent.click(within(ctx).getByRole("menuitem", { name: "Merge into current branch" }));
    expect(onMerge).toHaveBeenCalledWith("feature/login");

    fireEvent.contextMenu(menu().getByRole("button", { name: /✓ main/ }), { clientX: 10, clientY: 10 });
    const current = await screen.findByRole("menu");
    expect(within(current).queryByRole("menuitem", { name: "Merge into current branch" })).toBeNull();
  });

  it("R11: the checked-out branch has no Merge action here either, so it cannot merge into itself", async () => {
    render(<BranchMenu branches={branches} onPick={vi.fn()} onClose={vi.fn()} onMerge={vi.fn()} />);

    fireEvent.contextMenu(menu().getByRole("button", { name: /✓ main/ }), { clientX: 10, clientY: 10 });
    const menuItems = await screen.findByRole("menu");
    expect(within(menuItems).queryByRole("menuitem", { name: "Merge into current branch" })).toBeNull();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    // The other branch still offers it, so the gating is about the current branch only.
    fireEvent.contextMenu(menu().getByRole("button", { name: "feature/login" }), { clientX: 10, clientY: 10 });
    const other = await screen.findByRole("menu");
    expect(within(other).getByRole("menuitem", { name: "Merge into current branch" })).toBeInTheDocument();
  });

  it("R15/R16: while a Git operation runs every branch action is disabled and the pane says what is running", async () => {
    const onPick = vi.fn();
    const onRename = vi.fn();
    const onDelete = vi.fn();
    const onMerge = vi.fn();
    render(
      <BranchMenu
        branches={branches}
        onPick={onPick}
        onClose={vi.fn()}
        onCreate={vi.fn()}
        onRename={onRename}
        onDelete={onDelete}
        onMerge={onMerge}
        busy
        busyLabel="Merge"
      />,
    );

    expect(screen.getByRole("dialog", { name: "Switch branch" })).toHaveAttribute("aria-busy", "true");
    expect(menu().getByRole("status")).toHaveTextContent(
      "Merge is running. Branch actions are disabled until it finishes.",
    );

    for (const name of ["New branch", "feature/login", "Rename feature/login", "Delete feature/login", /release/]) {
      expect(menu().getByRole("button", { name })).toBeDisabled();
    }
    await userEvent.click(menu().getByRole("button", { name: "feature/login" }));
    expect(onPick).not.toHaveBeenCalled();

    // The menu actions keep their text names but are clearly unavailable, so a second operation
    // cannot be started from the pane (R15, R16).
    fireEvent.contextMenu(menu().getByRole("button", { name: "feature/login" }), { clientX: 10, clientY: 10 });
    const ctx = await screen.findByRole("menu", { name: "Branch actions" });
    for (const name of ["Rename", "Delete", "Merge into current branch"]) {
      expect(within(ctx).getByRole("menuitem", { name })).toHaveAttribute("aria-disabled", "true");
    }
  });

  it("R16: the menu key on a focused branch row opens its named actions", async () => {
    render(<BranchMenu branches={branches} onPick={vi.fn()} onClose={vi.fn()} onMerge={vi.fn()} />);

    const row = menu().getByRole("button", { name: "feature/login" });
    row.focus();
    fireEvent.keyDown(row, { key: "F10", shiftKey: true });

    const ctx = await screen.findByRole("menu", { name: "Branch actions" });
    expect(within(ctx).getByRole("menuitem", { name: "Switch" })).toBeInTheDocument();
    expect(within(ctx).getByRole("menuitem", { name: "Merge into current branch" })).toBeInTheDocument();
  });
});

describe("ChangesView", () => {
  const files: FileChange[] = [
    { path: "src/a.ts", status: "M", staged: false, conflict: false },
    { path: "new file.txt", status: "?", staged: false, conflict: false },
    { path: "gone.txt", status: "D", staged: true, conflict: false },
  ];

  it("says so when clean and while loading", () => {
    const { rerender } = render(<ChangesView files={[]} busy={false} onCommit={vi.fn()} />);
    expect(screen.getByText(/Nothing to commit/)).toBeInTheDocument();
    rerender(<ChangesView files={null} busy={false} onCommit={vi.fn()} />);
    expect(screen.getByText(/Loading changes/)).toBeInTheDocument();
  });

  it("selects everything by default, needs a message, then commits exactly the selected files", async () => {
    const onCommit = vi.fn(async () => true);
    render(<ChangesView files={files} busy={false} onCommit={onCommit} />);
    expect(screen.getByText("3 of 3 selected")).toBeInTheDocument();
    const commit = screen.getByRole("button", { name: "Commit 3 files" });
    expect(commit).toBeDisabled();
    expect(screen.getByText("Write a commit message.")).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText("new file.txt")); // untick one
    await userEvent.type(screen.getByLabelText("Commit message"), "fix: things");
    await userEvent.click(screen.getByRole("button", { name: "Commit 2 files" }));
    expect(onCommit).toHaveBeenCalledWith(["src/a.ts", "gone.txt"], "fix: things");
    await waitFor(() => expect(screen.getByLabelText("Commit message")).toHaveValue(""));
  });

  it("keeps the message when the commit fails", async () => {
    render(<ChangesView files={files} busy={false} onCommit={vi.fn(async () => false)} />);
    await userEvent.type(screen.getByLabelText("Commit message"), "keep me");
    await userEvent.click(screen.getByRole("button", { name: "Commit 3 files" }));
    expect(screen.getByLabelText("Commit message")).toHaveValue("keep me");
  });

  it("select all toggles, and with nothing selected explains", async () => {
    render(<ChangesView files={files} busy={false} onCommit={vi.fn()} />);
    await userEvent.click(screen.getByLabelText(/3 of 3 selected/));
    expect(screen.getByText("0 of 3 selected")).toBeInTheDocument();
    expect(screen.getByText("Select at least one file.")).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText(/0 of 3 selected/));
    expect(screen.getByText("3 of 3 selected")).toBeInTheDocument();
  });

  it("conflicted files start unselected and block the commit if picked", async () => {
    const withConflict: FileChange[] = [...files, { path: "c.txt", status: "U", staged: false, conflict: true }];
    render(<ChangesView files={withConflict} busy={false} onCommit={vi.fn()} />);
    expect(screen.getByText("3 of 4 selected")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Commit message"), "m");
    await userEvent.click(screen.getByLabelText("c.txt"));
    expect(screen.getByText(/conflict/i, { selector: "p" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Commit 4 files/ })).toBeDisabled();
  });

  it("R9: a conflicted file is marked, starts unselected and cannot be committed while unresolved", async () => {
    const withConflict: FileChange[] = [
      { path: "c.txt", status: "U", staged: false, conflict: true },
      { path: "src/a.ts", status: "M", staged: false, conflict: false },
    ];
    render(<ChangesView files={withConflict} busy={false} onCommit={vi.fn()} />);

    expect(screen.getByTitle("conflict")).toHaveTextContent("U");
    expect(screen.getByText("1 of 2 selected")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Commit message"), "m");
    await userEvent.click(screen.getByLabelText("c.txt"));
    expect(
      screen.getByText("A selected file has a conflict. Resolve it with Ask Hakiri or by hand before committing."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Commit 2 files/ })).toBeDisabled();
  });

  it("R9: once the conflict is resolved and staged the file can be committed explicitly", async () => {
    const resolved: FileChange[] = [{ path: "c.txt", status: "M", staged: true, conflict: false }];
    const onCommit = vi.fn(async () => true);
    render(<ChangesView files={resolved} busy={false} onCommit={onCommit} />);

    await userEvent.type(screen.getByLabelText("Commit message"), "finish the merge");
    await userEvent.click(screen.getByRole("button", { name: /Commit 1 file/ }));

    expect(onCommit).toHaveBeenCalledWith(["c.txt"], "finish the merge");
  });

  it("is disabled while another git operation runs", async () => {
    render(<ChangesView files={files} busy={true} onCommit={vi.fn()} />);
    await userEvent.type(screen.getByLabelText("Commit message"), "m");
    expect(screen.getByRole("button", { name: /Commit 3 files/ })).toBeDisabled();
  });

  describe("changed-file menu (R4)", () => {
    const menuFiles: FileChange[] = [
      { path: "src/a.ts", status: "M", staged: false, conflict: false },
      { path: "gone.txt", status: "D", staged: true, conflict: false },
      { path: "c.txt", status: "U", staged: false, conflict: true },
    ];
    const openOn = async (label: string) => {
      fireEvent.contextMenu(screen.getByLabelText(label), { clientX: 10, clientY: 10 });
      return screen.findByRole("menu");
    };

    it("R4: an unstaged file offers Stage and Discard, and Stage acts on only that file", async () => {
      const onStage = vi.fn();
      const onRequest = vi.fn();
      render(<ChangesView files={menuFiles} busy={false} onCommit={vi.fn()} onStage={onStage} onRequest={onRequest} />);

      const menu = await openOn("src/a.ts");
      expect(within(menu).queryByRole("menuitem", { name: "Unstage" })).toBeNull();
      await userEvent.click(within(menu).getByRole("menuitem", { name: "Stage" }));
      expect(onStage).toHaveBeenCalledWith("src/a.ts");
      expect(onRequest).not.toHaveBeenCalled();
    });

    it("R4: a staged file offers Unstage, not Stage", async () => {
      const onUnstage = vi.fn();
      render(<ChangesView files={menuFiles} busy={false} onCommit={vi.fn()} onUnstage={onUnstage} onRequest={vi.fn()} />);

      const menu = await openOn("gone.txt");
      expect(within(menu).queryByRole("menuitem", { name: "Stage" })).toBeNull();
      await userEvent.click(within(menu).getByRole("menuitem", { name: "Unstage" }));
      expect(onUnstage).toHaveBeenCalledWith("gone.txt");
    });

    it("R4: Discard asks for confirmation instead of running, and a conflicted file offers no action", async () => {
      const onRequest = vi.fn();
      render(<ChangesView files={menuFiles} busy={false} onCommit={vi.fn()} onStage={vi.fn()} onRequest={onRequest} />);

      const menu = await openOn("src/a.ts");
      await userEvent.click(within(menu).getByRole("menuitem", { name: "Discard" }));
      expect(onRequest).toHaveBeenCalledWith({ kind: "discard-file", path: "src/a.ts" });

      const conflict = await openOn("c.txt");
      expect(within(conflict).getByRole("menuitem", { name: "Copy path" })).toBeInTheDocument();
      for (const name of ["Stage", "Unstage", "Discard"]) {
        expect(within(conflict).queryByRole("menuitem", { name })).toBeNull();
      }
    });

    it("R16: the menu key on a focused changed file opens its named actions", async () => {
      render(<ChangesView files={menuFiles} busy={false} onCommit={vi.fn()} onStage={vi.fn()} />);

      const box = screen.getByLabelText("src/a.ts");
      box.focus();
      fireEvent.keyDown(box, { key: "F10", shiftKey: true });

      const menu = await screen.findByRole("menu", { name: "Changed file actions" });
      expect(within(menu).getByRole("menuitem", { name: "Stage" })).toBeInTheDocument();
    });

    it("R2: tells the shell only after a commit actually succeeds", async () => {
      const onCommitted = vi.fn();
      const { rerender } = render(
        <ChangesView files={menuFiles} busy={false} onCommit={vi.fn(async () => true)} onCommitted={onCommitted} />,
      );
      await userEvent.type(screen.getByLabelText("Commit message"), "m");
      await userEvent.click(screen.getByRole("button", { name: /Commit 2 files/ }));
      await waitFor(() => expect(onCommitted).toHaveBeenCalledTimes(1));

      onCommitted.mockClear();
      rerender(
        <ChangesView files={menuFiles} busy={false} onCommit={vi.fn(async () => false)} onCommitted={onCommitted} />,
      );
      await userEvent.type(screen.getByLabelText("Commit message"), "m");
      await userEvent.click(screen.getByRole("button", { name: /Commit 2 files/ }));
      await waitFor(() => expect(screen.getByLabelText("Commit message")).toHaveValue("m"));
      expect(onCommitted).not.toHaveBeenCalled();
    });
  });
});

describe("HistoryView", () => {
  const c = (hash: string, parents: string[], subject: string, refs: string[] = []): CommitInfo => ({
    hash, short: hash.slice(0, 7), parents, subject, author: "Nyingi", date: Math.floor(Date.now() / 1000) - 7200, refs,
  });

  it("lists commits with refs, author and relative time", () => {
    render(<HistoryView commits={[c("bbbbbbb1", ["aaaaaaa1"], "second", ["main", "tag: v1"]), c("aaaaaaa1", [], "first")]} loadFiles={vi.fn(async () => [])} />);
    const rows = within(screen.getByRole("list", { name: "Commit history" })).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("second");
    expect(rows[0]).toHaveTextContent("main");
    expect(rows[0]).toHaveTextContent("tag: v1");
    expect(rows[0]).toHaveTextContent("Nyingi · 2h ago");
  });

  it("draws one svg dot per commit", () => {
    const { container } = render(<HistoryView commits={[c("b1", ["a1"], "two"), c("a1", [], "one")]} loadFiles={vi.fn(async () => [])} />);
    expect(container.querySelectorAll("circle")).toHaveLength(2);
  });

  it("opens a commit to show its files, loading them once", async () => {
    const loadFiles = vi.fn(async () => [{ status: "M", path: "src/x.ts" }, { status: "A", path: "y.txt" }]);
    render(<HistoryView commits={[c("abc1234", [], "init")]} loadFiles={loadFiles} />);
    const row = screen.getByRole("button", { name: /init/ });
    await userEvent.click(row);
    expect(await screen.findByText("src/x.ts")).toBeInTheDocument();
    expect(screen.getByText("y.txt")).toBeInTheDocument();
    await userEvent.click(row); // collapse
    expect(screen.queryByText("src/x.ts")).toBeNull();
    await userEvent.click(row); // expand again: cached
    expect(loadFiles).toHaveBeenCalledTimes(1);
  });

  it("R7: right-clicking a commit row does not toggle it, but Enter or Space on the focused row does", async () => {
    const loadFiles = vi.fn(async () => [{ status: "M", path: "src/x.ts" }]);
    render(<HistoryView commits={[c("abc1234", [], "init")]} loadFiles={loadFiles} />);
    const row = screen.getByRole("button", { name: /init/ });
    expect(row).toHaveAttribute("aria-expanded", "false");

    fireEvent.contextMenu(row, { clientX: 12, clientY: 12 });
    expect(await screen.findByRole("menu")).toBeInTheDocument();
    expect(row).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("src/x.ts")).toBeNull();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    row.focus();
    await userEvent.keyboard("{Enter}");
    expect(row).toHaveAttribute("aria-expanded", "true");
    expect(await screen.findByText("src/x.ts")).toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    expect(row).toHaveAttribute("aria-expanded", "false");

    await userEvent.keyboard(" ");
    expect(row).toHaveAttribute("aria-expanded", "true");
  });

  it("copes with loading, empty and failing file lists", async () => {
    const { rerender } = render(<HistoryView commits={null} loadFiles={vi.fn()} />);
    expect(screen.getByText("Loading history…")).toBeInTheDocument();
    rerender(<HistoryView commits={[]} loadFiles={vi.fn()} />);
    expect(screen.getByText("No commits yet.")).toBeInTheDocument();
    rerender(<HistoryView commits={[c("abc1234", [], "init")]} loadFiles={vi.fn(async () => { throw new Error("x"); })} />);
    await userEvent.click(screen.getByRole("button", { name: /init/ }));
    expect(await screen.findByText("Could not read the files.")).toBeInTheDocument();
  });

  const branches = { current: "main", local: ["main", "feature"], remote: ["release"] };
  const openOn = async (el: Element) => {
    fireEvent.contextMenu(el, { clientX: 12, clientY: 12 });
    return screen.findByRole("menu");
  };

  it("A4/R4: a local branch label offers Switch, Rename, Delete and Copy; a remote label offers Copy ref name", async () => {
    const onBranchAction = vi.fn();
    render(
      <HistoryView
        commits={[c("abc1234", [], "init", ["main", "feature", "origin/release", "tag: v1"])]}
        loadFiles={vi.fn(async () => [])}
        branches={branches}
        onBranchAction={onBranchAction}
      />,
    );

    // "feature" is local and not checked out, so all three actions are offered.
    const menu = await openOn(screen.getByRole("button", { name: "feature" }));
    for (const name of ["Switch", "Rename", "Delete"]) {
      expect(within(menu).getByRole("menuitem", { name })).toBeInTheDocument();
    }

    await userEvent.click(within(menu).getByRole("menuitem", { name: "Rename" }));
    expect(onBranchAction).toHaveBeenCalledWith("rename", "feature");

    // The current branch is local but cannot be deleted (R2, R7).
    const current = await openOn(screen.getByRole("button", { name: "main" }));
    expect(within(current).queryByRole("menuitem", { name: "Delete" })).toBeNull();
    expect(within(current).getByRole("menuitem", { name: "Switch" })).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Escape}");

    // A remote-tracking label is a right-click target too: it offers only Copy ref name (R4).
    fireEvent.contextMenu(screen.getByText("origin/release"), { clientX: 12, clientY: 12 });
    const remote = await screen.findByRole("menu");
    expect(within(remote).getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Copy ref name"]);
    await userEvent.click(within(remote).getByRole("menuitem", { name: "Copy ref name" }));
    expect(clip.copyText).toHaveBeenCalledWith("origin/release");
  });

  it("R6/R7: a tag label offers Push tag, Delete tag and Delete tag on remote", async () => {
    const onTagAction = vi.fn();
    render(
      <HistoryView
        commits={[c("abc1234", [], "init", ["main", "tag: v1"])]}
        loadFiles={vi.fn(async () => [])}
        branches={branches}
        onTagAction={onTagAction}
      />,
    );

    const label = screen.getByRole("button", { name: "tag: v1" });
    expect(label).toHaveAttribute("aria-haspopup", "menu");
    const menu = await openOn(label);
    for (const name of ["Push tag", "Delete tag", "Delete tag on remote"]) {
      expect(within(menu).getByRole("menuitem", { name })).toBeInTheDocument();
    }

    await userEvent.click(within(menu).getByRole("menuitem", { name: "Delete tag on remote" }));
    expect(onTagAction).toHaveBeenCalledWith("delete-remote", "v1");
  });

  it("R7: in detached HEAD the current commit also offers New branch here", async () => {
    const onCommitAction = vi.fn();
    render(
      <HistoryView
        commits={[c("abc1234ffff", [], "init")]}
        loadFiles={vi.fn(async () => [])}
        detached
        head="abc1234"
        onCommitAction={onCommitAction}
      />,
    );

    const menu = await openOn(screen.getByRole("button", { name: /init/ }));
    await userEvent.click(within(menu).getByRole("menuitem", { name: "New branch here" }));
    expect(onCommitAction).toHaveBeenCalledWith("branch-here", "abc1234ffff");
  });

  it("R7: a commit that is not the detached HEAD gets no New branch here", async () => {
    render(
      <HistoryView
        commits={[c("bbbbbbb2", [], "newer"), c("aaaaaaa1", [], "older")]}
        loadFiles={vi.fn(async () => [])}
        detached
        head="bbbbbbb"
      />,
    );

    const menu = await openOn(screen.getByRole("button", { name: /older/ }));
    expect(within(menu).queryByRole("menuitem", { name: "New branch here" })).toBeNull();
    expect(within(menu).getByRole("menuitem", { name: "New branch from this commit" })).toBeInTheDocument();
  });

  it("A4: a local branch label opens its menu on click and Enter and says it has a menu", async () => {
    const onBranchAction = vi.fn();
    render(
      <HistoryView
        commits={[c("abc1234", [], "init", ["feature"])]}
        loadFiles={vi.fn(async () => [])}
        branches={branches}
        onBranchAction={onBranchAction}
      />,
    );
    const label = screen.getByRole("button", { name: "feature" });
    expect(label).toHaveAttribute("aria-haspopup", "menu");

    await userEvent.click(label);
    const menu = await screen.findByRole("menu");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Rename" }));
    expect(onBranchAction).toHaveBeenCalledWith("rename", "feature");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    label.focus();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByRole("menu")).toBeInTheDocument();
  });

  it("R7: arrow keys move through the menu and Enter runs the highlighted action", async () => {
    const onBranchAction = vi.fn();
    render(
      <HistoryView
        commits={[c("abc1234", [], "init", ["feature"])]}
        loadFiles={vi.fn(async () => [])}
        branches={branches}
        onBranchAction={onBranchAction}
      />,
    );

    const menu = await openOn(screen.getByRole("button", { name: "feature" }));
    expect(within(menu).getByRole("menuitem", { name: "Switch" })).toBeInTheDocument();
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard("{Enter}");
    expect(onBranchAction).toHaveBeenCalledWith("rename", "feature");
  });

  it("R7: Shift+F10 opens the same menu on a focused label and Escape returns focus", async () => {
    render(
      <HistoryView
        commits={[c("abc1234", [], "init", ["feature"])]}
        loadFiles={vi.fn(async () => [])}
        branches={branches}
        onBranchAction={vi.fn()}
      />,
    );

    const label = screen.getByRole("button", { name: "feature" });
    label.focus();
    fireEvent.keyDown(label, { key: "F10", shiftKey: true });
    expect(await screen.findByRole("menu")).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(label).toHaveFocus();
  });

  it("R8: a menu action that opens a dialog leaves focus in the dialog, not on the row behind it", async () => {
    function Harness() {
      const [request, setRequest] = useState<GitDialogRequest | null>(null);
      return (
        <>
          <HistoryView
            commits={[c("abc1234", [], "init")]}
            loadFiles={vi.fn(async () => [])}
            branches={branches}
            onCommitAction={(_action, hash) =>
              setRequest({ kind: "create-branch", startPoint: hash, label: "New branch from this commit" })
            }
          />
          {request && <GitDialogs git={controller()} request={request} onClose={() => setRequest(null)} />}
        </>
      );
    }

    render(<Harness />);
    fireEvent.contextMenu(screen.getByRole("button", { name: /init/ }), { clientX: 12, clientY: 12 });
    const menu = await screen.findByRole("menu");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "New branch from this commit" }));

    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  });

  it("R7: right-clicking a commit row offers New branch and New tag on that commit", async () => {
    const onCommitAction = vi.fn();
    render(
      <HistoryView
        commits={[c("abc1234", [], "init")]}
        loadFiles={vi.fn(async () => [])}
        branches={branches}
        onCommitAction={onCommitAction}
      />,
    );

    const menu = await openOn(screen.getByRole("button", { name: /init/ }));
    await userEvent.click(within(menu).getByRole("menuitem", { name: "New branch from this commit" }));
    expect(onCommitAction).toHaveBeenCalledWith("branch", "abc1234");

    const again = await openOn(screen.getByRole("button", { name: /init/ }));
    await userEvent.click(within(again).getByRole("menuitem", { name: "New tag on this commit" }));
    expect(onCommitAction).toHaveBeenCalledWith("tag", "abc1234");
  });

  it("R1: right-clicking a commit offers Check out and Merge into the current branch", async () => {
    const onCommitAction = vi.fn();
    render(
      <HistoryView
        commits={[c("abc1234", [], "init")]}
        loadFiles={vi.fn(async () => [])}
        branches={branches}
        onCommitAction={onCommitAction}
      />,
    );

    const menu = await openOn(screen.getByRole("button", { name: /init/ }));
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Check out this commit" }));
    expect(onCommitAction).toHaveBeenCalledWith("checkout", "abc1234");

    const again = await openOn(screen.getByRole("button", { name: /init/ }));
    await userEvent.click(within(again).getByRole("menuitem", { name: "Merge into current branch" }));
    expect(onCommitAction).toHaveBeenCalledWith("merge", "abc1234");
  });

  it("R1: a detached HEAD offers Check out but not Merge", async () => {
    render(
      <HistoryView
        commits={[c("abc1234", [], "init")]}
        loadFiles={vi.fn(async () => [])}
        detached
        head="abc1234"
      />,
    );

    const menu = await openOn(screen.getByRole("button", { name: /init/ }));
    expect(within(menu).getByRole("menuitem", { name: "Check out this commit" })).toBeInTheDocument();
    expect(within(menu).queryByRole("menuitem", { name: "Merge into current branch" })).toBeNull();
  });

  it("R1: a local branch offers Merge into the current branch, but the checked-out branch does not", async () => {
    const onBranchAction = vi.fn();
    render(
      <HistoryView
        commits={[c("abc1234", [], "init", ["main", "feature"])]}
        loadFiles={vi.fn(async () => [])}
        branches={branches}
        onBranchAction={onBranchAction}
      />,
    );

    const menu = await openOn(screen.getByRole("button", { name: "feature" }));
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Merge into current branch" }));
    expect(onBranchAction).toHaveBeenCalledWith("merge", "feature");

    const current = await openOn(screen.getByRole("button", { name: "main" }));
    expect(within(current).queryByRole("menuitem", { name: "Merge into current branch" })).toBeNull();
  });

  it("R11: the checked-out branch never offers Merge, so no History path merges it into itself", async () => {
    render(
      <HistoryView
        commits={[c("abc1234", [], "init", ["main"])]}
        loadFiles={vi.fn(async () => [])}
        branches={branches}
      />,
    );

    const menu = await openOn(screen.getByRole("button", { name: "main" }));
    expect(within(menu).queryByRole("menuitem", { name: "Merge into current branch" })).toBeNull();
  });

  it("R12: the focused commit's keyboard menu offers Check out this commit", async () => {
    const onCommitAction = vi.fn();
    render(
      <HistoryView
        commits={[c("abc1234", [], "init")]}
        loadFiles={vi.fn(async () => [])}
        branches={branches}
        onCommitAction={onCommitAction}
      />,
    );

    const row = screen.getByRole("button", { name: /init/ });
    row.focus();
    fireEvent.keyDown(row, { key: "F10", shiftKey: true });
    const menu = await screen.findByRole("menu");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Check out this commit" }));
    expect(onCommitAction).toHaveBeenCalledWith("checkout", "abc1234");
  });

  it("R1: right-clicking text or empty space where no action applies shows no menu", async () => {
    render(
      <HistoryView commits={[c("abc1234", [], "init")]} loadFiles={vi.fn(async () => [])} branches={branches} />,
    );
    fireEvent.contextMenu(screen.getByRole("list", { name: "Commit history" }), { clientX: 10, clientY: 10 });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("R16: while an operation runs the Merge and Check out menu items are disabled but keep their names", async () => {
    render(
      <HistoryView
        commits={[c("abc1234", [], "init")]}
        loadFiles={vi.fn(async () => [])}
        branches={branches}
        busy
        onCommitAction={vi.fn()}
      />,
    );

    const menu = await openOn(screen.getByRole("button", { name: /init/ }));
    expect(within(menu).getByRole("menuitem", { name: "Check out this commit" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(within(menu).getByRole("menuitem", { name: "Merge into current branch" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("R15/R16: while an operation runs every History menu action (commit, branch, tag) is disabled", async () => {
    const onBranchAction = vi.fn();
    const onCommitAction = vi.fn();
    const onTagAction = vi.fn();
    render(
      <HistoryView
        commits={[c("abc1234", [], "init", ["main", "feature", "tag: v1"])]}
        loadFiles={vi.fn(async () => [])}
        branches={branches}
        busy
        onBranchAction={onBranchAction}
        onCommitAction={onCommitAction}
        onTagAction={onTagAction}
      />,
    );

    const commitMenu = await openOn(screen.getByRole("button", { name: /init/ }));
    for (const name of [
      "New branch from this commit",
      "New tag on this commit",
      "Check out this commit",
      "Merge into current branch",
    ]) {
      expect(within(commitMenu).getByRole("menuitem", { name })).toHaveAttribute("aria-disabled", "true");
    }
    await userEvent.keyboard("{Escape}");

    const branchMenu = await openOn(screen.getByRole("button", { name: "feature" }));
    for (const name of ["Switch", "Rename", "Delete", "Merge into current branch"]) {
      expect(within(branchMenu).getByRole("menuitem", { name })).toHaveAttribute("aria-disabled", "true");
    }
    await userEvent.keyboard("{Escape}");

    const tagMenu = await openOn(screen.getByRole("button", { name: "tag: v1" }));
    for (const name of ["Push tag", "Delete tag", "Delete tag on remote"]) {
      expect(within(tagMenu).getByRole("menuitem", { name })).toHaveAttribute("aria-disabled", "true");
    }

    await userEvent.click(within(tagMenu).getByRole("menuitem", { name: "Push tag" }));
    expect(onTagAction).not.toHaveBeenCalled();
    expect(onBranchAction).not.toHaveBeenCalled();
    expect(onCommitAction).not.toHaveBeenCalled();
  });
});

// The controller and screen suites mock src/api/tauri, so a mistyped command or argument name would
// pass them and only fail at runtime. These assert the real wrappers against the command names and
// argument names registered in src-tauri/src/commands.rs and src-tauri/src/lib.rs.
describe("src/api boundary for the new Git commands (R1, R4)", () => {
  const realApi = () => vi.importActual<typeof import("../../api/tauri")>("../../api/tauri");

  beforeEach(() => {
    invokeBoundary.mockReset();
  });

  it("R1: gitMerge invokes git_merge with the workspace id and merge target", async () => {
    invokeBoundary.mockResolvedValue({ status: "alreadyUpToDate", message: "Already up to date." });
    const { api } = await realApi();
    await api.gitMerge("ws-1", "feature/login");
    expect(invokeBoundary).toHaveBeenCalledWith("git_merge", { workspaceId: "ws-1", target: "feature/login" });
  });

  it("R1: gitCheckoutCommit invokes git_checkout_commit with the workspace id and commit", async () => {
    invokeBoundary.mockResolvedValue(undefined);
    const { api } = await realApi();
    await api.gitCheckoutCommit("ws-1", "abc1234");
    expect(invokeBoundary).toHaveBeenCalledWith("git_checkout_commit", { workspaceId: "ws-1", commit: "abc1234" });
  });

  it("R4: gitStage invokes git_stage with the workspace id and path", async () => {
    invokeBoundary.mockResolvedValue(undefined);
    const { api } = await realApi();
    await api.gitStage("ws-1", "src/app.ts");
    expect(invokeBoundary).toHaveBeenCalledWith("git_stage", { workspaceId: "ws-1", path: "src/app.ts" });
  });

  it("R4: gitUnstage invokes git_unstage with the workspace id and path", async () => {
    invokeBoundary.mockResolvedValue(undefined);
    const { api } = await realApi();
    await api.gitUnstage("ws-1", "src/app.ts");
    expect(invokeBoundary).toHaveBeenCalledWith("git_unstage", { workspaceId: "ws-1", path: "src/app.ts" });
  });

  it("R4: gitDiscard invokes git_discard with the workspace id and path", async () => {
    invokeBoundary.mockResolvedValue(undefined);
    const { api } = await realApi();
    await api.gitDiscard("ws-1", "src/app.ts");
    expect(invokeBoundary).toHaveBeenCalledWith("git_discard", { workspaceId: "ws-1", path: "src/app.ts" });
  });
});

// The floating context menu must be stacked ABOVE the shared side pane's fixed host, so it is
// checked in the real stylesheet rather than only as a DOM node (R1).
const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
const readCss = (path: string) => readFileSync(`${cwd}/${path}`, "utf8");
const escapeSelector = (selector: string) => selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const cssRule = (source: string, selector: string): string =>
  new RegExp(`${escapeSelector(selector)}\\s*\\{([^}]*)\\}`).exec(source)?.[1] ?? "";
const declarationStart = "(?:^|;|\\*/)\\s*";
const declaration = (block: string, property: string): string =>
  new RegExp(`${declarationStart}${property}\\s*:\\s*([^;]+);`).exec(block)?.[1]?.trim() ?? "";

describe("Git context menu layering (R1)", () => {
  it("R1: the floating Git menu has its own class above the shared side pane, with content sizing and bounded height", () => {
    const gitCss = readCss("src/features/git/Git.module.css");
    const gitMenu = cssRule(gitCss, ".gitMenu");
    const paneZ = Number(declaration(cssRule(readCss("src/features/apps/SidePane.module.css"), ".overlay"), "z-index"));
    expect(paneZ).toBe(50);
    expect(Number(declaration(gitMenu, "z-index"))).toBeGreaterThan(paneZ);
    expect(declaration(gitMenu, "width")).toBe("auto");
    expect(declaration(gitMenu, "width")).not.toBe("100%");
    expect(declaration(gitMenu, "max-width")).toContain("100vw");
    expect(declaration(gitMenu, "max-height")).toContain("100vh");
    expect(declaration(gitMenu, "overflow-y")).toBe("auto");

    // The inline branch panel keeps its full-width size, and the other overlays keep their layers.
    expect(declaration(cssRule(gitCss, ".menu"), "width")).toBe("100%");
    expect(declaration(cssRule(readCss("src/features/terminals/TabContextMenu.module.css"), ".menu"), "z-index")).toBe("40");
    expect(declaration(cssRule(readCss("src/features/explorer/ExplorerPanel.module.css"), ".menu"), "z-index")).toBe("40");
    expect(
      declaration(cssRule(readCss("src/features/command-palette/CommandPalette.module.css"), ".backdrop"), "z-index"),
    ).toBe("60");
  });

  it("R1: right-clicking a commit in the History tree opens the floating gitMenu and runs its action", async () => {
    const onCommitAction = vi.fn();
    render(
      <HistoryView
        commits={[{ hash: "abc1234", short: "abc1234", parents: [], subject: "init", author: "Nyingi", date: 1, refs: [] }]}
        loadFiles={vi.fn(async () => [])}
        branches={{ current: "main", local: ["main"], remote: [] }}
        onCommitAction={onCommitAction}
      />,
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: /init/ }), { clientX: 10, clientY: 10 });
    const menu = await screen.findByRole("menu", { name: "Git actions" });
    expect(menu.className).toContain("gitMenu");
    expect(menu.className).not.toBe("menu");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "New branch from this commit" }));
    expect(onCommitAction).toHaveBeenCalledWith("branch", "abc1234");
  });

  it("R1: right-clicking a file in the Changes list opens the floating gitMenu and runs its action", async () => {
    const onStage = vi.fn();
    render(
      <ChangesView
        files={[{ path: "src/a.ts", status: "M", staged: false, conflict: false }]}
        busy={false}
        onCommit={vi.fn()}
        onStage={onStage}
        onRequest={vi.fn()}
      />,
    );
    fireEvent.contextMenu(screen.getByLabelText("src/a.ts"), { clientX: 10, clientY: 10 });
    const menu = await screen.findByRole("menu", { name: "Changed file actions" });
    expect(menu.className).toContain("gitMenu");
    expect(menu.className).not.toBe("menu");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Stage" }));
    expect(onStage).toHaveBeenCalledWith("src/a.ts");
  });

  it("R1: right-clicking an entry in the branch pane opens the floating gitMenu and runs its action", async () => {
    const onRename = vi.fn();
    render(
      <BranchMenu
        branches={{ current: "main", local: ["main", "feature/login"], remote: [] }}
        onPick={vi.fn()}
        onClose={vi.fn()}
        onCreate={vi.fn()}
        onRename={onRename}
        onDelete={vi.fn()}
      />,
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "feature/login" }), { clientX: 10, clientY: 10 });
    const menu = await screen.findByRole("menu", { name: "Branch actions" });
    expect(menu.className).toContain("gitMenu");
    expect(menu.className).not.toBe("menu");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Rename" }));
    expect(onRename).toHaveBeenCalledWith("feature/login");
  });

  it("R1: right-clicking near the right or bottom edge keeps the menu in its fixed, bounded popper", async () => {
    render(
      <ChangesView
        files={[{ path: "src/a.ts", status: "M", staged: false, conflict: false }]}
        busy={false}
        onCommit={vi.fn()}
        onStage={vi.fn()}
      />,
    );
    fireEvent.contextMenu(screen.getByLabelText("src/a.ts"), {
      clientX: (window.innerWidth || 1024) - 1,
      clientY: (window.innerHeight || 768) - 1,
    });
    const menu = await screen.findByRole("menu", { name: "Changed file actions" });
    const wrapper = menu.closest("[data-radix-popper-content-wrapper]") as HTMLElement | null;
    expect(wrapper).not.toBeNull();
    expect(wrapper?.style.position).toBe("fixed");
  });
});

describe("git row Copy actions (R4)", () => {
  const commit = (hash: string, short: string, refs: string[] = []): CommitInfo => ({
    hash,
    short,
    parents: [],
    subject: "subject",
    author: "Nyingi",
    date: 1,
    refs,
  });
  const branches = { current: "main", local: ["main", "feature"], remote: ["release"] };

  const open = async (el: Element, name: string | RegExp) => {
    fireEvent.contextMenu(el, { clientX: 12, clientY: 12 });
    const menu = await screen.findByRole("menu");
    if (typeof name === "string") expect(menu).toHaveAccessibleName(name);
    return menu;
  };

  it("R4: a commit copies its full hash while keeping every existing commit action", async () => {
    const full = "0123456789abcdef0123456789abcdef01234567";
    const onCommitAction = vi.fn();
    render(
      <HistoryView
        commits={[commit(full, "0123456")]}
        loadFiles={vi.fn(async () => [])}
        branches={branches}
        onCommitAction={onCommitAction}
      />,
    );
    const menu = await open(screen.getByRole("button", { name: /subject/ }), "Git actions");
    for (const name of ["New branch from this commit", "New tag on this commit", "Check out this commit", "Merge into current branch"]) {
      expect(within(menu).getByRole("menuitem", { name })).toBeInTheDocument();
    }
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Copy commit hash" }));
    expect(clip.copyText).toHaveBeenCalledWith(full);
    expect(onCommitAction).not.toHaveBeenCalled();
  });

  it("R4: a branch copies its name even when it is the current branch with no other enabled action", async () => {
    render(
      <HistoryView
        commits={[commit("abc1234", "abc1234", ["main"])]}
        loadFiles={vi.fn(async () => [])}
        branches={branches}
      />,
    );
    const menu = await open(screen.getByRole("button", { name: "main" }), "Git actions");
    expect(within(menu).getByRole("menuitem", { name: "Switch" })).toHaveAttribute("aria-disabled", "true");
    expect(within(menu).queryByRole("menuitem", { name: "Delete" })).toBeNull();
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Copy branch name" }));
    expect(clip.copyText).toHaveBeenCalledWith("main");
  });

  it("R4: a tag copies the tag name without the 'tag: ' display prefix and keeps existing tag actions", async () => {
    render(
      <HistoryView
        commits={[commit("abc1234", "abc1234", ["tag: v1.2.3"])]}
        loadFiles={vi.fn(async () => [])}
        branches={branches}
      />,
    );
    const menu = await open(screen.getByRole("button", { name: "tag: v1.2.3" }), "Git actions");
    for (const name of ["Push tag", "Delete tag", "Delete tag on remote"]) {
      expect(within(menu).getByRole("menuitem", { name })).toBeInTheDocument();
    }
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Copy tag name" }));
    expect(clip.copyText).toHaveBeenCalledWith("v1.2.3");
  });

  it("R4: a remote ref in History is a keyboard reachable target that copies its ref name", async () => {
    render(
      <HistoryView
        commits={[commit("abc1234", "abc1234", ["origin/release"])]}
        loadFiles={vi.fn(async () => [])}
        branches={branches}
      />,
    );
    const label = screen.getByRole("button", { name: "origin/release" });
    label.focus();
    fireEvent.keyDown(label, { key: "F10", shiftKey: true });
    const menu = await screen.findByRole("menu", { name: "Git actions" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Copy ref name" }));
    expect(clip.copyText).toHaveBeenCalledWith("origin/release");
    expect(label).toHaveFocus();
  });

  it("R4: a local branch in the branch picker copies its name alongside the existing actions", async () => {
    render(
      <BranchMenu
        branches={branches}
        onPick={vi.fn()}
        onClose={vi.fn()}
        onRename={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    const dialog = within(screen.getByRole("dialog", { name: "Switch branch" }));
    const menu = await open(dialog.getByRole("button", { name: "feature" }), "Branch actions");
    for (const name of ["Switch", "Rename", "Delete", "Copy branch name"]) {
      expect(within(menu).getByRole("menuitem", { name })).toBeInTheDocument();
    }
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Copy branch name" }));
    expect(clip.copyText).toHaveBeenCalledWith("feature");
  });

  it("R4: a remote branch in the branch picker is a right-click target that copies its branch name", async () => {
    const onPick = vi.fn();
    render(<BranchMenu branches={branches} onPick={onPick} onClose={vi.fn()} />);
    const dialog = within(screen.getByRole("dialog", { name: "Switch branch" }));
    const menu = await open(dialog.getByRole("button", { name: /release/ }), "Branch actions");
    expect(within(menu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Copy branch name"]);
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Copy branch name" }));
    expect(clip.copyText).toHaveBeenCalledWith("release");
    expect(onPick).not.toHaveBeenCalled();
  });

  it("R4: every changed file, staged, unstaged or conflicted, copies its exact path and keeps existing actions", async () => {
    const files: FileChange[] = [
      { path: "src/unstaged.ts", status: "M", staged: false, conflict: false },
      { path: "src/staged.ts", status: "M", staged: true, conflict: false },
      { path: "src/conflict.ts", status: "U", staged: false, conflict: true },
    ];
    render(
      <ChangesView
        files={files}
        busy
        onCommit={vi.fn()}
        onStage={vi.fn()}
        onUnstage={vi.fn()}
        onRequest={vi.fn()}
      />,
    );

    const unstaged = await open(screen.getByLabelText("src/unstaged.ts"), "Changed file actions");
    for (const name of ["Stage", "Discard", "Copy path"]) {
      expect(within(unstaged).getByRole("menuitem", { name })).toBeInTheDocument();
    }
    await userEvent.click(within(unstaged).getByRole("menuitem", { name: "Copy path" }));
    expect(clip.copyText).toHaveBeenCalledWith("src/unstaged.ts");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    const staged = await open(screen.getByLabelText("src/staged.ts"), "Changed file actions");
    for (const name of ["Unstage", "Discard", "Copy path"]) {
      expect(within(staged).getByRole("menuitem", { name })).toBeInTheDocument();
    }
    await userEvent.click(within(staged).getByRole("menuitem", { name: "Copy path" }));
    expect(clip.copyText).toHaveBeenCalledWith("src/staged.ts");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    const conflicted = await open(screen.getByLabelText("src/conflict.ts"), "Changed file actions");
    expect(within(conflicted).getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Copy path"]);
    await userEvent.click(within(conflicted).getByRole("menuitem", { name: "Copy path" }));
    expect(clip.copyText).toHaveBeenCalledWith("src/conflict.ts");
  });
});
