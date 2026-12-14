// The adapter that puts the Git panel's one-operation rule on the existing controller (R15).
//
// useGit stays untouched: this hook wraps the controller it exposes, routing every mutating action
// through the gate shared for the repository. A second trigger is refused synchronously, so the
// controller is never asked to start a second merge, commit, discard or Hakiri request. Reads
// (refresh, load*, readConflictFile) and cancel/dismiss stay outside the gate, so the panel can
// always stop a long proposal request. The gate is keyed by the repository root because useGit
// rebuilds its controller object on every render.
import { useSyncExternalStore } from "react";
import type { GitController } from "../../state/useGit";
import { operationGateFor, type OperationGate } from "./operationGate";

export interface GitOperations {
  /** The controller with every Git action routed through the shared gate. */
  git: GitController;
  /** True while this repository has a Git operation or conflict-proposal request running. */
  busy: boolean;
  /** What is running, for the live status line; null when nothing is. */
  label: string | null;
}

function gated<T>(gate: OperationGate, label: string, work: () => Promise<T>, refused: T): Promise<T> {
  const release = gate.begin(label);
  if (!release) return Promise.resolve(refused);
  return work().finally(release);
}

export function useGitOperations(controller: GitController): GitOperations {
  const gate = operationGateFor(controller.info?.toplevel ?? null);
  const running = useSyncExternalStore(gate.subscribe, gate.label, gate.label);
  const label = running ?? controller.busy;
  const busy = label !== null;

  const git: GitController = {
    ...controller,
    busy: label,
    fetch: () => gated(gate, "Fetch", () => controller.fetch(), undefined),
    pull: () => gated(gate, "Pull", () => controller.pull(), undefined),
    push: () => gated(gate, "Push", () => controller.push(), undefined),
    sync: () => gated(gate, "Sync", () => controller.sync(), undefined),
    switchBranch: (name) => gated(gate, "Switch", () => controller.switchBranch(name), false),
    commit: (paths, text) => gated(gate, "Commit", () => controller.commit(paths, text), false),
    createBranch: (name, startPoint, switchTo) =>
      gated(gate, "Create branch", () => controller.createBranch(name, startPoint, switchTo), false),
    renameBranch: (oldName, newName) =>
      gated(gate, "Rename branch", () => controller.renameBranch(oldName, newName), false),
    deleteBranch: (name, force) =>
      gated(
        gate,
        "Delete branch",
        () => (force === undefined ? controller.deleteBranch(name) : controller.deleteBranch(name, force)),
        null,
      ),
    createTag: (name, commit, message) =>
      gated(gate, "Create tag", () => controller.createTag(name, commit, message), false),
    deleteTag: (name) => gated(gate, "Delete tag", () => controller.deleteTag(name), false),
    pushTag: (name) => gated(gate, "Push tag", () => controller.pushTag(name), false),
    deleteRemoteTag: (name) => gated(gate, "Delete tag on remote", () => controller.deleteRemoteTag(name), false),
    merge: (target) => gated(gate, "Merge", () => controller.merge(target), null),
    checkoutCommit: (commit) => gated(gate, "Check out", () => controller.checkoutCommit(commit), false),
    stage: (path) => gated(gate, "Stage", () => controller.stage(path), false),
    unstage: (path) => gated(gate, "Unstage", () => controller.unstage(path), false),
    discard: (path) => gated(gate, "Discard", () => controller.discard(path), false),
    askProposal: (path, acceptSecrets) =>
      gated(
        gate,
        "Ask Hakiri",
        () =>
          acceptSecrets === undefined
            ? controller.askProposal(path)
            : controller.askProposal(path, acceptSecrets),
        null,
      ),
    acceptProposal: (text, force) =>
      gated(gate, "Accept resolution", () => controller.acceptProposal(text, force), null),
  };

  return { git, busy, label };
}
