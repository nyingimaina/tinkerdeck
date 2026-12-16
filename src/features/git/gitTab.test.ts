import { describe, expect, it } from "vitest";
import { GIT_TAB_LABEL, GIT_TAB_PREFIX, gitTabId, isGitTabId, workspaceOfGitTab } from "./gitTab";

describe("Git tab identity", () => {
  it("R3: each workspace has exactly one stable Git tab id", () => {
    expect(gitTabId("alpha")).toBe(gitTabId("alpha"));
    expect(gitTabId("alpha")).not.toBe(gitTabId("beta"));
    expect(gitTabId("alpha")).toBe(`${GIT_TAB_PREFIX}alpha`);
  });

  it("R3: a Git tab id names its workspace and has a stable label", () => {
    const id = gitTabId("alpha");
    expect(isGitTabId(id)).toBe(true);
    expect(workspaceOfGitTab(id)).toBe("alpha");
    expect(GIT_TAB_LABEL).toBe("Git");
  });

  it("R5: Git tab ids do not collide with terminal, Console, editor or Browser ids", () => {
    expect(isGitTabId("console:alpha")).toBe(false);
    expect(isGitTabId("browser:alpha")).toBe(false);
    expect(isGitTabId("terminal-1")).toBe(false);
    expect(workspaceOfGitTab("console:alpha")).toBeNull();
    expect(workspaceOfGitTab("browser:alpha")).toBeNull();
    expect(workspaceOfGitTab("terminal-1")).toBeNull();
    expect(isGitTabId(GIT_TAB_PREFIX)).toBe(false);
  });
});
