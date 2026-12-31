import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import ZestButton from "jattac.libs.web.zest-button";
import ZestTextbox from "jattac.libs.web.zest-textbox";
import { qualityApi, type CheckMode, type CheckResult } from "../../api/quality";
import { api, errorText } from "../../api/tauri";
import type { CommitInfo } from "../../state/git";
import { PLAIN_CLICK } from "./chartStyle";
import type { Selection } from "./reportModel";
import { newRequestId } from "./requestId";
import styles from "./Quality.module.css";

// The chart library is only loaded once there is a finished check to draw (A2).
const QualityReport = lazy(() => import("./QualityReport").then((m) => ({ default: m.QualityReport })));
const FindingDetail = lazy(() => import("./FindingDetail").then((m) => ({ default: m.FindingDetail })));

/** How many recent commits the picker offers; an older one can be typed. */
export const RECENT_COMMITS = 50;

const MODE_LABELS: Record<CheckMode, string> = {
  uncommitted: "Uncommitted changes",
  since: "Changed since a commit I pick",
};

/** The last check that finished, kept when a later one does not (R10). */
interface Finished {
  result: CheckResult;
  when: string;
}

interface Detail {
  result: CheckResult;
  selection: Selection;
}

interface Props {
  workspaceId: string;
  /** What kinds of change a check includes. */
  included: string;
  /** True while the starting rules are being written, which holds Hakiri. */
  waiting: boolean;
  workspaceName: string;
  /** False while this view is hidden, so no detail pane is left over another. */
  active: boolean;
}

const failure = (message: string, included: string): CheckResult => ({
  status: "failed",
  message,
  findings: [],
  counts: { high: 0, medium: 0, low: 0 },
  verdict: null,
  fileCounts: [],
  files: [],
  skippedBinary: [],
  secretFiles: [],
  truncated: false,
  included,
});

/** Choose what to check, run it, and read the report (R1, R2). Only the buttons start a check (R10). */
export function QualityControls({ workspaceId, included, waiting, workspaceName, active }: Props) {
  const [mode, setMode] = useState<CheckMode>("uncommitted");
  const [commit, setCommit] = useState("");
  const [commits, setCommits] = useState<CommitInfo[] | null>(null);
  const [commitsProblem, setCommitsProblem] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [finished, setFinished] = useState<Finished | null>(null);
  const [showEarlier, setShowEarlier] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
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
    // A double click arrives before the button is drawn disabled.
    if (requestRef.current !== null) return;
    const id = newRequestId();
    requestRef.current = id;
    screened.current = range;
    setRunning(true);
    setResult(null);
    setShowEarlier(false);
    setDetail(null);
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
    if (next.status === "done") {
      const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      setFinished({ result: next, when: `${MODE_LABELS[range.mode]}, ${time}` });
    }
  };

  const cancel = () => {
    const id = requestRef.current;
    if (id) void api.hakiriCancelGenerate(id).catch(() => {});
  };

  const needsCommit = mode === "since" && !commit.trim();
  // Offered only once the latest run has ended without a report of its own.
  const earlier = !running && result?.status !== "done" && result?.status !== "needsConfirmation" ? finished : null;

  return (
    <div className={styles.stack}>
      <fieldset className={styles.modes} disabled={running}>
        <legend>What to check</legend>
        <label className={styles.choice}>
          <input type="radio" name={`mode-${workspaceId}`} checked={mode === "uncommitted"} onChange={() => setMode("uncommitted")} />
          {MODE_LABELS.uncommitted}
        </label>
        <label className={styles.choice}>
          <input type="radio" name={`mode-${workspaceId}`} checked={mode === "since"} onChange={() => setMode("since")} />
          {MODE_LABELS.since}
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
          // The run is shown by the status line; the button's own checkmark would claim it had finished.
          zest={PLAIN_CLICK}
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

      {result && result.status !== "needsConfirmation" && (
        <Outcome result={result} workspaceName={workspaceName} onDetail={setDetail} />
      )}

      {earlier && (
        <>
          <div className={styles.actions}>
            <ZestButton
              type="button"
              zest={{ buttonStyle: "outline", ...PLAIN_CLICK }}
              aria-expanded={showEarlier}
              onClick={() => {
                setShowEarlier((shown) => !shown);
                setDetail(null);
              }}
            >
              {showEarlier ? "Hide" : "Show"} earlier result ({earlier.when})
            </ZestButton>
          </div>
          {showEarlier && (
            <section className={styles.stack} aria-label="Earlier result">
              <p className={styles.hint}>Earlier result from {earlier.when}, not the latest run.</p>
              <Outcome result={earlier.result} workspaceName={workspaceName} onDetail={setDetail} />
            </section>
          )}
        </>
      )}

      {active && detail && (
        <Suspense fallback={null}>
          <FindingDetail result={detail.result} selection={detail.selection} onClose={() => setDetail(null)} />
        </Suspense>
      )}
    </div>
  );
}

interface OutcomeProps {
  result: CheckResult;
  workspaceName: string;
  onDetail: (detail: Detail) => void;
}

function Outcome({ result, workspaceName, onDetail }: OutcomeProps) {
  const bad = result.status === "failed" || result.status === "notReady";
  const select = useCallback((selection: Selection) => onDetail({ result, selection }), [result, onDetail]);
  return (
    <section className={styles.stack} aria-label="Check result">
      {/* A done result's message only says it was truncated, which the banner states, and the banner comes first. */}
      {result.message && result.status !== "done" && (
        <p className={bad ? styles.error : undefined} role={bad ? "alert" : "status"}>
          {bad ? `Check failed: ${result.message}` : result.message}
        </p>
      )}
      {result.status === "done" && (
        <Suspense fallback={<p role="status">Drawing the report…</p>}>
          <QualityReport result={result} workspaceName={workspaceName} onSelect={select} />
        </Suspense>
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
