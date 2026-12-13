// The post-commit Sync offer (R3).
//
// After a successful commit the shell closes the Git drawer and shows this offer outside it, so the
// next step is not hidden with the sidebar. It never syncs on its own: the only network action is the
// developer choosing the named Sync control here, which runs the same pull-then-push sync as the Git
// bar. The shared Banner supplies the existing themed surface, role=alert and named action (R3,
// USR-006).
import { Banner } from "../apps/Banner";
import styles from "./Git.module.css";

interface Props {
  /** Runs the existing pull-then-push Sync; never called automatically. */
  onSync: () => void;
}

export function SyncOffer({ onSync }: Props) {
  return (
    <div className={styles.syncOffer}>
      <Banner kind="info" actions={[{ label: "Sync now", onClick: onSync }]}>
        Committed. Sync to pull and push when you are ready.
      </Banner>
    </div>
  );
}
