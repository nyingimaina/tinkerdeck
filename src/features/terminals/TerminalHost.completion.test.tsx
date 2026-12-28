// @ts-expect-error -- Node's fs is available to the test runner; the window build ships no Node types.
import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  osc: {} as Record<number, (data: string) => boolean>,
  write: vi.fn(),
  sink: null as null | ((bytes: Uint8Array) => void),
  scrollToBottom: vi.fn(),
  scrollToLine: vi.fn(),
  selectAll: vi.fn(),
  clearSelection: vi.fn(),
  keyHandler: null as null | ((e: KeyboardEvent) => boolean),
  invoke: vi.fn(async () => true),
}));

vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    options: { theme?: unknown } = {};
    cols = 80;
    rows = 24;
    parser = {
      registerOscHandler: (ident: number, cb: (data: string) => boolean) => {
        h.osc[ident] = cb;
        return { dispose: vi.fn() };
      },
    };
    loadAddon() {}
    open() {}
    attachCustomKeyEventHandler(cb: (e: KeyboardEvent) => boolean) {
      h.keyHandler = cb;
    }
    onData() {}
    onBinary() {}
    write(bytes: Uint8Array) {
      h.write(bytes);
    }
    dispose() {}
    focus() {}
    hasSelection() {
      return false;
    }
    getSelection() {
      return "";
    }
    clearSelection() {
      h.clearSelection();
    }
    scrollToBottom() {
      h.scrollToBottom();
    }
    scrollToLine() {
      h.scrollToLine();
    }
    selectAll() {
      h.selectAll();
    }
    paste() {}
  },
}));

vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("../../api/tauri", () => ({
  api: { resize: vi.fn(async () => {}), writeInput: vi.fn(async () => {}) },
  attachTerminal: vi.fn(async (_app: string, _terminal: string, sink: (b: Uint8Array) => void) => {
    h.sink = sink;
  }),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

import { notificationsApi } from "../../api/notifications";
import { api } from "../../api/tauri";
import { TerminalHost } from "./TerminalHost";

let now = 1_000;

function renderHost() {
  render(
    <TerminalHost
      appId="a1"
      terminalId="t1"
      visible
      state={{ kind: "running" }}
      theme="dark"
      onEdit={vi.fn()}
    />
  );
}

async function show() {
  renderHost();
  await waitFor(() => expect(h.osc[133]).toBeTypeOf("function"));
}

async function mark(ident: number, data: string) {
  await act(async () => {
    h.osc[ident](data);
  });
}

/** Run the terminal's own xterm key handler, the way xterm does for a real keydown. */
function terminalKey(init: { key: string; shiftKey?: boolean }) {
  const preventDefault = vi.fn();
  const event = {
    type: "keydown",
    key: init.key,
    shiftKey: init.shiftKey ?? false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    preventDefault,
  } as unknown as KeyboardEvent;
  const handled = h.keyHandler ? h.keyHandler(event) : true;
  return { handled, preventDefault };
}

// Fake only the timer APIs so the Date.now spy that measures command duration still works.
const fakeTimers = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

const advance = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

beforeEach(() => {
  h.osc = {};
  h.write.mockClear();
  h.sink = null;
  h.scrollToBottom.mockClear();
  h.scrollToLine.mockClear();
  h.selectAll.mockClear();
  h.clearSelection.mockClear();
  h.keyHandler = null;
  vi.mocked(api.writeInput).mockClear();
  h.invoke.mockClear();
  now = 1_000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("R6 Console completion", () => {
  it("shows no completion and keeps its raw output when the shell supplies no marks", async () => {
    await show();
    act(() => h.sink?.(new Uint8Array([104, 105])));

    expect(h.write).toHaveBeenCalled();
    expect(screen.queryByText(/Command finished/)).toBeNull();
    expect(screen.queryByText(/Succeeded/)).toBeNull();
    expect(document.querySelector("[data-console-completion]")).toBeNull();
  });

  it("shows a command as running until its finish mark, then reports success", async () => {
    await show();

    await mark(133, "B");
    expect(screen.getByText("Command running…")).toBeInTheDocument();

    await mark(133, "D;0");
    expect(screen.getByText("Command finished")).toBeInTheDocument();
    expect(screen.getByText("Succeeded")).toBeInTheDocument();
    expect(screen.queryByText("Command running…")).toBeNull();
  });

  it("reports a non-zero exit code as failed", async () => {
    await show();
    await mark(133, "B");
    await mark(133, "D;1");
    expect(screen.getByText("Failed (exit code 1)")).toBeInTheDocument();
  });

  it("shows a completion without a verdict when the finish mark has no exit code", async () => {
    await show();
    await mark(633, "B");
    await mark(633, "D");
    expect(screen.getByText("Command finished")).toBeInTheDocument();
    expect(screen.getByText("Finished")).toBeInTheDocument();
    expect(screen.queryByText(/Succeeded/)).toBeNull();
    expect(screen.queryByText(/Failed/)).toBeNull();
  });

  it("keeps a separate report for each command in one session", async () => {
    await show();
    await mark(133, "B");
    await mark(133, "D;0");
    await mark(133, "B");
    await mark(133, "D;2");

    expect(screen.getByText("Succeeded")).toBeInTheDocument();
    expect(screen.getByText("Failed (exit code 2)")).toBeInTheDocument();
  });
});

describe("R1 completion card auto-dismiss", () => {
  it("R1: hides the card about twelve seconds after it appears with no user action", async () => {
    fakeTimers();
    try {
      renderHost();
      await mark(133, "B");
      await mark(133, "D;0");
      expect(screen.getByText("Command finished")).toBeInTheDocument();

      advance(11_999);
      expect(screen.getByText("Command finished")).toBeInTheDocument();
      advance(1);
      expect(screen.queryByText("Command finished")).toBeNull();
      expect(document.querySelector("[data-console-completion]")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("R1: a new shell mark restarts the twelve-second delay on the one card", async () => {
    fakeTimers();
    try {
      renderHost();
      await mark(133, "B");
      advance(9_000);
      await mark(133, "D;0"); // finish is a new mark: the delay restarts from here

      advance(9_000);
      expect(screen.getByText("Command finished")).toBeInTheDocument();
      expect(document.querySelectorAll("[data-console-completion]")).toHaveLength(1);

      advance(3_000);
      expect(document.querySelector("[data-console-completion]")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("R1: the card still clears while the window is in the background or unfocused", async () => {
    fakeTimers();
    try {
      renderHost();
      await mark(133, "B");
      await mark(133, "D;1");
      Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
        window.dispatchEvent(new Event("blur"));
      });

      advance(12_000);
      expect(document.querySelector("[data-console-completion]")).toBeNull();
    } finally {
      Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
      vi.useRealTimers();
    }
  });

  it("R1: a cleared card does not reappear on its own and keeps the output and recorded results", async () => {
    fakeTimers();
    try {
      renderHost();
      await mark(133, "B");
      await mark(133, "D;0");

      advance(12_000);
      expect(document.querySelector("[data-console-completion]")).toBeNull();

      // No new mark: it must not come back however long we wait.
      advance(60_000);
      expect(document.querySelector("[data-console-completion]")).toBeNull();

      // Clearing hid the notice only: raw output still reaches the terminal.
      act(() => h.sink?.(new Uint8Array([104, 105])));
      expect(h.write).toHaveBeenCalled();

      // And the recorded result survives: the next command still lists it.
      await mark(133, "B");
      expect(screen.getByText("Command running…")).toBeInTheDocument();
      expect(screen.getByText("Succeeded")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("R2 completion card close", () => {
  it("R2: the close control removes the card immediately with a click", async () => {
    await show();
    await mark(133, "B");
    await mark(133, "D;0");
    expect(screen.getByText("Command finished")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Close command completion" }));
    expect(document.querySelector("[data-console-completion]")).toBeNull();
  });

  it("R2: the close control can be reached and operated with the keyboard alone", async () => {
    await show();
    await mark(133, "B");
    await mark(133, "D;0");
    const close = screen.getByRole("button", { name: "Close command completion" });
    expect(close).not.toHaveFocus();

    // Reach it by keyboard alone: Tab must move focus onto the control. If the control were
    // removed from the tab order (e.g. tabindex="-1"), this tab would skip it and fail here.
    const user = userEvent.setup();
    await user.tab();
    expect(close).toHaveFocus();

    await user.keyboard("{Enter}");
    expect(document.querySelector("[data-console-completion]")).toBeNull();
  });

  it("R2: Tab leaves the terminal for the close control while the card shows, and not otherwise", async () => {
    await show();

    // With no card on screen the terminal still owns Tab, so shell completion keeps working.
    expect(terminalKey({ key: "Tab" }).handled).toBe(true);

    await mark(133, "B");
    await mark(133, "D;0");
    const close = screen.getByRole("button", { name: "Close command completion" });
    expect(close).not.toHaveFocus();

    // The card is up: Tab must not be swallowed by xterm; it moves focus onto the close control.
    const tab = terminalKey({ key: "Tab" });
    expect(tab.preventDefault).toHaveBeenCalled();
    expect(tab.handled).toBe(false);
    expect(close).toHaveFocus();

    // Shift+Tab reaches the same control.
    const back = terminalKey({ key: "Tab", shiftKey: true });
    expect(back.handled).toBe(false);
    expect(close).toHaveFocus();

    // And it is operated with the keyboard alone.
    await userEvent.setup().keyboard("{Enter}");
    expect(document.querySelector("[data-console-completion]")).toBeNull();
  });

  it("R2: closing while another command runs neither cancels it nor sends input", async () => {
    await show();
    await mark(133, "B");
    fireEvent.click(screen.getByRole("button", { name: "Close command completion" }));
    expect(document.querySelector("[data-console-completion]")).toBeNull();
    expect(api.writeInput).not.toHaveBeenCalled();

    // The running command is unaffected: its finish is still recorded and shown.
    await mark(133, "D;0");
    expect(screen.getByText("Command finished")).toBeInTheDocument();
    expect(screen.getByText("Succeeded")).toBeInTheDocument();
  });

  it("R2: closing hides only the notice, not the recorded completion result", async () => {
    await show();
    await mark(133, "B");
    await mark(133, "D;0");
    expect(screen.getByText("Succeeded")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Close command completion" }));
    expect(document.querySelector("[data-console-completion]")).toBeNull();

    // The next mark shows the same recorded result rather than a fresh empty card.
    await mark(133, "B");
    expect(screen.getByText("Succeeded")).toBeInTheDocument();
  });

  it("R2: closing stays hidden until the next shell mark arrives", async () => {
    fakeTimers();
    try {
      renderHost();
      await mark(133, "B");
      await mark(133, "D;0");
      fireEvent.click(screen.getByRole("button", { name: "Close command completion" }));
      expect(document.querySelector("[data-console-completion]")).toBeNull();

      advance(60_000);
      expect(document.querySelector("[data-console-completion]")).toBeNull();

      await mark(133, "B");
      expect(screen.getByText("Command running…")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("R3 completion card does not obstruct the terminal", () => {
  it("R3: showing the card does not take focus", async () => {
    await show();
    await mark(133, "B");
    await mark(133, "D;0");
    const close = screen.getByRole("button", { name: "Close command completion" });
    expect(close).not.toHaveFocus();
    expect(document.activeElement).not.toBe(close);
  });

  it("R3: opening the card does not scroll the terminal or clear the user's selection", async () => {
    await show();
    await mark(133, "B");
    await mark(133, "D;0");
    expect(h.scrollToBottom).not.toHaveBeenCalled();
    expect(h.scrollToLine).not.toHaveBeenCalled();
    expect(h.selectAll).not.toHaveBeenCalled();
    expect(h.clearSelection).not.toHaveBeenCalled();
  });
});

describe("R4 completion card still shows state and up to five results", () => {
  it("R4: a running command shows its state with no empty results section", async () => {
    await show();
    await mark(133, "B");
    expect(screen.getByText("Command running…")).toBeInTheDocument();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("R4: when more than five results exist only five are shown", async () => {
    await show();
    for (let i = 0; i < 6; i += 1) {
      await mark(133, "B");
      await mark(133, i === 5 ? "D;1" : "D;0");
    }

    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    // The last five are shown, including the newest (failed) one.
    expect(screen.getByText("Failed (exit code 1)")).toBeInTheDocument();
    expect(screen.getAllByText("Succeeded")).toHaveLength(4);
  });
});

describe("R5 Console finish notifications are owned by the core", () => {
  it("R5/A3: the completion card still shows a parsed report while the window has no finish trigger", async () => {
    await show();
    await mark(133, "B");

    now = 1_000 + 61_000;
    await mark(133, "D;0");

    expect(screen.getByText("Command finished")).toBeInTheDocument();
    expect(screen.getByText("Succeeded")).toBeInTheDocument();
    expect("consoleFinished" in notificationsApi).toBe(false);
    expect(h.invoke).not.toHaveBeenCalled();
  });

  it("R5: a long Console finish never delivers its own toast from the window", async () => {
    await show();
    await mark(133, "B");
    now = 1_000 + 61_000;
    await mark(133, "D;0");
    expect(h.invoke).not.toHaveBeenCalledWith("notify_console_finished", expect.anything());
    expect(h.invoke).not.toHaveBeenCalled();
  });

  it("R5: a finish the core's 60-second rule ignores still shows the card and sends no toast", async () => {
    await show();
    await mark(133, "B");

    now = 1_000 + 59_999;
    await mark(133, "D;0");

    expect(screen.getByText("Command finished")).toBeInTheDocument();
    expect(h.invoke).not.toHaveBeenCalled();
  });

  it("R5/A3: the window keeps mark parsing for the card but carries no trigger or 60-second copy", () => {
    const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
    const hook = readFileSync(`${cwd}/src/features/terminals/useConsoleCompletion.ts`, "utf8");
    const host = readFileSync(`${cwd}/src/features/terminals/TerminalHost.tsx`, "utf8");
    const app = readFileSync(`${cwd}/src/App.tsx`, "utf8");
    expect(hook).not.toContain("consoleFinished");
    expect(hook).not.toContain("notificationsApi");
    expect(hook).not.toContain("LONG_COMMAND_MS");
    expect(hook).not.toContain("60_000");
    expect(hook).toContain("parseShellMark");
    expect(host).not.toContain("taskName");
    expect(host).not.toContain("workspaceName");
    expect(app).not.toContain("taskName={");
  });
});
