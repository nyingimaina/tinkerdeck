import { isUp, type AppDef, type TermState } from "../../state/model";

/** One live terminal shown in a zen taskbar entry. Only identity and state, never output. */
export interface ZenTerminalEntry {
  appId: string;
  appName: string;
  terminalId: string;
  terminalName: string;
  state: TermState;
}

/** The live terminals of one workspace, in workspace order; a workspace with none is omitted. */
export interface ZenWorkspaceGroup {
  appId: string;
  appName: string;
  terminals: ZenTerminalEntry[];
}

/**
 * Derive the zen taskbar's groups from the live terminal map the window already has. Only
 * running, starting or detached terminals are listed (A3, R3), in workspace order, and a
 * workspace with no live terminal is left out so it never leaves an empty group. One linear
 * pass over the workspaces and their terminals, with no polling or second source of truth.
 */
export function zenGroups(apps: readonly AppDef[], stateOf: (terminalId: string) => TermState): ZenWorkspaceGroup[] {
  const groups: ZenWorkspaceGroup[] = [];
  for (const app of apps) {
    const terminals: ZenTerminalEntry[] = [];
    for (const terminal of app.terminals) {
      const state = stateOf(terminal.id);
      if (!isUp(state)) continue;
      terminals.push({
        appId: app.id,
        appName: app.name,
        terminalId: terminal.id,
        terminalName: terminal.name,
        state,
      });
    }
    if (terminals.length > 0) groups.push({ appId: app.id, appName: app.name, terminals });
  }
  return groups;
}
