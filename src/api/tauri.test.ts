import { beforeEach, describe, expect, it, vi } from "vitest";

const { invoke, open } = vi.hoisted(() => ({ invoke: vi.fn(), open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open }));

import { api, pickExecutable } from "./tauri";

beforeEach(() => {
  invoke.mockReset();
  open.mockReset();
});

describe("Hakiri executable wrappers (R7)", () => {
  it("R7 saves a chosen location through set_hakiri_executable with its path", async () => {
    invoke.mockResolvedValue(undefined);

    await api.setHakiriExecutable("C:\\Tools\\hakiri.exe");
    expect(invoke).toHaveBeenCalledWith("set_hakiri_executable", { path: "C:\\Tools\\hakiri.exe" });
  });

  it("R7 clears the location through set_hakiri_executable with a null path", async () => {
    invoke.mockResolvedValue(undefined);

    await api.setHakiriExecutable(null);
    expect(invoke).toHaveBeenCalledWith("set_hakiri_executable", { path: null });
  });

  it("R7 pickExecutable opens an executable-filtered file picker and returns the chosen path", async () => {
    open.mockResolvedValue("C:\\Tools\\hakiri.exe");

    await expect(pickExecutable("C:\\Tools")).resolves.toBe("C:\\Tools\\hakiri.exe");
    expect(open).toHaveBeenCalledWith({
      directory: false,
      multiple: false,
      defaultPath: "C:\\Tools",
      filters: [{ name: "Hakiri executable", extensions: ["exe"] }],
    });
  });

  it("R7 pickExecutable returns null when the developer cancels the picker", async () => {
    open.mockResolvedValue(null);

    await expect(pickExecutable()).resolves.toBeNull();
  });
});
