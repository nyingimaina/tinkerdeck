import { beforeEach, describe, expect, it, vi } from "vitest";

const { listen } = vi.hoisted(() => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));

import { withTaskProgress } from "./tasks";

type Handler = (e: { payload: { requestId: string; done: number; total: number } }) => void;

describe("withTaskProgress (A2)", () => {
  const unlisten = vi.fn();
  let emit: Handler;

  beforeEach(() => {
    unlisten.mockReset();
    listen.mockReset();
    listen.mockImplementation(async (_event: string, cb: Handler) => {
      emit = cb;
      return unlisten;
    });
  });

  it("A2 reports 0 of 3 through 3 of 3 for its own request only, then stops listening", async () => {
    const steps: [number, number][] = [];
    const result = await withTaskProgress("mine", (done, total) => steps.push([done, total]), async () => {
      for (let done = 0; done <= 3; done++) {
        emit({ payload: { requestId: "mine", done, total: 3 } });
        emit({ payload: { requestId: "other", done, total: 9 } });
      }
      expect(unlisten).not.toHaveBeenCalled();
      return "ready";
    });

    expect(listen).toHaveBeenCalledWith("task-progress", expect.any(Function));
    expect(steps).toEqual([[0, 3], [1, 3], [2, 3], [3, 3]]);
    expect(result).toBe("ready");
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it("A2 removes the listener when the run fails", async () => {
    await expect(
      withTaskProgress("mine", vi.fn(), () => Promise.reject(new Error("boom"))),
    ).rejects.toThrow("boom");
    expect(unlisten).toHaveBeenCalledTimes(1);
  });
});
