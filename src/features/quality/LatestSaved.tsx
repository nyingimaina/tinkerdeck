import { qualityApi, type SavedReport as Saved } from "../../api/quality";
import type { Detail } from "./Outcome";
import { SavedReport } from "./SavedReport";
import { useSavedRead } from "./useSavedRead";
import styles from "./Quality.module.css";

interface Props {
  workspaceId: string;
  workspaceName: string;
  /** False while hidden; nothing is read then. */
  active: boolean;
  onDetail: (detail: Detail) => void;
}

/** The newest saved check of a workspace, if it has one (R1). */
export function LatestSaved({ workspaceId, workspaceName, active, onDetail }: Props) {
  const { data: saved, problem } = useSavedRead<Saved | null>({
    workspaceId,
    active,
    kind: "history",
    label: "Loading the last result",
    read: async () => {
      const newest = (await qualityApi.historyPage(workspaceId, 1)).entries[0];
      return newest ? qualityApi.historyReport(workspaceId, newest.id) : null;
    },
    // The same check read again is kept as it is, so its charts are not drawn anew.
    same: (old, next) => old?.state === next?.state && old?.entry?.id === next?.entry?.id,
  });

  if (problem) {
    return (
      <p className={styles.error} role="alert">
        The last saved result could not be shown: {problem}
      </p>
    );
  }
  return saved && <SavedReport saved={saved} workspaceName={workspaceName} onDetail={onDetail} />;
}
