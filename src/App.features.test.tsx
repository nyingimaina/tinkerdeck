import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigView } from "./state/model";

const h = vi.hoisted(() => ({
  stateCb: null as null | ((p: unknown) => void),
  view: null as unknown,
  states: [] as unknown[],
  repo: null as unknown,
  picked: null as string | null,
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
}));

vi.mock("./api/tauri", () => {
  const names = [
    "saveWorkspaces", "setTheme", "setShell", "setLastRunning", "ackConfig", "startTerminal", "stopTerminal", "restartTerminal",
    "startAll", "stopAll", "writeInput", "resize", "openConfigFolder", "quitApp", "touchWorkspace", "setFavourite", "checkUpdate", "downloadUpdate", "applyUpdate", "setUpdateSettings",
    "gitSwitch", "gitFetch", "gitPull", "gitPush", "gitSync", "gitDeleteBranch",
    "gitStage", "gitUnstage", "gitDiscard", "gitMerge", "gitCheckoutCommit",
  ];
  for (const n of names) h.api[n] = vi.fn(async () => undefined);
  for (const n of ["detectWorkspace", "suggestCommands", "listSubfolders", "dockerContainers", "gitChanges", "gitLog", "gitCommitFiles"])
    h.api[n] = vi.fn(async () => []);
  h.api.gitCommit = vi.fn(async () => "abc1234");
  h.api.getConfig = vi.fn(async () => h.view);
  h.api.terminalStates = vi.fn(async () => h.states);
  h.api.pathsExist = vi.fn(async (p: string[]) => p.map(() => true));
  h.api.gitInfo = vi.fn(async () => h.repo);
  h.api.listShells = vi.fn(async () => [
    { id: "powershell.exe", name: "Windows PowerShell", path: "a" },
    { id: "pwsh.exe", name: "PowerShell 7", path: "b" },
    { id: "gitbash", name: "Git Bash", path: "c" },
  ]);
  h.api.gitBranches = vi.fn(async () => ({ current: "main", local: ["main", "feature"], remote: [] }));
  h.api.gitDeleteBranch = vi.fn(async () => ({ status: "deleted" }));
  return {
    api: h.api,
    onStdinPrompt: vi.fn(async () => () => {}),
    attachTerminal: vi.fn(async () => undefined),
    onUpdateProgress: vi.fn(async () => () => {}),
    onTerminalState: vi.fn(async (cb: (p: unknown) => void) => ((h.stateCb = cb), () => {})),
    onCloseRequested: vi.fn(async () => () => {}),
    pickFolder: vi.fn(async () => h.picked),
    errorText: (e: unknown) => String(e),
  };
});

vi.mock("./features/terminals/TerminalHost", () => ({
  TerminalHost: ({
    terminalId,
    visible,
    onStatusBannerShown,
  }: {
    terminalId: string;
    visible: boolean;
    onStatusBannerShown?: () => void;
  }) => {
    useEffect(() => {
      onStatusBannerShown?.();
    }, []);
    return <div data-testid={`host-${terminalId}`} data-visible={String(visible)} />;
  },
}));

// The Files explorer reads one level per root; a quiet empty listing keeps these suites as they were (A3).
vi.mock("./api/explorer", () => ({
  explorerApi: {
    list: vi.fn(async (path: string) => ({ path, entries: [], total: 0, truncated: false, locked: false })),
    drives: vi.fn(async () => []),
    home: vi.fn(async () => null),
  },
}));

import { App } from "./App";
import { taskRegistry } from "./shared/tasks/taskRegistry";

const T = (id: string, name: string) => ({ id, name, cwd: ".", command: "", env: {} });
const view = (apps = [{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api"), T("t2", "web")] }]): ConfigView => ({
  config: { version: 1, theme: "dark", shell: "powershell.exe", lastRunning: [], apps },
  status: { locked: false, permanent: false, message: null, path: "C:\\cfg.json" },
  jobWarning: null,
});
const repo = (o: object = {}) => ({
  toplevel: "E:\\q", branch: "main", detached: false, head: "abc1234", dirty: false, hasUpstream: true, ahead: 0, behind: 0, ...o,
});

async function openApp(name = "Qonsol") {
  const buttons = await screen.findAllByRole("button", { name: `Open ${name}` });
  await userEvent.click(buttons[0]);
  await screen.findByRole("button", { name: `Edit ${name}` });
}

/** Open the workspace's single Git tab from the top bar (R3). */
async function expandGit() {
  await userEvent.click(await screen.findByRole("button", { name: "Git" }));
  return screen.findByRole("region", { name: "Git" }, { timeout: 5000 });
}

beforeEach(() => {
  taskRegistry.reset();
  Object.values(h.api).forEach((f) => f.mockClear());
  h.api.gitCommit = vi.fn(async () => "abc1234");
  h.view = view();
  h.states = [];
  h.repo = null;
  h.picked = null;
  localStorage.clear();
});

describe("Home", () => {
  it("launches on Home and opens an app from its card, recording it as recent", async () => {
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Home", level: 2 })).toBeInTheDocument();
    await openApp();
    expect(h.api.touchWorkspace).toHaveBeenCalledWith("a1");
    await userEvent.click(screen.getByRole("button", { name: /Home/ }));
    expect(await screen.findByRole("heading", { name: "Home", level: 2 })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Recent" })).getByText("Qonsol")).toBeInTheDocument();
  });

  it("T28: starring an app saves it as a favourite and shows it under Favourites", async () => {
    render(<App />);
    await userEvent.click((await screen.findAllByRole("button", { name: "Add Qonsol to favourites" }))[0]);
    expect(h.api.setFavourite).toHaveBeenCalledWith("a1", true);
    expect(await screen.findByRole("region", { name: "Favourites" })).toBeInTheDocument();
  });

  it("Start all on a card starts the app and counts as opening it", async () => {
    render(<App />);
    await userEvent.click((await screen.findAllByRole("button", { name: "Start all in Qonsol" }))[0]);
    expect(h.api.startAll).toHaveBeenCalledWith("a1");
    expect(h.api.touchWorkspace).toHaveBeenCalledWith("a1");
  });

  it("T29: a missing project folder is greyed out on Home", async () => {
    h.api.pathsExist = vi.fn(async (p: string[]) => p.map(() => false));
    render(<App />);
    expect((await screen.findAllByText("Folder not found")).length).toBeGreaterThan(0);
    h.api.pathsExist = vi.fn(async (p: string[]) => p.map(() => true));
  });

  it("Open folder… detects the project, saves the app and opens it in one step", async () => {
    h.picked = "E:\\code\\Shop";
    h.api.detectWorkspace = vi.fn(async () => [
      { name: "frontend", cwd: "frontend", command: "npm run dev", stopCommand: null, kind: "node", primary: true },
      { name: "frontend", cwd: "admin", command: "npm run dev", stopCommand: null, kind: "node", primary: true },
    ]);
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: /Open folder/ }));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalled());
    const saved = h.api.saveWorkspaces.mock.calls[0][0] as { name: string; root: string; terminals: { name: string }[] }[];
    const created = saved[saved.length - 1];
    expect(created).toMatchObject({ name: "Shop", root: "E:\\code\\Shop" });
    expect(created.terminals.map((t) => t.name)).toEqual(["frontend", "frontend 2"]);
    expect(await screen.findByRole("button", { name: "Edit Shop" })).toBeInTheDocument();
  });

  it("R6: Open folder… lists terminal detection as a task while it runs", async () => {
    h.picked = "E:\\code\\Shop";
    let answer!: (v: unknown[]) => void;
    h.api.detectWorkspace = vi.fn(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: /Open folder/ }));

    await waitFor(() =>
      expect(taskRegistry.getSnapshot()).toEqual(
        expect.arrayContaining([expect.objectContaining({ label: "Detecting terminals", state: "running" })]),
      ),
    );
    await act(async () => answer([]));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalled());
    expect(
      taskRegistry.getSnapshot().filter((t) => t.label === "Detecting terminals" && t.state === "running"),
    ).toEqual([]);
  });

  it("REV-1 R7: Open folder… names a folder with no name 'Workspace', never 'App'", async () => {
    h.picked = "\\";
    h.api.detectWorkspace = vi.fn(async () => []);
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: /Open folder/ }));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalled());
    const saved = h.api.saveWorkspaces.mock.calls[0][0] as { name: string }[];
    expect(saved[saved.length - 1].name).toBe("Workspace");
  });

  it("Open folder… does nothing when the picker is cancelled", async () => {
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: /Open folder/ }));
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
  });
});

describe("Git in the app", () => {
  it("R4/R3: shows the branch in the footer and in the Git tab, and nothing for a plain folder", async () => {
    h.repo = repo({ dirty: true });
    render(<App />);
    await openApp();
    const footer = screen.getByRole("contentinfo", { name: "Status" });
    expect(within(footer).getByRole("button", { name: /main/ })).toBeInTheDocument();
    const region = await expandGit();
    expect(within(region).getByRole("button", { name: /Switch branch, current main/ })).toHaveTextContent("main ●");
  }, 20000);

  it("R3/R4: outside a repository the footer shows no branch and the Git tab opens the empty state", async () => {
    render(<App />);
    await openApp();
    await waitFor(() => expect(h.api.gitInfo).toHaveBeenCalled());
    const footer = screen.getByRole("contentinfo", { name: "Status" });
    expect(within(footer).queryByRole("button", { name: /main/ })).toBeNull();
    const region = await expandGit();
    expect(within(region).queryByRole("button", { name: /Switch branch/ })).toBeNull();
    expect(within(region).getByText(/Nothing to commit/)).toBeInTheDocument();
  }, 20000);

  it("T30/T31: switching branch with nothing running switches immediately", async () => {
    h.repo = repo();
    render(<App />);
    await openApp();
    await expandGit();
    await userEvent.click(await screen.findByRole("button", { name: /Switch branch/ }));
    await userEvent.click(await screen.findByRole("button", { name: "feature" }));
    await waitFor(() => expect(h.api.gitSwitch).toHaveBeenCalledWith("a1", "feature"));
    expect(screen.queryByRole("dialog", { name: /Switch to/ })).toBeNull();
  }, 20000);

  it("T31: with terminals running it warns and offers stop, switch, start", async () => {
    h.repo = repo();
    h.states = [{ terminalId: "t1", appId: "a1", state: { kind: "running" } }];
    h.api.stopTerminal.mockImplementation(async () => {
      h.stateCb?.({ terminalId: "t1", appId: "a1", state: { kind: "stopped" } });
    });
    render(<App />);
    await openApp();
    await expandGit();
    await userEvent.click(await screen.findByRole("button", { name: /Switch branch/ }));
    await userEvent.click(await screen.findByRole("button", { name: "feature" }));
    const dlg = await screen.findByRole("dialog", { name: "Switch to feature?" }, { timeout: 5000 });
    expect(dlg).toHaveTextContent("1 terminal is running");
    expect(h.api.gitSwitch).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Stop all, switch, Start all" }));
    await waitFor(() => expect(h.api.stopTerminal).toHaveBeenCalledWith("a1", "t1"));
    await waitFor(() => expect(h.api.gitSwitch).toHaveBeenCalledWith("a1", "feature"));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "t1")); // only the one that ran
    expect(h.api.startTerminal).toHaveBeenCalledTimes(1);
  });

  it("the warning offers Switch anyway and Cancel", async () => {
    h.repo = repo();
    h.states = [{ terminalId: "t2", appId: "a1", state: { kind: "running" } }];
    render(<App />);
    await openApp();
    await expandGit();
    await userEvent.click(await screen.findByRole("button", { name: /Switch branch/ }));
    await userEvent.click(await screen.findByRole("button", { name: "feature" }));
    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(h.api.gitSwitch).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: /Switch branch/ }));
    await userEvent.click(await screen.findByRole("button", { name: "feature" }));
    await userEvent.click(await screen.findByRole("button", { name: "Switch anyway" }));
    await waitFor(() => expect(h.api.gitSwitch).toHaveBeenCalledWith("a1", "feature"));
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
  });

  it("T33: Sync, Push and Pull call Rust and show the result message", async () => {
    h.repo = repo({ ahead: 1 });
    h.api.gitSync.mockResolvedValue("Synced: pulled and pushed.");
    render(<App />);
    await openApp();
    await expandGit();
    await userEvent.click(await screen.findByRole("button", { name: /Sync/ }));
    expect(h.api.gitSync).toHaveBeenCalledWith("a1");
    expect(await screen.findByText("Synced: pulled and pushed.")).toBeInTheDocument();
  });

  it("T34: a failed pull shows git's explanation as an error", async () => {
    h.repo = repo({ behind: 1, ahead: 1 });
    h.api.gitPull.mockRejectedValue("Your branch and the remote have both changed, so a fast-forward is not possible.");
    render(<App />);
    await openApp();
    await expandGit();
    await userEvent.click(await screen.findByRole("button", { name: /Pull/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("fast-forward is not possible");
  });

  it("R3: the top-bar Git button opens the Git tab with the Changes view", async () => {
    h.repo = repo({ dirty: true });
    h.api.gitChanges = vi.fn(async () => [{ path: "a.txt", status: "M", staged: false, conflict: false }]);
    render(<App />);
    await openApp();
    const region = await expandGit();
    expect(within(region).getByRole("tab", { name: "Changes" })).toHaveAttribute("aria-selected", "true");
    expect(await within(region).findByLabelText("a.txt")).toBeInTheDocument();
  });

  it("R3/R5: the Git tab is closed until the Git button opens it, and closing it lets the button reopen the one tab", async () => {
    h.repo = repo({ dirty: true });
    render(<App />);
    await openApp();
    expect(screen.queryByRole("tab", { name: "Git" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Git" })).toBeNull();

    await expandGit();
    expect(screen.getByRole("tab", { name: "Git" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("tab", { name: "Git" })).toHaveLength(1);

    fireEvent.contextMenu(screen.getByRole("tab", { name: "Git" }), { clientX: 10, clientY: 10 });
    const menu = await screen.findByRole("menu", { name: "Tab actions" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: "Git" })).toBeNull());
    expect(screen.queryByRole("region", { name: "Git" })).toBeNull();

    await expandGit();
    expect(screen.getAllByRole("tab", { name: "Git" })).toHaveLength(1);
    expect(screen.getByRole("tab", { name: "Git" })).toHaveAttribute("aria-selected", "true");
  });

  it("R3: a successful commit offers Sync inside the Git tab, syncing only when chosen", async () => {
    h.repo = repo({ dirty: true });
    h.api.gitChanges = vi.fn(async () => [{ path: "a.txt", status: "M", staged: false, conflict: false }]);
    render(<App />);
    await openApp();
    const region = await expandGit();

    await userEvent.type(within(region).getByLabelText("Commit message"), "fix things");
    await userEvent.click(within(region).getByRole("button", { name: /Commit 1 file/ }));

    const offer = await within(region).findByRole("alert");
    expect(offer).toHaveTextContent(/Committed/);
    expect(h.api.gitCommit).toHaveBeenCalledWith("a1", ["a.txt"], "fix things");
    expect(h.api.gitSync).not.toHaveBeenCalled();

    await userEvent.click(within(offer).getByRole("button", { name: "Sync now" }));
    expect(h.api.gitSync).toHaveBeenCalledWith("a1");
    await waitFor(() => expect(within(region).queryByText(/Committed\. Sync/)).toBeNull());
  });

  it("R3: a failed commit keeps the Git tab open and shows the error, with no Sync offer", async () => {
    h.repo = repo({ dirty: true });
    h.api.gitChanges = vi.fn(async () => [{ path: "a.txt", status: "M", staged: false, conflict: false }]);
    h.api.gitCommit = vi.fn(async () => {
      throw "nothing staged to commit";
    });
    render(<App />);
    await openApp();
    const region = await expandGit();

    await userEvent.type(within(region).getByLabelText("Commit message"), "fix");
    await userEvent.click(within(region).getByRole("button", { name: /Commit 1 file/ }));

    expect(await within(region).findByText(/nothing staged to commit/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Git" })).toBeInTheDocument();
    expect(within(region).queryByText(/Committed\. Sync/)).toBeNull();
  });

  it("R3: moving to another workspace clears the offer without syncing, and returning does not restore it", async () => {
    h.view = view([
      { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api")] },
      { id: "a2", name: "Other", root: "E:\\o", terminals: [T("t2", "api")] },
    ]);
    h.repo = repo({ dirty: true });
    h.api.gitChanges = vi.fn(async () => [{ path: "a.txt", status: "M", staged: false, conflict: false }]);
    render(<App />);
    await openApp();
    const region = await expandGit();

    await userEvent.type(within(region).getByLabelText("Commit message"), "fix");
    await userEvent.click(within(region).getByRole("button", { name: /Commit 1 file/ }));
    expect(await screen.findByText(/Committed\. Sync/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /^Other/ }));
    await screen.findByRole("button", { name: "Edit Other" });
    expect(screen.queryByText(/Committed\. Sync/)).toBeNull();
    expect(h.api.gitSync).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: /^Qonsol/ }));
    await screen.findByRole("button", { name: "Edit Qonsol" });
    expect(screen.queryByText(/Committed\. Sync/)).toBeNull();
  });

  it("A2/R2: closing the Git tab while the commit is still running still reports the outcome when reopened and starts no second commit", async () => {
    h.repo = repo({ dirty: true });
    h.api.gitChanges = vi.fn(async () => [{ path: "a.txt", status: "M", staged: false, conflict: false }]);
    let resolveCommit!: (hash: string) => void;
    h.api.gitCommit = vi.fn(
      () =>
        new Promise<string>((r) => {
          resolveCommit = r;
        }),
    );
    render(<App />);
    await openApp();
    const region = await expandGit();

    await userEvent.type(within(region).getByLabelText("Commit message"), "fix");
    await userEvent.click(within(region).getByRole("button", { name: /Commit 1 file/ }));
    await waitFor(() => expect(h.api.gitCommit).toHaveBeenCalledTimes(1));

    // The developer closes the selected Git tab before the commit finishes; it must still report the result.
    fireEvent.contextMenu(screen.getByRole("tab", { name: "Git" }), { clientX: 10, clientY: 10 });
    const menu = await screen.findByRole("menu", { name: "Tab actions" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: "Git" })).toBeNull());

    await act(async () => {
      resolveCommit("abc1234");
    });

    await expandGit();
    expect(await screen.findByText(/Committed\. Sync/)).toBeInTheDocument();
    expect(h.api.gitCommit).toHaveBeenCalledTimes(1);
  });

  it("R3: a failed offered Sync keeps the commit and reports the failure without a second commit", async () => {
    h.repo = repo({ dirty: true });
    h.api.gitChanges = vi.fn(async () => [{ path: "a.txt", status: "M", staged: false, conflict: false }]);
    render(<App />);
    await openApp();
    const region = await expandGit();

    await userEvent.type(within(region).getByLabelText("Commit message"), "fix");
    await userEvent.click(within(region).getByRole("button", { name: /Commit 1 file/ }));

    const offer = await within(region).findByRole("alert");
    h.api.gitSync = vi.fn(async () => {
      throw "no upstream configured";
    });
    await userEvent.click(within(offer).getByRole("button", { name: "Sync now" }));

    expect(await within(region).findByText(/no upstream configured/)).toBeInTheDocument();
    expect(h.api.gitCommit).toHaveBeenCalledTimes(1);
    expect(within(region).queryByText(/Committed\. Sync/)).toBeNull();
  });

  it("SEC-1/R2: switching workspace drops a pending branch delete instead of retargeting it", async () => {
    h.view = view([
      { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api")] },
      { id: "a2", name: "Other", root: "E:\\o", terminals: [T("t2", "api")] },
    ]);
    h.repo = repo();
    h.api.gitLog = vi.fn(async () => [
      {
        hash: "abc1234",
        short: "abc1234",
        parents: [],
        subject: "init",
        author: "Nyingi",
        date: 0,
        refs: ["feature"],
      },
    ]);
    render(<App />);
    await openApp();
    const region = await expandGit();
    await userEvent.click(within(region).getByRole("button", { name: /History/ }));

    await userEvent.click(await screen.findByRole("button", { name: "feature" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(await screen.findByRole("dialog", { name: "Delete feature?" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /^Other/ }));
    await screen.findByRole("button", { name: "Edit Other" });

    expect(screen.queryByRole("dialog", { name: "Delete feature?" })).toBeNull();
    expect(h.api.gitDeleteBranch).not.toHaveBeenCalled();
  });
});

describe("Git operation gate in the app shell (R15)", () => {
  it("R15: while a Git operation runs the palette's Git actions are disabled and say what is running", async () => {
    h.repo = repo();
    let finishSync!: (value: string) => void;
    h.api.gitSync = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          finishSync = resolve;
        }),
    );
    render(<App />);
    await openApp();
    await screen.findByRole("button", { name: /main/ });

    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    let palette = await screen.findByRole("dialog", { name: "Command palette" }, { timeout: 5000 });
    await userEvent.click(within(palette).getByRole("button", { name: /Git sync/ }));
    await waitFor(() => expect(h.api.gitSync).toHaveBeenCalledTimes(1));
    expect(h.api.gitSync).toHaveBeenCalledWith("a1");

    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    palette = await screen.findByRole("dialog", { name: "Command palette" }, { timeout: 5000 });
    for (const name of ["Git fetch", "Git pull", "Git push", "Git sync"]) {
      const item = within(palette).getByRole("button", { name: new RegExp(name) });
      expect(item).toBeDisabled();
      expect(item).toHaveTextContent("Sync is running.");
    }
    fireEvent.click(within(palette).getByRole("button", { name: /Git fetch/ }));
    expect(h.api.gitFetch).not.toHaveBeenCalled();
    expect(h.api.gitPull).not.toHaveBeenCalled();
    expect(h.api.gitPush).not.toHaveBeenCalled();
    expect(h.api.gitSync).toHaveBeenCalledTimes(1);

    await act(async () => {
      finishSync("Synced.");
    });
    await waitFor(() => expect(within(palette).getByRole("button", { name: /Git sync/ })).not.toBeDisabled());
  });

  it("R15: the post-commit Sync offer is disabled and ignored while another Git operation runs", async () => {
    h.repo = repo({ dirty: true });
    h.api.gitChanges = vi.fn(async () => [{ path: "a.txt", status: "M", staged: false, conflict: false }]);
    let finishFetch!: (value: string) => void;
    h.api.gitFetch = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          finishFetch = resolve;
        }),
    );
    render(<App />);
    await openApp();
    const drawer = await expandGit();
    await userEvent.type(within(drawer).getByLabelText("Commit message"), "fix");
    await userEvent.click(within(drawer).getByRole("button", { name: /Commit 1 file/ }));
    const offer = await within(drawer).findByRole("alert");
    expect(offer).toHaveTextContent(/Committed/);

    await userEvent.click(within(drawer).getByRole("button", { name: "Fetch" }));
    await waitFor(() => expect(h.api.gitFetch).toHaveBeenCalledTimes(1));
    const syncNow = within(offer).getByRole("button", { name: "Sync now" });
    expect(syncNow).toBeDisabled();
    expect(offer).toHaveTextContent(/A Git operation is running/);
    fireEvent.click(syncNow);
    expect(h.api.gitSync).not.toHaveBeenCalled();

    await act(async () => {
      finishFetch("Fetched.");
    });
    await waitFor(() => expect(within(offer).getByRole("button", { name: "Sync now" })).not.toBeDisabled());
    await userEvent.click(within(offer).getByRole("button", { name: "Sync now" }));
    expect(h.api.gitSync).toHaveBeenCalledWith("a1");
  });

  it("R15: a branch switch confirmed while another Git operation runs is ignored", async () => {
    h.repo = repo();
    h.states = [{ terminalId: "t1", appId: "a1", state: { kind: "running" } }];
    let finishFetch!: (value: string) => void;
    h.api.gitFetch = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          finishFetch = resolve;
        }),
    );
    render(<App />);
    await openApp();
    await expandGit();
    await userEvent.click(await screen.findByRole("button", { name: /Switch branch/ }));
    await userEvent.click(await screen.findByRole("button", { name: "feature" }));
    expect(await screen.findByRole("dialog", { name: "Switch to feature?" })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    const palette = await screen.findByRole("dialog", { name: "Command palette" }, { timeout: 5000 });
    await userEvent.click(within(palette).getByRole("button", { name: /Git fetch/ }));
    await waitFor(() => expect(h.api.gitFetch).toHaveBeenCalledTimes(1));

    await userEvent.click(screen.getByRole("button", { name: "Switch anyway" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Switch to feature?" })).toBeNull());
    expect(h.api.gitSwitch).not.toHaveBeenCalled();

    await act(async () => {
      finishFetch("Fetched.");
    });
    expect(h.api.gitSwitch).not.toHaveBeenCalled();
  });
});

describe("Consoles", () => {
  const tab = () => screen.getByRole("tab", { name: /Console/ });
  const emit = (p: unknown) =>
    act(async () => {
      h.stateCb?.(p);
    });

  it("T35: the Console tab starts its first console on first open and is not part of Start all", async () => {
    render(<App />);
    await openApp();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    await userEvent.click(tab());
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:1"));
    expect(screen.getByTestId("host-console-a1:1").dataset.visible).toBe("true");
    expect(screen.getByTestId("host-t1").dataset.visible).toBe("false"); // saved terminals stay alive, hidden
    expect(await screen.findByRole("complementary", { name: "Consoles" })).toBeInTheDocument();
    // a second visit does not start it again
    await userEvent.click(screen.getByRole("tab", { name: /api/ }));
    expect(screen.queryByRole("complementary", { name: "Consoles" })).toBeNull();
    await userEvent.click(tab());
    expect(h.api.startTerminal).toHaveBeenCalledTimes(1);
  });

  it("any number of consoles: + adds one with the default shell, the arrow picks another shell", async () => {
    render(<App />);
    await openApp();
    await userEvent.click(tab());
    await userEvent.click(screen.getByRole("button", { name: "New console" }));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:2"));
    await userEvent.click(screen.getByRole("button", { name: "Choose shell for a new console" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Git Bash" }));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:3:gitbash"));
    const nav = await screen.findByRole("complementary", { name: "Consoles" });
    expect(within(nav).getAllByRole("button", { name: /^Console \d/ })).toHaveLength(3);
    expect(screen.getByTestId("host-console-a1:3:gitbash").dataset.visible).toBe("true");
    // switching in the list shows that console
    await userEvent.click(within(nav).getByRole("button", { name: "Console 1, default shell" }));
    expect(screen.getByTestId("host-console-a1:1").dataset.visible).toBe("true");
    expect(screen.getByTestId("host-console-a1:3:gitbash").dataset.visible).toBe("false");
  });

  it("closing an idle extra console just removes it; the first console cannot be closed", async () => {
    render(<App />);
    await openApp();
    await userEvent.click(tab());
    await userEvent.click(screen.getByRole("button", { name: "New console" }));
    expect(screen.getByRole("button", { name: "Close Console 1" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Close Console 2" }));
    await waitFor(() => expect(screen.queryByTestId("host-console-a1:2")).toBeNull());
    expect(screen.getByTestId("host-console-a1:1").dataset.visible).toBe("true");
  });

  it("closing a console with something running asks first, stops it, then removes it", async () => {
    render(<App />);
    await openApp();
    await userEvent.click(tab());
    await userEvent.click(screen.getByRole("button", { name: "New console" }));
    await emit({ terminalId: "console-a1:2", appId: "a1", state: { kind: "running" } });
    h.api.stopTerminal.mockImplementation(async () => {
      h.stateCb?.({ terminalId: "console-a1:2", appId: "a1", state: { kind: "stopped" } });
    });
    await userEvent.click(screen.getByRole("button", { name: "Close Console 2" }));
    expect(await screen.findByRole("dialog", { name: "Close Console 2?" })).toBeInTheDocument();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Stop and close" }));
    await waitFor(() => expect(h.api.stopTerminal).toHaveBeenCalledWith("a1", "console-a1:2"));
    await waitFor(() => expect(screen.queryByTestId("host-console-a1:2")).toBeNull());
  });

  it("GUARD: typing exit in the first console starts a fresh shell and says so", async () => {
    render(<App />);
    await openApp();
    await userEvent.click(tab());
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledTimes(1));
    await emit({ terminalId: "console-a1:1", appId: "a1", state: { kind: "running" } });
    await emit({ terminalId: "console-a1:1", appId: "a1", state: { kind: "exited", code: 0 } }); // the user typed exit
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledTimes(2));
    expect(h.api.startTerminal).toHaveBeenLastCalledWith("a1", "console-a1:1");
    expect(await screen.findByRole("status")).toHaveTextContent(/fresh one was started/);
  });

  it("GUARD: no restart loop: a shell that dies again right after a restart is left alone", async () => {
    render(<App />);
    await openApp();
    await userEvent.click(tab());
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledTimes(1));
    const bounce = async () => {
      await emit({ terminalId: "console-a1:1", appId: "a1", state: { kind: "running" } });
      await emit({ terminalId: "console-a1:1", appId: "a1", state: { kind: "exited", code: 1 } });
    };
    await bounce();
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledTimes(2));
    await bounce(); // dies again immediately
    await new Promise((r) => setTimeout(r, 600));
    expect(h.api.startTerminal).toHaveBeenCalledTimes(2);
  });

  it("GUARD: an extra console that exits closes itself; a user Stop does not trigger anything", async () => {
    render(<App />);
    await openApp();
    await userEvent.click(tab());
    await userEvent.click(screen.getByRole("button", { name: "New console" }));
    await emit({ terminalId: "console-a1:2", appId: "a1", state: { kind: "running" } });
    await emit({ terminalId: "console-a1:2", appId: "a1", state: { kind: "exited", code: 0 } });
    await waitFor(() => expect(screen.queryByTestId("host-console-a1:2")).toBeNull());
    // user Stop on the first console: nothing restarts
    await emit({ terminalId: "console-a1:1", appId: "a1", state: { kind: "running" } });
    await emit({ terminalId: "console-a1:1", appId: "a1", state: { kind: "stopping" } });
    await emit({ terminalId: "console-a1:1", appId: "a1", state: { kind: "stopped" } });
    const calls = h.api.startTerminal.mock.calls.length;
    await new Promise((r) => setTimeout(r, 500));
    expect(h.api.startTerminal.mock.calls.length).toBe(calls);
  });

  it("R3: the Git tab opens the Console", async () => {
    h.repo = repo();
    render(<App />);
    await openApp();
    const region = await expandGit();
    await userEvent.click(within(region).getByRole("button", { name: /Console/, description: "Run git or anything else in a terminal" }));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:1"));
  });

  it("R8: Hide console hides it without stopping it, and showing it again keeps the same running shell", async () => {
    render(<App />);
    await openApp();
    await userEvent.click(tab());
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:1"));

    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    const palette = await screen.findByRole("dialog", { name: "Command palette" }, { timeout: 5000 });
    await userEvent.click(within(palette).getByRole("button", { name: /Hide console/ }));

    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Consoles" })).toBeNull());
    expect(screen.getByTestId("host-console-a1:1")).toHaveAttribute("data-visible", "false");
    expect(h.api.stopTerminal).not.toHaveBeenCalled();

    await userEvent.click(tab());
    expect(screen.getByTestId("host-console-a1:1")).toHaveAttribute("data-visible", "true");
    expect(h.api.startTerminal).toHaveBeenCalledTimes(1);
  });

  it("deleting an app stops its running consoles first", async () => {
    render(<App />);
    await openApp();
    await userEvent.click(tab());
    await emit({ terminalId: "console-a1:1", appId: "a1", state: { kind: "running" } });
    h.api.stopTerminal.mockImplementation(async () => {
      h.stateCb?.({ terminalId: "console-a1:1", appId: "a1", state: { kind: "stopped" } });
    });
    await userEvent.click(screen.getByRole("button", { name: "Edit Qonsol" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete workspace" }));
    const deleteDialog = await screen.findByRole("dialog", { name: "Delete Qonsol?" });
    await userEvent.click(within(deleteDialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(h.api.stopTerminal).toHaveBeenCalledWith("a1", "console-a1:1"));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledWith([]));
  });

  it("a running console marks the app as running on Home", async () => {
    render(<App />);
    await openApp();
    await userEvent.click(tab());
    await emit({ terminalId: "console-a1:1", appId: "a1", state: { kind: "running" } });
    await userEvent.click(screen.getByRole("button", { name: /Home/ }));
    expect(await screen.findByRole("region", { name: "Running now" })).toBeInTheDocument();
  });
});

describe("Calm app opening (R9)", () => {
  it("R9/R3: switching between apps does not show the console or Git tab a previous visit left open", async () => {
    h.repo = repo({ dirty: true });
    h.api.gitChanges = vi.fn(async () => [{ path: "a.txt", status: "M", staged: false, conflict: false }]);
    h.view = view([
      { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api"), T("t2", "web")] },
      { id: "a2", name: "Other", root: "E:\\o", terminals: [T("t3", "run")] },
    ]);
    render(<App />);
    await openApp("Qonsol");
    await userEvent.click(screen.getByRole("tab", { name: /Console/ }));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:1"));
    await expandGit();
    expect(await screen.findByRole("region", { name: "Git" }, { timeout: 5000 })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /Home/ }));
    await openApp("Other");
    await userEvent.click(screen.getByRole("button", { name: /Home/ }));
    await openApp("Qonsol");

    expect(screen.queryByRole("region", { name: "Git" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Consoles" })).toBeNull();
    expect(screen.getByTestId("host-console-a1:1")).toHaveAttribute("data-visible", "false");
    expect(h.api.startTerminal).toHaveBeenCalledTimes(1);
  });
});

describe("Left pane, refresh and shells", () => {
  it("R6: the footer toggle and Ctrl+B still agree while an app view has focus", async () => {
    render(<App />);
    await openApp();
    await userEvent.click(screen.getByRole("button", { name: "Toggle sidebar" }));
    expect(screen.getByRole("navigation", { name: "Workspaces (collapsed)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Toggle sidebar" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    expect(screen.getByRole("navigation", { name: "Workspaces" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Toggle sidebar" })).toHaveAttribute("aria-pressed", "false");
  });

  it("the sidebar collapses to a rail and back (button and Ctrl+B) and is remembered", async () => {
    localStorage.clear();
    const { unmount } = render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    expect(screen.getByRole("navigation", { name: "Workspaces" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(screen.getByRole("navigation", { name: "Workspaces (collapsed)" })).toBeInTheDocument();
    await userEvent.keyboard("{Control>}b{/Control}");
    expect(screen.getByRole("navigation", { name: "Workspaces" })).toBeInTheDocument();
    await userEvent.keyboard("{Control>}b{/Control}");
    expect(screen.getByRole("navigation", { name: "Workspaces (collapsed)" })).toBeInTheDocument();
    unmount();
    render(<App />); // remembered across launches
    await screen.findByRole("heading", { name: "Home", level: 2 });
    expect(screen.getByRole("navigation", { name: "Workspaces (collapsed)" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    localStorage.clear();
  });

  it("R4/R6: Ctrl+B keeps working after the header regroup while F5 no longer refreshes", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });

    await userEvent.keyboard("{Control>}b{/Control}");
    expect(screen.getByRole("navigation", { name: "Workspaces (collapsed)" })).toBeInTheDocument();
    await userEvent.keyboard("{Control>}b{/Control}");
    expect(screen.getByRole("navigation", { name: "Workspaces" })).toBeInTheDocument();

    const shells = h.api.listShells.mock.calls.length;
    fireEvent.keyDown(window, { key: "F5" });
    await new Promise((r) => setTimeout(r, 0));
    expect(h.api.listShells.mock.calls.length).toBe(shells);
  });

  it("the Refresh button and the palette entry re-read terminal states and git now", async () => {
    h.repo = repo();
    render(<App />);
    await openApp();
    await screen.findByRole("button", { name: /main/ });
    const states = h.api.terminalStates.mock.calls.length;
    const info = h.api.gitInfo.mock.calls.length;
    await userEvent.click(screen.getByRole("button", { name: "Utilities" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Refresh everything" }));
    await waitFor(() => expect(h.api.terminalStates.mock.calls.length).toBe(states + 1));
    await waitFor(() => expect(h.api.gitInfo.mock.calls.length).toBeGreaterThan(info));
    const region = await expandGit();
    const info2 = h.api.gitInfo.mock.calls.length;
    await userEvent.click(within(region).getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(h.api.gitInfo.mock.calls.length).toBeGreaterThan(info2));
    const info3 = h.api.gitInfo.mock.calls.length;
    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Command palette" }, { timeout: 5000 });
    await userEvent.click(within(dialog).getByRole("button", { name: /Refresh everything/ }));
    await waitFor(() => expect(h.api.gitInfo.mock.calls.length).toBeGreaterThan(info3));
  });

  it("R9: the Settings Appearance tab lists the installed shells and saves the choice", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await userEvent.click(screen.getByRole("button", { name: "Settings" }));
    const dialog = await screen.findByRole("dialog", { name: "Settings" }, { timeout: 5000 });
    const select = within(dialog).getByLabelText("Shell") as HTMLSelectElement;
    await waitFor(() => expect([...select.options].map((o) => o.value)).toContain("gitbash"));
    expect([...select.options].map((o) => o.textContent)).toEqual(["Windows PowerShell", "PowerShell 7", "Git Bash"]);
    await userEvent.selectOptions(select, "gitbash");
    expect(h.api.setShell).toHaveBeenCalledWith("gitbash");
  });

  it("R9: a saved shell that is no longer installed is shown as not found instead of silently changed", async () => {
    h.view = { ...view(), config: { ...view().config, shell: "wsl.exe" } };
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await userEvent.click(screen.getByRole("button", { name: "Settings" }));
    const dialog = await screen.findByRole("dialog", { name: "Settings" }, { timeout: 5000 });
    await waitFor(() =>
      expect(within(dialog).getByRole("option", { name: "wsl.exe (not found)" })).toBeInTheDocument(),
    );
  });
});
