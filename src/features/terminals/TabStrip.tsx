import ZestTabs from "jattac.libs.web.zest-tabs";
import type { MouseEvent as ReactMouseEvent } from "react";
import type { AppDef, TermState } from "../../state/model";
import { terminalPlacement } from "../../state/model";
import { BROWSER_TAB_LABEL } from "../browser/browserTab";
import { GIT_TAB_LABEL } from "../git/gitTab";
import { QUALITY_TAB_LABEL } from "../quality/qualityTab";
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
  /**
   * The workspace's one open Git tab id (R3). Omit it when the Git tab is closed, so a closed Git
   * tab is not shown in the strip.
   */
  gitTabId?: string;
  /** The workspace's one open Quality tab id (R1). Omit it when the Quality tab is closed. */
  qualityTabId?: string;
  onCloseQuality?: () => void;
  /** Close an editor tab from the strip without selecting it first (R1, R4). */
  onCloseEditor?: (id: string) => void;
  /** Hide a terminal tab from the strip for the session; the shell keeps running (R1, R2, R5). */
  onCloseTerminal?: (id: string) => void;
  /** Remove the Console group tab from the strip; every console keeps running (R1, R2). */
  onCloseConsole?: () => void;
  /**
   * The workspace's visible tab order, e.g. by recency (R6). Ids not present are ignored and any
   * tab missing from the list keeps its kind-grouped place, so existing callers keep their order.
   */
  order?: readonly string[];
  /** Double-clicking blank strip space asks for the new-tab chooser (R8). */
  onNewTab?: () => void;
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
  consoleTabId,
  consoleState,
  editors = [],
  activeTabId,
  browserTabId,
  onCloseEditor,
  onCloseTerminal,
  onCloseConsole,
  gitTabId,
  qualityTabId,
  onCloseQuality,
  order,
  onNewTab,
}: Props) {
  const items = [
    ...workspace.terminals
      .filter((t) => terminalPlacement(t) === "tab")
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
    ...(gitTabId
      ? [
          {
            value: gitTabId,
            label: (
              <span className={`${styles.label} ${styles.gitLabel}`} title="Git tools for this workspace">
                <span className={styles.gitIcon} aria-hidden="true">
                  ⎇
                </span>
                <span>{GIT_TAB_LABEL}</span>
              </span>
            ),
          },
        ]
      : []),
    ...(qualityTabId
      ? [
          {
            value: qualityTabId,
            label: (
              <span className={`${styles.label} ${styles.qualityLabel}`} title="Check this workspace's changed code">
                <span className={styles.qualityIcon} aria-hidden="true">
                  ✓
                </span>
                <span>{QUALITY_TAB_LABEL}</span>
                <TabCloseButton label={`Close ${QUALITY_TAB_LABEL}`} onClick={() => onCloseQuality?.()} />
              </span>
            ),
          },
        ]
      : []),
  ];
  const active = activeTabId ?? (selectedTerminalId ?? "");

  const ordered = (() => {
    if (!order) return items;
    const byId = new Map(items.map((item) => [item.value, item]));
    const seen = new Set<string>();
    const out: typeof items = [];
    for (const id of order) {
      const item = byId.get(id);
      if (item && !seen.has(id)) {
        seen.add(id);
        out.push(item);
      }
    }
    for (const item of items) {
      if (!seen.has(item.value)) {
        seen.add(item.value);
        out.push(item);
      }
    }
    return out;
  })();

  const onDoubleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!onNewTab) return;
    const target = e.target;
    if (
      target instanceof Element &&
      target.closest('[role="tab"], button, input, select, textarea, a, [role="button"]')
    ) {
      return;
    }
    onNewTab();
  };

  return (
    <div className={styles.strip} onDoubleClick={onDoubleClick}>
      <div className={styles.tabs}>
        {ordered.length > 0 && <ZestTabs id={`tabs-${workspace.id}`} items={ordered} activeValue={active} onChange={onSelect} />}
      </div>
    </div>
  );
}
