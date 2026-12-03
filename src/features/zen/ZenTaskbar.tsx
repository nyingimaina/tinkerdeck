import { useMemo, useRef, type KeyboardEvent } from "react";
import { stateLabel, type AppDef, type TermState } from "../../state/model";
import { StatusDot } from "../terminals/StatusDot";
import { zenGroups } from "./zenGroups";
import styles from "./ZenTaskbar.module.css";

interface Props {
  /** Every workspace, so terminals of workspaces other than the one on screen are listed (R3). */
  apps: AppDef[];
  /** The live terminal map the window already has; the taskbar never polls or keeps its own copy (A3). */
  stateOf: (terminalId: string) => TermState;
  /** Switch to the workspace and show that terminal, without starting or stopping anything (R3). */
  onSelectTerminal: (appId: string, terminalId: string) => void;
  /** Open the existing command palette as the start menu; it carries Exit zen mode (R4). */
  onOpenStartMenu: () => void;
}

const MOVE_KEYS = new Set(["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"]);

/**
 * The zen-mode strip: one Start menu control, then every running terminal grouped by workspace.
 * It is rendered only while zen is on and is purely a view over the live launcher state, so
 * selecting an entry switches work without unmounting, restarting or duplicating a terminal
 * (R1, R3). Colour is never the only signal: each entry writes its state as text beside the
 * existing StatusDot (R3), and the grouping is memoised on the workspace and state inputs (A3).
 */
export function ZenTaskbar({ apps, stateOf, onSelectTerminal, onOpenStartMenu }: Props) {
  const groups = useMemo(() => zenGroups(apps, stateOf), [apps, stateOf]);
  const strip = useRef<HTMLElement>(null);
  const total = groups.reduce((n, g) => n + g.terminals.length, 0);

  // Roving focus across entries: Tab reaches them natively and the arrow keys move between them
  // without changing which terminal is running or where the terminal's own focus is until chosen.
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (!MOVE_KEYS.has(e.key)) return;
    const buttons = Array.from(strip.current?.querySelectorAll<HTMLButtonElement>("[data-zen-entry]") ?? []);
    if (buttons.length === 0) return;
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (current < 0) return;
    e.preventDefault();
    let next = current;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (current + 1) % buttons.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (current - 1 + buttons.length) % buttons.length;
    else if (e.key === "Home") next = 0;
    else next = buttons.length - 1;
    buttons[next].focus();
  };

  return (
    <section ref={strip} className={styles.taskbar} aria-label="Running terminals" onKeyDown={onKeyDown}>
      <button
        type="button"
        className={styles.start}
        onClick={onOpenStartMenu}
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+Shift+P"
      >
        <span>Start menu</span>
        <kbd className={styles.kbd} aria-hidden="true">
          Ctrl+Shift+P
        </kbd>
      </button>

      {groups.length === 0 ? (
        <p className={styles.empty} role="status">
          No running terminals
        </p>
      ) : (
        <>
          <p className={styles.srOnly} role="status">
            {total} running terminal{total === 1 ? "" : "s"} in {groups.length} workspace
            {groups.length === 1 ? "" : "s"}
          </p>
          <div className={styles.groups}>
            {groups.map((group) => (
              <div
                key={group.appId}
                className={styles.group}
                role="group"
                aria-label={`${group.appName}: ${group.terminals.length} running`}
              >
                <span className={styles.groupName} aria-hidden="true">
                  {group.appName}
                </span>
                <span
                  className={styles.groupCount}
                  aria-hidden="true"
                  title={`${group.terminals.length} running`}
                >
                  {group.terminals.length}
                </span>
                <ul className={styles.entries}>
                  {group.terminals.map((terminal) => (
                    <li key={terminal.terminalId} className={styles.entryItem}>
                      <button
                        type="button"
                        data-zen-entry=""
                        className={styles.entry}
                        aria-label={`${terminal.appName}: ${terminal.terminalName}, ${stateLabel(terminal.state)}`}
                        onClick={() => onSelectTerminal(terminal.appId, terminal.terminalId)}
                      >
                        <StatusDot state={terminal.state} />
                        <span className={styles.terminalName}>{terminal.terminalName}</span>
                        <span className={styles.stateText} aria-hidden="true">
                          {stateLabel(terminal.state)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
