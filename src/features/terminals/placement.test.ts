import { describe, expect, it } from "vitest";
import { terminalPlacement, type AppDef, type TerminalDef } from "../../state/model";
import {
  backgroundCatalog,
  placementChanges,
  setTerminalPlacement,
  workspaceBackgroundTerminals,
} from "./placement";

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

describe("terminal placement rules (R1, R2, R4, A1)", () => {
  it("R4/A1: only an explicit fab is Show in FAB; missing, null, non-string and unknown values are Show In Tab", () => {
    expect(terminalPlacement({ placement: "fab" })).toBe("fab");
    expect(terminalPlacement({ placement: "tab" })).toBe("tab");
    expect(terminalPlacement({ placement: undefined })).toBe("tab");
    expect(terminalPlacement({ placement: null })).toBe("tab");
    expect(terminalPlacement({ placement: 7 })).toBe("tab");
    expect(terminalPlacement({ placement: { value: "fab" } })).toBe("tab");
    expect(terminalPlacement({ placement: "somewhere-else" })).toBe("tab");
    expect(terminalPlacement(null)).toBe("tab");
  });

  it("R4/A1: moving one terminal changes only its placement and preserves every other field and terminal", () => {
    const full = T("t1", "api", {
      cwd: "src",
      command: "dotnet run",
      stopCommand: "taskkill api",
      env: { ASPNETCORE_ENVIRONMENT: "Development" },
      shell: "gitbash",
      executable: false,
      placement: "tab",
      readyPattern: "Now listening",
      readyUrl: "http://localhost:5000/health",
    });
    const other = T("t2", "web", { command: "npm run dev" });
    const apps = [W("a1", "Shop", [full, other]), W("a2", "Docs", [T("t3", "mkdocs")])];

    const moved = setTerminalPlacement(apps, "a1", "t1", "fab");

    expect(moved).not.toBe(apps);
    expect(moved[0].terminals[0]).toEqual({ ...full, placement: "fab" });
    expect(moved[0].terminals[1]).toBe(other);
    expect(moved[1]).toBe(apps[1]);
    expect(moved[0]).toMatchObject({ id: "a1", name: "Shop", root: "E:\\a1" });
  });

  it("R1/R2: setting the placement a terminal already has, or targeting a missing terminal, changes nothing", () => {
    const apps = [W("a1", "Shop", [T("t1", "api", { placement: "fab" }), T("t2", "web")])];
    expect(setTerminalPlacement(apps, "a1", "t1", "fab")).toBe(apps);
    expect(setTerminalPlacement(apps, "a1", "t2", "tab")).toBe(apps);
    expect(setTerminalPlacement(apps, "a1", "missing", "fab")).toBe(apps);
    expect(setTerminalPlacement(apps, "missing", "t1", "tab")).toBe(apps);
  });

  it("R2/R4: restoring a FAB terminal saves Show In Tab and leaves the other FAB terminals alone", () => {
    const apps = [
      W("a1", "Shop", [
        T("t1", "api", { placement: "fab" }),
        T("t2", "web", { placement: "fab" }),
        T("t3", "db"),
      ]),
    ];
    const restored = setTerminalPlacement(apps, "a1", "t1", "tab");
    expect(restored[0].terminals.map((t) => terminalPlacement(t))).toEqual(["tab", "fab", "tab"]);

    const catalog = backgroundCatalog(restored);
    expect(catalog.entries.map((e) => e.terminalId)).toEqual(["t2"]);
  });
});

describe("placement change detection (R4, A1)", () => {
  it("R4/A1: a saved terminal with no recorded placement counts as Show In Tab", () => {
    const before = [W("a1", "Shop", [T("t1", "api")])];
    expect(
      placementChanges(before, [W("a1", "Shop", [T("t1", "api", { placement: "tab" })])]),
    ).toEqual([]);
    expect(
      placementChanges(before, [W("a1", "Shop", [T("t1", "api", { placement: "fab" })])]),
    ).toEqual([{ workspaceId: "a1", terminalId: "t1", from: "tab", to: "fab" }]);
  });

  it("R4: changing one terminal's placement reports only that terminal, not other fields or terminals", () => {
    const before = [
      W("a1", "Shop", [
        T("t1", "api"),
        T("t2", "web", { placement: "fab" }),
        T("t3", "db"),
      ]),
    ];
    const after = [
      W("a1", "Renamed", [
        T("t1", "api renamed", { command: "dotnet run", placement: "fab" }),
        T("t2", "web", { placement: "fab", command: "npm run dev" }),
        T("t3", "db"),
        T("t4", "new"),
      ]),
    ];
    expect(placementChanges(before, after)).toEqual([
      { workspaceId: "a1", terminalId: "t1", from: "tab", to: "fab" },
    ]);
  });

  it("R2: restoring a FAB terminal reports the fab-to-tab transition", () => {
    const before = [W("a1", "Shop", [T("t1", "api", { placement: "fab" })])];
    const after = [W("a1", "Shop", [T("t1", "api", { placement: "tab" })])];
    expect(placementChanges(before, after)).toEqual([
      { workspaceId: "a1", terminalId: "t1", from: "fab", to: "tab" },
    ]);
  });
});

describe("the single background-terminal catalog (R1, R2, A2)", () => {
  const apps = [
    W("a1", "Shop", [
      T("t1", "api", { placement: "fab" }),
      T("t2", "web"),
      T("t3", "worker", { placement: "fab" }),
    ]),
    W("a2", "Docs", [T("t4", "mkdocs")]),
    W("a3", "Ops", [T("t5", "deploy", { placement: "fab" })]),
  ];

  it("A2/R1: the FAB menu lists FAB terminals across all workspaces, grouped and labelled when more than one has them", () => {
    const catalog = backgroundCatalog(apps);
    expect(catalog.groups.map((g) => g.workspaceId)).toEqual(["a1", "a3"]);
    expect(catalog.entries.map((e) => [e.workspaceId, e.terminalId, e.terminalName])).toEqual([
      ["a1", "t1", "api"],
      ["a1", "t3", "worker"],
      ["a3", "t5", "deploy"],
    ]);
    expect(catalog.showWorkspaceLabels).toBe(true);
    expect(catalog.entries[0]).toMatchObject({ workspaceName: "Shop" });
  });

  it("A2: a single workspace with FAB terminals needs no workspace labels", () => {
    const onlyShop = backgroundCatalog([apps[0]]);
    expect(onlyShop.showWorkspaceLabels).toBe(false);
    expect(onlyShop.entries.map((e) => e.terminalId)).toEqual(["t1", "t3"]);
    expect(backgroundCatalog([])).toEqual({ groups: [], entries: [], showWorkspaceLabels: false });
  });

  it("A2: the footer reads the same catalog scoped to the current workspace", () => {
    expect(workspaceBackgroundTerminals(apps[0]).map((e) => e.terminalId)).toEqual(["t1", "t3"]);
    expect(workspaceBackgroundTerminals(apps[1])).toEqual([]);
    expect(workspaceBackgroundTerminals(null)).toEqual([]);
  });

  it("A2/R1/R2: moving or restoring updates both menus from the same state without duplicates or stale entries", () => {
    const moved = setTerminalPlacement(apps, "a1", "t2", "fab");
    expect(workspaceBackgroundTerminals(moved[0]).map((e) => e.terminalId)).toEqual([
      "t1",
      "t2",
      "t3",
    ]);
    expect(moved[0].terminals.filter((t) => t.id === "t2")).toHaveLength(1);

    const restored = setTerminalPlacement(moved, "a1", "t1", "tab");
    expect(backgroundCatalog(restored).entries.map((e) => e.terminalId)).toEqual([
      "t2",
      "t3",
      "t5",
    ]);
    expect(workspaceBackgroundTerminals(restored[0]).map((e) => e.terminalId)).toEqual([
      "t2",
      "t3",
    ]);
  });
});
