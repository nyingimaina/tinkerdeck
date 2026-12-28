// Typed wrapper for finish-notification fallback events. Features import this, never Tauri (R6, A1).
//
// The window no longer has a finish-notification trigger: the Rust core detects finishes from
// shell-integration marks and owns the single 60-second rule and delivery (R5).
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

/** A finish alert the OS could not show, to be drawn inside the window (R6, A1). */
export interface FallbackAlert {
  /** The same title the OS provider was given. */
  title: string;
  /** The same body the OS provider was given. */
  body: string;
}

export const notificationsApi = {
  /**
   * Listen for a finish alert the OS provider reported as not shown (R6, A1). The core emits at
   * most one event per refused alert, carrying the same title and body the OS provider was given.
   */
  onFallback: (cb: (alert: FallbackAlert) => void): Promise<UnlistenFn> =>
    listen<FallbackAlert>("notification-fallback", (e) => cb(e.payload)),
};
