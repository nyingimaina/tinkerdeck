import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigView, TerminalDef } from "./state/model";

// Freezes what the workspace tabs did before the Quality tab was added (USR-004).
const h = vi.hoisted(() => ({ view: null as unknown as ConfigView }));

vi.mock("./api/tauri", () => {
  const api = {
    getConfig: vi.fn(async () => h.view),
    terminalStates: vi.fn(async () => []),
    pathsExist: vi.fn(async (paths: string[]) => paths.map(() => true)),
    gitInfo: vi.fn(async () => null),
    listShells: vi.fn(async () => []),
    touchWorkspace: vi.fn(async () => undefined),
  };
  return {
    api,
    onStdinPrompt: vi.fn(async () => () => {}),
    attachTerminal: vi.fn(async () => undefined),
    onUpdateProgress: vi.fn(async () => () => {}),
    onTerminalState: vi.fn(async () => () => {}),
    onCloseRequested: vi.fn(async () => () => {}),
    pickFolder: vi.fn(async () => null),
    errorText: (e: unknown) => String(e),
  };
});
vi.mock("./features/terminals/TerminalHost", () => ({ TerminalHost: () => <div /> }));
vi.mock("./api/editor", () => ({
  editorApi: {
    list: vi.fn(async () => ({ open: [], bin: [] })),
    takePending: vi.fn(async () => []),
    onOpen: vi.fn(async () => () => {}),
    touch: vi.fn(async () => undefined),
  },
}));
vi.mock("./api/explorer", () => ({
  explorerApi: {
    list: vi.fn(async (path: string) => ({ path, entries: [], total: 0, truncated: false, locked: false })),
    drives: vi.fn(async () => []),
    home: vi.fn(async () => null),
  },
}));

import { App } from "./App";

const T = (id: string, name: string): TerminalDef => ({ id, name, cwd: ".", command: "", env: {} });

async function openWorkspace() {
  const buttons = await screen.findAllByRole("button", { name: "Open Qonsol" });
  await userEvent.click(buttons[0]);
  await screen.findByRole("button", { name: "Edit Qonsol" });
}
const workspaceTabs = () =>
  [...document.querySelectorAll<HTMLElement>('[role="tab"][data-value]')].map((t) => t.dataset.value ?? "");
const selected = () => document.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute("data-value");

async function openChooser() {
  const strip = document.querySelector<HTMLElement>('[class*="_strip_"]');
  if (!strip) throw new Error("tab strip not found");
  fireEvent.dblClick(strip);
  await screen.findByRole("button", { name: "Close new tab" });
}

async function chooseGit() {
  await openChooser();
  const group = screen.getByRole("group", { name: "New tab options" });
  await userEvent.click(within(group).getByRole("button", { name: "Git" }));
  await waitFor(() => expect(selected()).toBe("git:a1"));
}

beforeEach(() => {
  h.view = {
    config: {
      version: 1,
      theme: "dark",
      shell: "powershell.exe",
      lastRunning: [],
      apps: [{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api"), T("t2", "worker")] }],
    },
    status: { locked: false, permanent: false, message: null, path: "C:\\cfg.json" },
    jobWarning: null,
  };
  localStorage.clear();
});

describe("R1 characterization: workspace tabs and chooser as they were", () => {
  it("R1: a workspace opens on its first terminal and the chooser offers the five tab kinds", async () => {
    render(<App />);
    await openWorkspace();
    expect(workspaceTabs()).toEqual(["t1", "t2", "console-a1", "browser:a1"]);
    expect(selected()).toBe("t1");
    await openChooser();
    const kinds = within(screen.getByRole("group", { name: "New tab options" })).getAllByRole("button");
    expect(kinds.map((b) => b.textContent)).toEqual(["Terminal", "Editor", "Console", "Browser", "Git"]);
  });

  it("R1: the Git tab is added, selected, deselected by a terminal and closed from its menu", async () => {
    render(<App />);
    await openWorkspace();
    await chooseGit();
    await userEvent.click(screen.getByRole("tab", { name: /worker/ }));
    await waitFor(() => expect(selected()).toBe("t2"));
    expect(workspaceTabs()).toContain("git:a1");
    fireEvent.contextMenu(screen.getByRole("tab", { name: /Git/ }), { clientX: 10, clientY: 10 });
    const menu = await screen.findByRole("menu", { name: "Tab actions" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close" }));
    await waitFor(() => expect(workspaceTabs()).not.toContain("git:a1"));
    expect(selected()).toBe("t2");
  });

  it("R1: a remembered Git tab is selected again after a restart", async () => {
    const first = render(<App />);
    await openWorkspace();
    await chooseGit();
    first.unmount();
    render(<App />);
    await waitFor(() => expect(selected()).toBe("git:a1"));
  });
});
