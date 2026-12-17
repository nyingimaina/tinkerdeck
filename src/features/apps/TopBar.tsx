import type { ReactNode } from "react";
import { appButton, type AppDef, type TermState } from "../../state/model";
import { UtilitiesMenu } from "./UtilitiesMenu";
import styles from "./TopBar.module.css";

interface Props {
  /** The workspace on screen in an app view; null/omitted on Home and the editor view. */
  workspace?: AppDef | null;
  /** States of the workspace's executable terminals, for Start all / Stop all. */
  workspaceStates?: TermState[];
  onStartAll?: () => void;
  onStopAll?: () => void;
  onEdit?: () => void;
  /** The selected workspace tab's action slot (WorkspaceTabActions), rendered beside the controls. */
  tabActions?: ReactNode;
  /** Opens the current workspace's single Git tab. Omitted where there is no workspace. */
  onGit?: () => void;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  /** Opens the Settings dialog (R9). */
  onSettings: () => void;
  onAddWorkspace: () => void;
  addDisabled?: boolean;
  editorActive: boolean;
  onEditor: () => void;
  onCheckUpdates: () => void;
  updatesBusy: boolean;
  /** The version of an update waiting to be installed, so it stays noticeable while Updates is hidden. */
  updateAvailable?: string | null;
  onRefresh: () => void;
  onHakiri: () => void;
  onHelp: () => void;
}

/**
 * The window's top bar. Controls live in named groups: Brand (identity and the sidebar toggle),
 * Workspace (Start/Stop all, Edit, Git), Tab actions, Settings (one button opening the Settings
 * dialog for Shell, Theme, light/dark, Motion, Git and Updates), Create (+ Workspace) and Utilities
 * (the advanced Editor, Updates, Refresh, Settings, Hakiri and Help commands behind one menu).
 */
export function TopBar({
  workspace,
  workspaceStates = [],
  onStartAll,
  onStopAll,
  onEdit,
  tabActions,
  onGit,
  sidebarCollapsed,
  onToggleSidebar,
  onSettings,
  onAddWorkspace,
  addDisabled,
  editorActive,
  onEditor,
  onCheckUpdates,
  updatesBusy,
  updateAvailable,
  onRefresh,
  onHakiri,
  onHelp,
}: Props) {
  const workspaceMode = workspace ? appButton(workspaceStates) : "start";
  const workspaceDisabled = !!workspace && workspace.terminals.length === 0;

  return (
    <header className={styles.top}>
      <div className={styles.group} role="group" aria-label="Brand">
        <button
          className={styles.iconBtn}
          onClick={onToggleSidebar}
          aria-label={sidebarCollapsed ? "Show sidebar" : "Hide sidebar"}
          title="Toggle sidebar (Ctrl+B)"
        >
          ☰
        </button>
        <img src="/icon.svg" alt="" width="24" height="24" />
        {workspace ? (
          <span className={styles.brand} title={workspace.root}>
            {workspace.name}
          </span>
        ) : (
          <span className={styles.brand}>Tinkerdeck</span>
        )}
      </div>

      {workspace && (
        <div className={styles.group} role="group" aria-label="Workspace">
          {workspaceMode === "start" ? (
            <button className={styles.startAll} onClick={onStartAll} disabled={workspaceDisabled}>
              ▶ Start all
            </button>
          ) : (
            <button className={styles.stopAll} onClick={onStopAll}>
              ■ Stop all
            </button>
          )}
          <button onClick={onEdit} aria-label={`Edit ${workspace.name}`} title="Edit this workspace">
            ⚙
          </button>
          {onGit && (
            <button onClick={onGit} title="Open Git tab">
              Git
            </button>
          )}
        </div>
      )}

      {workspace && (
        <div className={styles.group} role="group" aria-label="Tab actions">
          {tabActions}
        </div>
      )}

      <span className={styles.spacer} />

      <div className={styles.group} role="group" aria-label="Settings">
        <button onClick={onSettings} aria-label="Settings" title="Settings">
          <span aria-hidden="true">⚙</span> Settings
        </button>
      </div>

      <div className={styles.group} role="group" aria-label="Create">
        <button className={styles.add} onClick={onAddWorkspace} disabled={addDisabled}>
          + Workspace
        </button>
      </div>

      <UtilitiesMenu
        editorActive={editorActive}
        onEditor={onEditor}
        onCheckUpdates={onCheckUpdates}
        updatesBusy={updatesBusy}
        updateAvailable={updateAvailable ?? null}
        onRefresh={onRefresh}
        onSettings={onSettings}
        onHakiri={onHakiri}
        onHelp={onHelp}
      />
    </header>
  );
}
