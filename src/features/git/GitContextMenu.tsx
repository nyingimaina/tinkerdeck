// The git tree's context menu (R7, A4).
//
// One Radix ContextMenu Root wraps the whole tree body: a single capture-phase listener works out
// which commit row or ref label was right-clicked from the data-git-* attributes, so there is one
// menu for the panel rather than a listener and a mounted menu per row. Radix's Trigger turns the
// menu key and Shift+F10 on the focused element into the same menu, and Portal keeps it inside the
// window. Right-clicking anything that is not an actionable target is swallowed instead of showing
// an empty menu.
import * as ContextMenu from "@radix-ui/react-context-menu";
import {
  useCallback,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
} from "react";
import styles from "./Git.module.css";

export interface GitMenuTarget {
  kind: string;
  name: string;
}

export interface GitMenuItem {
  id: string;
  label: string;
  disabled?: boolean;
  onSelect: () => void;
}

interface Props {
  /** Accessible name for the menu, e.g. "Git actions". */
  label: string;
  /** The items for the item under the pointer or focus. */
  itemsFor: (target: GitMenuTarget) => GitMenuItem[];
  /** The tree body; right-clicking anywhere inside it opens the one menu. */
  children: ReactElement;
}

function targetOf(node: HTMLElement): GitMenuTarget {
  return { kind: node.dataset.gitKind ?? "", name: node.dataset.gitName ?? "" };
}

function actionable(el: Element | null): HTMLElement | null {
  return el?.closest<HTMLElement>("[data-git-kind]") ?? null;
}

export function GitContextMenu({ label, itemsFor, children }: Props) {
  const [target, setTarget] = useState<GitMenuTarget | null>(null);
  const last = useRef<HTMLElement | null>(null);

  const capture = useCallback((e: ReactMouseEvent) => {
    const node = e.target instanceof Element ? actionable(e.target) : null;
    last.current = node;
    if (!node) {
      // Nothing actionable under the pointer: no empty menu (R7 edge case).
      e.preventDefault();
      e.stopPropagation();
      setTarget(null);
      return;
    }
    setTarget(targetOf(node));
  }, []);

  const captureKey = useCallback((e: ReactKeyboardEvent) => {
    if (!(e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey))) return;
    const node = e.target instanceof Element ? actionable(e.target) : null;
    if (!node) return;
    // The package's Trigger only opens on a real contextmenu event, so the keyboard path dispatches
    // one on the focused item, exactly like the explorer tree (R7).
    e.preventDefault();
    const rect = node.getBoundingClientRect();
    node.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: rect.left + 8,
        clientY: rect.top + 8,
      }),
    );
  }, []);

  const restore = useCallback((e: Event) => {
    e.preventDefault();
    // An action may open a blocking dialog above the tree. Focus belongs on its default control,
    // not on the row or label behind it, even though closing the menu tried to put it back there
    // first (R8).
    const dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
    const target = dialog?.querySelector<HTMLElement>("button");
    if (target) {
      target.focus();
      return;
    }
    const node = last.current;
    if (!node?.isConnected) return;
    // Escape, an outside click or an action closes the menu; focus goes back to the tree item (R7).
    node.focus();
  }, []);

  const items = target ? itemsFor(target) : [];

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild onContextMenuCapture={capture} onKeyDownCapture={captureKey}>
        {children}
      </ContextMenu.Trigger>
      {items.length > 0 && (
        <ContextMenu.Portal>
          <ContextMenu.Content
            className={styles.gitMenu}
            aria-label={label}
            collisionPadding={8}
            onCloseAutoFocus={restore}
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
      )}
    </ContextMenu.Root>
  );
}
