// The content search behind Ctrl+Shift+F (R2, A2, A4). Typing starts a cancellable request after a
// short quiet moment; a new term or scope supersedes it, and a blank term runs nothing.
import { useEffect, useRef, useState } from "react";
import { explorerApi, type FinderHit } from "../../api/explorer";
import { errorText } from "../../api/tauri";
import { nextRequestId } from "./requestId";

/** How long typing pauses before a search starts, so a burst of keys costs one walk. */
export const SEARCH_DEBOUNCE_MS = 250;

export interface WorkspaceSearchData {
  hits: FinderHit[];
  loading: boolean;
  truncated: boolean;
  unreadable: string[];
  error: string | null;
}

const initial: WorkspaceSearchData = {
  hits: [],
  loading: false,
  truncated: false,
  unreadable: [],
  error: null,
};

export function useWorkspaceSearch(
  paths: readonly string[],
  term: string,
  enabled: boolean,
): WorkspaceSearchData {
  const [state, setState] = useState<WorkspaceSearchData>(initial);
  const latest = useRef(0);
  const key = paths.join("\n");
  const query = term.trim();

  useEffect(() => {
    if (!enabled || query === "" || paths.length === 0) {
      const running = latest.current;
      latest.current = 0;
      if (running !== 0) void explorerApi.cancel(running).catch(() => {});
      setState(initial);
      return;
    }
    const id = nextRequestId();
    latest.current = id;
    setState({ hits: [], loading: true, truncated: false, unreadable: [], error: null });
    let live = true;
    const handle = setTimeout(() => {
      explorerApi
        .find([...paths], query, id)
        .then((reply) => {
          if (!live || latest.current !== id || reply.cancelled) return;
          setState({
            hits: reply.hits,
            loading: false,
            truncated: reply.truncated,
            unreadable: reply.unreadable,
            error: null,
          });
        })
        .catch((e) => {
          if (!live || latest.current !== id) return;
          setState({ ...initial, error: errorText(e) });
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(handle);
      void explorerApi.cancel(id).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, query, enabled]);

  return state;
}
