// Typed wrapper for the long-task notification command. Features import this, never Tauri (R8, A5).
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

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

/** A finish alert the OS could not show, to be drawn inside the window (R6, A1). */
export interface FallbackAlert {
  /** The same title the OS provider was given. */
  title: string;
  /** The same body the OS provider was given. */
  body: string;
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
  /**
   * Listen for a finish alert the OS provider reported as not shown (R6, A1). The core emits at
   * most one event per refused alert, carrying the same title and body the OS provider was given.
   */
  onFallback: (cb: (alert: FallbackAlert) => void): Promise<UnlistenFn> =>
    listen<FallbackAlert>("notification-fallback", (e) => cb(e.payload)),
};
