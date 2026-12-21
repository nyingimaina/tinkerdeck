import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { EditPane } from "./EditPane";
import { terminalPlacement, type AppDef, type TerminalDef } from "../../state/model";

vi.mock("../../api/tauri", () => ({
  pickFolder: vi.fn(async () => null),
  api: {
    detectWorkspace: vi.fn(async () => []),
    suggestCommands: vi.fn(async () => []),
    listSubfolders: vi.fn(async () => []),
    dockerContainers: vi.fn(async () => []),
    listShells: vi.fn(async () => []),
  },
}));

const T = (id: string, name: string, extra: Partial<TerminalDef> = {}): TerminalDef => ({
  id,
  name,
  cwd: ".",
  command: "",
  env: {},
  ...extra,
});

const setup = (terminals: TerminalDef[]) => {
  const onSave = vi.fn();
  const app: AppDef = { id: "a", name: "A", root: "E:\\q", favourite: true, lastOpened: 99, terminals };
  render(
    <EditPane
      initial={app}
      isNew={false}
      runningTerminalIds={[]}
      onSave={onSave}
      onCancel={vi.fn()}
      helpers={{ pick: async () => null }}
    />,
  );
  return { onSave };
};

const row = (n: number) => screen.getByRole("group", { name: `Terminal ${n}` });

describe("the terminal placement editor (R1, R4)", () => {
  it("R4: each terminal row offers exactly the two choices, Show In Tab and Show in FAB", () => {
    setup([T("t1", "api"), T("t2", "web", { placement: "fab" })]);
    for (const n of [1, 2]) {
      const radios = within(row(n)).getAllByRole("radio");
      expect(radios).toHaveLength(2);
      expect(within(row(n)).getByRole("radio", { name: "Show In Tab" })).toBeInTheDocument();
      expect(within(row(n)).getByRole("radio", { name: "Show in FAB" })).toBeInTheDocument();
    }
  });

  it("R4/A1: a terminal without a saved placement shows Show In Tab; a FAB terminal shows Show in FAB", () => {
    setup([T("t1", "api"), T("t2", "web", { placement: "fab" })]);
    expect(within(row(1)).getByRole("radio", { name: "Show In Tab" })).toBeChecked();
    expect(within(row(1)).getByRole("radio", { name: "Show in FAB" })).not.toBeChecked();
    expect(within(row(2)).getByRole("radio", { name: "Show In Tab" })).not.toBeChecked();
    expect(within(row(2)).getByRole("radio", { name: "Show in FAB" })).toBeChecked();
  });

  it("R4/R1: choosing Show in FAB saves only that terminal's placement and keeps its fields and the other terminal's placement", async () => {
    const { onSave } = setup([
      T("t1", "api", {
        cwd: "src",
        command: "dotnet run",
        stopCommand: "taskkill api",
        env: { ASPNETCORE_ENVIRONMENT: "Development" },
        shell: "gitbash",
        executable: false,
        readyPattern: "Now listening",
        readyUrl: "http://localhost:5000/health",
      }),
      T("t2", "web", { placement: "fab", command: "npm run dev" }),
    ]);

    await userEvent.click(within(row(1)).getByRole("radio", { name: "Show in FAB" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    const saved = onSave.mock.calls[0][0] as AppDef;
    expect(saved.terminals[0]).toMatchObject({
      id: "t1",
      name: "api",
      cwd: "src",
      command: "dotnet run",
      stopCommand: "taskkill api",
      env: { ASPNETCORE_ENVIRONMENT: "Development" },
      shell: "gitbash",
      executable: false,
      placement: "fab",
      readyPattern: "Now listening",
      readyUrl: "http://localhost:5000/health",
    });
    expect(saved.terminals[1]).toMatchObject(T("t2", "web", { placement: "fab", command: "npm run dev" }));
    expect(saved).toMatchObject({ id: "a", name: "A", root: "E:\\q", favourite: true, lastOpened: 99 });
  });

  it("R4/R2: choosing Show In Tab for a FAB terminal saves Show In Tab", async () => {
    const { onSave } = setup([T("t1", "api", { placement: "fab" })]);
    await userEvent.click(within(row(1)).getByRole("radio", { name: "Show In Tab" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((onSave.mock.calls[0][0] as AppDef).terminals[0].placement).toBe("tab");
  });

  it("R4: re-saving a terminal's settings without changing placement keeps its placement and the other terminal's", async () => {
    const { onSave } = setup([
      T("t1", "api", { placement: "fab" }),
      T("t2", "web"),
    ]);
    const name = within(row(1)).getByLabelText("Terminal 1 name");
    await userEvent.clear(name);
    await userEvent.type(name, "api 2");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    const saved = onSave.mock.calls[0][0] as AppDef;
    expect(saved.terminals[0].placement).toBe("fab");
    expect(saved.terminals[0].name).toBe("api 2");
    expect(terminalPlacement(saved.terminals[1])).toBe("tab");
  });
});
