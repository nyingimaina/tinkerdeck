// The in-app (web) provider: one transient alert for a finish the OS could not show (R6, R7).
//
// It is deliberately not a browser or Web Push notification (the app has no browser build): it is
// the app's normal in-flow banner, so it never covers the terminal or traps focus. One slot only:
// a second alert replaces the first instead of stacking, and the existing twelve-second auto-dismiss
// with a keyboard-reachable close button keeps it from lingering.

import { useEffect, useRef, useState } from "react";
import { notificationsApi, type FallbackAlert as FallbackAlertPayload } from "../../api/notifications";
import { AUTO_DISMISS_MS, useAutoDismiss } from "../../shared/useAutoDismiss";
import { Banner } from "../apps/Banner";

interface ShownAlert extends FallbackAlertPayload {
  /** A fresh identity per event, so the auto-dismiss timer restarts for every new alert. */
  id: number;
}

export function FallbackAlert() {
  const [alert, setAlert] = useState<ShownAlert | null>(null);
  const nextId = useRef(0);

  useEffect(() => {
    let live = true;
    let stop: (() => void) | null = null;
    notificationsApi
      .onFallback((payload) => {
        if (!live) return;
        nextId.current += 1;
        setAlert({ id: nextId.current, title: payload.title, body: payload.body });
      })
      .then((unlisten) => {
        if (live) stop = unlisten;
        else unlisten();
      })
      .catch(() => {
        // No window event bridge (for example a plain test render): there is simply no fallback.
      });
    return () => {
      live = false;
      stop?.();
    };
  }, []);

  const { visible, dismiss } = useAutoDismiss(alert, AUTO_DISMISS_MS);

  if (!alert || !visible) return null;

  return (
    <Banner kind="info" actions={[{ label: "Close", onClick: dismiss }]}>
      <strong>{alert.title}</strong> {alert.body}
    </Banner>
  );
}
