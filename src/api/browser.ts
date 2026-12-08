// Typed wrapper for the per-workspace browser commands. Features import this, never Tauri (R1, R5).
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

/** A rectangle in logical pixels, relative to the window's client area. */
export interface BrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The snapshot the core returns for every command and sends with every state event. */
export interface BrowserState {
  workspaceId: string;
  url: string;
  canBack: boolean;
  canForward: boolean;
  live: boolean;
  loading: boolean;
}

/** The only event the browser feature emits, to the main webview only. */
export const BROWSER_STATE_EVENT = "browser-state";

export const browserApi = {
  /** Visit a workspace's Browser tab, creating its webview on first use. */
  open: (workspaceId: string, bounds: BrowserBounds): Promise<BrowserState> =>
    invoke("browser_open", { workspaceId, bounds }),

  /** Load a web address in the workspace's browser. */
  navigate: (workspaceId: string, url: string, bounds: BrowserBounds): Promise<BrowserState> =>
    invoke("browser_navigate", { workspaceId, url, bounds }),

  /** Step one address back in the app-level history list. */
  back: (workspaceId: string): Promise<BrowserState> =>
    invoke("browser_back", { workspaceId }),

  /** Step one address forward in the app-level history list. */
  forward: (workspaceId: string): Promise<BrowserState> =>
    invoke("browser_forward", { workspaceId }),

  /** Reload the current page without adding a history entry. */
  reload: (workspaceId: string): Promise<BrowserState> =>
    invoke("browser_reload", { workspaceId }),

  /** Move or resize the live page. */
  setBounds: (workspaceId: string, bounds: BrowserBounds): Promise<void> =>
    invoke("browser_set_bounds", { workspaceId, bounds }),

  /** Show or hide the live page without unloading it, as an overlay needs (A4). */
  setVisible: (workspaceId: string, visible: boolean): Promise<void> =>
    invoke("browser_set_visible", { workspaceId, visible }),

  /** Destroy the live page but keep its address and history list. */
  offload: (workspaceId: string): Promise<BrowserState> =>
    invoke("browser_offload", { workspaceId }),

  /** Forget a workspace's browser for good, closing its page if still live. */
  forget: (workspaceId: string): Promise<BrowserState> =>
    invoke("browser_forget", { workspaceId }),

  /** Read a workspace's browser state without side effects. */
  state: (workspaceId: string): Promise<BrowserState> =>
    invoke("browser_state", { workspaceId }),

  /** Listen for a workspace's browser state change (A3). */
  onState: (cb: (state: BrowserState) => void): Promise<UnlistenFn> =>
    listen<BrowserState>(BROWSER_STATE_EVENT, (e) => cb(e.payload)),
};
