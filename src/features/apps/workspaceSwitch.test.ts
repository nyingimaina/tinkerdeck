import { describe, expect, it } from "vitest";
import type { TermState } from "../../state/model";
import {
  WORKSPACE_SWITCH_DELAY_MS,
  isActiveTabReady,
  showsStatusBanner,
  snapshotActiveTab,
  type ActiveTabSnapshot,
  type SwitchSignals,
} from "./workspaceSwitch";

const signals = (over: Partial<SwitchSignals> = {}): SwitchSignals => ({
  activeEditorLoaded: false,
  firstOutputIds: new Set(),
  bannerShownIds: new Set(),
  ...over,
});

describe("workspace switch readiness (R5, A4)", () => {
  it("R5: the delay is about 150 ms", () => {
    expect(WORKSPACE_SWITCH_DELAY_MS).toBe(150);
  });

  it("A4: snapshotActiveTab freezes whether a terminal was already mounted before the switch", () => {
    const running: TermState = { kind: "running" };
    const already = snapshotActiveTab({ tabId: "t1", kind: "terminal", stateOf: () => running, openedTerminalIds: ["t1"] });
    expect(already).toEqual({ kind: "terminal", id: "t1", alreadyMounted: true, state: running });

    const fresh = snapshotActiveTab({ tabId: "t2", kind: "terminal", stateOf: () => running, openedTerminalIds: ["t1"] });
    expect(fresh.alreadyMounted).toBe(false);
    // Even after openedTerminalIds later gains t2, the snapshot still waits for its own signal.
    expect(isActiveTabReady(fresh, signals())).toBe(false);
    expect(isActiveTabReady(fresh, signals({ firstOutputIds: new Set(["t2"]) }))).toBe(true);

    expect(snapshotActiveTab({ tabId: null, kind: "terminal" })).toEqual({
      kind: "none",
      id: "",
      alreadyMounted: false,
      state: null,
    });
    expect(snapshotActiveTab({ tabId: "e1", kind: "editor" })).toEqual({
      kind: "editor",
      id: "e1",
      alreadyMounted: false,
      state: null,
    });
    expect(snapshotActiveTab({ tabId: "g1", kind: "other" }).kind).toBe("other");
  });

  it("R5/A4: a workspace with no active tab or a tab with no async loading is ready immediately", () => {
    const none: ActiveTabSnapshot = { kind: "none", id: "", alreadyMounted: false, state: null };
    const other: ActiveTabSnapshot = { kind: "other", id: "git-a", alreadyMounted: false, state: null };
    expect(isActiveTabReady(none, signals())).toBe(true);
    expect(isActiveTabReady(other, signals())).toBe(true);
  });

  it("R5: an editor tab waits until it has finished loading", () => {
    const editor: ActiveTabSnapshot = { kind: "editor", id: "e1", alreadyMounted: false, state: null };
    expect(isActiveTabReady(editor, signals())).toBe(false);
    expect(isActiveTabReady(editor, signals({ activeEditorLoaded: true }))).toBe(true);
  });

  it("R5: an already mounted terminal or console is ready when shown without waiting for output", () => {
    const running: TermState = { kind: "running" };
    const stopped: TermState = { kind: "stopped" };
    for (const kind of ["terminal", "console"] as const) {
      const mounted: ActiveTabSnapshot = { kind, id: "t1", alreadyMounted: true, state: running };
      expect(isActiveTabReady(mounted, signals())).toBe(true);
      const stoppedMounted: ActiveTabSnapshot = { kind, id: "t2", alreadyMounted: true, state: stopped };
      expect(isActiveTabReady(stoppedMounted, signals())).toBe(true);
    }
  });

  it("R5: a newly opened running terminal is ready on its first output, or on its banner if it fails or exits during the switch", () => {
    const fresh: ActiveTabSnapshot = {
      kind: "terminal",
      id: "t1",
      alreadyMounted: false,
      state: { kind: "running" },
    };
    expect(isActiveTabReady(fresh, signals())).toBe(false);
    expect(isActiveTabReady(fresh, signals({ firstOutputIds: new Set(["t1"]) }))).toBe(true);
    expect(isActiveTabReady(fresh, signals({ bannerShownIds: new Set(["t1"]) }))).toBe(true);
  });

  it("R5: a stopped, exited or failed terminal is ready once mounted with its status banner shown, or on first output if it starts", () => {
    const states: TermState[] = [
      { kind: "stopped" },
      { kind: "exited", code: 0 },
      { kind: "failedToStart", reason: "boom" },
    ];
    for (const state of states) {
      expect(showsStatusBanner(state)).toBe(true);
      const fresh: ActiveTabSnapshot = { kind: "terminal", id: "t1", alreadyMounted: false, state };
      expect(isActiveTabReady(fresh, signals())).toBe(false);
      expect(isActiveTabReady(fresh, signals({ bannerShownIds: new Set(["t1"]) }))).toBe(true);
      expect(isActiveTabReady(fresh, signals({ firstOutputIds: new Set(["t1"]) }))).toBe(true);
    }
    expect(showsStatusBanner({ kind: "running" })).toBe(false);
    expect(showsStatusBanner({ kind: "starting" })).toBe(false);
    expect(showsStatusBanner({ kind: "detached" })).toBe(false);
  });
});
