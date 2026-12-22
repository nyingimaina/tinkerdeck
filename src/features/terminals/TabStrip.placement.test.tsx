import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AppDef, TermState, TerminalDef } from "../../state/model";
import { TabStrip } from "./TabStrip";

const T = (id: string, name: string, extra: Partial<TerminalDef> = {}): TerminalDef => ({
  id,
  name,
  cwd: ".",
  command: "",
  env: {},
  ...extra,
});
const stopped: TermState = { kind: "stopped" };

const strip = (terminals: TerminalDef[], over: Partial<React.ComponentProps<typeof TabStrip>> = {}) => {
  const workspace: AppDef = { id: "a1", name: "Qonsol", root: "E:\\q", terminals };
  return render(
    <TabStrip
      workspace={workspace}
      selectedTerminalId={terminals[0]?.id ?? null}
      stateOf={() => stopped}
      onSelect={vi.fn()}
      {...over}
    />,
  );
};

describe("TabStrip: saved terminal placement (R1, R2, R4)", () => {
  it("R1/R2/R4: omits terminals placed in the FAB while keeping tab, missing and unknown placements in the strip", () => {
    strip([
      T("t1", "api"),
      T("t2", "worker", { placement: "fab" }),
      T("t3", "db", { placement: "tab" }),
      T("t4", "legacy", { placement: "unexpected" as unknown as TerminalDef["placement"] }),
    ]);

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent ?? "")).toEqual([
      expect.stringContaining("api"),
      expect.stringContaining("db"),
      expect.stringContaining("legacy"),
    ]);
    expect(screen.queryByRole("tab", { name: /worker/ })).toBeNull();
  });

  it("R1: a selected terminal moved to the FAB leaves no stale tab and keeps every other tab", () => {
    const workspace: AppDef = {
      id: "a1",
      name: "Qonsol",
      root: "E:\\q",
      terminals: [T("t1", "api"), T("t2", "worker")],
    };
    const { rerender } = render(
      <TabStrip
        workspace={workspace}
        selectedTerminalId="t1"
        stateOf={() => stopped}
        onSelect={vi.fn()}
        activeTabId="t1"
      />,
    );
    expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "true");

    rerender(
      <TabStrip
        workspace={{
          ...workspace,
          terminals: [T("t1", "api", { placement: "fab" }), T("t2", "worker")],
        }}
        selectedTerminalId={null}
        stateOf={() => stopped}
        onSelect={vi.fn()}
        activeTabId="t2"
      />,
    );
    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(screen.getByRole("tab", { name: /worker/ })).toHaveAttribute("aria-selected", "true");
  });

  it("R15: 100 Show in FAB terminals are never rendered in the tab strip and a FAB selected id is never an active tab", () => {
    const workspace: AppDef = {
      id: "a1",
      name: "Shop",
      root: "E:\\shop",
      terminals: [
        ...Array.from({ length: 100 }, (_, i) =>
          T(`bg-${i}`, `background-${i}`, { placement: "fab" }),
        ),
        T("tab-1", "api"),
        T("tab-2", "db", { placement: "tab" }),
      ],
    };
    const { rerender } = render(
      <TabStrip
        workspace={workspace}
        selectedTerminalId="bg-0"
        stateOf={() => stopped}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent ?? "")).toEqual([
      expect.stringContaining("api"),
      expect.stringContaining("db"),
    ]);
    expect(screen.queryByRole("tab", { name: /background-/ })).toBeNull();

    rerender(
      <TabStrip
        workspace={workspace}
        selectedTerminalId="bg-0"
        activeTabId="tab-1"
        stateOf={() => stopped}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    expect(screen.queryByRole("tab", { name: /background-/ })).toBeNull();
  });
});
