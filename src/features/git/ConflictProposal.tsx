import { useEffect, useId, useRef, useState } from "react";
import type { AcceptResolution, GitProposal } from "../../state/git";
import styles from "./Git.module.css";

interface Props {
  /** The one proposal currently open for a conflicted file (R7). */
  proposal: GitProposal;
  busy: boolean;
  /** Write and stage the chosen text; never commits (R7). */
  onAccept: (text: string, force?: boolean) => Promise<AcceptResolution | null>;
  /** Close the panel without applying anything. */
  onReject: () => void;
  /** Stop the in-flight request but keep the panel open. */
  onCancel: () => void;
  /** Ask Hakiri again for this file after a failure (R7). */
  onRetry?: () => void;
  /** Send this likely-secret file anyway after the warning (SEC-1). */
  onSendAnyway?: () => void;
}

/**
 * The Hakiri conflict proposal for one file (R7, R13, R16).
 *
 * The whole proposed file is shown with Hakiri's one-line rationale. The text is read-only until
 * the developer chooses Edit, then Save keeps the change and Accept writes and stages exactly this
 * file. Nothing is written to the working tree until Accept, and nothing is committed at all. A file
 * that changed on disk since the proposal was generated is not applied until the developer confirms
 * again. A failed or empty reply keeps the conflict in place and offers to ask again or resolve by
 * hand. Every state is announced as text, and every control has a visible text name.
 */
export function ConflictProposal({ proposal, busy, onAccept, onReject, onCancel, onRetry, onSendAnyway }: Props) {
  const [text, setText] = useState(proposal.text ?? "");
  const [accepting, setAccepting] = useState(false);
  const [changed, setChanged] = useState(false);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const headingId = useId();
  const editorId = useId();
  const helpId = useId();
  const editor = useRef<HTMLTextAreaElement>(null);

  // A new proposal (a different file or a fresh attempt) starts from Hakiri's own text again.
  useEffect(() => {
    setText(proposal.text ?? "");
    setChanged(false);
    setFailed(false);
    setAccepting(false);
    setEditing(false);
    setSaved(false);
  }, [proposal.path, proposal.text]);

  // Choosing Edit puts the caret in the proposed text at once, so a keyboard user is not left
  // hunting for the box after the button closes.
  useEffect(() => {
    if (editing) editor.current?.focus();
  }, [editing]);

  const asking = proposal.status === "asking";
  const ready = proposal.status === "ready" && proposal.text !== null;
  const needsConfirmation = proposal.status === "needsConfirmation";

  const accept = async (force: boolean) => {
    if (accepting || busy) return;
    setAccepting(true);
    setFailed(false);
    try {
      const result = await onAccept(text, force);
      if (result?.status === "changed") setChanged(true);
      else if (result === null) setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setAccepting(false);
    }
  };

  return (
    <section className={styles.proposal} aria-labelledby={headingId} aria-busy={busy || accepting}>
      <h3 id={headingId} className={styles.proposalTitle}>
        Hakiri resolution for {proposal.path}
      </h3>

      {asking && (
        <div className={styles.proposalNotice} role="status">
          <p>Asking Hakiri for a proposed resolution for this file.</p>
          <div className={styles.proposalActions}>
            <button type="button" onClick={onCancel}>
              Cancel request
            </button>
          </div>
        </div>
      )}

      {ready && (
        <>
          {proposal.rationale && <p className={styles.proposalRationale}>{proposal.rationale}</p>}
          <p className={styles.proposalHint} role="status">
            Hakiri proposed a resolution for this file. Review it, then accept, edit or reject it.
          </p>
          <label className={styles.proposalLabel} htmlFor={editorId}>
            Proposed resolution
          </label>
          <textarea
            ref={editor}
            id={editorId}
            className={styles.proposalText}
            aria-label="Proposed resolution"
            aria-readonly={!editing}
            aria-describedby={helpId}
            rows={10}
            value={text}
            readOnly={!editing}
            disabled={accepting}
            onChange={(e) => setText(e.target.value)}
          />
          <p id={helpId} className={styles.proposalHint}>
            {editing
              ? "Change the proposed text, then save it before accepting."
              : "Choose Edit to change the proposed text before accepting it."}
          </p>
          {changed && (
            <p className={styles.proposalWarning} role="alert">
              This file changed on disk since the proposal was made. Review the text, then accept
              again to overwrite it.
            </p>
          )}
          {saved && (
            <p className={styles.proposalHint} role="status">
              Your edits are saved. Accept to write and stage this file.
            </p>
          )}
          {failed && (
            <p className={styles.proposalWarning} role="alert">
              Could not write and stage this file. The conflict is unchanged; check the Git message for
              details, then try again or resolve it by hand.
            </p>
          )}
          <div className={styles.proposalActions}>
            {editing ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setEditing(false);
                    setSaved(true);
                  }}
                  disabled={accepting}
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setText(proposal.text ?? "");
                    setEditing(false);
                    setSaved(false);
                  }}
                  disabled={accepting}
                >
                  Cancel edit
                </button>
              </>
            ) : (
              <>
                <button type="button" onClick={() => void accept(changed)} disabled={busy || accepting}>
                  {changed ? "Accept and overwrite" : "Accept and stage"}
                </button>
                <button type="button" onClick={() => setEditing(true)} disabled={busy || accepting}>
                  Edit
                </button>
                <button type="button" onClick={onReject} disabled={accepting}>
                  Reject
                </button>
              </>
            )}
          </div>
          <p className={styles.proposalHint}>
            Nothing is written until you accept. Accepting stages this one file and never commits;
            the conflict stays until you commit the resolution.
          </p>
        </>
      )}

      {needsConfirmation && (
        <div className={styles.proposalWarning} role="alert">
          <p>
            {proposal.message ?? "This file may contain secrets. Send it to Hakiri anyway?"}
          </p>
          <p className={styles.proposalHint}>
            Hakiri and its model would receive this file&apos;s contents. Nothing is sent until you
            choose Send anyway.
          </p>
          <div className={styles.proposalActions}>
            {onSendAnyway && (
              <button type="button" onClick={onSendAnyway}>
                Send anyway
              </button>
            )}
            <button type="button" onClick={onReject}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {!asking && !ready && !needsConfirmation && (
        <div className={styles.proposalNotice} role="alert">
          <p>
            {proposal.message ??
              "Hakiri did not return a resolution for this file. The conflict is still there."}
          </p>
          {proposal.nextSteps && <p className={styles.proposalHint}>{proposal.nextSteps}</p>}
          <div className={styles.proposalActions}>
            {onRetry && (
              <button type="button" onClick={onRetry}>
                Ask again
              </button>
            )}
            <button type="button" onClick={onReject}>
              Resolve by hand
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
