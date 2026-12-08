import { describe, expect, it } from "vitest";
import {
  BROWSER_TAB_LABEL,
  BROWSER_TAB_PREFIX,
  browserTabId,
  isBrowserTabId,
  workspaceOfBrowserTab,
} from "./browserTab";

describe("browser tab identity", () => {
  it("R1: each workspace has exactly one stable Browser tab id", () => {
    expect(browserTabId("alpha")).toBe(browserTabId("alpha"));
    expect(browserTabId("alpha")).not.toBe(browserTabId("beta"));
    expect(browserTabId("alpha")).toBe(`${BROWSER_TAB_PREFIX}alpha`);
  });

  it("R1: a Browser tab still names its workspace after the page is offloaded", () => {
    const id = browserTabId("alpha");
    expect(isBrowserTabId(id)).toBe(true);
    expect(workspaceOfBrowserTab(id)).toBe("alpha");
  });

  it("R5: Browser tab ids do not collide with terminal or Console ids", () => {
    expect(isBrowserTabId("console:alpha")).toBe(false);
    expect(isBrowserTabId("terminal-1")).toBe(false);
    expect(workspaceOfBrowserTab("console:alpha")).toBeNull();
    expect(workspaceOfBrowserTab("terminal-1")).toBeNull();
    expect(isBrowserTabId(BROWSER_TAB_PREFIX)).toBe(false);
  });

  it("R5: the tab strip can label the Browser tab", () => {
    expect(BROWSER_TAB_LABEL).toBe("Browser");
  });
});
