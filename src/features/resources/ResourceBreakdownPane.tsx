// The animated slide-up resource breakdown pane (R9, R10). It stays mounted so closing can slide
// out, sits above the footer without covering it, reads the live sample from context, and shows
// the core's Measuring/Unavailable state message instead of blank or stale rows.
import { useEffect, useMemo, useRef, type RefObject } from "react";
import type { UsageFigures } from "../../api/resources";
import type { AppDef } from "../../state/model";
import {
  BASE_GROUP_NAME,
  buildBreakdownRows,
  formatCpuPercent,
  formatMemory,
  RESOURCE_BREAKDOWN_PANE_ID,
  usageStateText,
} from "./resourceFormat";
import { useResourceUsage } from "./ResourceUsageProvider";
import styles from "./ResourceBreakdownPane.module.css";

export interface ResourceBreakdownPaneProps {
  /** Whether the pane is open; toggling this drives the slide transition. */
  open: boolean;
  /** The workspace on screen; its row is always first, even with zero usage (R9). */
  currentWorkspaceId: string | null;
  /** Every configured workspace, in config order, for labels and ordering (R9). */
  workspaces: readonly AppDef[];
  /** Closes the pane from Escape, an outside click or the Close button. */
  onClose: () => void;
  /** The footer control that opened the pane; outside clicks on it are left to toggle, and focus returns here. */
  triggerRef?: RefObject<HTMLElement | null>;
}

function RowFigures({ figures }: { figures: UsageFigures }) {
  return (
    <>
      <span key={`cpu:${figures.cpuPercent}`} className={styles.value}>
        {formatCpuPercent(figures.cpuPercent)}
      </span>
      <span key={`memory:${figures.memoryBytes}`} className={styles.value}>
        {formatMemory(figures.memoryBytes)}
      </span>
    </>
  );
}

export function ResourceBreakdownPane({
  open,
  currentWorkspaceId,
  workspaces,
  onClose,
  triggerRef,
}: ResourceBreakdownPaneProps) {
  const usage = useResourceUsage();
  const paneRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const message = usageStateText(usage.state);
  const rows = useMemo(
    () => (usage.state === "ready" ? buildBreakdownRows(usage, currentWorkspaceId, workspaces) : []),
    [usage, currentWorkspaceId, workspaces],
  );

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    };
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (paneRef.current?.contains(target)) return;
      if (triggerRef?.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [open, onClose, triggerRef]);

  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      closeRef.current?.focus();
    } else if (wasOpen.current) {
      wasOpen.current = false;
      triggerRef?.current?.focus();
    }
  }, [open, triggerRef]);

  const titleId = `${RESOURCE_BREAKDOWN_PANE_ID}-title`;

  return (
    <aside
      id={RESOURCE_BREAKDOWN_PANE_ID}
      ref={paneRef}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      aria-hidden={!open}
      data-open={open ? "true" : "false"}
      className={`${styles.pane} ${open ? styles.open : ""}`}
    >
      <header className={styles.header}>
        <div className={styles.heading}>
          <h2 id={titleId} className={styles.title}>
            Resource usage
          </h2>
          {usage.state === "ready" && (
            <span className={styles.total} aria-label="Total resource usage">
              <RowFigures figures={usage.total} />
            </span>
          )}
        </div>
        <button
          ref={closeRef}
          type="button"
          className={styles.close}
          onClick={onClose}
          aria-label="Close resource breakdown"
        >
          <span aria-hidden="true">{"\u00d7"}</span>
        </button>
      </header>

      {message ? (
        <p className={styles.stateMessage} role="status">
          {message}
        </p>
      ) : (
        <ul className={styles.rows} aria-label="Resource usage by group">
          {rows.map((row) => (
            <li
              key={row.key}
              className={`${styles.row} ${row.current ? styles.currentRow : ""} ${
                row.kind === "base" ? styles.baseRow : ""
              }`}
              aria-label={row.kind === "base" ? `${BASE_GROUP_NAME} base usage` : undefined}
            >
              <span className={styles.rowLabel}>{row.label}</span>
              <span className={styles.figures}>
                <RowFigures figures={row} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
