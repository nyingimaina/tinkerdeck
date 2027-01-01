// How long a task has been running, and the one-second beat that keeps it counting (R3).
import { useEffect, useState } from "react";

/** "5s", "1m 05s" or "2h 03m 09s". */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  if (hours > 0) return `${hours}h ${two(minutes)}m ${two(seconds)}s`;
  return minutes > 0 ? `${minutes}m ${two(seconds)}s` : `${seconds}s`;
}

/** The current time, re-rendering every second while `ticking`; otherwise there is no timer. */
export function useNow(ticking: boolean): number {
  const [, setBeat] = useState(0);
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setBeat((n) => n + 1), 1_000);
    return () => window.clearInterval(timer);
  }, [ticking]);
  return Date.now();
}
