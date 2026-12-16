// The identity of a workspace's one Git workspace tab (R3, R5).
//
// The id is namespaced by the workspace, so two workspaces can never share a Git tab and it keeps
// the same id while its view changes or is closed and reopened. The prefix keeps it distinct from
// terminal ids, Console ids, editor ids and the Browser tab id in the existing tab strip.

/** What the tab shows in the workspace's tab strip. */
export const GIT_TAB_LABEL = "Git";

/** The prefix every Git workspace tab id carries. */
export const GIT_TAB_PREFIX = "git:";

/** The one Git tab id for `workspaceId`; stable for the workspace's whole session. */
export function gitTabId(workspaceId: string): string {
  return `${GIT_TAB_PREFIX}${workspaceId}`;
}

/** True when `tabId` names some workspace's Git tab. */
export function isGitTabId(tabId: string): boolean {
  return tabId.startsWith(GIT_TAB_PREFIX) && tabId.length > GIT_TAB_PREFIX.length;
}

/** The workspace a Git tab id belongs to, or `null` when it is not a Git tab id. */
export function workspaceOfGitTab(tabId: string): string | null {
  return isGitTabId(tabId) ? tabId.slice(GIT_TAB_PREFIX.length) : null;
}

/** The two views inside the Git tab (R3). */
export type GitTabView = "changes" | "history";
