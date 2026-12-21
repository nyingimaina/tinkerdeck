import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { api, attachTerminal } from "../../api/tauri";
import { isAppShortcut } from "../../shared/shortcuts";
import { isUp, type TermState } from "../../state/model";
import { terminalTheme } from "../../themes/terminal";
import type { Theme } from "../../themes/types";
import { ConsoleCompletion } from "./ConsoleCompletion";
import { TerminalContextMenu } from "./TerminalContextMenu";
import { useConsoleCompletion } from "./useConsoleCompletion";
import styles from "./TerminalHost.module.css";

interface Props {
  appId: string;
  terminalId: string;
  visible: boolean;
  state: TermState;
  theme: "light" | "dark";
  /** The colour theme in use; without one the plain dark/light colours are used. */
  palette?: Theme;
  /** The task's display name the window already holds, for a Console finish notification (R10, A1). */
  taskName?: string;
  /** The workspace display name the window already holds, for the same finish (R10, A1). */
  workspaceName?: string;
  onEdit: () => void;
  /** Existing session actions the terminal menu reuses like the tab strip (R2). */
  onStart?: () => void;
  onStop?: () => void;
  onRestart?: () => void;
  /**
   * Called once when this terminal first receives output after attaching (A3, R5). Never called
   * again for later chunks or after the terminal unmounts.
   */
  onFirstOutput?: () => void;
  /**
   * Called once when this terminal mounts showing its non-running status banner (stopped, exited or
   * failed), since it never emits output of its own (A3, R5).
   */
  onStatusBannerShown?: () => void;
  /**
   * Guarded optional bridge for an opt-in stdin prompt (R9, A1): Revision 3 will report when a
   * prompt for this terminal becomes pending or is answered or dismissed. Reporting it never
   * changes the shell's running state, placement or focus.
   */
  onPendingInputChange?: (pending: boolean) => void;
}

const DARK = { background: "#070b18", foreground: "#d7defa", cursor: "#38bdf8", selectionBackground: "#2a3a78" };
const LIGHT = { background: "#ffffff", foreground: "#1b2140", cursor: "#0b6bcb", selectionBackground: "#bcd3f7" };

/**
 * One xterm instance per terminal, created once and kept alive (hidden with CSS)
 * so scrollback and cursor state survive tab switches.
 */
export function TerminalHost({
  appId,
  terminalId,
  visible,
  state,
  theme,
  palette,
  taskName,
  workspaceName,
  onEdit,
  onStart,
  onStop,
  onRestart,
  onFirstOutput,
  onStatusBannerShown,
  onPendingInputChange,
}: Props) {
  const box = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const firstOutputRef = useRef(onFirstOutput);
  firstOutputRef.current = onFirstOutput;
  const statusBannerRef = useRef(onStatusBannerShown);
  statusBannerRef.current = onStatusBannerShown;
  const pendingInputRef = useRef(onPendingInputChange);
  pendingInputRef.current = onPendingInputChange;
  const reportedPendingInput = useRef(false);
  const reportedBanner = useRef(false);
  const termActions = useRef<{ copy: () => void; paste: () => void; clear: () => void; selectAll: () => void }>({
    copy: () => {},
    paste: () => {},
    clear: () => {},
    selectAll: () => {},
  });
  const up = isUp(state);
  const completion = useConsoleCompletion(
    terminalId,
    taskName !== undefined || workspaceName !== undefined
      ? { taskName: taskName ?? "", workspaceName: workspaceName ?? "" }
      : undefined
  );

  const doFit = () => {
    const el = box.current;
    const t = term.current;
    const f = fit.current;
    if (!el || !t || !f || !visibleRef.current || el.offsetParent === null) return; // never fit a hidden element
    try {
      f.fit();
      void api.resize(terminalId, t.cols, t.rows).catch(() => {});
    } catch {
      /* element not laid out yet */
    }
  };

  useEffect(() => {
    if (!box.current) return;
    reportedBanner.current = false;
    const t = new Terminal({
      fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, monospace',
      fontSize: 13,
      scrollback: 5000,
      cursorBlink: true,
      allowProposedApi: true,
      theme: palette ? terminalTheme(palette) : theme === "dark" ? DARK : LIGHT,
    });
    const f = new FitAddon();
    t.loadAddon(f);
    t.open(box.current);
    term.current = t;
    fit.current = f;

    const enc = new TextEncoder();
    const paste = () => navigator.clipboard.readText().then((s) => t.paste(s)).catch(() => {});
    const copy = () => {
      const sel = t.getSelection();
      if (sel) {
        void navigator.clipboard.writeText(sel);
        t.clearSelection();
      }
    };
    termActions.current = {
      copy,
      paste: () => void paste(),
      // Erase the viewport and home the cursor without clearing the scrollback buffer or
      // touching the PTY: xterm's clear()/reset() would drop the history the host keeps (R2).
      clear: () => t.write("\x1b[2J\x1b[H"),
      selectAll: () => t.selectAll(),
    };
    t.attachCustomKeyEventHandler((e) => {
      // app shortcuts belong to the app, not to the shell: let them bubble to the window (R4)
      if (e.type === "keydown" && isAppShortcut(e)) return false;
      // While the completion card is on screen, Tab and Shift+Tab move focus onto its close
      // control so a keyboard-only user can reach and use it; xterm would otherwise swallow Tab
      // and the control would be impossible to focus (R2). With no card, Tab still goes to the shell.
      if (e.type === "keydown" && e.key === "Tab" && !e.ctrlKey && !e.altKey && !e.metaKey) {
        const close = box.current
          ?.closest("[data-terminal]")
          ?.querySelector<HTMLButtonElement>("[data-console-completion] button");
        if (close) {
          e.preventDefault();
          close.focus();
          return false;
        }
      }
      if (e.type !== "keydown" || !e.ctrlKey) return true;
      const k = e.key.toLowerCase();
      if (k === "c") {
        if (e.shiftKey || t.hasSelection()) {
          copy();
          return false;
        }
        return true; // nothing selected: Ctrl+C goes to the program
      }
      if (k === "v") {
        void paste();
        return false;
      }
      return true;
    });
    t.onData((d) => void api.writeInput(terminalId, Array.from(enc.encode(d))).catch(() => {}));
    t.onBinary((d) => void api.writeInput(terminalId, Array.from(d, (c) => c.charCodeAt(0))).catch(() => {}));

    let live = true;
    let firstReported = false;
    void attachTerminal(appId, terminalId, (bytes) => {
      if (!live) return;
      t.write(bytes);
      if (!firstReported) {
        firstReported = true;
        firstOutputRef.current?.();
      }
    }).catch(() => {});

    // Shell-integration marks arrive through xterm's own OSC callbacks; no per-byte parsing (R6).
    const oscHandlers: { dispose: () => void }[] = [];
    const parser = (
      t as unknown as {
        parser?: {
          registerOscHandler?: (ident: number, cb: (data: string) => boolean) => { dispose: () => void };
        };
      }
    ).parser;
    if (parser?.registerOscHandler) {
      oscHandlers.push(parser.registerOscHandler(133, (data) => completion.onOsc(133, data)));
      oscHandlers.push(parser.registerOscHandler(633, (data) => completion.onOsc(633, data)));
    }

    let timer: number | undefined;
    const ro = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(doFit, 100);
    });
    ro.observe(box.current);
    requestAnimationFrame(doFit);

    return () => {
      live = false;
      window.clearTimeout(timer);
      ro.disconnect();
      for (const handler of oscHandlers) handler.dispose();
      t.dispose();
      term.current = null;
      fit.current = null;
      termActions.current = { copy: () => {}, paste: () => {}, clear: () => {}, selectAll: () => {} };
    };
    // created once per terminal id
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appId, terminalId]);

  useEffect(() => {
    if (term.current) term.current.options.theme = palette ? terminalTheme(palette) : theme === "dark" ? DARK : LIGHT;
  }, [theme, palette]);

  useEffect(() => {
    if (visible) {
      requestAnimationFrame(() => {
        doFit();
        term.current?.focus();
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  useEffect(() => {
    if (up || reportedBanner.current) return;
    reportedBanner.current = true;
    statusBannerRef.current?.();
  }, [up, appId, terminalId]);

  // A pending prompt belongs only to a running shell (R9, A1): once the terminal stops, exits or
  // fails, clear the mark through the guarded bridge so its icon shows the process status instead.
  useEffect(() => {
    if (!reportedPendingInput.current) return;
    if (state.kind === "running" || state.kind === "starting" || state.kind === "detached") return;
    reportedPendingInput.current = false;
    pendingInputRef.current?.(false);
  }, [state]);

  // Never leave a prompt mark behind when the host goes away (R9, A1).
  useEffect(
    () => () => {
      if (!reportedPendingInput.current) return;
      reportedPendingInput.current = false;
      pendingInputRef.current?.(false);
    },
    [],
  );

  return (
    <TerminalContextMenu
      state={state}
      readSelection={() => term.current?.hasSelection() ?? false}
      onCopy={() => termActions.current.copy()}
      onPaste={() => termActions.current.paste()}
      onSelectAll={() => termActions.current.selectAll()}
      onClear={() => termActions.current.clear()}
      onStart={onStart}
      onStop={onStop}
      onRestart={onRestart}
      onRestoreFocus={() => term.current?.focus()}
    >
      <div className={`${styles.host} ${visible ? "" : styles.hidden}`} data-terminal={terminalId}>
        <div ref={box} className={`${styles.term} ${up ? "" : styles.dim}`} />
        <ConsoleCompletion completion={completion.state} />
        {!up && (
          <div className={styles.banner} role="status">
            {state.kind === "exited" && <span>Process exited with code {state.code}. Press Start to run again.</span>}
            {state.kind === "failedToStart" && (
              <>
                <span>{state.reason}</span>
                <button onClick={onEdit}>Edit terminal</button>
              </>
            )}
            {state.kind === "stopped" && <span>Not running. Press Start to run it.</span>}
            {state.kind === "stopping" && <span>Stopping…</span>}
          </div>
        )}
      </div>
    </TerminalContextMenu>
  );
}
