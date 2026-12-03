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

export const notificationsApi = {
  /** Tell the core a Console command finished; it raises a toast only for long ones (R8). */
  consoleFinished: (terminalId: string, durationMs: number, exitCode: number | null) =>
    invoke<boolean>("notify_console_finished", { terminalId, durationMs, exitCode }),
};
