import type { ModelListing } from "../../api/tauri";

/** One AI tool whose models Hakiri reports, ready to become a grouped select option group (R6). */
export interface ModelGroup {
  id: string;
  title: string;
  models: string[];
}

/** An installed tool that says it cannot list its models, so it keeps a typed identifier (R5, R6). */
export interface UnlistableTool {
  id: string;
  title: string;
  error: string | null;
}

/** Why the screen cannot offer a selectable list at all, so it must offer the typed fallback (R5). */
export type ModelFallback = "unavailable" | "failed" | "notListed" | "noTools" | "noModels";

export interface ModelChoices {
  /** Installed tools that can list models, grouped for the select. Empty when nothing is listable. */
  groups: ModelGroup[];
  /** Installed tools that report they cannot list models: only these keep a typed identifier (R5). */
  unlistable: UnlistableTool[];
  /** The saved model when Hakiri no longer reports it, kept visible as its own option (R6). */
  unreported: string | null;
  /** True when at least one tool can be chosen from a list. */
  canList: boolean;
  /** Why no list is available, or null while it is loading or a usable list exists. */
  fallback: ModelFallback | null;
}

export interface ModelChoicesInput {
  available: boolean;
  /** The listing, or null while it is loading or never ran. */
  listing: ModelListing | null;
  /** True when asking Hakiri for models failed or timed out. */
  listingFailed: boolean;
  savedModel: string | null;
}

/**
 * Turn Hakiri's bounded `--models` report into the settings dropdown and its fallback (R5, R6).
 *
 * Only tools Hakiri reports as installed and able to list models become option groups, so a typed
 * identifier is never offered as a way to bypass a usable list. A saved model that is no longer
 * reported is returned separately so it can stay visible instead of silently disappearing.
 */
export function modelChoices({ available, listing, listingFailed, savedModel }: ModelChoicesInput): ModelChoices {
  const none = (fallback: ModelFallback | null): ModelChoices => ({
    groups: [],
    unlistable: [],
    unreported: null,
    canList: false,
    fallback,
  });

  if (!available) return none("unavailable");
  if (listingFailed) return none("failed");
  if (!listing) return none(null);
  if (!listing.listed) return none("notListed");

  const installed = (listing.tools ?? []).filter((tool) => tool.found);
  const groups: ModelGroup[] = installed
    .filter((tool) => tool.listsModels && tool.models.length > 0)
    .map((tool) => ({ id: tool.id, title: tool.title || tool.id, models: tool.models }));
  const unlistable: UnlistableTool[] = installed
    .filter((tool) => !tool.listsModels)
    .map((tool) => ({ id: tool.id, title: tool.title || tool.id, error: tool.error }));

  const reported = new Set(groups.flatMap((group) => group.models));
  const unreported = savedModel !== null && savedModel !== "" && !reported.has(savedModel) ? savedModel : null;

  if (groups.length > 0) {
    return { groups, unlistable, unreported, canList: true, fallback: null };
  }
  return {
    groups: [],
    unlistable,
    unreported,
    canList: false,
    fallback: installed.length === 0 ? "noTools" : "noModels",
  };
}
