import { appButton, type AppDef, type TermState } from "../../state/model";
import styles from "./WorkspaceHeader.module.css";

interface Props {
  workspace: AppDef;
  states: TermState[];
  onStartAll: () => void;
  onStopAll: () => void;
  onEdit: () => void;
}

export function WorkspaceHeader({ workspace, states, onStartAll, onStopAll, onEdit }: Props) {
  const mode = appButton(states);
  const disabled = workspace.terminals.length === 0;
  return (
    <header className={styles.header}>
      <h2 className={styles.title} title={workspace.root}>
        {workspace.name}
      </h2>
      {mode === "start" ? (
        <button className={`${styles.btn} ${styles.primary}`} onClick={onStartAll} disabled={disabled}>
          ▶ Start all
        </button>
      ) : (
        <button className={`${styles.btn} ${styles.danger}`} onClick={onStopAll}>
          ■ Stop all
        </button>
      )}
      <button className={styles.btn} onClick={onEdit} aria-label={`Edit ${workspace.name}`} title="Edit this workspace">
        ⚙
      </button>
    </header>
  );
}
