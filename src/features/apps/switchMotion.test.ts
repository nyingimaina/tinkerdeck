// @ts-expect-error -- Node's fs is available to the test runner; the window build ships no Node types.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  decideSwitchMotion,
  hasViewTransition,
  prefersReducedMotion,
  TAB_TRANSITION,
  WORKSPACE_TRANSITION,
  workspaceViewKey,
} from "./switchMotion";

const pos = (viewKey: string, tabId: string | null = null) => ({ viewKey, tabId });
const on = { workspaceSwitchAnimation: true, tabSwitchAnimation: true };
const css = () => readFileSync("src/styles/global.css", "utf8") as string;

describe("switch motion decision (R6, R7, R8)", () => {
  it("R6: workspace motion plays when the main view changes, including Home to a workspace and between workspaces", () => {
    expect(decideSwitchMotion(pos("home"), pos(workspaceViewKey("a1"), "t1"), on, false, true)).toBe("workspace");
    expect(decideSwitchMotion(pos(workspaceViewKey("a1"), "t1"), pos(workspaceViewKey("a2"), "t2"), on, false, true)).toBe(
      "workspace",
    );
    expect(decideSwitchMotion(pos(workspaceViewKey("a1"), "t1"), pos("editor"), on, false, true)).toBe("workspace");
    expect(decideSwitchMotion(pos("editor"), pos("home"), on, false, true)).toBe("workspace");
  });

  it("R7: tab motion plays only when the tab changes within the same workspace", () => {
    const view = workspaceViewKey("a1");
    expect(decideSwitchMotion(pos(view, "t1"), pos(view, "t2"), on, false, true)).toBe("tab");
    expect(decideSwitchMotion(pos(view, "t1"), pos(view, "t1"), on, false, true)).toBe("none");
    expect(decideSwitchMotion(pos(view, null), pos(view, "t2"), on, false, true)).toBe("none");
    expect(decideSwitchMotion(pos(view, "t1"), pos(view, null), on, false, true)).toBe("none");
    // A workspace change takes the workspace animation, never a tab one.
    expect(decideSwitchMotion(pos(workspaceViewKey("a1"), "t1"), pos(workspaceViewKey("a2"), "t2"), on, false, true)).toBe(
      "workspace",
    );
  });

  it("R8: turning one animation off leaves the other one working, and both off disables both", () => {
    const a = workspaceViewKey("a1");
    const noWorkspace = { workspaceSwitchAnimation: false, tabSwitchAnimation: true };
    const noTab = { workspaceSwitchAnimation: true, tabSwitchAnimation: false };
    expect(decideSwitchMotion(pos("home"), pos(a, "t1"), noWorkspace, false, true)).toBe("none");
    expect(decideSwitchMotion(pos(a, "t1"), pos(a, "t2"), noWorkspace, false, true)).toBe("tab");
    expect(decideSwitchMotion(pos("home"), pos(a, "t1"), noTab, false, true)).toBe("workspace");
    expect(decideSwitchMotion(pos(a, "t1"), pos(a, "t2"), noTab, false, true)).toBe("none");
    const none = { workspaceSwitchAnimation: false, tabSwitchAnimation: false };
    expect(decideSwitchMotion(pos("home"), pos(a, "t1"), none, false, true)).toBe("none");
    expect(decideSwitchMotion(pos(a, "t1"), pos(a, "t2"), none, false, true)).toBe("none");
  });

  it("R8: absent flags mean on, so older configuration keeps both animations", () => {
    const a = workspaceViewKey("a1");
    expect(decideSwitchMotion(pos("home"), pos(a, "t1"), {}, false, true)).toBe("workspace");
    expect(decideSwitchMotion(pos(a, "t1"), pos(a, "t2"), {}, false, true)).toBe("tab");
  });

  it("R6/R7: reduced motion or a missing View Transitions API skips the animation even with both toggles on", () => {
    const a = workspaceViewKey("a1");
    expect(decideSwitchMotion(pos("home"), pos(a, "t1"), on, true, true)).toBe("none");
    expect(decideSwitchMotion(pos(a, "t1"), pos(a, "t2"), on, true, true)).toBe("none");
    expect(decideSwitchMotion(pos("home"), pos(a, "t1"), on, false, false)).toBe("none");
    expect(decideSwitchMotion(pos(a, "t1"), pos(a, "t2"), on, false, false)).toBe("none");
  });

  it("R6/R7/R8: reads the OS reduced-motion preference and the API live", () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    try {
      expect(prefersReducedMotion()).toBe(true);
    } finally {
      window.matchMedia = original;
    }
    const doc = document as unknown as { startViewTransition?: unknown };
    const had = "startViewTransition" in doc;
    const previous = doc.startViewTransition;
    try {
      delete doc.startViewTransition;
      expect(hasViewTransition()).toBe(false);
      doc.startViewTransition = () => ({});
      expect(hasViewTransition()).toBe(true);
    } finally {
      if (!had) delete doc.startViewTransition;
      else doc.startViewTransition = previous;
    }
  });

  it("R6/R7: the motion styles animate both named wrappers, still the root snapshot, ignore pointers and respect reduced motion", () => {
    const text = css();
    expect(WORKSPACE_TRANSITION).toBe("td-workspace-view");
    expect(TAB_TRANSITION).toBe("td-tab-content");
    expect(text).toMatch(/::view-transition-old\(td-workspace-view\)/);
    expect(text).toMatch(/::view-transition-new\(td-workspace-view\)/);
    expect(text).toMatch(/::view-transition-old\(td-tab-content\)/);
    expect(text).toMatch(/::view-transition-new\(td-tab-content\)/);
    expect(text).toMatch(/@keyframes\s+td-workspace-exit/);
    expect(text).toMatch(/@keyframes\s+td-workspace-enter/);
    expect(text).toMatch(/@keyframes\s+td-tab-exit/);
    expect(text).toMatch(/@keyframes\s+td-tab-enter/);
    expect(text).toMatch(/::view-transition\s*\{[^}]*pointer-events:\s*none/s);
    expect(text).toMatch(/::view-transition-old\(root\),\s*::view-transition-new\(root\)\s*\{[^}]*animation:\s*none/s);
    expect(text).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*animation:\s*none/);
  });
});
