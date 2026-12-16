// Characterization of the existing file-kind table before the known-extension catalog is added (USR-004, R10, A1).
import { describe, expect, it } from "vitest";
import { detectKind } from "./fileKinds";

describe("fileKinds characterization (R10, A1)", () => {
  it("R10: keeps the existing language, label and file name for well-known extensions", () => {
    expect(detectKind("App.tsx")).toMatchObject({ id: "typescript", label: "TypeScript", filename: "App.tsx" });
    expect(detectKind("notes.md")).toMatchObject({ id: "markdown", label: "Markdown", filename: "notes.md" });
    expect(detectKind("main.rs")).toMatchObject({ id: "rust", label: "Rust", filename: "main.rs" });
    expect(detectKind("config.json")).toMatchObject({ id: "json", label: "JSON", filename: "config.json" });
    expect(detectKind("README")).toMatchObject({ id: "text", label: "Plain text", filename: "README" });
    expect(detectKind(".gitignore")).toMatchObject({ id: "git", filename: ".gitignore" });
  });

  it("A1: falls back to plain text for an unknown extension and keeps the given name", () => {
    expect(detectKind("data.zzz")).toMatchObject({ id: "text", label: "Plain text", filename: "data.zzz" });
  });

  it("R10: sniffs an untitled document's content and reports a matchable file name", () => {
    expect(detectKind("new 1", "#!/usr/bin/env python3\nprint(1)")).toMatchObject({
      id: "python",
      filename: "untitled.py",
    });
    expect(detectKind("new 1", "just text")).toMatchObject({ id: "text", filename: "new 1" });
  });
});
