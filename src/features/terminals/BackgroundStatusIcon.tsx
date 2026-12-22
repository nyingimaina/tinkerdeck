// The semantic status icon on every FAB and footer background-terminal entry (R9, A1). Each
// status has its own SVG shape and accessible text label, animated where possible, so status is
// never conveyed by colour or motion alone. Rendering it touches no terminal state.
import { memo } from "react";
import type { TermState } from "../../state/model";
import { backgroundStatus, type BackgroundStatus, type BackgroundStatusKind } from "./backgroundStatus";
import styles from "./BackgroundStatusIcon.module.css";

interface Props {
  state: TermState | null | undefined;
  /** True only while an opt-in stdin prompt is pending for this terminal (A1, R9). */
  pendingInput?: boolean;
  /** Precomputed status from a memoized row, so one entry maps its status once (R17). */
  status?: BackgroundStatus;
  className?: string;
}

function Shape({ kind }: { kind: BackgroundStatusKind }) {
  switch (kind) {
    case "error":
      return (
        <>
          <path
            d="M8 1.5 14.5 8 8 14.5 1.5 8Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <path
            d="M5.7 5.7l4.6 4.6m0-4.6-4.6 4.6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </>
      );
    case "working":
      return (
        <>
          <circle
            cx="8"
            cy="8"
            r="5.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            opacity="0.3"
          />
          <path
            className={styles.spin}
            d="M8 2.5a5.5 5.5 0 0 1 5.5 5.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </>
      );
    case "finished":
      return (
        <>
          <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path
            d="M5.3 8.2l1.9 1.9 3.5-3.9"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );
    case "stopped":
      return (
        <>
          <rect
            x="2.5"
            y="2.5"
            width="11"
            height="11"
            rx="2.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
          />
          <path
            d="M5.3 8h5.4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </>
      );
    case "input":
      return (
        <>
          <path
            className={styles.pulse}
            d="M3 2.5h10A1.5 1.5 0 0 1 14.5 4v6.5A1.5 1.5 0 0 1 13 12H7.5L4 14.5V12H3A1.5 1.5 0 0 1 1.5 10.5V4A1.5 1.5 0 0 1 3 2.5Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <path d="M8 4.6v3.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="8" cy="9.8" r="0.8" fill="currentColor" />
        </>
      );
  }
}

export const BackgroundStatusIcon = memo(function BackgroundStatusIcon({
  state,
  pendingInput = false,
  status: preset,
  className,
}: Props) {
  const status = preset ?? backgroundStatus(state, pendingInput);
  return (
    <span
      role="img"
      aria-label={status.label}
      title={status.label}
      data-status={status.kind}
      className={`${styles.icon} ${styles[status.kind]} ${className ?? ""}`.trim()}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
        <Shape kind={status.kind} />
      </svg>
    </span>
  );
});
