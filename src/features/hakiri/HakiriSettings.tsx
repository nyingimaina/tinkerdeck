import { useEffect, useRef, useState } from "react";
import { api, errorText } from "../../api/tauri";
import { Dialog } from "../apps/Dialog";
import styles from "./HakiriSettings.module.css";

interface Props {
  /** Close the settings pane; the screen saves nothing on close. */
  onClose: () => void;
}

type Loaded =
  | { kind: "loading" }
  | { kind: "ready"; available: boolean }
  | { kind: "error"; message: string };

type Result =
  | { kind: "idle" }
  | { kind: "running" }
  | { kind: "saved"; message: string }
  | { kind: "error"; message: string };

type TestResult =
  | { kind: "idle" }
  | { kind: "running"; message: string }
  | { kind: "success"; message: string }
  | { kind: "failure"; message: string };

const MODEL_FIELD = "hakiri-commit-message-model";
const MODEL_HINT = "hakiri-commit-message-model-hint";

/**
 * The Hakiri settings screen (R3, R4). It reads the current commit-message model and availability
 * once when it opens (never a model listing), saves the typed model through the existing
 * `hakiri.commitMessage.model` setting, and offers a Test that starts Hakiri and checks the shown
 * model against the bounded listing it returns. Test never generates a commit message, commits,
 * changes files or saves anything, is disabled while a run is in flight, and each result replaces
 * the previous one.
 */
export function HakiriSettings({ onClose }: Props) {
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [savedModel, setSavedModel] = useState<string | null>(null);
  const [model, setModel] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveResult, setSaveResult] = useState<Result>({ kind: "idle" });
  const [testResult, setTestResult] = useState<TestResult>({ kind: "idle" });
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    api
      .hakiriStatus()
      .then((status) => {
        if (!mounted.current) return;
        setSavedModel(status.commitMessageModel ?? null);
        setModel(status.commitMessageModel ?? "");
        setLoaded({ kind: "ready", available: status.available });
      })
      .catch((e) => {
        if (!mounted.current) return;
        setLoaded({ kind: "error", message: `Could not check Hakiri. ${errorText(e)}` });
      });
    return () => {
      mounted.current = false;
    };
  }, []);

  const save = async () => {
    const trimmed = model.trim();
    const next = trimmed === "" ? null : trimmed;
    setSaving(true);
    setSaveResult({ kind: "idle" });
    try {
      await api.setHakiriCommitMessageModel(next);
      if (!mounted.current) return;
      setModel(trimmed);
      setSavedModel(next);
      setSaveResult({
        kind: "saved",
        message:
          next === null
            ? "Saved. Hakiri will use its own default model."
            : `Saved. Commit messages will use “${next}”.`,
      });
    } catch (e) {
      if (!mounted.current) return;
      setSaveResult({ kind: "error", message: `Could not save the model. ${errorText(e)}` });
    } finally {
      if (mounted.current) setSaving(false);
    }
  };

  const runTest = async () => {
    if (testResult.kind === "running") return;
    const shown = model.trim();
    setTestResult({ kind: "running", message: "Testing Hakiri…" });
    try {
      const listing = await api.hakiriModels();
      if (!mounted.current) return;
      if (!listing.listed) {
        setTestResult({
          kind: "failure",
          message:
            "Test failed: Hakiri could not be started or returned no usable models, so there are no models available. Check that Hakiri is installed and try again.",
        });
        return;
      }
      const tools = listing.tools ?? [];
      const installed = tools.filter((tool) => tool.found);
      if (installed.length === 0) {
        setTestResult({
          kind: "failure",
          message: "Test failed: Hakiri returned no installed tools, so there are no models available.",
        });
        return;
      }
      if (shown !== "") {
        const found = tools.some((tool) => tool.models.includes(shown));
        if (!found) {
          setTestResult({
            kind: "failure",
            message: `Test failed: the model “${shown}” was not found in the models Hakiri reported, so it could not be verified.`,
          });
          return;
        }
        setTestResult({
          kind: "success",
          message: `Test passed: Hakiri started and reported the model “${shown}”.`,
        });
        return;
      }
      setTestResult({
        kind: "success",
        message:
          "Test passed: Hakiri started and returned a usable model list. No specific model is selected, so Hakiri's default will be used.",
      });
    } catch (e) {
      if (!mounted.current) return;
      setTestResult({
        kind: "failure",
        message: `Test failed: Hakiri could not be started. ${errorText(e)}`,
      });
    }
  };

  const testing = testResult.kind === "running";

  return (
    <Dialog title="Hakiri settings" actions={[{ label: "Close", onClick: onClose }]}>
      <div className={styles.settings}>
        <p className={styles.intro}>
          Hakiri writes commit messages for the Git Changes drawer. You can choose which model it uses here.
        </p>

        {loaded.kind === "loading" && (
          <p className={styles.status} role="status">
            Checking Hakiri…
          </p>
        )}
        {loaded.kind === "error" && (
          <p className={styles.error} role="alert">
            {loaded.message}
          </p>
        )}
        {loaded.kind === "ready" && (
          <>
            <p className={styles.status} role="status">
              {loaded.available
                ? "Hakiri is available on this machine."
                : "Hakiri was not found on this machine. Install it, then reopen this screen."}
            </p>
            <p className={styles.current}>
              <span className={styles.currentLabel}>Model Hakiri uses now: </span>
              <span>{savedModel === null ? "No model chosen — Hakiri's default is used." : savedModel}</span>
            </p>
          </>
        )}

        <div className={styles.field}>
          <label htmlFor={MODEL_FIELD}>Commit-message model</label>
          <input
            id={MODEL_FIELD}
            className={styles.input}
            value={model}
            aria-describedby={MODEL_HINT}
            placeholder="Leave blank to use Hakiri's default model"
            disabled={loaded.kind === "loading"}
            onChange={(e) => setModel(e.target.value)}
          />
          <p id={MODEL_HINT} className={styles.hint}>
            Type the model Hakiri should use for commit messages, then press Save. Leave it blank to let Hakiri choose
            its own default model.
          </p>
        </div>

        <div className={styles.buttons}>
          <button type="button" className={styles.button} onClick={() => void save()} disabled={saving || loaded.kind === "loading"}>
            {saving ? "Saving…" : "Save"}
          </button>
          <button type="button" className={styles.button} onClick={() => void runTest()} disabled={testing || loaded.kind === "loading"}>
            {testing ? "Testing…" : "Test"}
          </button>
        </div>

        {saveResult.kind === "saved" && (
          <p className={styles.saved} role="status">
            {saveResult.message}
          </p>
        )}
        {saveResult.kind === "error" && (
          <p className={styles.error} role="alert">
            {saveResult.message} The previously saved model is still in effect.
          </p>
        )}

        {testResult.kind !== "idle" && (
          <p className={testResult.kind === "failure" ? styles.error : styles.status} role={testResult.kind === "failure" ? "alert" : "status"}>
            {testResult.message}
          </p>
        )}

        <p className={styles.hint}>
          Test starts Hakiri and checks its model list. It does not write a commit message, change your files or save
          any settings.
        </p>
      </div>
    </Dialog>
  );
}
