import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import styles from "./SidebarResizer.module.css";

export interface SidebarResizerProps {
  width: number;
  min: number;
  max: number;
  dragging: boolean;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
}

export function SidebarResizer({ width, min, max, dragging, onPointerDown, onKeyDown }: SidebarResizerProps) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuetext={`${width} pixels`}
      className={styles.resizer}
      tabIndex={0}
      data-dragging={dragging ? "true" : undefined}
      title="Drag to resize the sidebar"
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
    />
  );
}
