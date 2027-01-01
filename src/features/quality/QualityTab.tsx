import { lazy, Suspense, useEffect, useRef, useState } from "react";
import ZestTabs from "jattac.libs.web.zest-tabs";
import { qualityApi, type Availability, type SortResult, type StarterResult } from "../../api/quality";
import { withTaskProgress } from "../../api/tasks";
import { api, errorText } from "../../api/tauri";
import { taskRegistry, type TaskHandle } from "../../shared/tasks/taskRegistry";
import { holdCheckRun } from "./checkRuns";
import { Overview } from "./Overview";
import { QualityControls } from "./QualityControls";
import { RulesEditor } from "./RulesEditor";
import { newRequestId } from "./requestId";
import styles from "./Quality.module.css";

// Loaded on the first visit: they bring the table and chart libraries.
const TrendsView = lazy(() => import("./TrendsView").then((m) => ({ default: m.TrendsView })));
const HistoryView = lazy(() => import("./HistoryView").then((m) => ({ default: m.HistoryView })));

type View = "check" | "trends" | "history" | "rules";

const VIEWS = [
  { value: "check", label: "Check" },
  { value: "trends", label: "Trends" },
  { value: "history", label: "History" },
  { value: "rules", label: "Rules" },
];

/** How the rule writing task ends for each answer; `notice` is what the tab says. */
function endWriting(task: TaskHandle, status: StarterResult["status"], notice: string | null) {
  if (status === "generated") task.done();
  else if (status === "skipped") task.done(notice ?? undefined);
  else if (status === "notNeeded") task.quiet();
  else if (status === "cancelled") task.cancelled();
  else task.failed(notice ?? "Workspace rules were not written.");
}

const STILL_UNSORTED =
  " These rules show No area yet; checks still run. Sorting is tried again the next time you open this tab.";

interface Props {
  workspaceId: string;
  workspaceName: string;
  /** False while another tab is on show; the content stays mounted. */
  active?: boolean;
}

/** A workspace's quality tab: the check, its report, its history and trends, and its rules. */
export function QualityTab({ workspaceId, workspaceName, active = true }: Props) {
  return (
    <section className={styles.tab} aria-label="Code quality" hidden={!active}>
      <Workspace key={workspaceId} workspaceId={workspaceId} workspaceName={workspaceName} active={active} />
    </section>
  );
}

function Workspace({ workspaceId, workspaceName, active }: Required<Props>) {
  const [view, setView] = useState<View>("check");
  // A view not yet visited is not mounted, so it reads nothing.
  const [visited, setVisited] = useState<ReadonlySet<View>>(() => new Set<View>(["check"]));
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [sorting, setSorting] = useState(false);
  const [asking, setAsking] = useState(false);
  const [sortNotice, setSortNotice] = useState<string | null>(null);
  const [saved, setSaved] = useState(0);
  const started = useRef(false);
  const mounted = useRef(true);
  const requestRef = useRef<string | null>(null);
  const taskRef = useRef<TaskHandle | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const id = requestRef.current;
      requestRef.current = null;
      if (id) void api.hakiriCancelGenerate(id).catch(() => {});
      // A closed tab leaves nothing shown as running, whether or not the cancel arrives.
      taskRef.current?.quiet();
    };
  }, []);

  // A check outlives this screen; its result is kept only while the tab is open (A4).
  useEffect(() => holdCheckRun(workspaceId), [workspaceId]);

  /**
   * Give the rules with no area one (R8). The core reports progress only when there is something to
   * ask, so with nothing to sort nothing is shown.
   */
  const sortRules = async () => {
    const id = newRequestId();
    requestRef.current = id;
    let task: TaskHandle | null = null;
    const begin = () => {
      if (task || !mounted.current) return;
      setSorting(true);
      task = taskRegistry.start({
        key: `sort:${workspaceId}`,
        label: "Sorting rules into areas",
        workspaceId,
        cancel: () => {
          task?.say("Stopping…");
          void api.hakiriCancelGenerate(id).catch(() => {});
        },
      });
      taskRef.current = task;
    };
    let result: SortResult;
    try {
      result = await withTaskProgress(id, begin, () => qualityApi.sortRules(workspaceId, id));
    } catch (e) {
      result = { status: "failed", message: errorText(e), sorted: 0 };
    }
    if (!mounted.current) return;
    requestRef.current = null;
    setSorting(false);
    if (result.sorted > 0) setSaved((n) => n + 1);
    const done = result.status === "sorted" || result.status === "notNeeded";
    const message = done ? null : `${result.message ?? "The rules were not sorted."}${STILL_UNSORTED}`;
    setSortNotice(message);
    // The handle is set inside a callback, which the compiler cannot follow.
    const started = task as TaskHandle | null;
    if (done) started?.done();
    else if (result.status === "cancelled") started?.cancelled();
    else started?.failed(message ?? "The rules were not sorted.");
  };

  // Once per open: can a check run here, are there rules to sort, and does the workspace still need
  // starting rules?
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      let found: Availability;
      try {
        found = await qualityApi.availability(workspaceId);
      } catch (e) {
        if (mounted.current) setProblem(errorText(e));
        return;
      }
      if (!mounted.current) return;
      setAvailability(found);
      // Run check is held from the same render until the starting rules take over, so it is never
      // offered while rules may be being sorted. Rules are sorted whether or not a check can run.
      setAsking(true);
      await sortRules();
      if (!mounted.current) return;
      setAsking(false);
      if (found.reason) return;
      const id = newRequestId();
      requestRef.current = id;
      setWriting(true);
      // Listing only: the call and when Run check is enabled do not depend on the task (R1).
      // Stop only asks the core to cancel; how the task ends comes from its answer, so a Stop that
      // arrives too late still shows the rules as written.
      const task = taskRegistry.start({
        key: `rules:${workspaceId}`,
        label: "Writing workspace rules",
        workspaceId,
        cancel: () => {
          task?.say("Stopping…");
          void api.hakiriCancelGenerate(id).catch(() => {});
        },
      });
      task?.say("Run check becomes available when this finishes.");
      taskRef.current = task;
      const fallback = " The check still runs on the other rules.";
      let message: string | null = null;
      let status: StarterResult["status"] = "failed";
      try {
        const result = await qualityApi.starterRules(workspaceId, id);
        status = result.status;
        if (result.status === "generated") {
          message = "Hakiri wrote rules for this workspace. Read or change them under Rules.";
        } else if (result.status !== "notNeeded") {
          message = `${result.message ?? "Workspace rules were not written."}${fallback}`;
        }
        if (mounted.current && result.saved) setSaved((n) => n + 1);
      } catch (e) {
        message = `${errorText(e)}${fallback}`;
      }
      if (!mounted.current) return;
      requestRef.current = null;
      if (task) endWriting(task, status, message);
      setNotice(message);
      setWriting(false);
    })();
  }, [workspaceId]);

  return (
    <div className={styles.body}>
      <ZestTabs
        id={`quality-${workspaceId}`}
        items={VIEWS}
        activeValue={view}
        onChange={(v) => {
          setView(v as View);
          setVisited((old) => (old.has(v as View) ? old : new Set(old).add(v as View)));
        }}
      />
      {writing && <p role="status">Preparing this workspace's rules…</p>}
      {notice && <p role="status">{notice}</p>}
      {sorting && <p role="status">Sorting your rules into areas…</p>}
      {sortNotice && <p role="status">{sortNotice}</p>}

      <div role="tabpanel" aria-label="Check" hidden={view !== "check"}>
        {/* Outside the availability check: saved history is there even when no check can run. */}
        <Overview workspaceId={workspaceId} active={active && view === "check"} />
        {problem && (
          <p className={styles.error} role="alert">
            {problem}
          </p>
        )}
        {!availability && !problem && <p role="status">Reading the workspace…</p>}
        {availability?.reason && <p role="status">{availability.reason}</p>}
        {availability && !availability.reason && (
          <QualityControls
            workspaceId={workspaceId}
            workspaceName={workspaceName}
            active={active && view === "check"}
            included={availability.included}
            waiting={writing || asking}
          />
        )}
      </div>
      <div role="tabpanel" aria-label="Trends" hidden={view !== "trends"}>
        {visited.has("trends") && (
          <Suspense fallback={<p role="status">Loading trends…</p>}>
            <TrendsView workspaceId={workspaceId} active={active && view === "trends"} />
          </Suspense>
        )}
      </div>
      <div role="tabpanel" aria-label="History" hidden={view !== "history"}>
        {visited.has("history") && (
          <Suspense fallback={<p role="status">Loading history…</p>}>
            <HistoryView workspaceId={workspaceId} workspaceName={workspaceName} active={active && view === "history"} />
          </Suspense>
        )}
      </div>
      <div role="tabpanel" aria-label="Rules" hidden={view !== "rules"}>
        <RulesEditor workspaceId={workspaceId} reloadKey={saved} />
      </div>
    </div>
  );
}
