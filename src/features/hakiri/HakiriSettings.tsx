import { useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  errorText,
  pickExecutable,
  type HakiriStatus,
  type ModelListing,
} from "../../api/tauri";
import { trackTask } from "../../shared/tasks/trackTask";
import { Dialog } from "../apps/Dialog";
import { modelChoices, type ModelFallback } from "./modelChoices";
import { decodeSelection, encodeSelection, toolForModel } from "./modelSelection";
import { describeTool, filterGroups } from "./toolStatus";
import styles from "./HakiriSettings.module.css";

interface Props {
  /** Close the settings pane; the screen saves nothing on close. */
  onClose: () => void;
}

type StatusState =
  | { kind: "loading" }
  | {
      kind: "ready";
      available: boolean;
      executablePath: string | null;
      /** The executable the app resolved, saved or discovered (R6, A2). */
      resolvedPath: string | null;
      /** The version the resolved executable reported, or null when it could not be read (R6, A2). */
      version: string | null;
      /** True only when the reported version is older than 0.3.2 (A2). */
      versionOutdated: boolean;
      /** The note to show when the version is older or unreadable (A2). */
      versionNote: string | null;
    }
  | { kind: "error"; message: string };

type ListingState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; listing: ModelListing }
  | { kind: "failed"; message: string };

type Result = { kind: "idle" } | { kind: "saved"; message: string } | { kind: "error"; message: string };

type TestResult =
  | { kind: "idle" }
  | { kind: "running"; message: string }
  | { kind: "success"; message: string }
  | { kind: "failure"; message: string };

const MODEL_FIELD = "hakiri-commit-message-model";
const MODEL_HINT = "hakiri-commit-message-model-hint";
const TYPED_FIELD = "hakiri-typed-model";
const TYPED_HINT = "hakiri-typed-model-hint";

function fallbackText(reason: ModelFallback): string {
  switch (reason) {
    case "unavailable":
      return "Hakiri was not found, so its models cannot be listed.";
    case "failed":
      return "Hakiri could not list its models: the listing failed or timed out.";
    case "notListed":
      return "Hakiri did not return a usable model list.";
    case "noTools":
      return "Hakiri reported no installed tools, so there are no models to choose from.";
    case "noModels":
      return "Hakiri reported that the installed tools cannot list their models.";
  }
}

/** Both Hakiri calls go on the task list, so a slow one never looks like a hang (R6). */
const askStatus = () => trackTask({ label: "Checking Hakiri" }, () => api.hakiriStatus());
const askModels = (label: string) =>
  trackTask(
    { label },
    () => api.hakiriModels(),
    (report) => (report.listed ? null : fallbackText("notListed")),
  );

/**
 * The Hakiri settings screen (R3, R4, R5, R6, R7). It reads the saved model, availability and
 * executable location once when it opens and, when Hakiri is available, runs one bounded model
 * listing (never a timer, never more than one at a time). Known models are chosen from a dropdown
 * grouped by tool; a typed identifier is offered only when the app cannot enumerate the choices.
 * The executable location is picked with a file picker and can be cleared back to automatic
 * discovery. Test starts Hakiri and checks the shown model against the listing it returns. Test
 * never generates a commit message, commits, changes files or saves settings.
 */
export function HakiriSettingsBody() {
  const [status, setStatus] = useState<StatusState>({ kind: "loading" });
  const [listing, setListing] = useState<ListingState>({ kind: "idle" });
  const [savedModel, setSavedModel] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [savedTool, setSavedTool] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveResult, setSaveResult] = useState<Result>({ kind: "idle" });
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [locationBusy, setLocationBusy] = useState(false);
  const [locationResult, setLocationResult] = useState<Result>({ kind: "idle" });
  const [testResult, setTestResult] = useState<TestResult>({ kind: "idle" });
  const mounted = useRef(true);
  const started = useRef(false);

  const listModels = async () => {
    setListing({ kind: "loading" });
    try {
      const report = await askModels("Loading Hakiri models");
      if (!mounted.current) return;
      setListing({ kind: "ready", listing: report });
    } catch (e) {
      if (!mounted.current) return;
      setListing({ kind: "failed", message: errorText(e) });
    }
  };

  const reload = async () => {
    try {
      const next: HakiriStatus = await askStatus();
      if (!mounted.current) return;
      setStatus({
        kind: "ready",
        available: next.available,
        executablePath: next.executablePath ?? null,
        resolvedPath: next.resolvedPath ?? null,
        version: next.version ?? null,
        versionOutdated: next.versionOutdated ?? false,
        versionNote: next.versionNote ?? null,
      });
      setSavedPath(next.executablePath ?? null);
      setSavedModel(next.commitMessageModel ?? null);
      setSavedTool(next.commitMessageTool ?? null);
      setDraft(next.commitMessageModel ?? "");
      if (next.available) await listModels();
      else setListing({ kind: "idle" });
    } catch (e) {
      if (!mounted.current) return;
      setStatus({ kind: "error", message: `Could not check Hakiri. ${errorText(e)}` });
    }
  };

  useEffect(() => {
    mounted.current = true;
    if (!started.current) {
      started.current = true;
      void reload();
    }
    return () => {
      mounted.current = false;
    };
    // One status read and at most one listing per mount, even under StrictMode (A2).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveModel = async (next: string | null, tool: string | null) => {
    if (saving) return;
    setSaving(true);
    setSaveResult({ kind: "idle" });
    try {
      // The tool is saved with its model, so Hakiri is asked for the one that was picked.
      await api.setHakiriCommitMessageSelection(next === null ? null : tool, next);
      if (!mounted.current) return;
      setSavedModel(next);
      setSavedTool(next === null ? null : tool);
      setDraft(next ?? "");
      setSaveResult({
        kind: "saved",
        message:
          next === null
            ? "Saved. Hakiri will use its own default model."
            : `Saved. Commit messages will use "${next}".`,
      });
    } catch (e) {
      if (!mounted.current) return;
      setDraft(savedModel ?? "");
      setSaveResult({ kind: "error", message: `Could not save the model. ${errorText(e)}` });
    } finally {
      if (mounted.current) setSaving(false);
    }
  };

  const saveTyped = () => {
    const next = draft.trim();
    const only = choices.unlistable.length === 1 ? choices.unlistable[0].id : null;
    return saveModel(next === "" ? null : next, only);
  };

  const refreshAfterLocation = async (path: string | null) => {
    try {
      const next: HakiriStatus = await askStatus();
      if (!mounted.current) return;
      setStatus({
        kind: "ready",
        available: next.available,
        executablePath: path,
        resolvedPath: next.resolvedPath ?? null,
        version: next.version ?? null,
        versionOutdated: next.versionOutdated ?? false,
        versionNote: next.versionNote ?? null,
      });
      setSavedPath(path);
      if (next.available) await listModels();
      else setListing({ kind: "idle" });
    } catch (e) {
      if (!mounted.current) return;
      setStatus({ kind: "error", message: `Could not check Hakiri. ${errorText(e)}` });
    }
  };

  const commitLocation = async (next: string | null) => {
    setLocationResult({ kind: "idle" });
    try {
      await api.setHakiriExecutable(next);
      if (!mounted.current) return;
      setSavedPath(next);
      setLocationResult({
        kind: "saved",
        message:
          next === null
            ? "Saved. The app will use automatic discovery for Hakiri."
            : `Saved. The app will use "${next}".`,
      });
      await refreshAfterLocation(next);
    } catch (e) {
      if (!mounted.current) return;
      setLocationResult({
        kind: "error",
        message: `Could not save the Hakiri location. ${errorText(e)} The previous location is still in effect.`,
      });
    }
  };

  const browse = async () => {
    if (locationBusy) return;
    setLocationBusy(true);
    setLocationResult({ kind: "idle" });
    try {
      const chosen = await pickExecutable(savedPath ?? undefined);
      if (!mounted.current) return;
      // Cancelling the picker leaves the current choice (or automatic discovery) unchanged (R7).
      if (chosen !== null) await commitLocation(chosen);
    } catch (e) {
      if (!mounted.current) return;
      setLocationResult({ kind: "error", message: `Could not open the file picker. ${errorText(e)}` });
    } finally {
      if (mounted.current) setLocationBusy(false);
    }
  };

  const clearLocation = async () => {
    if (locationBusy || savedPath === null) return;
    setLocationBusy(true);
    try {
      await commitLocation(null);
    } finally {
      if (mounted.current) setLocationBusy(false);
    }
  };

  const runTest = async () => {
    if (testResult.kind === "running") return;
    const shown = draft.trim() !== (savedModel ?? "") ? draft.trim() : (savedModel ?? "");
    setTestResult({ kind: "running", message: "Testing Hakiri." });
    try {
      const report = await askModels("Testing Hakiri");
      if (!mounted.current) return;
      if (!report.listed) {
        setTestResult({
          kind: "failure",
          message:
            "Test failed: Hakiri could not be started or returned no usable models, so there are no models available. Check that Hakiri is installed and try again.",
        });
        return;
      }
      const tools = report.tools ?? [];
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
            message: `Test failed: the model "${shown}" was not found in the models Hakiri reported, so it could not be verified.`,
          });
          return;
        }
        setTestResult({
          kind: "success",
          message: `Test passed: Hakiri started and reported the model "${shown}".`,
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

  const available = status.kind === "ready" && status.available;
  const choices = useMemo(
    () =>
      modelChoices({
        available,
        listing: listing.kind === "ready" ? listing.listing : null,
        listingFailed: listing.kind === "failed",
        savedModel,
      }),
    [available, listing, savedModel],
  );

  const loadingModels = status.kind === "loading" || (available && (listing.kind === "loading" || listing.kind === "idle"));
  const explanation =
    status.kind === "error"
      ? "Hakiri's settings could not be read, so its models cannot be listed."
      : choices.fallback !== null
        ? fallbackText(choices.fallback)
        : null;
  const listable = choices.canList;
  const tools = listing.kind === "ready" ? (listing.listing.tools ?? []) : [];
  const currentTool = toolForModel(choices.groups, savedModel, savedTool);
  const shownGroups = filterGroups(choices.groups, filter, savedModel);
  const unlistableNames = choices.unlistable.map((tool) => tool.title).join(", ");
  const typedLabel =
    choices.unlistable.length === 1
      ? `Model identifier for ${choices.unlistable[0].title}`
      : "Model identifier for tools that cannot list models";
  const typedHint =
    choices.unlistable.length > 0
      ? `Hakiri reported that ${unlistableNames} cannot list models, so type the model identifier to use for it.`
      : "Type the model identifier Hakiri should use, then press Save.";

  const testing = testResult.kind === "running";
  const disabled = status.kind === "loading";

  return (
    <div className={styles.settings}>
        <p className={styles.intro}>
          Hakiri writes commit messages for the Git Changes drawer. You can choose which model it uses and where the
          Hakiri program is here.
        </p>

        {status.kind === "loading" && (
          <p className={styles.status} role="status">
            Checking Hakiri.
          </p>
        )}
        {status.kind === "error" && (
          <p className={styles.error} role="alert">
            {status.message}
          </p>
        )}
        {status.kind === "ready" && (
          <>
            <p className={styles.status} role="status">
              {status.available
                ? "Hakiri is available on this machine."
                : "Hakiri was not found on this machine. Install it, then reopen this screen."}
            </p>
            <p className={styles.current}>
              <span className={styles.currentLabel}>Model Hakiri uses now: </span>
              <span>
                {savedModel === null
                  ? "No model chosen - Hakiri's default is used."
                  : currentTool === null
                    ? savedModel
                    : `${savedModel} (${currentTool})`}
              </span>
            </p>
            {status.available && (
              <p className={styles.version} role="status">
                <span className={styles.currentLabel}>Hakiri in use: </span>
                <span className={styles.versionPath}>{status.resolvedPath ?? "Not resolved yet."}</span>
                {status.version !== null && (
                  <span className={status.versionOutdated ? styles.versionOld : styles.versionOk}>
                    {" "}
                    version {status.version}
                    {status.versionOutdated ? " (older than 0.3.2)" : ""}
                  </span>
                )}
              </p>
            )}
            {status.available && status.versionNote !== null && (
              <p
                className={status.versionOutdated ? styles.error : styles.hint}
                role={status.versionOutdated ? "alert" : undefined}
              >
                {status.versionNote}
              </p>
            )}
          </>
        )}

        {tools.length > 0 && (
          <ul className={styles.tools} aria-label="AI tools Hakiri found">
            {tools.map((tool) => (
              <li key={tool.id}>{describeTool(tool)}</li>
            ))}
          </ul>
        )}

        {loadingModels ? (
          <div className={styles.field}>
            <label htmlFor={MODEL_FIELD}>Commit-message model</label>
            <select id={MODEL_FIELD} className={styles.select} disabled>
              <option>Loading models.</option>
            </select>
            <p className={styles.hint} role="status">
              Loading the models Hakiri reports. The rest of this screen stays usable while they load.
            </p>
          </div>
        ) : explanation !== null ? (
          <div className={styles.field}>
            <label htmlFor={MODEL_FIELD}>Commit-message model</label>
            <div className={styles.typedRow}>
              <input
                id={MODEL_FIELD}
                className={styles.input}
                value={draft}
                aria-describedby={MODEL_HINT}
                placeholder="Model identifier"
                disabled={saving || disabled}
                onChange={(e) => setDraft(e.target.value)}
              />
              <button
                type="button"
                className={styles.button}
                onClick={() => void saveTyped()}
                disabled={saving || disabled}
              >
                {saving ? "Saving." : "Save"}
              </button>
            </div>
            <p id={MODEL_HINT} className={styles.hint}>
              {explanation} Type the model identifier to use. Leave it blank to use Hakiri's own default model.
            </p>
          </div>
        ) : listable ? (
          <div className={styles.field}>
            <label htmlFor={MODEL_FIELD}>Commit-message model</label>
            <input
              type="search"
              className={styles.input}
              aria-label="Filter models"
              placeholder="Filter models, for example: kimi"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            {filterGroups(choices.groups, filter, null).length === 0 && <p className={styles.hint}>No model matches.</p>}
            <select
              id={MODEL_FIELD}
              className={styles.select}
              value={encodeSelection(currentTool, savedModel)}
              aria-describedby={MODEL_HINT}
              disabled={saving}
              onChange={(e) => {
                const { tool, model } = decodeSelection(e.target.value);
                void saveModel(model, tool);
              }}
            >
              <option value="">Hakiri default</option>
              {shownGroups.map((group) => (
                <optgroup key={group.id} label={group.title}>
                  {group.models.map((model) => (
                    <option key={`${group.id}:${model}`} value={encodeSelection(group.id, model)}>
                      {model}
                    </option>
                  ))}
                </optgroup>
              ))}
              {choices.unreported !== null && (
                <option value={encodeSelection(currentTool, choices.unreported)}>{choices.unreported} (saved; not reported by Hakiri)</option>
              )}
            </select>
            <p id={MODEL_HINT} className={styles.hint}>
              Choose the model Hakiri should use for commit messages. Choose "Hakiri default" to let Hakiri choose.
            </p>

            {choices.unlistable.length > 0 && (
              <div className={styles.field}>
                <label htmlFor={TYPED_FIELD}>{typedLabel}</label>
                <div className={styles.typedRow}>
                  <input
                    id={TYPED_FIELD}
                    className={styles.input}
                    value={draft}
                    aria-describedby={TYPED_HINT}
                    placeholder="Model identifier"
                    disabled={saving}
                    onChange={(e) => setDraft(e.target.value)}
                  />
                  <button
                    type="button"
                    className={styles.button}
                    onClick={() => void saveTyped()}
                    disabled={saving}
                  >
                    {saving ? "Saving." : "Save"}
                  </button>
                </div>
                <p id={TYPED_HINT} className={styles.hint}>
                  {typedHint}
                </p>
              </div>
            )}
          </div>
        ) : null}

        <div className={styles.location}>
          <p className={styles.fieldLabel}>Hakiri location</p>
          <p className={`${styles.locationPath}${savedPath === null ? ` ${styles.locationPathAutomatic}` : ""}`}>
            {savedPath ?? "Automatic discovery"}
          </p>
          <div className={styles.buttons}>
            <button
              type="button"
              className={styles.button}
              onClick={() => void browse()}
              disabled={locationBusy || disabled}
            >
              {locationBusy ? "Opening." : "Browse"}
            </button>
            <button
              type="button"
              className={styles.button}
              onClick={() => void clearLocation()}
              disabled={locationBusy || disabled || savedPath === null}
            >
              Use automatic discovery
            </button>
          </div>
          <p className={styles.hint}>
            Choose the Hakiri program with the file picker, or leave it on automatic discovery so the app finds it for
            you.
          </p>
        </div>

        {locationResult.kind === "saved" && (
          <p className={styles.saved} role="status">
            {locationResult.message}
          </p>
        )}
        {locationResult.kind === "error" && (
          <p className={styles.error} role="alert">
            {locationResult.message}
          </p>
        )}

        <div className={styles.buttons}>
          <button type="button" className={styles.button} onClick={() => void runTest()} disabled={testing || disabled}>
            {testing ? "Testing." : "Test"}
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
          <p
            className={testResult.kind === "failure" ? styles.error : styles.status}
            role={testResult.kind === "failure" ? "alert" : "status"}
          >
            {testResult.message}
          </p>
        )}

        <p className={styles.hint}>
          Test starts Hakiri and checks its model list. It does not write a commit message, change your files or save
          any settings.
        </p>
      </div>
  );
}

/**
 * Dialog wrapper kept for existing component tests; the running app shows the body in the
 * Settings Git tab instead (R9).
 */
export function HakiriSettings({ onClose }: Props) {
  return (
    <Dialog title="Hakiri settings" actions={[{ label: "Close", onClick: onClose }]}>
      <HakiriSettingsBody />
    </Dialog>
  );
}
