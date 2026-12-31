import { useEffect, useRef, useState } from "react";
import ZestTabs from "jattac.libs.web.zest-tabs";
import { qualityApi, type Availability } from "../../api/quality";
import { api, errorText } from "../../api/tauri";
import { holdCheckRun } from "./checkRuns";
import { QualityControls } from "./QualityControls";
import { RulesEditor } from "./RulesEditor";
import { newRequestId } from "./requestId";
import styles from "./Quality.module.css";

type View = "check" | "rules";

const VIEWS = [
  { value: "check", label: "Check" },
  { value: "rules", label: "Rules" },
];

interface Props {
  workspaceId: string;
  workspaceName: string;
  /** False while another tab is on show; the content stays mounted. */
  active?: boolean;
}

/** A workspace's quality tab: the check, its report and its rules (R1-R10). */
export function QualityTab({ workspaceId, workspaceName, active = true }: Props) {
  return (
    <section className={styles.tab} aria-label="Code quality" hidden={!active}>
      <Workspace key={workspaceId} workspaceId={workspaceId} workspaceName={workspaceName} active={active} />
    </section>
  );
}

function Workspace({ workspaceId, workspaceName, active }: Required<Props>) {
  const [view, setView] = useState<View>("check");
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [saved, setSaved] = useState(0);
  const started = useRef(false);
  const mounted = useRef(true);
  const requestRef = useRef<string | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const id = requestRef.current;
      requestRef.current = null;
      if (id) void api.hakiriCancelGenerate(id).catch(() => {});
    };
  }, []);

  // A check outlives this screen; its result is kept only while the tab is open (A4).
  useEffect(() => holdCheckRun(workspaceId), [workspaceId]);

  // Once per open: can a check run here, and if so does the workspace still need starting rules?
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
      if (found.reason) return;
      const id = newRequestId();
      requestRef.current = id;
      setWriting(true);
      const fallback = " The check still runs on the global rules.";
      let message: string | null = null;
      try {
        const result = await qualityApi.starterRules(workspaceId, id);
        if (result.status === "generated") {
          message = "Hakiri wrote starting rules for this workspace. Read or change them under Rules.";
        } else if (result.status !== "notNeeded") {
          message = `${result.message ?? "Starting rules were not written."}${fallback}`;
        }
        if (mounted.current && result.status === "generated") setSaved((n) => n + 1);
      } catch (e) {
        message = `${errorText(e)}${fallback}`;
      }
      if (!mounted.current) return;
      requestRef.current = null;
      setNotice(message);
      setWriting(false);
    })();
  }, [workspaceId]);

  return (
    <div className={styles.body}>
      <ZestTabs id={`quality-${workspaceId}`} items={VIEWS} activeValue={view} onChange={(v) => setView(v as View)} />
      {writing && <p role="status">Preparing this workspace's rules…</p>}
      {notice && <p role="status">{notice}</p>}

      <div role="tabpanel" aria-label="Check" hidden={view !== "check"}>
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
            waiting={writing}
          />
        )}
      </div>
      <div role="tabpanel" aria-label="Rules" hidden={view !== "rules"}>
        <RulesEditor workspaceId={workspaceId} reloadKey={saved} />
      </div>
    </div>
  );
}
