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
import type { TabMenuItem, TabMenuTarget } from "./tabMenu";
import styles from "./TabContextMenu.module.css";

interface Props {
  /** Accessible name for the menu, e.g. "Tab actions". */
  label: string;
  /** Map a tab's stable data-value to its kind and id (R3, R4). */
  resolveTarget?: (id: string) => TabMenuTarget;
  /** The items for the tab under the pointer or keyboard focus. */
  itemsFor: (target: TabMenuTarget) => TabMenuItem[];
  /**
   * The items for right-clicking blank strip space (R7): Close all and Reopen Console. Omitted
   * keeps the old suppression of right-clicks outside a tab.
   */
  blankItems?: TabMenuItem[];
  /** The strip body; right-clicking a tab inside it opens the one menu. */
  children: ReactElement;
}

function tabOf(el: Element | null): HTMLElement | null {
  return el?.closest<HTMLElement>('[role="tab"][data-value]') ?? null;
}

/**
 * One Radix ContextMenu Root around the workspace strip (R3, A3). A capture-phase lookup finds the
 * right-clicked or focused tab from role=tab[data-value], so there is one menu rather than one per
 * tab. Portal keeps it above the window; focus returns to that tab whenever the menu closes.
 */
export function TabContextMenu({
  label,
  resolveTarget = (id) => ({ kind: "", id }),
  itemsFor,
  blankItems,
  children,
}: Props) {
  const [target, setTarget] = useState<TabMenuTarget | null>(null);
  const [blank, setBlank] = useState(false);
  const last = useRef<HTMLElement | null>(null);

  const capture = useCallback(
    (e: ReactMouseEvent) => {
      const node = e.target instanceof Element ? tabOf(e.target) : null;
      if (!node) {
        setTarget(null);
        if (blankItems && blankItems.length > 0) {
          // Blank strip space opens the strip menu at the pointer; no tab is selected (R7). A
          // focused tab keeps focus when the menu closes.
          const focused = document.activeElement instanceof Element ? tabOf(document.activeElement) : null;
          if (focused) last.current = focused;
          setBlank(true);
          return;
        }
        // Without a blank menu, right-clicking outside a tab shows nothing and selects nothing.
        e.preventDefault();
        e.stopPropagation();
        setBlank(false);
        return;
      }
      last.current = node;
      setBlank(false);
      const id = node.dataset.value ?? "";
      setTarget(id ? resolveTarget(id) : null);
    },
    [resolveTarget, blankItems],
  );

  const captureKey = useCallback((e: ReactKeyboardEvent) => {
    if (!(e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey))) return;
    const node = e.target instanceof Element ? tabOf(e.target) : null;
    if (!node) return;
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

  const restoreFocus = useCallback((e: Event) => {
    e.preventDefault();
    const node = last.current;
    if (node?.isConnected) node.focus();
  }, []);

  const items = target ? itemsFor(target) : blank ? (blankItems ?? []) : [];
  const open = !!target || blank;

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild onContextMenuCapture={capture} onKeyDownCapture={captureKey}>
        <div className={styles.trigger}>{children}</div>
      </ContextMenu.Trigger>
      {open && items.length > 0 && (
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
