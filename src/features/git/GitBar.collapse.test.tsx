import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { RepoInfo } from "../../state/git";
import type { GitController } from "../../state/useGit";
import { GitBar } from "./GitBar";

vi.mock("../../api/tauri", () => ({ api: {}, errorText: (e: unknown) => String(e) }));

const info = (o: Partial<RepoInfo> = {}): RepoInfo => ({
  toplevel: "C:\\r", branch: "main", detached: false, head: "abc1234", dirty: false, hasUpstream: true, ahead: 1, behind: 2, ...o,
});

const controller = (o: Partial<GitController> = {}): GitController => ({
  info: info(),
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

const handlers = () => ({ onSwitch: vi.fn(), onOpenChanges: vi.fn(), onOpenHistory: vi.fn(), onOpenConsole: vi.fn(), onRefresh: vi.fn() });

const toolNames = [/Fetch/, /Pull/, /Push/, /Sync/, /Changes/, /History/, /Console/];

describe("GitBar branch chip", () => {
  it("R5: starts collapsed when asked, keeping branch, dirty marker, ahead/behind and refresh visible", () => {
    render(<GitBar git={controller({ info: info({ dirty: true }) })} {...handlers()} collapsible defaultCollapsed />);

    const pill = screen.getByRole("button", { name: /Switch branch, current main/ });
    expect(pill).toHaveTextContent("main");
    expect(pill.textContent?.length).toBeGreaterThan("main".length);
    expect(screen.getByLabelText("Ahead and behind")).toHaveTextContent(/1\D+2/);
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show git tools" })).toHaveAttribute("aria-expanded", "false");

    for (const name of toolNames) expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("R5: the chip control expands the tools and collapses them back to the same state", async () => {
    render(<GitBar git={controller()} {...handlers()} collapsible defaultCollapsed />);

    await userEvent.click(screen.getByRole("button", { name: "Show git tools" }));
    expect(screen.getByRole("button", { name: "Hide git tools" })).toHaveAttribute("aria-expanded", "true");
    for (const name of toolNames) expect(screen.getByRole("button", { name })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Hide git tools" }));
    expect(screen.getByRole("button", { name: "Show git tools" })).toHaveAttribute("aria-expanded", "false");
    for (const name of toolNames) expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("A5: existing callers still get the full tools expanded, so no control changes behaviour", () => {
    render(<GitBar git={controller()} {...handlers()} />);
    for (const name of toolNames) expect(screen.getByRole("button", { name })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show git tools" })).toBeNull();
  });

  it("R5: a collapsed chip stays out of the way outside a repository", () => {
    const { container } = render(<GitBar git={controller({ info: null })} {...handlers()} collapsible defaultCollapsed />);
    expect(container).toBeEmptyDOMElement();
  });

  it("A1: the chip still expands and collapses the tools for an uncontrolled caller", async () => {
    render(<GitBar git={controller()} {...handlers()} collapsible defaultCollapsed />);

    await userEvent.click(screen.getByRole("button", { name: "Show git tools" }));
    expect(screen.getByRole("button", { name: "Hide git tools" })).toHaveAttribute("aria-expanded", "true");
    for (const name of toolNames) expect(screen.getByRole("button", { name })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Hide git tools" }));
    expect(screen.getByRole("button", { name: "Show git tools" })).toHaveAttribute("aria-expanded", "false");
    for (const name of toolNames) expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("R8: a controlled caller collapses the tools from the chip and decides the new state", async () => {
    const onOpenChange = vi.fn();
    const { rerender } = render(
      <GitBar git={controller()} {...handlers()} collapsible open onOpenChange={onOpenChange} />,
    );
    expect(screen.getByRole("button", { name: "Hide git tools" })).toHaveAttribute("aria-expanded", "true");
    for (const name of toolNames) expect(screen.getByRole("button", { name })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Hide git tools" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    // still open until the parent applies the new state
    expect(screen.getByRole("button", { name: /Fetch/ })).toBeInTheDocument();

    rerender(<GitBar git={controller()} {...handlers()} collapsible open={false} onOpenChange={onOpenChange} />);
    const chip = screen.getByRole("button", { name: "Show git tools" });
    expect(chip).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: /Switch branch, current main/ })).toBeInTheDocument();
    for (const name of toolNames) expect(screen.queryByRole("button", { name })).toBeNull();
  });
});

describe("GitBar branch menu (R1)", () => {
  const branches = { current: "main", local: ["main", "feature/login"], remote: ["release", "login-v2"] };

  const openMenu = async () => {
    await userEvent.click(screen.getByRole("button", { name: /Switch branch, current/ }));
    return within(screen.getByRole("dialog", { name: "Switch branch" }));
  };

  it("R1: marks and disables the current branch, lists local and remote-only branches, and switches to a local one", async () => {
    const h = handlers();
    const { rerender } = render(<GitBar git={controller({ branches })} {...h} />);

    const menu = await openMenu();
    expect(menu.getByRole("button", { name: /✓ main/ })).toBeDisabled();
    expect(menu.getByRole("button", { name: "feature/login" })).toBeEnabled();
    expect(menu.getByText(/On the remote/)).toBeInTheDocument();
    expect(menu.getByRole("button", { name: /release/ })).toBeInTheDocument();

    await userEvent.click(menu.getByRole("button", { name: /✓ main/ }));
    expect(h.onSwitch).not.toHaveBeenCalled();

    await userEvent.click(menu.getByRole("button", { name: "feature/login" }));
    expect(h.onSwitch).toHaveBeenCalledWith("feature/login");
    expect(screen.queryByRole("dialog")).toBeNull();

    // After the switch the pill shows the branch that is now checked out.
    rerender(
      <GitBar git={controller({ info: info({ branch: "feature/login" }), branches: { ...branches, current: "feature/login" } })} {...h} />,
    );
    expect(screen.getByRole("button", { name: /Switch branch, current feature\/login/ })).toBeInTheDocument();
  });

  it("R1: choosing a remote-only branch asks the parent to switch, which creates its local branch", async () => {
    const h = handlers();
    render(<GitBar git={controller({ branches })} {...h} />);

    const menu = await openMenu();
    await userEvent.click(menu.getByRole("button", { name: /release/ }));

    expect(h.onSwitch).toHaveBeenCalledWith("release");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("R1: right-clicking another branch offers Merge into current branch and merges it", async () => {
    const git = controller({ branches });
    render(<GitBar git={git} {...handlers()} />);

    const menu = await openMenu();
    fireEvent.contextMenu(menu.getByRole("button", { name: "feature/login" }), { clientX: 10, clientY: 10 });
    const ctx = await screen.findByRole("menu");
    await userEvent.click(within(ctx).getByRole("menuitem", { name: "Merge into current branch" }));

    expect(git.merge).toHaveBeenCalledWith("feature/login");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
