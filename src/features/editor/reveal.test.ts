import { describe, expect, it } from "vitest";
import { clampLine } from "./reveal";

describe("clampLine", () => {
  it("R2: keeps an in-range line and clamps one past the end to the last line", () => {
    expect(clampLine(3, 10)).toBe(3);
    expect(clampLine(10, 10)).toBe(10);
    expect(clampLine(99, 10)).toBe(10);
  });

  it("R2: never returns a line below one, even for zero, negative or missing input", () => {
    expect(clampLine(0, 10)).toBe(1);
    expect(clampLine(-4, 10)).toBe(1);
    expect(clampLine(Number.NaN, 10)).toBe(1);
    expect(clampLine(4, 0)).toBe(1);
  });
});
