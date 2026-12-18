import { describe, expect, it, vi } from "vitest";
import { createWatchRegistry, type WatchSender } from "./watchRegistry";

describe("watchRegistry", () => {
  it("A4 merges two panels sharing a folder into one watch and stops only after the last leaves", () => {
    const send = vi.fn<WatchSender>();
    const registry = createWatchRegistry(send);

    registry.set("one", ["C:\\proj", "C:\\proj\\src"]);
    expect(send).toHaveBeenLastCalledWith(["C:\\proj", "C:\\proj\\src"]);

    send.mockClear();
    registry.set("two", ["c:/proj", "c:/PROJ/src/"]); // same folders, different case and slashes
    expect(send).not.toHaveBeenCalled();
    expect(registry.watched()).toEqual(["C:\\proj", "C:\\proj\\src"]);

    registry.release("one");
    expect(send).not.toHaveBeenCalled();
    expect(registry.watched()).toEqual(["C:\\proj", "C:\\proj\\src"]);

    registry.release("two");
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenLastCalledWith([]);
    expect(registry.watched()).toEqual([]);
  });

  it("R2 showing the same folders again after a root or Show hidden change never duplicates watchers", () => {
    const send = vi.fn<WatchSender>();
    const registry = createWatchRegistry(send);
    const id = "panel";

    registry.set(id, ["C:\\proj", "C:\\proj\\src"]);
    registry.set(id, ["C:\\proj"]);
    registry.set(id, ["C:\\proj", "C:\\proj\\src", "C:\\proj\\src"]);
    const last = send.mock.calls[send.mock.calls.length - 1][0];
    expect(last).toEqual(["C:\\proj", "C:\\proj\\src"]);
    expect(new Set(last.map((p) => p.toLowerCase())).size).toBe(2);
  });

  it("A4 does not resend an unchanged union even when contributions arrive in another order", () => {
    const send = vi.fn<WatchSender>();
    const registry = createWatchRegistry(send);

    registry.set("one", ["C:\\b", "C:\\a"]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenLastCalledWith(["C:\\a", "C:\\b"]);

    registry.set("two", ["C:\\a"]);
    registry.set("one", ["C:\\a", "C:\\b"]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("R6 a failed or missing watch request is ignored and later union changes are still sent", async () => {
    const send = vi.fn<WatchSender>().mockRejectedValueOnce(new Error("watch failed"));
    const registry = createWatchRegistry(send);

    expect(() => registry.set("one", ["C:\\proj"])).not.toThrow();
    await Promise.resolve();

    registry.set("one", ["C:\\proj", "C:\\proj\\src"]);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith(["C:\\proj", "C:\\proj\\src"]);

    const throwing = createWatchRegistry(() => {
      throw new Error("not available");
    });
    expect(() => throwing.set("one", ["C:\\proj"])).not.toThrow();
    expect(() => throwing.release("one")).not.toThrow();
  });

  it("R7 releasing every panel returns the core watch set to empty and repeats safely", () => {
    const send = vi.fn<WatchSender>();
    const registry = createWatchRegistry(send);

    registry.release("never-shown");
    expect(send).not.toHaveBeenCalled();

    registry.set("a", ["C:\\one"]);
    registry.set("b", ["C:\\two"]);
    expect(send).toHaveBeenLastCalledWith(["C:\\one", "C:\\two"]);

    registry.release("a");
    expect(send).toHaveBeenLastCalledWith(["C:\\two"]);
    registry.release("b");
    expect(send).toHaveBeenLastCalledWith([]);
    const count = send.mock.calls.length;
    registry.release("b");
    expect(send).toHaveBeenCalledTimes(count);
  });
});
