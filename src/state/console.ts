// The built-in Console tab: unsaved interactive shells per workspace (BRS 7.8, 7.10). Mirrors model.rs.
//
// `console-<workspaceId>` is the Console tab group; instances are
// `console-<workspaceId>:<n>[:<shellId>[:<startFolder>]]`. The folder is relative to the workspace
// root and only "Open terminal here" sets it (R10).

const PREFIX = "console-";

/** The Console tab group of a workspace (never started itself). */
export const consoleId = (workspaceId: string) => `${PREFIX}${workspaceId}`;

export const isConsoleId = (terminalId: string) => terminalId.startsWith(PREFIX) && terminalId.length > PREFIX.length;

export const consoleInstanceId = (workspaceId: string, n: number, shell?: string | null, folder?: string | null) =>
  folder
    ? `${PREFIX}${workspaceId}:${n}:${shell ?? ""}:${folder}`
    : `${PREFIX}${workspaceId}:${n}${shell ? `:${shell}` : ""}`;

export interface ConsoleRef {
  workspaceId: string;
  n: number | null;
  shell: string | null;
  folder: string | null;
}

export function parseConsoleId(id: string): ConsoleRef | null {
  if (!isConsoleId(id)) return null;
  const [workspaceId, n, shell, folder] = id.slice(PREFIX.length).split(":");
  if (!workspaceId) return null;
  const num = n === undefined ? null : Number.parseInt(n, 10);
  return {
    workspaceId,
    n: Number.isFinite(num as number) ? (num as number) : null,
    shell: shell || null,
    folder: folder || null,
  };
}

export interface ConsoleEntry {
  id: string;
  n: number;
  shell: string | null;
  folder?: string | null;
}

/** Next free number for an app's consoles (1-based, never reuses a live number). */
export function nextConsoleNumber(list: ConsoleEntry[]): number {
  return list.reduce((m, c) => Math.max(m, c.n), 0) + 1;
}

export const consoleTitle = (c: ConsoleEntry) => `Console ${c.n}`;

export type ConsoleExitAction = "restart" | "remove" | "none";

/** Loop guard: an automatic restart is only allowed if the previous one is older than this. */
export const RESTART_GUARD_MS = 3000;

/**
 * What to do when a console's shell ends by itself (`exit`, `logout`, Ctrl+D…), so it can never be
 * left in a dead state: the primary console restarts with a fresh shell, extra consoles close like
 * in VS Code. A shell that dies again right after a restart is left alone with its Restart banner.
 */
export function consoleExitAction(
  prevKind: string | undefined,
  nextKind: string,
  opts: { primary: boolean; msSinceAutoRestart: number },
): ConsoleExitAction {
  if (prevKind !== "running") return "none"; // only a shell that was alive and ended by itself
  if (nextKind !== "exited") return "none"; // Stopped by the user, failed to start, ...
  if (!opts.primary) return "remove";
  return opts.msSinceAutoRestart < RESTART_GUARD_MS ? "none" : "restart";
}
