import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigView } from "./state/model";
import { BUILTIN_THEMES } from "./themes/builtin";
import type { Theme } from "./themes/types";

const h = vi.hoisted(() => ({
  view: null as unknown as ConfigView,
  states: [] as Array<{ terminalId: string; state: unknown }>,
  repo: null as unknown,
  deferBanner: false,
  seq: 0,
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  th: {} as Record<string, ReturnType<typeof vi.fn>>,
  ed: {} as Record<string, ReturnType<typeof vi.fn>>,
  ex: {} as Record<string, ReturnType<typeof vi.fn>>,
  store: { active: null as string | null, imported: [] as Theme[] },
}));

vi.mock("./api/tauri", () => {
  const names = [
    "saveWorkspaces", "setTheme", "setShell", "setLastRunning", "ackConfig", "startTerminal", "stopTerminal", "restartTerminal",
    "startAll", "stopAll", "writeInput", "resize", "openConfigFolder", "quitApp", "touchWorkspace", "setFavourite", "setUpdateSettings",
    "setSwitchAnimations", "checkUpdate", "downloadUpdate", "applyUpdate", "gitSwitch", "gitFetch", "gitPull", "gitPush", "gitSync",
    "hakiriGenerateCommitMessage", "hakiriCancelGenerate", "setHakiriCommitMessageModel", "setHakiriCommitMessageSelection",
    "setHakiriExecutable", "gitStage", "gitUnstage", "gitDiscard", "gitCreateBranch", "gitRenameBranch", "gitDeleteBranch",
    "gitCreateTag", "gitDeleteTag", "gitPushTag", "gitDeleteRemoteTag", "gitMerge", "gitCheckoutCommit", "gitAcceptResolution",
  ];
  for (const n of names) h.api[n] = vi.fn(async () => undefined);
  for (const n of [
    "detectWorkspace", "suggestCommands", "listSubfolders", "dockerContainers", "gitChanges", "gitBranches", "gitLog",
    "gitCommitFiles", "listShells",
  ])
    h.api[n] = vi.fn(async () => []);
  h.api.getConfig = vi.fn(async () => h.view);
  h.api.terminalStates = vi.fn(async () => h.states);
  h.api.pathsExist = vi.fn(async (p: string[]) => p.map(() => true));
  h.api.gitInfo = vi.fn(async () => h.repo);
  h.api.checkUpdate = vi.fn(async () => null);
  h.api.hakiriStatus = vi.fn(async () => ({ available: true, commitMessageModel: null, executablePath: null }));
  h.api.hakiriModels = vi.fn(async () => ({
    listed: true,
    tools: [{ id: "claude", title: "Claude", found: true, ready: true, listsModels: true, models: ["opus"], error: null }],
  }));
  return {
    api: h.api,
    onStdinPrompt: vi.fn(async () => () => {}),
    attachTerminal: vi.fn(async () => undefined),
    onUpdateProgress: vi.fn(async () => () => {}),
    onTerminalState: vi.fn(async () => () => {}),
    onCloseRequested: vi.fn(async () => () => {}),
    pickFolder: vi.fn(async () => null),
    pickExecutable: vi.fn(async () => null),
    errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
  };
});

vi.mock("./api/themes", () => {
  h.th.load = vi.fn(async () => h.store);
  h.th.save = vi.fn(async () => undefined);
  h.th.searchOnline = vi.fn(async () => []);
  h.th.fetchOnline = vi.fn();
  h.th.scanLocal = vi.fn(async () => []);
  h.th.readLocal = vi.fn();
  return { themeApi: h.th };
});

vi.mock("./api/explorer", () => ({
  explorerApi: {
    list: vi.fn(async (path: string) => ({ path, entries: [], total: 0, truncated: false, locked: false })),
    drives: vi.fn(async () => []),
    home: vi.fn(async () => null),
    reveal: vi.fn(async () => undefined),
  },
}));

vi.mock("./api/editor", () => {
  for (const n of [
    "list", "open", "newDoc", "load", "snapshot", "save", "close", "restore", "discard", "takePending", "touch",
    "pickOpenPaths", "pickSavePath", "readBytes",
  ])
    h.ed[n] = vi.fn();
  h.ed.onOpen = vi.fn(async () => () => {});
  return { editorApi: h.ed };
});

vi.mock("./features/editor/CodeSurface", () => ({
  default: ({ value }: { value: string }) => <div data-testid="surface">{value}</div>,
}));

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
    const instance = useRef(++h.seq);
    useEffect(() => {
      if (!h.deferBanner) onStatusBannerShown?.();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return (
      <div data-testid={`host-${terminalId}`} data-visible={String(visible)} data-instance={instance.current}>
        {h.deferBanner && (
          <button type="button" onClick={() => onStatusBannerShown?.()}>
            ready-{terminalId}
          </button>
        )}
      </div>
    );
  },
}));

const lazyLoad = vi.hoisted(() => ({ atImport: true, loaded: [] as { name: string; atImport: boolean }[] }));
vi.mock("./features/settings/SettingsDialog", async (importOriginal) => {
  lazyLoad.loaded.push({ name: "SettingsDialog", atImport: lazyLoad.atImport });
  return await importOriginal();
});

import { App } from "./App";
lazyLoad.atImport = false;

const T = (id: string, name: string) => ({ id, name, cwd: ".", command: "", env: {} });
const view = (over: Partial<ConfigView["config"]> = {}): ConfigView => ({
  config: {
    version: 2,
    theme: "dark",
    shell: "powershell.exe",
    lastRunning: [],
    apps: [
      { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api"), T("t2", "web")] },
      { id: "a2", name: "Beta", root: "E:\\b", terminals: [T("b1", "worker")] },
    ],
    ...over,
  },
  status: { locked: false, permanent: false, message: null, path: "C:\\cfg.json" },
  jobWarning: null,
});

const entry = (id: string, path: string, title: string) => ({
  id,
  path,
  title,
  dirty: false,
  eol: "lf",
  encoding: "utf-8",
  lastUsed: 1,
  binnedAt: null,
});

interface FakeTransition {
  finished: Promise<void>;
  ready: Promise<void>;
  updateCallbackDone: Promise<void>;
  skipTransition: ReturnType<typeof vi.fn>;
  resolveFinished: () => void;
  rejectFinished: (e?: unknown) => void;
}
interface VTCall {
  name: string;
  transition: FakeTransition;
}
const deferred = () => {
  let resolve!: () => void;
  let reject!: (e?: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};
const installViewTransitions = () => {
  const calls: VTCall[] = [];
  const doc = document as unknown as { startViewTransition?: (callback: () => void) => unknown };
  doc.startViewTransition = (callback: () => void) => {
    const element = document.querySelector<HTMLElement>('[style*="view-transition-name"]');
    const name = element?.style.getPropertyValue("view-transition-name") ?? "";
    const finished = deferred();
    const ready = deferred();
    const transition: FakeTransition = {
      finished: finished.promise,
      ready: ready.promise,
      updateCallbackDone: Promise.resolve(),
      skipTransition: vi.fn(),
      resolveFinished: finished.resolve,
      rejectFinished: finished.reject,
    };
    calls.push({ name, transition });
    callback();
    return transition;
  };
  return calls;
};
const removeViewTransitions = () => {
  delete (document as unknown as { startViewTransition?: (callback: () => void) => unknown }).startViewTransition;
};

async function openWorkspace(name = "Qonsol") {
  const buttons = await screen.findAllByRole("button", { name: `Open ${name}` });
  await userEvent.click(buttons[0]);
  await screen.findByRole("button", { name: `Edit ${name}` });
}

async function switchWorkspace(name: string) {
  await userEvent.click(screen.getByRole("button", { name: new RegExp(`^${name} Workspace status`) }));
  await screen.findByRole("button", { name: `Edit ${name}` });
}

async function openSettings() {
  await userEvent.click(screen.getByRole("button", { name: "Settings" }));
  return screen.findByRole("dialog", { name: "Settings" }, { timeout: 5000 });
}

beforeEach(() => {
  Object.values(h.api).forEach((f) => f.mockClear());
  h.th.load?.mockReset();
  h.th.save?.mockReset();
  h.th.searchOnline?.mockReset();
  h.th.fetchOnline?.mockReset();
  h.th.scanLocal?.mockReset();
  h.th.readLocal?.mockReset();
  for (const fn of Object.values(h.ed)) fn.mockReset();
  h.view = view();
  h.states = [];
  h.repo = null;
  h.deferBanner = false;
  h.seq = 0;
  h.store = { active: null, imported: [] };
  h.th.load.mockImplementation(async () => h.store);
  h.th.save.mockImplementation(async () => undefined);
  h.th.searchOnline.mockResolvedValue([]);
  h.th.fetchOnline.mockResolvedValue(null);
  h.th.scanLocal.mockResolvedValue([]);
  h.ed.list.mockResolvedValue({ open: [], bin: [] });
  h.ed.takePending.mockResolvedValue([]);
  h.ed.onOpen.mockImplementation(async () => () => {});
  h.ed.snapshot.mockResolvedValue(undefined);
  h.ed.touch.mockResolvedValue(undefined);
  h.ed.close.mockResolvedValue(undefined);
  h.ed.load.mockImplementation(async (id: string) => ({
    id,
    path: `E:/q/${id}.ts`,
    title: `${id}.ts`,
    content: "alpha",
    dirty: false,
    eol: "lf",
    encoding: "utf-8",
  }));
  h.api.getConfig.mockImplementation(async () => h.view);
  h.api.terminalStates.mockImplementation(async () => h.states);
  h.api.listShells.mockResolvedValue([
    { id: "powershell.exe", name: "Windows PowerShell", path: "a" },
    { id: "pwsh.exe", name: "PowerShell 7", path: "b" },
  ]);
  h.api.hakiriStatus.mockImplementation(async () => ({
    available: true,
    commitMessageModel: null,
    executablePath: null,
  }));
  h.api.hakiriModels.mockImplementation(async () => ({
    listed: true,
    tools: [{ id: "claude", title: "Claude", found: true, ready: true, listsModels: true, models: ["opus"], error: null }],
  }));
  localStorage.clear();
});

afterEach(() => {
  removeViewTransitions();
  vi.restoreAllMocks();
});

describe("Settings chunk on demand (A3)", () => {
  it("A3: the initial view does not evaluate the Settings dialog module; opening Settings loads it once on demand", async () => {
    expect(lazyLoad.loaded.some((m) => m.name === "SettingsDialog")).toBe(false);
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    expect(lazyLoad.loaded.some((m) => m.name === "SettingsDialog")).toBe(false);
    const dialog = await openSettings();
    expect(lazyLoad.loaded.find((m) => m.name === "SettingsDialog")?.atImport).toBe(false);
    expect(dialog).toBeInTheDocument();
  });
});

describe("Workspace switch animation (R6)", () => {
  it("R6: opening a workspace from Home and switching workspaces animates the view and keeps the incoming workspace usable before the exit finishes", async () => {
    const calls = installViewTransitions();
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await userEvent.click((await screen.findAllByRole("button", { name: "Open Qonsol" }))[0]);
    expect(await screen.findByRole("button", { name: "Edit Qonsol" })).toBeInTheDocument();
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("td-workspace-view");
    // The incoming workspace is live and usable while the transition is still pending.
    expect(screen.getByTestId("host-t1")).toHaveAttribute("data-visible", "true");
    expect(() => screen.getByRole("button", { name: "Edit Qonsol" })).not.toThrow();

    await switchWorkspace("Beta");
    expect(calls).toHaveLength(2);
    expect(calls[1].name).toBe("td-workspace-view");
    // The outgoing workspace is gone from the DOM immediately (only its old browser snapshot exits).
    expect(screen.queryByRole("button", { name: "Edit Qonsol" })).toBeNull();
    expect(screen.getByTestId("host-b1")).toHaveAttribute("data-visible", "true");

    calls[0].transition.resolveFinished();
    calls[1].transition.resolveFinished();
    await waitFor(() => expect(document.querySelector('[style*="view-transition-name"]')).toBeNull());
    expect(screen.getByRole("button", { name: "Edit Beta" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit Qonsol" })).toBeNull();
  });

  it("R6: rapid workspace switches end on the correct workspace with no lingering outgoing view or name", async () => {
    const calls = installViewTransitions();
    render(<App />);
    await openWorkspace("Qonsol");
    await switchWorkspace("Beta");
    await switchWorkspace("Qonsol");

    expect(calls).toHaveLength(3);
    expect(calls[0].transition.skipTransition).toHaveBeenCalledTimes(1);
    expect(calls[1].transition.skipTransition).toHaveBeenCalledTimes(1);
    expect(calls[2].name).toBe("td-workspace-view");
    expect(screen.getByRole("button", { name: "Edit Qonsol" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit Beta" })).toBeNull();

    calls[0].transition.resolveFinished();
    calls[1].transition.resolveFinished();
    expect(document.querySelector('[style*="view-transition-name"]')).not.toBeNull();
    calls[2].transition.resolveFinished();
    await waitFor(() => expect(document.querySelector('[style*="view-transition-name"]')).toBeNull());
  });

  it("R6/R8: workspace animation off skips only workspace switches, and an older config without the flags animates", async () => {
    const calls = installViewTransitions();
    render(<App />);
    await openWorkspace("Qonsol");
    expect(calls).toHaveLength(1);
    calls[0].transition.resolveFinished();
    calls.length = 0;

    // Turn workspace animation off in the Motion tab; it takes effect on the next switch.
    const settings = await openSettings();
    await userEvent.click(within(settings).getByRole("tab", { name: "Motion" }));
    const workspaceToggle = within(settings).getByRole("checkbox", { name: "Workspace switch animation" });
    const tabToggle = within(settings).getByRole("checkbox", { name: "Tab switch animation" });
    expect(workspaceToggle).toBeChecked();
    expect(tabToggle).toBeChecked();
    await userEvent.click(workspaceToggle);
    expect(h.api.setSwitchAnimations).toHaveBeenCalledWith({ workspaceSwitchAnimation: false });
    await waitFor(() => expect(workspaceToggle).not.toBeChecked());
    expect(tabToggle).toBeChecked();
    await userEvent.click(within(settings).getByRole("button", { name: "Close" }));

    // Tab switches still animate because their toggle is untouched.
    await userEvent.click(screen.getByRole("tab", { name: /web/ }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].name).toBe("td-tab-content");
    calls[0].transition.resolveFinished();
    calls.length = 0;

    await switchWorkspace("Beta");
    expect(calls).toHaveLength(0);
  });

  it("R6/R7: prefers-reduced-motion skips both animations even when the in-app toggles are on", async () => {
    const calls = installViewTransitions();
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    try {
      render(<App />);
      await openWorkspace("Qonsol");
      await userEvent.click(screen.getByRole("tab", { name: /web/ }));
      await waitFor(() => expect(screen.getByTestId("host-t2")).toHaveAttribute("data-visible", "true"));
      expect(calls).toHaveLength(0);
      expect(document.querySelector('[style*="view-transition-name"]')).toBeNull();
    } finally {
      window.matchMedia = original;
    }
  });

  it("R6/R7: an unsupported View Transitions API still switches normally without names or leftovers", async () => {
    removeViewTransitions();
    render(<App />);
    await openWorkspace("Qonsol");
    await userEvent.click(screen.getByRole("tab", { name: /web/ }));
    await waitFor(() => expect(screen.getByTestId("host-t2")).toHaveAttribute("data-visible", "true"));
    expect(document.querySelector('[style*="view-transition-name"]')).toBeNull();
  });

  it.each([true, false])(
    "R6/R8: with animations %s the R5 loader still appears only after about 150 ms, hides on readiness and never blocks the incoming workspace",
    async (animated) => {
      h.deferBanner = true;
      const calls = animated ? installViewTransitions() : [];
      h.view = view({
        workspaceSwitchAnimation: animated,
        tabSwitchAnimation: animated,
        apps: [{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api")] }],
      });
      render(<App />);
      await screen.findByRole("heading", { name: "Home", level: 2 });
      const open = (await screen.findAllByRole("button", { name: "Open Qonsol" }))[0];
      const started = performance.now();
      fireEvent.click(open);
      // The loader is not shown at once; it waits about 150 ms before appearing.
      // Check synchronously in the same task as the click so a slow CI event loop cannot let the timer fire first.
      expect(screen.queryByRole("status", { name: /Switching workspace/ })).toBeNull();
      const loader = await screen.findByRole("status", { name: /Switching workspace/ }, { timeout: 1200 });
      const elapsed = performance.now() - started;
      expect(elapsed).toBeGreaterThanOrEqual(120);
      expect(loader).toBeInTheDocument();
      // The incoming workspace is live and usable while the loader shows and the animation (if any) is pending.
      expect(screen.getByRole("button", { name: "Edit Qonsol" })).toBeEnabled();
      expect(screen.getByTestId("host-t1")).toHaveAttribute("data-visible", "true");
      expect(screen.getByRole("button", { name: "ready-t1" })).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "ready-t1" }));
      await waitFor(() => expect(screen.queryByRole("status", { name: /Switching workspace/ })).toBeNull());
      if (animated) {
        expect(calls).toHaveLength(1);
        expect(calls[0].name).toBe("td-workspace-view");
      } else {
        expect(document.querySelector('[style*="view-transition-name"]')).toBeNull();
      }
    },
    15000,
  );
});

describe("Tab switch animation (R7)", () => {
  it("R7: switching terminal tabs animates the tab content, leaves only the selected tab usable and does not trigger loading", async () => {
    const calls = installViewTransitions();
    render(<App />);
    await openWorkspace("Qonsol");
    calls[0].transition.resolveFinished();
    calls.length = 0;

    await userEvent.click(screen.getByRole("tab", { name: /web/ }));
    await waitFor(() => expect(screen.getByTestId("host-t2")).toHaveAttribute("data-visible", "true"));
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("td-tab-content");
    expect(screen.getByTestId("host-t1")).toHaveAttribute("data-visible", "false");
    expect(screen.getByRole("tab", { name: /web/ })).toHaveAttribute("aria-selected", "true");
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
    calls[0].transition.resolveFinished();
    await waitFor(() => expect(document.querySelector('[style*="view-transition-name"]')).toBeNull());

    // Selecting the already-selected tab plays no animation.
    await userEvent.click(screen.getByRole("tab", { name: /web/ }));
    expect(calls).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 200));
    expect(screen.queryByRole("status", { name: /Switching workspace/ })).toBeNull();
  });

  it("R7: rapidly switching tabs leaves only the final tab selected and interactive with no stale content", async () => {
    const calls = installViewTransitions();
    render(<App />);
    await openWorkspace("Qonsol");
    calls[0].transition.resolveFinished();
    calls.length = 0;

    await userEvent.click(screen.getByRole("tab", { name: /web/ }));
    await userEvent.click(screen.getByRole("tab", { name: /api/ }));
    expect(calls).toHaveLength(2);
    expect(calls[0].transition.skipTransition).toHaveBeenCalledTimes(1);
    expect(calls[1].name).toBe("td-tab-content");
    expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: /web/ })).toHaveAttribute("aria-selected", "false");
    expect(screen.getByTestId("host-t1")).toHaveAttribute("data-visible", "true");
    expect(screen.getByTestId("host-t2")).toHaveAttribute("data-visible", "false");
    expect(calls[0].transition.finished).toBeDefined();
    calls[0].transition.resolveFinished();
    expect(document.querySelector('[style*="view-transition-name"]')).not.toBeNull();
    calls[1].transition.resolveFinished();
    await waitFor(() => expect(document.querySelector('[style*="view-transition-name"]')).toBeNull());
  });

  it("R7: animates tab switches for terminal, editor, console and git tabs", async () => {
    h.ed.list.mockResolvedValue({ open: [entry("e1", "E:/q/a.ts", "a.ts")], bin: [] });
    h.ed.load.mockImplementation(async () => ({
      id: "e1",
      path: "E:/q/a.ts",
      title: "a.ts",
      content: "alpha",
      dirty: false,
      eol: "lf",
      encoding: "utf-8",
    }));
    const calls = installViewTransitions();
    render(<App />);
    await openWorkspace("Qonsol");
    await screen.findByRole("tab", { name: /a\.ts/ });
    calls[0].transition.resolveFinished();
    calls.length = 0;

    const clickAndCheck = async (element: HTMLElement) => {
      await userEvent.click(element);
      await waitFor(() => expect(calls.length).toBeGreaterThan(0));
      const call = calls[calls.length - 1];
      expect(call.name).toBe("td-tab-content");
      call.transition.resolveFinished();
      await waitFor(() => expect(document.querySelector('[style*="view-transition-name"]')).toBeNull());
      calls.length = 0;
    };

    await clickAndCheck(screen.getByRole("tab", { name: /web/ }));
    await clickAndCheck(screen.getByRole("tab", { name: /a\.ts/ }));
    await clickAndCheck(screen.getByRole("tab", { name: /Console/ }));
    await clickAndCheck(screen.getByRole("button", { name: "Git" }));
  });

  it("R7: tab switches keep the shared editor mounted and do not re-trigger a tab's loading state", async () => {
    h.ed.list.mockResolvedValue({ open: [entry("e1", "E:/q/a.ts", "a.ts")], bin: [] });
    h.ed.load.mockImplementation(async () => ({
      id: "e1",
      path: "E:/q/a.ts",
      title: "a.ts",
      content: "alpha",
      dirty: false,
      eol: "lf",
      encoding: "utf-8",
    }));
    installViewTransitions();
    render(<App />);
    await openWorkspace("Qonsol");
    await screen.findByRole("tab", { name: /a\.ts/ });
    const instance = screen.getByTestId("host-t1").getAttribute("data-instance");

    await userEvent.click(screen.getByRole("tab", { name: /a\.ts/ }));
    await waitFor(() => expect(screen.getByTestId("surface")).toHaveTextContent("alpha"));
    await userEvent.click(screen.getByRole("tab", { name: /web/ }));
    expect(screen.getByTestId("surface")).not.toBeVisible();
    expect(screen.getByTestId("host-t1")).toHaveAttribute("data-instance", instance ?? "");
    await userEvent.click(screen.getByRole("tab", { name: /api/ }));
    expect(screen.getByTestId("host-t1")).toHaveAttribute("data-visible", "true");
    expect(h.api.startTerminal).not.toHaveBeenCalled();
  });
});

describe("Settings migration and motion toggles (R8, R9, A2, A3)", () => {
  it("A3/R9: Settings replaces TopBar controls and opens on Appearance without Hakiri requests", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    expect(screen.queryByLabelText("Shell")).toBeNull();
    expect(screen.queryByRole("button", { name: "Theme" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Toggle theme" })).toBeNull();
    expect(screen.getByRole("button", { name: "Settings" })).toBeInTheDocument();

    const dialog = await openSettings();
    expect(within(dialog).getAllByRole("tab").map((t) => t.textContent)).toEqual([
      "Appearance",
      "Motion",
      "Git",
      "Updates",
    ]);
    expect(within(dialog).getByRole("tabpanel", { name: "Appearance" })).toBeInTheDocument();
    expect(h.api.hakiriStatus).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("tab", { name: "Git" }));
    expect(await within(dialog).findByText(/Hakiri is available/)).toBeInTheDocument();
    expect(h.api.hakiriStatus).toHaveBeenCalledTimes(1);
    const filter = await within(dialog).findByLabelText("Filter models");
    await userEvent.type(filter, "op");
    await userEvent.click(within(dialog).getByRole("tab", { name: "Appearance" }));
    await userEvent.click(within(dialog).getByRole("tab", { name: "Git" }));
    expect(within(dialog).getByLabelText("Filter models")).toHaveValue("op");
    expect(h.api.hakiriStatus).toHaveBeenCalledTimes(1);
    expect(h.api.hakiriModels).toHaveBeenCalledTimes(1);
  });

  it("R9: Utilities Settings opens Settings, and Utilities Hakiri settings and the palette action open it on the Git tab", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });

    await userEvent.click(screen.getByRole("button", { name: "Utilities" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Settings" }));
    const fromMenu = await screen.findByRole("dialog", { name: "Settings" }, { timeout: 5000 });
    expect(within(fromMenu).getByRole("tab", { name: "Appearance" })).toHaveAttribute("aria-selected", "true");
    await userEvent.click(within(fromMenu).getByRole("button", { name: "Close" }));

    await userEvent.click(screen.getByRole("button", { name: "Utilities" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Hakiri settings" }));
    const fromHakiri = await screen.findByRole("dialog", { name: "Settings" }, { timeout: 5000 });
    expect(within(fromHakiri).getByRole("tab", { name: "Git" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("dialog", { name: "Hakiri settings" })).toBeNull();
    await userEvent.click(within(fromHakiri).getByRole("button", { name: "Close" }));

    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    const palette = await screen.findByRole("dialog", { name: "Command palette" }, { timeout: 5000 });
    await userEvent.click(within(palette).getByRole("button", { name: /Hakiri settings/ }));
    const fromPalette = await screen.findByRole("dialog", { name: "Settings" }, { timeout: 5000 });
    expect(within(fromPalette).getByRole("tab", { name: "Git" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("dialog", { name: "Hakiri settings" })).toBeNull();
  });

  it("R8/A1/A2: motion toggles are independent, survive closing and reopening, report failed saves and leave the toggle unchanged", async () => {
    h.view = view({ workspaceSwitchAnimation: false, tabSwitchAnimation: true });
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    const dialog = await openSettings();
    await userEvent.click(within(dialog).getByRole("tab", { name: "Motion" }));
    const workspace = within(dialog).getByRole("checkbox", { name: "Workspace switch animation" });
    const tab = within(dialog).getByRole("checkbox", { name: "Tab switch animation" });
    expect(workspace).not.toBeChecked();
    expect(tab).toBeChecked();

    // Turning one off does not change the other.
    await userEvent.click(tab);
    await waitFor(() => expect(tab).not.toBeChecked());
    expect(h.api.setSwitchAnimations).toHaveBeenLastCalledWith({ tabSwitchAnimation: false });
    expect(workspace).not.toBeChecked();

    // Switching tabs and reopening the dialog shows the current saved values.
    await userEvent.click(within(dialog).getByRole("tab", { name: "Updates" }));
    await userEvent.click(within(dialog).getByRole("tab", { name: "Motion" }));
    expect(tab).not.toBeChecked();
    await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    const reopened = await openSettings();
    await userEvent.click(within(reopened).getByRole("tab", { name: "Motion" }));
    expect(within(reopened).getByRole("checkbox", { name: "Workspace switch animation" })).not.toBeChecked();
    expect(within(reopened).getByRole("checkbox", { name: "Tab switch animation" })).not.toBeChecked();

    // A failed save shows the error banner and leaves the toggle at its previous value.
    h.api.setSwitchAnimations.mockRejectedValueOnce(new Error("disk is full"));
    const workspaceAgain = within(reopened).getByRole("checkbox", { name: "Workspace switch animation" });
    await userEvent.click(workspaceAgain);
    expect(await screen.findByText("disk is full")).toBeInTheDocument();
    expect(workspaceAgain).not.toBeChecked();
  });

  it("R8: an older configuration without the motion fields shows both toggles on", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    const dialog = await openSettings();
    await userEvent.click(within(dialog).getByRole("tab", { name: "Motion" }));
    expect(within(dialog).getByRole("checkbox", { name: "Workspace switch animation" })).toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: "Tab switch animation" })).toBeChecked();
  });

  it("R8: turning animations off in settings takes effect on the next switch without restarting", async () => {
    const calls = installViewTransitions();
    render(<App />);
    await openWorkspace("Qonsol");
    calls[0].transition.resolveFinished();
    calls.length = 0;
    const settings = await openSettings();
    await userEvent.click(within(settings).getByRole("tab", { name: "Motion" }));
    await userEvent.click(within(settings).getByRole("checkbox", { name: "Workspace switch animation" }));
    await waitFor(() =>
      expect(within(settings).getByRole("checkbox", { name: "Workspace switch animation" })).not.toBeChecked(),
    );
    await userEvent.click(within(settings).getByRole("checkbox", { name: "Tab switch animation" }));
    await waitFor(() =>
      expect(within(settings).getByRole("checkbox", { name: "Tab switch animation" })).not.toBeChecked(),
    );
    await userEvent.click(within(settings).getByRole("button", { name: "Close" }));

    await switchWorkspace("Beta");
    expect(calls).toHaveLength(0);
    await userEvent.click(screen.getByRole("tab", { name: /worker/ }));
    expect(calls).toHaveLength(0);
  });

  it("R9: the Appearance tab keeps theme select, import, remove imported, find and light/dark working", async () => {
    const night: Theme = {
      ...BUILTIN_THEMES[0],
      id: "vsc-night",
      name: "Night Owl",
      source: "vscode",
      ui: { ...BUILTIN_THEMES[0].ui, accent: "#7e57c2", bg: "#011627" },
    };
    h.store = { active: null, imported: [night] };
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    const dialog = await openSettings();

    await userEvent.click(within(dialog).getByRole("radio", { name: /Night Owl/ }));
    await waitFor(() => expect(h.th.save).toHaveBeenCalledWith({ active: "vsc-night", imported: [night] }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove Night Owl" }));
    await waitFor(() => expect(h.th.save).toHaveBeenLastCalledWith({ active: null, imported: [] }));

    const input = within(dialog).getByLabelText("Import a VS Code theme file") as HTMLInputElement;
    await userEvent.upload(
      input,
      new File(
        [JSON.stringify({ name: "Mine", colors: { "editor.background": "#101010", "editor.foreground": "#eeeeee", "button.background": "#7e57c2" } })],
        "mine-color-theme.json",
        { type: "application/json" },
      ),
    );
    await waitFor(() => expect(h.th.save).toHaveBeenLastCalledWith(expect.objectContaining({ imported: expect.any(Array) })));

    await userEvent.click(within(dialog).getByRole("button", { name: /Find more themes/ }));
    expect(await screen.findByRole("dialog", { name: "Find themes" }, { timeout: 5000 })).toBeInTheDocument();
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Find themes" })).getByRole("button", { name: "Close" }));

    await userEvent.click(within(dialog).getByRole("button", { name: "Toggle theme" }));
    expect(h.api.setTheme).toHaveBeenCalled();
  });

  it("R9: Help no longer carries duplicate update settings; the Updates tab does", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await userEvent.click(screen.getByRole("button", { name: "Utilities" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Help" }));
    const help = await screen.findByRole("dialog", { name: "Help" }, { timeout: 5000 });
    expect(within(help).queryByRole("button", { name: "Check now" })).toBeNull();
    expect(within(help).queryByLabelText(/Check for updates automatically/)).toBeNull();
    await userEvent.click(within(help).getByRole("button", { name: "Close" }));

    const dialog = await openSettings();
    await userEvent.click(within(dialog).getByRole("tab", { name: "Updates" }));
    expect(within(dialog).getByRole("button", { name: "Check now" })).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Check for updates automatically/)).toBeInTheDocument();
  });
});
