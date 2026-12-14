import { beforeEach, describe, expect, it, vi } from "vitest";

const { invoke, open } = vi.hoisted(() => ({ invoke: vi.fn(), open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open }));

import { api, pickExecutable } from "./tauri";

beforeEach(() => {
  invoke.mockReset();
  open.mockReset();
});

describe("Hakiri executable wrappers (R7)", () => {  it("R7 saves a chosen location through set_hakiri_executable with its path", async () => {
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

describe("Hakiri tool+model and version wrappers (R5, R6, A2)", () => {
  it("R5 saves the tool beside the model through one command", async () => {
    invoke.mockResolvedValue(undefined);

    await api.setHakiriCommitMessageSelection("opencode", "opencode/gpt-5");
    expect(invoke).toHaveBeenCalledWith("set_hakiri_commit_message_selection", {
      tool: "opencode",
      model: "opencode/gpt-5",
    });
  });

  it("R5 saves a typed model with no known tool with a null tool", async () => {
    invoke.mockResolvedValue(undefined);

    await api.setHakiriCommitMessageSelection(null, "gpt-5");
    expect(invoke).toHaveBeenCalledWith("set_hakiri_commit_message_selection", {
      tool: null,
      model: "gpt-5",
    });
  });

  it("R6 reads the resolved executable and version from hakiri_status", async () => {
    invoke.mockResolvedValue({
      available: true,
      commitMessageTool: "opencode",
      commitMessageModel: "opencode/gpt-5",
      executablePath: null,
      resolvedPath: "C:\\Programs\\Hakiri\\hakiri.exe",
      version: "0.3.2",
      versionOutdated: false,
      versionNote: null,
    });

    const status = await api.hakiriStatus();

    expect(invoke).toHaveBeenCalledWith("hakiri_status");
    expect(status.version).toBe("0.3.2");
    expect(status.versionOutdated).toBe(false);
    expect(status.resolvedPath).toBe("C:\\Programs\\Hakiri\\hakiri.exe");
  });
});

describe("Conflict proposal wrappers (R7)", () => {
  it("R7 asks Hakiri about exactly one conflicted file with the repo path and request id", async () => {
    invoke.mockResolvedValue({
      status: "ready",
      path: "a.txt",
      text: "resolved",
      rationale: "kept both",
      digest: "d1",
      message: null,
      nextSteps: null,
    });

    const proposal = await api.hakiriProposeConflictResolution("C:\\repo", "req-1", "a.txt", false);

    expect(invoke).toHaveBeenCalledWith("hakiri_propose_conflict_resolution", {
      repoPath: "C:\\repo",
      requestId: "req-1",
      path: "a.txt",
      acceptSecrets: false,
    });
    expect(proposal.status).toBe("ready");
  });

  it("R7 sends the developer's secret confirmation with a conflict proposal", async () => {
    invoke.mockResolvedValue({ status: "ready", path: "a.txt", text: "resolved" });

    await api.hakiriProposeConflictResolution("C:\\repo", "req-2", "a.txt", true);

    expect(invoke).toHaveBeenCalledWith("hakiri_propose_conflict_resolution", {
      repoPath: "C:\\repo",
      requestId: "req-2",
      path: "a.txt",
      acceptSecrets: true,
    });
  });

  it("R7 reads one conflicted file with its content and digest", async () => {
    invoke.mockResolvedValue({ path: "a.txt", content: "<<<<<<<", digest: "d1" });

    const file = await api.gitReadConflictFile("app", "a.txt");

    expect(invoke).toHaveBeenCalledWith("git_read_conflict_file", { workspaceId: "app", path: "a.txt" });
    expect(file.digest).toBe("d1");
  });

  it("R7 accepts a resolution with its content, expected digest and force", async () => {
    invoke.mockResolvedValue({ status: "applied", message: "Wrote and staged the resolution for \"a.txt\"." });

    const answer = await api.gitAcceptResolution("app", "a.txt", "resolved", "d1", false);

    expect(invoke).toHaveBeenCalledWith("git_accept_resolution", {
      workspaceId: "app",
      path: "a.txt",
      content: "resolved",
      expectedDigest: "d1",
      force: false,
    });
    expect(answer.status).toBe("applied");
  });
});
