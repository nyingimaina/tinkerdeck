import { createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TermState } from "../../state/model";
import { TerminalContextMenu } from "./TerminalContextMenu";

const readText = vi.fn(async () => "clipboard text");

interface Handlers {
  onCopy: ReturnType<typeof vi.fn>;
  onPaste: ReturnType<typeof vi.fn>;
  onSelectAll: ReturnType<typeof vi.fn>;
  onClear: ReturnType<typeof vi.fn>;
  onStart: ReturnType<typeof vi.fn>;
  onStop: ReturnType<typeof vi.fn>;
  onRestart: ReturnType<typeof vi.fn>;
  onRestoreFocus: ReturnType<typeof vi.fn>;
}

function setup(
  over: { state?: TermState; selected?: boolean; handlers?: Partial<Handlers>; componentState?: TermState } = {},
) {
  const handlers: Handlers = {
    onCopy: vi.fn(),
    onPaste: vi.fn(),
    onSelectAll: vi.fn(),
    onClear: vi.fn(),
    onStart: vi.fn(),
    onStop: vi.fn(),
    onRestart: vi.fn(),
    onRestoreFocus: vi.fn(),
    ...over.handlers,
  };
  const props = {
    state: over.state ?? ({ kind: "running" } as TermState),
    readSelection: over.selected ? () => true : () => false,
    ...handlers,
  };
  const view = render(
    <TerminalContextMenu {...props}>
      <div data-testid="terminal" tabIndex={0}>
        terminal body
      </div>
    </TerminalContextMenu>,
  );
  return { ...handlers, view, props };
}

const openMenu = async (target = screen.getByTestId("terminal")) => {
  fireEvent.contextMenu(target, { clientX: 12, clientY: 12 });
  return screen.findByRole("menu", { name: "Terminal actions" });
};

beforeEach(() => {
  readText.mockReset();
  readText.mockResolvedValue("clipboard text");
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { readText, writeText: vi.fn(async () => {}) },
  });
});

describe("TerminalContextMenu (R1, R2, A5)", () => {
  it("R1: right-clicking the terminal opens the app menu instead of the native menu", async () => {
    setup();
    const terminal = screen.getByTestId("terminal");
    const event = createEvent.contextMenu(terminal, { clientX: 12, clientY: 12 });
    expect(event.defaultPrevented).toBe(false);
    fireEvent(terminal, event);
    expect(event.defaultPrevented).toBe(true);
    const menu = await screen.findByRole("menu", { name: "Terminal actions" });
    for (const name of ["Copy", "Paste", "Select all", "Clear", "Start", "Stop", "Restart"]) {
      expect(within(menu).getByRole("menuitem", { name })).toBeInTheDocument();
    }
  });

  it("R2: Copy needs a selection, Paste needs clipboard text, and Select all/Clear call their handlers", async () => {
    const h = setup({ selected: false });
    let menu = await openMenu();
    expect(within(menu).getByRole("menuitem", { name: "Copy" })).toHaveAttribute("aria-disabled", "true");
    await waitFor(() =>
      expect(within(menu).getByRole("menuitem", { name: "Paste" })).not.toHaveAttribute("aria-disabled", "true"),
    );
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Paste" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    menu = await openMenu();
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Select all" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    menu = await openMenu();
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Clear" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(h.onPaste).toHaveBeenCalledTimes(1);
    expect(h.onSelectAll).toHaveBeenCalledTimes(1);
    expect(h.onClear).toHaveBeenCalledTimes(1);
    expect(h.onCopy).not.toHaveBeenCalled();

    h.view.unmount();
    const selected = setup({ selected: true });
    menu = await openMenu();
    expect(within(menu).getByRole("menuitem", { name: "Copy" })).not.toHaveAttribute("aria-disabled", "true");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Copy" }));
    expect(selected.onCopy).toHaveBeenCalledTimes(1);
  });

  it("R2: an empty or unreadable clipboard disables Paste and with no selection Copy is disabled", async () => {
    readText.mockResolvedValueOnce("");
    setup({ selected: false });
    let menu = await openMenu();
    await waitFor(() => expect(readText).toHaveBeenCalled());
    expect(within(menu).getByRole("menuitem", { name: "Paste" })).toHaveAttribute("aria-disabled", "true");
    expect(within(menu).getByRole("menuitem", { name: "Copy" })).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    readText.mockRejectedValueOnce(new Error("denied"));
    fireEvent.contextMenu(screen.getByTestId("terminal"), { clientX: 12, clientY: 12 });
    menu = await screen.findByRole("menu", { name: "Terminal actions" });
    await waitFor(() => expect(within(menu).getByRole("menuitem", { name: "Paste" })).toBeInTheDocument());
    expect(within(menu).getByRole("menuitem", { name: "Paste" })).toHaveAttribute("aria-disabled", "true");
  });

  it("R2: the session controls follow the terminal's state", async () => {
    const stopped = setup({ state: { kind: "stopped" } });
    let menu = await openMenu();
    expect(within(menu).getByRole("menuitem", { name: "Start" })).not.toHaveAttribute("aria-disabled", "true");
    expect(within(menu).getByRole("menuitem", { name: "Stop" })).toHaveAttribute("aria-disabled", "true");
    expect(within(menu).getByRole("menuitem", { name: "Restart" })).not.toHaveAttribute("aria-disabled", "true");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Start" }));
    expect(stopped.onStart).toHaveBeenCalledTimes(1);
    stopped.view.unmount();

    const running = setup({ state: { kind: "running" } });
    menu = await openMenu();
    expect(within(menu).getByRole("menuitem", { name: "Start" })).toHaveAttribute("aria-disabled", "true");
    expect(within(menu).getByRole("menuitem", { name: "Stop" })).not.toHaveAttribute("aria-disabled", "true");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Stop" }));
    expect(running.onStop).toHaveBeenCalledTimes(1);

    fireEvent.contextMenu(screen.getByTestId("terminal"), { clientX: 12, clientY: 12 });
    menu = await screen.findByRole("menu", { name: "Terminal actions" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Restart" }));
    expect(running.onRestart).toHaveBeenCalledTimes(1);
    running.view.unmount();

    setup({ state: { kind: "stopping" } });
    menu = await openMenu();
    expect(within(menu).getByRole("menuitem", { name: "Start" })).toHaveAttribute("aria-disabled", "true");
    expect(within(menu).getByRole("menuitem", { name: "Stop" })).toHaveAttribute("aria-disabled", "true");
    expect(within(menu).queryByRole("menuitem", { name: "Restart" })).toBeNull();
  });

  it("A5: the Menu key and Shift+F10 open the menu on the focused terminal and closing restores focus", async () => {
    const h = setup();
    const terminal = screen.getByTestId("terminal");
    terminal.focus();
    fireEvent.keyDown(terminal, { key: "ContextMenu" });
    expect(await screen.findByRole("menu", { name: "Terminal actions" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(h.onRestoreFocus).toHaveBeenCalledTimes(1);

    terminal.focus();
    fireEvent.keyDown(terminal, { key: "F10", shiftKey: true });
    const menu = await screen.findByRole("menu", { name: "Terminal actions" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Clear" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(h.onClear).toHaveBeenCalledTimes(1);
    expect(h.onRestoreFocus).toHaveBeenCalledTimes(2);
  });

  it("A5: without a restore callback focus returns to the focused element when the menu closes", async () => {
    setup({ handlers: { onRestoreFocus: undefined } });
    const terminal = screen.getByTestId("terminal");
    terminal.focus();
    fireEvent.contextMenu(terminal, { clientX: 12, clientY: 12 });
    await screen.findByRole("menu", { name: "Terminal actions" });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(terminal).toHaveFocus();
  });
});
