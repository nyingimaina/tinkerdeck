// The single most-recently-used tab order and the ten-tab cap (R13). Pure and free of React state,
// so the existing editor hook can call it through a thin adapter.

/** Most file tabs the editor keeps open across every strip (R13). */
export const TAB_LIMIT = 10;

export interface TabWindowChange {
  /** Open tab ids, most recently opened or clicked first. */
  order: string[];
  /** Ids that no longer fit and must be closed, least recently used first. */
  evicted: string[];
}

/**
 * Record that a tab was opened or clicked (R13): move its id to the front as the most recent use
 * and, only when that admits a new tab past the limit, drop the least recently used id. A tab that
 * is already open only moves forward, so it can never evict another tab or duplicate itself.
 */
export function touchedTab(order: readonly string[], id: string, limit = TAB_LIMIT): TabWindowChange {
  const next = [id, ...order.filter((existing) => existing !== id)];
  const evicted = next.length > limit ? next.slice(limit) : [];
  return { order: next.slice(0, limit), evicted };
}

/** A tab restored at startup, with the core's stored last-used time (R13). */
export interface StoredTab {
  id: string;
  lastUsed: number;
}

export interface RestoredTabs<T> {
  /** The most recently used tabs, newest first, to open now. */
  kept: T[];
  /** The older tabs to close, which the existing close path sends to the bin when dirty. */
  evicted: T[];
}

/**
 * Trim the tabs restored at startup to the ten most recently used (R13). The core returns them in
 * insertion order, so rank by its stored last-used time; ties keep their existing order.
 */
export function trimRestoredTabs<T extends StoredTab>(
  entries: readonly T[],
  limit = TAB_LIMIT,
): RestoredTabs<T> {
  const ranked = entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => b.entry.lastUsed - a.entry.lastUsed || a.index - b.index);
  return {
    kept: ranked.slice(0, limit).map((rankedEntry) => rankedEntry.entry),
    evicted: ranked.slice(limit).map((rankedEntry) => rankedEntry.entry),
  };
}
