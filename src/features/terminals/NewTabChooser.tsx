import { useState } from "react";
import ZestButton from "jattac.libs.web.zest-button";
import type { ShellInfo } from "../../api/tauri";
import { MAX_NAME, newTerminal, type TerminalDef } from "../../state/model";
import { SidePane } from "../apps/SidePane";
import styles from "./NewTabChooser.module.css";

/** The tab kinds the new-tab chooser can open (R8, R9). */
export type NewTabKind = "terminal" | "editor" | "console" | "browser" | "git" | "quality";

export const NEW_TAB_KINDS: readonly { kind: NewTabKind; label: string; hint: string }[] = [
  { kind: "terminal", label: "Terminal", hint: "Open a new terminal in this workspace" },
  { kind: "editor", label: "Editor", hint: "Start a new unsaved text file" },
  { kind: "console", label: "Console", hint: "Show or open this workspace's Console" },
  { kind: "browser", label: "Browser", hint: "Show or open this workspace's Browser tab" },
  { kind: "git", label: "Git", hint: "Show or open this workspace's Git tab" },
];

/** Checks are listed apart from the tab kinds above: they judge code rather than open a tool (R1). */
export const CHECK_TAB_KIND = {
  kind: "quality",
  label: "Quality",
  hint: "Check this workspace's changed code",
} as const;

/**
 * A unique, valid terminal definition for a chosen installed shell (R9, A3).
 * The name is non-empty, at most MAX_NAME characters and unique among the workspace's terminals;
 * cwd "." makes the core start it in the workspace root.
 */
export function chooserTerminal(shell: Pick<ShellInfo, "id" | "name">, existing: readonly TerminalDef[]): TerminalDef {
  const raw = shellName(shell);
  const base = raw.slice(0, MAX_NAME).trim() || "Terminal";
  const taken = new Set(existing.map((t) => t.name.trim().toLowerCase()));
  let name = base;
  let n = 2;
  while (taken.has(name.toLowerCase())) {
    const suffix = ` ${n}`;
    name = `${base.slice(0, Math.max(1, MAX_NAME - suffix.length)).trim()}${suffix}`;
    n++;
  }
  return {
    ...newTerminal(),
    name,
    cwd: ".",
    command: "",
    shell: shell.id,
    executable: true,
  };
}

function shellName(shell: Pick<ShellInfo, "id" | "name">): string {
  return shell.name.trim() || shell.id.trim() || "Terminal";
}

export interface NewTabChooserProps {
  /** Installed shells detected by the core, reused from the window's one listShells load (R9). */
  shells: readonly ShellInfo[];
  /** The chosen tab kind; for Terminal, the shell the user picked. */
  onChoose: (kind: NewTabKind, shellId?: string) => void;
  /** Close the chooser (Close button or Escape); opens nothing. */
  onClose: () => void;
}

/**
 * The non-blocking side pane opened by double-clicking blank tab-strip space or Ctrl+T (R8).
 * It lists the tab kinds the workspace can open. Choosing Terminal first asks which installed
 * shell to open from the core's list, even when only one is installed (R9); cancelling or
 * dismissing the shell picker opens nothing.
 */
export function NewTabChooser({ shells, onChoose, onClose }: NewTabChooserProps) {
  const [step, setStep] = useState<"kinds" | "shells">("kinds");

  return (
    <SidePane nonBlocking title="New tab" onClose={onClose} closeLabel="Close new tab">
      <div className={styles.chooser}>
        {step === "kinds" ? (
          <>
            <p className={styles.prompt}>What would you like to open?</p>
            <div className={styles.options} role="group" aria-label="New tab options">
              {NEW_TAB_KINDS.map(({ kind, label, hint }, i) => (
                <ZestButton
                  key={kind}
                  type="button"
                  className={styles.choice}
                  title={hint}
                  autoFocus={i === 0}
                  zest={{ buttonStyle: "outline", visualOptions: { size: "sm", stretch: true } }}
                  onClick={() => {
                    if (kind === "terminal") setStep("shells");
                    else onChoose(kind);
                  }}
                >
                  {label}
                </ZestButton>
              ))}
            </div>
            <div className={styles.options} role="group" aria-label="Code checks">
              <ZestButton
                type="button"
                className={styles.choice}
                title={CHECK_TAB_KIND.hint}
                zest={{ buttonStyle: "outline", visualOptions: { size: "sm", stretch: true } }}
                onClick={() => onChoose(CHECK_TAB_KIND.kind)}
              >
                {CHECK_TAB_KIND.label}
              </ZestButton>
            </div>
          </>
        ) : (
          <>
            <p className={styles.prompt}>Which kind of terminal should open?</p>
            {shells.length === 0 ? (
              <p className={styles.note} role="status">
                No installed shells were found.
              </p>
            ) : (
              <div className={styles.options} role="group" aria-label="Installed shells">
                {shells.map((shell, i) => (
                  <ZestButton
                    key={shell.id}
                    type="button"
                    className={styles.choice}
                    title={shell.path}
                    autoFocus={i === 0}
                    zest={{ buttonStyle: "outline", visualOptions: { size: "sm", stretch: true } }}
                    onClick={() => onChoose("terminal", shell.id)}
                  >
                    {shell.name}
                  </ZestButton>
                ))}
              </div>
            )}
            <div className={styles.footer}>
              <ZestButton
                type="button"
                className={styles.cancel}
                zest={{ buttonStyle: "text", visualOptions: { size: "sm" }, semanticType: "cancel" }}
                onClick={onClose}
              >
                Cancel
              </ZestButton>
            </div>
          </>
        )}
      </div>
    </SidePane>
  );
}
