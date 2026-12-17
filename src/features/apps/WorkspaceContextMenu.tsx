// The workspace context menu (R1, R3, A5).
//
// One shared Radix ContextMenu Root for both workspace entry points: the Home screen wraps its
// cards with it and the sidebar wraps its workspace rows with it, so the two menus always show the
// same items in the same order. A capture-phase lookup resolves the workspace from the DOM
// (data-workspace or data-workspace-id) only when the menu opens, and every action reuses a
// callback the owner already uses for that workspace (open, edit, start/stop all, favourite,
// reveal, delete confirmation). Copy path is frontend-only through copyText.
import * as ContextMenu from "@radix-ui/react-context-menu";
import {
  Fragment,
  useCallback,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
} from "react";
import { explorerApi } from "../../api/explorer";
import { appButton, isExecutable, type AppDef, type TermState } from "../../state/model";
import { consoleId } from "../../state/console";
import { copyText } from "../explorer/clipboard";
import styles from "./WorkspaceContextMenu.module.css";

export interface WorkspaceMenuActions {
  onOpen: (workspaceId: string) => void;
  onEdit: (workspaceId: string) => void;
  onStartAll: (workspaceId: string) => void;
  onStopAll: (workspaceId: string) => void;
  onToggleFavourite: (workspaceId: string) => void;
  onDelete: (workspaceId: string) => void;
  /** Reveal the workspace folder; when omitted the existing explorer reveal is used. */
  onReveal?: (workspaceId: string) => void;
}

interface Props extends WorkspaceMenuActions {
  workspaces: readonly AppDef[];
  stateOf: (terminalId: string) => TermState;
  /** Extra terminal ids of a workspace (its console instances) that count as running. */
  consoleIdsOf?: (workspaceId: string) => string[];
  /** root folder -> exists on disk (missing keys are treated as existing). */
  folderExists?: Record<string, boolean>;
  /** Existing app restriction hook; when it returns false, Delete is disabled. */
  canDelete?: (workspace: AppDef) => boolean;
  /** Accessible name for the menu. */
  label?: string;
  /** The workspace cards or rows; right-clicking a workspace inside opens this one menu. */
  children: ReactElement;
}

interface WorkspaceMenuItem {
  id: string;
  label: string;
  disabled?: boolean;
  onSelect: () => void;
  separator?: boolean;
}

const TARGET = "[data-workspace], [data-workspace-id]";

function rowOf(el: EventTarget | null): HTMLElement | null {
  return el instanceof Element ? el.closest<HTMLElement>(TARGET) : null;
}

function idOf(row: HTMLElement): string {
  return row.dataset.workspace ?? row.dataset.workspaceId ?? "";
}

/** True while the workspace has anything Start all would see as running (same rule as its card). */
export function workspaceIsRunning(
  workspace: AppDef,
  stateOf: (terminalId: string) => TermState,
  consoleIdsOf?: (workspaceId: string) => string[],
): boolean {
  const executable = workspace.terminals.filter(isExecutable);
  const states = executable.map((t) => stateOf(t.id));
  const upCount = [
    ...executable.map((t) => t.id),
    consoleId(workspace.id),
    ...(consoleIdsOf?.(workspace.id) ?? []),
  ].filter((id) => {
    const s = stateOf(id);
    return s.kind === "running" || s.kind === "detached" || s.kind === "starting";
  }).length;
  return appButton(states) === "stop" || upCount > 0;
}

export function WorkspaceContextMenu({
  workspaces,
  stateOf,
  consoleIdsOf,
  folderExists,
  canDelete,
  onOpen,
  onEdit,
  onStartAll,
  onStopAll,
  onToggleFavourite,
  onDelete,
  onReveal,
  label = "Workspace actions",
  children,
}: Props) {
  const [targetId, setTargetId] = useState<string | null>(null);
  const targetRow = useRef<HTMLElement | null>(null);
  const lastFocused = useRef<HTMLElement | null>(null);

  const capture = useCallback((e: ReactMouseEvent) => {
    const row = rowOf(e.target);
    const id = row ? idOf(row) : "";
    if (!row || !id) {
      targetRow.current = null;
      lastFocused.current = null;
      setTargetId(null);
      // A nested surface with its own context menu (the explorer tree embedded in the sidebar)
      // keeps ownership of the event so its menu opens unchanged.
      const nested = e.target instanceof Element ? e.target.closest('section[aria-label="Files"], [data-explorer-path]') : null;
      if (nested) return;
      // Nothing actionable under the pointer: no empty menu and no native menu (R1).
      e.preventDefault();
      return;
    }
    const active = document.activeElement;
    targetRow.current = row;
    lastFocused.current =
      active instanceof HTMLElement && row.contains(active) && active !== document.body ? active : null;
    setTargetId(id);
  }, []);

  const captureKey = useCallback((e: ReactKeyboardEvent) => {
    if (!(e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey))) return;
    const row = rowOf(e.target);
    if (!row || !idOf(row)) return;
    e.preventDefault();
    const rect = row.getBoundingClientRect();
    row.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: rect.left + 8,
        clientY: rect.top + 8,
      }),
    );
  }, []);

  const restoreFocus = useCallback((e: Event) => {
    e.preventDefault();
    // Delete opens the existing confirmation dialog above the list; focus belongs on it instead.
    const dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
    const dialogTarget = dialog?.querySelector<HTMLElement>("button");
    if (dialogTarget) {
      dialogTarget.focus();
      return;
    }
    const row = targetRow.current;
    if (!row?.isConnected) return;
    const last = lastFocused.current;
    if (last && row.contains(last) && last.isConnected && !(last as HTMLButtonElement).disabled) {
      last.focus();
      return;
    }
    const focusable = row.querySelector<HTMLElement>(
      "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])",
    );
    if (focusable) focusable.focus();
    else if (row.hasAttribute("tabindex")) row.focus();
  }, []);

  const workspace = targetId ? workspaces.find((w) => w.id === targetId) ?? null : null;
  const running = workspace ? workspaceIsRunning(workspace, stateOf, consoleIdsOf) : false;
  const missing = workspace ? folderExists?.[workspace.root] === false : false;
  const deleteAllowed = !workspace || !canDelete || canDelete(workspace);

  const items: WorkspaceMenuItem[] = workspace
    ? [
        {
          id: "open",
          label: "Open",
          onSelect: () => onOpen(workspace.id),
        },
        {
          id: "edit",
          label: "Edit workspace",
          onSelect: () => onEdit(workspace.id),
        },
        {
          id: "session",
          label: running ? "Stop all" : "Start all",
          disabled: running ? false : missing || workspace.terminals.length === 0,
          onSelect: () => (running ? onStopAll(workspace.id) : onStartAll(workspace.id)),
          separator: true,
        },
        {
          id: "favourite",
          label: workspace.favourite ? "Remove from favourites" : "Add to favourites",
          onSelect: () => onToggleFavourite(workspace.id),
        },
        {
          id: "copyPath",
          label: "Copy path",
          onSelect: () => void copyText(workspace.root),
          separator: true,
        },
        {
          id: "reveal",
          label: "Reveal in File Explorer",
          onSelect: () => {
            if (onReveal) onReveal(workspace.id);
            else void explorerApi.reveal(workspace.root).catch(() => {});
          },
        },
        {
          id: "delete",
          label: "Delete",
          disabled: !deleteAllowed,
          onSelect: () => {
            if (deleteAllowed) onDelete(workspace.id);
          },
          separator: true,
        },
      ]
    : [];

  return (
    <ContextMenu.Root modal={false}>
      <ContextMenu.Trigger asChild onContextMenuCapture={capture} onKeyDownCapture={captureKey}>
        {children}
      </ContextMenu.Trigger>
      {items.length > 0 && (
        <ContextMenu.Portal>
          <ContextMenu.Content
            className={styles.menu}
            aria-label={label}
            collisionPadding={8}
            onCloseAutoFocus={restoreFocus}
          >
            {items.map((item, index) => (
              <Fragment key={item.id}>
                {item.separator && index > 0 && <ContextMenu.Separator className={styles.separator} />}
                <ContextMenu.Item
                  className={styles.menuItem}
                  disabled={item.disabled}
                  onSelect={item.onSelect}
                >
                  {item.label}
                </ContextMenu.Item>
              </Fragment>
            ))}
          </ContextMenu.Content>
        </ContextMenu.Portal>
      )}
    </ContextMenu.Root>
  );
}
