import { useEffect, useId, useState } from "react";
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
 * The Hakiri conflict proposal for one file (R7).
 *
 * The whole proposed file is shown in an editable box with Hakiri's one-line rationale, and
 * nothing is written to the working tree until the developer accepts. A file that changed on disk
 * since the proposal was generated is not applied until the developer confirms again. A failed or
 * empty reply keeps the conflict in place and offers to ask again or resolve by hand.
 */
export function ConflictProposal({ proposal, busy, onAccept, onReject, onCancel, onRetry, onSendAnyway }: Props) {
  const [text, setText] = useState(proposal.text ?? "");
  const [accepting, setAccepting] = useState(false);
  const [changed, setChanged] = useState(false);
  const headingId = useId();
  const editorId = useId();

  // A new proposal (a different file or a fresh attempt) starts from Hakiri's own text again.
  useEffect(() => {
    setText(proposal.text ?? "");
    setChanged(false);
    setAccepting(false);
  }, [proposal.path, proposal.text]);

  const asking = proposal.status === "asking";
  const ready = proposal.status === "ready" && proposal.text !== null;
  const needsConfirmation = proposal.status === "needsConfirmation";

  const accept = async (force: boolean) => {
    if (accepting || busy) return;
    setAccepting(true);
    try {
      const result = await onAccept(text, force);
      if (result?.status === "changed") setChanged(true);
    } finally {
      setAccepting(false);
    }
  };

  return (
    <section className={styles.proposal} aria-labelledby={headingId}>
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
          <label className={styles.proposalLabel} htmlFor={editorId}>
            Proposed resolution
          </label>
          <textarea
            id={editorId}
            className={styles.proposalText}
            aria-label="Proposed resolution"
            rows={10}
            value={text}
            disabled={accepting}
            onChange={(e) => setText(e.target.value)}
          />
          {changed && (
            <p className={styles.proposalWarning} role="alert">
              This file changed on disk since the proposal was made. Review the text, then accept
              again to overwrite it.
            </p>
          )}
          <div className={styles.proposalActions}>
            <button type="button" onClick={() => void accept(changed)} disabled={busy || accepting}>
              {changed ? "Accept and overwrite" : "Accept and stage"}
            </button>
            <button type="button" onClick={onReject} disabled={accepting}>
              Reject
            </button>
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
