// A small keyed auto-dismiss timer for a self-clearing notice (R1, R2).

import { useCallback, useEffect, useRef, useState } from "react";

/** About twelve seconds, the app's existing self-clearing-notice delay. */
export const AUTO_DISMISS_MS = 12_000;

export interface AutoDismiss {
  /** True while the card for the latest token should be on screen. */
  visible: boolean;
  /** Hide the card at once; it stays hidden until a new token arrives. */
  dismiss: () => void;
}

/**
 * Keep a notice on screen for about `delayMs` after the latest token, then hide it by itself.
 * The token is compared by identity: a reducer that hands back the same object on no change
 * restarts nothing, while a new start or finish mark (a new state object) restarts the delay
 * and shows the card again. Dismissing hides the current token only; the next token shows it.
 */
export function useAutoDismiss(token: unknown, delayMs: number = AUTO_DISMISS_MS): AutoDismiss {
  const [hiddenToken, setHiddenToken] = useState<unknown>(undefined);
  const shownToken = useRef(token);

  useEffect(() => {
    shownToken.current = token;
    setHiddenToken(undefined);
    const timer = window.setTimeout(() => setHiddenToken(token), delayMs);
    return () => window.clearTimeout(timer);
  }, [token, delayMs]);

  const dismiss = useCallback(() => setHiddenToken(shownToken.current), []);

  return { visible: hiddenToken !== token, dismiss };
}
