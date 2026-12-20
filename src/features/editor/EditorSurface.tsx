import { lazy, Suspense, useEffect, useRef, useState, type MutableRefObject } from "react";
import type { Theme } from "../../themes/types";
import { explorerApi } from "../../api/explorer";
import { detectKind } from "../../state/fileKinds";
import { isBinaryPreview, previewKind } from "../../state/previews";
import { encodingLabel, eolLabel } from "../../state/editor";
import type { EditorController } from "../../state/useEditor";
import type { EditorCommandBridge } from "./CodeSurface";
import { problemCountLabel } from "./diagnosticMapping";
import { EditorContextMenu, type EditorMenuActions, type EditorMenuAvailability } from "./EditorContextMenu";
import styles from "./EditorSurface.module.css";

// The editor itself (CodeMirror and the language modules) is fetched only when a file is on screen.
const CodeSurface = lazy(() => import("./CodeSurface"));
// Rendered previews (markdown, html, svg, images, PDF) are likewise fetched only when asked for.
const PreviewPane = lazy(() => import("./PreviewPane"));

interface Props {
  editor: EditorController;
  theme: string;
  /** The colour theme in use (editor colours and syntax highlighting). */
  palette?: Theme;
  /** Keep the surface mounted but out of sight while a terminal tab is shown (A1). */
  hidden?: boolean;
  /**
   * Draw the Save/Save as/Raw/Preview toolbar (default). A workspace shows these actions in its
   * tab strip instead, so it turns this off and no second toolbar appears (R11).
   */
  showActions?: boolean;
  /** The Raw/Preview choice for the active file, when the strip owns it (R11). */
  mode?: "raw" | "preview";
  /** Tell the owner the Raw/Preview choice changed; supplying it makes the choice controlled (R11). */
  onModeChange?: (mode: "raw" | "preview") => void;
  /** Optional command handle shared with an owner, so it can trigger a check after its own saves. */
  commandsRef?: MutableRefObject<EditorCommandBridge | null>;
}

/**
 * The one editor surface (R1, R2, R5, A1): Save/Save as, the Raw/Preview toggle, the file's
 * error and the language/EOL/encoding bar. It never draws a tab list or an owner side pane, so
 * both the workspace main area and the global view can show the same mounted instance.
 */
export function EditorSurface({ editor, theme, palette, hidden = false, showActions = true, mode: controlledMode, onModeChange, commandsRef: sharedCommands }: Props) {
  const localCommands = useRef<EditorCommandBridge | null>(null);
  const commandsRef = sharedCommands ?? localCommands;
  const menuTarget = useRef<{ id: string | null; path: string | null }>({ id: null, path: null });
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [modes, setModes] = useState<Record<string, "raw" | "preview">>({});
  // A document whose search reveal has been applied stays in Raw until the user picks a mode, so
  // clearing the one-shot reveal (after the caret move) does not flip it back to Preview (A3).
  const [rawAfterReveal, setRawAfterReveal] = useState<Record<string, boolean>>({});
  const [problemCounts, setProblemCounts] = useState<Record<string, number>>({});
  const activeTab = editor.tabs.find((t) => t.id === editor.activeId) ?? null;
  const a = editor.active;
  const reloadRevision = a?.reloadRevision ?? 0;
  const kind = detectKind(activeTab?.title ?? "", a?.content);
  const problemOwnerId = editor.activeId;
  const activeProblemCount = problemOwnerId ? problemCounts[problemOwnerId] ?? 0 : 0;
  const saveTimers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const saveTarget = useRef({ id: editor.activeId, path: activeTab?.path ?? null, filename: kind.filename });
  saveTarget.current = { id: editor.activeId, path: activeTab?.path ?? null, filename: kind.filename };
  useEffect(() => {
    const timers = saveTimers.current;
    return () => {
      for (const handle of timers) clearTimeout(handle);
      timers.clear();
    };
  }, []);
  // Diagnostics are session data: a closed tab's count is dropped and the remaining tab's own count shows.
  useEffect(() => {
    const live = new Set(editor.tabs.map((t) => t.id));
    setProblemCounts((prev) => {
      const keys = Object.keys(prev);
      if (keys.every((id) => live.has(id))) return prev;
      const next: Record<string, number> = {};
      for (const id of keys) if (live.has(id)) next[id] = prev[id];
      return next;
    });
  }, [editor.tabs]);
  const pk = activeTab ? previewKind(activeTab.title) : null;
  const binary = !!activeTab && isBinaryPreview(activeTab.title);
  const reveal = editor.reveal && editor.reveal.id === editor.activeId ? editor.reveal : null;
  const revealNonce = reveal?.nonce;
  useEffect(() => {
    if (!reveal) return;
    const id = reveal.id;
    setRawAfterReveal((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
  }, [reveal, revealNonce]);
  const chosen = controlledMode ?? (activeTab ? (modes[activeTab.id] ?? "raw") : "raw");
  const pinnedRaw = !!(activeTab && rawAfterReveal[activeTab.id]);
  // A search hit must be visible on its line, so its reveal forces Raw for that selection (A3).
  // That pin outlives the one-shot reveal only while this surface owns the mode; when an owner
  // controls it (the workspace strip, R11), its choice must win once the reveal is applied, or
  // its Preview button could never leave Raw (REV-8).
  const mode = reveal || (pinnedRaw && controlledMode === undefined) ? "raw" : binary ? "preview" : pk && activeTab ? chosen : "raw";
  const setMode = (m: "raw" | "preview") => {
    if (activeTab && rawAfterReveal[activeTab.id]) {
      setRawAfterReveal((prev) => ({ ...prev, [activeTab.id]: false }));
    }
    if (onModeChange) onModeChange(m);
    else if (activeTab) setModes((prev) => ({ ...prev, [activeTab.id]: m }));
  };
  const preview =
    pk && activeTab ? (
      <Suspense fallback={<div className={styles.loading}>Loading preview…</div>}>
        <PreviewPane
          kind={pk}
          title={activeTab.title}
          path={activeTab.path}
          content={a?.content ?? ""}
          reloadRevision={reloadRevision}
        />
      </Suspense>
    ) : null;

  const readMenuAvailability = (): EditorMenuAvailability => {
    menuTarget.current = { id: editor.activeId, path: activeTab?.path ?? null };
    const commands = commandsRef.current;
    return {
      editable: !!commands,
      hasSelection: commands ? commands.hasSelection() : false,
      canSave: !!editor.activeId && !binary && !!a?.loaded && !a?.error,
      canSaveAs: !!editor.activeId && !binary && !!a?.loaded && !a?.error,
      path: activeTab?.path ?? null,
    };
  };

  const editingAction = (run: (id: string) => void) => {
    const id = menuTarget.current.id;
    if (id) run(id);
  };

  // A save is a logical event: once it completes, ask the editor to check that document again.
  // If the save changed its path or name, CodeSurface's props effect already runs the check, so
  // wait for the render and skip the duplicate (USR-003).
  const saveAndAnalyze = (id: string, save: (id: string) => Promise<boolean>, mayChangeTarget: boolean) => {
    const snapshot = `${saveTarget.current.id}\n${saveTarget.current.filename}\n${saveTarget.current.path ?? ""}`;
    commandsRef.current?.beginSave?.(id, mayChangeTarget);
    const saved = save(id);
    void Promise.resolve(saved).then(
      (ok) => {
        if (ok === false) {
          commandsRef.current?.abortSave?.(id);
          return;
        }
        const handle = setTimeout(() => {
          saveTimers.current.delete(handle);
          const now = saveTarget.current;
          if (now.id !== id) return;
          if (`${now.id}\n${now.filename}\n${now.path ?? ""}` !== snapshot) return;
          commandsRef.current?.analyze(id);
        }, 0);
        saveTimers.current.add(handle);
      },
      () => commandsRef.current?.abortSave?.(id),
    );
  };

  const reportProblemCount = (count: number) => {
    if (!problemOwnerId) return;
    setProblemCounts((prev) => (prev[problemOwnerId] === count ? prev : { ...prev, [problemOwnerId]: count }));
  };

  const menuActions: EditorMenuActions = {
    cut: () => editingAction((id) => void commandsRef.current?.cut(id)),
    copy: () => editingAction((id) => void commandsRef.current?.copy(id)),
    paste: () => editingAction((id) => void commandsRef.current?.paste(id)),
    selectAll: () => editingAction((id) => commandsRef.current?.selectAll(id)),
    save: () => {
      const id = menuTarget.current.id;
      if (id) saveAndAnalyze(id, editor.save, !menuTarget.current.path);
    },
    saveAs: () => {
      const id = menuTarget.current.id;
      if (id) saveAndAnalyze(id, editor.saveAs, true);
    },
    reveal: (path) => {
      void explorerApi.reveal(path).catch(() => {});
    },
  };

  const restoreMenuFocus = () => {
    if (commandsRef.current) commandsRef.current.focus();
    else surfaceRef.current?.focus();
  };

  return (
    <div className={styles.root} style={hidden ? { display: "none" } : undefined} data-hidden={hidden || undefined}>
      {showActions && (
        <div className={styles.actions} role="toolbar" aria-label="Editor actions">
          <button
            onClick={() => editor.activeId && saveAndAnalyze(editor.activeId, editor.save, !saveTarget.current.path)}
            disabled={!editor.activeId || binary}
            title="Save (Ctrl+S)"
          >
            Save
          </button>
          <button
            onClick={() => editor.activeId && saveAndAnalyze(editor.activeId, editor.saveAs, true)}
            disabled={!editor.activeId || binary}
            title="Save as (Ctrl+Shift+S)"
          >
            Save as…
          </button>
          {pk && !binary && (
            <div className={styles.modes} role="toolbar" aria-label="View">
              <button aria-pressed={mode === "raw"} onClick={() => setMode("raw")}>
                Raw
              </button>
              <button aria-pressed={mode === "preview"} onClick={() => setMode("preview")}>
                Preview
              </button>
            </div>
          )}
          <span className={styles.spacer} />
        </div>
      )}

      <EditorContextMenu
        readAvailability={readMenuAvailability}
        actions={menuActions}
        onRestoreFocus={restoreMenuFocus}
      >
        <div className={styles.surface} ref={surfaceRef} tabIndex={-1}>
          {a?.error ? (
            <div className={styles.empty}>
              <p>{a.error}</p>
              <div className={styles.emptyButtons}>
                <button onClick={() => editor.activeId && void editor.close(editor.activeId)}>Close this tab</button>
              </div>
            </div>
          ) : binary && editor.activeId ? (
            preview
          ) : editor.activeId && a?.loaded ? (
            <>
              <div style={{ display: mode === "preview" ? "none" : "block", height: "100%" }}>
                <Suspense fallback={<div className={styles.loading}>Loading editor…</div>}>
                  <CodeSurface
                    docId={editor.activeId}
                    value={a.content}
                    filename={kind.filename}
                    path={activeTab?.path ?? null}
                    dark={theme === "dark"}
                    palette={palette}
                    liveIds={editor.tabs.map((t) => t.id)}
                    onChange={editor.setContent}
                    onSave={() => (editor.activeId ? editor.save(editor.activeId) : Promise.resolve(false))}
                    reveal={reveal}
                    onRevealDone={() => reveal && editor.clearReveal(reveal.nonce)}
                    commandsRef={commandsRef}
                    onProblemCountChange={reportProblemCount}
                    reloadRevision={reloadRevision}
                  />
                </Suspense>
              </div>
              {mode === "preview" && preview}
            </>
          ) : (
            <div className={styles.loading}>Opening…</div>
          )}
        </div>
      </EditorContextMenu>

      <div className={styles.status}>
        <span>Unsaved changes are kept automatically.</span>
        <span className={styles.spacer} />
        {activeTab && (
          <>
            <span data-role="language">{kind.label}</span>
            <span>{eolLabel(activeTab.eol)}</span>
            <span>{encodingLabel(activeTab.encoding)}</span>
            <button
              type="button"
              className={styles.problemCount}
              aria-label={problemCountLabel(activeProblemCount)}
              title="Show or hide problems"
              onClick={() => commandsRef.current?.toggleLintPanel()}
            >
              {problemCountLabel(activeProblemCount)}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
