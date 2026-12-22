// The shared background-terminal menu for both the floating action button (all workspaces) and
// the workspace footer link (current workspace) (R1, R2, R3, R5, R8, R9, A1, A2). Both mounts
// derive their entries from the one saved-placement catalog, open the app's Radix dropdown menu
// pattern with ZestButton triggers, show each entry's semantic status icon, start a row through
// the caller's one handler, and restore only through the row submenu's Move to tab action.
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import ZestButton from "jattac.libs.web.zest-button";
import { Fragment, memo, useCallback, useMemo, useRef, useState } from "react";
import type { TermState } from "../../state/model";
import { backgroundStatus } from "./backgroundStatus";
import { BackgroundStatusIcon } from "./BackgroundStatusIcon";
import {
  backgroundCatalog,
  type BackgroundTerminalEntry,
  type BackgroundWorkspaceSource,
} from "./placement";
import styles from "./BackgroundTerminalMenu.module.css";

export type BackgroundTerminalMenuVariant = "fab" | "footer";

/** Right gutter the main content reserves while the FAB is shown (R3). */
export const FAB_CLEARANCE_PX = 68;

export interface BackgroundTerminalMenuProps {
  /** Saved workspaces; entries come only from their saved Show in FAB placements (A2). */
  apps: readonly BackgroundWorkspaceSource[];
  /** Scopes the footer menu to one workspace; omitting it lists every workspace on the FAB. */
  workspaceId?: string;
  /** Live terminal state, shown as a semantic status icon on each entry (R3, R9). */
  stateOf: (terminalId: string) => TermState;
  /** Session-only marks for terminals with a pending opt-in stdin prompt (R9, A1). */
  pendingInputIds?: ReadonlySet<string>;
  /** Start a background terminal without changing its placement (R1, R3). */
  onStart: (workspaceId: string, terminalId: string) => void;
  /** Restore a FAB terminal to Show In Tab in its workspace (R2). */
  onRestore: (workspaceId: string, terminalId: string) => void;
  variant?: BackgroundTerminalMenuVariant;
}

interface BackgroundTerminalRowProps {
  entry: BackgroundTerminalEntry;
  contextual: boolean;
  state: TermState;
  pendingInput: boolean;
  onStart: (workspaceId: string, terminalId: string) => void;
  onRestore: (workspaceId: string, terminalId: string) => void;
}

/**
 * One menu entry (R16, R17). Memoized on the saved entry and its terminal's state object so a
 * status change redraws only that entry and unchanged entries skip their status work.
 */
const BackgroundTerminalRow = memo(function BackgroundTerminalRow({
  entry,
  contextual,
  state,
  pendingInput,
  onStart,
  onRestore,
}: BackgroundTerminalRowProps) {
  const status = backgroundStatus(state, pendingInput);
  const label = `${entry.terminalName}${contextual ? ` — ${entry.workspaceName}` : ""} — ${status.label}`;
  const title = `${entry.terminalName}${contextual ? ` (${entry.workspaceName})` : ""} — ${status.label}`;
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger
        className={styles.item}
        aria-label={label}
        title={title}
        onClick={() => onStart(entry.workspaceId, entry.terminalId)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onStart(entry.workspaceId, entry.terminalId);
          }
        }}
      >
        <BackgroundStatusIcon
          state={state}
          pendingInput={pendingInput}
          status={status}
          className={styles.dot}
        />
        <svg
          className={styles.chevron}
          viewBox="0 0 16 16"
          width="12"
          height="12"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M6 3l5 5-5 5" />
        </svg>
        <span className={styles.itemName}>{entry.terminalName}</span>
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent
          className={styles.submenu}
          sideOffset={4}
          collisionPadding={8}
        >
          <DropdownMenu.Item
            className={styles.item}
            onSelect={() => onRestore(entry.workspaceId, entry.terminalId)}
          >
            <span className={styles.itemName}>Move to tab</span>
          </DropdownMenu.Item>
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );
});

/**
 * One floating action button or one footer link, shown only when its scope has at least one FAB
 * terminal. Its menu mounts while open, scrolls within the window, truncates long names with the
 * full name kept in the accessible label/title, closes on Escape or a click outside, and returns
 * focus to its trigger. Nothing focuses the trigger on render, so typing in a terminal is never
 * interrupted.
 */
export function BackgroundTerminalMenu({
  apps,
  workspaceId,
  stateOf,
  pendingInputIds,
  onStart,
  onRestore,
  variant = "fab",
}: BackgroundTerminalMenuProps) {
  const scopedApps = useMemo(() => {
    if (variant === "fab") return apps;
    if (!workspaceId) return [];
    return apps.filter((a) => a.id === workspaceId);
  }, [apps, variant, workspaceId]);
  const catalog = useMemo(() => backgroundCatalog(scopedApps), [scopedApps]);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const startRef = useRef(onStart);
  startRef.current = onStart;
  const start = useCallback((workspaceId: string, terminalId: string) => {
    startRef.current(workspaceId, terminalId);
  }, []);
  const restoreRef = useRef(onRestore);
  restoreRef.current = onRestore;
  const restore = useCallback((workspaceId: string, terminalId: string) => {
    restoreRef.current(workspaceId, terminalId);
  }, []);

  const count = catalog.entries.length;
  if (count === 0) return null;

  const contextual = catalog.showWorkspaceLabels;
  const triggerLabel =
    variant === "fab"
      ? `Background terminals (${count})`
      : `Background (${count}) in this workspace`;
  const triggerTitle =
    variant === "fab"
      ? `Background terminals (${count})`
      : `Background terminal shells in this workspace (${count})`;

  const focusTrigger = () => {
    anchor.current?.querySelector<HTMLButtonElement>("button")?.focus();
  };

  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen}>
      <DropdownMenu.Trigger asChild>
        <span
          ref={anchor}
          className={variant === "fab" ? styles.fabAnchor : styles.footerAnchor}
        >
          <ZestButton
            type="button"
            className={variant === "fab" ? styles.fabButton : styles.footerButton}
            aria-label={triggerLabel}
            aria-haspopup="menu"
            aria-expanded={open}
            title={triggerTitle}
            zest={
              variant === "fab"
                ? { buttonStyle: "solid", visualOptions: { size: "md" } }
                : { buttonStyle: "text", visualOptions: { size: "sm" } }
            }
          >
            {variant === "fab" ? (
              <span className={styles.fabIcon} aria-hidden="true">
                <svg
                  viewBox="0 0 24 24"
                  width="20"
                  height="20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  focusable="false"
                >
                  <rect x="3" y="4" width="18" height="16" rx="3" />
                  <path d="M7 9l3 3-3 3" />
                  <path d="M12.5 15H17" />
                </svg>
              </span>
            ) : (
              <span className={styles.footerLabel}>
                Background ({count})
              </span>
            )}
          </ZestButton>
        </span>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className={styles.menu}
          aria-label="Background terminals"
          aria-labelledby={undefined}
          side="top"
          align={variant === "fab" ? "end" : "start"}
          sideOffset={6}
          collisionPadding={8}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            focusTrigger();
          }}
        >
          {open &&
            catalog.groups.map((group, index) => (
            <Fragment key={group.workspaceId}>
              {contextual && index > 0 && <DropdownMenu.Separator className={styles.separator} />}
              <DropdownMenu.Group className={styles.group} aria-label={group.workspaceName}>
                {contextual && (
                  <DropdownMenu.Label className={styles.groupLabel} title={group.workspaceName}>
                    {group.workspaceName}
                  </DropdownMenu.Label>
                )}
                {group.terminals.map((entry) => (
                  <BackgroundTerminalRow
                    key={entry.terminalId}
                    entry={entry}
                    contextual={contextual}
                    state={stateOf(entry.terminalId)}
                    pendingInput={pendingInputIds?.has(entry.terminalId) ?? false}
                    onStart={start}
                    onRestore={restore}
                  />
                ))}
              </DropdownMenu.Group>
            </Fragment>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
