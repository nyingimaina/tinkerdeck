import { memo } from "react";
import { isExecutable, rollup, type AppDef, type Rollup, type TermState } from "../../state/model";
import { StatusDot } from "../terminals/StatusDot";
import styles from "./Sidebar.module.css";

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
  /** Which workspaces are folded. Owned by Sidebar so it survives a pane collapse/expand. */
  collapsed: Record<string, boolean>;
  onToggleCollapsed: (workspaceId: string) => void;
}

/**
 * The Workspaces tab's content: the Home row and every workspace with its terminals, exactly as the
 * sidebar showed it before the tabs. Memoised so switching to Files and back never reconciles
 * the (possibly 500-row) list (R1, R2, R4).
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
  collapsed,
  onToggleCollapsed,
}: Props) {
  return (
    <>
      {onHome && (
        <button className={`${styles.homeRow} ${homeActive ? styles.selected : ""}`} onClick={onHome} aria-current={homeActive ? "page" : undefined}>
          {" "}Home
        </button>
      )}
      {workspaces.map((workspace) => {
        const isCollapsed = collapsed[workspace.id];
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
            {!isCollapsed &&
              workspace.terminals.map((t) => (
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
          </div>
        );
      })}
    </>
  );
});
