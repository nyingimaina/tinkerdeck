import { memo, type ReactNode } from "react";
import { isExecutable, rollup, type AppDef, type Rollup, type TermState } from "../../state/model";
import { StatusDot } from "../terminals/StatusDot";
import styles from "./Sidebar.module.css";

/** The session-only fold state for one workspace: the group and its Files row. */
export interface WorkspaceFold {
  collapsed?: boolean;
  filesMounted?: boolean;
  filesOpen?: boolean;
}

/** Stable id so a Files row can point its aria-controls at the panel it opens (R2, R3). */
export const filesPanelId = (workspaceId: string): string => `sidebar-files-${workspaceId}`;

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
  /** Adds a Home entry at the top when provided. */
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
}: Props) {
  return (
    <>
      {onHome && (
        <button className={`${styles.homeRow} ${homeActive ? styles.selected : ""}`} onClick={onHome} aria-current={homeActive ? "page" : undefined}>
          {" "}Home
        </button>
      )}
      {workspaces.map((workspace) => {
        const fold = folds[workspace.id] ?? {};
        const isCollapsed = !!fold.collapsed;
        const filesMounted = !!fold.filesMounted;
        const filesOpen = !!fold.filesOpen;
        return (
          <div key={workspace.id} className={styles.group}>
            <div className={`${styles.appRow} ${workspace.id === selectedWorkspaceId ? styles.selected : ""}`}>
              <button
                className={styles.chevron}
                aria-label={isCollapsed ? `Expand ${workspace.name}` : `Collapse ${workspace.name}`}
                aria-expanded={!isCollapsed}
                onClick={() => onToggleCollapsed(workspace.id)}
              >
                {isCollapsed ? "?" : ""}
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
