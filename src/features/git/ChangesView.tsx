import { useEffect, useState } from "react";
import { canCommit, statusWord, type FileChange } from "../../state/git";
import { useCommitMessageGenerate } from "./useCommitMessageGenerate";
import styles from "./Git.module.css";

interface Props {
  files: FileChange[] | null;
  busy: boolean;
  onCommit: (paths: string[], message: string) => Promise<boolean>;
  /** The repository root, already held by the drawer; null when none is known. */
  repoPath?: string | null;
  /** False while the drawer is kept mounted but hidden; a pending request is cancelled. */
  active?: boolean;
}

export function ChangesView({ files, busy, onCommit, repoPath = null, active = true }: Props) {
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const generate = useCommitMessageGenerate({ repoPath, active });

  // when the list changes, keep the user's picks that still exist and select new non-conflicting files
  useEffect(() => {
    if (!files) return;
    setSelected((cur) => {
      const known = new Set(cur);
      const still = files.filter((f) => known.has(f.path)).map((f) => f.path);
      return cur.length === 0 ? files.filter((f) => !f.conflict).map((f) => f.path) : still;
    });
  }, [files]);

  if (!files) return <p className={styles.muted}>Loading changes…</p>;
  if (files.length === 0) return <p className={styles.muted}>Nothing to commit. Your working folder is clean.</p>;

  const check = canCommit(selected, message, files);
  const allSelected = selected.length === files.length;
  const toggle = (p: string) => setSelected((s) => (s.includes(p) ? s.filter((x) => x !== p) : [...s, p]));

  // Only a ready outcome (a real proposed message) ever touches the box; every other outcome is a
  // notice beside it, so a failure never clears or corrupts text the developer already typed.
  const applyIfReady = (outcome: Awaited<ReturnType<typeof generate.run>>) => {
    if (outcome?.status === "ready" && outcome.text) setMessage(outcome.text);
  };

  return (
    <div className={styles.changes}>
      <label className={styles.selectAll}>
        <input
          type="checkbox"
          checked={allSelected}
          onChange={() => setSelected(allSelected ? [] : files.map((f) => f.path))}
        />
        {selected.length} of {files.length} selected
      </label>
      <ul className={styles.fileList}>
        {files.map((f) => (
          <li key={f.path}>
            <label>
              <input type="checkbox" checked={selected.includes(f.path)} onChange={() => toggle(f.path)} aria-label={f.path} />
              <span className={`${styles.badge} ${styles[`s${f.status}`] ?? ""}`} title={statusWord(f.status)}>
                {f.status}
              </span>
              <span className={styles.path}>{f.path}</span>
              {f.staged && <span className={styles.muted}> staged</span>}
            </label>
          </li>
        ))}
      </ul>
      <div className={styles.msgRow}>
        <textarea
          className={styles.msgBox}
          placeholder="Commit message"
          aria-label="Commit message"
          rows={3}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
        <button
          type="button"
          className={styles.generate}
          disabled={generate.pending}
          onClick={async () => applyIfReady(await generate.run(selected))}
        >
          Generate
        </button>
      </div>
      {generate.status === "needsConfirmation" && (
        <div className={styles.noticeConfirm} role="alert">
          {generate.message && <p className={styles.noticeText}>{generate.message}</p>}
          <ul className={styles.noticeFiles}>
            {generate.files.map((file) => (
              <li key={file}>{file}</li>
            ))}
          </ul>
          <div className={styles.noticeActions}>
            <button type="button" onClick={async () => applyIfReady(await generate.confirm())}>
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
          if (await onCommit(selected, message)) setMessage("");
        }}
      >
        Commit {selected.length} file{selected.length === 1 ? "" : "s"}
      </button>
    </div>
  );
}
