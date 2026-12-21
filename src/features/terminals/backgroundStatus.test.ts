import { describe, expect, it } from "vitest";
import type { TermState } from "../../state/model";
import { backgroundStatus } from "./backgroundStatus";

describe("backgroundStatus status rules (R9, A1)", () => {
  it("R9: starting, running, detached and stopping all show Working", () => {
    const states: TermState[] = [
      { kind: "starting" },
      { kind: "running" },
      { kind: "detached" },
      { kind: "stopping" },
    ];
    for (const state of states) {
      expect(backgroundStatus(state)).toEqual({ kind: "working", label: "Working" });
    }
  });

  it("R9: a failed start and a non-zero exit show Error", () => {
    expect(backgroundStatus({ kind: "failedToStart", reason: "Could not start" })).toEqual({
      kind: "error",
      label: "Error",
    });
    expect(backgroundStatus({ kind: "exited", code: 1 })).toEqual({ kind: "error", label: "Error" });
    expect(backgroundStatus({ kind: "exited", code: -1 })).toEqual({ kind: "error", label: "Error" });
  });

  it("R9: a clean exit shows Finished and a stopped terminal shows Stopped", () => {
    expect(backgroundStatus({ kind: "exited", code: 0 })).toEqual({
      kind: "finished",
      label: "Finished",
    });
    expect(backgroundStatus({ kind: "stopped" })).toEqual({ kind: "stopped", label: "Stopped" });
  });

  it("R9: an unknown, absent or undetermined state shows Stopped, never Working or Requires user input", () => {
    expect(backgroundStatus(undefined)).toEqual({ kind: "stopped", label: "Stopped" });
    expect(backgroundStatus(null)).toEqual({ kind: "stopped", label: "Stopped" });
    expect(backgroundStatus({ kind: "unknown" } as unknown as TermState, true)).toEqual({
      kind: "stopped",
      label: "Stopped",
    });
  });

  it("R9/A1: a pending prompt shows Requires user input only while the terminal is running", () => {
    expect(backgroundStatus({ kind: "running" }, true)).toEqual({
      kind: "input",
      label: "Requires user input",
    });
    expect(backgroundStatus({ kind: "running" }, false)).toEqual({
      kind: "working",
      label: "Working",
    });
  });

  it("R9/A1: if the terminal stops or exits while a prompt is pending it shows its process status, not Requires user input", () => {
    expect(backgroundStatus({ kind: "stopped" }, true)).toEqual({
      kind: "stopped",
      label: "Stopped",
    });
    expect(backgroundStatus({ kind: "exited", code: 0 }, true)).toEqual({
      kind: "finished",
      label: "Finished",
    });
    expect(backgroundStatus({ kind: "exited", code: 2 }, true)).toEqual({
      kind: "error",
      label: "Error",
    });
    expect(backgroundStatus({ kind: "failedToStart", reason: "bad" }, true)).toEqual({
      kind: "error",
      label: "Error",
    });
  });

  it("R9/A1: a pending mark on a starting, detached or stopping terminal still shows Working", () => {
    expect(backgroundStatus({ kind: "starting" }, true)).toEqual({
      kind: "working",
      label: "Working",
    });
    expect(backgroundStatus({ kind: "detached" }, true)).toEqual({
      kind: "working",
      label: "Working",
    });
    expect(backgroundStatus({ kind: "stopping" }, true)).toEqual({
      kind: "working",
      label: "Working",
    });
  });
});
