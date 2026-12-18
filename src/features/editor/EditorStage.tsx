import { useEffect, useRef, type MutableRefObject } from "react";
import type { Theme } from "../../themes/types";
import { isBinaryPreview } from "../../state/previews";
import type { EditorController } from "../../state/useEditor";
import { createSaveAnalyzer, saveTargetSignature, type SaveAnalyzer } from "./analyzerTrigger";
import type { EditorCommandBridge } from "./CodeSurface";
import { EditorSurface } from "./EditorSurface";

/**
 * The editor's window shortcuts (Ctrl+S/N/O/W), live only while the stage is in front (R6). A
 * focused terminal or the Home screen keeps its own keys, because the listener is not bound then.
 */
function useEditorShortcuts(
  editor: EditorController,
  enabled: boolean,
  newDocHome: string | null,
  onNewDoc: ((id: string) => void) | undefined,
  saves: SaveAnalyzer,
  commands: MutableRefObject<EditorCommandBridge | null>,
) {
  const E = useRef(editor);
  E.current = editor;
  const home = useRef(newDocHome);
  home.current = newDocHome;
  const created = useRef(onNewDoc);
  created.current = onNewDoc;
  const bridge = useRef(commands);
  bridge.current = commands;
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      const id = E.current.activeId;
      const title = E.current.tabs.find((t) => t.id === id)?.title ?? "";
      if (k === "s" && id) {
        if (!isBinaryPreview(title)) {
          const before = saveTargetSignature(id, E.current);
          const tab = E.current.tabs.find((t) => t.id === id);
          const mayChange = e.shiftKey || !tab?.path;
          bridge.current.current?.beginSave?.(id, mayChange);
          const saving = e.shiftKey ? E.current.saveAs(id) : E.current.save(id);
          void Promise.resolve(saving).then(
            (ok) => {
              if (ok === false) {
                bridge.current.current?.abortSave?.(id);
                return;
              }
              saves.afterSave(id, before, () => E.current, (saved) => bridge.current.current?.analyze(saved));
            },
            () => bridge.current.current?.abortSave?.(id),
          );
        }
      } else if (k === "n" && !e.shiftKey) {
        // A document started while a workspace is on screen belongs to that workspace (R13).
        void Promise.resolve(E.current.newDoc(home.current)).then((newId) => {
          if (newId) created.current?.(newId);
        });
      } else if (k === "o") void E.current.openDialog();
      else if (k === "w" && id) void E.current.close(id);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}

interface Props {
  editor: EditorController;
  theme: string;
  /** The colour theme in use (editor colours and syntax highlighting). */
  palette?: Theme;
  /** An editor tab is the visible body of the window, not a terminal, Home or the empty state. */
  visible: boolean;
  /** The editor view is in front, so its window shortcuts are live even while no file is open. */
  active: boolean;
  /** At least one document is open, so the lazily loaded editor may be mounted (R6). */
  hasDocs: boolean;
  /** A workspace shows the editor actions in its strip, so the surface draws no second toolbar (R11). */
  showActions?: boolean;
  /** The Raw/Preview choice owned by the strip while a workspace editor tab is in front (R11). */
  mode?: "raw" | "preview";
  /** Report a Raw/Preview change back to the strip that owns it (R11). */
  onModeChange?: (mode: "raw" | "preview") => void;
  /** The workspace on screen, recorded as a new document's home; null in the global view (R13). */
  newDocHome?: string | null;
  /** The document Ctrl+N just created, so its workspace strip can select it (R13). */
  onNewDoc?: (id: string) => void;
  /** Optional command handle shared with an owner, so its own save actions can trigger a check. */
  commandsRef?: MutableRefObject<EditorCommandBridge | null>;
}

/**
 * The one editor host (R6, A4). It is the only mount of the editor surface, so a workspace tab and
 * the global view show the same instance (and the same per-document state). Its code is not loaded
 * until the first document exists, and it is kept mounted but out of sight behind a terminal,
 * Home or the empty state.
 */
export function EditorStage({
  editor,
  theme,
  palette,
  visible,
  active,
  hasDocs,
  showActions = true,
  mode,
  onModeChange,
  newDocHome = null,
  onNewDoc,
  commandsRef,
}: Props) {
  const localCommands = useRef<EditorCommandBridge | null>(null);
  const bridge = commandsRef ?? localCommands;
  const saves = useRef<SaveAnalyzer | null>(null);
  if (!saves.current) saves.current = createSaveAnalyzer();
  const saveAnalyzer = saves.current;
  useEffect(() => () => saveAnalyzer.dispose(), [saveAnalyzer]);
  useEditorShortcuts(editor, active, newDocHome, onNewDoc, saveAnalyzer, bridge);
  if (!hasDocs) return null;
  return (
    <EditorSurface
      editor={editor}
      theme={theme}
      palette={palette}
      hidden={!visible}
      showActions={showActions}
      mode={mode}
      onModeChange={onModeChange}
      commandsRef={bridge}
    />
  );
}
