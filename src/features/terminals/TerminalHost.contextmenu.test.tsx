import { createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Fragment } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TermState } from "../../state/model";

const h = vi.hoisted(() => ({
  instances: [] as Array<{
    selected: boolean;
    pasted: string[];
    selectedAll: number;
    focused: number;
    disposed: boolean;
    writes: number;
    lastWrite: unknown;
  }>,
  sink: null as null | ((bytes: Uint8Array) => void),
}));

vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    options: { theme?: unknown } = {};
    cols = 80;
    rows = 24;
    state = {
      selected: false,
      pasted: [] as string[],
      selectedAll: 0,
      focused: 0,
      disposed: false,
      writes: 0,
      lastWrite: null as unknown,
    };
    constructor() {
      h.instances.push(this.state);
    }
    loadAddon() {}
    open() {}
    attachCustomKeyEventHandler() {}
    onData() {}
    onBinary() {}
    write(data: unknown) {
      this.state.writes += 1;
      this.state.lastWrite = data;
    }
    dispose() {
      this.state.disposed = true;
    }
    focus() {
      this.state.focused += 1;
    }
    hasSelection() {
      return this.state.selected;
    }
    getSelection() {
      return this.state.selected ? "picked" : "";
    }
    clearSelection() {
      this.state.selected = false;
    }
    paste(s: string) {
      this.state.pasted.push(s);
    }
    selectAll() {
      this.state.selectedAll += 1;
    }
  },
}));

vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("../../api/tauri", () => ({
  api: { resize: vi.fn(async () => {}), writeInput: vi.fn(async () => {}) },
  attachTerminal: vi.fn(async (_app: string, _terminal: string, sink: (b: Uint8Array) => void) => {
    h.sink = sink;
  }),
}));
vi.mock("../../api/notifications", () => ({
  notificationsApi: { consoleFinished: vi.fn(async () => true) },
}));

import { TerminalHost } from "./TerminalHost";

const readText = vi.fn(async () => "clipboard text");
const writeText = vi.fn(async () => {});

function renderHost(over: Record<string, unknown> = {}) {
  const props = {
    appId: "a1",
    terminalId: "t1",
    visible: true,
    state: { kind: "running" } as TermState,
    theme: "dark" as const,
    onEdit: vi.fn(),
    ...over,
  };
  const view = render(<TerminalHost {...(props as Parameters<typeof TerminalHost>[0])} />);
  return { ...view, props };
}

const hostOf = (view: ReturnType<typeof render>, terminalId = "t1") =>
  view.container.querySelector<HTMLElement>(`[data-terminal="${terminalId}"]`) as HTMLElement;

const openMenu = async (target: Element) => {
  fireEvent.contextMenu(target, { clientX: 12, clientY: 12 });
  return screen.findByRole("menu", { name: "Terminal actions" });
};

const pick = async (name: string) => {
  const menu = await screen.findByRole("menu", { name: "Terminal actions" });
  await userEvent.click(within(menu).getByRole("menuitem", { name }));
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
};

beforeEach(() => {
  h.instances.length = 0;
  h.sink = null;
  readText.mockReset();
  readText.mockResolvedValue("clipboard text");
  writeText.mockReset();
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { readText, writeText },
  });
});

describe("TerminalHost context menu (R1, R2, A2, A5)", () => {
  it("R1/R2/A2/A5: menu actions act on the right-clicked terminal via xterm without stopping it", async () => {
    const onStop = vi.fn();
    const view = renderHost({ state: { kind: "running" }, onStop });
    const host = hostOf(view);
    const state = h.instances[0];

    const event = createEvent.contextMenu(host, { clientX: 12, clientY: 12 });
    expect(event.defaultPrevented).toBe(false);
    fireEvent(host, event);
    expect(event.defaultPrevented).toBe(true);
    let menu = await screen.findByRole("menu", { name: "Terminal actions" });
    expect(within(menu).getByRole("menuitem", { name: "Copy" })).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    // Opening the menu must not change the selection.
    state.selected = true;
    menu = await openMenu(host);
    expect(state.selected).toBe(true);
    expect(within(menu).getByRole("menuitem", { name: "Copy" })).not.toHaveAttribute("aria-disabled", "true");
    await pick("Copy");
    expect(writeText).toHaveBeenCalledWith("picked");
    expect(state.selected).toBe(false);

    await openMenu(host);
    await waitFor(async () => {
      const current = await screen.findByRole("menu", { name: "Terminal actions" });
      expect(within(current).getByRole("menuitem", { name: "Paste" })).not.toHaveAttribute("aria-disabled", "true");
    });
    await pick("Paste");
    await waitFor(() => expect(state.pasted).toEqual(["clipboard text"]));

    await openMenu(host);
    await pick("Select all");
    expect(state.selectedAll).toBe(1);

    await openMenu(host);
    await pick("Clear");
    expect(state.writes).toBe(1);
    expect(state.lastWrite).toBe("\x1b[2J\x1b[H");
    expect(state.disposed).toBe(false);
    expect(onStop).not.toHaveBeenCalled();
  });

  it("R2: Start, Stop and Restart follow the terminal's state and call the session actions", async () => {
    const onStart = vi.fn();
    const onStop = vi.fn();
    const onRestart = vi.fn();
    const view = renderHost({ state: { kind: "stopped" }, onStart, onStop, onRestart });

    let menu = await openMenu(hostOf(view));
    expect(within(menu).getByRole("menuitem", { name: "Start" })).not.toHaveAttribute("aria-disabled", "true");
    expect(within(menu).getByRole("menuitem", { name: "Stop" })).toHaveAttribute("aria-disabled", "true");
    expect(within(menu).getByRole("menuitem", { name: "Restart" })).not.toHaveAttribute("aria-disabled", "true");
    await pick("Start");
    expect(onStart).toHaveBeenCalledTimes(1);

    view.rerender(<TerminalHost {...(view.props as Parameters<typeof TerminalHost>[0])} state={{ kind: "running" }} />);
    menu = await openMenu(hostOf(view));
    expect(within(menu).getByRole("menuitem", { name: "Start" })).toHaveAttribute("aria-disabled", "true");
    expect(within(menu).getByRole("menuitem", { name: "Stop" })).not.toHaveAttribute("aria-disabled", "true");
    await pick("Stop");
    expect(onStop).toHaveBeenCalledTimes(1);

    await openMenu(hostOf(view));
    await pick("Restart");
    expect(onRestart).toHaveBeenCalledTimes(1);
  });

  it("R1/R2: with several terminals open the menu belongs to the terminal that was right-clicked", async () => {
    render(
      <Fragment>
        <TerminalHost appId="a1" terminalId="t1" visible={false} state={{ kind: "running" }} theme="dark" onEdit={vi.fn()} />
        <TerminalHost appId="a1" terminalId="t2" visible state={{ kind: "running" }} theme="dark" onEdit={vi.fn()} />
      </Fragment>,
    );
    await waitFor(() => expect(h.instances.length).toBe(2));
    const container = document.body;
    const first = container.querySelector<HTMLElement>('[data-terminal="t1"]') as HTMLElement;
    const second = container.querySelector<HTMLElement>('[data-terminal="t2"]') as HTMLElement;
    h.instances[0].selected = false;
    h.instances[1].selected = true;

    let menu = await openMenu(second);
    expect(within(menu).getByRole("menuitem", { name: "Copy" })).not.toHaveAttribute("aria-disabled", "true");
    expect(h.instances[1].selected).toBe(true);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    menu = await openMenu(first);
    expect(within(menu).getByRole("menuitem", { name: "Copy" })).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    await openMenu(second);
    await pick("Clear");
    expect(h.instances[1].lastWrite).toBe("\x1b[2J\x1b[H");
    expect(h.instances[0].writes).toBe(0);
  });

  it("A5: the Menu key opens the menu on the focused terminal and closing returns focus to xterm", async () => {
    const view = renderHost({ state: { kind: "failedToStart", reason: "Missing shell" } });
    const button = screen.getByRole("button", { name: "Edit terminal" });
    button.focus();
    fireEvent.keyDown(button, { key: "ContextMenu" });
    expect(await screen.findByRole("menu", { name: "Terminal actions" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(h.instances[0].focused).toBeGreaterThanOrEqual(1);

    button.focus();
    fireEvent.keyDown(button, { key: "F10", shiftKey: true });
    await screen.findByRole("menu", { name: "Terminal actions" });
    await pick("Clear");
    expect(h.instances[0].focused).toBeGreaterThanOrEqual(2);
    expect(view.props).toBeTruthy();
  });
});

describe("TerminalHost readiness callbacks (A3, R5)", () => {
  it("A3/R5: a running terminal reports first output exactly once and ignores output after unmount", async () => {
    const onFirstOutput = vi.fn();
    const view = renderHost({ state: { kind: "running" }, onFirstOutput });
    await waitFor(() => expect(h.sink).not.toBeNull());
    const sink = h.sink as (bytes: Uint8Array) => void;
    sink(new Uint8Array([1]));
    expect(onFirstOutput).toHaveBeenCalledTimes(1);
    sink(new Uint8Array([2]));
    expect(onFirstOutput).toHaveBeenCalledTimes(1);
    expect(h.instances[0].writes).toBe(2);

    view.unmount();
    sink(new Uint8Array([3]));
    expect(h.instances[0].writes).toBe(2);
    expect(onFirstOutput).toHaveBeenCalledTimes(1);

    h.sink = null;
    const late = vi.fn();
    const second = renderHost({ state: { kind: "running" }, onFirstOutput: late });
    await waitFor(() => expect(h.sink).not.toBeNull());
    const lateSink = h.sink as unknown as (bytes: Uint8Array) => void;
    second.unmount();
    lateSink(new Uint8Array([4]));
    expect(late).not.toHaveBeenCalled();
  });

  it("A3/R5: a stopped, exited or failed terminal reports its mounted status banner once, while a running one does not", async () => {
    const states: TermState[] = [
      { kind: "stopped" },
      { kind: "exited", code: 2 },
      { kind: "failedToStart", reason: "Missing shell" },
    ];
    for (const state of states) {
      const onStatusBannerShown = vi.fn();
      const view = renderHost({ state, onStatusBannerShown });
      await waitFor(() => expect(onStatusBannerShown).toHaveBeenCalledTimes(1));
      expect(view.container.querySelector('[role="status"]')).not.toBeNull();
      view.rerender(<TerminalHost {...(view.props as Parameters<typeof TerminalHost>[0])} state={state} />);
      expect(onStatusBannerShown).toHaveBeenCalledTimes(1);
      view.unmount();
    }

    const running = vi.fn();
    const view = renderHost({ state: { kind: "running" }, onStatusBannerShown: running });
    expect(running).not.toHaveBeenCalled();
    view.unmount();
  });
});
