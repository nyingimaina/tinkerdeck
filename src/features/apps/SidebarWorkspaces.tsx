import { memo, type ReactNode } from "react";
import { isExecutable, rollup, type AppDef, type Rollup, type TermState } from "../../state/model";
import { StatusDot } from "../terminals/StatusDot";
import styles from "./Sidebar.module.css";
import { isCollapsedFold } from "./sidebarFolds";

/** The fold state for one workspace: the persisted group fold and the session-only Files row. */
export interface WorkspaceFold {
  collapsed?: boolean;
  filesMounted?: boolean;
  filesOpen?: boolean;
}

/** Stable id so a Files row can point its aria-controls at the panel it opens (R2, R3). */
export const filesPanelId = (workspaceId: string): string => `sidebar-files-${workspaceId}`;

/** Stable id for the Home row's explorer, which exists only while the row is open (R6, A2). */
export const homePanelId = "sidebar-home-files";

/** The workspace status dot shows only what Start all / Stop all would act on (R11). */
export function workspaceRollup(workspace: AppDef, stateOf: (terminalId: string) => TermState): Rollup {
  return rollup(workspace.terminals.filter(isExecutable).map((t) => stateOf(t.id)));
}

/**
 * One roll-up over every workspace's executable terminals, using the same rollup() rules as the
 * per-workspace dot (R7). Empty when no workspace has an executable terminal, which rolls up to grey.
 */
export function workspacesRollup(workspaces: AppDef[], stateOf: (terminalId: string) => TermState): Rollup {
  return rollup(workspaces.flatMap((workspace) => workspace.terminals.filter(isExecutable).map((t) => stateOf(t.id))));
}

interface Props {
  workspaces: AppDef[];
  selectedWorkspaceId: string | null;
  selectedTerminalId: string | null;
  stateOf: (terminalId: string) => TermState;
  onSelectWorkspace: (workspaceId: string) => void;
  onSelectTerminal: (workspaceId: string, terminalId: string) => void;
  /** Adds the Home row as the first entry in the scrolling list when provided. */
  onHome?: () => void;
  homeActive?: boolean;
  /** Which workspaces and Files rows are folded. Owned by Sidebar so it survives a pane collapse. */
  folds: Record<string, WorkspaceFold>;
  onToggleCollapsed: (workspaceId: string) => void;
  onToggleFiles: (workspaceId: string) => void;
  /**
   * Builds one workspace's explorer on first expand (R3). The returned node stays mounted while the
   * row is closed and is hidden by its wrapper, so a closed row reads no folder.
   */
  renderExplorer?: (workspaceId: string, active: boolean) => ReactNode;
  /** The Home row has been expanded once, so its panel stays loaded while collapsed (R12). */
  homeMounted: boolean;
  /** The Home row's open state, separate from the workspaces (R6, R8, R9). */
  homeOpen: boolean;
  onToggleHome: () => void;
  /** Builds the Home explorer on first expand; kept loaded while collapsed (A2, R12). */
  renderHomeExplorer?: (active: boolean) => ReactNode;
}

/**
 * The expanded pane's content: the Home row and every workspace with its terminals followed by
 * exactly one Files row (R1, R2). Memoised so an App update never reconciles the (possibly 500-row)
 * list without cause.
 */
export const SidebarWorkspaces = memo(function SidebarWorkspaces({
  workspaces,
  selectedWorkspaceId,
  selectedTerminalId,
  stateOf,
  onSelectWorkspace,
  onSelectTerminal,
  onHome,
  homeActive,
  folds,
  onToggleCollapsed,
  onToggleFiles,
  renderExplorer,
  homeMounted,
  homeOpen,
  onToggleHome,
  renderHomeExplorer,
}: Props) {
  return (
    <>
      {/* Home is the first row inside the scrolling workspace list, directly below the fixed
          Collapse all row, and uses the same .group row spacing as a workspace (R6). Its fold
          state is separate from the workspace folds, so Collapse all never changes it (R8). Like a
          workspace Files row it mounts on the first expand and stays loaded while collapsed, so a
          closed row reads no folder again and counts as one of the ten open explorers (A2, R12). */}
      {onHome && (
        <div className={`${styles.group} ${homeMounted && homeOpen ? styles.groupOpen : ""}`}>
          <div className={`${styles.appRow} ${homeActive ? styles.selected : ""}`}>
            <button
              className={styles.chevron}
              aria-label={homeOpen ? "Hide home files" : "Show home files"}
              aria-expanded={homeOpen}
              aria-controls={homeMounted ? homePanelId : undefined}
              onClick={onToggleHome}
            >
              {homeOpen ? "▾" : "▸"}
            </button>
            <button
              className={styles.appName}
              onClick={onHome}
              aria-current={homeActive ? "page" : undefined}
              title="Home"
            >
              <span className={styles.nameText}>Home</span>
            </button>
          </div>
          {homeMounted && (
            <div id={homePanelId} className={styles.filesBody} hidden={!homeOpen}>
              {renderHomeExplorer?.(homeOpen)}
            </div>
          )}
        </div>
      )}
      {workspaces.map((workspace) => {
        const fold = folds[workspace.id] ?? {};
        const isCollapsed = isCollapsedFold(fold.collapsed);
        const filesMounted = !!fold.filesMounted;
        const filesOpen = !!fold.filesOpen;
        return (
          <div
            key={workspace.id}
            className={`${styles.group} ${!isCollapsed && filesMounted && filesOpen ? styles.groupOpen : ""}`}
          >
            <div
              className={`${styles.appRow} ${workspace.id === selectedWorkspaceId ? styles.selected : ""}`}
              data-workspace-id={workspace.id}
            >
              <button
                className={styles.chevron}
                aria-label={isCollapsed ? `Expand ${workspace.name}` : `Collapse ${workspace.name}`}
                aria-expanded={!isCollapsed}
                onClick={() => onToggleCollapsed(workspace.id)}
              >
                {isCollapsed ? "▸" : "▾"}
              </button>
              <button className={styles.appName} onClick={() => onSelectWorkspace(workspace.id)} title={workspace.root}>
                <span className={styles.nameText}>{workspace.name}</span>
                <StatusDot rollup={workspaceRollup(workspace, stateOf)} />
              </button>
            </div>
            {!isCollapsed && (
              <>
                {workspace.terminals.map((t) => (
                  <button
                    key={t.id}
                    className={`${styles.termRow} ${
                      workspace.id === selectedWorkspaceId && t.id === selectedTerminalId ? styles.termSelected : ""
                    }`}
                    onClick={() => onSelectTerminal(workspace.id, t.id)}
                  >
                    <StatusDot state={stateOf(t.id)} />
                    <span className={styles.nameText}>{t.name}</span>
                  </button>
                ))}
                <button
                  className={styles.filesRow}
                  aria-label={`Files for ${workspace.name}`}
                  aria-expanded={filesOpen}
                  aria-controls={filesPanelId(workspace.id)}
                  onClick={() => onToggleFiles(workspace.id)}
                >
                  <span className={styles.filesChevron} aria-hidden="true">
                    {filesOpen ? "▾" : "▸"}
                  </span>
                  <span className={styles.nameText}>Files</span>
                </button>
              </>
            )}
            {/* Kept mounted even while its workspace is folded, so Collapse all can expand again
                without re-reading the folder (R3, R4). */}
            <div
              id={filesPanelId(workspace.id)}
              className={styles.filesBody}
              hidden={isCollapsed || !filesMounted || !filesOpen}
            >
              {filesMounted ? renderExplorer?.(workspace.id, filesOpen) : null}
            </div>
          </div>
        );
      })}
    </>
  );
});
