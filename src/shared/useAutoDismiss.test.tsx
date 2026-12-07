import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTO_DISMISS_MS, useAutoDismiss } from "./useAutoDismiss";

const advance = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

describe("useAutoDismiss", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("R1: stays visible for about twelve seconds, then hides itself with no user action", () => {
    const token = {};
    const { result } = renderHook(() => useAutoDismiss(token));

    expect(result.current.visible).toBe(true);
    advance(AUTO_DISMISS_MS - 1);
    expect(result.current.visible).toBe(true);
    advance(1);
    expect(result.current.visible).toBe(false);
  });

  it("R1: still clears when the window is hidden or unfocused (the timer is not gated on focus)", () => {
    const token = {};
    const { result } = renderHook(() => useAutoDismiss(token));

    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("blur"));
    });
    advance(AUTO_DISMISS_MS);
    expect(result.current.visible).toBe(false);
  });

  it("R1: a new token restarts the delay and shows the card again on the one hook", () => {
    const first = {};
    const { result, rerender } = renderHook(({ token }) => useAutoDismiss(token), { initialProps: { token: first } });

    advance(AUTO_DISMISS_MS);
    expect(result.current.visible).toBe(false);

    const second = {};
    rerender({ token: second });
    expect(result.current.visible).toBe(true);
    advance(AUTO_DISMISS_MS - 1);
    expect(result.current.visible).toBe(true);
    advance(1);
    expect(result.current.visible).toBe(false);
  });

  it("R1: a cleared card does not reappear for the same token, even much later", () => {
    const token = {};
    const { result, rerender } = renderHook(({ token }) => useAutoDismiss(token), { initialProps: { token } });

    advance(AUTO_DISMISS_MS);
    expect(result.current.visible).toBe(false);
    rerender({ token });
    advance(AUTO_DISMISS_MS * 3);
    expect(result.current.visible).toBe(false);
  });

  it("R2: dismiss hides at once and keeps it hidden until the next token arrives", () => {
    const first = {};
    const { result, rerender } = renderHook(({ token }) => useAutoDismiss(token), { initialProps: { token: first } });

    act(() => result.current.dismiss());
    expect(result.current.visible).toBe(false);
    advance(AUTO_DISMISS_MS);
    expect(result.current.visible).toBe(false);

    const second = {};
    rerender({ token: second });
    expect(result.current.visible).toBe(true);
  });

  it("R2: unmounting clears the timer so nothing fires afterwards", () => {
    const token = {};
    const { unmount } = renderHook(() => useAutoDismiss(token));
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
