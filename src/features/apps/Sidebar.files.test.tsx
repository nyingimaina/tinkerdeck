// The sidebar Files tree end to end: the real Sidebar mounts the real ExplorerPanel behind a Files
// row, so expanding a row must show that folder's files (R1) and the read must start by itself with
// an explicit Loading state, never a blank gap (R3).
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExplorerEntry, ExplorerListing } from "../../api/explorer";

const api = vi.hoisted(() => ({
  list: vi.fn(),
  drives: vi.fn(),
  create: vi.fn(),
  rename: vi.fn(),
  move: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("../../api/explorer", () => ({ explorerApi: api }));

const tauri = vi.hoisted(() => ({
  pickFolder: vi.fn(),
  errorText: (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : String(e)),
}));
vi.mock("../../api/tauri", () => tauri);

import { Sidebar } from "./Sidebar";
import { filesPanelId, homePanelId } from "./SidebarWorkspaces";
import { ExplorerPanel } from "../explorer/ExplorerPanel";
import type { AppDef, TermState } from "../../state/model";

const WORKSPACE_ROOT = "C:\\proj";
const HOME_ROOT = "C:\\Users\\me";

const apps: AppDef[] = [
  { id: "a1", name: "Qonsol", root: WORKSPACE_ROOT, terminals: [{ id: "t1", name: "api", cwd: ".", command: "", env: {} }] },
];
const stateOf = (_id: string): TermState => ({ kind: "stopped" });

const file = (name: string, dir: string): ExplorerEntry => ({ name, path: `${dir}\\${name}`, isDir: false, locked: false });
const listing = (path: string, entries: ExplorerEntry[]): ExplorerListing => ({
  path,
  entries,
  total: entries.length,
  truncated: false,
  locked: false,
});

const flush = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

const filesRow = (name: string) => screen.getByRole("button", { name: `Files for ${name}` });
const homeToggle = () => screen.getByRole("button", { name: /home files/ });

const renderFiles = () =>
  render(
    <Sidebar
      apps={apps}
      selectedAppId="a1"
      selectedTerminalId="t1"
      stateOf={stateOf}
      homeActive={false}
      onSelectApp={vi.fn()}
      onSelectTerminal={vi.fn()}
      onHome={vi.fn()}
      onTogglePane={vi.fn()}
      renderExplorer={(id) =>
        id === "a1" ? (
          <ExplorerPanel root={WORKSPACE_ROOT} source="workspace" context="Qonsol" onOpenFile={vi.fn()} />
        ) : null
      }
      renderHomeExplorer={() => (
        <ExplorerPanel root={HOME_ROOT} source="home" context="Home" onOpenFile={vi.fn()} />
      )}
    />,
  );

beforeEach(() => {
  localStorage.clear();
  for (const fn of Object.values(api)) fn.mockReset();
  tauri.pickFolder.mockReset();
  api.drives.mockResolvedValue([]);
  api.list.mockImplementation(async (path: string) => {
    if (path === WORKSPACE_ROOT) return listing(path, [file("README.md", WORKSPACE_ROOT)]);
    if (path === HOME_ROOT) return listing(path, [file("notes.txt", HOME_ROOT)]);
    return listing(path, []);
  });
});

describe("the Files tree behind a sidebar row (R1)", () => {
  it("R1: expanding a workspace Files row shows one of its files and reads that folder exactly once", async () => {
    renderFiles();
    await userEvent.click(screen.getByRole("button", { name: "Expand Qonsol" }));
    await userEvent.click(filesRow("Qonsol"));
    await flush();

    const panel = document.getElementById(filesPanelId("a1")) as HTMLElement;
    expect(within(panel).getByText("README.md")).toBeInTheDocument();
    expect(api.list.mock.calls.filter((c) => c[0] === WORKSPACE_ROOT)).toHaveLength(1);
  });

  it("R1: the Home Files row shows its folder's files the same way as a workspace row", async () => {
    renderFiles();
    await userEvent.click(homeToggle());
    await flush();

    const panel = document.getElementById(homePanelId) as HTMLElement;
    expect(within(panel).getByText("notes.txt")).toBeInTheDocument();
    expect(api.list.mock.calls.filter((c) => c[0] === HOME_ROOT)).toHaveLength(1);
  });
});

describe("the Files tree's states on first expand (R3)", () => {
  it("R3: the first expand shows Loading until the folder listing arrives, then its rows", async () => {
    let release: (value: ExplorerListing) => void = () => {};
    const pending = new Promise<ExplorerListing>((resolve) => {
      release = resolve;
    });
    api.list.mockImplementation(async (path: string) =>
      path === WORKSPACE_ROOT ? pending : listing(path, []),
    );

    renderFiles();
    await userEvent.click(screen.getByRole("button", { name: "Expand Qonsol" }));
    await userEvent.click(filesRow("Qonsol"));

    const panel = document.getElementById(filesPanelId("a1")) as HTMLElement;
    expect(within(panel).getByRole("status")).toHaveTextContent("Loading…");

    await act(async () => {
      release(listing(WORKSPACE_ROOT, [file("README.md", WORKSPACE_ROOT)]));
      await pending;
    });
    expect(within(panel).getByText("README.md")).toBeInTheDocument();
  });

  it("R3: a folder that cannot be read shows the unreadable message inside the expanded area", async () => {
    api.list.mockImplementation(async (path: string) => {
      if (path === WORKSPACE_ROOT) throw new Error("Access denied");
      return listing(path, []);
    });

    renderFiles();
    await userEvent.click(screen.getByRole("button", { name: "Expand Qonsol" }));
    await userEvent.click(filesRow("Qonsol"));
    await flush();

    const panel = document.getElementById(filesPanelId("a1")) as HTMLElement;
    expect(within(panel).getByRole("status")).toHaveTextContent("This folder can't be read.");
  });
});
