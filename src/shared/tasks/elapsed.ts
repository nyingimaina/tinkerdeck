// How long a task has been running, and the one-second beat that keeps it counting (R3).
import { useSyncExternalStore } from "react";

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

// One beat for every view, so they never show different times for the same task.
let beat = Date.now();
let timer: number | undefined;
const tickers = new Set<() => void>();

function tick(ticker: () => void) {
  tickers.add(ticker);
  if (timer === undefined) {
    beat = Date.now();
    timer = window.setInterval(() => {
      beat = Date.now();
      tickers.forEach((each) => each());
    }, 1_000);
  }
  return () => {
    tickers.delete(ticker);
    if (tickers.size > 0) return;
    window.clearInterval(timer);
    timer = undefined;
  };
}

const idle = () => () => {};
const readBeat = () => beat;

/** The time of the shared beat, re-rendering every second while `ticking`; with no one ticking there is no timer. */
export function useNow(ticking: boolean): number {
  return useSyncExternalStore(ticking ? tick : idle, readBeat);
}
