import { useCallback, useEffect, useRef, useState } from "react";
import { editorApi as api } from "../api/editor";
import { errorText } from "../api/tauri";
import { touchedTab, trimRestoredTabs } from "../features/editor/editorOrder";
import { validateExtension, withExtension } from "../features/editor/fileExtension";
import type { EditorReveal } from "../features/editor/reveal";
import { trackTask } from "../shared/tasks/trackTask";
import type { EditorDoc, EditorEntry } from "./editor";

const QUIET_MS = 800;
const ACTIVE_KEY = "td.editor.active";

export interface EditorTab {
  id: string;
  title: string;
  path: string | null;
  dirty: boolean;
  eol: string;
  encoding: string;
  /** The workspace a never-saved document was started in, until its first save (R13). */
  homeWorkspaceId?: string | null;
}
export interface ActiveDoc {
  content: string;
  loaded: boolean;
  error: string | null;
  /** Bumped by a successful clean disk reload, so the surface replaces only this document (R5, A2). */
  reloadRevision?: number;
}
/** A file that was just opened, so the window can route it to the strip that owns it (R1, R2). */
export interface OpenedFile {
  id: string;
  path: string | null;
}
/** An untitled document whose first save is waiting for the user to choose a file extension (R10, A1). */
export interface ExtensionPrompt {
  id: string;
  title: string;
}
export interface EditorController {
  ready: boolean;
  tabs: EditorTab[];
  activeId: string | null;
  active: ActiveDoc | null;
  bin: EditorEntry[];
  error: string | null;
  /** The document whose save last failed, so its workspace can show only that failure (R11). */
  saveError: { id: string; message: string } | null;
  select: (id: string) => void;
  setContent: (id: string, text: string) => void;
  /** Re-read one clean saved document from disk; no-op for missing, untitled or dirty docs (R5, R6, A1). */
  reload: (id: string) => Promise<void>;
  openPath: (path: string) => Promise<void>;
  /** Open a file and land on a matched line, shown in Raw (R2, A3). */
  openAt: (path: string, line: number) => Promise<void>;
  /** The one-shot line reveal waiting to be applied by the editor, if any (A3). */
  reveal: EditorReveal | null;
  /** Forget a reveal once the editor has applied it, so it never runs twice (A3). */
  clearReveal: (nonce: number) => void;
  openDialog: () => Promise<void>;
  /** A new unsaved document, remembering the workspace on screen as its home until first save (R13). */
  newDoc: (home?: string | null) => Promise<string | null>;
  /** The untitled document waiting for a first-save file extension, if any (R10, A1). */
  extensionPrompt: ExtensionPrompt | null;
  /** Answer the extension prompt with a normalised extension, or null to cancel the save. */
  answerExtension: (extension: string | null) => void;
  /** Save in place (false when cancelled or failed, leaving the document unsaved). */
  save: (id: string) => Promise<boolean>;
  /** Save the document to a newly picked path. */
  saveAs: (id: string) => Promise<boolean>;
  close: (id: string) => Promise<void>;
  restore: (id: string) => Promise<void>;
  discard: (id: string) => Promise<void>;
  dismissError: () => void;
  /** Snapshot typing still waiting in a timer and wait for it, before a delete closes a tab (A4). */
  flushPending: () => Promise<void>;
  /** Re-point the open tabs the core re-pointed after a rename or move (A3). */
  applyRepaths: (repaths: { id: string; path: string; title: string }[]) => void;
  /** Forget the tabs the core closed for a deleted item; a dirty one is already in the bin (A4). */
  applyClosed: (ids: string[]) => void;
  /** Titles of open tabs with unsaved text at or under a path, for the one delete warning (R9). */
  dirtyTitlesUnder: (path: string) => string[];
}

/** A path split into whole components, so `C:\\foo` never matches a sibling `C:\\foobar`. */
function pathParts(path: string): string[] {
  return path.split(/[\\/]+/).filter(Boolean);
}

const baseName = (path: string) => pathParts(path).pop() ?? path;

function withinPath(child: string, parent: string): boolean {
  const childParts = pathParts(child);
  const parentParts = pathParts(parent);
  return (
    childParts.length >= parentParts.length &&
    parentParts.every((part, i) => part.toLowerCase() === childParts[i].toLowerCase())
  );
}

interface DocState extends EditorTab {
  content?: string;
  error?: string | null;
  revision?: number;
}

const tabOf = (e: { id: string; title: string; path: string | null; dirty: boolean; eol: string; encoding: string; homeWorkspaceId?: string | null }): EditorTab => ({
  id: e.id,
  title: e.title,
  path: e.path,
  dirty: e.dirty,
  eol: e.eol,
  encoding: e.encoding,
  homeWorkspaceId: e.homeWorkspaceId ?? null,
});

/**
 * Editor state (BRS 7.14). Typing is snapshotted to disk after a quiet moment, so nothing is lost
 * even when never saved; closing a tab with unsaved text sends it to the bin instead of discarding it.
 */
export function useEditor({
  onOpened,
  onOpenFailed,
}: {
  onOpened?: (opened: OpenedFile) => void;
  /** A file that could not be opened, with its path and the existing error wording. */
  onOpenFailed?: (failure: { path: string; message: string }) => void;
} = {}): EditorController {
  const [order, setOrder] = useState<string[]>([]);
  const [docs, setDocs] = useState<Record<string, DocState>>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const [bin, setBin] = useState<EditorEntry[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<{ id: string; message: string } | null>(null);
  const [reveal, setReveal] = useState<EditorReveal | null>(null);
  const [extensionPrompt, setExtensionPrompt] = useState<ExtensionPrompt | null>(null);
  const extensionAsk = useRef<{ id: string; resolve: (extension: string | null) => void } | null>(null);
  const revealNonce = useRef(0);

  const askExtension = useCallback((id: string, title: string) => {
    return new Promise<string | null>((resolve) => {
      const previous = extensionAsk.current;
      if (previous) {
        extensionAsk.current = null;
        previous.resolve(null);
      }
      extensionAsk.current = { id, resolve };
      setExtensionPrompt({ id, title });
    });
  }, []);

  const answerExtension = useCallback((extension: string | null) => {
    const pending = extensionAsk.current;
    extensionAsk.current = null;
    setExtensionPrompt(null);
    pending?.resolve(extension);
  }, []);

  // Never leave a first-save request pending when the editor goes away.
  useEffect(
    () => () => {
      const pending = extensionAsk.current;
      extensionAsk.current = null;
      pending?.resolve(null);
    },
    [],
  );

  const docsRef = useRef(docs);
  docsRef.current = docs;
  const binRef = useRef(bin);
  binRef.current = bin;
  const orderRef = useRef(order);
  orderRef.current = order;
  const opened = useRef(onOpened);
  opened.current = onOpened;
  const openFailed = useRef(onOpenFailed);
  openFailed.current = onOpenFailed;
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const latest = useRef<Record<string, string>>({});
  const reloadSeq = useRef<Record<string, number>>({});

  const fail = (e: unknown) => setError(errorText(e));

  const refreshBin = useCallback(async () => {
    try {
      setBin((await api.list()).bin);
    } catch (e) {
      fail(e);
    }
  }, []);

  const flush = useCallback((id: string) => {
    const t = timers.current[id];
    if (t === undefined) return;
    clearTimeout(t);
    delete timers.current[id];
    const text = latest.current[id];
    if (text !== undefined) void Promise.resolve(api.snapshot(id, text)).catch(fail);
  }, []);

  const close = useCallback(
    async (id: string) => {
      reloadSeq.current[id] = (reloadSeq.current[id] ?? 0) + 1;
      flush(id);
      try {
        await api.close(id);
      } catch (e) {
        fail(e);
        return;
      }
      const at = orderRef.current.indexOf(id);
      const rest = orderRef.current.filter((x) => x !== id);
      orderRef.current = rest;
      setOrder(rest);
      setDocs((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      delete latest.current[id];
      setActiveId((cur) => (cur === id ? (rest[Math.min(at, rest.length - 1)] ?? null) : cur));
      await refreshBin();
    },
    [flush, refreshBin],
  );

  const addDoc = useCallback(
    (d: EditorDoc) => {
      setDocs((prev) => ({ ...prev, [d.id]: { ...tabOf(d), content: d.content, error: null } }));
      // Most recently opened or clicked first, capped at ten: an eleventh closes the oldest (R13).
      const change = touchedTab(orderRef.current, d.id);
      orderRef.current = change.order;
      setOrder(change.order);
      latest.current[d.id] = d.content;
      setActiveId(d.id);
      for (const id of change.evicted) void close(id);
    },
    [close],
  );

  const openPath = useCallback(
    async (path: string) => {
      try {
        const d = await trackTask({ label: `Opening ${baseName(path)}` }, () => api.open(path));
        addDoc(d);
        opened.current?.({ id: d.id, path: d.path });
      } catch (e) {
        fail(e);
        openFailed.current?.({ path, message: errorText(e) });
      }
    },
    [addDoc],
  );

  // Open a file for a content-search hit: the same open and tab de-duplication as openPath, then a
  // one-shot reveal so the editor can put the caret on the matched line (R2, A3).
  const openAt = useCallback(
    async (path: string, line: number) => {
      try {
        const d = await trackTask({ label: `Opening ${baseName(path)}` }, () => api.open(path));
        addDoc(d);
        opened.current?.({ id: d.id, path: d.path });
        revealNonce.current += 1;
        setReveal({ id: d.id, line, nonce: revealNonce.current });
      } catch (e) {
        fail(e);
        openFailed.current?.({ path, message: errorText(e) });
      }
    },
    [addDoc],
  );

  const clearReveal = useCallback((nonce: number) => {
    setReveal((current) => (current && current.nonce === nonce ? null : current));
  }, []);

  // start: what was open last time, then anything Explorer launched us with
  useEffect(() => {
    let live = true;
    let unlisten: (() => void) | undefined;
    (async () => {
      try {
        const l = await api.list();
        if (!live) return;
        // Keep only the ten most recently used restored tabs; the rest are closed to the bin (R13).
        const { kept, evicted } = trimRestoredTabs(l.open);
        for (const e of evicted) {
          try {
            await api.close(e.id);
          } catch (err) {
            if (live) fail(err);
          }
        }
        if (!live) return;
        let storedBin = l.bin;
        if (evicted.length > 0) {
          try {
            storedBin = (await api.list()).bin;
          } catch (err) {
            if (live) fail(err);
          }
          if (!live) return;
        }
        const keptIds = kept.map((e) => e.id);
        orderRef.current = keptIds;
        setOrder(keptIds);
        setDocs(Object.fromEntries(kept.map((e) => [e.id, tabOf(e)])));
        setBin(storedBin);
        let remembered: string | null = null;
        try {
          remembered = localStorage.getItem(ACTIVE_KEY);
        } catch {
          /* none */
        }
        setActiveId(kept.find((e) => e.id === remembered)?.id ?? kept[0]?.id ?? null);
      } catch (e) {
        if (live) fail(e);
      }
      if (live) setReady(true);
      try {
        for (const p of await api.takePending()) if (live) await openPath(p);
      } catch (e) {
        if (live) fail(e);
      }
      try {
        const un = await api.onOpen((p) => void openPath(p));
        if (live) unlisten = un;
        else un();
      } catch {
        /* no event channel (not running inside the app): files can still be opened by hand */
      }
    })();
    return () => {
      live = false;
      unlisten?.();
    };
  }, [openPath]);

  // the editor in front loads its text the first time it is shown
  const frontNeedsText = !!activeId && docs[activeId] !== undefined && docs[activeId].content === undefined && !docs[activeId].error;
  useEffect(() => {
    if (!activeId || !frontNeedsText) return;
    let live = true;
    trackTask({ label: `Loading ${docsRef.current[activeId]?.title ?? activeId}` }, () => api.load(activeId))
      .then((d) => {
        if (!live) return;
        latest.current[d.id] = d.content;
        setDocs((prev) =>
          prev[d.id] ? { ...prev, [d.id]: { ...prev[d.id], ...tabOf(d), content: d.content, error: null } } : prev,
        );
      })
      .catch((e) => live && setDocs((prev) => (prev[activeId] ? { ...prev, [activeId]: { ...prev[activeId], error: errorText(e) } } : prev)));
    return () => {
      live = false;
    };
  }, [activeId, frontNeedsText]);

  useEffect(() => {
    if (!activeId) return;
    try {
      localStorage.setItem(ACTIVE_KEY, activeId);
    } catch {
      /* none */
    }
  }, [activeId]);

  // Before a delete closes tabs, the last keystrokes must reach the core so the tab keeps its
  // latest text in the bin rather than only what the quiet timer had already sent (A4).
  const flushPending = useCallback(async () => {
    const jobs: Promise<unknown>[] = [];
    for (const id of Object.keys(timers.current)) {
      const t = timers.current[id];
      if (t === undefined) continue;
      clearTimeout(t);
      delete timers.current[id];
      const text = latest.current[id];
      if (text !== undefined) jobs.push(Promise.resolve(api.snapshot(id, text)).catch(fail));
    }
    await Promise.all(jobs);
  }, []);

  // A rename or move re-points the core's saved index; the open tabs follow at once so the tab
  // groups, which are derived from paths, recompute in the same render (A3).
  const applyRepaths = useCallback((repaths: { id: string; path: string; title: string }[]) => {
    if (repaths.length === 0) return;
    setDocs((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const r of repaths) {
        const d = next[r.id];
        if (!d) continue;
        next[r.id] = { ...d, path: r.path, title: r.title };
        changed = true;
      }
      if (!changed) return prev;
      docsRef.current = next;
      return next;
    });
  }, []);

  // A delete has already closed these tabs (and binned any with unsaved text) in the core, so the
  // window only drops them from its own lists and reloads the bin (A4).
  const applyClosed = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const gone = new Set(ids);
      const rest = orderRef.current.filter((id) => !gone.has(id));
      orderRef.current = rest;
      setOrder(rest);
      setDocs((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const id of ids) {
          if (next[id] !== undefined) {
            delete next[id];
            changed = true;
          }
        }
        if (!changed) return prev;
        docsRef.current = next;
        return next;
      });
      for (const id of ids) {
        reloadSeq.current[id] = (reloadSeq.current[id] ?? 0) + 1;
        delete latest.current[id];
      }
      setActiveId((cur) => (cur !== null && gone.has(cur) ? (rest[0] ?? null) : cur));
      void refreshBin();
    },
    [refreshBin],
  );

  // The one delete confirmation needs to say which open tabs would lose unsaved text (R9). The
  // unsaved mark is set the moment text is typed, so this is accurate before any snapshot.
  const dirtyTitlesUnder = useCallback((path: string) => {
    const titles: string[] = [];
    for (const id of orderRef.current) {
      const d = docsRef.current[id];
      if (d && d.dirty && d.path && withinPath(d.path, path)) titles.push(d.title);
    }
    return titles;
  }, []);

  // never leave typing waiting in a timer when the window goes away
  useEffect(() => {
    const flushAll = () => Object.keys(timers.current).forEach(flush);
    const onVisibility = () => document.visibilityState === "hidden" && flushAll();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", flushAll);
    window.addEventListener("pagehide", flushAll);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", flushAll);
      window.removeEventListener("pagehide", flushAll);
    };
  }, [flush]);

  const setContent = useCallback((id: string, text: string) => {
    latest.current[id] = text;
    setDocs((prev) => (prev[id] ? { ...prev, [id]: { ...prev[id], content: text, dirty: true } } : prev));
    const old = timers.current[id];
    if (old !== undefined) clearTimeout(old);
    timers.current[id] = setTimeout(() => {
      delete timers.current[id];
      void Promise.resolve(api.snapshot(id, latest.current[id] ?? text)).catch(fail);
    }, QUIET_MS);
  }, []);

  // Re-read one clean saved document from disk (R5, R6, A1). A missing, untitled or dirty document
  // is left alone; a reply is ignored when a newer reload started, the tab closed or the file
  // became dirty while the disk read was in flight.
  const reload = useCallback(async (id: string) => {
    const before = docsRef.current[id];
    if (!before || !before.path || before.dirty) return;
    const seq = (reloadSeq.current[id] ?? 0) + 1;
    reloadSeq.current[id] = seq;
    try {
      const fresh = await api.load(id);
      const now = docsRef.current[id];
      if (!now || reloadSeq.current[id] !== seq || now.dirty) return;
      latest.current[id] = fresh.content;
      setDocs((prev) => {
        const cur = prev[id];
        if (!cur || cur.dirty || reloadSeq.current[id] !== seq) return prev;
        const next = {
          ...prev,
          [id]: {
            ...cur,
            ...tabOf(fresh),
            content: fresh.content,
            error: null,
            revision: (cur.revision ?? 0) + 1,
          },
        };
        docsRef.current = next;
        return next;
      });
    } catch (e) {
      const now = docsRef.current[id];
      if (!now || reloadSeq.current[id] !== seq || now.dirty) return;
      const message = errorText(e);
      setDocs((prev) => {
        const cur = prev[id];
        if (!cur || cur.dirty || reloadSeq.current[id] !== seq) return prev;
        const next = { ...prev, [id]: { ...cur, error: message } };
        docsRef.current = next;
        return next;
      });
    }
  }, []);

  const doSave = useCallback(
    async (id: string, forcePick: boolean): Promise<boolean> => {
      const d = docsRef.current[id];
      if (!d) return false;
      const text = latest.current[id] ?? d.content;
      if (text === undefined) return false;
      let target: string | null = null;
      if (forcePick || !d.path) {
        let defaultName = d.title;
        if (!d.path) {
          // A first save asks for an extension before the OS save dialog (R10, A1).
          const raw = await askExtension(id, d.title);
          if (raw === null) return false;
          const checked = validateExtension(raw);
          if (!checked.ok) return false;
          defaultName = withExtension(d.title, checked.extension);
        }
        if (!docsRef.current[id]) return false;
        target = await api.pickSavePath(defaultName);
        if (!target) return false;
        if (!docsRef.current[id]) return false;
      }
      const t = timers.current[id];
      if (t !== undefined) {
        clearTimeout(t);
        delete timers.current[id];
      }
      try {
        const r = await trackTask({ label: `Saving ${d.title}` }, () => api.save(id, text, target));
        setDocs((prev) => (prev[id] ? { ...prev, [id]: { ...prev[id], ...tabOf(r), dirty: false } } : prev));
        setSaveError((cur) => (cur?.id === id ? null : cur));
        return true;
      } catch (e) {
        fail(e);
        setSaveError({ id, message: errorText(e) });
        return false;
      }
    },
    [askExtension],
  );

  const select = useCallback((id: string) => {
    // Clicking an open tab makes it the most recently used, so it moves leftmost (R13).
    if (orderRef.current.includes(id)) {
      const change = touchedTab(orderRef.current, id);
      orderRef.current = change.order;
      setOrder(change.order);
    }
    setActiveId(id);
    void Promise.resolve(api.touch(id)).catch(() => {});
  }, []);

  const restore = useCallback(
    async (id: string) => {
      try {
        const title = binRef.current.find((b) => b.id === id)?.title ?? "file";
        addDoc(await trackTask({ label: `Restoring ${title}` }, () => api.restore(id)));
      } catch (e) {
        fail(e);
      }
      await refreshBin();
    },
    [addDoc, refreshBin],
  );

  const discard = useCallback(
    async (id: string) => {
      try {
        await api.discard(id);
      } catch (e) {
        fail(e);
      }
      await refreshBin();
    },
    [refreshBin],
  );

  const openDialog = useCallback(async () => {
    try {
      for (const p of await api.pickOpenPaths()) await openPath(p);
    } catch (e) {
      fail(e);
    }
  }, [openPath]);

  const newDoc = useCallback(async (home?: string | null) => {
    try {
      const d = await api.newDoc(home);
      addDoc(d);
      return d.id;
    } catch (e) {
      fail(e);
      return null;
    }
  }, [addDoc]);

  const front = activeId ? docs[activeId] : undefined;
  return {
    ready,
    tabs: order.map((id) => docs[id]).filter(Boolean).map(tabOf),
    activeId,
    active: front
      ? {
          content: front.content ?? "",
          loaded: front.content !== undefined || !!front.error,
          error: front.error ?? null,
          reloadRevision: front.revision ?? 0,
        }
      : null,
    bin,
    error,
    saveError,
    select,
    setContent,
    reload,
    openPath,
    openAt,
    reveal,
    clearReveal,
    openDialog,
    newDoc,
    extensionPrompt,
    answerExtension,
    save: (id) => doSave(id, false),
    saveAs: (id) => doSave(id, true),
    close,
    restore,
    discard,
    dismissError: () => {
      setError(null);
      setSaveError(null);
    },
    flushPending,
    applyRepaths,
    applyClosed,
    dirtyTitlesUnder,
  };
}
