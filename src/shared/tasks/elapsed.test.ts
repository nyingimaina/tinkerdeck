import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatElapsed, useNow } from "./elapsed";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("elapsed time", () => {
  it("R3: reads as seconds, minutes and hours, never negative", () => {
    expect([-5, 0, 5_900, 65_000, 7_389_000].map(formatElapsed)).toEqual(["0s", "0s", "5s", "1m 05s", "2h 03m 09s"]);
  });

  it("R3: counts every second only while something runs, leaving no timer behind", () => {
    const view = renderHook(({ ticking }) => useNow(ticking), { initialProps: { ticking: true } });
    const first = view.result.current;
    act(() => void vi.advanceTimersByTime(3_000));
    expect(view.result.current - first).toBe(3_000);
    view.rerender({ ticking: false });
    expect(vi.getTimerCount()).toBe(0);
    view.rerender({ ticking: true });
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("R8: every view reads the same time, from one timer that stops with the last of them", () => {
    const first = renderHook(() => useNow(true));
    act(() => void vi.advanceTimersByTime(400));
    const second = renderHook(() => useNow(true));
    expect(vi.getTimerCount()).toBe(1);
    expect(second.result.current).toBe(first.result.current);
    act(() => void vi.advanceTimersByTime(600));
    expect(second.result.current).toBe(first.result.current);
    first.unmount();
    expect(vi.getTimerCount()).toBe(1);
    second.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
