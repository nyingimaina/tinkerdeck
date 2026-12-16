import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import ZestTextbox from "jattac.libs.web.zest-textbox";
import { KNOWN_EXTENSIONS } from "../../state/fileKinds";
import { Dialog } from "../apps/Dialog";
import { validateExtension } from "./fileExtension";
import styles from "./FileExtensionPrompt.module.css";

export interface FileExtensionPromptProps {
  /** The untitled document's current title, e.g. "new 1". */
  title: string;
  /** Called with the normalised extension once the user confirms a valid one. */
  onConfirm: (extension: string) => void;
  /** Dismisses the prompt without saving and leaves the document untouched. */
  onCancel: () => void;
}

/**
 * The first-save prompt for an untitled document (R10, A1). It offers the known extensions from
 * the fileKinds table and accepts a custom one, checking the value before the OS save dialog is
 * ever opened. Blank, dotted, spaced or path-like extensions show an inline message instead.
 */
export function FileExtensionPrompt({ title, onConfirm, onCancel }: FileExtensionPromptProps) {
  const [extension, setExtension] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLLabelElement>(null);
  const focusInput = () => field.current?.querySelector("input")?.focus();

  useEffect(() => {
    setExtension("");
    setProblem(null);
    focusInput();
  }, [title]);

  const submit = () => {
    const checked = validateExtension(extension);
    if (!checked.ok) {
      setProblem(checked.message);
      focusInput();
      return;
    }
    setProblem(null);
    onConfirm(checked.extension);
  };

  const knownValue = KNOWN_EXTENSIONS.includes(extension.toLowerCase()) ? extension.toLowerCase() : "";

  return (
    <Dialog
      card
      title="File extension"
      actions={[
        { label: "Save", kind: "primary", onClick: submit },
        { label: "Cancel", kind: "plain", onClick: onCancel },
      ]}
    >
      <div className={styles.form}>
        <p className={styles.prompt}>
          Choose a file extension for <strong>{title}</strong> before saving.
        </p>
        <label ref={field} className={styles.field}>
          <span className={styles.label}>File extension</span>
          <ZestTextbox
            className={styles.input}
            aria-label="File extension"
            value={extension}
            placeholder="md"
            autoComplete="off"
            spellCheck={false}
            autoFocus
            zest={{ stretch: true, zSize: "sm" }}
            onChange={(e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
              setExtension(e.target.value);
              if (problem) setProblem(null);
            }}
            onKeyDown={(e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submit();
              }
            }}
          />
        </label>
        <label className={styles.field}>
          <span className={styles.label}>Known extensions</span>
          <select
            className={styles.select}
            aria-label="Known extensions"
            value={knownValue}
            onChange={(e) => {
              setExtension(e.target.value);
              if (problem) setProblem(null);
              focusInput();
            }}
          >
            <option value="">Choose a known extension…</option>
            {KNOWN_EXTENSIONS.map((ext) => (
              <option key={ext} value={ext}>
                .{ext}
              </option>
            ))}
          </select>
        </label>
        {problem ? (
          <p className={styles.error} role="alert">
            {problem}
          </p>
        ) : (
          <p className={styles.preview}>
            Save as <strong>{`${title}.${extension.trim().toLowerCase() || "…"}`}</strong>
          </p>
        )}
      </div>
    </Dialog>
  );
}
