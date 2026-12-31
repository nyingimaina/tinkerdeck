// Session-selection persistence (R1, R2, R3): the workspace, view and one selected tab per
// workspace are remembered across a reload or restart in the window's local storage, beside the
// active editor tab. These are selection identifiers only, distinct from layout preferences:
// no layout key or per-app layout field is added and td.sidebarCollapsed stays the only saved
// layout value. Reads are defensive (missing, malformed or unreadable state falls back to the
// existing defaults) and writes swallow storage errors so a blocked or full storage never breaks
// switching workspaces or tabs.
import type { AppDef } from "../../state/model";
import { consoleId } from "../../state/console";
import { browserTabId } from "../browser/browserTab";
import { gitTabId } from "../git/gitTab";
import { qualityTabId } from "../quality/qualityTab";

/** The view on screen: Home, a workspace view, or the global editor view. */
export type SessionView = "home" | "app" | "editor";

/** Workspace id -> its canonical selected tab id (R3). */
export type StoredSessionTabs = Record<string, string>;

export interface SessionSelection {
  view: SessionView | null;
  workspaceId: string | null;
  tabs: StoredSessionTabs;
}

export const SESSION_VIEW_KEY = "td.session.view";
export const SESSION_WORKSPACE_KEY = "td.session.workspace";
export const SESSION_TABS_KEY = "td.session.tabs";

function readRaw(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeRaw(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable; the selection still applies for this visit.
  }
}

export function parseSessionView(raw: string | null): SessionView | null {
  return raw === "home" || raw === "app" || raw === "editor" ? raw : null;
}

export function readSessionView(): SessionView | null {
  return parseSessionView(readRaw(SESSION_VIEW_KEY));
}

export function writeSessionView(view: SessionView): void {
  writeRaw(SESSION_VIEW_KEY, view);
}

export function readSessionWorkspace(): string | null {
  const raw = readRaw(SESSION_WORKSPACE_KEY);
  return raw !== null && raw.length > 0 ? raw : null;
}

export function writeSessionWorkspace(workspaceId: string): void {
  if (!workspaceId) return;
  writeRaw(SESSION_WORKSPACE_KEY, workspaceId);
}

/** Parse the per-workspace tab map, keeping only non-empty string entries for non-empty ids. */
export function parseSessionTabs(raw: string | null): StoredSessionTabs {
  if (raw === null) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const tabs: StoredSessionTabs = {};
    for (const [workspaceId, tabId] of Object.entries(parsed as Record<string, unknown>)) {
      if (workspaceId.length > 0 && typeof tabId === "string" && tabId.length > 0) tabs[workspaceId] = tabId;
    }
    return tabs;
  } catch {
    return {};
  }
}

export function readSessionTabs(): StoredSessionTabs {
  return parseSessionTabs(readRaw(SESSION_TABS_KEY));
}

export function writeSessionTabs(tabs: StoredSessionTabs): void {
  writeRaw(SESSION_TABS_KEY, JSON.stringify(tabs));
}

/** Read the three stored session-selection values once, defensively. */
export function readSessionSelection(): SessionSelection {
  return {
    view: readSessionView(),
    workspaceId: readSessionWorkspace(),
    tabs: readSessionTabs(),
  };
}

/** Return a new map with one workspace's selected tab set, preserving every other workspace. */
export function withWorkspaceTab(
  tabs: StoredSessionTabs,
  workspaceId: string,
  tabId: string,
): StoredSessionTabs {
  if (!workspaceId || !tabId || tabs[workspaceId] === tabId) return tabs;
  return { ...tabs, [workspaceId]: tabId };
}

/** Return a new map without a deleted workspace's entry, preserving every other workspace (A1). */
export function withoutWorkspaceTab(tabs: StoredSessionTabs, workspaceId: string): StoredSessionTabs {
  if (!(workspaceId in tabs)) return tabs;
  const next = { ...tabs };
  delete next[workspaceId];
  return next;
}

/** The saved workspace when it still exists in the configuration, else the first configured one (R1). */
export function resolveWorkspaceId(
  apps: readonly Pick<AppDef, "id">[],
  savedWorkspaceId: string | null,
): string | null {
  if (savedWorkspaceId && apps.some((a) => a.id === savedWorkspaceId)) return savedWorkspaceId;
  return apps[0]?.id ?? null;
}

export interface SessionViewInput {
  savedView: SessionView | null;
  apps: readonly Pick<AppDef, "id">[];
  savedWorkspaceId: string | null;
  /** True when the editor has at least one open unowned document to show in the editor view. */
  hasUnownedEditorTab: boolean;
}

/** True when a saved workspace view can still be shown: its saved workspace exists (R2). */
function canShowSavedWorkspaceView(
  savedView: SessionView | null,
  apps: readonly Pick<AppDef, "id">[],
  savedWorkspaceId: string | null,
): boolean {
  return savedView === "app" && savedWorkspaceId !== null && apps.some((a) => a.id === savedWorkspaceId);
}

/**
 * The view to restore: a saved workspace view needs its saved workspace to still exist, a saved
 * editor view needs an open unowned document, and anything else falls back to Home (R2).
 */
export function resolveSessionView({
  savedView,
  apps,
  savedWorkspaceId,
  hasUnownedEditorTab,
}: SessionViewInput): SessionView {
  if (savedView === "app") return canShowSavedWorkspaceView(savedView, apps, savedWorkspaceId) ? "app" : "home";
  if (savedView === "editor") return hasUnownedEditorTab ? "editor" : "home";
  return "home";
}

export interface SessionRestoreEditorInput {
  savedView: SessionView | null;
  apps: readonly Pick<AppDef, "id">[];
  savedWorkspaceId: string | null;
  workspaceId: string | null;
  savedTabId: string | null;
  /** The restored workspace's terminal ids in configuration order, including hidden ones. */
  terminalIds?: readonly string[];
}

/**
 * True when restoring the saved selection must await the editor's open-file list: a saved editor
 * view, or a saved workspace view whose selected tab id is not an absent id and not a terminal,
 * Console, Browser, Git or Quality tab known without it (R2, R3).
 */
export function sessionRestoreNeedsEditor({
  savedView,
  apps,
  savedWorkspaceId,
  workspaceId,
  savedTabId,
  terminalIds,
}: SessionRestoreEditorInput): boolean {
  if (savedView === "editor") return true;
  if (!canShowSavedWorkspaceView(savedView, apps, savedWorkspaceId)) return false;
  if (workspaceId === null || savedTabId === null) return false;
  return !isKnownWorkspaceTabId(savedTabId, workspaceId, terminalIds ?? []);
}

export interface WorkspaceTabInput {
  workspaceId: string;
  /** The workspace's terminal ids in configuration order, including hidden ones. */
  terminalIds: readonly string[];
  hiddenTerminalIds?: readonly string[];
  /** Ids of the open editor tabs owned by this workspace. */
  editorTabIds?: readonly string[];
  consoleOpen?: boolean;
  browserOpen?: boolean;
  gitOpen?: boolean;
  qualityOpen?: boolean;
}

/**
 * The selected tab to restore for a workspace: the saved id only when it names a tab that still
 * exists for this workspace (a visible terminal, its Console, Browser or Git tab, or one of its
 * owned editor tabs), otherwise the workspace's default first visible terminal, or no tab for a
 * zero-terminal workspace (R3).
 */
export function resolveWorkspaceTab(savedTabId: string | null, input: WorkspaceTabInput): string | null {
  const hidden = new Set(input.hiddenTerminalIds ?? []);
  const visibleTerminals = input.terminalIds.filter((id) => !hidden.has(id));
  const valid = new Set<string>(visibleTerminals);
  if (input.consoleOpen !== false) valid.add(consoleId(input.workspaceId));
  if (input.browserOpen !== false) valid.add(browserTabId(input.workspaceId));
  if (input.gitOpen !== false) valid.add(gitTabId(input.workspaceId));
  if (input.qualityOpen !== false) valid.add(qualityTabId(input.workspaceId));
  for (const id of input.editorTabIds ?? []) valid.add(id);
  if (savedTabId && valid.has(savedTabId)) return savedTabId;
  return visibleTerminals[0] ?? null;
}

/**
 * True when a saved tab id names a tab that can be validated without the editor's open-file list:
 * a terminal of the workspace, or its Console, Browser, Git or Quality tab.
 */
export function isKnownWorkspaceTabId(
  tabId: string,
  workspaceId: string,
  terminalIds: readonly string[],
): boolean {
  return (
    tabId === consoleId(workspaceId) ||
    tabId === browserTabId(workspaceId) ||
    tabId === gitTabId(workspaceId) ||
    tabId === qualityTabId(workspaceId) ||
    terminalIds.includes(tabId)
  );
}
