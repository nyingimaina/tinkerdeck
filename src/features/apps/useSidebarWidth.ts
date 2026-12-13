import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

/** Where the sidebar's chosen width is remembered, beside td.sidebarCollapsed. */
export const SIDEBAR_WIDTH_KEY = "td.sidebarWidth";
export const SIDEBAR_WIDTH_DEFAULT = 240;
export const SIDEBAR_WIDTH_MIN = 180;
export const SIDEBAR_WIDTH_MAX = 600;
/** How far one arrow-key press moves the sidebar. */
export const SIDEBAR_WIDTH_STEP = 16;

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_WIDTH_DEFAULT;
  return Math.round(Math.min(SIDEBAR_WIDTH_MAX, Math.max(SIDEBAR_WIDTH_MIN, width)));
}

export function readSidebarWidth(): number {
  try {
    const stored = localStorage.getItem(SIDEBAR_WIDTH_KEY);
    if (stored === null) return SIDEBAR_WIDTH_DEFAULT;
    const width = Number(stored);
    if (!Number.isFinite(width) || width < SIDEBAR_WIDTH_MIN || width > SIDEBAR_WIDTH_MAX) {
      return SIDEBAR_WIDTH_DEFAULT;
    }
    return Math.round(width);
  } catch {
    return SIDEBAR_WIDTH_DEFAULT;
  }
}

export function writeSidebarWidth(width: number): void {
  try {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, String(clampSidebarWidth(width)));
  } catch {
    // Storage can be unavailable; the width still applies for this visit.
  }
}

export interface SidebarWidthController {
  width: number;
  dragging: boolean;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
}

interface ActiveDrag {
  startX: number;
  startWidth: number;
  width: number;
}

export function useSidebarWidth(): SidebarWidthController {
  const [width, setWidth] = useState<number>(readSidebarWidth);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<ActiveDrag | null>(null);
  const detach = useRef<(() => void) | null>(null);

  const stop = useCallback((persist: boolean) => {
    const active = drag.current;
    if (!active) return;
    drag.current = null;
    detach.current?.();
    detach.current = null;
    setDragging(false);
    if (persist) writeSidebarWidth(active.width);
  }, []);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      stop(false);
      const startX = event.clientX;
      const startWidth = width;
      drag.current = { startX, startWidth, width: startWidth };
      setDragging(true);
      const onMove = (move: PointerEvent) => {
        const active = drag.current;
        if (!active) return;
        const next = clampSidebarWidth(active.startWidth + (move.clientX - active.startX));
        active.width = next;
        setWidth(next);
      };
      const end = () => stop(true);
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", end);
      window.addEventListener("blur", end);
      detach.current = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", end);
        window.removeEventListener("blur", end);
      };
    },
    [stop, width],
  );

  const onKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      let next: number;
      switch (event.key) {
        case "ArrowRight":
          next = width + SIDEBAR_WIDTH_STEP;
          break;
        case "ArrowLeft":
          next = width - SIDEBAR_WIDTH_STEP;
          break;
        case "Home":
          next = SIDEBAR_WIDTH_MIN;
          break;
        case "End":
          next = SIDEBAR_WIDTH_MAX;
          break;
        default:
          return;
      }
      event.preventDefault();
      const clamped = clampSidebarWidth(next);
      if (clamped === width) return;
      setWidth(clamped);
      writeSidebarWidth(clamped);
    },
    [width],
  );

  useEffect(
    () => () => {
      detach.current?.();
      detach.current = null;
      drag.current = null;
    },
    [],
  );

  return { width, dragging, onPointerDown, onKeyDown };
}
