import { useEffect, useMemo, useState } from "react";
import ZestTabs from "jattac.libs.web.zest-tabs";
import type { AppDef } from "../../state/model";
import { detectKind } from "../../state/fileKinds";
import { binDaysLeft, BIN_DAYS } from "../../state/editor";
import type { EditorController } from "../../state/useEditor";
import { globalActiveTab, partitionTabs } from "../../state/workspaceTabs";
import styles from "./EditorView.module.css";

const daysText = (n: number) => `${n} ${n === 1 ? "day" : "days"} left`;

/**
 * The global editor view (R2, R4, R5, A2, R6): the New/Open/Bin toolbar, the error and the bin,
 * plus one plain ungrouped strip of unowned editors only. It draws no editor body of its own; the
 * one EditorStage in the window shows the selected file, so a workspace-owned file is never listed
 * or shown here.
 */
export function GlobalEditorView({ editor, apps = [] }: { editor: EditorController; apps?: AppDef[] }) {
  const [binOpen, setBinOpen] = useState(false);
  const unowned = useMemo(() => partitionTabs(editor.tabs, apps).unowned, [editor.tabs, apps]);
  const shownId = globalActiveTab(unowned, editor.activeId);
  const select = editor.select;

  // Entering (or staying in) the global view must land on an unowned tab, never on a workspace file (A2).
  useEffect(() => {
    if (shownId && editor.activeId !== shownId) select(shownId);
  }, [shownId, editor.activeId, select]);

  const now = Math.floor(Date.now() / 1000);
  const items = unowned.map((t) => {
    const k = detectKind(t.title, t.id === editor.activeId ? editor.active?.content : undefined);
    return {
      value: t.id,
      label: (
        <span className={styles.tab} title={t.path ?? "not saved yet"}>
          <span role="img" aria-label={k.label} className={styles.icon}>
            {k.icon}
          </span>
          <span className={styles.name}>{t.title}</span>
          {t.dirty && <span className={styles.dot} role="img" aria-label="unsaved changes kept" />}
          <button
            className={styles.close}
            aria-label={`Close ${t.title}`}
            onClick={(e) => {
              e.stopPropagation();
              void editor.close(t.id);
            }}
          >
            ×
          </button>
        </span>
      ),
    };
  });

  return (
    <div className={unowned.length === 0 ? styles.root : styles.chrome}>
      <div className={styles.toolbar}>
        <button onClick={() => void editor.newDoc()} title="New file (Ctrl+N)">
          New
        </button>
        <button onClick={() => void editor.openDialog()} title="Open files (Ctrl+O)">
          Open…
        </button>
        <span className={styles.spacer} />
        <button onClick={() => setBinOpen((v) => !v)} aria-expanded={binOpen} title="Editors closed with unsaved text, or idle for 7 days">
          Bin ({editor.bin.length})
        </button>
      </div>

      {editor.error && (
        <div className={styles.error} role="alert">
          <span>{editor.error}</span>
          <button onClick={editor.dismissError}>Dismiss</button>
        </div>
      )}

      {binOpen && (
        <div className={styles.bin}>
          <p className={styles.binNote}>
            Editors you close with unsaved text, or leave unused for {7} days, wait here for {BIN_DAYS} days, then are forgotten.
          </p>
          {editor.bin.length === 0 && <p className={styles.binNote}>The bin is empty.</p>}
          {editor.bin.map((b) => (
            <div key={b.id} className={styles.binRow}>
              <span className={styles.binTitle} title={b.path ?? "never saved"}>
                {b.title}
              </span>
              <span className={styles.binDays}>{daysText(binDaysLeft(b.binnedAt, now))}</span>
              <button aria-label={`Restore ${b.title}`} onClick={() => void editor.restore(b.id)}>
                Restore
              </button>
              <button aria-label={`Delete ${b.title} for good`} onClick={() => void editor.discard(b.id)}>
                Delete
              </button>
            </div>
          ))}
        </div>
      )}

      {unowned.length === 0 ? (
        <div className={styles.empty}>
          <p>Nothing is open. Text you type here is kept automatically, even if you never save.</p>
          <div className={styles.emptyButtons}>
            <button onClick={() => void editor.newDoc()}>New file</button>
            <button onClick={() => void editor.openDialog()}>Open a file…</button>
          </div>
          <p className={styles.hint}>You can also right-click any file in Explorer and choose "Edit with Tinkerdeck".</p>
        </div>
      ) : (
        <div className={styles.modes}>
          <ZestTabs id="global-editor-tabs" items={items} activeValue={shownId ?? ""} onChange={(v) => select(String(v))} />
        </div>
      )}
    </div>
  );
}
