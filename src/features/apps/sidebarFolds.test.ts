import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  HOME_OPEN_KEY,
  WORKSPACE_FOLDS_KEY,
  isCollapsedFold,
  readHomeOpen,
  readWorkspaceFolds,
  writeHomeOpen,
  writeWorkspaceFolds,
} from "./sidebarFolds";

beforeEach(() => localStorage.clear());

describe("sidebar fold storage (R2, R3)", () => {
  it("R2: missing fold state is collapsed just like an explicitly saved collapsed state", () => {
    expect(isCollapsedFold(undefined)).toBe(true);
    expect(isCollapsedFold(true)).toBe(true);
    expect(isCollapsedFold(false)).toBe(false);
  });

  it("R3: workspace folds round-trip keyed by workspace id under a td.* key", () => {
    writeWorkspaceFolds({ a1: false, a2: true });
    expect(WORKSPACE_FOLDS_KEY.startsWith("td.")).toBe(true);
    expect(localStorage.getItem(WORKSPACE_FOLDS_KEY)).toBe(JSON.stringify({ a1: false, a2: true }));
    expect(readWorkspaceFolds()).toEqual({ a1: false, a2: true });
  });

  it("R3: Home's open state is stored separately under a td.* key", () => {
    expect(HOME_OPEN_KEY).not.toBe(WORKSPACE_FOLDS_KEY);
    expect(readHomeOpen()).toBe(false);
    writeHomeOpen(true);
    expect(localStorage.getItem(HOME_OPEN_KEY)).toBe("1");
    expect(readHomeOpen()).toBe(true);
    writeHomeOpen(false);
    expect(localStorage.getItem(HOME_OPEN_KEY)).toBe("0");
    expect(readHomeOpen()).toBe(false);
  });

  it("R3: malformed or wrong-type stored workspace folds fall back to no saved state", () => {
    localStorage.setItem(WORKSPACE_FOLDS_KEY, "{not json");
    expect(readWorkspaceFolds()).toEqual({});
    localStorage.setItem(WORKSPACE_FOLDS_KEY, "true");
    expect(readWorkspaceFolds()).toEqual({});
    localStorage.setItem(WORKSPACE_FOLDS_KEY, "[1,2]");
    expect(readWorkspaceFolds()).toEqual({});
    localStorage.setItem(WORKSPACE_FOLDS_KEY, JSON.stringify({ a1: "false", a2: true, a3: 0 }));
    expect(readWorkspaceFolds()).toEqual({ a2: true });
  });

  it("R3: malformed or wrong-type Home state falls back to collapsed", () => {
    localStorage.setItem(HOME_OPEN_KEY, "maybe");
    expect(readHomeOpen()).toBe(false);
    localStorage.setItem(HOME_OPEN_KEY, "");
    expect(readHomeOpen()).toBe(false);
  });

  it("R3: unreadable storage never throws and falls back to collapsed", () => {
    localStorage.setItem(WORKSPACE_FOLDS_KEY, JSON.stringify({ a1: false }));
    localStorage.setItem(HOME_OPEN_KEY, "1");
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage denied");
    });
    try {
      expect(readWorkspaceFolds()).toEqual({});
      expect(readHomeOpen()).toBe(false);
    } finally {
      get.mockRestore();
    }
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage denied");
    });
    try {
      expect(() => writeWorkspaceFolds({ a1: false })).not.toThrow();
      expect(() => writeHomeOpen(true)).not.toThrow();
    } finally {
      set.mockRestore();
    }
  });
});
