// The code editor's context menu (R1, R2, A1, A5).
//
// One Radix ContextMenu Root wraps the editor surface: a capture-phase listener snapshots the
// availability of the focused document (selection, path, save state) and whether the clipboard has
// text to paste, so the menu belongs to the editor that was right-clicked. Radix's Trigger turns
// the menu key and Shift+F10 on the focused editor into the same menu, and keeps the WebView's
// native menu suppressed. Every action calls the editor's existing save/save-as or the CodeMirror
// command bridge, never a second editor.
import * as ContextMenu from "@radix-ui/react-context-menu";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
} from "react";
import styles from "./EditorContextMenu.module.css";

export interface EditorMenuAvailability {
  /** True when the active CodeMirror document is mounted and editable. */
  editable: boolean;
  /** True when the document has a non-empty selection, so Cut and Copy apply (R2). */
  hasSelection: boolean;
  canSave: boolean;
  canSaveAs: boolean;
  /** The active file's path, or null for an unsaved document (R2). */
  path: string | null;
}

export interface EditorMenuActions {
  cut: () => void;
  copy: () => void;
  paste: () => void;
  selectAll: () => void;
  save: () => void;
  saveAs: () => void;
  reveal: (path: string) => void;
}

interface Props {
  /** Accessible name for the menu. */
  label?: string;
  /** Snapshot the editor state when the menu opens. */
  readAvailability: () => EditorMenuAvailability;
  actions: EditorMenuActions;
  /** Return focus to the editor surface when the menu closes (A5). */
  onRestoreFocus?: () => void;
  /** The editor surface; right-clicking or pressing the menu key inside it opens this menu. */
  children: ReactElement;
}

interface MenuItem {
  id: string;
  label: string;
  disabled: boolean;
  onSelect: () => void;
}

export function EditorContextMenu({
  label = "Editor actions",
  readAvailability,
  actions,
  onRestoreFocus,
  children,
}: Props) {
  const [availability, setAvailability] = useState<EditorMenuAvailability | null>(null);
  const [canPaste, setCanPaste] = useState(false);
  const pasteToken = useRef(0);
  const lastFocused = useRef<HTMLElement | null>(null);
  const readRef = useRef(readAvailability);
  readRef.current = readAvailability;
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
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
    setAvailability(readRef.current());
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
    // An action such as Save as may open a modal prompt; focus belongs on its control, not the
    // editor behind it.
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

  const state = availability;
  const items: MenuItem[] = state
    ? [
        {
          id: "cut",
          label: "Cut",
          disabled: !state.editable || !state.hasSelection,
          onSelect: () => actionsRef.current.cut(),
        },
        {
          id: "copy",
          label: "Copy",
          disabled: !state.editable || !state.hasSelection,
          onSelect: () => actionsRef.current.copy(),
        },
        {
          id: "paste",
          label: "Paste",
          disabled: !state.editable || !canPaste,
          onSelect: () => actionsRef.current.paste(),
        },
        {
          id: "selectAll",
          label: "Select all",
          disabled: !state.editable,
          onSelect: () => actionsRef.current.selectAll(),
        },
        {
          id: "save",
          label: "Save",
          disabled: !state.canSave,
          onSelect: () => actionsRef.current.save(),
        },
        {
          id: "saveAs",
          label: "Save as",
          disabled: !state.canSaveAs,
          onSelect: () => actionsRef.current.saveAs(),
        },
        {
          id: "reveal",
          label: "Reveal in File Explorer",
          disabled: !state.path,
          onSelect: () => {
            if (state.path) actionsRef.current.reveal(state.path);
          },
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
          {items.map((item) => (
            <ContextMenu.Item
              key={item.id}
              className={styles.menuItem}
              disabled={item.disabled}
              onSelect={item.onSelect}
            >
              {item.label}
            </ContextMenu.Item>
          ))}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
