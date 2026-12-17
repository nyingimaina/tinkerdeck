import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceSwitchLoader } from "./useWorkspaceSwitchLoader";

describe("useWorkspaceSwitchLoader (R5)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("R5: an almost-instant switch shows no loading indication at all and leaves no timer", () => {
    const { result, rerender } = renderHook(
      ({ switchId, ready }: { switchId: string | null; ready: boolean }) =>
        useWorkspaceSwitchLoader({ switchId, ready }),
      { initialProps: { switchId: "a", ready: false } },
    );
    expect(result.current).toBe(false);
    act(() => vi.advanceTimersByTime(100));
    expect(result.current).toBe(false);

    rerender({ switchId: "a", ready: true });
    expect(result.current).toBe(false);
    act(() => vi.advanceTimersByTime(500));
    expect(result.current).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("R5: the loading indication appears only after about 150 ms and hides immediately when ready", () => {
    const { result, rerender } = renderHook(
      ({ switchId, ready }: { switchId: string | null; ready: boolean }) =>
        useWorkspaceSwitchLoader({ switchId, ready }),
      { initialProps: { switchId: "a", ready: false } },
    );

    act(() => vi.advanceTimersByTime(149));
    expect(result.current).toBe(false);
    act(() => vi.advanceTimersByTime(1));
    expect(result.current).toBe(true);

    rerender({ switchId: "a", ready: true });
    expect(result.current).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("R5: a newer switch cancels an older pending timer and clears an older visible indication", () => {
    const { result, rerender } = renderHook(
      ({ switchId, ready }: { switchId: string | null; ready: boolean }) =>
        useWorkspaceSwitchLoader({ switchId, ready }),
      { initialProps: { switchId: "a", ready: false } },
    );
    act(() => vi.advanceTimersByTime(100));

    rerender({ switchId: "b", ready: false });
    // The older timer would have fired 50 ms from now; it must not show anything for "a".
    act(() => vi.advanceTimersByTime(60));
    expect(result.current).toBe(false);

    // The new switch gets its own 150 ms delay.
    act(() => vi.advanceTimersByTime(90));
    expect(result.current).toBe(true);

    // Switching again while visible hides it at once rather than leaving the old one on screen.
    rerender({ switchId: "c", ready: false });
    expect(result.current).toBe(false);
    rerender({ switchId: "c", ready: true });
    expect(result.current).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("R5: returning to a workspace while another switch is pending does not revive a stale indication", () => {
    const { result, rerender } = renderHook(
      ({ switchId, ready }: { switchId: string | null; ready: boolean }) =>
        useWorkspaceSwitchLoader({ switchId, ready }),
      { initialProps: { switchId: "a", ready: false } },
    );
    act(() => vi.advanceTimersByTime(150));
    expect(result.current).toBe(true);

    rerender({ switchId: "b", ready: false });
    expect(result.current).toBe(false);
    rerender({ switchId: "a", ready: false });
    expect(result.current).toBe(false);
    act(() => vi.advanceTimersByTime(150));
    expect(result.current).toBe(true);
  });

  it("R5: leaving a workspace or unmounting releases the pending timer", () => {
    const { result, rerender, unmount } = renderHook(
      ({ switchId, ready }: { switchId: string | null; ready: boolean }) =>
        useWorkspaceSwitchLoader({ switchId, ready }),
      { initialProps: { switchId: "a" as string | null, ready: false } },
    );
    expect(vi.getTimerCount()).toBe(1);

    rerender({ switchId: null, ready: false });
    expect(result.current).toBe(false);
    expect(vi.getTimerCount()).toBe(0);

    rerender({ switchId: "a", ready: false });
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
