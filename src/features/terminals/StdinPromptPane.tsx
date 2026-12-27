// One non-blocking side-pane form for the earliest pending opt-in stdin prompt (R11, R12, R13,
// A4). It shows the program's prompt and requesting terminal, chooses the control declared by
// the request, validates inline, and sends only when the user submits. It never steals focus
// from a user typing in a terminal.
import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import ZestButton from "jattac.libs.web.zest-button";
import ZestTextbox from "jattac.libs.web.zest-textbox";
import { SidePane } from "../apps/SidePane";
import { detectionOnFor, rememberDetectionChoice } from "./stdinDetectionPrefs";
import { effectivePromptControl, validateAnswer, type PendingStdinPrompt } from "./stdinPrompt";
import styles from "./StdinPromptPane.module.css";

export interface StdinPromptPaneProps {
  prompt: PendingStdinPrompt;
  /** The terminal that asked, from the window's already-loaded workspace data (R11). */
  terminalName: string;
  /** The workspace that holds that terminal, when known. */
  workspaceName?: string;
  /** Validate and write the answer; resolves to an inline error message or null when sent. */
  onSubmit: (promptId: string, answer: string) => Promise<string | null>;
  /** Cancel or dismiss without sending anything (R11). */
  onDismiss: (promptId: string) => void;
}

export function StdinPromptPane({
  prompt,
  terminalName,
  workspaceName,
  onSubmit,
  onDismiss,
}: StdinPromptPaneProps) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const hasDetectedChoices = prompt.inputType === "text" && prompt.detectedOptions.length > 0;
  const [detectionOn, setDetectionOn] = useState(() =>
    hasDetectedChoices ? detectionOnFor(prompt) : true,
  );
  const fieldId = useId();
  const errorId = `${fieldId}-error`;
  const switchLabelId = `${fieldId}-detect-label`;
  const busyRef = useRef(false);
  const aliveRef = useRef(true);
  const promptIdRef = useRef(prompt.id);
  promptIdRef.current = prompt.id;
  const resetPromptIdRef = useRef(prompt.id);

  // Switching prompts resets the form's input, error, busy and detection state (A3, R3).
  useEffect(() => {
    aliveRef.current = true;
    busyRef.current = false;
    setValue("");
    setError(null);
    setSending(false);
    setFocusWithin(false);
    if (resetPromptIdRef.current !== prompt.id) {
      resetPromptIdRef.current = prompt.id;
      setDetectionOn(
        prompt.inputType === "text" && prompt.detectedOptions.length > 0
          ? detectionOnFor(prompt)
          : true,
      );
    }
    return () => {
      aliveRef.current = false;
    };
  }, [prompt.id]);

  const control = effectivePromptControl(prompt, detectionOn);
  const showDetectionSwitch = control.detected;

  const change = (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setValue(e.target.value);
    if (error) setError(null);
  };

  const selectChange = (e: ChangeEvent<HTMLSelectElement>) => {
    setValue(e.target.value);
    if (error) setError(null);
  };

  const toggleDetection = () => {
    const next = !detectionOn;
    rememberDetectionChoice(prompt, next);
    setDetectionOn(next);
    setValue("");
    setError(null);
  };

  const submit = async () => {
    if (busyRef.current) return;
    const checked = validateAnswer(control.inputType, value, control.options);
    if (!checked.ok) {
      setError(checked.message ?? "Enter a valid answer.");
      return;
    }
    const id = prompt.id;
    busyRef.current = true;
    setSending(true);
    setError(null);
    let message: string | null = null;
    try {
      message = await onSubmit(id, value);
    } catch {
      // Only a generic message: the answer and backend detail never appear in errors (R16, A2).
      message = "Could not send the answer.";
    }
    busyRef.current = false;
    if (!aliveRef.current || promptIdRef.current !== id) return;
    setSending(false);
    if (message) setError(message);
  };

  const onFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit();
  };

  const describedBy = error ? errorId : undefined;
  const invalid = error ? true : undefined;

  let fieldControl;
  if (control.inputType === "select") {
    fieldControl = (
      <select
        id={fieldId}
        className={styles.select}
        aria-label="Answer"
        aria-invalid={invalid}
        aria-describedby={describedBy}
        value={value}
        onChange={selectChange}
      >
        <option value="">Choose an option</option>
        {control.options.map((option, index) => (
          <option key={`${index}-${option}`} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  } else {
    const type =
      control.inputType === "date" ? "date" : control.inputType === "number" ? "number" : "text";
    const placeholder =
      control.inputType === "number"
        ? "Enter a number"
        : control.inputType === "date"
          ? undefined
          : "Type your answer";
    fieldControl = (
      <ZestTextbox
        id={fieldId}
        className={styles.input}
        type={type}
        inputMode={control.inputType === "number" ? "decimal" : undefined}
        aria-label="Answer"
        aria-invalid={invalid}
        aria-describedby={describedBy}
        autoComplete="off"
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        zest={{ stretch: true, zSize: "sm" }}
        onChange={change}
      />
    );
  }

  return (
    <SidePane
      nonBlocking
      active={focusWithin}
      title="Input requested"
      closeLabel="Dismiss input prompt"
      onClose={() => onDismiss(prompt.id)}
    >
      <div
        className={styles.form}
        onFocus={() => setFocusWithin(true)}
        onBlur={(e) => {
          const next = e.relatedTarget as Node | null;
          if (!next || !e.currentTarget.contains(next)) setFocusWithin(false);
        }}
      >
        <p className={styles.origin}>
          Requested by <strong>{terminalName}</strong>
          {workspaceName ? ` in ${workspaceName}` : ""}
        </p>
        <p className={styles.question}>{prompt.prompt}</p>
        <form className={styles.fields} onSubmit={onFormSubmit} noValidate>
          <div className={styles.field}>
            <label className={styles.label} htmlFor={fieldId}>
              Answer
            </label>
            {fieldControl}
            {error && (
              <p id={errorId} className={styles.error} role="alert">
                {error}
              </p>
            )}
            {showDetectionSwitch && (
              <button
                type="button"
                role="switch"
                aria-checked={detectionOn}
                aria-labelledby={switchLabelId}
                className={styles.switch}
                onClick={toggleDetection}
              >
                <span className={styles.switchTrack} aria-hidden="true">
                  <span className={styles.switchThumb} />
                </span>
                <span id={switchLabelId} className={styles.switchLabel}>
                  Detect choices from prompt
                </span>
                <span className={styles.switchState} aria-hidden="true">
                  {detectionOn ? "On" : "Off"}
                </span>
              </button>
            )}
          </div>
          <div className={styles.actions}>
            <ZestButton
              type="submit"
              className={styles.submit}
              disabled={sending}
              zest={{ buttonStyle: "solid", visualOptions: { size: "sm" } }}
            >
              Submit
            </ZestButton>
            <ZestButton
              type="button"
              className={styles.cancel}
              onClick={() => onDismiss(prompt.id)}
              zest={{ buttonStyle: "text", visualOptions: { size: "sm" } }}
            >
              Cancel
            </ZestButton>
          </div>
        </form>
      </div>
    </SidePane>
  );
}
