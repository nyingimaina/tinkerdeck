import type { MouseEvent as ReactMouseEvent } from "react";
import styles from "./TabCloseButton.module.css";

interface Props {
  /** Accessible name, e.g. "Close b.ts" or "Close Console". */
  label: string;
  onClick: () => void;
  /** Optional hover tooltip; defaults to the accessible label. */
  title?: string;
}

/**
 * The workspace strip's close control (R2): a drawn X, centred in a fixed flex box on a soft warm
 * pill. It stops the click before the surrounding tab can select or reopen what was just closed.
 */
export function TabCloseButton({ label, onClick, title }: Props) {
  const stopAndClose = (e: ReactMouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    onClick();
  };
  return (
    <button
      type="button"
      className={styles.close}
      aria-label={label}
      title={title ?? label}
      onClick={stopAndClose}
    >
      <span className={styles.glyph} aria-hidden="true">
        <svg viewBox="0 0 10 10" width="10" height="10" focusable="false" aria-hidden="true">
          <path
            d="M1.5 1.5 L8.5 8.5 M8.5 1.5 L1.5 8.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </span>
    </button>
  );
}
