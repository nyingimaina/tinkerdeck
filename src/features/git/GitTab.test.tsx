import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CommitInfo, FileChange, RepoInfo } from "../../state/git";
import type { GitController } from "../../state/useGit";
// Explicit .tsx: on a case-insensitive filesystem an extensionless "./GitTab" resolves to gitTab.ts first.
import { GitTab } from "./GitTab.tsx";
import { taskRegistry } from "../../shared/tasks/taskRegistry";

vi.mock("../../api/tauri", () => ({ api: {}, errorText: (e: unknown) => String(e) }));

const info = (o: Partial<RepoInfo> = {}): RepoInfo => ({
  toplevel: "C:\\r",
  branch: "main",
  detached: false,
  head: "abc1234",
  dirty: false,
  hasUpstream: true,
  ahead: 1,
  behind: 2,
  ...o,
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

const commit = (hash: string, refs: string[] = []): CommitInfo => ({
  hash,
  short: hash.slice(0, 7),
  parents: [],
  subject: "init",
  author: "Nyingi",
  date: Math.floor(Date.now() / 1000) - 60,
  refs,
});

const file: FileChange = { path: "src/a.ts", status: "M", staged: false, conflict: false };

const handlers = () => ({
  onTab: vi.fn(),
  onSwitch: vi.fn(),
  onOpenConsole: vi.fn(),
  onRequest: vi.fn(),
  onRefresh: vi.fn(),
  onCommitted: vi.fn(),
});

describe("GitTab", () => {
  beforeEach(() => taskRegistry.reset());

  it("R3: the Git tab body holds the views, branch menu, refresh, sync tools, actions and status", async () => {
    const git = controller({ changes: [] });
    const h = { ...handlers(), onRefresh: vi.fn() };
    render(<GitTab git={git} tab="changes" {...h} />);

    const region = screen.getByRole("region", { name: "Git" });
    expect(region).toHaveAttribute("aria-busy", "false");
    expect(screen.getByRole("tab", { name: "Changes" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "History" })).toHaveAttribute("aria-selected", "false");
    expect(screen.getByText(/Nothing to commit/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await userEvent.click(screen.getByRole("button", { name: "Fetch" }));
    await userEvent.click(screen.getByRole("button", { name: /Pull/ }));
    await userEvent.click(screen.getByRole("button", { name: /Push/ }));
    await userEvent.click(screen.getByRole("button", { name: /Sync/ }));
    expect(h.onRefresh).toHaveBeenCalledTimes(1);
    expect([git.fetch, git.pull, git.push, git.sync].map((f) => (f as ReturnType<typeof vi.fn>).mock.calls.length)).toEqual([
      1, 1, 1, 1,
    ]);
  });

  it("R3: the Changes/History tabs and toolbar actions report the chosen view, and Console opens the console", async () => {
    const git = controller({ changes: [], info: info({ dirty: true }) });
    const h = handlers();
    render(<GitTab git={git} tab="changes" {...h} />);

    await userEvent.click(screen.getByRole("tab", { name: "History" }));
    expect(h.onTab).toHaveBeenLastCalledWith("history");
    await userEvent.click(screen.getByRole("tab", { name: "Changes" }));
    expect(h.onTab).toHaveBeenLastCalledWith("changes");
    await userEvent.click(screen.getByRole("button", { name: /Changes/ }));
    expect(h.onTab).toHaveBeenLastCalledWith("changes");
    await userEvent.click(screen.getByRole("button", { name: "History" }));
    expect(h.onTab).toHaveBeenLastCalledWith("history");
    await userEvent.click(screen.getByRole("button", { name: /Console/ }));
    expect(h.onOpenConsole).toHaveBeenCalledTimes(1);
  });

  it("R3: refreshing without a parent refresh runs the controller's own refresh", async () => {
    const git = controller({ changes: [] });
    render(<GitTab git={git} tab="changes" onSwitch={vi.fn()} onOpenConsole={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(git.refresh).toHaveBeenCalledTimes(1);
  });

  it("R3: the branch menu switches, creates, renames, deletes and merges through the dialog host", async () => {
    const git = controller({ changes: [] });
    const h = handlers();
    render(<GitTab git={git} tab="changes" {...h} />);

    const openMenu = async () => {
      await userEvent.click(screen.getByRole("button", { name: /Switch branch, current main/ }));
      expect(git.loadBranches).toHaveBeenCalled();
      return within(screen.getByRole("dialog", { name: "Switch branch" }));
    };

    let menu = await openMenu();
    expect(menu.getByRole("button", { name: /✓ main/ })).toBeDisabled();
    expect(menu.getByText(/On the remote/)).toBeInTheDocument();
    await userEvent.click(menu.getByRole("button", { name: "feature/login" }));
    expect(h.onSwitch).toHaveBeenCalledWith("feature/login");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(git.watchBranches).toHaveBeenCalledWith(false);

    menu = await openMenu();
    await userEvent.click(menu.getByRole("button", { name: "New branch" }));
    expect(h.onRequest).toHaveBeenCalledWith({
      kind: "create-branch",
      startPoint: "main",
      label: "New branch",
      switchTo: false,
    });

    menu = await openMenu();
    await userEvent.click(menu.getByRole("button", { name: "Rename feature/login" }));
    expect(h.onRequest).toHaveBeenCalledWith({ kind: "rename-branch", name: "feature/login" });

    menu = await openMenu();
    await userEvent.click(menu.getByRole("button", { name: "Delete feature/login" }));
    expect(h.onRequest).toHaveBeenCalledWith({ kind: "delete-branch", name: "feature/login" });

    menu = await openMenu();
    fireEvent.contextMenu(menu.getByRole("button", { name: "feature/login" }), { clientX: 10, clientY: 10 });
    const ctx = await screen.findByRole("menu", { name: "Branch actions" });
    await userEvent.click(within(ctx).getByRole("menuitem", { name: "Merge into current branch" }));
    expect(git.merge).toHaveBeenCalledWith("feature/login");
  });

  it("R3: without a dialog host the branch menu keeps merge but offers no create, rename or delete", async () => {
    const git = controller({ changes: [] });
    render(<GitTab git={git} tab="changes" onSwitch={vi.fn()} onOpenConsole={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /Switch branch, current main/ }));
    const menu = within(screen.getByRole("dialog", { name: "Switch branch" }));
    expect(menu.queryByRole("button", { name: "New branch" })).toBeNull();
    expect(menu.queryByRole("button", { name: /Rename/ })).toBeNull();
    expect(menu.queryByRole("button", { name: /Delete/ })).toBeNull();

    fireEvent.contextMenu(menu.getByRole("button", { name: "feature/login" }), { clientX: 10, clientY: 10 });
    const ctx = await screen.findByRole("menu", { name: "Branch actions" });
    await userEvent.click(within(ctx).getByRole("menuitem", { name: "Merge into current branch" }));
    expect(git.merge).toHaveBeenCalledWith("feature/login");
  });

  it("R3: shows detached HEAD, no-upstream, dirty and no-commits states in the branch controls", () => {
    const git = controller({
      info: info({ branch: null, detached: true, head: "abc1234", hasUpstream: false }),
      changes: [],
    });
    const h = handlers();
    const { rerender } = render(<GitTab git={git} tab="changes" {...h} />);

    expect(screen.getByRole("button", { name: /Switch branch/ })).toHaveTextContent("detached @ abc1234");
    expect(screen.getByLabelText("Ahead and behind")).toHaveTextContent("no upstream");
    for (const name of [/Pull/, /Push/, /Sync/]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }

    rerender(<GitTab git={{ ...git, info: info({ branch: null, detached: false, hasUpstream: false }) }} tab="changes" {...h} />);
    expect(screen.getByRole("button", { name: /Switch branch/ })).toHaveTextContent("no commits yet");

    rerender(
      <GitTab git={{ ...git, info: info({ branch: "main", dirty: true, hasUpstream: true, ahead: 2, behind: 3 }) }} tab="changes" {...h} />,
    );
    expect(screen.getByRole("button", { name: /Switch branch, current main/ })).toHaveTextContent("main ●");
    expect(screen.getByLabelText("Ahead and behind")).toHaveTextContent(/2\D+3/);
    expect(screen.getByRole("button", { name: /Pull/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Push/ })).toBeEnabled();
  });

  it("R3: shows the busy status and dismissable message display", async () => {
    const git = controller({
      changes: [],
      busy: "Merge",
      message: { kind: "error", text: "Your local changes would be overwritten." },
    });
    const h = handlers();
    const { rerender } = render(<GitTab git={git} tab="changes" {...h} />);

    expect(screen.getByRole("region", { name: "Git" })).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("status")).toHaveTextContent("Merge…");
    expect(screen.getByRole("alert")).toHaveTextContent("Your local changes would be overwritten.");
    await userEvent.click(screen.getByRole("button", { name: "Dismiss message" }));
    expect(git.dismiss).toHaveBeenCalledTimes(1);

    rerender(
      <GitTab
        git={{ ...git, busy: null, message: { kind: "ok", text: "Fetch done." } }}
        tab="changes"
        {...h}
      />,
    );
    expect(screen.getByRole("region", { name: "Git" })).toHaveAttribute("aria-busy", "false");
    expect(screen.getByRole("status")).toHaveTextContent("Fetch done.");
  });

  it("R3: loads the selected view when active and reports the History tab choice", async () => {
    const git = controller({ changes: [], commits: [], branches: { current: "main", local: ["main"], remote: [] } });
    const h = handlers();
    const { rerender } = render(<GitTab git={git} tab="changes" {...h} />);
    await waitFor(() => expect(git.loadChanges).toHaveBeenCalledTimes(1));
    expect(git.loadHistory).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("tab", { name: "History" }));
    expect(h.onTab).toHaveBeenCalledWith("history");

    rerender(<GitTab git={git} tab="history" {...h} />);
    await waitFor(() => expect(git.loadHistory).toHaveBeenCalledTimes(1));
    expect(git.loadBranches).toHaveBeenCalledTimes(1);
    expect(screen.getByText("No commits yet.")).toBeInTheDocument();
  });

  it("R3: in a workspace with no Git repository the tab still shows the existing empty views", () => {
    const git = controller({ info: null, changes: [], commits: [] });
    const h = handlers();
    const { rerender } = render(<GitTab git={git} tab="changes" {...h} />);

    expect(screen.getByRole("region", { name: "Git" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Changes" })).toBeInTheDocument();
    expect(screen.getByText(/Nothing to commit/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Switch branch/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();

    rerender(<GitTab git={git} tab="history" {...h} />);
    expect(screen.getByText("No commits yet.")).toBeInTheDocument();
  });

  it("R3: History keeps its branch, commit and tag actions and routes them to the controller and dialog host", async () => {
    const git = controller({
      commits: [commit("abc1234", ["main", "feature", "tag: v1"])],
      branches: { current: "main", local: ["main", "feature"], remote: [] },
    });
    const h = handlers();
    render(<GitTab git={git} tab="history" {...h} />);

    const openCommitMenu = async () => {
      fireEvent.contextMenu(await screen.findByRole("button", { name: /init/ }), { clientX: 10, clientY: 10 });
      return screen.findByRole("menu", { name: "Git actions" });
    };
    const pick = async (menu: HTMLElement, name: string) => {
      await userEvent.click(within(menu).getByRole("menuitem", { name }));
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    };

    await pick(await openCommitMenu(), "New tag on this commit");
    expect(h.onRequest).toHaveBeenLastCalledWith({ kind: "tag", commit: "abc1234" });
    await pick(await openCommitMenu(), "Check out this commit");
    expect(h.onRequest).toHaveBeenLastCalledWith({ kind: "checkout-commit", commit: "abc1234" });
    await pick(await openCommitMenu(), "New branch from this commit");
    expect(h.onRequest).toHaveBeenLastCalledWith({
      kind: "create-branch",
      startPoint: "abc1234",
      label: "New branch from this commit",
    });
    await pick(await openCommitMenu(), "Merge into current branch");
    expect(git.merge).toHaveBeenCalledWith("abc1234");

    const openBranchMenu = async (label: string) => {
      fireEvent.contextMenu(await screen.findByRole("button", { name: label }), { clientX: 10, clientY: 10 });
      return screen.findByRole("menu", { name: "Git actions" });
    };
    await pick(await openBranchMenu("feature"), "Switch");
    expect(h.onSwitch).toHaveBeenCalledWith("feature");
    await pick(await openBranchMenu("feature"), "Rename");
    expect(h.onRequest).toHaveBeenLastCalledWith({ kind: "rename-branch", name: "feature" });
    await pick(await openBranchMenu("feature"), "Delete");
    expect(h.onRequest).toHaveBeenLastCalledWith({ kind: "delete-branch", name: "feature" });
    await pick(await openBranchMenu("feature"), "Merge into current branch");
    expect(git.merge).toHaveBeenCalledWith("feature");

    const openTagMenu = async () => {
      fireEvent.contextMenu(await screen.findByRole("button", { name: "tag: v1" }), { clientX: 10, clientY: 10 });
      return screen.findByRole("menu", { name: "Git actions" });
    };
    await pick(await openTagMenu(), "Push tag");
    expect(h.onRequest).toHaveBeenLastCalledWith({ kind: "push-tag", name: "v1" });
    await pick(await openTagMenu(), "Delete tag");
    expect(h.onRequest).toHaveBeenLastCalledWith({ kind: "delete-tag", name: "v1" });
    await pick(await openTagMenu(), "Delete tag on remote");
    expect(h.onRequest).toHaveBeenLastCalledWith({ kind: "delete-remote-tag", name: "v1" });
  });

  it("R3: in detached HEAD the History menu offers New branch here with switchTo", async () => {
    const git = controller({
      info: info({ branch: null, detached: true, head: "abc1234" }),
      commits: [commit("abc1234ffff")],
      branches: { current: null, local: [], remote: [] },
    });
    const h = handlers();
    render(<GitTab git={git} tab="history" {...h} />);

    fireEvent.contextMenu(await screen.findByRole("button", { name: /init/ }), { clientX: 10, clientY: 10 });
    const menu = await screen.findByRole("menu", { name: "Git actions" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "New branch here" }));
    expect(h.onRequest).toHaveBeenLastCalledWith({
      kind: "create-branch",
      startPoint: "abc1234ffff",
      label: "New branch here",
      switchTo: true,
    });
  });

  it("R3: a merge in progress lists its conflicted files on History and says when all are resolved", async () => {
    const conflicts: FileChange[] = [
      { path: "a.txt", status: "U", staged: false, conflict: true },
      { path: "src/b.ts", status: "U", staged: false, conflict: true },
      { path: "c.txt", status: "M", staged: false, conflict: false },
    ];
    const git = controller({ info: info({ mergeInProgress: true }), changes: conflicts, commits: [] });
    const h = handlers();
    const { rerender } = render(<GitTab git={git} tab="history" {...h} />);

    await waitFor(() => expect(git.loadHistory).toHaveBeenCalled());
    await waitFor(() => expect(git.loadChanges).toHaveBeenCalled());
    const list = screen.getByRole("list", { name: "Conflicted files" });
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["a.txt", "src/b.ts"]);
    expect(screen.queryByText(/all conflicts are resolved/i)).toBeNull();

    rerender(<GitTab git={{ ...git, changes: [] }} tab="history" {...h} />);
    expect(screen.getByText(/all conflicts are resolved/i)).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Conflicted files" })).toBeNull();

    rerender(<GitTab git={{ ...git, changes: null }} tab="history" {...h} />);
    expect(screen.queryByText(/all conflicts are resolved/i)).toBeNull();
  });

  it("R3: History without a merge does not read the changed files", async () => {
    const git = controller({ info: info({ mergeInProgress: false }), commits: [] });
    render(<GitTab git={git} tab="history" onSwitch={vi.fn()} onOpenConsole={vi.fn()} />);
    await waitFor(() => expect(git.loadHistory).toHaveBeenCalled());
    expect(git.loadChanges).not.toHaveBeenCalled();
  });

  it("R3/A2: a commit that succeeds offers Sync in the tab and runs the existing sync", async () => {
    const git = controller({ changes: [{ ...file }], commits: [] });
    const h = handlers();
    render(<GitTab git={git} tab="changes" {...h} />);

    await userEvent.type(screen.getByLabelText("Commit message"), "message");
    await userEvent.click(screen.getByRole("button", { name: "Commit 1 file" }));
    await waitFor(() => expect(h.onCommitted).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/Committed\. Sync to pull and push/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Sync now" }));
    expect(git.sync).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByText(/Committed\. Sync to pull and push/)).toBeNull());
  });

  it("A2: while hidden the Git tab starts no loads or polls, mounts no branch menu and keeps the typed message", async () => {
    const git = controller({ changes: [{ ...file }] });
    const h = {
      ...handlers(),
      onTab: vi.fn(),
      onSwitch: vi.fn(),
      onOpenConsole: vi.fn(),
    };
    const { container, rerender } = render(<GitTab git={git} tab="changes" active={false} {...h} />);

    const section = () => container.querySelector('section[aria-label="Git"]') as HTMLElement;
    expect(section()).toHaveAttribute("hidden");
    expect(screen.queryByRole("region", { name: "Git" })).toBeNull();
    expect(git.loadChanges).not.toHaveBeenCalled();
    expect(git.loadHistory).not.toHaveBeenCalled();
    expect(git.loadBranches).not.toHaveBeenCalled();
    expect(git.watchBranches).not.toHaveBeenCalled();

    rerender(<GitTab git={git} tab="changes" active {...h} />);
    await waitFor(() => expect(git.loadChanges).toHaveBeenCalledTimes(1));
    await userEvent.type(screen.getByLabelText("Commit message"), "keep me");
    await userEvent.click(screen.getByRole("button", { name: /Switch branch, current main/ }));
    expect(screen.getByRole("dialog", { name: "Switch branch" })).toBeInTheDocument();

    const callsBeforeHide = {
      changes: (git.loadChanges as ReturnType<typeof vi.fn>).mock.calls.length,
      history: (git.loadHistory as ReturnType<typeof vi.fn>).mock.calls.length,
      branches: (git.loadBranches as ReturnType<typeof vi.fn>).mock.calls.length,
    };
    rerender(<GitTab git={git} tab="changes" active={false} {...h} />);
    expect(section()).toHaveAttribute("hidden");
    expect(screen.queryByRole("dialog", { name: "Switch branch" })).toBeNull();
    expect(git.watchBranches).toHaveBeenLastCalledWith(false);
    expect((git.loadChanges as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsBeforeHide.changes);
    expect((git.loadHistory as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsBeforeHide.history);
    expect((git.loadBranches as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsBeforeHide.branches);

    rerender(<GitTab git={git} tab="changes" active {...h} />);
    expect(screen.getAllByRole("region", { name: "Git" })).toHaveLength(1);
    expect((screen.getByLabelText("Commit message") as HTMLTextAreaElement).value).toBe("keep me");
  });

  it("A2: a hidden and reopened Git tab keeps its busy status and message visible without a second Git UI", () => {
    const git = controller({
      changes: [],
      busy: "Commit",
      message: { kind: "ok", text: "Committed." },
    });
    const h = handlers();
    const { container, rerender } = render(<GitTab git={git} tab="history" active={false} {...h} />);
    expect(container.querySelector('section[aria-label="Git"]')).toHaveAttribute("hidden");
    expect(screen.queryByRole("region", { name: "Git" })).toBeNull();

    rerender(<GitTab git={git} tab="history" active {...h} />);
    expect(screen.getAllByRole("region", { name: "Git" })).toHaveLength(1);
    expect(screen.getByRole("region", { name: "Git" })).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText("Commit…")).toBeInTheDocument();
    expect(screen.getByText("Committed.")).toBeInTheDocument();
  });
});
