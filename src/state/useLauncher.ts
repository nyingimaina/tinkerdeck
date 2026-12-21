import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, errorText, onCloseRequested, onTerminalState, type CloseRequestedPayload } from "../api/tauri";
import { consoleInstanceId, nextConsoleNumber, parseConsoleId, type ConsoleEntry } from "./console";
import {
  readSessionWorkspace,
  resolveWorkspaceId,
  writeSessionWorkspace,
} from "../features/apps/sessionSelection";
import {
  canStop,
  isUp,
  terminalPlacement,
  type AppDef,
  type Config,
  type ConfigStatus,
  type TermState,
} from "./model";

const STOPPED: TermState = { kind: "stopped" };

export interface Launcher {
  loaded: boolean;
  config: Config | null;
  status: ConfigStatus | null;
  jobWarning: string | null;
  states: Record<string, TermState>;
  selectedAppId: string | null;
  selectedTerminalId: string | null;
  openedTerminalIds: string[];
  error: string | null;
  /** The core's close counts when the window asked to close, or null when it is not asking (R10, A2). */
  closeRequest: CloseRequestedPayload | null;
  restoreAppIds: string[];
  stateOf: (terminalId: string) => TermState;
  selectApp: (id: string) => void;
  selectTerminal: (appId: string, terminalId: string) => void;
  saveWorkspaces: (apps: AppDef[]) => Promise<boolean>;
  setTheme: (t: "light" | "dark") => Promise<void>;
  setShell: (s: string) => Promise<void>;
  /** `skippedVersion: null` clears the skipped version. */
  setUpdateSettings: (p: { autoCheck?: boolean; skippedVersion?: string | null }) => Promise<void>;
  /** Save either or both switch-animation preferences; failures show the error banner (R8). */
  setSwitchAnimations: (p: { workspaceSwitchAnimation?: boolean; tabSwitchAnimation?: boolean }) => Promise<void>;
  /** Re-read every terminal's state from Rust (manual refresh). */
  resync: () => Promise<void>;
  ack: () => Promise<void>;
  dismissError: () => void;
  stopAndWait: (terminalIds: string[]) => Promise<void>;
  /** Console instances per app (session only, BRS 7.10). */
  consoles: Record<string, ConsoleEntry[]>;
  openConsoleTab: (appId: string) => string;
  addConsole: (appId: string, shell: string | null, folder?: string | null) => string;
  closeConsole: (appId: string, consoleId: string) => void;
  selectConsole: (appId: string, consoleId: string) => void;
  /** Terminal tabs hidden for this session per workspace; never saved (R1, A1). */
  hiddenTerminalIds: Record<string, string[]>;
  /** Workspaces whose Console group tab is removed for this session (R1, A1). */
  consoleRemoved: Record<string, boolean>;
  /** Hide a terminal tab without stopping or changing its shell; selection skips it (R1, A2). */
  hideTerminalTab: (appId: string, terminalId: string) => void;
  /** Show a hidden terminal tab again (R6-safe companion to hideTerminalTab). */
  showTerminalTab: (appId: string, terminalId: string) => void;
  /** Remove the Console group tab without stopping any console (R1). */
  removeConsoleTab: (appId: string) => void;
  /** Clear the removed mark and restore/select the Console group without touching shells (R3, A1). */
  reopenConsoleTab: (appId: string) => string;
  /** Remember that the app was opened or started (Recent on the Home screen). */
  touchWorkspace: (appId: string) => void;
  toggleFavourite: (appId: string) => Promise<void>;
  answerClose: (stop: boolean) => Promise<void>;
  cancelClose: () => void;
  answerRestore: (start: boolean) => Promise<void>;
  actions: {
    start: (appId: string, tid: string) => void;
    stop: (appId: string, tid: string) => void;
    restart: (appId: string, tid: string) => void;
    startAll: (appId: string) => void;
    stopAll: (appId: string) => void;
  };
}

export function useLauncher(): Launcher {
  const [config, setConfig] = useState<Config | null>(null);
  const [status, setStatus] = useState<ConfigStatus | null>(null);
  const [jobWarning, setJobWarning] = useState<string | null>(null);
  const [states, setStates] = useState<Record<string, TermState>>({});
  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [selectedByApp, setSelectedByApp] = useState<Record<string, string>>({});
  const [opened, setOpened] = useState<string[]>([]);
  const [consoles, setConsoles] = useState<Record<string, ConsoleEntry[]>>({});
  const [lastConsole, setLastConsole] = useState<Record<string, string>>({});
  const [hiddenTerminalIds, setHiddenTerminalIds] = useState<Record<string, string[]>>({});
  const [consoleRemoved, setConsoleRemoved] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [closeRequest, setCloseRequest] = useState<CloseRequestedPayload | null>(null);
  const [restoreAppIds, setRestoreAppIds] = useState<string[]>([]);
  const statesRef = useRef(states);
  statesRef.current = states;
  const storedWorkspace = useRef<string | null>(null);

  const guard = useCallback(async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      setError(errorText(e));
    }
  }, []);

  const persistWorkspace = useCallback((appId: string | null) => {
    if (!appId || storedWorkspace.current === appId) return;
    storedWorkspace.current = appId;
    writeSessionWorkspace(appId);
  }, []);

  // initial load + events
  useEffect(() => {
    let unlisten: Array<() => void> = [];
    let cancelled = false;
    (async () => {
      try {
        const [view, st] = await Promise.all([api.getConfig(), api.terminalStates()]);
        if (cancelled) return;
        setConfig(view.config);
        setStatus(view.status);
        setJobWarning(view.jobWarning);
        setStates(Object.fromEntries(st.map((s) => [s.terminalId, s.state])));
        const savedWorkspace = readSessionWorkspace();
        storedWorkspace.current = savedWorkspace;
        const restoredId = resolveWorkspaceId(view.config.apps, savedWorkspace);
        if (restoredId) setSelectedAppId(restoredId);
        const alive = st.some((s) => isUp(s.state));
        if (!view.status.locked && !alive) {
          const ids = view.config.lastRunning.filter((id) => view.config.apps.some((a) => a.id === id));
          setRestoreAppIds(ids);
        }
        setLoaded(true);
      } catch (e) {
        setError(errorText(e));
        setLoaded(true);
      }
      const u1 = await onTerminalState((p) => setStates((prev) => ({ ...prev, [p.terminalId]: p.state })));
      const u2 = await onCloseRequested((payload) => setCloseRequest(payload));
      if (cancelled) {
        u1();
        u2();
      } else unlisten = [u1, u2];
    })();
    return () => {
      cancelled = true;
      unlisten.forEach((u) => u());
    };
  }, []);

  useEffect(() => {
    if (config) document.documentElement.dataset.theme = config.theme;
  }, [config?.theme]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectedApp = config?.apps.find((a) => a.id === selectedAppId) ?? null;
  const selectedTerminalId = useMemo(() => {
    if (!selectedApp) return null;
    const chosen = selectedByApp[selectedApp.id];
    const hidden = new Set(hiddenTerminalIds[selectedApp.id] ?? []);
    const isConsoleInstance = !!chosen && (consoles[selectedApp.id] ?? []).some((c) => c.id === chosen);
    const isVisibleTerminal =
      !!chosen &&
      selectedApp.terminals.some(
        (t) => t.id === chosen && !hidden.has(t.id) && terminalPlacement(t) === "tab",
      );
    if (chosen && ((isConsoleInstance && !consoleRemoved[selectedApp.id]) || isVisibleTerminal)) return chosen;
    return (
      selectedApp.terminals.find((t) => !hidden.has(t.id) && terminalPlacement(t) === "tab")?.id ??
      null
    );
  }, [selectedApp, selectedByApp, consoles, hiddenTerminalIds, consoleRemoved]);

  /** Select (creating the first if needed) the active console of an app; returns its id. */
  const openConsoleTab = (appId: string): string => {
    const list = consoles[appId] ?? [];
    const existing = list.find((c) => c.id === lastConsole[appId]) ?? list[0];
    if (existing) {
      setSelectedAppId(appId);
      setSelectedByApp((m) => ({ ...m, [appId]: existing.id }));
      persistWorkspace(appId);
      return existing.id;
    }
    return addConsole(appId, null);
  };

  const addConsole = (appId: string, shell: string | null, folder: string | null = null): string => {
    const list = consoles[appId] ?? [];
    const n = nextConsoleNumber(list);
    const id = consoleInstanceId(appId, n, shell, folder);
    setConsoles((m) => ({ ...m, [appId]: [...(m[appId] ?? []), { id, n, shell, folder }] }));
    setLastConsole((m) => ({ ...m, [appId]: id }));
    setSelectedAppId(appId);
    setSelectedByApp((m) => ({ ...m, [appId]: id }));
    persistWorkspace(appId);
    return id;
  };

  const closeConsole = (appId: string, id: string) => {
    const list = consoles[appId] ?? [];
    const idx = list.findIndex((c) => c.id === id);
    const rest = list.filter((c) => c.id !== id);
    setConsoles((m) => ({ ...m, [appId]: rest }));
    if (selectedByApp[appId] === id || lastConsole[appId] === id) {
      const next = rest[Math.max(0, idx - 1)];
      setLastConsole((m) => ({ ...m, [appId]: next?.id ?? "" }));
      if (selectedByApp[appId] === id) setSelectedByApp((m) => ({ ...m, [appId]: next?.id ?? "" }));
    }
  };

  const selectConsole = (appId: string, id: string) => {
    setLastConsole((m) => ({ ...m, [appId]: id }));
    setSelectedAppId(appId);
    setSelectedByApp((m) => ({ ...m, [appId]: id }));
    persistWorkspace(appId);
  };

  const hideTerminalTab = useCallback((appId: string, terminalId: string) => {
    setHiddenTerminalIds((prev) => {
      const list = prev[appId] ?? [];
      if (list.includes(terminalId)) return prev;
      return { ...prev, [appId]: [...list, terminalId] };
    });
  }, []);

  const showTerminalTab = useCallback((appId: string, terminalId: string) => {
    setHiddenTerminalIds((prev) => {
      const list = prev[appId];
      if (!list?.includes(terminalId)) return prev;
      const next = list.filter((id) => id !== terminalId);
      if (next.length === 0) {
        const copy = { ...prev };
        delete copy[appId];
        return copy;
      }
      return { ...prev, [appId]: next };
    });
  }, []);

  const removeConsoleTab = useCallback((appId: string) => {
    setConsoleRemoved((prev) => (prev[appId] ? prev : { ...prev, [appId]: true }));
  }, []);

  const reopenConsoleTab = (appId: string): string => {
    setConsoleRemoved((prev) => {
      if (!prev[appId]) return prev;
      const next = { ...prev };
      delete next[appId];
      return next;
    });
    return openConsoleTab(appId);
  };

  // remember every terminal that was ever shown so its xterm instance stays alive
  useEffect(() => {
    if (selectedTerminalId) setOpened((o) => (o.includes(selectedTerminalId) ? o : [...o, selectedTerminalId]));
  }, [selectedTerminalId]);

  const stateOf = useCallback((id: string) => states[id] ?? STOPPED, [states]);

  const saveWorkspaces = useCallback(
    async (apps: AppDef[]) => {
      try {
        await api.saveWorkspaces(apps);
        setConfig((c) => (c ? { ...c, apps } : c));
        if (!apps.some((a) => a.id === selectedAppId)) {
          const next = apps[0]?.id ?? null;
          setSelectedAppId(next);
          persistWorkspace(next);
        }
        return true;
      } catch (e) {
        setError(errorText(e));
        return false;
      }
    },
    [selectedAppId, persistWorkspace],
  );

  const stopAndWait = useCallback(
    async (ids: string[]) => {
      const running = ids.filter((id) => canStop(statesRef.current[id] ?? STOPPED));
      const app = config?.apps.find((a) => a.terminals.some((t) => running.includes(t.id)));
      for (const id of running) {
        const consoleWorkspace = parseConsoleId(id)?.workspaceId;
        const owner = config?.apps.find((a) => a.terminals.some((t) => t.id === id) || a.id === consoleWorkspace) ?? app;
        if (owner) await guard(api.stopTerminal(owner.id, id));
      }
      const start = Date.now();
      while (running.some((id) => isUp(statesRef.current[id] ?? STOPPED) || statesRef.current[id]?.kind === "stopping")) {
        if (Date.now() - start > 40_000) break;
        await new Promise((r) => setTimeout(r, 100));
      }
    },
    [config, guard],
  );

  return {
    loaded,
    config,
    status,
    jobWarning,
    states,
    selectedAppId,
    selectedTerminalId,
    openedTerminalIds: opened,
    error,
    closeRequest,
    restoreAppIds,
    stateOf,
    selectApp: (appId) => {
      setSelectedAppId(appId);
      persistWorkspace(appId);
    },
    selectTerminal: (appId, terminalId) => {
      setSelectedAppId(appId);
      setSelectedByApp((m) => ({ ...m, [appId]: terminalId }));
      persistWorkspace(appId);
    },
    saveWorkspaces,
    setTheme: async (t) => {
      await guard(api.setTheme(t));
      setConfig((c) => (c ? { ...c, theme: t } : c));
    },
    setUpdateSettings: async (p) => {
      await guard(api.setUpdateSettings(p));
      setConfig((c) =>
        c
          ? {
              ...c,
              update: {
                lastChecked: 0,
                autoCheck: true,
                ...c.update,
                ...(p.autoCheck !== undefined ? { autoCheck: p.autoCheck } : {}),
                ...(p.skippedVersion === null ? { skippedVersion: undefined } : p.skippedVersion !== undefined ? { skippedVersion: p.skippedVersion } : {}),
              },
            }
          : c,
      );
    },
    setShell: async (s) => {
      await guard(api.setShell(s));
      setConfig((c) => (c ? { ...c, shell: s } : c));
    },
    setSwitchAnimations: async (p) => {
      try {
        await api.setSwitchAnimations(p);
        setConfig((c) =>
          c
            ? {
                ...c,
                ...(p.workspaceSwitchAnimation !== undefined
                  ? { workspaceSwitchAnimation: p.workspaceSwitchAnimation }
                  : {}),
                ...(p.tabSwitchAnimation !== undefined ? { tabSwitchAnimation: p.tabSwitchAnimation } : {}),
              }
            : c,
        );
      } catch (e) {
        setError(errorText(e));
      }
    },
    ack: async () => {
      await guard(api.ackConfig());
      setStatus((s) => (s ? { ...s, locked: false, message: null } : s));
    },
    dismissError: () => setError(null),
    stopAndWait,
    consoles,
    resync: async () => {
      try {
        const st = await api.terminalStates();
        setStates(Object.fromEntries(st.map((x) => [x.terminalId, x.state])));
      } catch (e) {
        setError(errorText(e));
      }
    },
    openConsoleTab,
    addConsole,
    closeConsole,
    selectConsole,
    hiddenTerminalIds,
    consoleRemoved,
    hideTerminalTab,
    showTerminalTab,
    removeConsoleTab,
    reopenConsoleTab,
    touchWorkspace: (appId) => {
      const now = Math.floor(Date.now() / 1000);
      void guard(api.touchWorkspace(appId));
      setConfig((c) =>
        c ? { ...c, apps: c.apps.map((a) => (a.id === appId ? { ...a, lastOpened: Math.max(a.lastOpened ?? 0, now) } : a)) } : c,
      );
    },
    toggleFavourite: async (appId) => {
      const current = config?.apps.find((a) => a.id === appId)?.favourite ?? false;
      await guard(api.setFavourite(appId, !current));
      setConfig((c) => (c ? { ...c, apps: c.apps.map((a) => (a.id === appId ? { ...a, favourite: !current } : a)) } : c));
    },
    answerClose: async (stop) => {
      await guard(api.quitApp(stop));
    },
    cancelClose: () => setCloseRequest(null),
    answerRestore: async (start) => {
      const ids = restoreAppIds;
      setRestoreAppIds([]);
      if (start) for (const id of ids) await guard(api.startAll(id));
      await guard(api.setLastRunning([]));
    },
    actions: {
      start: (a, t) => void guard(api.startTerminal(a, t)),
      stop: (a, t) => void guard(api.stopTerminal(a, t)),
      restart: (a, t) => void guard(api.restartTerminal(a, t)),
      startAll: (a) => void guard(api.startAll(a)),
      stopAll: (a) => void guard(api.stopAll(a)),
    },
  };
}
