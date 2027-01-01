import { useEffect, useRef, type ReactNode } from "react";
import styles from "./Finder.module.css";

interface Props {
  /** The dialog's accessible name, e.g. "Quick open file". */
  label: string;
  onClose: () => void;
  children: ReactNode;
}

/** A place worth returning focus to: still in the page and not disabled. */
function canFocus(el: HTMLElement | null): el is HTMLElement {
  return !!el && el.isConnected && el.closest("[hidden]") === null && !(el as HTMLButtonElement).disabled;
}

/**
 * The finder's accessible dialog shell (R1, R2). Its own backdrop, labelled modal, Escape close and
 * focus return mirror the command palette's behaviour without changing the palette itself.
 */
export function FinderDialog({ label, onClose, children }: Props) {
  const returnFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const active = document.activeElement;
    returnFocus.current = active instanceof HTMLElement && active !== document.body ? active : null;
    return () => {
      const target = returnFocus.current;
      returnFocus.current = null;
      if (canFocus(target)) target.focus();
      else document.querySelector<HTMLElement>('button[aria-label="Toggle sidebar"]')?.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className={styles.backdrop}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      // The progress dialog stacks itself above the backdrop while this is on the page.
      data-finder=""
    >
      <div role="dialog" aria-modal="true" aria-label={label} className={styles.panel}>
        {children}
      </div>
    </div>
  );
}
