export type AnalyzerKind = "tsc" | "dart" | "dotnet";

const EXTENSIONS: Record<AnalyzerKind, readonly string[]> = {
  tsc: ["js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts"],
  dart: ["dart"],
  dotnet: ["cs"],
};

function extensionOf(filename: string): string {
  const base = (filename.split(/[\\/]/).pop() ?? "").trim().toLowerCase();
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1) : "";
}

export function analyzerForFile(filename: string): AnalyzerKind | null {
  const ext = extensionOf(filename);
  for (const kind of Object.keys(EXTENSIONS) as AnalyzerKind[]) {
    if (EXTENSIONS[kind].includes(ext)) return kind;
  }
  return null;
}

export function isAnalyzerFile(filename: string): boolean {
  return analyzerForFile(filename) !== null;
}

export interface AnalyzerTracker {
  begin(docId: string): number;
  isCurrent(docId: string, token: number): boolean;
  forget(docId: string): void;
  retain(liveIds: readonly string[]): void;
}

export interface SaveTargetState {
  activeId: string | null;
  tabs: ReadonlyArray<{ id: string; title: string; path: string | null }>;
}

/** Identifies the saved document and its target, so a save that moved it can skip the extra check. */
export function saveTargetSignature(id: string, state: SaveTargetState): string {
  const tab = state.tabs.find((t) => t.id === id);
  return `${id}\n${tab?.title ?? ""}\n${tab?.path ?? ""}`;
}

export interface SaveAnalyzer {
  /** Schedule the post-save check for one save event; a changed target or tab skips it. */
  afterSave: (id: string, before: string, read: () => SaveTargetState, analyze: (id: string) => void) => void;
  dispose: () => void;
}

export function createSaveAnalyzer(): SaveAnalyzer {
  const timers = new Set<ReturnType<typeof setTimeout>>();
  return {
    afterSave(id, before, read, analyze) {
      const handle = setTimeout(() => {
        timers.delete(handle);
        const now = read();
        if (now.activeId !== id) return;
        if (saveTargetSignature(id, now) !== before) return;
        analyze(id);
      }, 0);
      timers.add(handle);
    },
    dispose() {
      for (const handle of timers) clearTimeout(handle);
      timers.clear();
    },
  };
}

export function createAnalyzerTracker(): AnalyzerTracker {
  const latest = new Map<string, number>();
  let next = 0;
  return {
    begin(docId) {
      const token = ++next;
      latest.set(docId, token);
      return token;
    },
    isCurrent(docId, token) {
      return latest.get(docId) === token;
    },
    forget(docId) {
      latest.delete(docId);
    },
    retain(liveIds) {
      const keep = new Set(liveIds);
      for (const id of [...latest.keys()]) if (!keep.has(id)) latest.delete(id);
    },
  };
}
