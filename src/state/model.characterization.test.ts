// Characterization of the saved terminal model before placement is added (USR-004, A1).
import { describe, expect, it } from "vitest";
import {
  duplicateNames,
  formatEnv,
  isExecutable,
  newApp,
  newTerminal,
  parseEnv,
  suggestionToTerminal,
  validateApp,
  type AppDef,
} from "./model";

describe("saved terminal model characterization", () => {
  it("newTerminal and newApp start from the same saved defaults", () => {
    const t = newTerminal();
    expect(t).toMatchObject({ name: "", cwd: ".", command: "", env: {}, executable: true });
    expect(t.stopCommand).toBeUndefined();
    expect(t.shell).toBeUndefined();
    expect(t.readyPattern).toBeUndefined();
    expect(t.readyUrl).toBeUndefined();
    expect(isExecutable(t)).toBe(true);

    const a = newApp();
    expect(a).toMatchObject({ name: "", root: "", terminals: [] });
  });

  it("validation keeps the existing name and duplicate rules", () => {
    const app: AppDef = { id: "a", name: "Q", root: "E:\\q", terminals: [] };
    expect(validateApp(app)).toEqual({ ok: true, errors: [], warnings: [] });

    const duplicate: AppDef = {
      ...app,
      terminals: [
        { id: "1", name: "web", cwd: ".", command: "", env: {} },
        { id: "2", name: " WEB ", cwd: ".", command: "", env: {} },
      ],
    };
    const checked = validateApp(duplicate);
    expect(checked.ok).toBe(true);
    expect(checked.warnings).toEqual(['Two terminals are called "web".']);
    expect(duplicateNames(duplicate.terminals)).toEqual(["web"]);
  });

  it("env text round-trips and a suggestion keeps the existing terminal fields", () => {
    expect(parseEnv(formatEnv({ A: "1", B: "two" }))).toEqual({ A: "1", B: "two" });

    const t = suggestionToTerminal({
      name: "api",
      cwd: "src",
      command: "dotnet run",
      stopCommand: null,
      kind: "dotnet",
      primary: true,
    });
    expect(t).toMatchObject({ name: "api", cwd: "src", command: "dotnet run", env: {}, executable: true });
  });
});
