import { lazy, Suspense, useCallback, useEffect, useState, type ChangeEvent } from "react";
import ZestButton from "jattac.libs.web.zest-button";
import ZestTextbox from "jattac.libs.web.zest-textbox";
import type { CheckMode, CheckResult } from "../../api/quality";
import { api, errorText } from "../../api/tauri";
import { stepText } from "../../shared/tasks/taskRegistry";
import { trackTask } from "../../shared/tasks/trackTask";
import type { CommitInfo } from "../../state/git";
import { PLAIN_CLICK } from "./chartStyle";
import { dismissResult, MODE_LABELS, startCheck, stopCheck, useCheckRun, type CheckRange } from "./checkRuns";
import type { Selection } from "./reportModel";
import styles from "./Quality.module.css";

// The chart library is only loaded once there is a finished check to draw (A2).
const QualityReport = lazy(() => import("./QualityReport").then((m) => ({ default: m.QualityReport })));
const FindingDetail = lazy(() => import("./FindingDetail").then((m) => ({ default: m.FindingDetail })));

/** How many recent commits the picker offers; an older one can be typed. */
export const RECENT_COMMITS = 50;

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

/** Choose what to check, run it, and read the report (R1, R2). Only the buttons start a check (R10). */
export function QualityControls({ workspaceId, included, waiting, workspaceName, active }: Props) {
  const run = useCheckRun(workspaceId);
  const { running, result, finished } = run;
  // A tab opened again shows what the run that is going, or just ended, was asked to check.
  const [mode, setMode] = useState<CheckMode>(run.range.mode);
  const [commit, setCommit] = useState(run.range.commit ?? "");
  const [commits, setCommits] = useState<CommitInfo[] | null>(null);
  const [commitsProblem, setCommitsProblem] = useState<string | null>(null);
  const [showEarlier, setShowEarlier] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);

  useEffect(() => {
    if (mode !== "since") return;
    let current = true;
    setCommitsProblem(null);
    trackTask({ key: `commits:${workspaceId}`, label: "Loading commits", workspaceId }, () =>
      api.gitLog(workspaceId, RECENT_COMMITS),
    ).then(
      (list) => current && setCommits(list),
      (e) => current && setCommitsProblem(errorText(e)),
    );
    return () => {
      current = false;
    };
  }, [mode, workspaceId]);

  const send = (range: CheckRange, acceptSecrets: boolean) => {
    setShowEarlier(false);
    setDetail(null);
    startCheck(workspaceId, range, acceptSecrets, included);
  };

  const needsCommit = mode === "since" && !commit.trim();
  const step = stepText(run.step);
  // Offered only once the latest run has ended without a report of its own.
  const earlier = !running && result?.status !== "done" && result?.status !== "needsConfirmation" ? finished : null;

  return (
    <div className={styles.stack}>
      <fieldset className={styles.modes} disabled={running}>
        <legend>What to check</legend>
        {(Object.keys(MODE_LABELS) as CheckMode[]).map((value) => (
          <label key={value} className={styles.choice}>
            <input type="radio" name={`mode-${workspaceId}`} checked={mode === value} onChange={() => setMode(value)} />
            {MODE_LABELS[value]}
          </label>
        ))}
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

      <p className={styles.hint}>
        {mode === "baseline"
          ? "Tracked files are sent whole, in batches. Binary files, lockfiles and generated or vendored folders are skipped."
          : `${included} Only the changed lines are sent to Hakiri.`}
      </p>

      <div className={styles.actions}>
        <ZestButton
          type="button"
          // The run is shown by the status line; the button's own checkmark would claim it had finished.
          zest={PLAIN_CLICK}
          disabled={running || waiting || needsCommit}
          onClick={() => send({ mode, commit: mode === "since" ? commit.trim() : null }, false)}
        >
          Run check
        </ZestButton>
        {running && (
          <ZestButton
            type="button"
            zest={{ buttonStyle: "outline", ...PLAIN_CLICK }}
            onClick={() => stopCheck(workspaceId)}
          >
            Stop
          </ZestButton>
        )}
      </div>
      {needsCommit && <p className={styles.hint}>Pick a commit to run the check.</p>}
      {running && (
        <p role="status">
          {run.range.mode === "baseline" ? "Checking the project…" : "Checking the changes…"}
          {step && ` ${step}`}
        </p>
      )}

      {result?.status === "needsConfirmation" && (
        <div className={styles.warning} role="alert">
          <p>{result.message}</p>
          <ul className={styles.list} aria-label="Files that may hold secrets">
            {result.secretFiles.map((file) => (
              <li key={file}>{file}</li>
            ))}
          </ul>
          <div className={styles.actions}>
            <ZestButton type="button" onClick={() => send(run.range, true)}>
              Send anyway
            </ZestButton>
            <ZestButton type="button" zest={{ buttonStyle: "outline" }} onClick={() => dismissResult(workspaceId)}>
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
      {/* A finished report states these itself. */}
      {result.status !== "done" && result.notes.length > 0 && (
        <ul className={styles.notes} aria-label="Not checked">
          {result.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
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
