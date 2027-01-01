import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import ResponsiveTable from "jattac.libs.web.responsive-table";
import ZestButton from "jattac.libs.web.zest-button";
import { qualityApi, type HistoryEntry, type HistoryPage, type SavedReport as Saved } from "../../api/quality";
import { errorText } from "../../api/tauri";
import { trackTask } from "../../shared/tasks/trackTask";
import { PLAIN_CLICK } from "./chartStyle";
import { DetailPane, type Detail } from "./Outcome";
import { severityText } from "./reportModel";
import { checkLabels, checkType, ratingOf, SavedReport, savedTime } from "./SavedReport";
import { ReadProblem, useSavedRead } from "./useSavedRead";
import styles from "./Quality.module.css";

const COLUMNS = [
  { displayLabel: "Date and time", cellRenderer: (e: HistoryEntry) => savedTime(e.finishedAt) },
  { displayLabel: "Type", cellRenderer: checkType },
  { displayLabel: "Rating", cellRenderer: ratingOf },
  { displayLabel: "Findings", cellRenderer: (e: HistoryEntry) => severityText(e.counts) },
  { displayLabel: "Problems", cellRenderer: (e: HistoryEntry) => checkLabels(e).join(", ") || "None" },
];

/**
 * The table makes its rows focusable but gives Enter and Space nothing to do, so a focused row, or
 * card, is clicked for them (R4).
 */
function pressRow(event: KeyboardEvent<HTMLDivElement>) {
  const row = event.target;
  if (event.key !== "Enter" && event.key !== " ") return;
  if (!(row instanceof HTMLElement) || row === event.currentTarget || !row.matches("tr, div[tabindex]")) return;
  event.preventDefault();
  row.click();
}

interface Props {
  workspaceId: string;
  workspaceName: string;
  /** False while hidden; nothing is read then. */
  active: boolean;
}

/** The past checks of a workspace, newest first, a page at a time, each openable (R4). */
export function HistoryView({ workspaceId, workspaceName, active }: Props) {
  const [page, setPage] = useState(1);
  const [opened, setOpened] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const { data, problem, loading, retry } = useSavedRead<HistoryPage>({
    workspaceId,
    active,
    kind: "history-page",
    label: "Loading history",
    read: () => qualityApi.historyPage(workspaceId, page),
    arg: page,
  });

  // The row that was opened is gone from the screen meanwhile, so focus returns to the list.
  useEffect(() => {
    if (wasOpen.current && !opened) list.current?.focus();
    wasOpen.current = opened !== null;
  }, [opened]);

  if (opened) {
    return (
      <OpenedReport
        key={opened}
        workspaceId={workspaceId}
        workspaceName={workspaceName}
        entryId={opened}
        active={active}
        onBack={() => setOpened(null)}
      />
    );
  }

  return (
    <div className={styles.stack} ref={list} tabIndex={-1} aria-label="Past checks" role="group">
      {problem && <ReadProblem what="History could not be read" problem={problem} onRetry={retry} />}
      {loading && <p role="status">Loading history…</p>}
      {!problem && data && data.total === 0 && <p role="status">No check has been saved yet.</p>}
      {!problem && data && data.total > 0 && (
        <>
          <p className={styles.hint}>Newest first. Select a check to open its report.</p>
          <div className={styles.table} onKeyDown={pressRow}>
            <ResponsiveTable
              data={data.entries}
              columnDefinitions={COLUMNS}
              mobileBreakpoint={720}
              onRowClick={(entry: HistoryEntry) => setOpened(entry.id)}
            />
          </div>
        </>
      )}
      {!problem && data && data.pages > 1 && (
        <nav className={styles.actions} aria-label="History pages">
          <ZestButton
            type="button"
            zest={{ buttonStyle: "outline", ...PLAIN_CLICK }}
            disabled={data.page <= 1}
            onClick={() => setPage(data.page - 1)}
          >
            Newer
          </ZestButton>
          <span>
            Page {data.page} of {data.pages}
          </span>
          <ZestButton
            type="button"
            zest={{ buttonStyle: "outline", ...PLAIN_CLICK }}
            disabled={data.page >= data.pages}
            onClick={() => setPage(data.page + 1)}
          >
            Older
          </ZestButton>
        </nav>
      )}
    </div>
  );
}

interface OpenedProps extends Props {
  entryId: string;
  onBack: () => void;
}

/** One opened check. It is read once: a check finishing meanwhile never replaces it (R4). */
function OpenedReport({ workspaceId, workspaceName, entryId, active, onBack }: OpenedProps) {
  const [saved, setSaved] = useState<Saved | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [detail, setDetail] = useState<Detail | null>(null);
  const view = useRef<HTMLDivElement>(null);

  useEffect(() => view.current?.focus(), []);

  useEffect(() => {
    let current = true;
    setProblem(null);
    trackTask({ key: `history-report:${workspaceId}`, label: "Opening a saved check", workspaceId }, () =>
      qualityApi.historyReport(workspaceId, entryId),
    ).then(
      (next) => current && setSaved(next),
      (e) => current && setProblem(errorText(e)),
    );
    return () => {
      current = false;
    };
  }, [workspaceId, entryId, attempt]);

  return (
    <div className={styles.stack} ref={view} tabIndex={-1} role="group" aria-label="Opened check">
      <div className={styles.actions}>
        <ZestButton type="button" zest={{ buttonStyle: "outline", ...PLAIN_CLICK }} onClick={onBack}>
          Back to history
        </ZestButton>
      </div>
      {problem && (
        <ReadProblem what="This check could not be opened" problem={problem} onRetry={() => setAttempt((n) => n + 1)} />
      )}
      {!saved && !problem && <p role="status">Opening the check…</p>}
      {saved && <SavedReport saved={saved} workspaceName={workspaceName} onDetail={setDetail} />}
      <DetailPane detail={active ? detail : null} onClose={() => setDetail(null)} />
    </div>
  );
}
