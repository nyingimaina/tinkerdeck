import { describe, expect, it } from "vitest";
import type { AppDef, TermState } from "../../state/model";
import { zenGroups } from "./zenGroups";

const workspace = (id: string, name: string, terminalIds: string[]): AppDef => ({
  id,
  name,
  root: `D:\\${name}`,
  terminals: terminalIds.map((tid) => ({ id: tid, name: `term-${tid}`, cwd: ".", command: "run", env: {} })),
});

const states = (over: Record<string, TermState>): ((id: string) => TermState) => (id) => over[id] ?? { kind: "stopped" };

describe("zenGroups", () => {
  it("R3/A3: lists only running, starting or detached terminals and groups them in workspace order", () => {
    const apps = [workspace("w1", "Alpha", ["a1", "a2", "a3"]), workspace("w2", "Beta", ["b1", "b2"])];
    const stateOf = states({
      a1: { kind: "running" },
      a2: { kind: "stopped" },
      a3: { kind: "starting" },
      b1: { kind: "detached" },
      b2: { kind: "exited", code: 0 },
    });
    const groups = zenGroups(apps, stateOf);
    expect(groups.map((g) => g.appId)).toEqual(["w1", "w2"]);
    expect(groups.map((g) => g.appName)).toEqual(["Alpha", "Beta"]);
    expect(groups[0].terminals.map((t) => t.terminalId)).toEqual(["a1", "a3"]);
    expect(groups[1].terminals.map((t) => t.terminalId)).toEqual(["b1"]);
  });

  it("A3: omits a workspace with no live terminal so it leaves no empty group", () => {
    const apps = [workspace("w1", "Alpha", ["a1"]), workspace("w2", "Beta", ["b1"]), workspace("w3", "Gamma", ["c1"])];
    const groups = zenGroups(apps, states({ a1: { kind: "running" }, c1: { kind: "stopped" } }));
    expect(groups.map((g) => g.appId)).toEqual(["w1"]);
  });

  it("R3: excludes stopping, exited and failed-to-start terminals but keeps the live ones around them", () => {
    const apps = [workspace("w1", "Alpha", ["a1", "a2", "a3", "a4", "a5"])];
    const stateOf = states({
      a1: { kind: "stopping" },
      a2: { kind: "exited", code: 1 },
      a3: { kind: "failedToStart", reason: "missing" },
      a4: { kind: "detached" },
      a5: { kind: "running" },
    });
    expect(zenGroups(apps, stateOf)[0].terminals.map((t) => t.terminalId)).toEqual(["a4", "a5"]);
  });

  it("R3: includes workspaces other than the current one and ends with an empty list when nothing runs", () => {
    const apps = [workspace("w1", "Alpha", ["a1"]), workspace("w2", "Beta", ["b1"])];
    const all = zenGroups(apps, states({ a1: { kind: "running" }, b1: { kind: "running" } }));
    expect(all.flatMap((g) => g.terminals.map((t) => `${t.appName}/${t.terminalName}`))).toEqual([
      "Alpha/term-a1",
      "Beta/term-b1",
    ]);
    expect(zenGroups(apps, states({}))).toEqual([]);
    expect(zenGroups([], states({}))).toEqual([]);
  });

  it("R3: lists all fifty running terminals across ten workspaces without paging any away", () => {
    const apps = Array.from({ length: 10 }, (_, w) =>
      workspace(`w${w}`, `Space ${w}`, Array.from({ length: 5 }, (_, t) => `t${w}-${t}`)),
    );
    const allRunning = Object.fromEntries(
      apps.flatMap((app) => app.terminals.map((terminal) => [terminal.id, { kind: "running" } as TermState])),
    );
    const groups = zenGroups(apps, states(allRunning));
    expect(groups).toHaveLength(10);
    expect(groups.map((g) => g.terminals.length)).toEqual(Array(10).fill(5));
    const ids = groups.flatMap((g) => g.terminals.map((t) => t.terminalId));
    expect(ids).toHaveLength(50);
    expect(new Set(ids).size).toBe(50);
  });

  it("R3: taskbar entries carry only the workspace and terminal name, never command output or environment", () => {
    const apps = [workspace("w1", "Alpha", ["a1"])];
    const [entry] = zenGroups(apps, states({ a1: { kind: "running" } }))[0].terminals;
    expect(Object.keys(entry).sort()).toEqual(["appId", "appName", "state", "terminalId", "terminalName"]);
    expect(entry).not.toHaveProperty("command");
    expect(entry).not.toHaveProperty("env");
    expect(entry).not.toHaveProperty("output");
  });
});
