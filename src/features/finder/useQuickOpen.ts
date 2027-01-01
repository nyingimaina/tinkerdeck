// The quick-file index behind Ctrl+P (R1, A1, A4). It is loaded once per scope, then filtered in
// the window as the user types; a newer scope cancels the old walk and discards its reply.
import { useEffect, useRef, useState } from "react";
import { explorerApi, type FinderFile } from "../../api/explorer";
import { errorText } from "../../api/tauri";
import { taskRegistry } from "../../shared/tasks/taskRegistry";
import { trackTask } from "../../shared/tasks/trackTask";
import { nextRequestId } from "./requestId";

export interface QuickOpenData {
  files: FinderFile[];
  loading: boolean;
  truncated: boolean;
  unreadable: string[];
  error: string | null;
}

/** One listing counts at a time, so its task has one key. */
const TASK_KEY = "finder:files";

const initial: QuickOpenData = {
  files: [],
  loading: false,
  truncated: false,
  unreadable: [],
  error: null,
};

export function useQuickOpen(paths: readonly string[], enabled: boolean): QuickOpenData {
  const [state, setState] = useState<QuickOpenData>(initial);
  const latest = useRef(0);
  const key = paths.join("\n");

  useEffect(() => {
    if (!enabled || paths.length === 0) {
      setState(initial);
      return;
    }
    const id = nextRequestId();
    latest.current = id;
    setState({ files: [], loading: true, truncated: false, unreadable: [], error: null });
    let live = true;
    trackTask({ key: TASK_KEY, label: "Listing files" }, () => explorerApi.files([...paths], id))
      .then((reply) => {
        if (!live || latest.current !== id || reply.cancelled) return;
        setState({
          files: reply.files,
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
    return () => {
      live = false;
      taskRegistry.drop(TASK_KEY);
      void explorerApi.cancel(id).catch(() => {});
    };
    // The joined key stands in for the path list, so a new array with the same roots is ignored.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  return state;
}
