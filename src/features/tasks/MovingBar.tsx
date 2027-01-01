import styles from "./MovingBar.module.css";

/**
 * The sign that work is alive when there is no percentage to show. Give `name` where it is the task's
 * only progress bar; without one it is decoration and screen readers skip it.
 */
export function MovingBar({ name }: { name?: string }) {
  return name ? (
    <span className={styles.moving} role="progressbar" aria-label={name} />
  ) : (
    <span className={styles.moving} aria-hidden="true" />
  );
}
