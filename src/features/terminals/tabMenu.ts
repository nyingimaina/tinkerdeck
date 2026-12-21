// The workspace tab strip's context-menu registry (R3, R4).
//
// Shared items are defined once here and inherited by every tab kind. A kind's definition adds only
// its own items and may override a shared item's label or disabled state without mutating the
// shared definition or any other kind.
import { canStart, canStop, type TermState } from "../../state/model";

export interface TabMenuTarget {
  kind: string;
  id: string;
}

export interface TabEditorInfo {
  title: string;
  path: string | null;
  dirty: boolean;
  binary: boolean;
  previewable: boolean;
  mode: "raw" | "preview";
}

export interface TabMenuActions {
  copyTabName: (target: TabMenuTarget) => void;
  refreshTab: (target: TabMenuTarget) => void;
  closeTab: (target: TabMenuTarget) => void;
  closeOthers: (target: TabMenuTarget) => void;
  closeAll: () => void;
  closeToLeft: (target: TabMenuTarget) => void;
  closeToRight: (target: TabMenuTarget) => void;
  reopenConsole: () => void;
  startTerminal: (id: string) => void;
  stopTerminal: (id: string) => void;
  restartTerminal: (id: string) => void;
  /** Move the right-clicked terminal tab to the FAB (R1, R5). */
  moveToFab: (id: string) => void;
  newConsole: () => void;
  saveEditor: (id: string) => void;
  saveAsEditor: (id: string) => void;
  setEditorMode: (id: string, mode: "raw" | "preview") => void;
  copyPath: (path: string) => void;
  copyRelativePath: (path: string) => void;
  revealPath: (path: string) => void;
}

export interface TabMenuContext {
  /** Current open tab ids, in strip order, used for batch-close applicability (R3). */
  tabs: readonly string[];
  /** True while the >_ Console group tab is present in the strip (R3, R4). */
  consolePresent: boolean;
  nameOf: (target: TabMenuTarget) => string;
  terminalState: (id: string) => TermState;
  editorInfo: (id: string) => TabEditorInfo | null;
  actions: TabMenuActions;
}

export interface TabMenuItem {
  id: string;
  label: string;
  disabled: boolean;
  onSelect: () => void;
  /** Draw a separator above this item in the menu. */
  separator?: boolean;
}

export interface TabMenuItemDefinition {
  id: string;
  label: string | ((target: TabMenuTarget, ctx: TabMenuContext) => string);
  disabled?: (target: TabMenuTarget, ctx: TabMenuContext) => boolean;
  hidden?: (target: TabMenuTarget, ctx: TabMenuContext) => boolean;
  onSelect: (target: TabMenuTarget, ctx: TabMenuContext) => void;
  separator?: boolean;
}

interface SharedOverride {
  label?: string | ((target: TabMenuTarget, ctx: TabMenuContext) => string);
  disabled?: (target: TabMenuTarget, ctx: TabMenuContext) => boolean;
}

interface TabKindDefinition {
  items: readonly TabMenuItemDefinition[];
  overrides?: Record<string, SharedOverride>;
}

/** One shared source for every tab's menu; adding or renaming an item here changes all kinds (R4). */
export const SHARED_TAB_MENU_ITEMS: readonly TabMenuItemDefinition[] = [
  {
    id: "copyTabName",
    label: "Copy tab name",
    onSelect: (target, ctx) => ctx.actions.copyTabName(target),
  },
  {
    id: "close",
    label: "Close",
    onSelect: (target, ctx) => ctx.actions.closeTab(target),
  },
  {
    id: "closeOthers",
    label: "Close others",
    disabled: (target, ctx) => ctx.tabs.filter((id) => id !== target.id).length === 0,
    onSelect: (target, ctx) => ctx.actions.closeOthers(target),
  },
  {
    id: "closeAll",
    label: "Close all",
    disabled: (_target, ctx) => ctx.tabs.length === 0,
    onSelect: (_target, ctx) => ctx.actions.closeAll(),
  },
  {
    id: "closeToLeft",
    label: "Close to the left",
    disabled: (target, ctx) => ctx.tabs.indexOf(target.id) <= 0,
    onSelect: (target, ctx) => ctx.actions.closeToLeft(target),
  },
  {
    id: "closeToRight",
    label: "Close to the right",
    disabled: (target, ctx) => {
      const at = ctx.tabs.indexOf(target.id);
      return at === -1 || at >= ctx.tabs.length - 1;
    },
    onSelect: (target, ctx) => ctx.actions.closeToRight(target),
  },
  {
    id: "reopenConsole",
    label: "Reopen Console",
    onSelect: (_target, ctx) => ctx.actions.reopenConsole(),
  },
];

const TERMINAL_ITEMS: readonly TabMenuItemDefinition[] = [
  {
    id: "start",
    label: "Start",
    separator: true,
    disabled: (target, ctx) => !canStart(ctx.terminalState(target.id)),
    onSelect: (target, ctx) => ctx.actions.startTerminal(target.id),
  },
  {
    id: "stop",
    label: "Stop",
    disabled: (target, ctx) => !canStop(ctx.terminalState(target.id)),
    onSelect: (target, ctx) => ctx.actions.stopTerminal(target.id),
  },
  {
    id: "restart",
    label: "Restart",
    hidden: (target, ctx) => {
      const state = ctx.terminalState(target.id);
      return !(canStart(state) || canStop(state));
    },
    onSelect: (target, ctx) => ctx.actions.restartTerminal(target.id),
  },
];

/**
 * Move to FAB belongs only to a terminal tab shown in the strip (R5): the terminal surface's own
 * session menu still uses TERMINAL_ITEMS alone, and no other tab kind gets this item.
 */
const MOVE_TO_FAB_ITEM: TabMenuItemDefinition = {
  id: "moveToFab",
  label: "Move to FAB",
  separator: true,
  onSelect: (target, ctx) => ctx.actions.moveToFab(target.id),
};

/** The terminal surface's own session actions, without the tab strip's shared items (R2). */
export interface TerminalSessionActions {
  start?: () => void;
  stop?: () => void;
  restart?: () => void;
}

const NOOP_TAB_ACTIONS: TabMenuActions = {
  copyTabName: () => {},
  refreshTab: () => {},
  closeTab: () => {},
  closeOthers: () => {},
  closeAll: () => {},
  closeToLeft: () => {},
  closeToRight: () => {},
  reopenConsole: () => {},
  startTerminal: () => {},
  stopTerminal: () => {},
  restartTerminal: () => {},
  moveToFab: () => {},
  newConsole: () => {},
  saveEditor: () => {},
  saveAsEditor: () => {},
  setEditorMode: () => {},
  copyPath: () => {},
  copyRelativePath: () => {},
  revealPath: () => {},
};

/**
 * The Start, Stop and Restart items for a terminal surface (R2), resolved through the same
 * TERMINAL_ITEMS definitions and canStart/canStop rules the tab strip uses, so the two menus
 * cannot drift. An action the surface was not given a callback for is shown disabled rather than
 * looking available and then doing nothing.
 */
export function terminalSessionMenuItems(state: TermState, actions: TerminalSessionActions): TabMenuItem[] {
  const target: TabMenuTarget = { kind: "terminal", id: "terminal" };
  const ctx: TabMenuContext = {
    tabs: [],
    consolePresent: false,
    nameOf: () => target.id,
    terminalState: () => state,
    editorInfo: () => null,
    actions: {
      ...NOOP_TAB_ACTIONS,
      startTerminal: () => actions.start?.(),
      stopTerminal: () => actions.stop?.(),
      restartTerminal: () => actions.restart?.(),
    },
  };
  return TERMINAL_ITEMS.map((def) => resolveItem(def, target, ctx))
    .filter((item): item is TabMenuItem => item !== null)
    .map((item) => {
      const missing =
        (item.id === "start" && !actions.start) ||
        (item.id === "stop" && !actions.stop) ||
        (item.id === "restart" && !actions.restart);
      return missing ? { ...item, disabled: true, onSelect: () => {} } : item;
    });
}

const CONSOLE_ITEMS: readonly TabMenuItemDefinition[] = [
  {
    id: "newConsole",
    label: "New console",
    separator: true,
    onSelect: (_target, ctx) => ctx.actions.newConsole(),
  },
];

const REFRESH_TAB_ITEM: TabMenuItemDefinition = {
  id: "refresh",
  label: "Refresh",
  separator: true,
  onSelect: (target, ctx) => ctx.actions.refreshTab(target),
};

const REFRESH_ONLY_ITEMS: readonly TabMenuItemDefinition[] = [REFRESH_TAB_ITEM];

const EDITOR_ITEMS: readonly TabMenuItemDefinition[] = [
  {
    id: "save",
    label: "Save",
    separator: true,
    disabled: (target, ctx) => {
      const info = ctx.editorInfo(target.id);
      return !info || info.binary || !info.dirty;
    },
    onSelect: (target, ctx) => ctx.actions.saveEditor(target.id),
  },
  {
    id: "saveAs",
    label: "Save as...",
    disabled: (target, ctx) => {
      const info = ctx.editorInfo(target.id);
      return !info || info.binary;
    },
    onSelect: (target, ctx) => ctx.actions.saveAsEditor(target.id),
  },
  {
    ...REFRESH_TAB_ITEM,
    hidden: (target, ctx) => {
      const info = ctx.editorInfo(target.id);
      return !info || info.dirty;
    },
  },
  {
    id: "rawPreview",
    label: (target, ctx) =>
      ctx.editorInfo(target.id)?.mode === "preview" ? "Show raw" : "Show preview",
    hidden: (target, ctx) => {
      const info = ctx.editorInfo(target.id);
      return !info || !info.previewable;
    },
    onSelect: (target, ctx) => {
      const info = ctx.editorInfo(target.id);
      ctx.actions.setEditorMode(target.id, info?.mode === "preview" ? "raw" : "preview");
    },
  },
  {
    id: "copyPath",
    label: "Copy path",
    disabled: (target, ctx) => !ctx.editorInfo(target.id)?.path,
    onSelect: (target, ctx) => {
      const path = ctx.editorInfo(target.id)?.path;
      if (path) ctx.actions.copyPath(path);
    },
  },
  {
    id: "copyRelativePath",
    label: "Copy relative path",
    disabled: (target, ctx) => !ctx.editorInfo(target.id)?.path,
    onSelect: (target, ctx) => {
      const path = ctx.editorInfo(target.id)?.path;
      if (path) ctx.actions.copyRelativePath(path);
    },
  },
  {
    id: "reveal",
    label: "Reveal in File Explorer",
    disabled: (target, ctx) => !ctx.editorInfo(target.id)?.path,
    onSelect: (target, ctx) => {
      const path = ctx.editorInfo(target.id)?.path;
      if (path) ctx.actions.revealPath(path);
    },
  },
];

const KIND_DEFINITIONS: Record<string, TabKindDefinition> = {
  terminal: { items: [...TERMINAL_ITEMS, MOVE_TO_FAB_ITEM] },
  console: {
    items: CONSOLE_ITEMS,
    overrides: {
      close: { label: "Hide console" },
      reopenConsole: { disabled: (_target, ctx) => ctx.consolePresent },
    },
  },
  editor: { items: EDITOR_ITEMS },
  browser: { items: REFRESH_ONLY_ITEMS },
  git: { items: REFRESH_ONLY_ITEMS },
};

const UNKNOWN_KIND: TabKindDefinition = { items: [] };

function resolveItem(
  def: TabMenuItemDefinition,
  target: TabMenuTarget,
  ctx: TabMenuContext,
  override?: SharedOverride,
): TabMenuItem | null {
  if (def.hidden?.(target, ctx)) return null;
  const label =
    override?.label !== undefined
      ? typeof override.label === "function"
        ? override.label(target, ctx)
        : override.label
      : typeof def.label === "function"
        ? def.label(target, ctx)
        : def.label;
  const disabled = override?.disabled
    ? override.disabled(target, ctx)
    : (def.disabled?.(target, ctx) ?? false);
  return {
    id: def.id,
    label,
    disabled,
    onSelect: () => def.onSelect(target, ctx),
    ...(def.separator ? { separator: true } : {}),
  };
}

/** The menu for one tab: the shared items followed by that kind's own items (R3, R4). */
export function tabMenuItems(target: TabMenuTarget, ctx: TabMenuContext): TabMenuItem[] {
  const kind = KIND_DEFINITIONS[target.kind] ?? UNKNOWN_KIND;
  const shared = SHARED_TAB_MENU_ITEMS.map((def) =>
    resolveItem(def, target, ctx, kind.overrides?.[def.id]),
  ).filter((item): item is TabMenuItem => item !== null);
  const own = kind.items
    .map((def) => resolveItem(def, target, ctx))
    .filter((item): item is TabMenuItem => item !== null);
  return [...shared, ...own];
}

/**
 * The menu for right-clicking blank tab-strip space: only Close all and Reopen Console, with no
 * per-tab items because no tab was clicked (R7). Close all disables when the strip is empty.
 */
export function blankTabMenuItems(ctx: TabMenuContext): TabMenuItem[] {
  const target: TabMenuTarget = { kind: "", id: "" };
  return SHARED_TAB_MENU_ITEMS.filter((def) => def.id === "closeAll" || def.id === "reopenConsole")
    .map((def) => resolveItem(def, target, ctx))
    .filter((item): item is TabMenuItem => item !== null);
}
