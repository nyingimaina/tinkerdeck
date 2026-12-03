import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppDef, TermState } from "../../state/model";
import { ZenTaskbar } from "./ZenTaskbar";

vi.mock("./zenGroups", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./zenGroups")>();
  return { ...actual, zenGroups: vi.fn(actual.zenGroups) };
});

import { zenGroups } from "./zenGroups";

const zenGroupsMock = vi.mocked(zenGroups);

const workspace = (id: string, name: string, terminalIds: string[]): AppDef => ({
  id,
  name,
  root: `D:\\${name}`,
  terminals: terminalIds.map((tid) => ({ id: tid, name: tid, cwd: ".", command: "run", env: {} })),
});

const running: TermState = { kind: "running" };
const stateFrom = (over: Record<string, TermState>): ((id: string) => TermState) => (id) => over[id] ?? { kind: "stopped" };

const apps = [workspace("w1", "Alpha", ["a1", "a2"]), workspace("w2", "Beta", ["b1"])];

const setup = (over: Partial<React.ComponentProps<typeof ZenTaskbar>> = {}) => {
  const h = { onSelectTerminal: vi.fn(), onOpenStartMenu: vi.fn() };
  const stateOf = stateFrom({ a1: running, b1: running });
  const utils = render(<ZenTaskbar apps={apps} stateOf={stateOf} {...h} {...over} />);
  return { ...h, stateOf, ...utils };
};

beforeEach(() => {
  zenGroupsMock.mockClear();
});

describe("ZenTaskbar", () => {
  it("R1: shows the zen surface with its Start menu control and the live terminal entries", () => {
    setup();
    const region = screen.getByRole("region", { name: "Running terminals" });
    expect(within(region).getByRole("button", { name: /Start menu/ })).toBeInTheDocument();
    expect(within(region).getByRole("button", { name: "Alpha: a1, Running" })).toBeInTheDocument();
  });

  it("R2: keeps the Start menu reachable with an empty taskbar and opens the palette only when chosen", async () => {
    const h = setup({ stateOf: stateFrom({}) });
    expect(screen.getByRole("status")).toHaveTextContent("No running terminals");
    expect(h.onOpenStartMenu).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: /Start menu/ }));
    expect(h.onOpenStartMenu).toHaveBeenCalledTimes(1);
  });

  it("R3: groups every workspace's terminals, including workspaces other than the one on screen", () => {
    setup();
    expect(screen.getByRole("group", { name: "Alpha: 1 running" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Beta: 1 running" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Beta: b1, Running" })).toBeInTheDocument();
  });

  it("R3: choosing an entry asks the app to switch workspace and show that terminal", async () => {
    const h = setup();
    await userEvent.click(screen.getByRole("button", { name: "Beta: b1, Running" }));
    expect(h.onSelectTerminal).toHaveBeenCalledWith("w2", "b1");
    expect(h.onSelectTerminal).toHaveBeenCalledTimes(1);
  });

  it("R3: a terminal that finishes drops off without disturbing the others", () => {
    const h = setup();
    expect(screen.getByRole("button", { name: "Alpha: a1, Running" })).toBeInTheDocument();
    h.rerender(
      <ZenTaskbar
        apps={apps}
        stateOf={stateFrom({ a2: running, b1: running })}
        onSelectTerminal={h.onSelectTerminal}
        onOpenStartMenu={h.onOpenStartMenu}
      />,
    );
    expect(screen.queryByRole("button", { name: "Alpha: a1, Running" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Alpha: a2, Running" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Beta: b1, Running" })).toBeInTheDocument();
  });

  it("R3: a state update does not steal focus from an entry the user is on", () => {
    const h = setup();
    const first = screen.getByRole("button", { name: "Alpha: a1, Running" });
    first.focus();
    h.rerender(
      <ZenTaskbar
        apps={apps}
        stateOf={stateFrom({ a1: running, a2: running, b1: running })}
        onSelectTerminal={h.onSelectTerminal}
        onOpenStartMenu={h.onOpenStartMenu}
      />,
    );
    expect(document.activeElement).toBe(first);
  });

  it("R3: shows an empty state instead of disappearing when nothing runs or no workspace is open", () => {
    setup({ apps: [], stateOf: stateFrom({}) });
    expect(screen.getByRole("region", { name: "Running terminals" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("No running terminals");
  });

  it("R3: reaches every entry with the arrow keys and writes each state as text, not only colour", async () => {
    setup({ apps: [workspace("w1", "Alpha", ["a1", "a2", "a3"])], stateOf: stateFrom({ a1: running, a2: running, a3: running }) });
    const entries = screen.getAllByRole("button", { name: /Alpha: a\d, Running/ });
    entries[0].focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(entries[1]);
    await userEvent.keyboard("{End}");
    expect(document.activeElement).toBe(entries[2]);
    await userEvent.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(entries[0]);
    for (const entry of entries) expect(entry).toHaveTextContent("Running");
  });

  it("R4: the single Start menu control is the only command surface the taskbar adds", () => {
    setup();
    expect(screen.getAllByRole("button", { name: /Start menu/ })).toHaveLength(1);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("R3: renders all fifty entries across ten workspaces with none paged away", () => {
    const many = Array.from({ length: 10 }, (_, w) =>
      workspace(`w${w}`, `Space ${w}`, Array.from({ length: 5 }, (_, t) => `t${w}-${t}`)),
    );
    const stateOf = stateFrom(
      Object.fromEntries(many.flatMap((app) => app.terminals.map((terminal) => [terminal.id, running]))),
    );
    setup({ apps: many, stateOf });
    expect(screen.getAllByRole("button", { name: /Space \d+: t\d-\d, Running/ })).toHaveLength(50);
    expect(screen.getAllByRole("group", { name: /Space \d+: 5 running/ })).toHaveLength(10);
    expect(screen.getByRole("status")).toHaveTextContent("50 running terminals in 10 workspaces");
  });

  it("A3: derives the groups once per workspace/state change and schedules no timer", () => {
    vi.useFakeTimers();
    try {
      const onSelectTerminal = vi.fn();
      const onOpenStartMenu = vi.fn();
      const stateOf = stateFrom({ a1: running, b1: running });
      const view = render(
        <ZenTaskbar apps={apps} stateOf={stateOf} onSelectTerminal={onSelectTerminal} onOpenStartMenu={onOpenStartMenu} />,
      );
      expect(zenGroupsMock).toHaveBeenCalledTimes(1);
      view.rerender(
        <ZenTaskbar apps={apps} stateOf={stateOf} onSelectTerminal={onSelectTerminal} onOpenStartMenu={onOpenStartMenu} />,
      );
      expect(zenGroupsMock).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
      const nextStateOf = stateFrom({ a1: running, a2: running, b1: running });
      view.rerender(
        <ZenTaskbar apps={apps} stateOf={nextStateOf} onSelectTerminal={onSelectTerminal} onOpenStartMenu={onOpenStartMenu} />,
      );
      expect(zenGroupsMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
