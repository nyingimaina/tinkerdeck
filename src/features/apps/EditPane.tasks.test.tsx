import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Suggestion } from "../../state/model";

vi.mock("../../api/tauri", () => ({
  pickFolder: vi.fn(async () => null),
  api: {
    listShells: vi.fn(async () => []),
    detectWorkspace: vi.fn(async () => []),
    suggestCommands: vi.fn(async () => []),
    listSubfolders: vi.fn(async () => []),
    dockerContainers: vi.fn(async () => []),
  },
}));

import { TASK_SHOW_DELAY_MS, taskRegistry } from "../../shared/tasks/taskRegistry";
import { EditPane, type Helpers } from "./EditPane";

const T = (id: string, name: string, extra: object = {}) => ({
  id,
  name,
  cwd: ".",
  command: "npm run dev",
  env: {},
  ...extra,
});

const helpers = (over: Partial<Helpers> = {}): Helpers => ({
  pick: async () => "E:\\code\\Shop",
  detectWorkspace: async () => [],
  suggestCommands: async () => [],
  listSubfolders: async () => [],
  dockerContainers: async () => [],
  listShells: async () => [],
  ...over,
});

const held = <T,>() => {
  let answer!: (v: T) => void;
  const promise = new Promise<T>((resolve) => {
    answer = resolve;
  });
  return { promise, answer: (v: T) => answer(v) };
};

const mount = (initial: Parameters<typeof EditPane>[0]["initial"], isNew: boolean, over: Partial<Helpers> = {}) =>
  render(
    <EditPane
      initial={initial}
      isNew={isNew}
      runningTerminalIds={[]}
      onSave={vi.fn()}
      onCancel={vi.fn()}
      helpers={helpers(over)}
    />,
  );

describe("EditPane: detection and listing calls as tasks (R6)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    taskRegistry.reset();
  });
  afterEach(() => {
    act(() => taskRegistry.reset());
    vi.useRealTimers();
  });

  it("R6: Docker container and workspace folder listings are tasks and end done", async () => {
    const containers = held<string[]>();
    const folders = held<string[]>();
    mount(
      { id: "a", name: "A", root: "E:\\q", terminals: [T("1", "web")] },
      false,
      { dockerContainers: () => containers.promise, listSubfolders: () => folders.promise },
    );

    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "Listing Docker containers", state: "running" }),
      ]),
    );
    act(() => void vi.advanceTimersByTime(250));
    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "edit:subfolders", label: "Listing folders", state: "running" }),
      ]),
    );
    act(() => void vi.advanceTimersByTime(TASK_SHOW_DELAY_MS));
    await act(async () => containers.answer(["db"]));
    await act(async () => folders.answer(["src"]));
    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "Listing Docker containers", state: "done" }),
        expect.objectContaining({ key: "edit:subfolders", state: "done" }),
      ]),
    );
  });

  it("R6: command suggestions for all rows are one task, dropped when the pane closes", async () => {
    const asked: ReturnType<typeof held<Suggestion[]>>[] = [];
    const view = mount(
      { id: "a", name: "A", root: "E:\\q", terminals: [T("1", "web"), T("2", "api")] },
      false,
      {
        dockerContainers: async () => [],
        suggestCommands: () => {
          const next = held<Suggestion[]>();
          asked.push(next);
          return next.promise;
        },
      },
    );

    act(() => void vi.advanceTimersByTime(300));
    expect(asked).toHaveLength(2);
    const running = taskRegistry.getSnapshot().filter((t) => t.key === "edit:suggest");
    expect(running).toHaveLength(1);
    expect(running[0]).toMatchObject({ label: "Looking for commands", state: "running" });
    act(() => void vi.advanceTimersByTime(TASK_SHOW_DELAY_MS));

    await act(async () => {
      asked.forEach((a) => a.answer([]));
    });
    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: "edit:suggest", state: "done" })]),
    );

    act(() => taskRegistry.reset());
    const again = mount(
      { id: "a", name: "A", root: "E:\\q", terminals: [T("1", "web")] },
      false,
      { dockerContainers: async () => [], suggestCommands: () => held<Suggestion[]>().promise },
    );
    act(() => void vi.advanceTimersByTime(300));
    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: "edit:suggest", state: "running" })]),
    );
    again.unmount();
    expect(taskRegistry.getSnapshot().filter((t) => t.key === "edit:suggest")).toEqual([]);
    view.unmount();
  });

  it("R6: detecting terminals for a chosen folder is listed and ends done", async () => {
    const detected = held<Suggestion[]>();
    mount(
      { id: "n", name: "", root: "", terminals: [] },
      true,
      { pick: async () => "E:\\code\\Shop", detectWorkspace: () => detected.promise },
    );

    fireEvent.click(screen.getByRole("button", { name: /Choose workspace folder/ }));
    await waitFor(() =>
      expect(taskRegistry.getSnapshot()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ label: "Detecting terminals", state: "running" }),
        ]),
      ),
    );
    act(() => void vi.advanceTimersByTime(TASK_SHOW_DELAY_MS));
    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "Detecting terminals", state: "running", visible: true }),
      ]),
    );
    await act(async () => detected.answer([]));
    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: "Detecting terminals", state: "done" })]),
    );
  });
});
