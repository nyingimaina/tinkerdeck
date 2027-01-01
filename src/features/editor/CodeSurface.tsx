// The CodeMirror surface. This file is only ever loaded through React.lazy (see EditorStage), so the
// editor and its language modules cost nothing until a file is opened (BRS 7.14).
import { useEffect, useLayoutEffect, useRef, type MutableRefObject } from "react";
import { Compartment, EditorState, StateEffect, StateField, type Text } from "@codemirror/state";
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import {
  bracketMatching,
  defaultHighlightStyle,
  foldGutter,
  foldKeymap,
  indentOnInput,
  LanguageDescription,
  syntaxHighlighting,
} from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { closeLintPanel, diagnosticCount, lintGutter, openLintPanel, setDiagnostics } from "@codemirror/lint";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { oneDark } from "@codemirror/theme-one-dark";
import { diagnosticsApi, type AnalyzerDiagnostic } from "../../api/diagnostics";
import { taskRegistry } from "../../shared/tasks/taskRegistry";
import { trackTask } from "../../shared/tasks/trackTask";
import type { Theme } from "../../themes/types";
import { copyText } from "../explorer/clipboard";
import { createAnalyzerTracker, analyzerForFile } from "./analyzerTrigger";
import { editorExtension } from "./cmTheme";
import { mapAnalyzerDiagnostics } from "./diagnosticMapping";
import { clampLine, type EditorReveal } from "./reveal";
import { syntaxDiagnostics } from "./syntaxDiagnostics";

const setAnalyzerDiagnostics = StateEffect.define<readonly AnalyzerDiagnostic[]>();

const analyzerDiagnostics = StateField.define<readonly AnalyzerDiagnostic[]>({
  create: () => [],
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setAnalyzerDiagnostics)) return effect.value;
    return value;
  },
});

function toggleLintPanel(view: EditorView): boolean {
  if (closeLintPanel(view)) return true;
  return openLintPanel(view);
}

/**
 * The editing commands the editor context menu drives on the mounted CodeMirror document (A1,
 * R2). They act on whatever document the one CodeSurface currently shows, without changing tabs.
 */
export interface EditorCommandBridge {
  cut: (docId?: string) => Promise<void>;
  copy: (docId?: string) => Promise<void>;
  paste: (docId?: string) => Promise<void>;
  selectAll: (docId?: string) => void;
  focus: () => void;
  hasSelection: (docId?: string) => boolean;
  analyze: (docId?: string) => void;
  beginSave?: (docId: string, mayChangeTarget?: boolean) => void;
  abortSave?: (docId: string) => void;
  toggleLintPanel: () => void;
}

interface PendingSave {
  before: string;
  mayChangeTarget: boolean;
  completed: boolean;
  handled: boolean;
  handledAt: string | null;
  timer: ReturnType<typeof setTimeout> | null;
}

interface Props {
  docId: string;
  value: string;
  filename: string;
  path?: string | null;
  dark: boolean;
  /** The colour theme in use (editor colours and syntax highlighting). Without one the plain dark/light look is used. */
  palette?: Theme;
  /** Ids still open, so the saved view state of closed ones can be dropped. */
  liveIds: string[];
  onChange: (id: string, text: string) => void;
  onSave: () => Promise<unknown> | void;
  /** A one-shot request to put the caret on a line and scroll it into view (R2, A3). */
  reveal?: EditorReveal | null;
  /** Called after the reveal was applied, so it is never applied twice. */
  onRevealDone?: () => void;
  /** Receives the CodeMirror command handle while this surface is mounted (A1, R2). */
  commandsRef?: MutableRefObject<EditorCommandBridge | null>;
  onProblemCountChange?: (count: number) => void;
  /** Bumped when this document's clean disk contents were reloaded (R5, A2). */
  reloadRevision?: number;
}

const TYPING_MS = 150;
const SAVE_SETTLE_MS = 50;
const ANALYZE_PREFIX = "analyze:";

/** Take away every running analysis task, or only those whose document is no longer in `keep`. */
function dropAnalyzerTasks(keep?: ReadonlySet<string>) {
  for (const task of taskRegistry.getSnapshot()) {
    if (task.state !== "running" || !task.key.startsWith(ANALYZE_PREFIX)) continue;
    if (!keep || !keep.has(task.key.slice(ANALYZE_PREFIX.length))) taskRegistry.drop(task.key);
  }
}

export default function CodeSurface({
  docId,
  value,
  filename,
  path,
  dark,
  palette,
  liveIds,
  onChange,
  onSave,
  reveal,
  onRevealDone,
  commandsRef,
  onProblemCountChange,
  reloadRevision = 0,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const states = useRef(new Map<string, EditorState>());
  const current = useRef<string | null>(null);
  const lang = useRef(new Compartment());
  const theme = useRef(new Compartment());
  const cb = useRef({ onChange, onSave, onProblemCountChange });
  cb.current = { onChange, onSave, onProblemCountChange };
  const meta = useRef({ filename, path: path ?? null });
  meta.current = { filename, path: path ?? null };
  const tokens = useRef(createAnalyzerTracker());
  const ignoreFocus = useRef(false);
  const appFocused = useRef(false);
  const appFocusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syntaxTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastCount = useRef(-1);
  const darkNow = useRef(dark);
  darkNow.current = dark;
  const paletteNow = useRef(palette);
  paletteNow.current = palette;
  const themeExt = () => (paletteNow.current ? editorExtension(paletteNow.current) : darkNow.current ? oneDark : []);
  const pending = useRef<{ id: string; doc: Text } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaves = useRef(new Map<string, PendingSave>());
  const lastEffectDocId = useRef<string | null>(null);
  const appliedRevisions = useRef(new Map<string, number>());
  const applyingReload = useRef(false);

  const targetSignature = () => `${meta.current.filename}\n${meta.current.path ?? ""}`;

  const clearSaveTimer = (state: PendingSave) => {
    if (!state.timer) return;
    clearTimeout(state.timer);
    state.timer = null;
  };

  // Typing is reported shortly after it pauses, so a large file is not copied on every keystroke.
  const emit = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const p = pending.current;
    pending.current = null;
    if (p) cb.current.onChange(p.id, p.doc.toString());
  };

  const reportCount = (target: EditorView) => {
    const count = diagnosticCount(target.state);
    if (count === lastCount.current) return;
    lastCount.current = count;
    cb.current.onProblemCountChange?.(count);
  };

  const updateDiagnostics = (target: EditorView) => {
    const analyzer = target.state.field(analyzerDiagnostics, false) ?? [];
    const syntax = syntaxDiagnostics(target.state, meta.current.filename);
    target.dispatch(setDiagnostics(target.state, [...syntax, ...mapAnalyzerDiagnostics(target.state.doc, analyzer)]));
    reportCount(target);
  };

  const focusEditor = (target: EditorView) => {
    ignoreFocus.current = true;
    try {
      target.focus();
    } finally {
      ignoreFocus.current = false;
    }
  };

  const applyAnalyzerResult = (docId: string, token: number, raw: readonly AnalyzerDiagnostic[]) => {
    const target = view.current;
    if (!target || current.current !== docId || !tokens.current.isCurrent(docId, token)) return;
    target.dispatch({ effects: setAnalyzerDiagnostics.of(raw) });
    updateDiagnostics(target);
  };

  const runAnalyzer = (docId: string) => {
    if (!analyzerForFile(meta.current.filename)) return;
    const pathNow = meta.current.path;
    if (!pathNow) return;
    const token = tokens.current.begin(docId);
    void trackTask(
      { key: `${ANALYZE_PREFIX}${docId}`, label: `Checking code: ${meta.current.filename}`, stripOnly: true },
      () => diagnosticsApi.analyze(pathNow),
    ).then(
      (raw) => applyAnalyzerResult(docId, token, Array.isArray(raw) ? raw : []),
      () => applyAnalyzerResult(docId, token, []),
    );
  };

  const finishSaveCheck = (docId: string, state: PendingSave) => {
    clearSaveTimer(state);
    if (state.handled) return;
    state.completed = true;
    state.handled = true;
    state.handledAt = targetSignature();
    if (current.current !== docId) return;
    runAnalyzer(docId);
  };

  const beginSaveCheck = (docId: string, mayChangeTarget: boolean) => {
    if (current.current !== docId) return;
    const previous = pendingSaves.current.get(docId);
    if (previous) clearSaveTimer(previous);
    pendingSaves.current.set(docId, {
      before: targetSignature(),
      mayChangeTarget,
      completed: false,
      handled: false,
      handledAt: null,
      timer: null,
    });
  };

  const abortSaveCheck = (docId: string) => {
    const state = pendingSaves.current.get(docId);
    if (!state) return;
    clearSaveTimer(state);
    pendingSaves.current.delete(docId);
  };

  // One save event owns one analyzer run: the target change (Save As / first save) and the save
  // completion both share the same pending record, so only the first of them starts a check.
  const completeSaveCheck = (docId: string) => {
    const state = pendingSaves.current.get(docId);
    if (!state) {
      if (current.current === docId) runAnalyzer(docId);
      return;
    }
    if (state.handled) return;
    state.completed = true;
    if (current.current !== docId) {
      clearSaveTimer(state);
      state.handled = true;
      return;
    }
    if (targetSignature() !== state.before || !state.mayChangeTarget) {
      finishSaveCheck(docId, state);
      return;
    }
    if (state.timer) return;
    state.timer = setTimeout(() => {
      state.timer = null;
      if (state.handled) return;
      if (current.current !== docId) {
        state.handled = true;
        return;
      }
      finishSaveCheck(docId, state);
    }, SAVE_SETTLE_MS);
  };

  const syncDiagnosticsSoon = () => {
    if (syntaxTimer.current) clearTimeout(syntaxTimer.current);
    syntaxTimer.current = setTimeout(() => {
      syntaxTimer.current = null;
      const target = view.current;
      if (!target || !current.current) return;
      updateDiagnostics(target);
    }, TYPING_MS);
  };

  const makeState = (text: string) =>
    EditorState.create({
      doc: text,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        foldGutter(),
        history(),
        drawSelection(),
        indentOnInput(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        bracketMatching(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        lintGutter(),
        analyzerDiagnostics,
        EditorView.domEventHandlers({
          focus() {
            if (ignoreFocus.current || appFocused.current) return false;
            const id = current.current;
            if (id) runAnalyzer(id);
            return false;
          },
        }),
        keymap.of([
          {
            key: "Mod-Shift-m",
            preventDefault: true,
            run: (target) => toggleLintPanel(target),
          },
          {
            key: "Mod-s",
            preventDefault: true,
            run: () => {
              emit();
              const saving = current.current;
              if (saving) beginSaveCheck(saving, true);
              try {
                void Promise.resolve(cb.current.onSave()).then(
                  (ok) => {
                    if (!saving) return;
                    if (ok === false) abortSaveCheck(saving);
                    else completeSaveCheck(saving);
                  },
                  () => {
                    if (saving) abortSaveCheck(saving);
                  },
                );
              } catch {
                if (saving) abortSaveCheck(saving);
                return true;
              }
              return true;
            },
          },
          ...defaultKeymap,
          ...historyKeymap,
          ...foldKeymap,
          ...searchKeymap,
          indentWithTab,
        ]),
        lang.current.of([]),
        theme.current.of(themeExt()),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && current.current && !applyingReload.current) {
            pending.current = { id: current.current, doc: u.state.doc };
            if (timer.current) clearTimeout(timer.current);
            timer.current = setTimeout(emit, TYPING_MS);
            syncDiagnosticsSoon();
          }
          reportCount(u.view);
        }),
      ],
    });

  useEffect(() => {
    const v = new EditorView({ parent: host.current ?? undefined });
    view.current = v;
    const saved = states.current;
    const selectionText = (): string => {
      const live = view.current;
      if (!live) return "";
      const { from, to } = live.state.selection.main;
      return from === to ? "" : live.state.sliceDoc(from, to);
    };
    const targets = (docId?: string) => docId === undefined || current.current === docId;
    const copy = async (expected?: string) => {
      const live = view.current;
      if (!live || !targets(expected)) return;
      const text = selectionText();
      if (!text) return;
      await copyText(text);
      if (targets(expected)) {
        const still = view.current;
        if (still) focusEditor(still);
      }
    };
    const cut = async (expected?: string) => {
      const live = view.current;
      if (!live || !targets(expected)) return;
      const { from, to } = live.state.selection.main;
      if (from === to) return;
      const text = live.state.sliceDoc(from, to);
      const docId = current.current;
      const copied = await copyText(text);
      const still = view.current;
      if (!copied || !still || current.current !== docId) return;
      still.dispatch(still.state.replaceSelection(""));
      focusEditor(still);
    };
    const paste = async (expected?: string) => {
      const live = view.current;
      if (!live || !targets(expected)) return;
      const docId = current.current;
      const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
      if (!clipboard || typeof clipboard.readText !== "function") return;
      let text: string;
      try {
        text = await clipboard.readText();
      } catch {
        return;
      }
      const still = view.current;
      if (!still || current.current !== docId || !text) return;
      const { from, to } = still.state.selection.main;
      still.dispatch({
        changes: { from, to, insert: text },
        selection: { anchor: from + text.length },
      });
      focusEditor(still);
    };
    const bridge: EditorCommandBridge = {
      cut,
      copy,
      paste,
      selectAll: (expected?: string) => {
        const live = view.current;
        if (!live || !targets(expected)) return;
        live.dispatch({ selection: { anchor: 0, head: live.state.doc.length } });
        focusEditor(live);
      },
      focus: () => {
        const live = view.current;
        if (live) focusEditor(live);
      },
      hasSelection: (expected?: string) => {
        const live = view.current;
        if (!live || !targets(expected)) return false;
        const { from, to } = live.state.selection.main;
        return from !== to;
      },
      analyze: (expected?: string) => {
        if (expected !== undefined && current.current !== expected) {
          const state = pendingSaves.current.get(expected);
          if (state) {
            clearSaveTimer(state);
            state.handled = true;
          }
          return;
        }
        const id = current.current;
        if (id) completeSaveCheck(id);
      },
      beginSave: (expected: string, mayChangeTarget = true) => beginSaveCheck(expected, mayChangeTarget),
      abortSave: (expected: string) => abortSaveCheck(expected),
      toggleLintPanel: () => {
        const live = view.current;
        if (live) toggleLintPanel(live);
      },
    };
    const onAppFocus = () => {
      appFocused.current = true;
      if (appFocusTimer.current) clearTimeout(appFocusTimer.current);
      appFocusTimer.current = setTimeout(() => {
        appFocusTimer.current = null;
        appFocused.current = false;
      }, 0);
    };
    window.addEventListener("focus", onAppFocus);
    reportCount(v);
    if (commandsRef) commandsRef.current = bridge;
    return () => {
      window.removeEventListener("focus", onAppFocus);
      if (appFocusTimer.current) {
        clearTimeout(appFocusTimer.current);
        appFocusTimer.current = null;
      }
      if (syntaxTimer.current) {
        clearTimeout(syntaxTimer.current);
        syntaxTimer.current = null;
      }
      for (const state of pendingSaves.current.values()) clearSaveTimer(state);
      pendingSaves.current.clear();
      lastEffectDocId.current = null;
      tokens.current.retain([]);
      dropAnalyzerTasks();
      emit();
      v.destroy();
      view.current = null;
      saved.clear();
      appliedRevisions.current.clear();
      applyingReload.current = false;
      current.current = null;
      if (commandsRef && commandsRef.current === bridge) commandsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const configureLanguage = (target: EditorView, expectedId: string, alive: () => boolean) => {
    const d = LanguageDescription.matchFilename(languages, meta.current.filename);
    if (d) {
      void d
        .load()
        .then((support) => {
          if (!alive() || !view.current || current.current !== expectedId) return;
          view.current.dispatch({ effects: lang.current.reconfigure(support) });
          updateDiagnostics(view.current);
        })
        .catch(() => {
          if (alive() && view.current && current.current === expectedId) updateDiagnostics(view.current);
        });
    } else {
      target.dispatch({ effects: lang.current.reconfigure([]) });
      updateDiagnostics(target);
    }
  };

  // switching editors keeps each one's own undo history and cursor
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const switched = lastEffectDocId.current !== docId;
    lastEffectDocId.current = docId;
    if (current.current !== docId) {
      if (syntaxTimer.current) {
        clearTimeout(syntaxTimer.current);
        syntaxTimer.current = null;
      }
      emit();
      if (current.current) states.current.set(current.current, v.state);
      const stale = appliedRevisions.current.has(docId) && appliedRevisions.current.get(docId) !== reloadRevision;
      const saved = stale ? undefined : states.current.get(docId);
      v.setState(saved ?? makeState(value));
      current.current = docId;
      appliedRevisions.current.set(docId, reloadRevision);
      v.dispatch({ effects: theme.current.reconfigure(themeExt()) });
      focusEditor(v);
      reportCount(v);
    }
    let live = true;
    configureLanguage(v, docId, () => live);
    const pending = pendingSaves.current.get(docId);
    if (!switched) {
      const sig = targetSignature();
      if (pending && !pending.handled && sig !== pending.before) {
        finishSaveCheck(docId, pending);
        return () => {
          live = false;
        };
      }
      if (pending && pending.handled && sig === pending.handledAt) {
        return () => {
          live = false;
        };
      }
    }
    runAnalyzer(docId);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId, filename, path]);

  // A clean disk reload replaces only this document's EditorState with the new text, without an
  // editing transaction, so it never marks the document dirty (R5, A2). Unsent typing wins instead.
  useEffect(() => {
    const v = view.current;
    if (!v || current.current !== docId) return;
    const applied = appliedRevisions.current.get(docId);
    if (applied === undefined) {
      appliedRevisions.current.set(docId, reloadRevision);
      return;
    }
    if (applied === reloadRevision) return;
    appliedRevisions.current.set(docId, reloadRevision);
    if (pending.current || timer.current) return;
    applyingReload.current = true;
    try {
      v.setState(makeState(value));
    } finally {
      applyingReload.current = false;
    }
    updateDiagnostics(v);
    configureLanguage(v, docId, () => true);
    runAnalyzer(docId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId, reloadRevision]);

  // A save that may change the file's path re-runs the analyzer once its new target has rendered.
  useLayoutEffect(() => {
    for (const [id, state] of pendingSaves.current) {
      if (state.handled) continue;
      if (current.current !== id) {
        if (state.completed) {
          clearSaveTimer(state);
          state.handled = true;
        }
        continue;
      }
      if (targetSignature() !== state.before || state.completed) finishSaveCheck(id, state);
    }
  });

  useEffect(() => {
    view.current?.dispatch({ effects: theme.current.reconfigure(themeExt()) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dark, palette]);

  const live = liveIds.join("|");
  useEffect(() => {
    const keep = new Set(live.split("|"));
    for (const id of [...states.current.keys()]) if (!keep.has(id)) states.current.delete(id);
    for (const id of [...appliedRevisions.current.keys()]) if (!keep.has(id)) appliedRevisions.current.delete(id);
    for (const [id, state] of pendingSaves.current) {
      if (keep.has(id)) continue;
      clearSaveTimer(state);
      pendingSaves.current.delete(id);
    }
    tokens.current.retain([...keep]);
    dropAnalyzerTasks(keep);
  }, [live]);

  // A content-search hit lands on its line once, in Raw: move the caret there, centre the view and
  // tell the owner so the one-shot request is cleared (R2, A3).
  const revealNonce = reveal?.nonce;
  useEffect(() => {
    const v = view.current;
    if (!v || !reveal || current.current !== docId) return;
    const line = clampLine(reveal.line, v.state.doc.lines);
    const pos = v.state.doc.line(line).from;
    v.dispatch({
      selection: { anchor: pos },
      effects: EditorView.scrollIntoView(pos, { y: "center" }),
    });
    focusEditor(v);
    onRevealDone?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealNonce, docId]);

  return <div ref={host} style={{ height: "100%" }} data-testid="code-surface" />;
}
