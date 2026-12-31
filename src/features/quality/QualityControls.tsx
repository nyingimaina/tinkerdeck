import { useEffect, useRef, useState, type ChangeEvent } from "react";
import ZestButton from "jattac.libs.web.zest-button";
import ZestTextbox from "jattac.libs.web.zest-textbox";
import { qualityApi, type CheckMode, type CheckResult } from "../../api/quality";
import { api, errorText } from "../../api/tauri";
import type { CommitInfo } from "../../state/git";
import { newRequestId } from "./requestId";
import styles from "./Quality.module.css";

/** How many recent commits the picker offers; an older one can be typed. */
export const RECENT_COMMITS = 50;

interface Props {
  workspaceId: string;
  /** What kinds of change a check includes. */
  included: string;
  /** True while the starting rules are being written, which holds Hakiri. */
  waiting: boolean;
}

const failure = (message: string, included: string): CheckResult => ({
  status: "failed",
  message,
  findings: [],
  counts: { high: 0, medium: 0, low: 0 },
  files: [],
  skippedBinary: [],
  secretFiles: [],
  truncated: false,
  included,
});

/** Choose what to check, run it, and read the findings (R1, R2). */
export function QualityControls({ workspaceId, included, waiting }: Props) {
  const [mode, setMode] = useState<CheckMode>("uncommitted");
  const [commit, setCommit] = useState("");
  const [commits, setCommits] = useState<CommitInfo[] | null>(null);
  const [commitsProblem, setCommitsProblem] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<CheckResult | null>(null);
  const requestRef = useRef<string | null>(null);
  const mounted = useRef(true);
  // The range the secret warning was about, so confirming never sends a different one.
  const screened = useRef<{ mode: CheckMode; commit: string | null }>({ mode: "uncommitted", commit: null });

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const id = requestRef.current;
      requestRef.current = null;
      if (id) void api.hakiriCancelGenerate(id).catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (mode !== "since") return;
    let current = true;
    setCommitsProblem(null);
    api.gitLog(workspaceId, RECENT_COMMITS).then(
      (list) => current && setCommits(list),
      (e) => current && setCommitsProblem(errorText(e)),
    );
    return () => {
      current = false;
    };
  }, [mode, workspaceId]);

  const send = async (range: { mode: CheckMode; commit: string | null }, acceptSecrets: boolean) => {
    const id = newRequestId();
    requestRef.current = id;
    screened.current = range;
    setRunning(true);
    setResult(null);
    let next: CheckResult;
    try {
      next = await qualityApi.runCheck(workspaceId, range.mode, range.commit, id, acceptSecrets);
    } catch (e) {
      next = failure(errorText(e), included);
    }
    if (!mounted.current || requestRef.current !== id) return;
    requestRef.current = null;
    setResult(next);
    setRunning(false);
  };

  const cancel = () => {
    const id = requestRef.current;
    if (id) void api.hakiriCancelGenerate(id).catch(() => {});
  };

  const needsCommit = mode === "since" && !commit.trim();

  return (
    <div className={styles.stack}>
      <fieldset className={styles.modes} disabled={running}>
        <legend>What to check</legend>
        <label className={styles.choice}>
          <input type="radio" name={`mode-${workspaceId}`} checked={mode === "uncommitted"} onChange={() => setMode("uncommitted")} />
          Uncommitted changes
        </label>
        <label className={styles.choice}>
          <input type="radio" name={`mode-${workspaceId}`} checked={mode === "since"} onChange={() => setMode("since")} />
          Changed since a commit I pick
        </label>
      </fieldset>

      {mode === "since" && (
        <div className={styles.grid}>
          <label className={styles.field}>
            <span>Recent commit</span>
            <select
              className={styles.select}
              disabled={running || !commits}
              value={commits?.some((c) => c.hash === commit) ? commit : ""}
              onChange={(e) => setCommit(e.target.value)}
            >
              <option value="">{commits ? "Choose a commit…" : "Loading commits…"}</option>
              {commits?.map((c) => (
                <option key={c.hash} value={c.hash}>
                  {c.short} {c.subject}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span>Or type a commit id or branch</span>
            <ZestTextbox
              aria-label="Commit id or branch"
              value={commit}
              maxLength={100}
              disabled={running}
              spellCheck={false}
              zest={{ stretch: true, zSize: "sm" }}
              onChange={(e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setCommit(e.target.value)}
            />
          </label>
        </div>
      )}
      {mode === "since" && commitsProblem && (
        <p className={styles.error} role="alert">
          {commitsProblem}
        </p>
      )}

      <p className={styles.hint}>{included} Only the changed lines are sent to Hakiri.</p>

      <div className={styles.actions}>
        <ZestButton
          type="button"
          disabled={running || waiting || needsCommit}
          onClick={() => void send({ mode, commit: mode === "since" ? commit.trim() : null }, false)}
        >
          Run check
        </ZestButton>
        {running && (
          <ZestButton type="button" zest={{ buttonStyle: "outline" }} onClick={cancel}>
            Cancel
          </ZestButton>
        )}
      </div>
      {needsCommit && <p className={styles.hint}>Pick a commit to run the check.</p>}
      {running && <p role="status">Checking the changes…</p>}

      {result?.status === "needsConfirmation" && (
        <div className={styles.warning} role="alert">
          <p>{result.message}</p>
          <ul className={styles.list} aria-label="Files that may hold secrets">
            {result.secretFiles.map((file) => (
              <li key={file}>{file}</li>
            ))}
          </ul>
          <div className={styles.actions}>
            <ZestButton type="button" onClick={() => void send(screened.current, true)}>
              Send anyway
            </ZestButton>
            <ZestButton type="button" zest={{ buttonStyle: "outline" }} onClick={() => setResult(null)}>
              Do not send
            </ZestButton>
          </div>
        </div>
      )}

      {result && result.status !== "needsConfirmation" && <Outcome result={result} />}
    </div>
  );
}

function Outcome({ result }: { result: CheckResult }) {
  const bad = result.status === "failed" || result.status === "notReady";
  const { high, medium, low } = result.counts;
  return (
    <section className={styles.stack} aria-label="Check result">
      {result.message && (
        <p className={bad ? styles.error : undefined} role={bad ? "alert" : "status"}>
          {bad ? `Check failed: ${result.message}` : result.message}
        </p>
      )}
      {result.status === "done" && (
        <>
          <p role="status">
            {result.findings.length === 0
              ? "No broken rules found in the changed lines."
              : `High ${high} · Medium ${medium} · Low ${low}`}
          </p>
          <ul className={styles.list} aria-label="Findings">
            {result.findings.map((f, index) => (
              <li key={`${f.file}:${f.line}:${f.ruleId}:${index}`} className={styles.card}>
                <span className={`${styles.badge} ${styles[f.severity]}`}>{f.severity}</span>
                <span className={styles.path}>
                  {f.file}:{f.line}
                </span>
                <span>{f.reason}</span>
                {f.ruleName && <span className={styles.hint}>Rule: {f.ruleName}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
      {result.files.length > 0 && (
        <details>
          <summary>Files checked ({result.files.length})</summary>
          <ul className={styles.list}>
            {result.files.map((file) => (
              <li key={file} className={styles.path}>
                {file}
              </li>
            ))}
          </ul>
        </details>
      )}
      {result.skippedBinary.length > 0 && (
        <p className={styles.hint}>Skipped binary files: {result.skippedBinary.join(", ")}</p>
      )}
    </section>
  );
}
