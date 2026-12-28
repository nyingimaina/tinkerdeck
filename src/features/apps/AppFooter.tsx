import type { ReactNode } from "react";
import styles from "./AppFooter.module.css";

interface Props {
  version: string;
  /** The sidebar's expanded/collapsed state, shared with the Ctrl+B toggle (R6). */
  sidebarCollapsed?: boolean;
  /** Toggles the sidebar: the same handler Ctrl+B calls, so the two cannot disagree (R6). */
  onToggleSidebar?: () => void;
  /** The current workspace's Git branch name, shown only when it has a repository and a branch (R4). */
  branch?: string | null;
  /** Opens or selects the current workspace's Git tab from the branch control (R4). */
  onOpenGit?: () => void;
  /** The current workspace's background-terminal menu, shown beside the branch control (R1, R5, A2). */
  backgroundMenu?: ReactNode;
  /** The resource readout control, shown immediately left of the version when enabled (R8). */
  resourceReadout?: ReactNode;
}

/**
 * The persistent status strip R2 keeps. It shows the app version, plus one sidebar toggle
 * that shares its state and handler with Ctrl+B so the two stay in step (R6). Hiding
 * optional parts never hides the footer.
 */
export function AppFooter({
  version,
  sidebarCollapsed = false,
  onToggleSidebar,
  branch,
  onOpenGit,
  backgroundMenu,
  resourceReadout,
}: Props) {
  return (
    <footer className={styles.footer} role="contentinfo" aria-label="Status">
      <span className={styles.name}>Tinkerdeck</span>
      {onToggleSidebar && (
        <button
          type="button"
          className={styles.toggle}
          onClick={onToggleSidebar}
          aria-label="Toggle sidebar"
          aria-pressed={sidebarCollapsed}
          title="Toggle sidebar (Ctrl+B)"
        >
          <span className={styles.toggleIcon} aria-hidden="true">
            {sidebarCollapsed ? "»" : "«"}
          </span>
          <span>Sidebar</span>
        </button>
      )}
      {branch && (
        <button
          type="button"
          className={styles.branch}
          onClick={onOpenGit}
          title={`Current branch ${branch}. Open the Git tab.`}
        >
          <span className={styles.branchIcon} aria-hidden="true">
            {"\u2387"}
          </span>
          <span className={styles.branchName}>{branch}</span>
        </button>
      )}
      {backgroundMenu}
      <span className={styles.spacer} />
      {resourceReadout ? <span className={styles.readoutSlot}>{resourceReadout}</span> : null}
      <span className={styles.version} title="Tinkerdeck version">
        {version ? `v${version}` : "version unknown"}
      </span>
    </footer>
  );
}
