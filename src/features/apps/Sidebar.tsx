import { useCallback, useMemo, useState, type ReactElement, type ReactNode } from "react";
import type { AppDef, DotKind, Rollup, TermState } from "../../state/model";
import { StatusDot } from "../terminals/StatusDot";
import dotStyles from "../terminals/StatusDot.module.css";
import { RailLabel, useRailLabel } from "./RailLabel.tsx";
import {
  expandedKey,
  HOME_EXPLORER_KEY,
  workspaceExplorerKey,
  workspaceIdFromExplorerKey,
} from "./explorerWindow";
import { SidebarWorkspaces, workspaceRollup, workspacesRollup, type WorkspaceFold } from "./SidebarWorkspaces";
import { SidebarResizer } from "./SidebarResizer";
import { WorkspaceContextMenu } from "./WorkspaceContextMenu";
import {
  isCollapsedFold,
  readHomeOpen,
  readWorkspaceFolds,
  writeHomeOpen,
  writeWorkspaceFolds,
} from "./sidebarFolds";
import { orderWorkspaces } from "./sidebarOrder";
import {
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  useSidebarWidth,
} from "./useSidebarWidth";
import styles from "./Sidebar.module.css";

/** Id of the visually hidden roll-up line the rail's Workspaces button describes itself with (R7, REV-1). */
const railWorkspacesStatusId = "sidebar-rail-workspaces-status";
/** Same roll-up line for the expanded top row, so the tab's lost status stays at a glance (R1, REV-1). */
const expandedWorkspacesStatusId = "sidebar-expanded-workspaces-status";

interface Props {
  apps: AppDef[];
  selectedAppId: string | null;
  selectedTerminalId: string | null;
  stateOf: (terminalId: string) => TermState;
  onSelectApp: (appId: string) => void;
  onSelectTerminal: (appId: string, terminalId: string) => void;
  /** Adds the Home row as the first entry in the scrolling list when provided. */
  onHome?: () => void;
  homeActive?: boolean;
  /** VS Code-style: the whole pane collapses to a narrow rail. */
  paneCollapsed?: boolean;
  onTogglePane?: () => void;
  /** Builds one workspace's explorer on first expand; the panel is supplied by App (R2, R3). */
  renderExplorer?: (workspaceId: string, active: boolean) => ReactNode;
  /** Builds the Home row's explorer on first expand; it stays loaded while collapsed (R6, R12). */
  renderHomeExplorer?: (active: boolean) => ReactNode;
  /** Workspace context-menu actions that reuse the app's existing workspace handlers (R1, R3). */
  folderExists?: Record<string, boolean>;
  consoleIdsOf?: (workspaceId: string) => string[];
  onEdit?: (workspaceId: string) => void;
  onStartAll?: (workspaceId: string) => void;
  onStopAll?: (workspaceId: string) => void;
  onToggleFavourite?: (workspaceId: string) => void;
  onReveal?: (workspaceId: string) => void;
  onDelete?: (workspaceId: string) => void;
  canDelete?: (workspace: AppDef) => boolean;
}

interface ExplorerState {
  /** Each workspace's fold and Files row, owned here so a pane collapse keeps it. */
  folds: Record<string, WorkspaceFold>;
  /** The Home row has been expanded at least once, so its panel stays loaded (R12). */
  homeMounted: boolean;
  /** The Home row is currently expanded; kept apart from the workspace folds (R8). */
  homeOpen: boolean;
  /** Loaded explorer keys, most recently expanded first (R12). */
  loaded: string[];
}

/** Restore the saved fold state on mount; missing or malformed storage means all collapsed (R2, R3). */
function savedExplorerState(): ExplorerState {
  const folds: Record<string, WorkspaceFold> = {};
  for (const [id, collapsed] of Object.entries(readWorkspaceFolds())) folds[id] = { collapsed };
  const homeOpen = readHomeOpen();
  return { folds, homeMounted: homeOpen, homeOpen, loaded: homeOpen ? [HOME_EXPLORER_KEY] : [] };
}

/**
 * Clear the panel and expanded state of every explorer that fell out of the window (R12), so an
 * evicted row is visibly collapsed and re-reads its folder the next time it is expanded.
 */
function unloadEvicted(
  evicted: readonly string[],
  folds: Record<string, WorkspaceFold>,
  homeMounted: boolean,
  homeOpen: boolean,
): { folds: Record<string, WorkspaceFold>; homeMounted: boolean; homeOpen: boolean } {
  let nextFolds = folds;
  let nextHomeMounted = homeMounted;
  let nextHomeOpen = homeOpen;
  for (const key of evicted) {
    if (key === HOME_EXPLORER_KEY) {
      nextHomeMounted = false;
      nextHomeOpen = false;
      continue;
    }
    const workspaceId = workspaceIdFromExplorerKey(key);
    if (workspaceId === null) continue;
    if (nextFolds === folds) nextFolds = { ...folds };
    const fold = nextFolds[workspaceId] ?? {};
    nextFolds[workspaceId] = { ...fold, filesMounted: false, filesOpen: false };
  }
  return { folds: nextFolds, homeMounted: nextHomeMounted, homeOpen: nextHomeOpen };
}

/** Close every workspace Files row except the one just expanded, keeping each mounted (R4). */
function closeFilesExcept(folds: Record<string, WorkspaceFold>, keepId: string | null): Record<string, WorkspaceFold> {
  let changed = false;
  const next: Record<string, WorkspaceFold> = {};
  for (const [id, fold] of Object.entries(folds)) {
    if (fold.filesOpen && id !== keepId) {
      next[id] = { ...fold, filesOpen: false };
      changed = true;
    } else {
      next[id] = fold;
    }
  }
  return changed ? next : folds;
}

interface SidebarRailProps {
  orderedApps: AppDef[];
  selectedAppId: string | null;
  stateOf: (terminalId: string) => TermState;
  onSelectApp: (appId: string) => void;
  onTogglePane?: () => void;
  onHome?: () => void;
  homeActive?: boolean;
  tabRollup: Rollup;
  /** Wraps the rail nav (not the portal) in the shared workspace context menu. */
  wrapMenu: (content: ReactElement) => ReactElement;
}

/**
 * The collapsed workspace rail (R1, R3, R4, R5, A1, A2). Mounted only while the pane is
 * collapsed, so closing or expanding it removes the label portal and every listener with it.
 */
function SidebarRail({
  orderedApps,
  selectedAppId,
  stateOf,
  onSelectApp,
  onTogglePane,
  onHome,
  homeActive,
  tabRollup,
  wrapMenu,
}: SidebarRailProps) {
  const railLabel = useRailLabel();
  return (
    <>
      {wrapMenu(
        <nav ref={railLabel.railRef} className={styles.rail} aria-label="Workspaces (collapsed)">
          <button onClick={onTogglePane} aria-label="Expand sidebar" title="Expand sidebar (Ctrl+B)">
            »
          </button>
          <button onClick={onTogglePane} aria-label="Workspaces" title="Workspaces" aria-describedby={railWorkspacesStatusId}>
            <WorkspacesIcon />
            {/* The same one roll-up dot, decorative so the button's name stays "Workspaces" (R7). */}
            <span aria-hidden="true">
              <StatusDot rollup={tabRollup} className={styles.railDot} />
            </span>
            {/* The roll-up is announced through the button's description, not a second status image (REV-1). */}
            <span id={railWorkspacesStatusId} className={styles.srOnly}>
              Workspace status: {tabRollup}
            </span>
          </button>
          {onHome && (
            <button onClick={onHome} aria-label="Home" className={homeActive ? styles.railOn : ""} title="Home">
              ⌂
            </button>
          )}
          {orderedApps.map((a) => (
            <button
              key={a.id}
              data-workspace-id={a.id}
              onClick={() => onSelectApp(a.id)}
              aria-label={`Open ${a.name}`}
              className={a.id === selectedAppId ? styles.railOn : ""}
              {...railLabel.squareProps(a.id, a.name)}
            >
              <span className={styles.railInitial}>{a.name.trim().charAt(0).toUpperCase() || "?"}</span>
              <RailStatusDot kind={workspaceRollup(a, stateOf)} className={styles.railDot} />
            </button>
          ))}
        </nav>,
      )}
      <RailLabel target={railLabel.target} />
    </>
  );
}

/** The rail square's status dot, with the same look as StatusDot but no native title tooltip (R5, R7). */
export function RailStatusDot({ kind, className }: { kind: DotKind; className?: string }) {
  return (
    <span
      role="img"
      aria-label={`Workspace status: ${kind}`}
      data-kind={kind}
      className={`${dotStyles.dot} ${dotStyles[kind] ?? ""} ${className ?? ""}`}
    >
      {kind === "greyTick" ? "✓" : null}
    </span>
  );
}

function WorkspacesIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
      <rect x="2.5" y="2.8" width="11" height="2.4" rx="1" fill="currentColor" />
      <rect x="2.5" y="6.8" width="11" height="2.4" rx="1" fill="currentColor" opacity="0.75" />
      <rect x="2.5" y="10.8" width="11" height="2.4" rx="1" fill="currentColor" opacity="0.5" />
    </svg>
  );
}

export function Sidebar({
  apps,
  selectedAppId,
  selectedTerminalId,
  stateOf,
  onSelectApp,
  onSelectTerminal,
  onHome,
  homeActive,
  paneCollapsed,
  onTogglePane,
  renderExplorer,
  renderHomeExplorer,
  folderExists,
  consoleIdsOf,
  onEdit,
  onStartAll,
  onStopAll,
  onToggleFavourite,
  onReveal,
  onDelete,
  canDelete,
}: Props) {
  // One roll-up for the Workspaces label and the rail icon, recomputed only when the workspaces or
  // their live terminal states change (R7).
  const tabRollup = useMemo(() => workspacesRollup(apps, stateOf), [apps, stateOf]);
  // The expanded list's recency-then-alphabetical copy, sorted once per workspaces change (R1).
  const orderedApps = useMemo(() => orderWorkspaces(apps), [apps]);
  // The per-workspace fold state lives here, not in SidebarWorkspaces, so the rail branch below
  // does not discard it when the pane is collapsed (USR-004: folding a workspace must survive
  // collapse/expand, and a Files row keeps the state it had before, R3). One record holds the
  // workspace fold and its Files row, so there is no parallel all-collapsed flag (R4). The same
  // record also holds the Home row and the sliding window of loaded explorers (R12).
  const [explorers, setExplorers] = useState<ExplorerState>(savedExplorerState);
  const { folds, homeMounted, homeOpen } = explorers;
  const sidebarWidth = useSidebarWidth();
  const persistWorkspaceFolds = useCallback((nextFolds: Record<string, WorkspaceFold>, workspaces: AppDef[]) => {
    writeWorkspaceFolds(
      Object.fromEntries(workspaces.map((workspace) => [workspace.id, isCollapsedFold(nextFolds[workspace.id]?.collapsed)])),
    );
  }, []);
  const toggleWorkspaceCollapsed = useCallback(
    (workspaceId: string) => {
      const fold = explorers.folds[workspaceId] ?? {};
      const nextFolds = {
        ...explorers.folds,
        [workspaceId]: { ...fold, collapsed: !isCollapsedFold(fold.collapsed) },
      };
      setExplorers({ ...explorers, folds: nextFolds });
      persistWorkspaceFolds(nextFolds, apps);
    },
    [apps, explorers, persistWorkspaceFolds],
  );
  // Expanding a Files row mounts its explorer for the first time; collapsing hides it while the row
  // and its tree stay in place (R3). Only one tree is open at a time, so an expand closes every
  // other row and Home in the same update (R4) while leaving them mounted. Admitting an eleventh
  // mounted row still unloads the least recently used one (R12).
  const toggleFiles = useCallback(
    (workspaceId: string) => {
      const prev = explorers;
      const fold = prev.folds[workspaceId] ?? {};
      if (fold.filesOpen) {
        setExplorers({ ...prev, folds: { ...prev.folds, [workspaceId]: { ...fold, filesOpen: false } } });
        return;
      }
      const opened = {
        ...closeFilesExcept(prev.folds, workspaceId),
        [workspaceId]: { ...fold, filesMounted: true, filesOpen: true },
      };
      const change = expandedKey(prev.loaded, workspaceExplorerKey(workspaceId));
      const cleared = unloadEvicted(change.evicted, opened, prev.homeMounted, false);
      setExplorers({ folds: cleared.folds, homeMounted: cleared.homeMounted, homeOpen: false, loaded: change.order });
      if (prev.homeOpen) writeHomeOpen(false);
    },
    [explorers],
  );
  // The single toggle's state is derived from the fold record: everything collapsed or not (R4).
  const allCollapsed = apps.length > 0 && apps.every((a) => isCollapsedFold(folds[a.id]?.collapsed));
  const toggleCollapseAll = useCallback(() => {
    const prev = explorers;
    const everythingCollapsed = apps.length > 0 && apps.every((a) => isCollapsedFold(prev.folds[a.id]?.collapsed));
    // Expanding reopens only the most recently used mounted row, and only when Home is not the
    // tree already open, so the one-open rule survives Collapse all (A4).
    const reopen =
      everythingCollapsed && !prev.homeOpen
        ? prev.loaded
            .map((key) => workspaceIdFromExplorerKey(key))
            .find((id): id is string => id !== null && prev.folds[id]?.filesMounted === true) ?? null
        : null;
    const next: Record<string, WorkspaceFold> = { ...prev.folds };
    for (const workspace of apps) {
      const fold = prev.folds[workspace.id] ?? {};
      next[workspace.id] = everythingCollapsed
        ? { ...fold, collapsed: false, filesOpen: workspace.id === reopen }
        : { ...fold, collapsed: true, filesOpen: false };
    }
    setExplorers({ ...prev, folds: next });
    persistWorkspaceFolds(next, apps);
  }, [apps, explorers, persistWorkspaceFolds]);

  // The Home row's fold state is kept apart from the workspace folds, so Collapse all leaves it
  // alone (R8). It persists separately (R3). Like a workspace Files row it stays loaded while
  // collapsed after its first expand (R12), and opening it closes the one open workspace tree (R4).
  const toggleHome = useCallback(() => {
    const prev = explorers;
    if (prev.homeOpen) {
      setExplorers({ ...prev, homeOpen: false });
      writeHomeOpen(false);
      return;
    }
    const change = expandedKey(prev.loaded, HOME_EXPLORER_KEY);
    const cleared = unloadEvicted(change.evicted, closeFilesExcept(prev.folds, null), true, true);
    setExplorers({ folds: cleared.folds, homeMounted: true, homeOpen: true, loaded: change.order });
    writeHomeOpen(true);
  }, [explorers]);

  const workspaceMenu = (content: ReactElement) => (
    <WorkspaceContextMenu
      workspaces={apps}
      stateOf={stateOf}
      consoleIdsOf={consoleIdsOf}
      folderExists={folderExists}
      canDelete={canDelete}
      onOpen={onSelectApp}
      onEdit={(id) => onEdit?.(id)}
      onStartAll={(id) => onStartAll?.(id)}
      onStopAll={(id) => onStopAll?.(id)}
      onToggleFavourite={(id) => onToggleFavourite?.(id)}
      onReveal={onReveal ? (id) => onReveal(id) : undefined}
      onDelete={(id) => onDelete?.(id)}
    >
      {content}
    </WorkspaceContextMenu>
  );

  if (paneCollapsed) {
    return (
      <SidebarRail
        orderedApps={orderedApps}
        selectedAppId={selectedAppId}
        stateOf={stateOf}
        onSelectApp={onSelectApp}
        onTogglePane={onTogglePane}
        onHome={onHome}
        homeActive={homeActive}
        tabRollup={tabRollup}
        wrapMenu={workspaceMenu}
      />
    );
  }

  return (
    <nav className={styles.sidebar} aria-label="Workspaces" style={{ width: sidebarWidth.width }}>
      <SidebarResizer
        width={sidebarWidth.width}
        min={SIDEBAR_WIDTH_MIN}
        max={SIDEBAR_WIDTH_MAX}
        dragging={sidebarWidth.dragging}
        onPointerDown={sidebarWidth.onPointerDown}
        onKeyDown={sidebarWidth.onKeyDown}
      />
      <div className={styles.topRow}>
        <button
          className={styles.collapseAllBtn}
          onClick={toggleCollapseAll}
          aria-pressed={allCollapsed}
          aria-describedby={apps.length > 0 ? expandedWorkspacesStatusId : undefined}
          title={allCollapsed ? "Expand all workspaces and their open Files rows" : "Collapse all workspaces and Files rows"}
        >
          Collapse all
        </button>
        {apps.length > 0 && (
          <>
            {/* The aggregate roll-up the Workspaces tab used to show stays visible here (R1, REV-1). */}
            <span className={styles.topStatus} aria-hidden="true">
              <StatusDot rollup={tabRollup} />
            </span>
            <span id={expandedWorkspacesStatusId} className={styles.srOnly}>
              Workspace status: {tabRollup}
            </span>
          </>
        )}
        {onTogglePane && (
          <button className={styles.collapseBtn} onClick={onTogglePane} aria-label="Collapse sidebar" title="Collapse sidebar (Ctrl+B)">
            «
          </button>
        )}
      </div>
      {workspaceMenu(
        <div className={styles.panel}>
          <SidebarWorkspaces
            workspaces={orderedApps}
            selectedWorkspaceId={selectedAppId}
            selectedTerminalId={selectedTerminalId}
            stateOf={stateOf}
            onSelectWorkspace={onSelectApp}
            onSelectTerminal={onSelectTerminal}
            onHome={onHome}
            homeActive={homeActive}
            folds={folds}
            onToggleCollapsed={toggleWorkspaceCollapsed}
            onToggleFiles={toggleFiles}
            renderExplorer={renderExplorer}
            homeMounted={homeMounted}
            homeOpen={homeOpen}
            onToggleHome={toggleHome}
            renderHomeExplorer={renderHomeExplorer}
          />
        </div>,
      )}
    </nav>
  );
}
