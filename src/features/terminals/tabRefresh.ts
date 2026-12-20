// Per-tab Refresh coordinator (R5, R6, A1). Each tab kind reuses only its own existing path, so a
// right-clicked tab is refreshed without the global Refresh everything action, another workspace
// or a change of selection. Failures stay in that tab's own state.
import { workspaceOfBrowserTab } from "../browser/browserTab";
import { refreshWorkspaceBrowser } from "../browser/useWorkspaceBrowser";
import { workspaceOfGitTab, type GitTabView } from "../git/gitTab";
import type { TabMenuTarget } from "./tabMenu";

export interface TabRefreshGit {
  refresh: () => Promise<void>;
  loadChanges: () => Promise<void>;
  loadHistory: () => Promise<void>;
  loadBranches: () => Promise<void>;
}

export interface TabRefreshEditor {
  reload: (id: string) => Promise<void>;
}

export interface TabRefreshContext {
  workspaceId: string | null;
  git: TabRefreshGit | null;
  gitView: GitTabView;
  editor: TabRefreshEditor | null;
}

export async function refreshTab(target: TabMenuTarget, ctx: TabRefreshContext): Promise<void> {
  const { workspaceId, git, gitView, editor } = ctx;
  if (!workspaceId) return;
  if (target.kind === "browser") {
    if (workspaceOfBrowserTab(target.id) !== workspaceId) return;
    try {
      await refreshWorkspaceBrowser(workspaceId);
    } catch {
      /* failures stay in the Browser tab's own error state; nothing else changes */
    }
    return;
  }
  if (target.kind === "git") {
    if (workspaceOfGitTab(target.id) !== workspaceId || !git) return;
    try {
      await git.refresh();
      if (gitView === "history") await Promise.all([git.loadHistory(), git.loadBranches()]);
      else await git.loadChanges();
    } catch {
      /* failures remain in the git controller's existing message state */
    }
    return;
  }
  if (target.kind === "editor") {
    if (!target.id || !editor) return;
    try {
      await editor.reload(target.id);
    } catch {
      /* reload records its own failure on that document's error field */
    }
  }
}
