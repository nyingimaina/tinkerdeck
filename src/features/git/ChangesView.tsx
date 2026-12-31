import { useEffect, useLayoutEffect, useState } from "react";
import ZestButton from "jattac.libs.web.zest-button";
import { canCommit, statusWord, type AcceptResolution, type FileChange, type GitProposal } from "../../state/git";
import { GitContextMenu, type GitMenuItem, type GitMenuTarget } from "./GitContextMenu";
import { copyText } from "../explorer/clipboard";
import type { GitDialogRequest } from "./GitDialogs";
import { useCommitMessageGenerate } from "./useCommitMessageGenerate";
import { useCommitDraft } from "./commitRuns";
import { ConflictProposal } from "./ConflictProposal";
import { decodeSelection, encodeSelection, toolForModel } from "../hakiri/modelSelection";
import styles from "./Git.module.css";

interface Props {
  files: FileChange[] | null;
  busy: boolean;
  onCommit: (paths: string[], message: string) => Promise<boolean>;
  /** The repository root, already held by the drawer; null when none is known. */
  repoPath?: string | null;
  /** The workspace the repository belongs to, named on the task strip (R14). */
  workspaceId?: string | null;
  /** Stage or unstage exactly one changed file (R4). */
  onStage?: (path: string) => void;
  onUnstage?: (path: string) => void;
  /** Opens the Discard confirmation for one changed file; Discard is never run without it (R4). */
  onRequest?: (request: GitDialogRequest) => void;
  /** Called only after a commit actually succeeds, so the shell closes and offers Sync (R2, R3). */
  onCommitted?: () => void;
  /** The open Hakiri proposal for one conflicted file, or null (R7). */
  proposal?: GitProposal | null;
  /** Ask Hakiri about exactly this conflicted file, on the developer's request only (R7). */
  onAskProposal?: (path: string, acceptSecrets?: boolean) => void;
  /** Close the proposal without applying it (R7). */
  onDismissProposal?: () => void;
  /** Stop the in-flight proposal request but keep the panel open (R7). */
  onCancelProposal?: () => void;
  /** Write and stage the accepted resolution; never commits (R7). */
  onAcceptProposal?: (text: string, force?: boolean) => Promise<AcceptResolution | null>;
}

const SUGGESTION_BUTTON = {
  buttonStyle: "outline" as const,
  busyOptions: { handleInternally: false },
  successOptions: { showCheckmark: false },
};

/** The picker value that switches to a typed identifier when Hakiri cannot offer a list (R10). */
const TYPED = "__typed__";

export function ChangesView({ files, busy, onCommit, repoPath = null, workspaceId = null, onStage, onUnstage, onRequest, onCommitted, proposal = null, onAskProposal, onDismissProposal, onCancelProposal, onAcceptProposal }: Props) {
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useCommitDraft(repoPath);
  const [typedMode, setTypedMode] = useState(false);
  const [draft, setDraft] = useState("");
  const generate = useCommitMessageGenerate({ repoPath, workspaceId });

  // Keep the typed identifier in step with the saved model without fighting the developer's typing.
  useEffect(() => {
    setDraft(generate.model ?? "");
  }, [generate.model]);

  // A suggestion fills a box nobody has typed in; otherwise it waits behind a button (A1). The run
  // outlives this view, so one that finished while the developer was elsewhere arrives here too (A4).
  // Filled before paint, so the button below never flashes for a suggestion the box takes itself.
  const { offer, boxAtStart, take } = generate;
  useLayoutEffect(() => {
    if (offer === null || (message !== "" && message !== boxAtStart)) return;
    setMessage(offer);
    take();
    // Only an arriving suggestion may fill the box, never a later edit of it.
  }, [offer]);

  // when the list changes, keep the user's picks that still exist and select new non-conflicting files
  useEffect(() => {
    if (!files) return;
    setSelected((cur) => {
      const known = new Set(cur);
      const still = files.filter((f) => known.has(f.path)).map((f) => f.path);
      return cur.length === 0 ? files.filter((f) => !f.conflict).map((f) => f.path) : still;
    });
  }, [files]);

  // A proposal whose file was resolved by hand (staged) or deleted while Hakiri was working is no
  // longer a conflicted file, so it is discarded rather than shown against a conflict that is gone
  // (R15). The file list is the app's one source of truth for conflicted rows, so the check uses it.
  // An asking proposal stays: its request is still running and is discarded when it returns.
  useEffect(() => {
    if (!proposal || !onDismissProposal || proposal.status === "asking" || files === null) return;
    if (!files.some((f) => f.path === proposal.path && f.conflict)) onDismissProposal();
  }, [proposal, files, onDismissProposal]);

  if (!files) return <p className={styles.muted}>Loading changes…</p>;
  if (files.length === 0) return <p className={styles.muted}>Nothing to commit. Your working folder is clean.</p>;

  const check = canCommit(selected, message, files);
  const allSelected = selected.length === files.length;
  const toggle = (p: string) => setSelected((s) => (s.includes(p) ? s.filter((x) => x !== p) : [...s, p]));
  // Never show a proposal for a file that is no longer conflicted (R15).
  const proposalShown =
    proposal !== null &&
    (proposal.status === "asking" || files.some((f) => f.path === proposal.path && f.conflict));

  // Each row answers its own right-click / menu key with the actions that apply to its state: an
  // unstaged file offers Stage, a staged file offers Unstage, and any non-conflicted file offers a
  // confirmed Discard. A conflicted file offers none of them (R4).
  const fileItems = (target: GitMenuTarget): GitMenuItem[] => {
    if (target.kind !== "file") return [];
    const file = files.find((f) => f.path === target.name);
    if (!file) return [];
    const copy: GitMenuItem = {
      id: "copy-path",
      label: "Copy path",
      onSelect: () => void copyText(file.path),
    };
    if (file.conflict) return [copy];
    const items: GitMenuItem[] = [];
    if (file.staged && onUnstage) {
      items.push({ id: "unstage", label: "Unstage", disabled: busy, onSelect: () => onUnstage(file.path) });
    }
    if (!file.staged && onStage) {
      items.push({ id: "stage", label: "Stage", disabled: busy, onSelect: () => onStage(file.path) });
    }
    if (onRequest) {
      items.push({
        id: "discard",
        label: "Discard",
        disabled: busy,
        onSelect: () => onRequest({ kind: "discard-file", path: file.path }),
      });
    }
    items.push(copy);
    return items;
  };

  // A saved model that Hakiri no longer reports also opens the typed input, so a removed model can
  // be replaced rather than shown as a broken option (R10).
  const currentModel = generate.model;
  const modelInList =
    currentModel === null || generate.models.some((tool) => tool.models.includes(currentModel));
  const showTyped =
    typedMode || (generate.modelsLoaded && (!generate.listed || !modelInList));
  const currentTool = toolForModel(generate.models, generate.model, generate.tool);
  const selectValue = showTyped ? TYPED : encodeSelection(currentTool, generate.model);

  const pickModel = (value: string) => {
    if (value === TYPED) {
      setTypedMode(true);
      setDraft(generate.model ?? "");
      return;
    }
    setTypedMode(false);
    const { tool, model } = decodeSelection(value);
    void generate.chooseSelection(tool, model);
  };
  const saveDraft = () => {
    const next = draft.trim();
    if (next === (generate.model ?? "")) return;
    // A typed identifier has no known tool, so it is saved and sent as the model alone (R5).
    void generate.chooseSelection(null, next === "" ? null : next);
  };

  return (
    <div className={styles.changes} aria-busy={busy}>
      <label className={styles.selectAll}>
        <input
          type="checkbox"
          checked={allSelected}
          onChange={() => setSelected(allSelected ? [] : files.map((f) => f.path))}
        />
        {selected.length} of {files.length} selected
      </label>
      <GitContextMenu label="Changed file actions" itemsFor={fileItems}>
        <ul className={styles.fileList}>
          {files.map((f) => (
            <li key={f.path} data-git-kind="file" data-git-name={f.path}>
              <label>
                <input
                  type="checkbox"
                  checked={selected.includes(f.path)}
                  onChange={() => toggle(f.path)}
                  aria-label={f.path}
                  data-git-kind="file"
                  data-git-name={f.path}
                />
                <span className={`${styles.badge} ${styles[`s${f.status}`] ?? ""}`} title={statusWord(f.status)}>
                  {f.status}
                </span>
                <span className={styles.path}>{f.path}</span>
                {f.conflict && <span className={styles.muted}> conflicted</span>}
                {f.staged && <span className={styles.muted}> staged</span>}
              </label>
              {f.conflict && onAskProposal && (
                <button
                  type="button"
                  className={styles.askHakiri}
                  aria-label={`Ask Hakiri about ${f.path}`}
                  disabled={busy || proposal?.status === "asking"}
                  onClick={() => onAskProposal(f.path)}
                >
                  Ask Hakiri
                </button>
              )}
            </li>
          ))}
        </ul>
      </GitContextMenu>
      {proposal && proposalShown && onAcceptProposal && onDismissProposal && (
        <ConflictProposal
          proposal={proposal}
          busy={busy}
          onAccept={onAcceptProposal}
          onReject={onDismissProposal}
          onCancel={onCancelProposal ?? onDismissProposal}
          onRetry={onAskProposal ? () => onAskProposal(proposal.path) : undefined}
          onSendAnyway={onAskProposal ? () => onAskProposal(proposal.path, true) : undefined}
        />
      )}
      <textarea
        className={styles.msgBox}
        placeholder="Commit message"
        aria-label="Commit message"
        rows={3}
        value={message}
        onChange={(e) => setMessage(e.target.value)}
      />
      {offer !== null && (
        <div className={styles.noticeActions}>
          <ZestButton
            type="button"
            className={styles.useSuggestion}
            zest={SUGGESTION_BUTTON}
            onClick={() => {
              setMessage(offer);
              take();
            }}
          >
            Use suggested message
          </ZestButton>
        </div>
      )}
      {generate.note && (
        <p className={styles.noticeText} role="note">
          {generate.note}
        </p>
      )}
      {generate.available === true && (
        <div className={styles.commitActions}>
          <div className={styles.modelPicker}>
            <select
              className={styles.modelSelect}
              aria-label="Hakiri model"
              value={selectValue}
              disabled={generate.savingModel}
              onChange={(e) => pickModel(e.target.value)}
            >
              <option value="">Hakiri default</option>
              {generate.models.map((tool) => (
                <optgroup key={tool.id} label={tool.title || tool.id}>
                  {tool.models.map((model) => (
                    <option key={`${tool.id}:${model}`} value={encodeSelection(tool.id, model)}>
                      {model}
                    </option>
                  ))}
                </optgroup>
              ))}
              <option value={TYPED}>Type a model…</option>
            </select>
            {showTyped && (
              <input
                className={styles.modelInput}
                aria-label="Model identifier"
                placeholder="Model identifier"
                value={draft}
                disabled={generate.savingModel}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={saveDraft}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    saveDraft();
                  }
                }}
              />
            )}
          </div>
          <button
            type="button"
            className={styles.generate}
            disabled={generate.pending || generate.savingModel}
            onClick={() => void generate.run(selected, message)}
          >
            {generate.pending ? "Generating…" : "Generate"}
          </button>
        </div>
      )}
      {generate.available === true && generate.modelError && (
        <p className={styles.modelError} role="alert">
          {generate.modelError}
        </p>
      )}
      {generate.status === "needsConfirmation" && (
        <div className={styles.noticeConfirm} role="alert">
          {generate.message && <p className={styles.noticeText}>{generate.message}</p>}
          <ul className={styles.noticeFiles}>
            {generate.files.map((file) => (
              <li key={file}>{file}</li>
            ))}
          </ul>
          <div className={styles.noticeActions}>
            <button type="button" onClick={() => void generate.confirm(message)}>
              Send anyway
            </button>
            <button type="button" onClick={() => generate.dismiss()}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {(generate.status === "notReady" || generate.status === "failed") && (
        <div className={styles.notice} role="alert">
          {generate.message && <p className={styles.noticeText}>{generate.message}</p>}
          {generate.nextSteps && <p className={styles.nextSteps}>{generate.nextSteps}</p>}
        </div>
      )}
      {generate.status === "noChanges" && generate.message && <p className={styles.muted}>{generate.message}</p>}
      {!check.ok && <p className={styles.muted}>{check.reason}</p>}
      <button
        className={styles.commit}
        disabled={!check.ok || busy}
        onClick={async () => {
          if (await onCommit(selected, message)) {
            setMessage("");
            generate.dismiss();
            onCommitted?.();
          }
        }}
      >
        Commit {selected.length} file{selected.length === 1 ? "" : "s"}
      </button>
    </div>
  );
}
