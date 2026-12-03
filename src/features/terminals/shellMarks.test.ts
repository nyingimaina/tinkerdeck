import { describe, expect, it } from "vitest";
import {
  initialCompletion,
  MAX_REPORTS,
  parseShellMark,
  reduceShellMark,
  type ConsoleCompletionState,
  type ShellMark,
} from "./shellMarks";

const at = (ms: number) => ms;

function feed(state: ConsoleCompletionState, marks: ShellMark[], start = 1_000, step = 100): ConsoleCompletionState {
  return marks.reduce((s, mark, i) => reduceShellMark(s, mark, at(start + i * step)), state);
}

describe("R6 shell marks", () => {
  it("reads OSC 133 and 633 start, finish and exit codes", () => {
    expect(parseShellMark(133, "A")).toEqual({ kind: "prompt", exitCode: null });
    expect(parseShellMark(133, "B")).toEqual({ kind: "commandStart", exitCode: null });
    expect(parseShellMark(633, "C")).toEqual({ kind: "commandStart", exitCode: null });
    expect(parseShellMark(133, "D;0")).toEqual({ kind: "commandFinished", exitCode: 0 });
    expect(parseShellMark(633, "D;7")).toEqual({ kind: "commandFinished", exitCode: 7 });
    expect(parseShellMark(133, "D")).toEqual({ kind: "commandFinished", exitCode: null });
  });

  it("ignores OSC kinds and payloads that are not shell integration", () => {
    expect(parseShellMark(0, "A")).toBeNull();
    expect(parseShellMark(133, "E;anything")).toBeNull();
    expect(parseShellMark(633, "Z")).toBeNull();
  });

  it("turns a finish with exit code 0 into succeeded and a non-zero code into failed", () => {
    const ok = feed(initialCompletion(), [
      { kind: "commandStart", exitCode: null },
      { kind: "commandFinished", exitCode: 0 },
    ]);
    expect(ok.running).toBeNull();
    expect(ok.reports).toHaveLength(1);
    expect(ok.reports[0]).toMatchObject({ status: "succeeded", exitCode: 0, durationMs: 100 });

    const bad = feed(initialCompletion(), [
      { kind: "commandStart", exitCode: null },
      { kind: "commandFinished", exitCode: 3 },
    ]);
    expect(bad.reports[0]).toMatchObject({ status: "failed", exitCode: 3 });
  });

  it("shows only a completion, not a verdict, when the finish mark carries no exit code", () => {
    const state = feed(initialCompletion(), [
      { kind: "commandStart", exitCode: null },
      { kind: "commandFinished", exitCode: null },
    ]);
    expect(state.reports[0]).toMatchObject({ status: "finished", exitCode: null });
  });

  it("keeps a long-running command running until its own finish mark arrives", () => {
    const started = reduceShellMark(initialCompletion(), { kind: "commandStart", exitCode: null }, 1_000);
    const stillRunning = reduceShellMark(started, { kind: "prompt", exitCode: null }, 500_000);
    expect(stillRunning.running).toEqual({ startedAt: 1_000 });
    expect(stillRunning.reports).toHaveLength(0);

    const done = reduceShellMark(stillRunning, { kind: "commandFinished", exitCode: 0 }, 500_000);
    expect(done.running).toBeNull();
    expect(done.reports[0].durationMs).toBe(499_000);
  });

  it("never invents a completed command from a finish mark without a start", () => {
    const state = feed(initialCompletion(), [
      { kind: "commandFinished", exitCode: 0 },
      { kind: "prompt", exitCode: null },
    ]);
    expect(state).toEqual(initialCompletion());
  });

  it("reports each command of a session separately, oldest first and bounded", () => {
    let state = initialCompletion();
    for (let i = 0; i < MAX_REPORTS + 3; i += 1) {
      state = reduceShellMark(state, { kind: "commandStart", exitCode: null }, i * 10);
      state = reduceShellMark(state, { kind: "commandFinished", exitCode: i }, i * 10 + 1);
    }
    expect(state.reports).toHaveLength(MAX_REPORTS);
    // The last two commands are kept as their own reports.
    expect(state.reports[state.reports.length - 1]).toMatchObject({ exitCode: MAX_REPORTS + 2 });
    expect(state.reports[state.reports.length - 2]).toMatchObject({ exitCode: MAX_REPORTS + 1 });
  });

  it("stays completely empty when the shell supplies no marks", () => {
    let state = initialCompletion();
    for (const mark of [
      { kind: "prompt", exitCode: null },
      { kind: "prompt", exitCode: null },
    ] as ShellMark[]) {
      state = reduceShellMark(state, mark, 10);
    }
    expect(state).toEqual(initialCompletion());
  });
});
