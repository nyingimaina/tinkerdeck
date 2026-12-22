import { afterEach, describe, expect, it, vi } from "vitest";
import { terminalPlacement, type AppDef, type TerminalDef } from "../../state/model";
import {
  backgroundCatalog,
  placementChanges,
  setTerminalPlacement,
  setTerminalsPlacement,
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

describe("batched placement rules (R6, A2)", () => {
  it("A2: setting several terminals to Show in FAB changes only their placement and preserves every other field and workspace", () => {
    const api = T("t1", "api", {
      cwd: "src",
      command: "dotnet run",
      stopCommand: "taskkill api",
      env: { A: "1" },
      shell: "pwsh",
      executable: false,
      readyPattern: "Listening",
      readyUrl: "http://localhost:5000",
    });
    const web = T("t2", "web", { command: "npm run dev" });
    const db = T("t3", "db", { placement: "fab" });
    const keep = T("t4", "worker");
    const apps = [W("a1", "Shop", [api, web, db, keep]), W("a2", "Docs", [T("t5", "docs")])];

    const moved = setTerminalsPlacement(apps, "a1", ["t1", "t2", "t3", "t2", "missing"], "fab");

    expect(moved).not.toBe(apps);
    expect(moved[0].terminals.map((t) => [t.id, terminalPlacement(t)])).toEqual([
      ["t1", "fab"],
      ["t2", "fab"],
      ["t3", "fab"],
      ["t4", "tab"],
    ]);
    expect(moved[0].terminals[0]).toEqual({ ...api, placement: "fab" });
    expect(moved[0].terminals[1]).toEqual({ ...web, placement: "fab" });
    expect(moved[0].terminals[2]).toBe(db);
    expect(moved[0].terminals[3]).toBe(keep);
    expect(moved[1]).toBe(apps[1]);
    expect(moved[0].terminals).toHaveLength(4);
  });

  it("A2/R6: a batch with nothing to change or no matching workspace returns the same list; no placeholder placement is created", () => {
    const legacy = T("t1", "api");
    const apps = [W("a1", "Shop", [legacy, T("t2", "web", { placement: "fab" })])];
    expect(setTerminalsPlacement(apps, "a1", ["t2", "missing"], "fab")).toBe(apps);
    expect(setTerminalsPlacement(apps, "a1", [], "fab")).toBe(apps);
    expect(setTerminalsPlacement(apps, "missing", ["t1"], "fab")).toBe(apps);

    const moved = setTerminalsPlacement(apps, "a1", ["t1"], "fab");
    expect(moved[0].terminals[0]).toEqual({ ...legacy, placement: "fab" });
    expect(moved[0].terminals[1]).toBe(apps[0].terminals[1]);
  });

  it("A2/R6: restoring several FAB terminals to Show In Tab changes only the named ones independently", () => {
    const apps = [
      W("a1", "Shop", [
        T("t1", "api", { placement: "fab" }),
        T("t2", "web", { placement: "fab" }),
        T("t3", "db", { placement: "fab" }),
        T("t4", "worker"),
      ]),
    ];
    const restored = setTerminalsPlacement(apps, "a1", ["t1", "t3"], "tab");
    expect(restored[0].terminals.map((t) => [t.id, terminalPlacement(t)])).toEqual([
      ["t1", "tab"],
      ["t2", "fab"],
      ["t3", "tab"],
      ["t4", "tab"],
    ]);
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

describe("background catalog scale and privacy (R15, R16, R17, A2)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("R15/R17: 100 Show in FAB terminals across workspaces are all listed in saved order while tab terminals stay out", () => {
    const shopTerminals = [
      ...Array.from({ length: 60 }, (_, i) => T(`shop-${i}`, `shop-bg-${i}`, { placement: "fab" })),
      T("shop-tab", "shop-web"),
    ];
    const docsTerminals = [
      ...Array.from({ length: 40 }, (_, i) => T(`docs-${i}`, `docs-bg-${i}`, { placement: "fab" })),
      T("docs-tab", "docs-page", { placement: "tab" }),
    ];
    const many = [W("shop", "Shop", shopTerminals), W("docs", "Docs", docsTerminals)];
    const snapshot = JSON.stringify(many);

    const catalog = backgroundCatalog(many);
    expect(catalog.entries).toHaveLength(100);
    expect(catalog.groups.map((g) => g.terminals.length)).toEqual([60, 40]);
    expect(catalog.showWorkspaceLabels).toBe(true);
    expect(catalog.entries.map((e) => e.terminalId)).toEqual([
      ...shopTerminals.slice(0, 60).map((t) => t.id),
      ...docsTerminals.slice(0, 40).map((t) => t.id),
    ]);
    expect(catalog.entries.map((e) => e.terminalId)).not.toContain("shop-tab");
    expect(catalog.entries.map((e) => e.terminalId)).not.toContain("docs-tab");
    expect(workspaceBackgroundTerminals(many[0]).map((e) => e.terminalId)).toEqual(
      shopTerminals.slice(0, 60).map((t) => t.id),
    );
    expect(workspaceBackgroundTerminals(many[1])).toHaveLength(40);
    expect(JSON.stringify(many)).toBe(snapshot);
  });

  it("R16/A2: the catalog exposes only local workspace and terminal names, mutating nothing and touching no storage, log or network", () => {
    const storageSet = vi.spyOn(Storage.prototype, "setItem");
    const logs = [
      vi.spyOn(console, "log").mockImplementation(() => {}),
      vi.spyOn(console, "warn").mockImplementation(() => {}),
      vi.spyOn(console, "error").mockImplementation(() => {}),
    ];
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const local = [W("a1", "Shop", [T("t1", "api", { placement: "fab" })])];
    const snapshot = JSON.stringify(local);

    const catalog = backgroundCatalog(local);
    expect(catalog.entries).toHaveLength(1);
    expect(Object.keys(catalog.entries[0]).sort()).toEqual([
      "terminalId",
      "terminalName",
      "workspaceId",
      "workspaceName",
    ]);
    expect(catalog.entries[0]).toEqual({
      workspaceId: "a1",
      workspaceName: "Shop",
      terminalId: "t1",
      terminalName: "api",
    });
    expect(JSON.stringify(local)).toBe(snapshot);
    expect(storageSet).not.toHaveBeenCalled();
    for (const log of logs) expect(log).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
