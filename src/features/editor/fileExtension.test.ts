import { describe, expect, it } from "vitest";
import { MAX_EXTENSION_LENGTH, validateExtension, withExtension } from "./fileExtension";

const okExtension = (raw: string): string => {
  const result = validateExtension(raw);
  if (!result.ok) throw new Error(`expected "${raw}" to be valid: ${result.message}`);
  return result.extension;
};

describe("first-save file extension rules (R10, A1)", () => {
  it("A1: accepts a known extension and a custom one, normalised for the save name", () => {
    expect(okExtension("md")).toBe("md");
    expect(okExtension("md")).toBe(okExtension("MD"));
    expect(okExtension("my-ext_1")).toBe("my-ext_1");
    expect(withExtension("new 1", okExtension("md"))).toBe("new 1.md");
    expect(withExtension("new 2", okExtension("custom"))).toBe("new 2.custom");
  });

  it("A1: rejects a blank extension, a bare dot, spaces, dots and path separators", () => {
    for (const bad of ["", "   ", ".", "m d", "md ", " md", "a.b", "../md", "a/b", "a\\b", "a:b", "m*d"]) {
      const result = validateExtension(bad);
      expect(result.ok, `"${bad}" must be rejected`).toBe(false);
      if (!result.ok) expect(result.message.trim().length).toBeGreaterThan(0);
    }
  });

  it("A1: rejects an extension that starts with punctuation or is too long", () => {
    for (const bad of ["-md", "_md", "+md", "x".repeat(MAX_EXTENSION_LENGTH + 1)]) {
      expect(validateExtension(bad).ok, `"${bad}" must be rejected`).toBe(false);
    }
    expect(validateExtension("x".repeat(MAX_EXTENSION_LENGTH)).ok).toBe(true);
  });
});
