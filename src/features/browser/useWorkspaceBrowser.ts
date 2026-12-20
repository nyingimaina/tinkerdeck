// The window half of one workspace's browser (R1, R3, R5, A4).
//
// The hook measures the HTML surface the native child webview sits over, keeps that rectangle in
// sync, creates the page on the first active visit, follows the core's navigation events for the
// address bar, and hides the native page whenever an overlay or another workspace is on top. It
// never guesses an address: the bar is fed only by browser-state events, so redirects and in-page
// pushState updates are shown exactly as the core recorded them. While a real page loads the native
// view stays hidden behind a styled skeleton (with a bounded fallback), so a restore never flashes
// blank and an Enter press never leaves the previous page looking like a success.

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { browserApi, type BrowserBounds, type BrowserState } from "../../api/browser";
import { errorText } from "../../api/tauri";
import { displayAddress, resolveAddress, START_ADDRESS } from "./browserAddress";

/** How long a loading page may keep the skeleton up before the pane is revealed anyway. */
export const SKELETON_FALLBACK_MS = 8000;

const ZERO_BOUNDS: BrowserBounds = { x: 0, y: 0, width: 0, height: 0 };

function initial(workspaceId: string): BrowserState {
  return {
    workspaceId,
    url: START_ADDRESS,
    canBack: false,
    canForward: false,
    live: false,
    loading: false,
  };
}

// Per-tab Refresh from the tab menu (R5) reuses the mounted tab's reload path so a failure lands
// in its normal error state; when the Browser tab is not on screen the failure waits for mount.
const mountedRefresh = new Map<string, () => Promise<void>>();
const pendingRefreshErrors = new Map<string, string>();

export async function refreshWorkspaceBrowser(workspaceId: string): Promise<void> {
  const refresh = mountedRefresh.get(workspaceId);
  if (refresh) {
    await refresh();
    return;
  }
  try {
    await browserApi.reload(workspaceId);
    pendingRefreshErrors.delete(workspaceId);
  } catch (e) {
    pendingRefreshErrors.set(workspaceId, errorText(e));
  }
}

export interface WorkspaceBrowserOptions {
  /** The workspace whose one browser this is (R1). */
  workspaceId: string;
  /** Its Browser tab is selected and its workspace is on screen. */
  active: boolean;
  /** An app overlay (dialog, palette, finder, drawer, zen) covers the page (A4). */
  obscured?: boolean;
}

export interface WorkspaceBrowserModel {
  state: BrowserState;
  /** The typed address, kept in step with navigation events. */
  address: string;
  setAddress: (value: string) => void;
  error: string | null;
  loading: boolean;
  showSkeleton: boolean;
  surfaceRef: RefObject<HTMLDivElement>;
  submit: () => void;
  back: () => void;
  forward: () => void;
  reload: () => void;
}

export function useWorkspaceBrowser({
  workspaceId,
  active,
  obscured = false,
}: WorkspaceBrowserOptions): WorkspaceBrowserModel {
  const [state, setState] = useState<BrowserState>(() => initial(workspaceId));
  const [address, setAddress] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [revealFallback, setRevealFallback] = useState(false);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const lastBounds = useRef("");
  const lastVisible = useRef<boolean | null>(null);
  const current = useRef(workspaceId);
  current.current = workspaceId;

  // A new workspace never shows the previous workspace's page or address (R1).
  useEffect(() => {
    setState(initial(workspaceId));
    setAddress("");
    setError(null);
    lastVisible.current = null;
    return () => {
      // Leaving this workspace must hide its native page at once so it never paints over the
      // workspace that replaced it (A4). This is a hide, not an offload: the grace timer belongs
      // to the session hook and the page keeps running until it fires.
      void browserApi.setVisible(workspaceId, false).catch(() => {});
    };
  }, [workspaceId]);

  // Follow the core's navigation events, ignoring another workspace's (R1, R5).
  useEffect(() => {
    let live = true;
    let stop: (() => void) | undefined;
    browserApi
      .onState((next) => {
        if (!live || next.workspaceId !== workspaceId) return;
        setState(next);
      })
      .then((unlisten) => {
        if (live) stop = unlisten;
        else unlisten();
      })
      .catch(() => {
        // No event bridge (for example a plain test render): the pane still works from replies.
      });
    return () => {
      live = false;
      stop?.();
    };
  }, [workspaceId]);

  // The address bar is driven by what the core says is displayed, never by the typed text (R5).
  useEffect(() => {
    if (state.workspaceId !== workspaceId) return;
    setAddress(displayAddress(state.url));
  }, [state.workspaceId, state.url, workspaceId]);

  const measure = useCallback((): BrowserBounds => {
    const node = surfaceRef.current;
    if (!node) return ZERO_BOUNDS;
    const rect = node.getBoundingClientRect();
    return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
  }, []);

  const setPageVisible = useCallback(
    (next: boolean) => {
      if (lastVisible.current === next) return;
      lastVisible.current = next;
      void browserApi.setVisible(workspaceId, next).catch(() => {});
    },
    [workspaceId],
  );

  // Create the page on the first active visit, and hide it the moment it is left (A4). The core
  // makes creation idempotent, so a second active render never rebuilds a live page.
  useEffect(() => {
    if (!active) {
      setPageVisible(false);
      return;
    }
    let cancelled = false;
    browserApi
      .open(workspaceId, measure())
      .then((next) => {
        if (!cancelled && next.workspaceId === current.current) setState(next);
      })
      .catch((e) => {
        if (!cancelled) setError(errorText(e));
      });
    return () => {
      cancelled = true;
    };
  }, [active, measure, setPageVisible]);

  // Keep the native page over the measured surface; deduplicated so a resize that changes nothing
  // sends nothing (A4, low resources).
  useEffect(() => {
    const node = surfaceRef.current;
    if (!node) return;
    lastBounds.current = "";
    const send = () => {
      const rect = node.getBoundingClientRect();
      const next = { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
      const key = `${next.x},${next.y},${next.width},${next.height}`;
      if (key === lastBounds.current) return;
      lastBounds.current = key;
      void browserApi.setBounds(workspaceId, next).catch(() => {});
    };
    send();
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => send());
    observer?.observe(node);
    window.addEventListener("resize", send);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", send);
    };
  }, [workspaceId]);

  // A real page loading hides the native view behind the skeleton; the fallback bounds how long
  // that can last if no load event ever arrives (R3). A new address starts a fresh skeleton.
  const revealing = state.loading && state.url.toLowerCase() !== START_ADDRESS;
  useEffect(() => {
    setRevealFallback(false);
    if (!revealing) return;
    const timer = window.setTimeout(() => setRevealFallback(true), SKELETON_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, [revealing, state.url]);

  const showSkeleton = active && !obscured && revealing && !revealFallback;

  // Show the live page only when it belongs on screen: the tab is active, nothing covers it, it is
  // not mid-load, and it is not still the neutral start page. The start page is a live about:blank
  // native view that would otherwise paint over the HTML start state (R1), so keep it hidden and
  // let the styled start prompt show through. Hiding for an overlay never tears the page down (A4).
  const atStart = state.url.toLowerCase() === START_ADDRESS;
  const visible = active && !obscured && !atStart && !(revealing && !revealFallback);
  useEffect(() => {
    if (!state.live) {
      lastVisible.current = null;
      return;
    }
    setPageVisible(visible);
  }, [state.live, visible, setPageVisible]);

  const apply = useCallback((reply: Promise<BrowserState>) => {
    reply
      .then((next) => {
        if (next.workspaceId !== current.current) return;
        setState(next);
        setError(null);
      })
      .catch((e) => setError(errorText(e)));
  }, []);

  const submit = useCallback(() => {
    const intent = resolveAddress(address);
    if (intent.kind === "none") return;
    if (intent.kind === "refused") {
      setError(intent.message);
      return;
    }
    setError(null);
    apply(browserApi.navigate(workspaceId, intent.url, measure()));
  }, [address, apply, measure, workspaceId]);

  const back = useCallback(() => apply(browserApi.back(workspaceId)), [apply, workspaceId]);
  const forward = useCallback(
    () => apply(browserApi.forward(workspaceId)),
    [apply, workspaceId],
  );
  const reload = useCallback(() => apply(browserApi.reload(workspaceId)), [apply, workspaceId]);

  const refreshFromMenu = useCallback(async () => {
    const reply = browserApi.reload(workspaceId);
    apply(reply);
    try {
      await reply;
    } catch {
      /* apply has recorded the failure in this tab's error state */
    }
  }, [apply, workspaceId]);

  useEffect(() => {
    mountedRefresh.set(workspaceId, refreshFromMenu);
    return () => {
      if (mountedRefresh.get(workspaceId) === refreshFromMenu) mountedRefresh.delete(workspaceId);
    };
  }, [refreshFromMenu, workspaceId]);

  useEffect(() => {
    const pending = pendingRefreshErrors.get(workspaceId);
    if (pending === undefined) return;
    pendingRefreshErrors.delete(workspaceId);
    setError(pending);
  }, [workspaceId]);

  return {
    state,
    address,
    setAddress,
    error,
    loading: state.loading,
    showSkeleton,
    surfaceRef,
    submit,
    back,
    forward,
    reload,
  };
}
