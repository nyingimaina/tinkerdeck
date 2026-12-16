import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { gitTabId } from "./gitTab";
import { useWorkspaceGitTab, type WorkspaceGitTabState } from "./useWorkspaceGitTab";

const closed: WorkspaceGitTabState = { open: false, selected: false, view: "changes", mounted: false };

describe("useWorkspaceGitTab", () => {
  it("R3: a workspace never opened is closed, unselected, on Changes and unmounted", () => {
    const { result } = renderHook(() => useWorkspaceGitTab());
    expect(result.current.stateOf("alpha")).toEqual(closed);
    expect(result.current.stateOf(null)).toEqual(closed);
    expect(result.current.tabId("alpha")).toBe(gitTabId("alpha"));

    act(() => {
      result.current.close("ghost");
      result.current.select("ghost");
      result.current.clear("ghost");
      result.current.forget("ghost");
    });
    expect(result.current.stateOf("ghost")).toEqual(closed);
  });

  it("R3: opening selects the single Git tab, reopening never duplicates it, and another workspace stays separate", () => {
    const { result } = renderHook(() => useWorkspaceGitTab());

    act(() => result.current.open("alpha"));
    expect(result.current.stateOf("alpha")).toEqual({ open: true, selected: true, view: "changes", mounted: true });

    act(() => result.current.open("alpha", "history"));
    expect(result.current.stateOf("alpha")).toEqual({ open: true, selected: true, view: "history", mounted: true });

    // A second workspace's Git tab is its own state; the first is untouched.
    act(() => result.current.open("beta"));
    expect(result.current.stateOf("alpha")).toEqual({ open: true, selected: true, view: "history", mounted: true });
    expect(result.current.stateOf("beta")).toEqual({ open: true, selected: true, view: "changes", mounted: true });
  });

  it("R3/A2: closing removes the tab from the strip but keeps its view and mounted state for reopening", () => {
    const { result } = renderHook(() => useWorkspaceGitTab());
    act(() => result.current.open("alpha", "history"));

    act(() => result.current.close("alpha"));
    expect(result.current.stateOf("alpha")).toEqual({ open: false, selected: false, view: "history", mounted: true });

    act(() => result.current.open("alpha"));
    expect(result.current.stateOf("alpha")).toEqual({ open: true, selected: true, view: "history", mounted: true });
  });

  it("R3/A2: selecting a closed tab does nothing and clearing selection keeps the tab open, mounted and on its view", () => {
    const { result } = renderHook(() => useWorkspaceGitTab());

    act(() => result.current.select("alpha"));
    expect(result.current.stateOf("alpha")).toEqual(closed);

    act(() => result.current.open("alpha", "history"));
    act(() => result.current.clear("alpha"));
    expect(result.current.stateOf("alpha")).toEqual({ open: true, selected: false, view: "history", mounted: true });

    act(() => result.current.select("alpha"));
    expect(result.current.stateOf("alpha")).toEqual({ open: true, selected: true, view: "history", mounted: true });

    act(() => result.current.setView("alpha", "changes"));
    expect(result.current.stateOf("alpha")).toEqual({ open: true, selected: true, view: "changes", mounted: true });
  });

  it("R4: opening selects the workspace Git tab the same way from the Git button or the footer branch", () => {
    const { result } = renderHook(() => useWorkspaceGitTab());
    act(() => result.current.open("alpha"));
    act(() => result.current.clear("alpha"));

    // Both controls call open: an open tab is selected again rather than made a second tab.
    act(() => result.current.open("alpha"));
    expect(result.current.stateOf("alpha")).toEqual({ open: true, selected: true, view: "changes", mounted: true });

    act(() => result.current.close("alpha"));
    act(() => result.current.open("alpha", "history"));
    expect(result.current.stateOf("alpha")).toEqual({ open: true, selected: true, view: "history", mounted: true });
  });

  it("R5: forgetting a workspace drops its Git tab state so a deleted workspace leaves nothing behind", () => {
    const { result } = renderHook(() => useWorkspaceGitTab());
    act(() => result.current.open("alpha", "history"));
    act(() => result.current.forget("alpha"));
    act(() => result.current.forget("alpha"));
    expect(result.current.stateOf("alpha")).toEqual(closed);
    expect(result.current.stateOf("beta")).toEqual(closed);
  });
});
