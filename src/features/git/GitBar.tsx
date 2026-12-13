import { useState } from "react";
import type { GitController } from "../../state/useGit";
import { BranchMenu } from "./BranchMenu";
import type { GitDialogRequest } from "./GitDialogs";
import styles from "./Git.module.css";

interface Props {
  git: GitController;
  /** Called with the chosen branch; the parent decides whether running terminals need a warning first. */
  onSwitch: (branch: string) => void;
  onOpenChanges: () => void;
  onOpenHistory: () => void;
  onOpenConsole: () => void;
  /** Opens the shared branch dialog host, so the branch pane's visible controls create, rename and delete (R2, R7). */
  onRequest?: (request: GitDialogRequest) => void;
  /** Manual refresh of everything now. */
  onRefresh?: () => void;
  /** When true the bar can start as a branch chip and expand the tools on demand (R5). */
  collapsible?: boolean;
  /** Start collapsed, only meaningful with `collapsible`. Existing callers stay expanded. */
  defaultCollapsed?: boolean;
  /** Controlled expanded state for the tool row; when set the component keeps no state of its own (R8). */
  open?: boolean;
  /** Called with the requested state when the chip is clicked, for controlled callers such as Reset layout. */
  onOpenChange?: (open: boolean) => void;
}

/** Branch pill, fetch/pull/push/sync and links to the changes, history and console. Hidden outside a repository. */
export function GitBar({ git, onSwitch, onOpenChanges, onOpenHistory, onOpenConsole, onRequest, onRefresh, collapsible = false, defaultCollapsed = false, open, onOpenChange }: Props) {
  const [menu, setMenu] = useState(false);
  const [ownTools, setOwnTools] = useState(() => !(collapsible && defaultCollapsed));
  const controlled = open !== undefined;
  const tools = controlled ? open : ownTools;
  const { info, busy, message } = git;
  if (!info) return null; // loading, or not a repository

  const setTools = (next: boolean) => {
    if (!controlled) setOwnTools(next);
    onOpenChange?.(next);
  };

  const onBranch = !!info.branch;
  const off = !!busy;

  return (
    <div className={styles.bar}>
      <div className={styles.row}>
        <div className={styles.pillWrap}>
          <button
            className={styles.pill}
            aria-label={`Switch branch, current ${info.branch ?? "none"}`}
            aria-expanded={menu}
            disabled={off}
            onClick={() => {
              setMenu((m) => !m);
              git.watchBranches(!menu);
              if (!menu) void git.loadBranches();
            }}
          >
            <span className={styles.pillIcon}>⎇</span>
            {`${info.branch ?? (info.detached ? `detached @ ${info.head ?? "?"}` : "no commits yet")}${info.dirty ? " ●" : ""}`}
          </button>
          {menu && (
            <BranchMenu
              branches={git.branches}
              head={info.detached ? info.head : null}
              onClose={() => {
                setMenu(false);
                git.watchBranches(false);
              }}
              onPick={(b) => {
                setMenu(false);
                git.watchBranches(false);
                onSwitch(b);
              }}
              onCreate={
                onRequest
                  ? (startPoint, label) => {
                      setMenu(false);
                      git.watchBranches(false);
                      onRequest({ kind: "create-branch", startPoint, label, switchTo: !onBranch });
                    }
                  : undefined
              }
              onRename={
                onRequest
                  ? (name) => {
                      setMenu(false);
                      git.watchBranches(false);
                      onRequest({ kind: "rename-branch", name });
                    }
                  : undefined
              }
              onDelete={
                onRequest
                  ? (name) => {
                      setMenu(false);
                      git.watchBranches(false);
                      onRequest({ kind: "delete-branch", name });
                    }
                  : undefined
              }
              onMerge={(name) => {
                setMenu(false);
                git.watchBranches(false);
                void git.merge(name);
              }}
            />
          )}
        </div>

        <span className={styles.counts} aria-label="Ahead and behind">
          {info.hasUpstream ? `↑${info.ahead} ↓${info.behind}` : "no upstream"}
        </span>

        {onRefresh && (
          <button onClick={onRefresh} aria-label="Refresh" title="Refresh now">
            ⟳
          </button>
        )}
        {collapsible && (
          <button
            className={styles.toolsToggle}
            onClick={() => setTools(!tools)}
            aria-expanded={tools}
            aria-label={tools ? "Hide git tools" : "Show git tools"}
            title={tools ? "Hide git tools" : "Show git tools"}
          >
            <span className={styles.chevron} aria-hidden="true">
              {tools ? "\u25b4" : "\u25be"}
            </span>
          </button>
        )}
        {tools && (
          <>
        <button onClick={() => void git.fetch()} disabled={off}>
          Fetch
        </button>
        <button onClick={() => void git.pull()} disabled={off || !onBranch || !info.hasUpstream} title="Fast-forward only">
          ↓ Pull
        </button>
        <button onClick={() => void git.push()} disabled={off || !onBranch}>
          ↑ Push
        </button>
        <button onClick={() => void git.sync()} disabled={off || !onBranch}>
          ⇅ Sync
        </button>
        <span className={styles.spacer} />
        <button onClick={onOpenChanges}>Changes{info.dirty ? " ●" : ""}</button>
        <button onClick={onOpenHistory}>History</button>
        <button onClick={onOpenConsole} title="Run git or anything else in a terminal">
          &gt;_ Console
        </button>
          </>
        )}
      </div>
      {busy && (
        <p className={styles.busy} role="status">
          {busy}…
        </p>
      )}
      {message && (
        <p className={`${styles.message} ${message.kind === "error" ? styles.error : styles.ok}`} role={message.kind === "error" ? "alert" : "status"}>
          <span className={styles.msgText}>{message.text}</span>
          <button onClick={git.dismiss} aria-label="Dismiss message">
            ✕
          </button>
        </p>
      )}
    </div>
  );
}
