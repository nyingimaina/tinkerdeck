import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { ZestResponsiveLayout } from "jattac.libs.web.zest-responsive-layout";
import styles from "./SidePane.module.css";

/**
 * The mounted, active panes in the order they were opened. Only the last one answers Escape, so a
 * dialog opened above a non-blocking pane closes alone and the pane is still there afterwards
 * (R8). Panes that are mounted but hidden are not in this list.
 */
const openPanes: symbol[] = [];

/**
 * True when a transient surface opened above this pane is on screen: a dialog, the command palette,
 * or a context/dropdown menu, all painted outside the pane's own content. Escape belongs to that
 * surface, not to the pane underneath, so a dialog or a History context menu closes alone and the
 * pane (with anything typed into it, and its scroll position) survives (R7, R8). The menu is
 * portaled to the body by the menu package, so it is not inside the pane's content.
 */
function surfaceIsOpenAbove(pane: HTMLElement | null): boolean {
  for (const modal of document.querySelectorAll('[role="dialog"][aria-modal="true"]')) {
    if (!pane?.contains(modal)) return true;
  }
  for (const menu of document.querySelectorAll('[role="menu"]')) {
    if (!pane?.contains(menu)) return true;
  }
  return false;
}

/**
 * The package paints its pane from its own light/dark palette, which ignores the app's chosen
 * theme. Taking the pane background, divider and close colour from the app's theme variables keeps
 * every dialog readable in the default dark theme and in every other built-in or custom theme,
 * instead of light text on the package's white pane (R8, USR-006).
 */
const paneTheme = {
  background: "var(--panel)",
  color: "var(--text)",
  "--zest-pane-bg": "var(--panel)",
  "--zest-pane-divider": "var(--border)",
  "--zest-pane-close": "var(--text)",
  "--zest-pane-close-hover": "var(--accent)",
  "--zest-pane-close-active": "var(--text)",
} as CSSProperties;

/** Covers the window only so the package's fixed pane can sit over the app. It ignores clicks;
 *  the pane surface turns pointer events back on for itself. */
const nonBlockingHost = {
  position: "fixed",
  inset: 0,
  zIndex: 50,
} as CSSProperties;

const nonBlockingTheme = {
  ...paneTheme,
  pointerEvents: "auto",
} as CSSProperties;

export interface SidePaneProps {
  /** Shown in the pane's own header. Dialogs keep their own heading inside the content. */
  title?: ReactNode;
  /** When given, the pane offers a named close control and Escape dismisses it. */
  onClose?: () => void;
  /** Accessible name for the close control. Defaults to "Close". */
  closeLabel?: string;
  /**
   * Opt out of the full-window overlay: the app behind stays visible, undimmed and clickable
   * while the pane is open (R8, A5). Dialog and the branch picker leave this off, so they stay
   * blocking.
   */
  nonBlocking?: boolean;
  /** False while a pane is mounted but hidden, so it cannot react to Escape. */
  active?: boolean;
  children: ReactNode;
}

/**
 * The project's approved responsive side pane (jattac.libs.web.zest-responsive-layout). The
 * package injects its own stylesheet, so no separate CSS import is needed. We leave its own
 * onClose unset: that keeps the desktop overlay purely dimming, exactly like the old dialog
 * backdrop, and avoids its unnamed close button. Our named control and Escape run the caller's
 * cancel action instead, and a pane with no close action (the update dialog while busy) has no
 * way out (R8, A2, A3).
 *
 * In non-blocking mode the package's own content wrapper is told it is non-modal, so it drops
 * the `inert` attribute that would disable the app behind, and the dimming overlay is turned
 * off. Our host covers the window only so the fixed pane can sit over the app; it ignores
 * pointer events, so clicks reach the app except on the pane surface itself (R8, A5).
 */
export function SidePane({ title, onClose, closeLabel, nonBlocking = false, active = true, children }: SidePaneProps) {
  // The latest close action without joining the effect's dependencies: re-rendering a pane must
  // not move it above a dialog that was opened later (R8).
  const close = useRef(onClose);
  close.current = onClose;
  // The pane's own content, used to tell its modal (if any) from one opened above it (R8).
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!active) return;
    const pane = Symbol("side-pane");
    openPanes.push(pane);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || openPanes[openPanes.length - 1] !== pane) return;
      // A dialog, the command palette or an open menu can sit above this pane without being a
      // SidePane. It owns this Escape, so the pane stays open and no typed text is lost (R7, R8).
      // The capture phase makes this check run before the surface above removes itself from the
      // document.
      if (surfaceIsOpenAbove(content.current)) return;
      const action = close.current;
      if (!action) return;
      e.preventDefault();
      action();
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      const index = openPanes.lastIndexOf(pane);
      if (index !== -1) openPanes.splice(index, 1);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [active]);

  const layout = (
    <ZestResponsiveLayout
      className={nonBlocking ? styles.host : undefined}
      style={nonBlocking ? nonBlockingHost : undefined}
      enableDesktopOverlay={!nonBlocking}
      sidePane={{
        visible: true,
        title,
        style: nonBlocking ? nonBlockingTheme : paneTheme,
        dismissOnEsc: false,
        dismissOnBack: false,
        nonModal: nonBlocking,
        content: (
          <div ref={content} className={styles.pane}>
            {onClose && (
              <button type="button" className={styles.close} aria-label={closeLabel ?? "Close"} onClick={onClose}>
                Close
              </button>
            )}
            {children}
          </div>
        ),
      }}
    />
  );

  return nonBlocking ? layout : <div className={styles.overlay}>{layout}</div>;
}
