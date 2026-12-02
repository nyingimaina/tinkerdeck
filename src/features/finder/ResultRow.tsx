import { forwardRef, type ButtonHTMLAttributes } from "react";
import styles from "./Finder.module.css";

export interface ResultRowProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** The workspace the file belongs to. */
  workspaceName: string;
  /** The path relative to that workspace root; shown in full to assistive technology. */
  relative: string;
  /** The full path, used as the hover title where the relative path is shortened on screen. */
  fullPath: string;
  /** The matching line, already shortened by the core (search results only). */
  snippet?: string;
}

/**
 * One finder result row (R1, R2): the workspace name, the relative path and, for a content match,
 * the snippet. A long path is shortened on screen by CSS while its full text stays in the DOM for a
 * screen reader and in the title for hover.
 */
export const ResultRow = forwardRef<HTMLButtonElement, ResultRowProps>(function ResultRow(
  { workspaceName, relative, fullPath, snippet, ...rest },
  ref,
) {
  return (
    <button
      {...rest}
      ref={ref}
      type="button"
      className={styles.row}
      title={fullPath}
      aria-label={
        snippet === undefined
          ? `${workspaceName} ${relative}`
          : `${workspaceName} ${relative}, line match: ${snippet}`
      }
    >
      <span className={styles.workspace}>{workspaceName}</span>
      <span className={styles.path}>{relative}</span>
      {snippet !== undefined && <span className={styles.snippet}>{snippet}</span>}
    </button>
  );
});
