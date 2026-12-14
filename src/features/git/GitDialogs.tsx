// The one host for the git branch and tag forms (R2, R6, A3).
//
// App creates it once with useGitDialogs and hands the request callback to the History view and
// the branch pane, so create, rename, delete and tag logic never lives in two places. Each form
// validates before calling the controller, so an annotated tag can never reach git with a blank
// message and a lightweight tag never needs one (A3). The forms compose the app's shared Dialog
// and SidePane, so they keep the same shell, named Close control, aria-modal, Escape and
// first-action focus as every other prompt (R8, USR-006).
import { useCallback, useEffect, useState } from "react";
import type { GitController } from "../../state/useGit";
import { Dialog } from "../apps/Dialog";
import { useGitOperations } from "./useGitOperations";
import styles from "./Git.module.css";

export type GitDialogRequest =
  | { kind: "tag"; commit: string }
  | { kind: "delete-tag"; name: string }
  | { kind: "push-tag"; name: string }
  | { kind: "delete-remote-tag"; name: string }
  | { kind: "create-branch"; startPoint: string; label: string; switchTo?: boolean }
  | { kind: "rename-branch"; name: string }
  | { kind: "delete-branch"; name: string }
  | { kind: "checkout-commit"; commit: string }
  | { kind: "discard-file"; path: string };

export interface GitDialogsState {
  dialog: GitDialogRequest | null;
  request: (dialog: GitDialogRequest) => void;
  close: () => void;
}

/** One open request at a time, owned by App and passed down as a callback. */
export function useGitDialogs(workspaceId: string | null): GitDialogsState {
  const [pending, setPending] = useState<{ workspaceId: string | null; request: GitDialogRequest } | null>(
    null,
  );

  // A pending action belongs to the workspace whose History or branch label asked for it. As soon
  // as the active workspace changes, the request is dropped, so confirming it can never run a
  // delete, rename, create or tag against another repository (SEC-1). Clearing it also keeps the
  // dialog from reappearing when the user returns to the workspace it came from.
  useEffect(() => {
    setPending(null);
  }, [workspaceId]);

  const request = useCallback(
    (next: GitDialogRequest) => setPending({ workspaceId, request: next }),
    [workspaceId],
  );
  const close = useCallback(() => setPending(null), []);
  // Never hand out a request during the render where the workspace already changed: the dialog
  // unmounts with its form state before any window can confirm it in the new workspace.
  const dialog = pending && pending.workspaceId === workspaceId ? pending.request : null;
  return { dialog, request, close };
}

function TagDialog({ git, commit, onClose }: { git: GitController; commit: string; onClose: () => void }) {
  const [name, setName] = useState("");
  const [annotated, setAnnotated] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (git.busy) return;
    const clean = name.trim();
    if (!clean) {
      setError("Write a tag name.");
      return;
    }
    if (annotated && !message.trim()) {
      setError("Write a message for an annotated tag, or create a lightweight tag instead.");
      return;
    }
    setError(null);
    if (await git.createTag(clean, commit, annotated ? message : null)) onClose();
  };

  return (
    <Dialog
      card
      title="New tag"
      actions={[
        { label: "Create tag", kind: "primary", onClick: () => void submit() },
        { label: "Cancel", kind: "plain", onClick: onClose },
      ]}
    >
      <p className={styles.muted}>On commit {commit.slice(0, 7)}</p>
      <label className={styles.field}>
        Name
        <input
          className={styles.input}
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label="Tag name"
        />
      </label>
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={annotated}
          onChange={(e) => setAnnotated(e.target.checked)}
        />{" "}
        Annotated tag (needs a message)
      </label>
      {annotated && (
        <label className={styles.field}>
          Message
          <textarea
            className={styles.msgBox}
            rows={3}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            aria-label="Tag message"
          />
        </label>
      )}
      {error && (
        <p className={styles.formError} role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}

function CreateBranchDialog({
  git,
  startPoint,
  label,
  defaultSwitch,
  onClose,
}: {
  git: GitController;
  startPoint: string;
  label: string;
  defaultSwitch: boolean;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [switchTo, setSwitchTo] = useState(defaultSwitch);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (git.busy) return;
    const clean = name.trim();
    if (!clean) {
      setError("Write a branch name.");
      return;
    }
    setError(null);
    if (await git.createBranch(clean, startPoint, switchTo)) onClose();
  };

  return (
    <Dialog
      card
      title={label}
      actions={[
        { label: "Create branch", kind: "primary", onClick: () => void submit() },
        { label: "Cancel", kind: "plain", onClick: onClose },
      ]}
    >
      <label className={styles.field}>
        Name
        <input
          className={styles.input}
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label="Branch name"
        />
      </label>
      <label className={styles.check}>
        <input type="checkbox" checked={switchTo} onChange={(e) => setSwitchTo(e.target.checked)} /> Switch
        to it after creating
      </label>
      {error && (
        <p className={styles.formError} role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}

function RenameBranchDialog({ git, name, onClose }: { git: GitController; name: string; onClose: () => void }) {
  const [next, setNext] = useState(name);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (git.busy) return;
    const clean = next.trim();
    if (!clean) {
      setError("Write a branch name.");
      return;
    }
    setError(null);
    if (await git.renameBranch(name, clean)) onClose();
  };

  return (
    <Dialog
      card
      title={`Rename ${name}`}
      actions={[
        { label: "Rename", kind: "primary", onClick: () => void submit() },
        { label: "Cancel", kind: "plain", onClick: onClose },
      ]}
    >
      <label className={styles.field}>
        New name
        <input
          className={styles.input}
          value={next}
          onChange={(e) => setNext(e.target.value)}
          aria-label="New branch name"
        />
      </label>
      {error && (
        <p className={styles.formError} role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}

function DeleteBranchDialog({ git, name, onClose }: { git: GitController; name: string; onClose: () => void }) {
  const [unmerged, setUnmerged] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const safe = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const answer = await git.deleteBranch(name);
      if (!answer || answer.status === "deleted") {
        // A null answer is an ordinary error the controller already reports; either way this
        // dialog has nothing left to ask.
        onClose();
        return;
      }
      setUnmerged(answer.message);
    } finally {
      setBusy(false);
    }
  };

  const force = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const answer = await git.deleteBranch(name, true);
      if (!answer || answer.status === "deleted") onClose();
    } finally {
      setBusy(false);
    }
  };

  if (unmerged) {
    return (
      <Dialog
        card
        title={`Delete ${name}?`}
        actions={[
          { label: "Delete anyway", kind: "danger", onClick: () => void force() },
          { label: "Cancel", kind: "plain", onClick: onClose },
        ]}
      >
        <p className={styles.formError}>{unmerged}</p>
        <p className={styles.muted}>
          This branch has commits that are not merged anywhere. Deleting it can lose that work.
        </p>
      </Dialog>
    );
  }

  return (
    <Dialog
      card
      title={`Delete ${name}?`}
      actions={[
        { label: "Delete branch", kind: "danger", onClick: () => void safe() },
        { label: "Cancel", kind: "plain", onClick: onClose },
      ]}
    >
      <p>
        Delete the local branch <strong>{name}</strong>? A branch with unmerged commits is never deleted
        without a second warning.
      </p>
    </Dialog>
  );
}

function DeleteTagDialog({ git, name, onClose }: { git: GitController; name: string; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (busy || git.busy) return;
    setBusy(true);
    try {
      if (await git.deleteTag(name)) onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      card
      title={`Delete tag ${name}?`}
      actions={[
        { label: "Delete tag", kind: "danger", onClick: () => void run() },
        { label: "Cancel", kind: "plain", onClick: onClose },
      ]}
    >
      <p>
        Delete the local tag <strong>{name}</strong>? The commit it points to is not changed.
      </p>
    </Dialog>
  );
}

function PushTagDialog({ git, name, onClose }: { git: GitController; name: string; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (busy || git.busy) return;
    setBusy(true);
    try {
      if (await git.pushTag(name)) onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      card
      title={`Push tag ${name}?`}
      actions={[
        { label: "Push tag", kind: "primary", onClick: () => void run() },
        { label: "Cancel", kind: "plain", onClick: onClose },
      ]}
    >
      <p>
        Send exactly the tag <strong>{name}</strong> to the remote. A push never forces, so a tag the
        remote already has on another commit is refused.
      </p>
    </Dialog>
  );
}

function DeleteRemoteTagDialog({ git, name, onClose }: { git: GitController; name: string; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (busy || git.busy) return;
    setBusy(true);
    try {
      if (await git.deleteRemoteTag(name)) onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      card
      title={`Delete tag ${name} on the remote?`}
      actions={[
        { label: "Delete on remote", kind: "danger", onClick: () => void run() },
        { label: "Cancel", kind: "plain", onClick: onClose },
      ]}
    >
      <p>
        Delete the tag <strong>{name}</strong> on the remote? The local tag stays, and nobody who has
        already fetched it is affected.
      </p>
    </Dialog>
  );
}

/** Check out a commit into detached HEAD, telling the developer it leaves the current branch (R1). */
function CheckoutCommitDialog({ git, commit, onClose }: { git: GitController; commit: string; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (busy || git.busy) return;
    setBusy(true);
    try {
      if (await git.checkoutCommit(commit)) onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      card
      title={`Check out ${commit.slice(0, 7)}?`}
      actions={[
        { label: "Check out commit", kind: "primary", onClick: () => void run() },
        { label: "Cancel", kind: "plain", onClick: onClose },
      ]}
    >
      <p>
        Checking out <strong>{commit.slice(0, 7)}</strong> leaves the current branch and detaches HEAD at
        that commit. Your commits are kept: switch back to a branch to continue on it.
      </p>
    </Dialog>
  );
}

/** Confirm before discarding one file's changes; nothing is thrown away without this (R4). */
function DiscardFileDialog({ git, path, onClose }: { git: GitController; path: string; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (busy || git.busy) return;
    setBusy(true);
    try {
      if (await git.discard(path)) onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      card
      title={`Discard changes in ${path}?`}
      actions={[
        { label: "Discard changes", kind: "danger", onClick: () => void run() },
        { label: "Cancel", kind: "plain", onClick: onClose },
      ]}
    >
      <p>
        Throw away the uncommitted changes in <strong>{path}</strong>? A tracked file goes back to its last
        commit, and a brand-new file is removed from disk. This cannot be undone.
      </p>
    </Dialog>
  );
}

/** Renders the open request. App mounts this once, and passes useGitDialogs().request down. */
export function GitDialogs({
  git,
  request,
  onClose,
}: {
  git: GitController;
  request: GitDialogRequest;
  onClose: () => void;
}) {
  // Every form's action runs through the one shared gate, so a double confirm cannot start a
  // second create, rename, delete, tag, checkout or discard (R15).
  const ops = useGitOperations(git);
  const gated = ops.git;
  switch (request.kind) {
    case "tag":
      return <TagDialog git={gated} commit={request.commit} onClose={onClose} />;
    case "delete-tag":
      return <DeleteTagDialog git={gated} name={request.name} onClose={onClose} />;
    case "push-tag":
      return <PushTagDialog git={gated} name={request.name} onClose={onClose} />;
    case "delete-remote-tag":
      return <DeleteRemoteTagDialog git={gated} name={request.name} onClose={onClose} />;
    case "create-branch":
      return (
        <CreateBranchDialog
          git={gated}
          startPoint={request.startPoint}
          label={request.label}
          defaultSwitch={request.switchTo ?? false}
          onClose={onClose}
        />
      );
    case "rename-branch":
      return <RenameBranchDialog git={gated} name={request.name} onClose={onClose} />;
    case "delete-branch":
      return <DeleteBranchDialog git={gated} name={request.name} onClose={onClose} />;
    case "checkout-commit":
      return <CheckoutCommitDialog git={gated} commit={request.commit} onClose={onClose} />;
    case "discard-file":
      return <DiscardFileDialog git={gated} path={request.path} onClose={onClose} />;
    default:
      return null;
  }
}
