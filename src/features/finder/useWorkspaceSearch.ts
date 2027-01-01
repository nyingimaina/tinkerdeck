// The content search behind Ctrl+Shift+F (R2, A2, A4). Typing starts a cancellable request after a
// short quiet moment; a new term or scope supersedes it, and a blank term runs nothing.
import { useEffect, useRef, useState } from "react";
import { explorerApi, type FinderHit } from "../../api/explorer";
import { errorText } from "../../api/tauri";
import { taskRegistry } from "../../shared/tasks/taskRegistry";
import { trackTask } from "../../shared/tasks/trackTask";
import { nextRequestId } from "./requestId";

/** How long typing pauses before a search starts, so a burst of keys costs one walk. */
export const SEARCH_DEBOUNCE_MS = 250;

export interface WorkspaceSearchData {
  hits: FinderHit[];
  loading: boolean;
  truncated: boolean;
  unreadable: string[];
  error: string | null;
  /** The user stopped the search, so an empty list does not mean there are no matches. */
  stopped: boolean;
}

const initial: WorkspaceSearchData = {
  hits: [],
  loading: false,
  truncated: false,
  unreadable: [],
  error: null,
  stopped: false,
};

/** One search counts at a time, so its task has one key. */
const TASK_KEY = "finder:search";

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
    setState({ ...initial, loading: true });
    let live = true;
    const handle = setTimeout(() => {
      // Stop only asks the core to cancel; how the search ends comes from its answer, so a Stop
      // that arrives too late still shows the matches.
      let stop = () => {};
      trackTask(
        { key: TASK_KEY, label: "Searching files", cancel: () => stop() },
        async (task) => {
          stop = () => {
            task?.say("Stopping…");
            void explorerApi.cancel(id).catch(() => {});
          };
          const reply = await explorerApi.find([...paths], query, id);
          if (reply.cancelled) task?.cancelled();
          return reply;
        },
      )
        .then((reply) => {
          if (!live || latest.current !== id) return;
          // A reply cancelled while this search is still the wanted one was stopped by the user.
          if (reply.cancelled) {
            setState({ ...initial, stopped: true });
            return;
          }
          setState({
            ...initial,
            hits: reply.hits,
            truncated: reply.truncated,
            unreadable: reply.unreadable,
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
      taskRegistry.drop(TASK_KEY);
      void explorerApi.cancel(id).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, query, enabled]);

  return state;
}
