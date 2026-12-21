// Pure geometry and text rules for the collapsed rail's full-name label (R1, R2, R4).
//
// The label is fixed-positioned next to the hovered or keyboard-focused workspace square, so it
// escapes the 48px scrolling rail and stays inside the window. Pure functions only, no DOM.

export interface RailLabelRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface RailLabelViewport {
  width: number;
  height: number;
}

export interface RailLabelBox {
  left: number;
  top: number;
  maxWidth: number;
  maxHeight: number;
}

/** Space kept between the label and the window edges so it never touches the frame. */
export const RAIL_LABEL_MARGIN = 8;
/** Smallest readable label width, shrunk only when the window itself is narrower than this. */
export const RAIL_LABEL_MIN_WIDTH = 80;
/** Flush with the square's right edge so the label reads as an extension of the square (R1). */
export const RAIL_LABEL_GAP = 0;

/** The full workspace name as stored, or "?" when the stored name is blank (R1). */
export function railLabelText(name: string): string {
  return name.trim().length > 0 ? name : "?";
}

/**
 * Fixed viewport box for the label: flush to the right of the square, clamped to stay inside the
 * window and given a max width so long names wrap instead of running off-screen (R1). When the
 * label's height is known, the box moves up so the whole wrapped name fits above the bottom edge.
 */
export function railLabelBox(
  rect: RailLabelRect,
  viewport: RailLabelViewport,
  labelHeight = 0,
): RailLabelBox {
  const margin = RAIL_LABEL_MARGIN;
  const rightEdge = Math.max(margin, viewport.width - margin);
  const minWidth = Math.min(RAIL_LABEL_MIN_WIDTH, Math.max(0, rightEdge - margin));
  const maxLeft = Math.max(margin, rightEdge - minWidth);
  const preferredLeft = rect.right + RAIL_LABEL_GAP;
  const left = Math.min(Math.max(preferredLeft, margin), maxLeft);
  const maxWidth = Math.max(minWidth, rightEdge - left);
  const availableHeight = Math.max(0, viewport.height - margin * 2);
  const height = Math.min(Math.max(0, labelHeight), availableHeight);
  const maxTop = Math.max(margin, viewport.height - margin - height);
  const top = Math.min(Math.max(rect.top, margin), maxTop);
  const maxHeight = Math.max(0, viewport.height - margin - top);
  return { left, top, maxWidth, maxHeight };
}

/** Only one square owns the label: a hovered square overrides a keyboard-focused one (R4, A1). */
export function activeRailLabelId(hoveredId: string | null, focusedId: string | null): string | null {
  return hoveredId ?? focusedId;
}
