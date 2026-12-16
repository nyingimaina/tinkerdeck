import type { ReactNode } from "react";
import type { ShellInfo } from "../../api/tauri";
import { appButton, type AppDef, type TermState } from "../../state/model";
import type { Theme } from "../../themes/types";
import { ThemePicker } from "../themes/ThemePicker";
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
  shell: string;
  shells: ShellInfo[];
  onShellChange: (id: string) => void;
  themeKind: "light" | "dark";
  onToggleTheme: () => void;
  themes: Theme[];
  activeThemeId: string;
  onSelectTheme: (id: string) => void;
  onRemoveTheme: (id: string) => void;
  onImportTheme: (text: string, fileName: string) => Promise<string | null>;
  onFindThemes: () => void;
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
 * The window's top bar. Controls live in four named groups: Brand (identity and the
 * sidebar toggle), Appearance (Shell, Theme, light/dark), Create (+ Workspace) and Utilities
 * (the advanced Editor, Updates, Refresh and Help commands behind one menu).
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
  shell,
  shells,
  onShellChange,
  themeKind,
  onToggleTheme,
  themes,
  activeThemeId,
  onSelectTheme,
  onRemoveTheme,
  onImportTheme,
  onFindThemes,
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
  const shellKnown = shells.length === 0 || shells.some((s) => s.id === shell);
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

      <div className={styles.group} role="group" aria-label="Appearance">
        <label className={styles.shellPick}>
          <span>Shell</span>
          <select value={shell} onChange={(e) => onShellChange(e.target.value)}>
            {!shellKnown && <option value={shell}>{shell} (not found)</option>}
            {(shells.length > 0 ? shells : [{ id: shell, name: shell, path: "" }]).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <ThemePicker
          themes={themes}
          activeId={activeThemeId}
          onSelect={onSelectTheme}
          onRemove={onRemoveTheme}
          onImportText={onImportTheme}
          onFind={onFindThemes}
        />
        <button onClick={onToggleTheme} aria-label="Toggle theme" title="Toggle light and dark (Ctrl+Alt+T)">
          {themeKind === "dark" ? "☀" : "☾"}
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
        onHakiri={onHakiri}
        onHelp={onHelp}
      />
    </header>
  );
}
