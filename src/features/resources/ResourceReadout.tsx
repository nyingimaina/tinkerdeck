// The footer status-strip resource readout: a muted 12px tabular-numeral button directly left of
// the version that opens the breakdown pane (R8, R10). It reads the live sample from context so a
// 2-second tick re-renders only this control.
import type { Ref } from "react";
import {
  formatCpuPercent,
  formatFigures,
  formatMemory,
  RESOURCE_BREAKDOWN_PANE_ID,
  usageStateText,
} from "./resourceFormat";
import { useResourceUsage } from "./ResourceUsageProvider";
import styles from "./ResourceReadout.module.css";

export interface ResourceReadoutProps {
  /** Whether the breakdown pane is currently open. */
  open: boolean;
  /** Toggles the breakdown pane; clicking the control again closes it (R9). */
  onToggle: () => void;
  /** Lets the pane return focus here when it closes. */
  buttonRef?: Ref<HTMLButtonElement>;
}

export function ResourceReadout({ open, onToggle, buttonRef }: ResourceReadoutProps) {
  const usage = useResourceUsage();
  const message = usageStateText(usage.state);
  const cpu = formatCpuPercent(usage.total.cpuPercent);
  const memory = formatMemory(usage.total.memoryBytes);
  const label = message ? `Resource usage: ${message}` : `Resource usage: ${formatFigures(usage.total)}`;

  return (
    <button
      ref={buttonRef}
      type="button"
      className={styles.readout}
      onClick={onToggle}
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls={RESOURCE_BREAKDOWN_PANE_ID}
      title="Resource usage breakdown"
    >
      {message ? (
        <span className={styles.message}>{message}</span>
      ) : (
        <>
          <span className={styles.cpu}>{cpu}</span>
          <span className={styles.separator} aria-hidden="true">
            {"\u00b7"}
          </span>
          <span className={styles.memory}>{memory}</span>
        </>
      )}
    </button>
  );
}
