import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AppDef, TerminalDef } from "../../state/model";
import { useTerminalPlacement, type PlacementSaveResult } from "./useTerminalPlacement";

const T = (id: string, name: string, extra: Partial<TerminalDef> = {}): TerminalDef => ({
  id,
  name,
  cwd: ".",
  command: "",
  env: {},
  ...extra,
});
const W = (id: string, name: string, terminals: TerminalDef[]): AppDef => ({
  id,
  name,
  root: `E:\\${id}`,
  terminals,
});

const appsWith = (): AppDef[] => [
  W("a1", "Shop", [
    T("t1", "api", { command: "dotnet run", placement: "fab" }),
    T("t2", "web", { command: "npm run dev" }),
  ]),
  W("a2", "Docs", [T("t3", "mkdocs", { placement: "fab" })]),
];

function setup(apps: AppDef[] = appsWith()) {
  const saveWorkspaces = vi.fn(async (_next: AppDef[]) => true);
  const hook = renderHook(() => useTerminalPlacement({ apps, saveWorkspaces }));
  return { ...hook, saveWorkspaces };
}

describe("terminal placement controller (R1, R2, R4, A1)", () => {
  it("R1/R2/A1: restoring a FAB terminal saves the complete list with only its placement changed", async () => {
    const { result, saveWorkspaces } = setup();
    const after = vi.fn<(result: PlacementSaveResult) => void>();

    let saved = false;
    await act(async () => {
      saved = await result.current.restoreToTab("a1", "t1", after);
    });

    expect(saved).toBe(true);
    expect(saveWorkspaces).toHaveBeenCalledTimes(1);
    const next = saveWorkspaces.mock.calls[0][0] as AppDef[];
    expect(next.map((a) => a.id)).toEqual(["a1", "a2"]);
    expect(next[0].terminals[0]).toMatchObject({ placement: "tab", command: "dotnet run" });
    expect(next[0].terminals[1]).toEqual(appsWith()[0].terminals[1]);
    expect(next[1]).toEqual(appsWith()[1]);
    expect(after).toHaveBeenCalledTimes(1);
    expect(after.mock.calls[0][0].changes).toEqual([
      { workspaceId: "a1", terminalId: "t1", from: "fab", to: "tab" },
    ]);
  });

  it("R1: moving a terminal to the FAB changes only that terminal's placement", async () => {
    const { result, saveWorkspaces } = setup();
    const after = vi.fn();

    let saved = false;
    await act(async () => {
      saved = await result.current.moveToFab("a1", "t2", after);
    });

    expect(saved).toBe(true);
    const next = saveWorkspaces.mock.calls[0][0] as AppDef[];
    expect(next[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "fab"],
      ["t2", "fab"],
    ]);
    expect(after.mock.calls[0][0].changes).toEqual([
      { workspaceId: "a1", terminalId: "t2", from: "tab", to: "fab" },
    ]);
  });

  it("R1: repeating a move or showing a terminal already in the FAB changes nothing and saves nothing", async () => {
    const { result, saveWorkspaces } = setup();
    const after = vi.fn();

    await act(async () => {
      expect(await result.current.moveToFab("a1", "t1", after)).toBe(false);
      expect(await result.current.restoreToTab("a1", "t2", after)).toBe(false);
      expect(await result.current.moveToFab("a1", "missing", after)).toBe(false);
    });

    expect(saveWorkspaces).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
  });

  it("R2: choosing the same FAB terminal twice quickly restores it once and saves once", async () => {
    const { result, saveWorkspaces } = setup();
    let release: (ok: boolean) => void = () => {};
    saveWorkspaces.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          release = resolve;
        }),
    );
    const after = vi.fn();

    let first!: Promise<boolean>;
    let second!: Promise<boolean>;
    await act(async () => {
      first = result.current.restoreToTab("a1", "t1", after);
      second = result.current.restoreToTab("a1", "t1", after);
      await Promise.resolve();
    });
    expect(saveWorkspaces).toHaveBeenCalledTimes(1);

    await act(async () => {
      release(true);
      await Promise.all([first, second]);
    });

    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(saveWorkspaces).toHaveBeenCalledTimes(1);
    expect(after).toHaveBeenCalledTimes(1);
  });

  it("R1/R2/A1: rapid actions on different terminals are serialized and each save carries the previous change", async () => {
    const { result, saveWorkspaces } = setup();
    let release: (ok: boolean) => void = () => {};
    saveWorkspaces.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          release = resolve;
        }),
    );

    let restore!: Promise<boolean>;
    let move!: Promise<boolean>;
    await act(async () => {
      restore = result.current.restoreToTab("a1", "t1");
      move = result.current.moveToFab("a1", "t2");
      await Promise.resolve();
    });
    expect(saveWorkspaces).toHaveBeenCalledTimes(1);

    await act(async () => {
      release(true);
      await Promise.all([restore, move]);
    });

    expect(saveWorkspaces).toHaveBeenCalledTimes(2);
    const second = saveWorkspaces.mock.calls[1][0] as AppDef[];
    expect(second[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "tab"],
      ["t2", "fab"],
    ]);
    expect(second[1]).toEqual(appsWith()[1]);
  });

  it("R1/R2/R4/A1: a failed save leaves placement, selection and navigation untouched", async () => {
    const { result, saveWorkspaces } = setup();
    saveWorkspaces.mockImplementationOnce(async () => false);
    const after = vi.fn();

    let saved = true;
    await act(async () => {
      saved = await result.current.restoreToTab("a1", "t1", after);
    });

    expect(saved).toBe(false);
    expect(after).not.toHaveBeenCalled();

    // The failed attempt did not change the controller's known placement: a retry saves the
    // same single transition from FAB to tab.
    saveWorkspaces.mockImplementationOnce(async () => true);
    await act(async () => {
      saved = await result.current.restoreToTab("a1", "t1", after);
    });
    expect(saved).toBe(true);
    const retried = saveWorkspaces.mock.calls[1][0] as AppDef[];
    expect(retried[0].terminals[0].placement).toBe("tab");
    expect(after.mock.calls[0][0].changes).toEqual([
      { workspaceId: "a1", terminalId: "t1", from: "fab", to: "tab" },
    ]);
  });

  it("R14/A3: a thrown save promise is a clean failed save that leaves placement untouched and lets the queue continue", async () => {
    const { result, saveWorkspaces } = setup();
    const after = vi.fn();

    saveWorkspaces.mockRejectedValueOnce(new Error("disk full"));
    let saved = true;
    await act(async () => {
      saved = await result.current.restoreToTab("a1", "t1", after);
    });
    expect(saved).toBe(false);
    expect(after).not.toHaveBeenCalled();

    // The retry still starts from the terminal's saved FAB placement, proving no state moved.
    saveWorkspaces.mockResolvedValueOnce(true);
    await act(async () => {
      saved = await result.current.restoreToTab("a1", "t1", after);
    });
    expect(saved).toBe(true);
    expect(after.mock.calls[0][0].changes).toEqual([
      { workspaceId: "a1", terminalId: "t1", from: "fab", to: "tab" },
    ]);
  });

  it("R14/A3: a thrown save promise fails move, batch close and edit saves without touching placement or the callback", async () => {
    const initial = [W("a1", "Shop", [T("t1", "api"), T("t2", "web")])];
    const { result, saveWorkspaces } = setup(initial);
    const after = vi.fn();

    saveWorkspaces.mockRejectedValueOnce(new Error("disk full"));
    let saved = true;
    await act(async () => {
      saved = await result.current.moveToFab("a1", "t1", after);
    });
    expect(saved).toBe(false);

    saveWorkspaces.mockRejectedValueOnce(new Error("disk full"));
    await act(async () => {
      saved = await result.current.moveManyToFab("a1", ["t1", "t2"], after);
    });
    expect(saved).toBe(false);

    saveWorkspaces.mockRejectedValueOnce(new Error("disk full"));
    const edited = [W("a1", "Shop", [T("t1", "api", { placement: "fab" }), T("t2", "web")])];
    await act(async () => {
      saved = await result.current.commitWorkspaces(edited, after);
    });
    expect(saved).toBe(false);
    expect(after).not.toHaveBeenCalled();

    saveWorkspaces.mockResolvedValueOnce(true);
    await act(async () => {
      saved = await result.current.moveToFab("a1", "t1", after);
    });
    expect(saved).toBe(true);
    expect(after.mock.calls[0][0].changes).toEqual([
      { workspaceId: "a1", terminalId: "t1", from: "tab", to: "fab" },
    ]);
  });

  it("R4/A1: saving edited workspaces preserves other settings and places only the changed terminals", async () => {
    const initial = [
      W("a1", "Shop", [
        T("t1", "api", { command: "old", placement: "tab" }),
        T("t2", "web", { command: "npm run dev", placement: "fab" }),
        T("t3", "db", { placement: "tab" }),
      ]),
      W("a2", "Docs", [T("t4", "mkdocs", { placement: "fab" })]),
    ];
    const { result, saveWorkspaces } = setup(initial);
    const after = vi.fn<(result: PlacementSaveResult) => void>();
    const edited: AppDef = {
      ...initial[0],
      terminals: [
        T("t1", "api", { command: "dotnet run", placement: "fab" }),
        T("t2", "web", { command: "npm run dev", placement: "tab" }),
        T("t3", "db", { placement: "tab" }),
      ],
    };
    const next = [edited, initial[1]];

    let saved = false;
    await act(async () => {
      saved = await result.current.commitWorkspaces(next, after);
    });

    expect(saved).toBe(true);
    expect(saveWorkspaces).toHaveBeenCalledWith(next);
    expect(after).toHaveBeenCalledTimes(1);
    expect(after.mock.calls[0][0].changes).toEqual([
      { workspaceId: "a1", terminalId: "t1", from: "tab", to: "fab" },
      { workspaceId: "a1", terminalId: "t2", from: "fab", to: "tab" },
    ]);
  });

  it("R4/A1: a failed edited-workspace save reports no placement change and keeps the editor's next state out", async () => {
    const initial = [W("a1", "Shop", [T("t1", "api"), T("t2", "web")])];
    const { result, saveWorkspaces } = setup(initial);
    saveWorkspaces.mockImplementationOnce(async () => false);
    const after = vi.fn();
    const next = [W("a1", "Shop", [T("t1", "api", { placement: "fab" }), T("t2", "web")])];

    let saved = true;
    await act(async () => {
      saved = await result.current.commitWorkspaces(next, after);
    });

    expect(saved).toBe(false);
    expect(after).not.toHaveBeenCalled();
  });

  it("R4: saving an edit with no placement change still saves and reports no transitions", async () => {
    const initial = [W("a1", "Shop", [T("t1", "api"), T("t2", "web", { placement: "fab" })])];
    const { result, saveWorkspaces } = setup(initial);
    const after = vi.fn();
    const next = [
      W("a1", "Renamed", [T("t1", "api 2"), T("t2", "web", { placement: "fab", command: "x" })]),
    ];

    let saved = false;
    await act(async () => {
      saved = await result.current.commitWorkspaces(next, after);
    });

    expect(saved).toBe(true);
    expect(saveWorkspaces).toHaveBeenCalledWith(next);
    expect(after.mock.calls[0][0].changes).toEqual([]);
  });

  it("A2: moving several terminals to the FAB saves once with every targeted placement changed and every other field preserved", async () => {
    const initial = [
      W("a1", "Shop", [
        T("t1", "api", { command: "dotnet run", cwd: "src", env: { A: "1" } }),
        T("t2", "web", { command: "npm run dev" }),
        T("t3", "db", { command: "docker start db", placement: "fab" }),
        T("t4", "worker"),
      ]),
      W("a2", "Docs", [T("t5", "mkdocs", { command: "mkdocs serve" })]),
    ];
    const { result, saveWorkspaces } = setup(initial);
    const after = vi.fn<(result: PlacementSaveResult) => void>();

    let saved = false;
    await act(async () => {
      saved = await result.current.moveManyToFab("a1", ["t1", "t2", "t3", "t2", "missing"], after);
    });

    expect(saved).toBe(true);
    expect(saveWorkspaces).toHaveBeenCalledTimes(1);
    const next = saveWorkspaces.mock.calls[0][0] as AppDef[];
    expect(next[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "fab"],
      ["t2", "fab"],
      ["t3", "fab"],
      ["t4", undefined],
    ]);
    expect(next[0].terminals[0]).toEqual({ ...initial[0].terminals[0], placement: "fab" });
    expect(next[0].terminals[3]).toBe(initial[0].terminals[3]);
    expect(next[1]).toBe(initial[1]);
    expect(after).toHaveBeenCalledTimes(1);
    expect(after.mock.calls[0][0].changes).toEqual([
      { workspaceId: "a1", terminalId: "t1", from: "tab", to: "fab" },
      { workspaceId: "a1", terminalId: "t2", from: "tab", to: "fab" },
    ]);
  });

  it("A2: a failed batch close save changes no placement and reports no callback; a retry saves once", async () => {
    const initial = [
      W("a1", "Shop", [T("t1", "api"), T("t2", "web"), T("t3", "db")]),
    ];
    const { result, saveWorkspaces } = setup(initial);
    saveWorkspaces.mockImplementationOnce(async () => false);
    const after = vi.fn();

    let saved = true;
    await act(async () => {
      saved = await result.current.moveManyToFab("a1", ["t1", "t2"], after);
    });
    expect(saved).toBe(false);
    expect(after).not.toHaveBeenCalled();

    saveWorkspaces.mockImplementationOnce(async () => true);
    await act(async () => {
      saved = await result.current.moveManyToFab("a1", ["t1", "t2"], after);
    });
    expect(saved).toBe(true);
    const retried = saveWorkspaces.mock.calls[1][0] as AppDef[];
    expect(retried[0].terminals.map((t) => t.placement)).toEqual(["fab", "fab", undefined]);
    expect(after.mock.calls[0][0].changes).toEqual([
      { workspaceId: "a1", terminalId: "t1", from: "tab", to: "fab" },
      { workspaceId: "a1", terminalId: "t2", from: "tab", to: "fab" },
    ]);
  });

  it("A2: a batch with nothing left to move saves nothing", async () => {
    const initial = [
      W("a1", "Shop", [T("t1", "api", { placement: "fab" }), T("t2", "web")]),
    ];
    const { result, saveWorkspaces } = setup(initial);
    const after = vi.fn();

    await act(async () => {
      expect(await result.current.moveManyToFab("a1", [], after)).toBe(false);
      expect(await result.current.moveManyToFab("a1", ["t1", "missing"], after)).toBe(false);
      expect(await result.current.moveManyToFab("gone", ["t2"], after)).toBe(false);
    });

    expect(saveWorkspaces).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
  });
});
