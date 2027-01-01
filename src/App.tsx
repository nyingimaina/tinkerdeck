import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { api, errorText, pickFolder, type ShellInfo } from "./api/tauri";
import { explorerApi } from "./api/explorer";
import { trackTask } from "./shared/tasks/trackTask";
import { AppFooter } from "./features/apps/AppFooter";
import { Banner } from "./features/apps/Banner";
import { Dialog } from "./features/apps/Dialog";
import { EmptyState } from "./features/apps/EmptyState";
import { Sidebar } from "./features/apps/Sidebar";
import { TopBar } from "./features/apps/TopBar";
import { WorkspaceSwitchLoader } from "./features/apps/WorkspaceSwitchLoader";
import { useWorkspaceSwitchLoader } from "./features/apps/useWorkspaceSwitchLoader";
import { useSwitchMotion } from "./features/apps/useSwitchMotion";
import { workspaceViewKey } from "./features/apps/switchMotion";
import {
  readSessionSelection,
  resolveSessionView,
  resolveWorkspaceId,
  resolveWorkspaceTab,
  sessionRestoreNeedsEditor,
  withWorkspaceTab,
  withoutWorkspaceTab,
  writeSessionTabs,
  writeSessionView,
  type SessionSelection,
  type SessionView,
  type StoredSessionTabs,
} from "./features/apps/sessionSelection";

type SettingsTab = "appearance" | "motion" | "git" | "updates";
import {
  isActiveTabReady,
  snapshotActiveTab,
  type ActiveTabSnapshot,
  type SwitchTabKind,
} from "./features/apps/workspaceSwitch";
import { GitDialogs, useGitDialogs } from "./features/git/GitDialogs";
import { GIT_TAB_LABEL, isGitTabId, type GitTabView } from "./features/git/gitTab";
import { useWorkspaceGitTab } from "./features/git/useWorkspaceGitTab";
import { useGitOperations } from "./features/git/useGitOperations";
import { HomeScreen } from "./features/home/HomeScreen";
import { FallbackAlert } from "./features/notifications/FallbackAlert";
import { ResourceUsageProvider } from "./features/resources/ResourceUsageProvider";
import { ResourceReadout } from "./features/resources/ResourceReadout";
import { ResourceBreakdownPane } from "./features/resources/ResourceBreakdownPane";
import { GlobalEditorView } from "./features/editor/EditorView";
import { EditorStage } from "./features/editor/EditorStage";
import type { EditorCommandBridge } from "./features/editor/CodeSurface";
import { createSaveAnalyzer, saveTargetSignature, type SaveAnalyzer } from "./features/editor/analyzerTrigger";
import { FileExtensionPrompt } from "./features/editor/FileExtensionPrompt";
import { ExplorerPanel } from "./features/explorer/ExplorerPanel";
import { explorerRoot, homeRowRoot } from "./features/explorer/root";
import { relativePath } from "./features/explorer/relative";
import { TabStrip } from "./features/terminals/TabStrip";
import { TerminalHost } from "./features/terminals/TerminalHost";
import { TabContextMenu } from "./features/terminals/TabContextMenu";
import { BackgroundTerminalMenu, FAB_CLEARANCE_PX } from "./features/terminals/BackgroundTerminalMenu";
import { StdinPromptPane } from "./features/terminals/StdinPromptPane";
import { useStdinPrompts } from "./features/terminals/useStdinPrompts";
import { backgroundCatalog } from "./features/terminals/placement";
import {
  useTerminalPlacement,
  type PlacementSaveResult,
} from "./features/terminals/useTerminalPlacement";
import { WorkspaceTabActions, type WorkspaceTabActionKind } from "./features/terminals/WorkspaceTabActions";
import {
  blankTabMenuItems,
  tabMenuItems,
  type TabEditorInfo,
  type TabMenuContext,
  type TabMenuTarget,
} from "./features/terminals/tabMenu";
import { refreshTab } from "./features/terminals/tabRefresh";
import { orderTabs, pruneRecencies, touchRecency, type WorkspaceTabRecency } from "./features/terminals/tabRecency";
import { NewTabChooser, chooserTerminal, type NewTabKind } from "./features/terminals/NewTabChooser";
import { copyText } from "./features/explorer/clipboard";
import { browserTabId, isBrowserTabId, BROWSER_TAB_LABEL } from "./features/browser/browserTab";
import { useBrowserSessions } from "./features/browser/useBrowserSessions";
import { consoleExitAction, consoleId, consoleTitle, isConsoleId } from "./state/console";
import {
  appButton,
  canStop,
  isExecutable,
  isUp,
  nameFromPath,
  newApp,
  newTerminal,
  suggestionToTerminal,
  terminalPlacement,
  uniqueName,
  type AppDef,
  type TermState,
} from "./state/model";
import { useEditor, type OpenedFile } from "./state/useEditor";
import { useGit } from "./state/useGit";
import { ownerOf } from "./state/editorGroups";
import { isBinaryPreview, previewKind } from "./state/previews";
import {
  editorsOf,
  globalActiveTab,
  partitionTabs,
  selectedWorkspaceTab,
  selectionAfterClose,
} from "./state/workspaceTabs";
import { useThemeFinder } from "./themes/useThemeFinder";
import { useThemes } from "./themes/useThemes";
import { useLauncher } from "./state/useLauncher";
import { useUpdates } from "./state/useUpdates";
import { usePoller } from "./state/usePoller";
import { matchShortcut, shortcutKeys } from "./shared/shortcuts";
import { isQualityTabId, QUALITY_TAB_LABEL, qualityTabId } from "./features/quality/qualityTab";
import { useQualityTabs } from "./features/quality/useQualityTabs";
import { TaskDialog } from "./features/tasks/TaskDialog";
import { TaskStrip } from "./features/tasks/TaskStrip";
import type { PaletteAction } from "./features/command-palette/CommandPalette";
import styles from "./App.module.css";

// The browser pane is only built when its tab is in front, so its chrome is loaded on demand (R1).
const WorkspaceBrowser = lazy(() =>
  import("./features/browser/WorkspaceBrowser").then((m) => ({ default: m.WorkspaceBrowser })),
);
const ConsoleNav = lazy(() => import("./features/terminals/ConsoleNav").then((m) => ({ default: m.ConsoleNav })));
const EditPane = lazy(() => import("./features/apps/EditPane").then((m) => ({ default: m.EditPane })));
const GitTab = lazy(() => import("./features/git/GitTab.tsx").then((m) => ({ default: m.GitTab })));
const QualityTab = lazy(() => import("./features/quality/QualityTab.tsx").then((m) => ({ default: m.QualityTab })));
const ThemeFinder = lazy(() => import("./features/themes/ThemeFinder").then((m) => ({ default: m.ThemeFinder })));
const CommandPalette = lazy(() => import("./features/command-palette/CommandPalette").then((m) => ({ default: m.CommandPalette })));
// The zen taskbar only appears after zen is switched on, so its body is loaded on demand (R1).
const ZenTaskbar = lazy(() => import("./features/zen/ZenTaskbar").then((m) => ({ default: m.ZenTaskbar })));
// Quick open and workspace search are their own lazy surfaces, so the command palette is untouched (R1, R2).
const QuickOpen = lazy(() => import("./features/finder/QuickOpen").then((m) => ({ default: m.QuickOpen })));
const WorkspaceSearch = lazy(() => import("./features/finder/WorkspaceSearch").then((m) => ({ default: m.WorkspaceSearch })));
// The update banner, update dialog and the help dialog are only shown in response to a signal or a
// click, so their bodies share on-demand chunks instead of the initial one (R5).
const UpdateBanner = lazy(() => import("./features/updates/UpdateUI").then((m) => ({ default: m.UpdateBanner })));
const UpdateDialog = lazy(() => import("./features/updates/UpdateUI").then((m) => ({ default: m.UpdateDialog })));
const HelpDialog = lazy(() => import("./features/command-palette/CommandPalette").then((m) => ({ default: m.HelpDialog })));
// Settings is opened rarely, so its dialog and the Hakiri body it can host are loaded on demand (A3).
const SettingsDialog = lazy(() =>
  import("./features/settings/SettingsDialog").then((m) => ({ default: m.SettingsDialog })),
);
// The short confirmation dialogs share the palette's on-demand chunk: their bodies are not in the
// initial view either, and a dialog loads them the first time one opens (R5).
const ConfirmDialogs = lazy(() => import("./features/command-palette/CommandPalette").then((m) => ({ default: m.ConfirmDialogs })));

interface Editing {
  app: AppDef;
  isNew: boolean;
}

const COLLAPSE_KEY = "td.sidebarCollapsed";
const readCollapsed = () => {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === "1";
  } catch {
    return false;
  }
};

export function App() {
  const L = useLauncher();
  // Opt-in stdin prompt queue and the one side-pane form (Revision 3: R10, R11, R13, A7).
  const stdinPrompts = useStdinPrompts({ stateOf: L.stateOf });
  const [view, setView] = useState<"home" | "app" | "editor">("home");
  // The remembered session selection is read once before any writes, so restoring a saved value
  // never reads back a default written by this mount (R1, R2, R3).
  const savedSessionRef = useRef<SessionSelection | null>(null);
  const savedSession = savedSessionRef.current ?? (savedSessionRef.current = readSessionSelection());
  const [sessionRestored, setSessionRestored] = useState(false);
  const sessionRestoredRef = useRef(false);
  const baselineViewRef = useRef<SessionView>("home");
  const storedTabsRef = useRef<StoredSessionTabs>(savedSession.tabs);
  const lastTabRef = useRef<Record<string, string | null>>({});
  // Which editor tab each workspace last selected, for the session only. Selecting a terminal or
  // Console clears it, so a workspace always shows exactly one selected tab (R1).
  const [editorSelection, setEditorSelection] = useState<Record<string, string>>({});
  // The Raw/Preview choice per open file, kept here so the workspace strip's toggle and the one
  // editor surface always show the same view (R11). A file with no entry starts on Raw.
  const [editorModes, setEditorModes] = useState<Record<string, "raw" | "preview">>({});
  // A failed open of a file, so the workspace only shows an editor error that belongs to a file
  // it owns (R1); an unrelated editor failure is never shown as a workspace "cannot read" alert.
  const [failedOpen, setFailedOpen] = useState<{ path: string; message: string } | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [pendingSave, setPendingSave] = useState<{
    apps: AppDef[];
    ids: string[];
    afterPlacement?: (result: PlacementSaveResult) => void;
  } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<AppDef | null>(null);
  const [pendingSwitch, setPendingSwitch] = useState<{ branch: string; running: string[] } | null>(null);
  const [pendingCloseConsole, setPendingCloseConsole] = useState<{ appId: string; id: string; title: string } | null>(null);
  // Browser tabs closed by a tab close action for the session; absent means the tab is open (R5).
  const [browserClosedIds, setBrowserClosedIds] = useState<Record<string, boolean>>({});
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [chooserOpen, setChooserOpen] = useState(false);
  // One session recency list per workspace across every tab kind, newest first (R6).
  const [tabRecency, setTabRecency] = useState<WorkspaceTabRecency>({});
  // Zen mode is session-only: it starts off and nothing about it is saved (A2).
  const [zen, setZen] = useState(false);
  // The resource readout is on by default, including for configs saved before it existed (R7).
  const resourceReadoutOn = L.config?.resourceReadout !== false;
  const [resourcePaneOpen, setResourcePaneOpen] = useState(false);
  const resourceReadoutRef = useRef<HTMLButtonElement>(null);
  // Turning the readout off or entering zen closes an open breakdown pane (R7, R8).
  useEffect(() => {
    if (!resourceReadoutOn || zen) setResourcePaneOpen(false);
  }, [resourceReadoutOn, zen]);
  // One finder surface at a time, with one shared scope that starts on the current workspace (R3).
  const [finderSurface, setFinderSurface] = useState<null | "quickOpen" | "search">(null);
  const [finderAll, setFinderAll] = useState(false);
  const [help, setHelp] = useState(false);
  const [settings, setSettings] = useState<{ tab: SettingsTab } | null>(null);
  const openSettings = (tab: SettingsTab = "appearance") => setSettings({ tab });
  const [updateOpen, setUpdateOpen] = useState(false);
  const [finderOpen, setFinderOpen] = useState(false);
  const [manualCheck, setManualCheck] = useState(false); // the user pressed Check for updates: show its result
  const [folderExists, setFolderExists] = useState<Record<string, boolean>>({});
  const [shells, setShells] = useState<ShellInfo[]>([]);
  const [paneCollapsed, setPaneCollapsed] = useState(readCollapsed);
  // The user's home folder, asked of the core once per session for the Home row (R6, A1).
  const [homeFolder, setHomeFolder] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [consoleNotice, setConsoleNotice] = useState<Record<string, string>>({});
  // Start all / F5 has nothing executable to start: say so briefly instead of looking broken (A5).
  const [noExecutable, setNoExecutable] = useState(false);
  const noExecutableTimer = useRef<number | null>(null);
  const autoStarted = useRef<Set<string>>(new Set());
  const prevKinds = useRef<Record<string, string>>({});
  const lastAutoRestart = useRef<Record<string, number>>({});
  // F5 mirrors the on-screen Start all / Stop all button. The key listener is registered once,
  // so it calls this ref, which is refreshed every render and reads the live view and app (R6).
  const toggleAppNow = useRef<() => void>(() => {});
  // Ctrl+T opens the chooser only in a workspace view; the key listener is registered once (R8).
  const openChooserNow = useRef<() => void>(() => {});
  // The Home row needs the core's home folder once; later renders and view switches reuse it (A1).
  // The request itself is memoised so StrictMode's double setup shares one call and still applies
  // the result (the cancelled first run must not discard it).
  const homeFolderRequest = useRef<Promise<string | null> | null>(null);

  const apps = L.config?.apps;
  const showBackgroundFab = useMemo(() => backgroundCatalog(apps ?? []).entries.length > 0, [apps]);
  const placement = useTerminalPlacement({
    apps,
    saveWorkspaces: L.saveWorkspaces,
  });
  const app = apps?.find((a) => a.id === L.selectedAppId) ?? null;
  openChooserNow.current = () => {
    if (view === "app" && app) setChooserOpen(true);
  };
  // One Browser tab per workspace and the grace-delay offload lifecycle for each (R1, R2, A2).
  // It is fed the workspace actually on screen, so an overlay never looks like leaving the tab.
  const browserSessions = useBrowserSessions({
    activeWorkspaceId: view === "app" ? (app?.id ?? null) : null,
  });
  const showHome = view === "home" && (apps?.length ?? 0) > 0;
  const browserTabOpen = !!app && !browserClosedIds[app.id];
  // The workspace's one Git tab (R3, A2), selected and open only while the workspace tab is visible.
  const gitTabs = useWorkspaceGitTab();
  const gitTabState = gitTabs.stateOf(app?.id);
  const gitTabOpen = !!app && gitTabState.open;
  const gitTabSelected = !!app && gitTabState.selected;
  const gitTabActive = view === "app" && gitTabSelected;
  // The workspace's one Quality tab (R1), kept per workspace so a running check survives a switch.
  const qualityTabs = useQualityTabs();
  const qualityTabOpen = !!app && qualityTabs.isOpen(app.id);
  const qualityTabSelected = !!app && qualityTabs.isSelected(app.id);
  const qualityTabActive = view === "app" && qualityTabSelected;
  // Selecting any other tab takes the selection away from the Git and Quality tabs.
  const clearToolTabs = (workspaceId: string) => {
    gitTabs.clear(workspaceId);
    qualityTabs.clear(workspaceId);
  };
  // The workspace the git controller (and any branch or tag dialog it opens) belongs to.
  const gitAppId = view === "app" ? (app?.id ?? null) : null;
  // Only the selected Git tab's view polls or loads changes/history (A2).
  const git = useGit(gitAppId, {
    changes: gitTabActive && gitTabState.view === "changes",
    history: gitTabActive && gitTabState.view === "history",
    refreshKey,
  });
  // App-level Git actions share the panel's one-operation gate for this repository (R15).
  const ops = useGitOperations(git);
  // One git dialog host for every branch and tag request from the History view or branch pane.
  // It is pinned to the workspace it was opened for, so a pending action cannot follow a workspace
  // switch onto another repository (SEC-1).
  const gitDialogs = useGitDialogs(gitAppId);
  const resync = L.resync;
  const U = useUpdates({
    autoCheck: L.loaded && (L.config?.update?.autoCheck ?? true), // never before the saved choice is known
    skippedVersion: L.config?.update?.skippedVersion,
    save: L.setUpdateSettings,
  });

  // Route an opened file to the strip that owns it (R1, R2, A3). A file passed on the command
  // line can arrive before the saved workspaces are known, so it waits in pendingRoutes until
  // they load and is then filed against the current roots, exactly once.
  const appsRef = useRef<AppDef[] | undefined>(apps);
  appsRef.current = apps;
  const workspacesLoaded = L.loaded && !!L.config;
  const loadedRef = useRef(workspacesLoaded);
  loadedRef.current = workspacesLoaded;
  const pendingRoutes = useRef<OpenedFile[]>([]);
  const routeRef = useRef<(opened: OpenedFile) => void>(() => {});
  const clearEditorSelection = (appId: string) =>
    setEditorSelection((m) => {
      if (!(appId in m)) return m;
      const next = { ...m };
      delete next[appId];
      return next;
    });
  const touchTab = useCallback((workspaceId: string, tabId: string) => {
    setTabRecency((prev) => {
      const list = prev[workspaceId] ?? [];
      const next = touchRecency(list, tabId);
      if (list.length === next.length && list.every((id, i) => id === next[i])) return prev;
      return { ...prev, [workspaceId]: next };
    });
  }, []);
  // the text editor (BRS 7.14): files sent from Explorer's "Edit with Tinkerdeck" land here
  const editor = useEditor({
    onOpened: (opened) => {
      setFailedOpen(null);
      if (!loadedRef.current) {
        pendingRoutes.current.push(opened);
        return;
      }
      routeRef.current(opened);
    },
    onOpenFailed: (failure) => setFailedOpen(failure),
  });
  const editorCommands = useRef<EditorCommandBridge | null>(null);
  const editorStateRef = useRef(editor);
  editorStateRef.current = editor;
  const editorSaves = useRef<SaveAnalyzer | null>(null);
  if (!editorSaves.current) editorSaves.current = createSaveAnalyzer();
  const editorSaveAnalyzer = editorSaves.current;
  useEffect(() => () => editorSaveAnalyzer.dispose(), [editorSaveAnalyzer]);
  const saveEditorAndCheck = (id: string, saveAs = false) => {
    const before = saveTargetSignature(id, editorStateRef.current);
    const tab = editorStateRef.current.tabs.find((t) => t.id === id);
    editorCommands.current?.beginSave?.(id, saveAs || !tab?.path);
    const saving = saveAs ? editor.saveAs(id) : editor.save(id);
    void Promise.resolve(saving).then(
      (ok) => {
        if (ok === false) {
          editorCommands.current?.abortSave?.(id);
          return;
        }
        editorSaveAnalyzer.afterSave(
          id,
          before,
          () => editorStateRef.current,
          (saved) => editorCommands.current?.analyze(saved),
        );
      },
      () => editorCommands.current?.abortSave?.(id),
    );
  };
  routeRef.current = (opened) => {
    const owner = ownerOf(opened.path, appsRef.current ?? []);
    if (owner) {
      // A workspace-owned file goes to its workspace's strip; the main area never shows the
      // global editor view for it (R1). The workspace's remembered selection points at it (R4).
      runSwitch({ viewKey: workspaceViewKey(owner.id), tabId: opened.id }, () => {
        browserSessions.clearBrowserTab(owner.id);
        clearToolTabs(owner.id);
        setEditorSelection((m) => ({ ...m, [owner.id]: opened.id }));
        touchTab(owner.id, opened.id);
        L.selectApp(owner.id);
        L.touchWorkspace(owner.id);
        setView("app");
      });
    } else {
      // No workspace home: the global editor view lists it (R2).
      runSwitch({ viewKey: "editor", tabId: null }, () => setView("editor"));
    }
  };
  useEffect(() => {
    if (!workspacesLoaded || pendingRoutes.current.length === 0) return;
    const queued = pendingRoutes.current.splice(0);
    for (const opened of queued) routeRef.current(opened);
  }, [workspacesLoaded]);

  // Ask the core for the user's home folder once per running session; the Home row reuses it
  // whenever no loose file applies (R6, A1). A failure simply leaves the row without a root.
  useEffect(() => {
    if (!homeFolderRequest.current) {
      homeFolderRequest.current = explorerApi.home().catch(() => null);
    }
    let live = true;
    homeFolderRequest.current.then((folder) => {
      if (live) setHomeFolder(folder);
    });
    return () => {
      live = false;
    };
  }, []);

  // The explorer's file operations keep the editor's tabs in step (R9). The bridge is memoised on
  // the editor's own stable callbacks so the explorer's memoised file rows are not re-rendered by
  // an unrelated App update (A1).
  const editorBridge = useMemo(
    () => ({
      flushPending: editor.flushPending,
      applyRepaths: editor.applyRepaths,
      applyClosed: editor.applyClosed,
      dirtyTitlesUnder: editor.dirtyTitlesUnder,
    }),
    [editor.flushPending, editor.applyRepaths, editor.applyClosed, editor.dirtyTitlesUnder],
  );

  // The brief "No executable terminals" notice goes away by itself, but its timer is released too.
  useEffect(
    () => () => {
      if (noExecutableTimer.current !== null) window.clearTimeout(noExecutableTimer.current);
    },
    [],
  );

  const checkForUpdates = async () => {
    setManualCheck(true);
    await U.checkNow();
    window.setTimeout(() => setManualCheck(false), 12000);
  };

  // colour themes (BRS 7.16): the chosen theme drives the whole look, terminals and editor included
  const T = useThemes({ kind: L.config?.theme, ready: L.loaded, setKind: L.setTheme });
  const finder = useThemeFinder({ open: finderOpen, onInstall: T.install });

  const refreshAll = () => {
    setRefreshKey((k) => k + 1);
    void resync();
    void api.listShells().then(setShells).catch(() => {});
  };

  const toggleEditor = () => {
    const next = view === "editor" ? "home" : "editor";
    runWorkspace(next, () => setView(next));
  };

  const toggleSidebar = () =>
    setPaneCollapsed((c) => {
      try {
        localStorage.setItem(COLLAPSE_KEY, c ? "0" : "1");
      } catch {
        /* per-viewer convenience only */
      }
      return !c;
    });

  // keyboard: the shared registry drives Ctrl+B, F5 (Start all / Stop all), Ctrl+Shift+P and
  // Ctrl+Alt+T (VS Code habits). F5 is always prevented, so it never reloads the webview (R6).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const id = matchShortcut(e);
      if (!id) return;
      e.preventDefault();
      if (id === "toggleSidebar") toggleSidebar();
      else if (id === "toggleApp") toggleAppNow.current();
      else if (id === "commandPalette") setPaletteOpen(true);
      else if (id === "toggleTheme") void T.toggleKind();
      else if (id === "toggleZen") setZen((z) => !z);
      else if (id === "newTab") openChooserNow.current();
      else if (id === "quickOpen") {
        setFinderAll(false);
        setFinderSurface("quickOpen");
      } else if (id === "workspaceSearch") {
        setFinderAll(false);
        setFinderSurface("search");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // installed shells (for the header dropdown, new consoles and the edit form)
  useEffect(() => {
    let live = true;
    Promise.resolve()
      .then(() => api.listShells())
      .then((s) => live && setShells(s))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  // which project folders still exist, polled gently while Home is on screen (BRS 7.9)
  const roots = [...new Set((apps ?? []).map((a) => a.root))];
  usePoller<Record<string, boolean>>({
    enabled: showHome && roots.length > 0,
    func: async () => {
      const r = await api.pathsExist(roots);
      return Object.fromEntries(roots.map((p, i) => [p, r[i] !== false]));
    },
    onResult: (v, changed) => {
      if (changed) setFolderExists(v);
    },
    intervalMs: 10000,
    maxIntervalMs: 60000,
    refreshKey,
  });

  // every console starts the first time it is shown
  const selectedTid = L.selectedTerminalId;
  const selectedState = selectedTid ? L.stateOf(selectedTid) : null;
  useEffect(() => {
    if (view !== "app" || !app || !selectedTid || !isConsoleId(selectedTid)) return;
    if (selectedState?.kind === "stopped" && !autoStarted.current.has(selectedTid)) {
      autoStarted.current.add(selectedTid);
      L.actions.start(app.id, selectedTid);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, app?.id, selectedTid, selectedState?.kind]);

  // guard: a console whose shell ends by itself (exit, logout, Ctrl+D) is never left dead (BRS 7.10)
  useEffect(() => {
    for (const [appId, list] of Object.entries(L.consoles)) {
      list.forEach((c, i) => {
        const next = L.stateOf(c.id).kind;
        const prev = prevKinds.current[c.id];
        prevKinds.current[c.id] = next;
        if (prev === next) return;
        const action = consoleExitAction(prev, next, {
          primary: i === 0,
          msSinceAutoRestart: Date.now() - (lastAutoRestart.current[c.id] ?? 0),
        });
        if (action === "restart") {
          lastAutoRestart.current[c.id] = Date.now();
          setConsoleNotice((n) => ({ ...n, [appId]: `${consoleTitle(c)}: the shell ended, so a fresh one was started.` }));
          window.setTimeout(() => setConsoleNotice((n) => ({ ...n, [appId]: "" })), 8000);
          window.setTimeout(() => L.actions.start(appId, c.id), 250);
        } else if (action === "remove") {
          L.closeConsole(appId, c.id);
        }
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [L.states, L.consoles]);

  // Split the open editors by owner once per change: the workspace strips read byWorkspace and the
  // global view reads unowned, so an editor can only ever appear in one strip (R3, R4, A2).
  const ownership = useMemo(() => partitionTabs(editor.tabs, apps ?? []), [editor.tabs, apps]);
  // The ids of every open tab per workspace, so the session recency lists keep only open tabs
  // and drop workspaces that no longer exist (R6).
  const openByWorkspace = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const a of apps ?? []) {
      const ids = a.terminals
        .filter((t) => terminalPlacement(t) === "tab")
        .map((t) => t.id);
      if (!L.consoleRemoved[a.id]) ids.push(consoleId(a.id));
      for (const t of ownership.byWorkspace[a.id] ?? []) ids.push(t.id);
      if (!browserClosedIds[a.id]) ids.push(browserTabId(a.id));
      if (gitTabs.stateOf(a.id).open) ids.push(gitTabs.tabId(a.id));
      if (qualityTabs.isOpen(a.id)) ids.push(qualityTabId(a.id));
      map[a.id] = ids;
    }
    return map;
  }, [apps, L.consoleRemoved, ownership, browserClosedIds, gitTabs, qualityTabs]);
  useEffect(() => {
    setTabRecency((prev) => pruneRecencies(prev, openByWorkspace));
  }, [openByWorkspace]);
  const workspaceEditors = app ? editorsOf(ownership, app.id) : [];

  // What still needs restoring once configuration is loaded, worked out once per render so the
  // loading gate and the restore effect agree on whether the editor's open list must be awaited.
  const restoreState = (() => {
    if (sessionRestoredRef.current || !workspacesLoaded || !apps) return null;
    const savedWorkspaceId = savedSession.workspaceId;
    const workspaceId = resolveWorkspaceId(apps, savedWorkspaceId);
    if (workspaceId !== null && L.selectedAppId !== workspaceId) return null;
    const workspace = workspaceId ? apps.find((a) => a.id === workspaceId) : undefined;
    const savedTabId = workspaceId ? (savedSession.tabs[workspaceId] ?? null) : null;
    const needsEditor = sessionRestoreNeedsEditor({
      savedView: savedSession.view,
      apps,
      savedWorkspaceId,
      workspaceId,
      savedTabId,
      terminalIds: workspace?.terminals.map((t) => t.id),
    });
    return {
      savedWorkspaceId,
      workspace,
      savedTabId,
      needsEditor,
    };
  })();
  // Keep Home from painting while a remembered editor view or editor-owned tab waits for the
  // editor's open-file list to validate it (R2).
  const restoreWaitingOnEditor = restoreState !== null && restoreState.needsEditor && !editor.ready;

  // Apply one workspace's selected tab, shared by tab clicks and session restoration so both paths
  // stay one transition (R1, R3).
  const selectGitTabNow = (workspaceId: string, tabView?: GitTabView) => {
    browserSessions.clearBrowserTab(workspaceId);
    clearEditorSelection(workspaceId);
    L.selectTerminal(workspaceId, "");
    qualityTabs.clear(workspaceId);
    gitTabs.open(workspaceId, tabView);
    touchTab(workspaceId, gitTabs.tabId(workspaceId));
  };

  const selectQualityTabNow = (workspaceId: string) => {
    browserSessions.clearBrowserTab(workspaceId);
    clearEditorSelection(workspaceId);
    L.selectTerminal(workspaceId, "");
    gitTabs.clear(workspaceId);
    qualityTabs.open(workspaceId);
    touchTab(workspaceId, qualityTabId(workspaceId));
  };

  const applyWorkspaceTabSelection = (
    workspaceId: string,
    tabId: string | null,
    editorTabIds: readonly string[],
    touch = true,
  ) => {
    if (!tabId) {
      clearToolTabs(workspaceId);
      browserSessions.clearBrowserTab(workspaceId);
      clearEditorSelection(workspaceId);
      L.selectTerminal(workspaceId, "");
      return;
    }
    if (isGitTabId(tabId)) {
      selectGitTabNow(workspaceId);
      return;
    }
    if (isQualityTabId(tabId)) {
      selectQualityTabNow(workspaceId);
      return;
    }
    if (touch) touchTab(workspaceId, tabId);
    clearToolTabs(workspaceId);
    if (isBrowserTabId(tabId)) {
      browserSessions.selectBrowserTab(workspaceId);
      return;
    }
    browserSessions.clearBrowserTab(workspaceId);
    if (editorTabIds.includes(tabId)) {
      setEditorSelection((m) => ({ ...m, [workspaceId]: tabId }));
      editor.select(tabId);
    } else {
      clearEditorSelection(workspaceId);
      if (tabId === consoleId(workspaceId)) L.openConsoleTab(workspaceId);
      else L.selectTerminal(workspaceId, tabId);
    }
  };

  // Restore the remembered workspace view and its selected tab once configuration is loaded and,
  // when an editor view or editor-owned tab needs validating, the editor's open list is ready.
  // A layout effect keeps Home from painting before the restored view; nothing is written here.
  useLayoutEffect(() => {
    if (sessionRestoredRef.current || restoreState === null || !apps) return;
    const { savedWorkspaceId, workspace, savedTabId } = restoreState;
    if (restoreState.needsEditor && !editor.ready) return;
    const resolvedView = resolveSessionView({
      savedView: savedSession.view,
      apps,
      savedWorkspaceId,
      hasUnownedEditorTab: ownership.unowned.length > 0,
    });
    sessionRestoredRef.current = true;
    baselineViewRef.current = resolvedView;
    if (resolvedView === "app" && workspace) {
      const ownedEditorIds = editorsOf(ownership, workspace.id).map((t) => t.id);
      const fabIds = workspace.terminals
        .filter((t) => terminalPlacement(t) === "fab")
        .map((t) => t.id);
      const restoredTab = resolveWorkspaceTab(savedTabId, {
        workspaceId: workspace.id,
        terminalIds: workspace.terminals.map((t) => t.id),
        hiddenTerminalIds: fabIds,
        editorTabIds: ownedEditorIds,
      });
      if (restoredTab !== null) applyWorkspaceTabSelection(workspace.id, restoredTab, ownedEditorIds);
      lastTabRef.current[workspace.id] = restoredTab;
    }
    setView(resolvedView);
    setSessionRestored(true);
  }, [
    workspacesLoaded,
    apps,
    ownership,
    editor.ready,
    L,
    gitTabs,
    browserSessions,
    editor,
    restoreState,
  ]);

  // Write only a deliberate view change after restoration; a fresh default mount and restoration
  // itself never write (R2).
  useEffect(() => {
    if (!sessionRestored) return;
    if (view === baselineViewRef.current) return;
    baselineViewRef.current = view;
    writeSessionView(view);
  }, [sessionRestored, view]);
  // The workspace's Browser tab is in front when it is open and that workspace's selected tab (R1, R5).
  const browserTabActive = view === "app" && !!app && browserTabOpen && browserSessions.isBrowserTab(app.id);
  // The one selected tab of the workspace on screen (R1): the Browser tab, else a still-open editor
  // tab, else the Console group when a Console instance is selected, else the selected terminal.
  const workspaceTabId = app
    ? gitTabSelected
      ? gitTabs.tabId(app.id)
      : qualityTabSelected
        ? qualityTabId(app.id)
        : browserTabActive
        ? browserTabId(app.id)
        : selectedWorkspaceTab({
            editorId: editorSelection[app.id] ?? null,
            editorIds: workspaceEditors.map((t) => t.id),
            consoleTabId: L.consoleRemoved[app.id] ? undefined : consoleId(app.id),
            selectedTerminalId: L.selectedTerminalId,
          })
    : null;
  const onWorkspaceEditor = !!workspaceTabId && workspaceEditors.some((t) => t.id === workspaceTabId);
  // Persist the selected tab of the workspace on screen whenever it changes after restoration,
  // keeping each workspace's entry from the saved map and updating only the current one (R3, A1).
  useEffect(() => {
    if (!sessionRestored) return;
    if (view !== "app" || !app || !workspaceTabId) return;
    if (lastTabRef.current[app.id] === workspaceTabId) return;
    const next = withWorkspaceTab(storedTabsRef.current, app.id, workspaceTabId);
    if (next === storedTabsRef.current) return;
    lastTabRef.current[app.id] = workspaceTabId;
    storedTabsRef.current = next;
    writeSessionTabs(next);
  }, [sessionRestored, view, app, workspaceTabId]);
  // Switch motion (R6, R7, R8): live config flags and OS preference choose whether a workspace or
  // tab switch animates; the update always runs synchronously inside the transition callback.
  const currentViewKey = view === "app" && app ? workspaceViewKey(app.id) : view;
  const {
    viewRef,
    tabContentRef,
    runSwitch,
    runWorkspace,
    runTab,
  } = useSwitchMotion({
    viewKey: currentViewKey,
    tabId: view === "app" && app ? workspaceTabId : null,
    workspaceSwitchAnimation: L.config?.workspaceSwitchAnimation !== false,
    tabSwitchAnimation: L.config?.tabSwitchAnimation !== false,
  });
  // Workspace switch loading indication (R5, A3, A4). A switch begins when the displayed workspace
  // changes; the target's active tab is snapshotted then, while openedTerminalIds is still the
  // pre-switch list, so a terminal that mounts during the switch cannot look already mounted.
  const switchTabInput: { tabId: string | null; kind: Exclude<SwitchTabKind, "none"> } = (() => {
    if (!workspaceTabId) return { tabId: null, kind: "other" };
    if (onWorkspaceEditor) return { tabId: workspaceTabId, kind: "editor" };
    if (isConsoleId(workspaceTabId)) {
      return selectedTid && isConsoleId(selectedTid)
        ? { tabId: selectedTid, kind: "console" }
        : { tabId: null, kind: "other" };
    }
    if (isGitTabId(workspaceTabId) || isQualityTabId(workspaceTabId) || isBrowserTabId(workspaceTabId)) {
      return { tabId: workspaceTabId, kind: "other" };
    }
    return { tabId: workspaceTabId, kind: "terminal" };
  })();
  const switchTabInputRef = useRef(switchTabInput);
  switchTabInputRef.current = switchTabInput;
  const displayedWorkspaceId = view === "app" && app ? app.id : null;
  const switchWorkspaceRef = useRef<string | null>(null);
  const switchCounterRef = useRef(0);
  // Readiness signals can arrive while the target workspace mounts in the same commit that starts
  // the switch, before this component's switch effect runs (a stopped terminal's banner). Keep
  // them until the snapshot is created, and drop them when leaving the workspace view.
  const observedSignalsRef = useRef({
    firstOutput: new Set<string>(),
    banner: new Set<string>(),
  });
  const [workspaceSwitch, setWorkspaceSwitch] = useState<{
    id: string;
    workspaceId: string;
    snapshot: ActiveTabSnapshot;
    firstOutputIds: Set<string>;
    bannerShownIds: Set<string>;
  } | null>(null);
  useEffect(() => {
    if (displayedWorkspaceId === null) {
      switchWorkspaceRef.current = null;
      observedSignalsRef.current.firstOutput.clear();
      observedSignalsRef.current.banner.clear();
      setWorkspaceSwitch((cur) => (cur === null ? cur : null));
      return;
    }
    if (switchWorkspaceRef.current === displayedWorkspaceId) return;
    // A terminal is already mounted only while the workspace view (not Home or the global
    // editor) is on screen; leaving those views unmounts the hosts, so coming from Home waits
    // for the host to mount and signal readiness (A4, R5).
    const fromWorkspace = switchWorkspaceRef.current !== null;
    switchWorkspaceRef.current = displayedWorkspaceId;
    const snapshot = snapshotActiveTab({
      ...switchTabInputRef.current,
      stateOf: L.stateOf,
      openedTerminalIds: fromWorkspace ? L.openedTerminalIds : [],
    });
    switchCounterRef.current += 1;
    setWorkspaceSwitch({
      id: `${displayedWorkspaceId}#${switchCounterRef.current}`,
      workspaceId: displayedWorkspaceId,
      snapshot,
      firstOutputIds: new Set(observedSignalsRef.current.firstOutput),
      bannerShownIds: new Set(observedSignalsRef.current.banner),
    });
    // Only a change of displayed workspace begins a new switch; the snapshot reads current values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayedWorkspaceId]);
  const activeSwitch =
    workspaceSwitch && workspaceSwitch.workspaceId === displayedWorkspaceId ? workspaceSwitch : null;
  const switchEditorLoaded =
    !!activeSwitch &&
    activeSwitch.snapshot.kind === "editor" &&
    editor.activeId === activeSwitch.snapshot.id &&
    !!editor.active?.loaded;
  const switchReady =
    !activeSwitch ||
    isActiveTabReady(activeSwitch.snapshot, {
      activeEditorLoaded: switchEditorLoaded,
      firstOutputIds: activeSwitch.firstOutputIds,
      bannerShownIds: activeSwitch.bannerShownIds,
    });
  const switchLoading = useWorkspaceSwitchLoader({
    switchId: activeSwitch?.id ?? null,
    ready: switchReady,
  });
  useEffect(() => {
    if (!activeSwitch || !switchReady) return;
    setWorkspaceSwitch(null);
  }, [activeSwitch, switchReady]);
  // The combined exit prompt: the core's close counts plus the live unsaved editor tabs
  // (R10, A2). Once every unsaved file is saved or left unsaved, exit through quit_app.
  const [quitLeaveIds, setQuitLeaveIds] = useState<string[]>([]);
  const [quitDealt, setQuitDealt] = useState(false);
  const [quitSavingId, setQuitSavingId] = useState<string | null>(null);
  const quitExiting = useRef(false);
  const quitSaving = useRef(false);
  const quitRequest = L.closeRequest;
  const quitDirtyTabs = editor.tabs.filter((t) => t.dirty);
  const quitPending = quitDirtyTabs.filter((t) => !quitLeaveIds.includes(t.id));
  const quitCombined =
    quitRequest !== null && (quitRequest.unsaved > 0 || quitDirtyTabs.length > 0 || quitLeaveIds.length > 0);
  const quitPromptOpen =
    quitRequest !== null && editor.ready && (quitRequest.running > 0 || quitRequest.unsaved > 0 || quitDirtyTabs.length > 0);
  const quitAutoExit =
    quitRequest !== null &&
    editor.ready &&
    ((!quitDealt && quitRequest.running === 0 && quitRequest.unsaved === 0 && quitDirtyTabs.length === 0) ||
      (quitPending.length === 0 && (quitCombined || quitDealt)));
  const quitShow = quitPromptOpen && !quitAutoExit;
  const saveQuitFile = (id: string) => {
    if (quitSaving.current) return;
    quitSaving.current = true;
    setQuitSavingId(id);
    void (async () => {
      let ok = false;
      try {
        ok = await editor.save(id);
      } catch {
        ok = false;
      } finally {
        quitSaving.current = false;
        setQuitSavingId(null);
      }
      if (ok) setQuitDealt(true);
    })();
  };
  const leaveQuitFile = (id: string) => {
    setQuitLeaveIds((ids) => (ids.includes(id) ? ids : [...ids, id]));
    setQuitDealt(true);
  };
  useEffect(() => {
    if (L.closeRequest === null) {
      quitExiting.current = false;
      quitSaving.current = false;
      setQuitLeaveIds((ids) => (ids.length === 0 ? ids : []));
      setQuitDealt((v) => (v ? false : v));
      setQuitSavingId((v) => (v === null ? v : null));
      return;
    }
    if (!editor.ready || quitExiting.current || !quitAutoExit) return;
    quitExiting.current = true;
    const running = L.closeRequest.running;
    void (async () => {
      await editor.flushPending();
      await L.answerClose(running > 0);
    })();
  }, [L.closeRequest, L.answerClose, editor.ready, editor.flushPending, quitAutoExit]);
  // A native child webview paints above the HTML, so any app overlay must hide it while it is up:
  // a dialog, the palette, a finder, the git drawer, zen or a confirmation (A4). Hiding is not an
  // offload; the live page keeps running underneath and reappears unchanged when the overlay closes.
  const browserObscured =
    paletteOpen ||
    chooserOpen ||
    editor.extensionPrompt !== null ||
    finderSurface !== null ||
    finderOpen ||
    gitTabActive ||
    zen ||
    editing !== null ||
    help ||
    settings !== null ||
    updateOpen ||
    gitDialogs.dialog !== null ||
    pendingSave !== null ||
    pendingDelete !== null ||
    pendingCloseConsole !== null ||
    pendingSwitch !== null ||
    L.restoreAppIds.length > 0 ||
    L.closeRequest !== null;
  // The editor actions the workspace strip shows instead of Start/Stop/Restart while a file tab is
  // in front (R11): Save and Save as always, Raw/Preview only for a previewable, editable file.
  const activeEditorTab = onWorkspaceEditor ? (workspaceEditors.find((t) => t.id === workspaceTabId) ?? null) : null;
  const activeEditorBinary = activeEditorTab ? isBinaryPreview(activeEditorTab.title) : false;
  const activeEditorPreview = activeEditorTab ? previewKind(activeEditorTab.title) : null;
  const activeEditorMode = activeEditorTab ? (editorModes[activeEditorTab.id] ?? "raw") : "raw";
  const setEditorMode = (id: string, mode: "raw" | "preview") => setEditorModes((prev) => ({ ...prev, [id]: mode }));
  const editorActions = activeEditorTab ? (
    <>
      <button onClick={() => saveEditorAndCheck(activeEditorTab.id)} disabled={activeEditorBinary} title="Save (Ctrl+S)">
        Save
      </button>
      <button
        onClick={() => saveEditorAndCheck(activeEditorTab.id, true)}
        disabled={activeEditorBinary}
        title="Save as (Ctrl+Shift+S)"
      >
        Save as…
      </button>
      {activeEditorPreview && !activeEditorBinary && (
        <>
          <button aria-pressed={activeEditorMode === "raw"} onClick={() => setEditorMode(activeEditorTab.id, "raw")}>
            Raw
          </button>
          <button aria-pressed={activeEditorMode === "preview"} onClick={() => setEditorMode(activeEditorTab.id, "preview")}>
            Preview
          </button>
        </>
      )}
    </>
  ) : null;
  // The one editor stage (R6) is in front when the workspace shows an editor tab, or when the
  // global view has an unowned file to show; otherwise it stays mounted but hidden so the same
  // instance and its per-document state survive a switch to a terminal, Home or the empty state.
  // Its shortcuts stay live whenever the editor view is in front (even empty), so Ctrl+O still
  // opens a file there, while a focused terminal keeps its own keys.
  const stageVisible =
    ((view === "editor" && ownership.unowned.length > 0) || (view === "app" && onWorkspaceEditor)) &&
    !browserTabActive;
  const stageActive = view === "editor" || (view === "app" && onWorkspaceEditor);
  const hasDocs = editor.tabs.length > 0;
  // A failed open is shown in the workspace only when the file belongs to that workspace and the
  // error on screen is still that failure's message, never for an unrelated editor error (REV-3).
  const workspaceOpenFailed =
    !!failedOpen &&
    !!editor.error &&
    editor.error === failedOpen.message &&
    ownerOf(failedOpen.path, apps ?? [])?.id === app?.id;
  // A save that failed on this workspace's file tab is shown here too (R11); it is tracked by the
  // document that failed, so an unrelated editor error is never claimed by the workspace (REV-1).
  // The tab keeps its unsaved mark because the editor only clears it after a successful save.
  const failedSave = editor.saveError;
  const workspaceSaveFailed =
    failedSave && workspaceEditors.some((t) => t.id === failedSave.id) ? failedSave.message : null;
  const workspaceError = workspaceOpenFailed ? editor.error : workspaceSaveFailed;
  const selectDoc = editor.select;
  const activeDocId = editor.activeId;
  // Coming back to a workspace whose editor tab is selected shows that file, whichever document
  // the editor happened to have in front (R1, R4). Only while the workspace view is on screen:
  // the global view has its own selection effect, and letting both write editor.activeId makes them
  // disagree and loop forever (SEC-1).
  useEffect(() => {
    if (view === "app" && onWorkspaceEditor && workspaceTabId && activeDocId !== workspaceTabId) selectDoc(workspaceTabId);
  }, [view, onWorkspaceEditor, workspaceTabId, activeDocId, selectDoc]);

  // The owner of each open editor, so a tab that changes owner can carry its workspace's
  // remembered selection with it (R14). The partition is already derived, so this only reads it.
  const ownerById = useMemo(() => {
    const by = new Map<string, string | null>();
    for (const [workspaceId, tabs] of Object.entries(ownership.byWorkspace)) {
      for (const tab of tabs) by.set(tab.id, workspaceId);
    }
    for (const tab of ownership.unowned) by.set(tab.id, null);
    return by;
  }, [ownership]);
  const lastOwnerById = useRef<Map<string, string | null> | null>(null);
  // The selection a tab carries to its new owner, so opening that workspace shows it at once (R14)
  // instead of the calm-start terminal, which still applies to a normal visit.
  const selectionTransfer = useRef<{ workspaceId: string; id: string } | null>(null);
  const selectionRef = useRef(editorSelection);
  selectionRef.current = editorSelection;
  // The visible document, so a tab that was in front of the global strip counts as selected too
  // when it changes owner (REV-2, R14); the global strip has no entry in editorSelection.
  const activeIdRef = useRef(editor.activeId);
  activeIdRef.current = editor.activeId;
  useEffect(() => {
    if (!workspacesLoaded) return;
    const previous = lastOwnerById.current;
    lastOwnerById.current = ownerById;
    if (!previous) return;
    const moved: { id: string; to: string | null }[] = [];
    for (const [id, to] of ownerById) {
      if (previous.has(id) && previous.get(id) !== to) moved.push({ id, to });
    }
    if (moved.length === 0) return;
    const carried = moved.find(
      (m) => m.to && Object.entries(selectionRef.current).some(([workspaceId, id]) => id === m.id && workspaceId !== m.to),
    );
    if (carried?.to) selectionTransfer.current = { workspaceId: carried.to, id: carried.id };
    // The tab that was selected in the old workspace becomes the selected tab in the new owner's
    // strip; a stale selection under a workspace that no longer owns it is cleared (R14).
    // Only a tab that really was selected — the remembered tab of its old workspace, or the global
    // strip's visible tab — may take the selection in its new owner, so several tabs moving at once
    // never let the last one win and switch the editor away from the one in front (REV-2, R14).
    const selectedMoved = moved.filter((m) => {
      const from = previous.get(m.id) ?? null;
      return from === null ? activeIdRef.current === m.id : selectionRef.current[from] === m.id;
    });
    setEditorSelection((sel) => {
      let changed = false;
      const next = { ...sel };
      for (const [workspaceId, id] of Object.entries(next)) {
        if (moved.some((m) => m.id === id && m.to !== workspaceId)) {
          delete next[workspaceId];
          changed = true;
        }
      }
      for (const m of selectedMoved) {
        if (m.to) {
          next[m.to] = m.id;
          changed = true;
        }
      }
      return changed ? next : sel;
    });
  }, [ownerById, workspacesLoaded]);

  // One explorer per workspace, built through a stable renderer only when that row is first
  // expanded (R3). The existing workspace branch of explorerRoot decides each row's folder, so a
  // row can only ever be rooted at its own workspace's root, and the workspace name is its context
  // (R2). The "Open terminal here" handler is defined after the loading guard, so the renderer
  // calls the latest one through a ref.
  const openTerminalHereRef = useRef<(folder: string, workspaceId: string) => void>(() => {});
  const openTerminalHereStable = useCallback(
    (folder: string, workspaceId: string) => openTerminalHereRef.current(folder, workspaceId),
    [],
  );
  const renderWorkspaceExplorer = useCallback(
    (workspaceId: string, active: boolean) => {
      const workspace = (apps ?? []).find((a) => a.id === workspaceId);
      if (!workspace) return null;
      const root = explorerRoot({ view: "app", workspaces: apps ?? [], selectedWorkspaceId: workspaceId, activePath: null });
      return (
        <ExplorerPanel
          root={root.root}
          source={root.source}
          context={workspace.name}
          workspaces={apps ?? []}
          active={active}
          resetKey={`workspace|${workspaceId}|${root.root ?? ""}`}
          onOpenFile={editor.openPath}
          editor={editorBridge}
          onOpenTerminalHere={openTerminalHereStable}
        />
      );
    },
    [apps, editor.openPath, editorBridge, openTerminalHereStable],
  );

  // The Home row follows the editor's front tab only while the editor view is active (R6, R7).
  // The global view's visible tab is the unowned one, so an owned file that merely happens to be
  // active never becomes the Home row's folder.
  const homeFrontTabId = view === "editor" ? globalActiveTab(ownership.unowned, editor.activeId) : null;
  const homeFrontPath = homeFrontTabId ? (editor.tabs.find((t) => t.id === homeFrontTabId)?.path ?? null) : null;
  const homeRoot = useMemo(
    () => homeRowRoot({ view, workspaces: apps ?? [], activePath: homeFrontPath, homeFolder }),
    [view, apps, homeFrontPath, homeFolder],
  );
  // The Home panel is built only while its row is open (A2); context is always "Home".
  const renderHomeExplorer = useCallback(
    (active: boolean) => (
      <ExplorerPanel
        root={homeRoot.root}
        source={homeRoot.source}
        context="Home"
        workspaces={apps ?? []}
        active={active}
        resetKey={`home|${homeRoot.root ?? ""}`}
        onOpenFile={editor.openPath}
        editor={editorBridge}
        onOpenTerminalHere={openTerminalHereStable}
      />
    ),
    [homeRoot, apps, editor.openPath, editorBridge, openTerminalHereStable],
  );

  if (!L.loaded || !L.config || !apps || restoreWaitingOnEditor) {
    return <div className={styles.loading}>{L.error ? L.error : "Loading…"}</div>;
  }
  const { config } = L;
  const runningIds = apps.flatMap((a) => a.terminals.filter((t) => canStop(L.stateOf(t.id))).map((t) => t.id));
  const consoleIdsOf = (appId: string) => (L.consoles[appId] ?? []).map((c) => c.id);
  const appConsoles = app ? (L.consoles[app.id] ?? []) : [];
  const onConsole = !!selectedTid && isConsoleId(selectedTid);
  const consoleAgg: TermState = appConsoles.some((c) => isUp(L.stateOf(c.id))) ? { kind: "running" } : { kind: "stopped" };
  const shellChoices = shells.map((s) => ({ id: s.id, name: s.name }));

  const visibleTerminalIds = app
    ? app.terminals
        .filter((t) => terminalPlacement(t) === "tab")
        .map((t) => t.id)
    : [];
  const consoleOpen = !!app && !L.consoleRemoved[app.id];
  const consoleTabIdNow = app && consoleOpen ? consoleId(app.id) : undefined;
  // A workspace with no selectable terminal tab shows the existing empty state with Reopen Console
  // instead of a blank main area: either every tab is closed (R1/R7) or all its terminals are in
  // the FAB with no active Console or other tab (R15). The zero-terminal state below wins first.
  const noTabsOpen =
    !!app &&
    app.terminals.length > 0 &&
    visibleTerminalIds.length === 0 &&
    (!consoleTabIdNow || (!onConsole && workspaceTabId === null)) &&
    workspaceEditors.length === 0 &&
    !gitTabOpen &&
    !qualityTabOpen;
  const openTabIds = app
    ? [
        ...visibleTerminalIds,
        ...(consoleTabIdNow ? [consoleTabIdNow] : []),
        ...workspaceEditors.map((t) => t.id),
        ...(browserTabOpen ? [browserTabId(app.id)] : []),
        ...(gitTabOpen ? [gitTabs.tabId(app.id)] : []),
        ...(qualityTabOpen ? [qualityTabId(app.id)] : []),
      ]
    : [];
  const workspaceOrder = app ? orderTabs(openTabIds, tabRecency[app.id] ?? []) : [];
  const closableTabOrder = workspaceOrder;

  const tabKindForId = (id: string): WorkspaceTabActionKind => {
    if (isConsoleId(id)) return "console";
    if (isBrowserTabId(id)) return "browser";
    if (isGitTabId(id)) return "git";
    if (isQualityTabId(id)) return "quality";
    if (workspaceEditors.some((t) => t.id === id)) return "editor";
    return "terminal";
  };
  const menuTargetFor = (id: string): TabMenuTarget => ({ kind: tabKindForId(id) ?? "", id });

  const applySelectWorkspaceTab = (tabId: string | null, touch = true) => {
    if (!app) return;
    applyWorkspaceTabSelection(app.id, tabId, workspaceEditors.map((t) => t.id), touch);
  };

  const selectWorkspaceTab = (tabId: string | null, touch = true) => {
    if (!app) return;
    runTab(tabId, () => applySelectWorkspaceTab(tabId, touch));
  };

  /**
   * Show and select one terminal in its workspace, switching workspace if needed (R2); shared by
   * restore, sidebar and chooser so all keep the same workspace-terminal selection transition.
   */
  const showWorkspaceTerminalNow = (workspaceId: string, terminalId: string, touchWorkspace = true) => {
    runSwitch({ viewKey: workspaceViewKey(workspaceId), tabId: terminalId }, () => {
      applyWorkspaceTabSelection(workspaceId, terminalId, []);
      if (touchWorkspace) L.touchWorkspace(workspaceId);
      setView("app");
    });
  };

  /**
   * Show and select one terminal in its workspace, switching workspace if needed (R2); shared by
   * restore, sidebar, chooser and zen so all keep the same workspace-terminal selection transition.
   * A terminal placed in the FAB is first restored to Show In Tab and saved, so choosing it from the
   * sidebar or zen taskbar shows that terminal instead of silently selecting a different one (R2).
   */
  const showWorkspaceTerminal = (workspaceId: string, terminalId: string, touchWorkspace = true) => {
    const target = apps
      ?.find((a) => a.id === workspaceId)
      ?.terminals.find((t) => t.id === terminalId);
    if (target && terminalPlacement(target) === "fab") {
      void placement.restoreToTab(workspaceId, terminalId, () =>
        showWorkspaceTerminalNow(workspaceId, terminalId, touchWorkspace),
      );
      return;
    }
    showWorkspaceTerminalNow(workspaceId, terminalId, touchWorkspace);
  };

  /**
   * Apply selection/navigation only after a placement save succeeded (R1, R2, R4): moved-to-FAB
   * terminals advance selection with selectionAfterClose (never selecting a FAB terminal), and a
   * restored terminal is shown and selected.
   */
  const applyPlacementSave = (
    result: PlacementSaveResult,
    before: { workspaceId: string; tabOrder: readonly string[]; selectedTabId: string | null },
  ) => {
    const restored = result.changes.filter((change) => change.to === "tab");
    if (restored.length > 0) {
      const target = restored[0];
      if (target) showWorkspaceTerminalNow(target.workspaceId, target.terminalId);
      return;
    }
    const moved = result.changes
      .filter((change) => change.workspaceId === before.workspaceId && change.to === "fab")
      .map((change) => change.terminalId);
    if (before.selectedTabId !== null && moved.includes(before.selectedTabId)) {
      const next = selectionAfterClose(before.tabOrder, before.selectedTabId, moved);
      if (next !== before.selectedTabId) selectWorkspaceTab(next, false);
    }
  };

  /** Restore a FAB terminal to Show In Tab from the FAB or footer menu (R2). */
  const restoreBackgroundTerminal = (workspaceId: string, terminalId: string) => {
    void placement.restoreToTab(workspaceId, terminalId, (result) =>
      applyPlacementSave(result, {
        workspaceId,
        tabOrder: closableTabOrder,
        selectedTabId: workspaceTabId,
      }),
    );
  };

  const reopenConsole = () => {
    if (!app) return;
    const workspaceId = app.id;
    runTab(consoleId(workspaceId), () => {
      clearToolTabs(workspaceId);
      browserSessions.clearBrowserTab(workspaceId);
      clearEditorSelection(workspaceId);
      L.reopenConsoleTab(workspaceId);
      touchTab(workspaceId, consoleId(workspaceId));
    });
  };

  const closeWorkspaceTabs = (targets: readonly TabMenuTarget[]) => {
    if (!app) return;
    const workspaceId = app.id;
    const resolved = targets.map((target) => ({
      id: target.id,
      kind: target.kind || tabKindForId(target.id),
    }));
    const closingIds = resolved.map((target) => target.id);
    const terminalIds = resolved
      .filter((target) => target.kind === "terminal")
      .map((target) => target.id);
    const selectedClosed = workspaceTabId !== null && closingIds.includes(workspaceTabId);
    const selectedTerminal = workspaceTabId !== null && terminalIds.includes(workspaceTabId);
    const nextSelection = selectedClosed
      ? selectionAfterClose(closableTabOrder, workspaceTabId, closingIds)
      : undefined;
    for (const target of resolved) {
      if (target.kind === "terminal") continue;
      if (target.kind === "console") L.removeConsoleTab(workspaceId);
      else if (target.kind === "editor") {
        if (editorSelection[workspaceId] === target.id) clearEditorSelection(workspaceId);
        void editor.close(target.id);
      } else if (target.kind === "browser") {
        browserSessions.clearBrowserTab(workspaceId);
        setBrowserClosedIds((m) => (m[workspaceId] ? m : { ...m, [workspaceId]: true }));
      } else if (target.kind === "git") gitTabs.close(workspaceId);
      else if (target.kind === "quality") qualityTabs.close(workspaceId);
    }
    const applySelection = () => {
      if (nextSelection !== undefined && nextSelection !== workspaceTabId) {
        selectWorkspaceTab(nextSelection, false);
      }
    };
    if (terminalIds.length > 0) {
      // Closing a terminal tab sends it to background/FAB with one workspace save (R7, A2); a
      // selected terminal's replacement is chosen only after that save succeeds.
      void placement.moveManyToFab(workspaceId, terminalIds, () => {
        if (selectedTerminal) applySelection();
      });
    }
    if (!selectedTerminal) applySelection();
  };

  const tabNameFor = (target: TabMenuTarget): string => {
    if (target.kind === "console") return ">_ Console";
    if (target.kind === "browser") return BROWSER_TAB_LABEL;
    if (target.kind === "git") return GIT_TAB_LABEL;
    if (target.kind === "quality") return QUALITY_TAB_LABEL;
    if (target.kind === "editor")
      return (
        editor.tabs.find((t) => t.id === target.id)?.title ??
        workspaceEditors.find((t) => t.id === target.id)?.title ??
        ""
      );
    return app?.terminals.find((t) => t.id === target.id)?.name ?? "";
  };

  const editorInfoFor = (id: string): TabEditorInfo | null => {
    const tab = editor.tabs.find((t) => t.id === id);
    if (!tab) return null;
    const binary = isBinaryPreview(tab.title);
    return {
      title: tab.title,
      path: tab.path,
      dirty: tab.dirty,
      binary,
      previewable: previewKind(tab.title) !== null && !binary,
      mode: editorModes[id] ?? "raw",
    };
  };

  const menuContext: TabMenuContext = {
    tabs: closableTabOrder,
    consolePresent: consoleOpen,
    nameOf: (target) => tabNameFor(target),
    terminalState: (id) => L.stateOf(id),
    editorInfo: (id) => editorInfoFor(id),
    actions: {
      copyTabName: (target) => void copyText(tabNameFor(target)),
      refreshTab: (target) => {
        if (!app) return;
        void refreshTab(target, {
          workspaceId: app.id,
          git,
          gitView: gitTabState.view,
          editor,
        });
      },
      closeTab: (target) => closeWorkspaceTabs([target]),
      closeOthers: (target) =>
        closeWorkspaceTabs(closableTabOrder.filter((id) => id !== target.id).map(menuTargetFor)),
      closeAll: () => closeWorkspaceTabs(closableTabOrder.map(menuTargetFor)),
      closeToLeft: (target) => {
        const at = closableTabOrder.indexOf(target.id);
        if (at <= 0) return;
        closeWorkspaceTabs(closableTabOrder.slice(0, at).map(menuTargetFor));
      },
      closeToRight: (target) => {
        const at = closableTabOrder.indexOf(target.id);
        if (at < 0) return;
        closeWorkspaceTabs(closableTabOrder.slice(at + 1).map(menuTargetFor));
      },
      reopenConsole,
      startTerminal: (id) => app && L.actions.start(app.id, id),
      stopTerminal: (id) => app && L.actions.stop(app.id, id),
      restartTerminal: (id) => app && L.actions.restart(app.id, id),
      moveToFab: (id) => {
        if (!app) return;
        const before = {
          workspaceId: app.id,
          tabOrder: closableTabOrder,
          selectedTabId: workspaceTabId,
        };
        void placement.moveToFab(app.id, id, (result) => applyPlacementSave(result, before));
      },
      newConsole: () => {
        if (app) L.addConsole(app.id, null);
      },
      saveEditor: (id) => saveEditorAndCheck(id),
      saveAsEditor: (id) => saveEditorAndCheck(id, true),
      setEditorMode: (id, mode) => {
        setEditorMode(id, mode);
        selectWorkspaceTab(id);
      },
      copyPath: (path) => void copyText(path),
      copyRelativePath: (path) => {
        if (!app) return;
        void copyText(relativePath(path, app.root) ?? path);
      },
      revealPath: (path) => {
        void explorerApi.reveal(path).catch(() => {});
      },
    },
  };

  const openAdd = () => setEditing({ app: newApp(), isNew: true });
  const openEdit = (a: AppDef) => setEditing({ app: a, isNew: false });
  // Shared workspace context-menu actions reuse the existing edit pane, reveal and delete
  // confirmation handlers for both the Home cards and the sidebar rows (R3).
  const editWorkspace = (id: string) => {
    const target = apps.find((a) => a.id === id);
    if (target) openEdit(target);
  };
  const revealWorkspace = (id: string) => {
    const target = apps.find((a) => a.id === id);
    if (target) void explorerApi.reveal(target.root).catch(() => {});
  };
  const confirmDeleteWorkspace = (id: string) => {
    const target = apps.find((a) => a.id === id);
    if (target) setPendingDelete(target);
  };
  // First output and status-banner signals for the active switch only, so unrelated terminals
  // never mark another switch's active tab ready (A3, R5).
  const noteFirstOutput = (terminalId: string) => {
    observedSignalsRef.current.firstOutput.add(terminalId);
    setWorkspaceSwitch((cur) => {
      if (!cur || cur.snapshot.id !== terminalId || cur.firstOutputIds.has(terminalId)) return cur;
      const firstOutputIds = new Set(cur.firstOutputIds);
      firstOutputIds.add(terminalId);
      return { ...cur, firstOutputIds };
    });
  };
  const noteBannerShown = (terminalId: string) => {
    observedSignalsRef.current.banner.add(terminalId);
    setWorkspaceSwitch((cur) => {
      if (!cur || cur.snapshot.id !== terminalId || cur.bannerShownIds.has(terminalId)) return cur;
      const bannerShownIds = new Set(cur.bannerShownIds);
      bannerShownIds.add(terminalId);
      return { ...cur, bannerShownIds };
    });
  };
  // The top-bar Git button and the footer branch both open or select the workspace's one Git tab.
  const openGitForApp = (workspaceId: string, tabView?: GitTabView) => {
    runSwitch({ viewKey: workspaceViewKey(workspaceId), tabId: gitTabs.tabId(workspaceId) }, () => {
      selectGitTabNow(workspaceId, tabView);
      setView("app");
    });
  };
  const openQualityForApp = (workspaceId: string) => {
    runSwitch({ viewKey: workspaceViewKey(workspaceId), tabId: qualityTabId(workspaceId) }, () => {
      selectQualityTabNow(workspaceId);
      setView("app");
    });
  };
  const applyOpenApp = (id: string, list: AppDef[] = apps ?? []) => {
    L.selectApp(id);
    L.touchWorkspace(id);
    clearToolTabs(id);
    // A calm start (R9): open on the app's first terminal, or no tab at all when it has no
    // terminals, so a console or drawer left open on an earlier visit is not reopened. A tab that
    // has just moved into this workspace keeps its carried selection instead (R14).
    const carried = selectionTransfer.current;
    if (carried && carried.workspaceId === id) {
      selectionTransfer.current = null;
      if (editor.tabs.some((t) => t.id === carried.id)) setEditorSelection((m) => ({ ...m, [id]: carried.id }));
      else clearEditorSelection(id);
    } else {
      clearEditorSelection(id);
    }
    const target = list.find((a) => a.id === id);
    const first = target?.terminals.find((t) => terminalPlacement(t) === "tab");
    L.selectTerminal(id, first?.id ?? "");
    setView("app");
  };
  const openApp = (id: string, list: AppDef[] = apps ?? []) => {
    runWorkspace(workspaceViewKey(id), () => applyOpenApp(id, list));
  };
  const openConsole = () => {
    if (!app) return;
    const workspaceId = app.id;
    runSwitch({ viewKey: workspaceViewKey(workspaceId), tabId: consoleId(workspaceId) }, () => {
      clearToolTabs(workspaceId);
      browserSessions.clearBrowserTab(workspaceId);
      clearEditorSelection(workspaceId);
      L.reopenConsoleTab(workspaceId);
      touchTab(workspaceId, consoleId(workspaceId));
      setView("app");
    });
  };
  // "Open terminal here" (R10): the menu names the folder's owning workspace, so the console is
  // created there even when another workspace's view is on screen, then it starts in the folder.
  const openTerminalHere = (folder: string, workspaceId: string) => {
    const owning = apps?.find((a) => a.id === workspaceId);
    if (!owning) return;
    const relative = relativePath(folder, owning.root);
    if (relative === null) return;
    runSwitch({ viewKey: workspaceViewKey(workspaceId), tabId: consoleId(workspaceId) }, () => {
      applyOpenApp(workspaceId);
      clearToolTabs(workspaceId);
      browserSessions.clearBrowserTab(workspaceId);
      L.addConsole(workspaceId, null, relative || null);
      touchTab(workspaceId, consoleId(workspaceId));
    });
  };
  openTerminalHereRef.current = openTerminalHere;

  /** Save a valid terminal generated from the chooser, then select and start it (R9, A3). */
  const createChooserTerminal = async (workspaceId: string, shellId: string) => {
    const workspace = apps?.find((a) => a.id === workspaceId);
    const shell = shells.find((s) => s.id === shellId);
    if (!workspace || !shell) return;
    const created = chooserTerminal(shell, workspace.terminals);
    const next = (apps ?? []).map((a) =>
      a.id === workspaceId ? { ...a, terminals: [...a.terminals, created] } : a,
    );
    // The saved workspace must pass core validation before the new terminal is started (A3).
    if (!(await L.saveWorkspaces(next))) return;
    showWorkspaceTerminal(workspaceId, created.id, false);
    L.actions.start(workspaceId, created.id);
  };

  /** Act on one choice from the new-tab chooser (R8, R9). */
  const chooseNewTab = (kind: NewTabKind, shellId?: string) => {
    setChooserOpen(false);
    if (!app) return;
    const workspaceId = app.id;
    if (kind === "terminal") {
      if (shellId) void createChooserTerminal(workspaceId, shellId);
    } else if (kind === "editor") {
      void editor.newDoc(workspaceId).then((id) => {
        if (!id) return;
        runSwitch({ viewKey: workspaceViewKey(workspaceId), tabId: id }, () => {
          clearToolTabs(workspaceId);
          browserSessions.clearBrowserTab(workspaceId);
          L.selectTerminal(workspaceId, "");
          setEditorSelection((m) => ({ ...m, [workspaceId]: id }));
          editor.select(id);
          touchTab(workspaceId, id);
          setView("app");
        });
      });
    } else if (kind === "console") {
      openConsole();
    } else if (kind === "browser") {
      runSwitch({ viewKey: workspaceViewKey(workspaceId), tabId: browserTabId(workspaceId) }, () => {
        setBrowserClosedIds((m) => {
          if (!(workspaceId in m)) return m;
          const next = { ...m };
          delete next[workspaceId];
          return next;
        });
        applySelectWorkspaceTab(browserTabId(workspaceId));
        setView("app");
      });
    } else if (kind === "git") {
      openGitForApp(workspaceId);
    } else if (kind === "quality") {
      openQualityForApp(workspaceId);
    }
  };

  const commit = async (next: AppDef[], afterSave?: (result: PlacementSaveResult) => void) => {
    if (await placement.commitWorkspaces(next, afterSave)) {
      setEditing(null);
      return true;
    }
    return false;
  };

  /** One step: pick a folder, detect terminals, save and open. */
  const quickAdd = async () => {
    const folder = await pickFolder();
    if (!folder) return;
    try {
      const found = await trackTask({ label: "Detecting terminals" }, () => api.detectWorkspace(folder));
      const fresh = newApp();
      const terminals = found.map((s) => suggestionToTerminal(s));
      terminals.forEach((t, i) => (t.name = uniqueName(t.name, terminals.slice(0, i).map((x) => x.name))));
      const created: AppDef = { ...fresh, name: nameFromPath(folder) || "Workspace", root: folder, terminals };
      if (await L.saveWorkspaces([...apps, created])) openApp(created.id);
    } catch (e) {
      alert(errorText(e));
    }
  };

  const handleSave = async (saved: AppDef) => {
    const exists = apps.some((a) => a.id === saved.id);
    const next = exists ? apps.map((a) => (a.id === saved.id ? saved : a)) : [...apps, saved];
    // terminals removed from a running app must be stopped first, after confirmation
    const before = apps.find((a) => a.id === saved.id);
    const removed = (before?.terminals ?? []).filter((t) => !saved.terminals.some((s) => s.id === t.id)).map((t) => t.id);
    const removedUp = removed.filter((id) => isUp(L.stateOf(id)));
    // Capture the pre-save tab order/selection; navigation runs only after the save succeeds (R1, R2, R4).
    const selectedHere = view === "app" && app?.id === saved.id;
    const placementBefore = {
      workspaceId: saved.id,
      tabOrder: closableTabOrder,
      selectedTabId: selectedHere ? workspaceTabId : null,
    };
    const afterPlacement = (result: PlacementSaveResult) =>
      applyPlacementSave(result, placementBefore);
    if (removedUp.length) setPendingSave({ apps: next, ids: removedUp, afterPlacement });
    else {
      await commit(next, afterPlacement);
      // A newly created app opens through the same calm reset as any other app visit (R9),
      // so it never inherits the previous app's expired drawer or expanded git tools.
      if (!exists) openApp(saved.id, next);
    }
  };

  const forgetSessionTab = (workspaceId: string) => {
    const next = withoutWorkspaceTab(storedTabsRef.current, workspaceId);
    if (next === storedTabsRef.current) return;
    storedTabsRef.current = next;
    delete lastTabRef.current[workspaceId];
    writeSessionTabs(next);
  };

  const handleDelete = async (a: AppDef) => {
    const ids = [...a.terminals.map((t) => t.id), ...consoleIdsOf(a.id)].filter((id) => isUp(L.stateOf(id)));
    if (ids.length) await L.stopAndWait(ids);
    setPendingDelete(null);
    // Deleting a workspace must not leave its browser record or a live page behind (A2).
    browserSessions.forgetWorkspace(a.id);
    setBrowserClosedIds((m) => {
      if (!(a.id in m)) return m;
      const next = { ...m };
      delete next[a.id];
      return next;
    });
    gitTabs.forget(a.id);
    qualityTabs.close(a.id);
    forgetSessionTab(a.id);
    await commit(apps.filter((x) => x.id !== a.id));
    runWorkspace("home", () => setView("home"));
  };

  /** Close a console: stop it first (asking if something is running in it). */
  const requestCloseConsole = (appId: string, id: string, title: string) => {
    if (isUp(L.stateOf(id))) setPendingCloseConsole({ appId, id, title });
    else L.closeConsole(appId, id);
  };

  /** Switching branch under running dev servers needs a warning first (BRS 7.7). */
  const requestSwitch = (branch: string) => {
    if (!app) return;
    const running = app.terminals.filter((t) => isUp(L.stateOf(t.id))).map((t) => t.id);
    if (running.length === 0) void ops.git.switchBranch(branch);
    else setPendingSwitch({ branch, running });
  };

  const stopSwitchStart = async (p: { branch: string; running: string[] }) => {
    if (!app) return;
    setPendingSwitch(null);
    await L.stopAndWait(p.running);
    if (await ops.git.switchBranch(p.branch)) for (const id of p.running) L.actions.start(app.id, id);
  };

  /** Say briefly that a bulk start had nothing executable to act on (A5). */
  const showNoExecutable = () => {
    setNoExecutable(true);
    if (noExecutableTimer.current !== null) window.clearTimeout(noExecutableTimer.current);
    noExecutableTimer.current = window.setTimeout(() => setNoExecutable(false), 8000);
  };

  // Start all honours the executable flag in the core too; when every terminal is marked
  // non-executable it starts nothing and says why (R11, A5).
  const startAll = (id: string) => {
    const target = apps?.find((a) => a.id === id) ?? null;
    if (target && target.terminals.length > 0 && !target.terminals.some(isExecutable)) {
      showNoExecutable();
      return;
    }
    L.actions.startAll(id);
    L.touchWorkspace(id);
  };

  // F5 runs exactly what the app's on-screen button would at this moment: the same appButton
  // decision over the live executable terminal states, the same startAll / stopAll calls, and
  // nothing at all outside the app view or for an app with no terminals (R6, R11).
  toggleAppNow.current = () => {
    if (view !== "app" || !app) return;
    const executable = app.terminals.filter(isExecutable);
    if (executable.length === 0) {
      if (app.terminals.length > 0) showNoExecutable();
      return;
    }
    if (appButton(executable.map((t) => L.stateOf(t.id))) === "stop") L.actions.stopAll(app.id);
    else startAll(app.id);
  };

  /** Hide the console by selecting a terminal in the same app; the shell keeps running (R8). */
  const hideConsole = () => {
    if (!app) return;
    const workspaceId = app.id;
    const first = app.terminals.find((t) => terminalPlacement(t) === "tab");
    runSwitch({ tabId: first?.id ?? null }, () => {
      clearToolTabs(workspaceId);
      browserSessions.clearBrowserTab(workspaceId);
      if (first) L.selectTerminal(workspaceId, first.id);
    });
  };

  /** Return to the calm default without closing anything that is running (R8). */
  const resetLayout = () => {
    setPaneCollapsed(false);
    try {
      localStorage.setItem(COLLAPSE_KEY, "0");
    } catch {
      /* per-viewer convenience only */
    }
    if (app) {
      const workspaceId = app.id;
      const first = app.terminals.find((t) => terminalPlacement(t) === "tab");
      if (onConsole) {
        runSwitch({ tabId: first?.id ?? null }, () => {
          gitTabs.close(workspaceId);
          browserSessions.clearBrowserTab(workspaceId);
          if (first) L.selectTerminal(workspaceId, first.id);
        });
      } else if (gitTabSelected) {
        runTab(L.selectedTerminalId ?? null, () => gitTabs.close(workspaceId));
      } else {
        gitTabs.close(workspaceId);
      }
    }
  };

  // The palette lists every app-level command the window offers, each with the shortcut that
  // also runs it or a visible note when it has none (R7). Commands that only exist while an app
  // is open are added then, and ones that cannot run now (no repository, no console) stay out
  // rather than failing when chosen.
  const paletteActions: PaletteAction[] = [
    { id: "toggleSidebar", label: "Toggle sidebar", shortcut: shortcutKeys("toggleSidebar"), run: toggleSidebar },
    // Refresh has no keyboard shortcut any more: F5 is the app toggle (R6).
    { id: "refresh", label: "Refresh everything", run: refreshAll },
    { id: "toggleTheme", label: "Switch light/dark theme", shortcut: shortcutKeys("toggleTheme"), run: () => void T.toggleKind() },
    { id: "commandPalette", label: "Open command palette", shortcut: shortcutKeys("commandPalette"), run: () => setPaletteOpen(true) },
    // Zen lives in the same list the palette and the start menu share, so the two never drift (R4, A4).
    { id: "toggleZen", label: zen ? "Exit zen mode" : "Enter zen mode", shortcut: shortcutKeys("toggleZen"), run: () => setZen((z) => !z) },
    { id: "editor", label: view === "editor" ? "Close editor" : "Open editor", run: () => toggleEditor() },
    // Open file… is offered in every view and runs the editor's one existing picker path (R1).
    { id: "openFile", label: "Open file…", run: () => void editor.openDialog() },
    { id: "updates", label: "Check for updates", run: () => void checkForUpdates() },
    { id: "help", label: "Help", run: () => setHelp(true) },
    { id: "hakiri", label: "Hakiri settings", run: () => openSettings("git") },
    { id: "home", label: "Go to Home", run: () => runWorkspace("home", () => setView("home")) },
    { id: "findThemes", label: "Find themes", run: () => setFinderOpen(true) },
    { id: "resetLayout", label: "Reset layout", run: resetLayout },
  ];
  if (!(L.status?.locked && L.status.permanent)) paletteActions.push({ id: "addWorkspace", label: "Add workspace", run: openAdd });
  if (view === "app" && app) {
    paletteActions.push(
      { id: "newTab", label: "New tab", shortcut: shortcutKeys("newTab"), run: () => openChooserNow.current() },
      { id: "editWorkspace", label: "Edit workspace", run: () => openEdit(app) },
      { id: "quality", label: "Check code quality", run: () => openQualityForApp(app.id) },
      // Start all / Stop all is what F5 does, so the palette shows the real key hint (R6, R12).
      { id: "startAll", label: "Start all", shortcut: shortcutKeys("toggleApp"), run: () => startAll(app.id) },
      { id: "stopAll", label: "Stop all", shortcut: shortcutKeys("toggleApp"), run: () => L.actions.stopAll(app.id) },
    );
    const activeTid = L.selectedTerminalId;
    if (activeTid) {
      paletteActions.push(
        { id: "startTerminal", label: "Start selected terminal", run: () => L.actions.start(app.id, activeTid) },
        { id: "stopTerminal", label: "Stop selected terminal", run: () => L.actions.stop(app.id, activeTid) },
        { id: "restartTerminal", label: "Restart selected terminal", run: () => L.actions.restart(app.id, activeTid) },
      );
    }
    if (git.info) {
      const gitBusyReason = ops.busy ? `${ops.label ?? "Git operation"} is running.` : undefined;
      paletteActions.push(
        { id: "gitFetch", label: "Git fetch", disabled: ops.busy, disabledReason: gitBusyReason, run: () => void ops.git.fetch() },
        { id: "gitPull", label: "Git pull", disabled: ops.busy, disabledReason: gitBusyReason, run: () => void ops.git.pull() },
        { id: "gitPush", label: "Git push", disabled: ops.busy, disabledReason: gitBusyReason, run: () => void ops.git.push() },
        { id: "gitSync", label: "Git sync", disabled: ops.busy, disabledReason: gitBusyReason, run: () => void ops.git.sync() },
      );
    }
    paletteActions.push(
      { id: "gitChanges", label: "Git: show changes", run: () => openGitForApp(app.id, "changes") },
      { id: "gitHistory", label: "Git: show history", run: () => openGitForApp(app.id, "history") },
    );
    if (gitTabOpen) {
      paletteActions.push({
        id: "gitClose",
        label: "Close git tab",
        run: () => closeWorkspaceTabs([{ kind: "git", id: gitTabs.tabId(app.id) }]),
      });
    }
    paletteActions.push(
      { id: "openConsole", label: "Open console", run: openConsole },
      { id: "newConsole", label: "New console", run: () => L.addConsole(app.id, null) },
    );
    if (onConsole) {
      const onlyWorkspace = app.terminals.length === 0;
      paletteActions.push({
        id: "hideConsole",
        label: "Hide console",
        disabled: onlyWorkspace,
        disabledReason: onlyWorkspace ? "Only workspace: this workspace has no terminals." : undefined,
        run: hideConsole,
      });
    }
  }

  const selectedTabKind: WorkspaceTabActionKind =
    view === "app" && app && workspaceTabId ? tabKindForId(workspaceTabId) : null;
  const workingApp = view === "app" ? app : null;
  // Resolve the terminal that asked from the window's loaded terminals and consoles (R11).
  const activeStdinPrompt = stdinPrompts.current;
  let stdinPromptTerminalName = "";
  let stdinPromptWorkspaceName: string | undefined;
  if (activeStdinPrompt) {
    const workspace = apps.find((a) => a.id === activeStdinPrompt.workspaceId);
    stdinPromptWorkspaceName = workspace?.name;
    for (const a of apps) {
      const terminal = a.terminals.find((t) => t.id === activeStdinPrompt.terminalId);
      if (terminal) {
        stdinPromptTerminalName = terminal.name;
        stdinPromptWorkspaceName = a.name;
        break;
      }
      const consoleEntry = (L.consoles[a.id] ?? []).find((c) => c.id === activeStdinPrompt.terminalId);
      if (consoleEntry) {
        stdinPromptTerminalName = consoleTitle(consoleEntry);
        stdinPromptWorkspaceName = a.name;
        break;
      }
    }
    if (!stdinPromptTerminalName) stdinPromptTerminalName = activeStdinPrompt.terminalId;
  }

  return (
    <ResourceUsageProvider enabled={L.loaded && resourceReadoutOn}>
      <div
        className={styles.shell}
        style={{ "--fab-clearance": `${!zen && showBackgroundFab ? FAB_CLEARANCE_PX : 0}px` } as CSSProperties}
      >
      <div className={styles.chrome} hidden={zen}>
        <TopBar
        workspace={workingApp}
        workspaceStates={app ? app.terminals.filter(isExecutable).map((t) => L.stateOf(t.id)) : []}
        onStartAll={() => app && startAll(app.id)}
        onStopAll={() => app && L.actions.stopAll(app.id)}
        onEdit={() => app && openEdit(app)}
        onGit={workingApp ? () => openGitForApp(workingApp.id) : undefined}
        tabActions={
          workingApp ? (
            <WorkspaceTabActions
              kind={selectedTabKind}
              terminalState={selectedTid ? L.stateOf(selectedTid) : null}
              onStart={() => app && selectedTid && L.actions.start(app.id, selectedTid)}
              onStop={() => app && selectedTid && L.actions.stop(app.id, selectedTid)}
              onRestart={() => app && selectedTid && L.actions.restart(app.id, selectedTid)}
              editorActions={editorActions}
            />
          ) : null
        }
        sidebarCollapsed={paneCollapsed}
        onToggleSidebar={toggleSidebar}
        onSettings={() => openSettings("appearance")}
        onAddWorkspace={openAdd}
        addDisabled={!!L.status?.locked && L.status.permanent}
        editorActive={view === "editor"}
        onEditor={toggleEditor}
        onCheckUpdates={() => void checkForUpdates()}
        updatesBusy={U.phase === "checking"}
        updateAvailable={U.visible && U.info ? U.info.version : null}
        onRefresh={refreshAll}
        onHakiri={() => openSettings("git")}
        onHelp={() => setHelp(true)}
      />
      </div>

      {/* The one in-app fallback for a finish the OS could not show (R6, R7); mounted once. */}
      <FallbackAlert />

      {L.status?.locked && L.status.message && (
        <Banner
          kind="error"
          actions={[
            { label: "Open folder", onClick: () => void api.openConfigFolder() },
            ...(L.status.permanent ? [] : [{ label: "Continue", onClick: () => void L.ack() }]),
          ]}
        >
          {L.status.message} <code>{L.status.path}</code>
        </Banner>
      )}
      {L.jobWarning && <Banner kind="warn">{L.jobWarning}</Banner>}
      {U.visible && U.info && (
        <Suspense fallback={null}>
          <UpdateBanner info={U.info} onDetails={() => setUpdateOpen(true)} onLater={U.later} onSkip={() => void U.skip()} />
        </Suspense>
      )}
      {manualCheck && U.upToDate && !U.error && !U.visible && (
        <Banner kind="info" actions={[{ label: "Dismiss", onClick: () => setManualCheck(false) }]}>
          You have the latest version{typeof __APP_VERSION__ === "string" && __APP_VERSION__ ? ` (${__APP_VERSION__})` : ""}.
        </Banner>
      )}
      {manualCheck && U.error && U.phase === "idle" && (
        <Banner
          kind="error"
          actions={[
            {
              label: "Dismiss",
              onClick: () => {
                U.clearError();
                setManualCheck(false);
              },
            },
          ]}
        >
          {U.error}
        </Banner>
      )}
      {L.error && (
        <Banner kind="error" actions={[{ label: "Dismiss", onClick: L.dismissError }]}>
          {L.error}
        </Banner>
      )}
      {noExecutable && (
        <Banner kind="info" actions={[{ label: "Dismiss", onClick: () => setNoExecutable(false) }]}>
          No executable terminals
        </Banner>
      )}

      <div className={styles.body}>
        <div className={styles.chrome} hidden={zen}>
        <Sidebar
          apps={apps}
          selectedAppId={view === "app" ? L.selectedAppId : null}
          selectedTerminalId={view === "app" ? L.selectedTerminalId : null}
          stateOf={L.stateOf}
          paneCollapsed={paneCollapsed}
          onTogglePane={toggleSidebar}
          onHome={() => runWorkspace("home", () => setView("home"))}
          homeActive={showHome}
          onSelectApp={openApp}
          onSelectTerminal={(a, t) => showWorkspaceTerminal(a, t)}
          renderExplorer={renderWorkspaceExplorer}
          renderHomeExplorer={renderHomeExplorer}
          folderExists={folderExists}
          consoleIdsOf={consoleIdsOf}
          onEdit={editWorkspace}
          onStartAll={startAll}
          onStopAll={L.actions.stopAll}
          onToggleFavourite={(id) => void L.toggleFavourite(id)}
          onReveal={revealWorkspace}
          onDelete={confirmDeleteWorkspace}
        />
        </div>

        <main
          className={styles.main}
          style={!zen && showBackgroundFab ? { paddingRight: FAB_CLEARANCE_PX } : undefined}
        >
          <div ref={viewRef} className={styles.view}>
            {view === "editor" ? (
              <GlobalEditorView editor={editor} apps={apps} />
            ) : apps.length === 0 || (!app && !showHome) ? (
              <EmptyState
                title="No workspaces yet. A workspace groups the terminals you run together."
                buttonLabel="Add your first workspace"
                onClick={openAdd}
              />
            ) : showHome ? (
              <HomeScreen
                workspaces={apps}
                stateOf={L.stateOf}
                consoleIdsOf={consoleIdsOf}
                folderExists={folderExists}
                onOpen={openApp}
                onStartAll={startAll}
                onStopAll={L.actions.stopAll}
                onToggleFavourite={(id) => void L.toggleFavourite(id)}
                onEdit={editWorkspace}
                onReveal={revealWorkspace}
                onDelete={confirmDeleteWorkspace}
                onAdd={openAdd}
                onOpenFolder={() => void quickAdd()}
              />
            ) : app ? (
              <>
                {workspaceError && (
                  // A workspace-owned file that cannot be read (too large, not found, unreadable) has
                  // no tab to sit in, so its existing message is shown here, in the workspace (R1).
                  // The same place reports a Save that failed on the file tab in front (R11).
                  <div className={styles.error} role="alert">
                    <span>{workspaceError}</span>
                    <button
                      onClick={() => {
                        editor.dismissError();
                        setFailedOpen(null);
                      }}
                    >
                      Dismiss
                    </button>
                  </div>
                )}
                {app.terminals.length === 0 && !onConsole && !onWorkspaceEditor && !browserTabActive && !gitTabActive && !qualityTabActive ? (
                  <EmptyState
                    title="This workspace has no terminals."
                    buttonLabel="Add a terminal"
                    onClick={() => setEditing({ app: { ...app, terminals: [newTerminal()] }, isNew: false })}
                  />
                ) : noTabsOpen ? (
                  <EmptyState title="No tabs open" buttonLabel="Reopen Console" onClick={reopenConsole} />
                ) : null}
                <TabContextMenu
                  label="Tab actions"
                  resolveTarget={menuTargetFor}
                  itemsFor={(target) => tabMenuItems(target, menuContext)}
                  blankItems={blankTabMenuItems(menuContext)}
                >
                  <TabStrip
                    workspace={app}
                    selectedTerminalId={L.selectedTerminalId}
                    stateOf={L.stateOf}
                    consoleTabId={consoleTabIdNow}
                    consoleState={consoleAgg}
                    editors={workspaceEditors}
                    activeTabId={workspaceTabId}
                    browserTabId={browserTabOpen ? browserTabId(app.id) : undefined}
                    gitTabId={gitTabOpen ? gitTabs.tabId(app.id) : undefined}
                    qualityTabId={qualityTabOpen ? qualityTabId(app.id) : undefined}
                    onCloseQuality={() => closeWorkspaceTabs([{ kind: "quality", id: qualityTabId(app.id) }])}
                    order={workspaceOrder}
                    onNewTab={() => setChooserOpen(true)}
                    onCloseEditor={(id) => {
                      if (editorSelection[app.id] === id) clearEditorSelection(app.id);
                      void editor.close(id);
                    }}
                    onCloseTerminal={(id) => closeWorkspaceTabs([{ kind: "terminal", id }])}
                    onCloseConsole={() => closeWorkspaceTabs([{ kind: "console", id: consoleId(app.id) }])}
                    onSelect={selectWorkspaceTab}
                  />
                </TabContextMenu>
              </>
            ) : null}

            {/* The stable tab-content wrapper (R7): workspace tab bodies plus the one always-mounted
                editor stage. A tab switch animates only this wrapper, not the tab strip above it. */}
            <div
              ref={tabContentRef}
              className={`${styles.tabContent} ${
                (view === "app" && app) || (view === "editor" && stageVisible) ? "" : styles.tabContentIdle
              }`.trim()}
            >
              {view === "app" && app && gitTabState.mounted && (
                <Suspense fallback={null}>
                  <GitTab
                    key={app.id}
                    git={git}
                    tab={gitTabState.view}
                    active={gitTabActive}
                    onTab={(tab) => gitTabs.setView(app.id, tab)}
                    onSwitch={requestSwitch}
                    onOpenConsole={openConsole}
                    onRequest={gitDialogs.request}
                    onRefresh={refreshAll}
                  />
                </Suspense>
              )}
              {qualityTabs.openIds.length > 0 && (
                <Suspense fallback={null}>
                  {qualityTabs.openIds.map((id) => (
                    <QualityTab
                      key={id}
                      workspaceId={id}
                      workspaceName={apps.find((a) => a.id === id)?.name ?? ""}
                      active={qualityTabActive && app?.id === id}
                    />
                  ))}
                </Suspense>
              )}
              {view === "app" && app && browserTabActive && (
                <Suspense fallback={null}>
                  <WorkspaceBrowser key={app.id} workspaceId={app.id} active obscured={browserObscured} />
                </Suspense>
              )}
              {view === "app" && app && (
                <div
                  className={styles.termWrap}
                  style={onWorkspaceEditor || browserTabActive || gitTabActive || qualityTabActive ? { display: "none" } : undefined}
                >
                  <div className={styles.termArea}>
                    {apps.flatMap((a) => [
                      ...a.terminals
                        .filter((t) => L.openedTerminalIds.includes(t.id))
                        .map((t) => (
                          <TerminalHost
                            key={t.id}
                            appId={a.id}
                            terminalId={t.id}
                            visible={a.id === app.id && t.id === L.selectedTerminalId}
                            state={L.stateOf(t.id)}
                            theme={config.theme}
                            palette={T.active}
                            onEdit={() => openEdit(a)}
                            onStart={() => L.actions.start(a.id, t.id)}
                            onStop={() => L.actions.stop(a.id, t.id)}
                            onRestart={() => L.actions.restart(a.id, t.id)}
                            onFirstOutput={() => noteFirstOutput(t.id)}
                            onStatusBannerShown={() => noteBannerShown(t.id)}
                          />
                        )),
                      ...(L.consoles[a.id] ?? []).map((c) => (
                        <TerminalHost
                          key={c.id}
                          appId={a.id}
                          terminalId={c.id}
                          visible={a.id === app.id && L.selectedTerminalId === c.id}
                          state={L.stateOf(c.id)}
                          theme={config.theme}
                          palette={T.active}
                          onEdit={() => openEdit(a)}
                          onStart={() => L.actions.start(a.id, c.id)}
                          onStop={() => L.actions.stop(a.id, c.id)}
                          onRestart={() => L.actions.restart(a.id, c.id)}
                          onFirstOutput={() => noteFirstOutput(c.id)}
                          onStatusBannerShown={() => noteBannerShown(c.id)}
                        />
                      )),
                    ])}
                  </div>
                  {onConsole && (
                    <Suspense fallback={<div className={styles.lazyPanel} aria-hidden="true" />}>
                      <ConsoleNav
                        consoles={appConsoles}
                        activeId={selectedTid}
                        stateOf={L.stateOf}
                        shells={shellChoices}
                        notice={consoleNotice[app.id] || null}
                        onHide={hideConsole}
                        hideDisabledReason={
                          app.terminals.length === 0 ? "Only workspace: this workspace has no terminals." : null
                        }
                        onSelect={(id) => L.selectConsole(app.id, id)}
                        onAdd={(shell) => L.addConsole(app.id, shell)}
                        onClose={(id) => {
                          const c = appConsoles.find((x) => x.id === id);
                          if (c) requestCloseConsole(app.id, id, consoleTitle(c));
                        }}
                      />
                    </Suspense>
                  )}
                </div>
              )}

              {/* The one editor instance for every editor tab, workspace or global (R6). It stays
                  mounted inside the tab-content wrapper so its per-document state survives. */}
              <EditorStage
                editor={editor}
                theme={config.theme}
                palette={T.active}
                visible={stageVisible}
                active={stageActive}
                hasDocs={hasDocs}
                showActions={!(view === "app" && onWorkspaceEditor)}
                mode={view === "app" && onWorkspaceEditor && activeEditorTab ? (editorModes[activeEditorTab.id] ?? "raw") : undefined}
                newDocHome={view === "app" && app ? app.id : null}
                commandsRef={editorCommands}
                onNewDoc={(id) => {
                  // A new document started in a workspace is shown and selected in that workspace (R13).
                  if (view === "app" && app) {
                    const workspaceId = app.id;
                    runSwitch({ tabId: id }, () => {
                      clearToolTabs(workspaceId);
                      setEditorSelection((m) => ({ ...m, [workspaceId]: id }));
                      touchTab(workspaceId, id);
                    });
                  }
                }}
              />
            </div>
          </div>

          {editing && (
            <Suspense fallback={<div className={styles.lazy}>Loading.</div>}>
              <EditPane
                key={editing.app.id + String(editing.isNew)}
                initial={editing.app}
                isNew={editing.isNew}
                runningTerminalIds={runningIds}
                onSave={handleSave}
                onCancel={() => setEditing(null)}
                onDelete={() => setPendingDelete(editing.app)}
              />
            </Suspense>
          )}
          <WorkspaceSwitchLoader visible={switchLoading} />
        </main>
      </div>

      {/* Above the zen taskbar and the strip, so it covers neither; shown in zen too (R2). */}
      <TaskDialog workspaces={apps} docked={browserTabActive && !browserObscured} />

      {zen && (
        <Suspense fallback={null}>
          <ZenTaskbar
            apps={apps}
            stateOf={L.stateOf}
            onSelectTerminal={(appId, terminalId) => showWorkspaceTerminal(appId, terminalId)}
            onOpenStartMenu={() => setPaletteOpen(true)}
          />
        </Suspense>
      )}

      {/* Outside the chrome, so work can still be seen and stopped in zen (R14). */}
      <TaskStrip workspaces={apps} />

      <div className={styles.chrome} hidden={zen}>
        <BackgroundTerminalMenu
          apps={apps}
          stateOf={L.stateOf}
          pendingInputIds={stdinPrompts.pendingInputIds}
          onStart={L.actions.start}
          onRestore={restoreBackgroundTerminal}
        />
        <AppFooter
          version={typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : ""}
          sidebarCollapsed={paneCollapsed}
          onToggleSidebar={toggleSidebar}
          branch={view === "app" && app ? (git.info?.branch ?? null) : null}
          onOpenGit={workingApp ? () => openGitForApp(workingApp.id) : undefined}
          backgroundMenu={
            workingApp ? (
              <BackgroundTerminalMenu
                apps={apps}
                workspaceId={workingApp.id}
                stateOf={L.stateOf}
                pendingInputIds={stdinPrompts.pendingInputIds}
                onStart={L.actions.start}
                onRestore={restoreBackgroundTerminal}
                variant="footer"
              />
            ) : undefined
          }
          resourceReadout={
            resourceReadoutOn ? (
              <ResourceReadout
                open={resourcePaneOpen}
                onToggle={() => setResourcePaneOpen((open) => !open)}
                buttonRef={resourceReadoutRef}
              />
            ) : undefined
          }
        />
        {resourceReadoutOn && (
          <ResourceBreakdownPane
            open={resourcePaneOpen && !zen}
            currentWorkspaceId={workingApp?.id ?? null}
            workspaces={apps ?? []}
            onClose={() => setResourcePaneOpen(false)}
            triggerRef={resourceReadoutRef}
          />
        )}
      </div>

      {paletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette actions={paletteActions} onClose={() => setPaletteOpen(false)} />
        </Suspense>
      )}

      {finderSurface === "quickOpen" && (
        <Suspense fallback={null}>
          <QuickOpen
            apps={apps ?? []}
            currentAppId={app?.id ?? null}
            allWorkspaces={finderAll}
            onToggleScope={() => setFinderAll((v) => !v)}
            onOpen={(path) => {
              setFinderSurface(null);
              void editor.openPath(path);
            }}
            onClose={() => setFinderSurface(null)}
          />
        </Suspense>
      )}

      {finderSurface === "search" && (
        <Suspense fallback={null}>
          <WorkspaceSearch
            apps={apps ?? []}
            currentAppId={app?.id ?? null}
            allWorkspaces={finderAll}
            onToggleScope={() => setFinderAll((v) => !v)}
            onOpen={(path, line) => {
              setFinderSurface(null);
              void editor.openAt(path, line);
            }}
            onClose={() => setFinderSurface(null)}
          />
        </Suspense>
      )}

      {settings && (
        <Suspense fallback={null}>
          <SettingsDialog
            initialTab={settings.tab}
            onClose={() => setSettings(null)}
            shell={config.shell}
            shells={shells}
            onShellChange={(v) => void L.setShell(v)}
            themeKind={config.theme}
            onToggleTheme={() => void T.toggleKind()}
            themes={T.themes}
            activeThemeId={T.active.id}
            onSelectTheme={(id) => void T.select(id)}
            onRemoveTheme={(id) => void T.remove(id)}
            onImportTheme={T.importText}
            onFindThemes={() => setFinderOpen(true)}
            workspaceSwitchAnimation={config.workspaceSwitchAnimation !== false}
            tabSwitchAnimation={config.tabSwitchAnimation !== false}
            onWorkspaceSwitchAnimation={(on) => void L.setSwitchAnimations({ workspaceSwitchAnimation: on })}
            onTabSwitchAnimation={(on) => void L.setSwitchAnimations({ tabSwitchAnimation: on })}
            resourceReadout={resourceReadoutOn}
            onResourceReadout={(on) => void L.setResourceReadout(on)}
            version={typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : ""}
            autoCheck={config.update?.autoCheck ?? true}
            phase={U.phase}
            upToDate={U.upToDate}
            available={U.info?.version ?? null}
            updateError={U.phase === "idle" && !updateOpen ? U.error : null}
            onAutoCheck={(v) => void L.setUpdateSettings({ autoCheck: v })}
            onCheckNow={() => void U.checkNow()}
          />
        </Suspense>
      )}

      {finderOpen && (
        <Dialog title="Find themes" actions={[{ label: "Close", onClick: () => setFinderOpen(false) }]}>
          <Suspense fallback={<div className={styles.lazy}>Loading themes.</div>}>
            <ThemeFinder finder={finder} />
          </Suspense>
        </Dialog>
      )}

      {gitDialogs.dialog && (
        <GitDialogs git={git} request={gitDialogs.dialog} onClose={gitDialogs.close} />
      )}

      {(pendingSave ||
        pendingDelete ||
        pendingCloseConsole ||
        pendingSwitch ||
        (L.restoreAppIds.length > 0 && !L.status?.locked) ||
        quitShow) && (
        <Suspense fallback={null}>
          <ConfirmDialogs
            save={
              pendingSave
                ? {
                    count: pendingSave.ids.length,
                    onConfirm: async () => {
                      const p = pendingSave;
                      setPendingSave(null);
                      await L.stopAndWait(p.ids);
                      await commit(p.apps, p.afterPlacement);
                    },
                    onCancel: () => setPendingSave(null),
                  }
                : null
            }
            deleteWorkspace={
              pendingDelete
                ? {
                    name: pendingDelete.name,
                    onConfirm: () => void handleDelete(pendingDelete),
                    onCancel: () => setPendingDelete(null),
                  }
                : null
            }
            closeConsole={
              pendingCloseConsole
                ? {
                    title: pendingCloseConsole.title,
                    onConfirm: async () => {
                      const p = pendingCloseConsole;
                      setPendingCloseConsole(null);
                      await L.stopAndWait([p.id]);
                      L.closeConsole(p.appId, p.id);
                    },
                    onCancel: () => setPendingCloseConsole(null),
                  }
                : null
            }
            switchBranch={
              pendingSwitch
                ? {
                    branch: pendingSwitch.branch,
                    runningCount: pendingSwitch.running.length,
                    onStopStart: () => void stopSwitchStart(pendingSwitch),
                    onSwitchAnyway: () => {
                      const b = pendingSwitch.branch;
                      setPendingSwitch(null);
                      void ops.git.switchBranch(b);
                    },
                    onCancel: () => setPendingSwitch(null),
                  }
                : null
            }
            restore={
              L.restoreAppIds.length > 0 && !L.status?.locked
                ? {
                    names: apps
                      .filter((a) => L.restoreAppIds.includes(a.id))
                      .map((a) => a.name)
                      .join(", "),
                    onStart: () => void L.answerRestore(true),
                    onDismiss: () => void L.answerRestore(false),
                  }
                : null
            }
            quit={
              quitShow && quitRequest && editor.extensionPrompt === null
                ? {
                    runningCount: quitRequest.running,
                    unsaved: quitPending.map((t) => ({ id: t.id, title: t.title })),
                    onSave: saveQuitFile,
                    onDontSave: leaveQuitFile,
                    onCancel: L.cancelClose,
                    onQuit: () => void L.answerClose(true),
                    onKeep: L.cancelClose,
                    savingId: quitSavingId,
                    saveError: editor.saveError,
                  }
                : null
            }
          />
        </Suspense>
      )}

      {updateOpen && U.info && (
        <Suspense fallback={null}>
          <UpdateDialog
            info={U.info}
            phase={U.phase}
            progress={U.progress}
            error={U.error}
            runningCount={Object.values(L.states).filter(isUp).length}
            onInstall={() => void U.install()}
            onClose={() => {
              if (U.phase === "idle") {
                U.clearError();
                setUpdateOpen(false);
              }
            }}
          />
        </Suspense>
      )}

      {help && (
        <Suspense fallback={null}>
          <HelpDialog onClose={() => setHelp(false)} />
        </Suspense>
      )}

      {chooserOpen && view === "app" && app && (
        <NewTabChooser
          shells={shells}
          onChoose={chooseNewTab}
          onClose={() => setChooserOpen(false)}
        />
      )}

      {editor.extensionPrompt && (
        <FileExtensionPrompt
          key={editor.extensionPrompt.id}
          title={editor.extensionPrompt.title}
          onConfirm={(extension) => editor.answerExtension(extension)}
          onCancel={() => editor.answerExtension(null)}
        />
      )}

      {activeStdinPrompt && (
        <StdinPromptPane
          key={activeStdinPrompt.id}
          prompt={activeStdinPrompt}
          terminalName={stdinPromptTerminalName}
          workspaceName={stdinPromptWorkspaceName}
          onSubmit={stdinPrompts.submit}
          onDismiss={stdinPrompts.dismiss}
        />
      )}
      </div>
    </ResourceUsageProvider>
  );
}
