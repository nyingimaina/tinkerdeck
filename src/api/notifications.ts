// Typed wrapper for the long-task notification command. Features import this, never Tauri (R8, A5).
import { invoke } from "@tauri-apps/api/core";

export interface ConsoleFinishedNotice {
  /** The Console instance that finished the command. */
  terminalId: string;
  /** How long the command ran, measured by the window from its shell marks. */
  durationMs: number;
  /** The exit code the shell supplied, or null when it supplied none. */
  exitCode: number | null;
}

/** The display names the window already holds for a Console command (R10, A1). */
export interface ConsoleFinishNames {
  /** The Console's title, e.g. "Console 1". */
  taskName: string;
  /** The display name of the workspace the Console belongs to. */
  workspaceName: string;
}

export const notificationsApi = {
  /**
   * Tell the core a Console command finished; it raises a toast only for long ones (R8). The
   * optional names identify the task and workspace; a missing one falls back to the stable id.
   */
  consoleFinished: (
    terminalId: string,
    durationMs: number,
    exitCode: number | null,
    names?: ConsoleFinishNames
  ) => {
    const payload: Record<string, unknown> = { terminalId, durationMs, exitCode };
    if (names) {
      payload.taskName = names.taskName;
      payload.workspaceName = names.workspaceName;
    }
    return invoke<boolean>("notify_console_finished", payload);
  },
};
