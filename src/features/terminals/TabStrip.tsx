import type { ReactNode } from "react";
import ZestTabs from "jattac.libs.web.zest-tabs";
import { canStart, canStop, type AppDef, type TermState } from "../../state/model";
import { isConsoleId } from "../../state/console";
import { BROWSER_TAB_LABEL } from "../browser/browserTab";
import { StatusDot } from "./StatusDot";
import { TabCloseButton } from "./TabCloseButton";
import styles from "./TabStrip.module.css";

/** The bit of an open editor the strip needs: its id, readable label and unsaved mark (R1, R4). */
export interface TabStripEditor {
  id: string;
  title: string;
  dirty: boolean;
}

interface Props {
  workspace: AppDef;
  selectedTerminalId: string | null;
  stateOf: (terminalId: string) => TermState;
  /** Called with a terminal id, `consoleTabId` for the Console, or an editor id (the parent decides). */
  onSelect: (tabId: string) => void;
  onStart: () => void;
  onStop: () => void;
  onRestart: () => void;
  /** The Console tab group of this workspace. Omit to hide the Console tab. */
  consoleTabId?: string;
  /** State shown by the Console tab: the worst/most-alive of its instances. */
  consoleState?: TermState;
  /** The editor tabs filed under this workspace, shown beside its terminals and Console (R1, R4). */
  editors?: TabStripEditor[];
  /** The one selected tab of this workspace: a terminal, the Console group or an editor (R1). */
  activeTabId?: string | null;
  /**
   * The workspace's one Browser tab id (R1). Omit it and the strip has exactly the tabs it always
   * had, so every existing caller keeps its behaviour.
   */
  browserTabId?: string;
  /** Close an editor tab from the strip without selecting it first (R1, R4). */
  onCloseEditor?: (id: string) => void;
  /** Hide a terminal tab from the strip for the session; the shell keeps running (R1, R2, R5). */
  onCloseTerminal?: (id: string) => void;
  /** Remove the Console group tab from the strip; every console keeps running (R1, R2). */
  onCloseConsole?: () => void;
  /** Terminal tabs hidden for this session, filtered out of the strip (R1, R5). */
  hiddenTerminalIds?: readonly string[];
  /**
   * What the action slot offers while an editor tab is the selected tab: Save, Save as and
   * Raw/Preview (R11). When omitted the terminal actions stay in place, so a strip with editor
   * tabs still behaves as it always has.
   */
  editorActions?: ReactNode;
}

/**
 * The workspace's one tab strip: its terminals, the Console group and its editor tabs (R1, R4, R5).
 * It is the only tab list inside a workspace; there is no owner side pane, and every tab is
 * reachable by keyboard through ZestTabs. Buttons are disabled, never hidden.
 */
export function TabStrip({
  workspace,
  selectedTerminalId,
  stateOf,
  onSelect,
  onStart,
  onStop,
  onRestart,
  consoleTabId,
  consoleState,
  editors = [],
  activeTabId,
  browserTabId,
  onCloseEditor,
  onCloseTerminal,
  onCloseConsole,
  hiddenTerminalIds = [],
  editorActions,
}: Props) {
  const hidden = new Set(hiddenTerminalIds);
  const editorActive = !!activeTabId && editors.some((e) => e.id === activeTabId);
  const browserActive = !!browserTabId && activeTabId === browserTabId;
  const showEditorActions = editorActive && editorActions !== undefined;
  const current = !editorActive && !browserActive && selectedTerminalId ? stateOf(selectedTerminalId) : null;
  const onConsole = !editorActive && !browserActive && !!selectedTerminalId && isConsoleId(selectedTerminalId);
  const items = [
    ...workspace.terminals
      .filter((t) => !hidden.has(t.id))
      .map((t) => ({
        value: t.id,
        label: (
          <span className={styles.label}>
            <StatusDot state={stateOf(t.id)} />
            <span>{t.name}</span>
            <TabCloseButton label={`Close ${t.name}`} onClick={() => onCloseTerminal?.(t.id)} />
          </span>
        ),
      })),
    ...(consoleTabId
      ? [
          {
            value: consoleTabId,
            label: (
              <span className={`${styles.label} ${styles.consoleLabel}`} title="Shells for git and anything else">
                <StatusDot state={consoleState ?? { kind: "stopped" }} />
                <span>&gt;_ Console</span>
                <TabCloseButton label="Close Console" onClick={() => onCloseConsole?.()} />
              </span>
            ),
          },
        ]
      : []),
    ...editors.map((e) => ({
      value: e.id,
      label: (
        <span className={`${styles.label} ${styles.editorLabel}`} title={e.title}>
          <span className={styles.editorName}>{e.title}</span>
          {e.dirty && <span className={styles.dirty} role="img" aria-label="unsaved changes kept">●</span>}
          <TabCloseButton label={`Close ${e.title}`} onClick={() => onCloseEditor?.(e.id)} />
        </span>
      ),
    })),
    ...(browserTabId
      ? [
          {
            value: browserTabId,
            label: (
              <span className={`${styles.label} ${styles.browserLabel}`} title="Open a website in this workspace">
                <span className={styles.browserIcon} aria-hidden="true">
                  ◫
                </span>
                <span>{BROWSER_TAB_LABEL}</span>
              </span>
            ),
          },
        ]
      : []),
  ];
  const active = activeTabId ?? (onConsole && consoleTabId ? consoleTabId : (selectedTerminalId ?? ""));

  return (
    <div className={styles.strip}>
      <div className={styles.tabs}>
        {items.length > 0 && <ZestTabs id={`tabs-${workspace.id}`} items={items} activeValue={active} onChange={onSelect} />}
      </div>
      <div className={styles.actions}>
        {showEditorActions ? (
          <div className={styles.editorActions} role="toolbar" aria-label="Editor actions">
            {editorActions}
          </div>
        ) : (
          <>
            <button onClick={onStart} disabled={!current || !canStart(current)}>
              ▶ Start
            </button>
            <button onClick={onStop} disabled={!current || !canStop(current)}>
              ■ Stop
            </button>
            <button onClick={onRestart} disabled={!current || !(canStart(current) || canStop(current))}>
              ↻ Restart
            </button>
          </>
        )}
      </div>
    </div>
  );
}
