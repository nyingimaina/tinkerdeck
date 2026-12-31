import type { ReactNode } from "react";
import { canStart, canStop, type TermState } from "../../state/model";
import styles from "./WorkspaceTabActions.module.css";

/** The kind of workspace tab currently selected, or null when no tab is selected. */
export type WorkspaceTabActionKind = "terminal" | "console" | "browser" | "editor" | "git" | "quality" | null;

interface Props {
  /** Only a terminal or editor tab has top-bar action buttons; Console, Browser, Git and Quality have none. */
  kind: WorkspaceTabActionKind;
  /** The selected terminal's state; Start/Stop/Restart follow its enabled rules. */
  terminalState?: TermState | null;
  onStart?: () => void;
  onStop?: () => void;
  onRestart?: () => void;
  /** Save, Save as and (when previewable) Raw/Preview, built by the caller for the selected editor. */
  editorActions?: ReactNode;
}

/**
 * The top bar's tab-action slot (R2): the same Start/Stop/Restart controls with the same enabled
 * states moved out of the tab strip, or the editor actions toolbar for an editor tab. Selecting a
 * Console, Browser, Git or no tab shows no terminal or editor action buttons.
 */
export function WorkspaceTabActions({ kind, terminalState, onStart, onStop, onRestart, editorActions }: Props) {
  if (kind === "editor") {
    if (editorActions === undefined || editorActions === null) return null;
    return (
      <div className={styles.editorActions} role="toolbar" aria-label="Editor actions">
        {editorActions}
      </div>
    );
  }
  if (kind !== "terminal") return null;
  return (
    <div className={styles.actions} role="group" aria-label="Terminal actions">
      <button onClick={onStart} disabled={!terminalState || !canStart(terminalState)}>
        ▶ Start
      </button>
      <button onClick={onStop} disabled={!terminalState || !canStop(terminalState)}>
        ■ Stop
      </button>
      <button onClick={onRestart} disabled={!terminalState || !(canStart(terminalState) || canStop(terminalState))}>
        ↻ Restart
      </button>
    </div>
  );
}
