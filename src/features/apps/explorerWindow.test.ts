import { describe, expect, it } from "vitest";
import {
  expandedKey,
  EXPLORER_WINDOW_LIMIT,
  HOME_EXPLORER_KEY,
  workspaceExplorerKey,
  workspaceIdFromExplorerKey,
} from "./explorerWindow";

const key = (i: number) => workspaceExplorerKey(`a${i}`);

describe("the explorer window (R12)", () => {
  it("R12: the limit is ten and the most recently expanded key is first", () => {
    expect(EXPLORER_WINDOW_LIMIT).toBe(10);
    expect(expandedKey([], key(0))).toEqual({ order: [key(0)], evicted: [] });
    expect(expandedKey([key(0)], key(1))).toEqual({ order: [key(1), key(0)], evicted: [] });
  });

  it("R12: opening an eleventh new explorer evicts the least recently used one", () => {
    let order: string[] = [];
    for (let i = 0; i < 10; i++) order = expandedKey(order, key(i)).order;

    const change = expandedKey(order, key(10));

    expect(change.order).toHaveLength(10);
    expect(change.evicted).toEqual([key(0)]);
    expect(change.order[0]).toBe(key(10));
    expect(change.order).not.toContain(key(0));
  });

  it("R12: re-expanding a loaded explorer moves it to the front and evicts nothing", () => {
    let order: string[] = [];
    for (let i = 0; i < 10; i++) order = expandedKey(order, key(i)).order;

    const change = expandedKey(order, key(3));

    expect(change.evicted).toEqual([]);
    expect(change.order).toHaveLength(10);
    expect(change.order[0]).toBe(key(3));
  });

  it("R12: the Home key shares the same window and can be the one evicted", () => {
    let order = expandedKey([], HOME_EXPLORER_KEY).order;
    for (let i = 0; i < 9; i++) order = expandedKey(order, key(i)).order;

    const change = expandedKey(order, key(9));

    expect(change.evicted).toEqual([HOME_EXPLORER_KEY]);
    expect(change.order).toHaveLength(10);
  });

  it("R12: a workspace key round-trips and the Home key is not a workspace", () => {
    expect(workspaceIdFromExplorerKey(workspaceExplorerKey("shop"))).toBe("shop");
    expect(workspaceIdFromExplorerKey(HOME_EXPLORER_KEY)).toBeNull();
    expect(workspaceExplorerKey("home")).not.toBe(HOME_EXPLORER_KEY);
  });
});
