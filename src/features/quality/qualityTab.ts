// The identity of a workspace's one Quality tab (R1), namespaced by workspace like the Git tab's.

export const QUALITY_TAB_LABEL = "Quality";

const PREFIX = "quality:";

/** The one Quality tab id for `workspaceId`. */
export function qualityTabId(workspaceId: string): string {
  return `${PREFIX}${workspaceId}`;
}

/** True when `tabId` names some workspace's Quality tab. */
export function isQualityTabId(tabId: string): boolean {
  return tabId.startsWith(PREFIX) && tabId.length > PREFIX.length;
}
