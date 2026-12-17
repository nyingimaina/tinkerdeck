import { createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  EditorContextMenu,
  type EditorMenuActions,
  type EditorMenuAvailability,
} from "./EditorContextMenu";

const readText = vi.fn(async () => "clipboard text");
const writeText = vi.fn(async () => {});

const availability = (over: Partial<EditorMenuAvailability> = {}): EditorMenuAvailability => ({
  editable: true,
  hasSelection: false,
  canSave: true,
  canSaveAs: true,
  path: "C:\\code\\a.txt",
  ...over,
});

function actions(): EditorMenuActions {
  return {
    cut: vi.fn(),
    copy: vi.fn(),
    paste: vi.fn(),
    selectAll: vi.fn(),
    save: vi.fn(),
    saveAs: vi.fn(),
    reveal: vi.fn(),
  };
}

function setup(over: Partial<EditorMenuAvailability> = {}, restore = vi.fn()) {
  const a = actions();
  const read = vi.fn(() => availability(over));
  render(
    <EditorContextMenu readAvailability={read} actions={a} onRestoreFocus={restore}>
      <div data-testid="editor" tabIndex={0}>
        editor body
      </div>
    </EditorContextMenu>,
  );
  return { a, read, restore };
}

beforeEach(() => {
  readText.mockReset();
  readText.mockResolvedValue("clipboard text");
  writeText.mockReset();
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { readText, writeText },
  });
});

describe("EditorContextMenu (R1, R2, A5)", () => {
  it("R1: right-clicking another surface while a menu is open closes the first and opens the new one", async () => {
    const first = actions();
    const second = actions();
    render(
      <>
        <EditorContextMenu label="First editor" readAvailability={() => availability()} actions={first}>
          <div data-testid="one" tabIndex={0}>
            one
          </div>
        </EditorContextMenu>
        <EditorContextMenu label="Second editor" readAvailability={() => availability()} actions={second}>
          <div data-testid="two" tabIndex={0}>
            two
          </div>
        </EditorContextMenu>
      </>,
    );
    fireEvent.contextMenu(screen.getByTestId("one"), { clientX: 12, clientY: 12 });
    expect(await screen.findByRole("menu", { name: "First editor" })).toBeInTheDocument();
    fireEvent.contextMenu(screen.getByTestId("two"), { clientX: 12, clientY: 12 });
    const opened = await screen.findByRole("menu", { name: "Second editor" });
    expect(screen.queryByRole("menu", { name: "First editor" })).toBeNull();
    expect(screen.getAllByRole("menu")).toHaveLength(1);
    await userEvent.click(within(opened).getByRole("menuitem", { name: "Save" }));
    expect(second.save).toHaveBeenCalledTimes(1);
    expect(first.save).not.toHaveBeenCalled();
  });

  it("R1: right-clicking the editor opens the app menu instead of the native menu", async () => {
    const { a, read, restore } = setup({ hasSelection: true });
    const editor = screen.getByTestId("editor");
    const event = createEvent.contextMenu(editor, { clientX: 12, clientY: 12 });
    expect(event.defaultPrevented).toBe(false);
    fireEvent(editor, event);
    expect(event.defaultPrevented).toBe(true);

    const menu = await screen.findByRole("menu", { name: "Editor actions" });
    expect(read).toHaveBeenCalledTimes(1);
    for (const name of [
      "Cut",
      "Copy",
      "Paste",
      "Select all",
      "Save",
      "Save as",
      "Reveal in File Explorer",
    ]) {
      expect(within(menu).getByRole("menuitem", { name })).toBeInTheDocument();
    }
    expect(a.save).not.toHaveBeenCalled();
    expect(a.copy).not.toHaveBeenCalled();

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(restore).toHaveBeenCalledTimes(1);
  });

  it("R2: with no selection Cut and Copy are disabled, while Paste waits for real clipboard text", async () => {
    const { a } = setup({ hasSelection: false });
    fireEvent.contextMenu(screen.getByTestId("editor"), { clientX: 12, clientY: 12 });
    const menu = await screen.findByRole("menu", { name: "Editor actions" });

    expect(within(menu).getByRole("menuitem", { name: "Cut" })).toHaveAttribute("aria-disabled", "true");
    expect(within(menu).getByRole("menuitem", { name: "Copy" })).toHaveAttribute("aria-disabled", "true");
    await waitFor(() =>
      expect(within(menu).getByRole("menuitem", { name: "Paste" })).not.toHaveAttribute("aria-disabled", "true"),
    );

    await userEvent.click(within(menu).getByRole("menuitem", { name: "Select all" }));
    expect(a.selectAll).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    fireEvent.contextMenu(screen.getByTestId("editor"), { clientX: 12, clientY: 12 });
    const reopened = await screen.findByRole("menu", { name: "Editor actions" });
    await waitFor(() =>
      expect(within(reopened).getByRole("menuitem", { name: "Paste" })).not.toHaveAttribute("aria-disabled", "true"),
    );
    await userEvent.click(within(reopened).getByRole("menuitem", { name: "Paste" }));
    expect(a.paste).toHaveBeenCalledTimes(1);
    expect(a.cut).not.toHaveBeenCalled();
    expect(a.copy).not.toHaveBeenCalled();
  });

  it("R2: when the clipboard is empty or unreadable Paste is shown disabled rather than failing silently", async () => {
    readText.mockResolvedValueOnce("");
    setup();
    fireEvent.contextMenu(screen.getByTestId("editor"), { clientX: 12, clientY: 12 });
    let menu = await screen.findByRole("menu", { name: "Editor actions" });
    await waitFor(() => expect(readText).toHaveBeenCalled());
    expect(within(menu).getByRole("menuitem", { name: "Paste" })).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    readText.mockRejectedValueOnce(new Error("no clipboard permission"));
    fireEvent.contextMenu(screen.getByTestId("editor"), { clientX: 12, clientY: 12 });
    menu = await screen.findByRole("menu", { name: "Editor actions" });
    await waitFor(() => expect(within(menu).getByRole("menuitem", { name: "Paste" })).toBeInTheDocument());
    expect(within(menu).getByRole("menuitem", { name: "Paste" })).toHaveAttribute("aria-disabled", "true");
  });

  it("R2: without a path Reveal is disabled while Save as still runs", async () => {
    const { a } = setup({ path: null });
    fireEvent.contextMenu(screen.getByTestId("editor"), { clientX: 12, clientY: 12 });
    const menu = await screen.findByRole("menu", { name: "Editor actions" });
    expect(within(menu).getByRole("menuitem", { name: "Reveal in File Explorer" })).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Save as" }));
    expect(a.saveAs).toHaveBeenCalledTimes(1);
    expect(a.reveal).not.toHaveBeenCalled();
  });

  it("R2: Save and Reveal pass the menu's captured file details", async () => {
    const { a } = setup({ path: "C:\\code\\notes.txt" });
    fireEvent.contextMenu(screen.getByTestId("editor"), { clientX: 12, clientY: 12 });
    let menu = await screen.findByRole("menu", { name: "Editor actions" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Save" }));
    expect(a.save).toHaveBeenCalledTimes(1);

    fireEvent.contextMenu(screen.getByTestId("editor"), { clientX: 12, clientY: 12 });
    menu = await screen.findByRole("menu", { name: "Editor actions" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Reveal in File Explorer" }));
    expect(a.reveal).toHaveBeenCalledWith("C:\\code\\notes.txt");
  });

  it("A5: the Menu key and Shift+F10 open the same menu on the focused editor and closing restores focus", async () => {
    const { restore } = setup();
    const editor = screen.getByTestId("editor");

    editor.focus();
    fireEvent.keyDown(editor, { key: "ContextMenu" });
    expect(await screen.findByRole("menu", { name: "Editor actions" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(restore).toHaveBeenCalledTimes(1);

    editor.focus();
    fireEvent.keyDown(editor, { key: "F10", shiftKey: true });
    const menu = await screen.findByRole("menu", { name: "Editor actions" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(restore).toHaveBeenCalledTimes(2);
  });

  it("A5: without a restore callback focus returns to the focused element when the menu closes", async () => {
    const a = actions();
    render(
      <EditorContextMenu readAvailability={() => availability()} actions={a}>
        <div data-testid="editor" tabIndex={0}>
          editor body
        </div>
      </EditorContextMenu>,
    );
    const editor = screen.getByTestId("editor");
    editor.focus();
    fireEvent.contextMenu(editor, { clientX: 12, clientY: 12 });
    await screen.findByRole("menu", { name: "Editor actions" });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(editor).toHaveFocus();
  });
});
