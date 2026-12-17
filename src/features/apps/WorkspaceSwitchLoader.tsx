// The playful workspace-switch loading indication (R5).
//
// It is text plus a small bouncing-dots animation, so it is understandable without colour alone
// and announced to assistive technology. The layer ignores pointer events, so it never blocks the
// workspace. The reduced-motion media query removes the animation while keeping the label.
import styles from "./WorkspaceSwitchLoader.module.css";

interface Props {
  /** Render the indication; false renders nothing so nothing covers or focuses the workspace. */
  visible?: boolean;
  /** Accessible name and visible wording. */
  label?: string;
  className?: string;
}

export function WorkspaceSwitchLoader({
  visible = true,
  label = "Switching workspace…",
  className,
}: Props) {
  if (!visible) return null;
  return (
    <div
      className={`${styles.loader} ${className ?? ""}`.trim()}
      role="status"
      aria-live="polite"
      aria-label={label}
    >
      <span className={styles.dots} aria-hidden="true">
        <span className={styles.dot} />
        <span className={styles.dot} />
        <span className={styles.dot} />
      </span>
      <span className={styles.label}>{label}</span>
    </div>
  );
}
