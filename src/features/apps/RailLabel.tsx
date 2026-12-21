// The collapsed rail's full-name label (R1, R2, R3, R4, R5, A1, A2).
//
// useRailLabel owns which square (if any) currently shows a label: pointer hover, keyboard-only
// focus, the single-active precedence (hover wins over focus), and clearing on rail scroll. The
// RailLabel component renders at most one fixed label through a portal to document.body so the
// narrow scrolling rail cannot clip it. Nothing is mounted while idle.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { prefersReducedMotion } from "./switchMotion";
import {
  activeRailLabelId,
  RAIL_LABEL_MARGIN,
  railLabelBox,
  railLabelText,
  type RailLabelRect,
} from "./railLabel.ts";
import styles from "./RailLabel.module.css";

interface ShownLabel {
  id: string;
  name: string;
  rect: RailLabelRect;
}

export interface RailLabelTarget extends ShownLabel {
  /** Bumped on each activation so the reveal animation replays for a re-entered square (R2, R3). */
  seq: number;
}

export interface RailLabelSquareProps {
  onPointerEnter: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerLeave: (event: ReactPointerEvent<HTMLElement>) => void;
  onFocus: (event: ReactFocusEvent<HTMLElement>) => void;
  onBlur: (event: ReactFocusEvent<HTMLElement>) => void;
}

export interface RailLabelApi {
  railRef: RefObject<HTMLElement>;
  squareProps: (id: string, name: string) => RailLabelSquareProps;
  target: RailLabelTarget | null;
}

function rectOf(element: HTMLElement): RailLabelRect {
  const rect = element.getBoundingClientRect();
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
}

/**
 * Track the one workspace square that currently owns the rail label (R1, R3, R4, A1, A2).
 * Keyboard focus only counts when the user is navigating by keyboard, so a mouse click focuses
 * the square without pinning its label after the pointer leaves (A1).
 */
export function useRailLabel(): RailLabelApi {
  const [hovered, setHovered] = useState<ShownLabel | null>(null);
  const [focused, setFocused] = useState<ShownLabel | null>(null);
  const [seq, setSeq] = useState(0);
  const keyboardFocus = useRef(false);
  const railRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const onKeyDown = () => {
      keyboardFocus.current = true;
    };
    const onPointerDown = () => {
      keyboardFocus.current = false;
      setFocused(null);
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, []);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const onScroll = () => {
      setHovered(null);
      setFocused(null);
    };
    rail.addEventListener("scroll", onScroll, { passive: true });
    return () => rail.removeEventListener("scroll", onScroll);
  }, []);

  const squareProps = useCallback((id: string, name: string): RailLabelSquareProps => {
    return {
      onPointerEnter: (event) => {
        setHovered({ id, name, rect: rectOf(event.currentTarget) });
        setSeq((n) => n + 1);
      },
      onPointerLeave: () => {
        setHovered((current) => (current && current.id === id ? null : current));
      },
      onFocus: (event) => {
        if (!keyboardFocus.current) return;
        setFocused({ id, name, rect: rectOf(event.currentTarget) });
        setSeq((n) => n + 1);
      },
      onBlur: () => {
        setFocused((current) => (current && current.id === id ? null : current));
      },
    };
  }, []);

  const activeId = activeRailLabelId(hovered?.id ?? null, focused?.id ?? null);
  const shown = activeId === null ? null : hovered?.id === activeId ? hovered : focused;
  const target = shown ? { ...shown, seq } : null;
  return { railRef, squareProps, target };
}

/**
 * Render the single fixed label in document.body, outside the clipping rail (R1, R2, R5). It is
 * decorative for assistive technology (the square keeps its "Open <name>" label) and never takes
 * focus or pointer events.
 */
export function RailLabel({ target }: { target: RailLabelTarget | null }): ReactElement | null {
  if (!target) return null;
  return <RailLabelSurface target={target} />;
}

function RailLabelSurface({ target }: { target: RailLabelTarget }): ReactElement {
  const labelRef = useRef<HTMLDivElement>(null);
  const key = `${target.id}:${target.seq}`;
  const [measured, setMeasured] = useState<{ key: string; height: number }>({ key: "", height: 0 });
  const knownHeight = measured.key === key ? measured.height : 0;
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const box = railLabelBox(target.rect, viewport, knownHeight);
  const reduced = prefersReducedMotion();
  const className = reduced ? styles.label : `${styles.label} ${styles.reveal}`;

  useLayoutEffect(() => {
    const element = labelRef.current;
    if (!element) return;
    const available = Math.max(0, window.innerHeight - RAIL_LABEL_MARGIN * 2);
    element.style.maxHeight = `${available}px`;
    const height = element.getBoundingClientRect().height;
    element.style.maxHeight = `${box.maxHeight}px`;
    if (height !== knownHeight) setMeasured({ key, height });
  }, [box.maxHeight, key, knownHeight, target.rect]);

  return createPortal(
    <div
      key={key}
      ref={labelRef}
      className={className}
      data-rail-label=""
      aria-hidden="true"
      style={{
        left: `${box.left}px`,
        top: `${box.top}px`,
        maxWidth: `${box.maxWidth}px`,
        maxHeight: `${box.maxHeight}px`,
      }}
    >
      {railLabelText(target.name)}
    </div>,
    document.body,
  );
}
