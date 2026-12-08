import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BROWSER_GRACE_MS, useBrowserSessions } from "./useBrowserSessions";

const { api } = vi.hoisted(() => ({
  api: { offload: vi.fn(), forget: vi.fn() },
}));

vi.mock("../../api/browser", () => ({ browserApi: api }));

function setup(initial: string | null = "a") {
  return renderHook(
    ({ activeWorkspaceId }: { activeWorkspaceId: string | null }) =>
      useBrowserSessions({ activeWorkspaceId }),
    { initialProps: { activeWorkspaceId: initial } },
  );
}

beforeEach(() => {
  api.offload.mockReset().mockResolvedValue({});
  api.forget.mockReset().mockResolvedValue({});
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("browser sessions", () => {
  it("R1: each workspace keeps its own Browser tab selection", () => {
    const { result, rerender } = setup("a");
    expect(result.current.activeBrowserWorkspaceId).toBeNull();

    act(() => result.current.selectBrowserTab("a"));
    expect(result.current.isBrowserTab("a")).toBe(true);
    expect(result.current.isBrowserTab("b")).toBe(false);
    expect(result.current.activeBrowserWorkspaceId).toBe("a");

    rerender({ activeWorkspaceId: "b" });
    // B's Browser tab was never visited, so nothing is on screen and no page exists.
    expect(result.current.activeBrowserWorkspaceId).toBeNull();

    act(() => result.current.selectBrowserTab("b"));
    expect(result.current.activeBrowserWorkspaceId).toBe("b");

    rerender({ activeWorkspaceId: "a" });
    expect(result.current.isBrowserTab("a")).toBe(true);
    expect(result.current.activeBrowserWorkspaceId).toBe("a");
  });

  it("R2: leaving a workspace starts a grace delay and tears the page down only when it fires", () => {
    const { result, rerender } = setup("a");
    act(() => result.current.selectBrowserTab("a"));

    rerender({ activeWorkspaceId: "b" });
    act(() => vi.advanceTimersByTime(BROWSER_GRACE_MS - 1));
    expect(api.offload).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(1));
    expect(api.offload).toHaveBeenCalledTimes(1);
    expect(api.offload).toHaveBeenCalledWith("a");
  });

  it("R2: returning before the grace delay cancels the offload and keeps the live page", () => {
    const { result, rerender } = setup("a");
    act(() => result.current.selectBrowserTab("a"));

    rerender({ activeWorkspaceId: "b" });
    act(() => vi.advanceTimersByTime(BROWSER_GRACE_MS / 2));
    rerender({ activeWorkspaceId: "a" });

    act(() => vi.advanceTimersByTime(BROWSER_GRACE_MS * 2));
    expect(api.offload).not.toHaveBeenCalled();
  });

  it("R2: rapid hops keep one pending teardown rather than stacking several", () => {
    const { result, rerender } = setup("a");
    act(() => result.current.selectBrowserTab("a"));

    for (let hop = 0; hop < 4; hop += 1) {
      rerender({ activeWorkspaceId: "b" });
      act(() => vi.advanceTimersByTime(1000));
      rerender({ activeWorkspaceId: "a" });
      act(() => vi.advanceTimersByTime(1000));
    }
    rerender({ activeWorkspaceId: "b" });
    act(() => vi.advanceTimersByTime(BROWSER_GRACE_MS * 3));

    expect(api.offload).toHaveBeenCalledTimes(1);
    expect(api.offload).toHaveBeenCalledWith("a");
  });

  it("R2: offloading the workspace being left never tears down another visited workspace", () => {
    const { result, rerender } = setup("a");
    act(() => result.current.selectBrowserTab("a"));

    // Visit B too, then leave A while B's Browser tab is the one on screen.
    rerender({ activeWorkspaceId: "b" });
    act(() => result.current.selectBrowserTab("b"));
    act(() => vi.advanceTimersByTime(BROWSER_GRACE_MS));

    expect(api.offload).toHaveBeenCalledTimes(1);
    expect(api.offload).toHaveBeenCalledWith("a");
    expect(api.offload).not.toHaveBeenCalledWith("b");
    expect(result.current.activeBrowserWorkspaceId).toBe("b");
  });

  it("R2: leaving the Browser tab in the same workspace also starts the grace delay", () => {
    const { result } = setup("a");
    act(() => result.current.selectBrowserTab("a"));

    act(() => result.current.clearBrowserTab("a"));
    act(() => vi.advanceTimersByTime(BROWSER_GRACE_MS));
    expect(api.offload).toHaveBeenCalledWith("a");
  });

  it("R2: a workspace that was never visited is never offloaded", () => {
    const { rerender } = setup("a");
    rerender({ activeWorkspaceId: "b" });
    act(() => vi.advanceTimersByTime(BROWSER_GRACE_MS * 2));
    expect(api.offload).not.toHaveBeenCalled();
  });

  it("A2: forgetting a deleted workspace cancels its teardown and clears its selection", () => {
    const { result, rerender } = setup("a");
    act(() => result.current.selectBrowserTab("a"));
    rerender({ activeWorkspaceId: "b" });

    act(() => result.current.forgetWorkspace("a"));

    expect(api.forget).toHaveBeenCalledWith("a");
    expect(result.current.isBrowserTab("a")).toBe(false);
    act(() => vi.advanceTimersByTime(BROWSER_GRACE_MS * 2));
    expect(api.offload).not.toHaveBeenCalled();
  });

  it("A2: unmounting releases the pending teardown timer", () => {
    const { result, rerender, unmount } = setup("a");
    act(() => result.current.selectBrowserTab("a"));
    rerender({ activeWorkspaceId: "b" });

    unmount();
    act(() => vi.advanceTimersByTime(BROWSER_GRACE_MS * 2));
    expect(api.offload).not.toHaveBeenCalled();
  });
});
