import styles from "./Finder.module.css";

interface Props {
  /** True when both surfaces search every registered workspace. */
  all: boolean;
  onToggle: () => void;
}

/**
 * The one scope control shared by both surfaces (R3). Its text names the active scope and it
 * exposes that state with aria-pressed, so the choice is never signalled by colour alone.
 */
export function ScopeToggle({ all, onToggle }: Props) {
  return (
    <button
      type="button"
      className={styles.scope}
      aria-pressed={all}
      onClick={onToggle}
      title={all ? "Search every registered workspace" : "Search only the current workspace"}
    >
      {all ? "Scope: all workspaces" : "Scope: current workspace"}
    </button>
  );
}
