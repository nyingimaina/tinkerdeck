// The identity of a workspace's one Browser tab (R1, R5).
//
// The id is namespaced by the workspace, so two workspaces can never share a Browser tab and a
// workspace's tab keeps the same id whether its page is live or offloaded. The prefix keeps it
// distinct from terminal ids and the Console's ids in the existing tab strip.

/** What the tab shows in the workspace's tab strip. */
export const BROWSER_TAB_LABEL = "Browser";

/** The prefix every Browser tab id carries. */
export const BROWSER_TAB_PREFIX = "browser:";

/** The one Browser tab id for `workspaceId`; stable for the workspace's whole session. */
export function browserTabId(workspaceId: string): string {
  return `${BROWSER_TAB_PREFIX}${workspaceId}`;
}

/** True when `tabId` names some workspace's Browser tab. */
export function isBrowserTabId(tabId: string): boolean {
  return tabId.startsWith(BROWSER_TAB_PREFIX) && tabId.length > BROWSER_TAB_PREFIX.length;
}

/** The workspace a Browser tab id belongs to, or `null` when it is not a Browser tab id. */
export function workspaceOfBrowserTab(tabId: string): string | null {
  return isBrowserTabId(tabId) ? tabId.slice(BROWSER_TAB_PREFIX.length) : null;
}
