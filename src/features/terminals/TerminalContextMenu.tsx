// The terminal's context menu (R1, R2, A2, A5).
//
// One Radix ContextMenu Root wraps a terminal host: a capture-phase listener snapshots whether
// that terminal has selected text and its current session state, so the menu and its session
// controls always belong to the terminal that was right-clicked. Radix's Trigger turns the menu
// key and Shift+F10 on the focused terminal into the same menu and suppresses the WebView's
// native menu. Copy, Paste, Clear and Select all call the mounted xterm instance; Start, Stop and
// Restart reuse the tab strip's rules from tabMenu.ts.
import * as ContextMenu from "@radix-ui/react-context-menu";
import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
} from "react";
import type { TermState } from "../../state/model";
import { terminalSessionMenuItems, type TabMenuItem } from "./tabMenu";
import styles from "./TerminalContextMenu.module.css";

interface Props {
  /** Accessible name for the menu. */
  label?: string;
  /** The terminal's current session state, snapshotted when the menu opens. */
  state: TermState;
  /** Read whether the terminal has selected text at the moment the menu opens (R2). */
  readSelection: () => boolean;
  onCopy: () => void;
  onPaste: () => void;
  onSelectAll: () => void;
  onClear: () => void;
  onStart?: () => void;
  onStop?: () => void;
  onRestart?: () => void;
  /** Return focus to the terminal when the menu closes (A5). */
  onRestoreFocus?: () => void;
  /** The terminal surface; right-clicking or pressing the menu key inside it opens this menu. */
  children: ReactElement;
}

interface Snapshot {
  state: TermState;
  selected: boolean;
}

function MenuEntry({ item }: { item: TabMenuItem }) {
  return (
    <ContextMenu.Item
      className={styles.menuItem}
      disabled={item.disabled}
      onSelect={item.onSelect}
    >
      {item.label}
    </ContextMenu.Item>
  );
}

export function TerminalContextMenu({
  label = "Terminal actions",
  state,
  readSelection,
  onCopy,
  onPaste,
  onSelectAll,
  onClear,
  onStart,
  onStop,
  onRestart,
  onRestoreFocus,
  children,
}: Props) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [canPaste, setCanPaste] = useState(false);
  const pasteToken = useRef(0);
  const lastFocused = useRef<HTMLElement | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const readSelectionRef = useRef(readSelection);
  readSelectionRef.current = readSelection;
  const actionsRef = useRef({ onCopy, onPaste, onSelectAll, onClear, onStart, onStop, onRestart });
  actionsRef.current = { onCopy, onPaste, onSelectAll, onClear, onStart, onStop, onRestart };
  const restoreRef = useRef(onRestoreFocus);
  restoreRef.current = onRestoreFocus;

  const checkClipboard = useCallback(() => {
    const token = ++pasteToken.current;
    setCanPaste(false);
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (!clipboard || typeof clipboard.readText !== "function") return;
    try {
      void Promise.resolve(clipboard.readText()).then(
        (text) => {
          if (pasteToken.current !== token) return;
          setCanPaste(typeof text === "string" && text.length > 0);
        },
        () => {
          if (pasteToken.current === token) setCanPaste(false);
        },
      );
    } catch {
      if (pasteToken.current === token) setCanPaste(false);
    }
  }, []);

  useEffect(
    () => () => {
      pasteToken.current += 1;
    },
    [],
  );

  const capture = useCallback(() => {
    const active = document.activeElement;
    lastFocused.current = active instanceof HTMLElement && active !== document.body ? active : null;
    setSnapshot({ state: stateRef.current, selected: readSelectionRef.current() });
    checkClipboard();
  }, [checkClipboard]);

  const captureKey = useCallback((e: ReactKeyboardEvent) => {
    if (!(e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey))) return;
    const target =
      e.target instanceof HTMLElement
        ? e.target
        : e.currentTarget instanceof HTMLElement
          ? e.currentTarget
          : null;
    if (!target) return;
    e.preventDefault();
    const rect = target.getBoundingClientRect();
    target.dispatchEvent(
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
    const dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
    const dialogTarget = dialog?.querySelector<HTMLElement>("button");
    if (dialogTarget) {
      dialogTarget.focus();
      return;
    }
    if (restoreRef.current) {
      restoreRef.current();
      return;
    }
    const node = lastFocused.current;
    if (node?.isConnected) node.focus();
  }, []);

  const handleOpenChange = useCallback((open: boolean) => {
    if (open) return;
    pasteToken.current += 1;
    setCanPaste(false);
  }, []);

  const snap = snapshot;
  const sessionItems = snap
    ? terminalSessionMenuItems(snap.state, {
        start: actionsRef.current.onStart,
        stop: actionsRef.current.onStop,
        restart: actionsRef.current.onRestart,
      })
    : [];
  const baseItems: TabMenuItem[] = snap
    ? [
        {
          id: "copy",
          label: "Copy",
          disabled: !snap.selected,
          onSelect: () => actionsRef.current.onCopy(),
        },
        {
          id: "paste",
          label: "Paste",
          disabled: !canPaste,
          onSelect: () => actionsRef.current.onPaste(),
        },
        {
          id: "selectAll",
          label: "Select all",
          disabled: false,
          onSelect: () => actionsRef.current.onSelectAll(),
        },
        {
          id: "clear",
          label: "Clear",
          disabled: false,
          onSelect: () => actionsRef.current.onClear(),
        },
      ]
    : [];

  return (
    <ContextMenu.Root onOpenChange={handleOpenChange} modal={false}>
      <ContextMenu.Trigger asChild onContextMenuCapture={capture} onKeyDownCapture={captureKey}>
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          className={styles.menu}
          aria-label={label}
          collisionPadding={8}
          onCloseAutoFocus={restoreFocus}
        >
          {[...baseItems, ...sessionItems].map((item, index) => (
            <Fragment key={item.id}>
              {item.separator && index > 0 && <ContextMenu.Separator className={styles.separator} />}
              <MenuEntry item={item} />
            </Fragment>
          ))}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
