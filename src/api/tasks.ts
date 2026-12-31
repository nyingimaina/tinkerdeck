// Progress of long tasks in the core. The event mirrors the core's camelCase `TaskProgress`.
import { listen } from "@tauri-apps/api/event";

export interface TaskProgress {
  /** The id the window gave the request. */
  requestId: string;
  /** Batches finished so far. */
  done: number;
  total: number;
}

/**
 * Run `run` while `onProgress` hears the progress of the request `requestId` only. The listener is in
 * place before the run starts and is removed when it ends, however it ends.
 */
export async function withTaskProgress<T>(
  requestId: string,
  onProgress: (done: number, total: number) => void,
  run: () => Promise<T>,
): Promise<T> {
  const unlisten = await listen<TaskProgress>("task-progress", ({ payload }) => {
    if (payload.requestId === requestId) onProgress(payload.done, payload.total);
  });
  try {
    return await run();
  } finally {
    unlisten();
  }
}
