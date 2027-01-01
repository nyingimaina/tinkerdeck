// The one place git actions are claimed (R14, R15).
//
// It wraps the controller useGit exposes, routing every mutating action through the task registry. A
// second trigger is refused synchronously, so the controller is never asked to start a second merge,
// commit, discard or Hakiri request. Reads (refresh, load*, readConflictFile) and cancel/dismiss stay
// outside, so the panel can always stop a long proposal request. busy and label come from the task.
import { useSyncExternalStore } from "react";
import type { GitController } from "../../state/useGit";
import { taskRegistry } from "../../shared/tasks/taskRegistry";
import { ASK_HAKIRI, blockingGitTask, runGitTask } from "./gitTask";

export interface GitOperations {
  /** The controller with every Git action routed through the registry. */
  git: GitController;
  /** True while a Git operation or conflict-proposal request blocks this repository. */
  busy: boolean;
  /** What is running, for the live status line; null when nothing is. */
  label: string | null;
}

/** The folder a `git:` key names, for saying where another workspace's operation runs. */
const folderOf = (key: string) => key.slice("git:".length).split(/[\\/]/).filter(Boolean).pop();

export function useGitOperations(controller: GitController): GitOperations {
  const repo = controller.info?.toplevel ?? null;
  const workspaceId = controller.workspaceId ?? null;
  const key = `git:${repo ?? workspaceId ?? ""}`;
  // Track only the blocking task (A1): publishes about other tasks leave that reference unchanged, so
  // subscribing to the whole list would re-render for every unrelated task started or finished.
  const running = useSyncExternalStore(taskRegistry.subscribe, () =>
    blockingGitTask(taskRegistry.getSnapshot(), key),
  );
  const elsewhere = running && running.key !== key && !(workspaceId && running.workspaceId === workspaceId);
  const folder = elsewhere ? folderOf(running.key) : null;
  const label = running ? (folder ? `${running.label} in ${folder}` : running.label) : controller.busy;
  const busy = label !== null;

  const run = <T>(name: string, work: () => Promise<T>, refused: T) =>
    runGitTask(key, name, workspaceId, work, refused);

  const git: GitController = {
    ...controller,
    busy: label,
    fetch: () => run("Fetch", () => controller.fetch(), undefined),
    pull: () => run("Pull", () => controller.pull(), undefined),
    push: () => run("Push", () => controller.push(), undefined),
    sync: () => run("Sync", () => controller.sync(), undefined),
    switchBranch: (name) => run("Switch", () => controller.switchBranch(name), false),
    commit: (paths, text) => run("Commit", () => controller.commit(paths, text), false),
    createBranch: (name, startPoint, switchTo) =>
      run("Create branch", () => controller.createBranch(name, startPoint, switchTo), false),
    renameBranch: (oldName, newName) =>
      run("Rename branch", () => controller.renameBranch(oldName, newName), false),
    deleteBranch: (name, force) =>
      run(
        "Delete branch",
        () => (force === undefined ? controller.deleteBranch(name) : controller.deleteBranch(name, force)),
        null,
      ),
    createTag: (name, commit, message) =>
      run("Create tag", () => controller.createTag(name, commit, message), false),
    deleteTag: (name) => run("Delete tag", () => controller.deleteTag(name), false),
    pushTag: (name) => run("Push tag", () => controller.pushTag(name), false),
    deleteRemoteTag: (name) => run("Delete tag on remote", () => controller.deleteRemoteTag(name), false),
    merge: (target) => run("Merge", () => controller.merge(target), null),
    checkoutCommit: (commit) => run("Check out", () => controller.checkoutCommit(commit), false),
    stage: (path) => run("Stage", () => controller.stage(path), false),
    unstage: (path) => run("Unstage", () => controller.unstage(path), false),
    discard: (path) => run("Discard", () => controller.discard(path), false),
    askProposal: (path, acceptSecrets) =>
      run(
        ASK_HAKIRI,
        () =>
          acceptSecrets === undefined
            ? controller.askProposal(path)
            : controller.askProposal(path, acceptSecrets),
        null,
      ),
    acceptProposal: (text, force) =>
      run("Accept resolution", () => controller.acceptProposal(text, force), null),
  };

  return { git, busy, label };
}
