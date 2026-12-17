// The window's test renderer paints no CSS (vite.config.ts sets test.css false), so the
// full-width rule is checked both in the DOM (the box is a direct child of the commit column, not
// a flex sibling of the controls) and by reading Git.module.css raw. The structural checks fail if
// the box is ever put back in a shared row with the picker and Generate (R1, R2, A1).
// @ts-expect-error node:fs is available test-time only
import { readFileSync } from "node:fs";
// @ts-expect-error node:path is available test-time only
import { join } from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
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

import { ChangesView } from "./ChangesView";

declare const process: { cwd(): string };
const cwd = process.cwd();
const gitCss = readFileSync(join(cwd, "src/features/git/Git.module.css"), "utf8");
const escapeSelector = (selector: string) => selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const rule = (source: string, selector: string): string =>
  new RegExp(`${escapeSelector(selector)}\\s*\\{([^}]*)\\}`).exec(source)?.[1] ?? "";
const declaration = (block: string, property: string): string =>
  new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+);`).exec(block)?.[1]?.trim() ?? "";

const files: FileChange[] = [
  { path: "src/a.ts", status: "M", staged: false, conflict: false },
  { path: "new file.txt", status: "?", staged: false, conflict: false },
  { path: "gone.txt", status: "D", staged: true, conflict: false },
];

const renderView = () => render(<ChangesView files={files} busy={false} onCommit={vi.fn(async () => true)} repoPath={"C:\\r"} />);

beforeEach(() => {
  api.hakiriGenerateCommitMessage.mockReset();
  api.hakiriCancelGenerate.mockReset();
  api.hakiriCancelGenerate.mockResolvedValue(undefined);
  api.hakiriStatus.mockReset();
  api.hakiriStatus.mockResolvedValue({ available: true, commitMessageModel: null });
  api.hakiriModels.mockReset();
  api.hakiriModels.mockResolvedValue({ listed: true, tools: [] });
  api.setHakiriCommitMessageModel.mockReset();
  api.setHakiriCommitMessageModel.mockResolvedValue(undefined);
  api.setHakiriCommitMessageSelection.mockReset();
  api.setHakiriCommitMessageSelection.mockResolvedValue(undefined);
});

describe("ChangesView commit area layout (R1, R2, A1)", () => {
  it("R1/A1 keeps the commit message box on its own full-width row, not a sibling of the picker and Generate", async () => {
    renderView();
    await screen.findByRole("button", { name: "Generate" });

    const box = screen.getByLabelText("Commit message");
    const select = screen.getByLabelText("Hakiri model");
    const generate = screen.getByRole("button", { name: "Generate" });

    // The box is a direct child of the commit column (the same column that holds the file list).
    const column = box.parentElement;
    expect(column).not.toBeNull();
    expect(column).toContainElement(screen.getByText("3 of 3 selected"));

    // The picker and Generate are grouped in their own row, which is not where the box lives.
    const picker = select.parentElement;
    const row = picker?.parentElement;
    expect(row).not.toBeNull();
    expect(row).not.toContainElement(box);
    expect(generate.parentElement).toBe(row);
    expect(row?.parentElement).toBe(column);
    expect(box.nextElementSibling).toBe(row);

    // The box owns the full width of that column: its base rule says so, and no shared-row rule
    // squeezes it back to flex:1 in a row with the controls (the old cramped layout).
    expect(declaration(rule(gitCss, ".msgBox"), "width")).toBe("100%");
    expect(gitCss).not.toContain(".msgRow");
  });

  it("R2/A1 puts the picker and Generate on the row directly below, picker growing and Generate at its natural size", async () => {
    renderView();
    await screen.findByRole("button", { name: "Generate" });

    const box = screen.getByLabelText("Commit message");
    const select = screen.getByLabelText("Hakiri model");
    const picker = select.parentElement;
    const row = picker?.parentElement;

    // The row is the box's immediate next sibling, so it sits directly below it and cannot overlap.
    expect(box.nextElementSibling).toBe(row);
    expect(row?.parentElement).toBe(box.parentElement);

    expect(declaration(rule(gitCss, ".commitActions"), "display")).toBe("flex");
    // The selector takes the available width; Generate keeps its own size.
    expect(declaration(rule(gitCss, ".modelPicker"), "flex")).toBe("1 1 auto");
    expect(declaration(rule(gitCss, ".generate"), "flex")).toBe("none");
  });

  it("R2 does not show the lower row at all when Generate is not available", async () => {
    api.hakiriStatus.mockResolvedValue({ available: false, commitMessageModel: null });
    renderView();
    await waitFor(() => expect(api.hakiriStatus).toHaveBeenCalledTimes(1));
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.queryByRole("button", { name: "Generate" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Hakiri model")).not.toBeInTheDocument();

    const box = screen.getByLabelText("Commit message");
    expect(box.parentElement).toContainElement(screen.getByText("3 of 3 selected"));
  });

  it("R2 keeps the lower row laid out while the model picker is disabled during a save", async () => {
    api.hakiriModels.mockResolvedValue({
      listed: true,
      tools: [
        { id: "claude", title: "Claude", found: true, ready: true, listsModels: true, models: ["opus"], error: null },
      ],
    });
    let resolveSave!: () => void;
    api.setHakiriCommitMessageSelection.mockReturnValue(
      new Promise<void>((r) => {
        resolveSave = r;
      }),
    );
    renderView();
    const select = await screen.findByLabelText("Hakiri model");
    await screen.findByRole("option", { name: "opus" });
    const box = screen.getByLabelText("Commit message");
    const row = select.parentElement?.parentElement;

    await userEvent.selectOptions(select, "opus");
    await waitFor(() => expect(select).toBeDisabled());

    const generate = screen.getByRole("button", { name: "Generate" });
    expect(generate).toBeDisabled();
    expect(generate.parentElement).toBe(row);
    expect(row?.parentElement).toBe(box.parentElement);
    expect(box.nextElementSibling).toBe(row);

    await act(async () => {
      resolveSave();
    });
  });
});

// The changed-file menu and the commit checkbox flow share the same rows, so both are pinned
// together: the menu must never replace or break the checkbox selection used to commit (R4, A2).
describe("ChangesView changed-file menu and checkbox flow (R4, A2)", () => {
  const menuFiles: FileChange[] = [
    { path: "src/a.ts", status: "M", staged: false, conflict: false },
    { path: "gone.txt", status: "D", staged: true, conflict: false },
    { path: "c.txt", status: "U", staged: false, conflict: true },
  ];
  const openOn = async (label: string) => {
    fireEvent.contextMenu(screen.getByLabelText(label), { clientX: 10, clientY: 10 });
    return screen.findByRole("menu");
  };

  it("R4: a file offers only the action that fits its state, acting on that one path", async () => {
    const onStage = vi.fn();
    const onUnstage = vi.fn();
    render(
      <ChangesView files={menuFiles} busy={false} onCommit={vi.fn()} onStage={onStage} onUnstage={onUnstage} onRequest={vi.fn()} />,
    );

    const unstaged = await openOn("src/a.ts");
    expect(within(unstaged).queryByRole("menuitem", { name: "Unstage" })).toBeNull();
    await userEvent.click(within(unstaged).getByRole("menuitem", { name: "Stage" }));
    expect(onStage).toHaveBeenCalledTimes(1);
    expect(onStage).toHaveBeenCalledWith("src/a.ts");
    expect(onUnstage).not.toHaveBeenCalled();

    const staged = await openOn("gone.txt");
    expect(within(staged).queryByRole("menuitem", { name: "Stage" })).toBeNull();
    await userEvent.click(within(staged).getByRole("menuitem", { name: "Unstage" }));
    expect(onUnstage).toHaveBeenCalledTimes(1);
    expect(onUnstage).toHaveBeenCalledWith("gone.txt");
    expect(onStage).toHaveBeenCalledTimes(1);
  });

  it("R4: a conflicted file offers only Copy path, none of Stage, Unstage or Discard, and stays marked conflicted", async () => {
    render(
      <ChangesView files={menuFiles} busy={false} onCommit={vi.fn()} onStage={vi.fn()} onUnstage={vi.fn()} onRequest={vi.fn()} />,
    );

    const menu = await openOn("c.txt");
    expect(within(menu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Copy path"]);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(screen.getByLabelText("c.txt")).toBeInTheDocument();
  });

  it("R4: Discard only asks for confirmation, running nothing until it is confirmed", async () => {
    const onStage = vi.fn();
    const onRequest = vi.fn();
    render(<ChangesView files={menuFiles} busy={false} onCommit={vi.fn()} onStage={onStage} onRequest={onRequest} />);

    const menu = await openOn("src/a.ts");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Discard" }));
    expect(onRequest).toHaveBeenCalledWith({ kind: "discard-file", path: "src/a.ts" });
    expect(onStage).not.toHaveBeenCalled();
  });

  it("A2: ticking a checkbox and pressing Commit still sends exactly the ticked paths", async () => {
    const onCommit = vi.fn(async () => true);
    render(<ChangesView files={menuFiles} busy={false} onCommit={onCommit} onStage={vi.fn()} onRequest={vi.fn()} />);

    // Conflicted files start unticked; drop the other non-conflicted file too.
    expect(screen.getByText("2 of 3 selected")).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText("gone.txt"));
    await userEvent.type(screen.getByLabelText("Commit message"), "fix");
    await userEvent.click(screen.getByRole("button", { name: "Commit 1 file" }));
    expect(onCommit).toHaveBeenCalledWith(["src/a.ts"], "fix");
  });

  it("A2: the menu key on a focused file opens the same actions as the right-click", async () => {
    render(<ChangesView files={menuFiles} busy={false} onCommit={vi.fn()} onStage={vi.fn()} onRequest={vi.fn()} />);

    const box = screen.getByLabelText("src/a.ts");
    box.focus();
    fireEvent.keyDown(box, { key: "F10", shiftKey: true });
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "Stage" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Discard" })).toBeInTheDocument();
  });
});
