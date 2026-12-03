import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  osc: {} as Record<number, (data: string) => boolean>,
  write: vi.fn(),
  sink: null as null | ((bytes: Uint8Array) => void),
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
    attachCustomKeyEventHandler() {}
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
    clearSelection() {}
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
vi.mock("../../api/notifications", () => ({
  notificationsApi: { consoleFinished: vi.fn(async () => true) },
}));

import { notificationsApi } from "../../api/notifications";
import { MAX_REPORTS } from "./shellMarks";
import { TerminalHost } from "./TerminalHost";

let now = 1_000;

async function show(names?: { taskName?: string; workspaceName?: string }) {
  render(
    <TerminalHost
      appId="a1"
      terminalId="t1"
      visible
      state={{ kind: "running" }}
      theme="dark"
      taskName={names?.taskName}
      workspaceName={names?.workspaceName}
      onEdit={vi.fn()}
    />
  );
  await waitFor(() => expect(h.osc[133]).toBeTypeOf("function"));
}

async function mark(ident: number, data: string) {
  await act(async () => {
    h.osc[ident](data);
  });
}

beforeEach(() => {
  h.osc = {};
  h.write.mockClear();
  h.sink = null;
  vi.mocked(notificationsApi.consoleFinished).mockClear();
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

describe("R8 Console finish notifications", () => {
  it("sends one notification carrying the measured duration and exit code after a minute", async () => {
    await show();
    await mark(133, "B");

    now = 1_000 + 61_000;
    await mark(133, "D;0");

    expect(notificationsApi.consoleFinished).toHaveBeenCalledTimes(1);
    expect(notificationsApi.consoleFinished).toHaveBeenCalledWith("t1", 61_000, 0);
  });

  it("sends no notification for a command that finishes under a minute", async () => {
    await show();
    await mark(133, "B");

    now = 1_000 + 59_999;
    await mark(133, "D;0");

    expect(notificationsApi.consoleFinished).not.toHaveBeenCalled();
  });

  it("still notifies a long finish after the report cap has filled", async () => {
    await show();

    // Fill well past MAX_REPORTS with quick commands; none of them notify.
    for (let i = 0; i < MAX_REPORTS + 2; i += 1) {
      await mark(133, "B");
      now += 1_000;
      await mark(133, "D;0");
    }
    expect(notificationsApi.consoleFinished).not.toHaveBeenCalled();

    // The next command runs a minute; its report is appended even though the list is capped.
    await mark(133, "B");
    now += 61_000;
    await mark(133, "D;0");

    expect(notificationsApi.consoleFinished).toHaveBeenCalledTimes(1);
    expect(notificationsApi.consoleFinished).toHaveBeenCalledWith("t1", 61_000, 0);
  });
});

describe("R10/R12/A1 Console finish display names", () => {
  it("R10/A1: carries the Console title and workspace name the window already holds", async () => {
    await show({ taskName: "Console 1", workspaceName: "Web App" });
    await mark(133, "B");

    now = 1_000 + 61_000;
    await mark(133, "D;0");

    expect(notificationsApi.consoleFinished).toHaveBeenCalledTimes(1);
    expect(notificationsApi.consoleFinished).toHaveBeenCalledWith("t1", 61_000, 0, {
      taskName: "Console 1",
      workspaceName: "Web App",
    });
  });

  it("A1: a missing display name is omitted so the core falls back to the stable id", async () => {
    await show();
    await mark(133, "B");

    now = 1_000 + 61_000;
    await mark(133, "D;1");

    expect(notificationsApi.consoleFinished).toHaveBeenCalledWith("t1", 61_000, 1);
    expect(vi.mocked(notificationsApi.consoleFinished).mock.calls[0]).toHaveLength(3);
  });

  it("R10/A1: an unknown exit code still carries the names and claims no verdict", async () => {
    await show({ taskName: "Console 2", workspaceName: "Web App" });
    await mark(133, "B");

    now = 1_000 + 61_000;
    await mark(133, "D");

    expect(notificationsApi.consoleFinished).toHaveBeenCalledWith("t1", 61_000, null, {
      taskName: "Console 2",
      workspaceName: "Web App",
    });
  });

  it("R12: several long commands finishing close together each raise their own finish", async () => {
    await show({ taskName: "Console 1", workspaceName: "Web App" });
    await mark(133, "B");
    now += 61_000;
    await mark(133, "D;0");

    await mark(133, "B");
    now += 60_000;
    await mark(133, "D;0");

    expect(notificationsApi.consoleFinished).toHaveBeenCalledTimes(2);
  });
});
