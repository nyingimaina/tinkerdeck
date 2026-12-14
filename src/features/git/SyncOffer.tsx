// The post-commit Sync offer (R3).
//
// After a successful commit the shell closes the Git drawer and shows this offer outside it, so the
// next step is not hidden with the sidebar. It never syncs on its own: the only network action is the
// developer choosing the named Sync control here, which runs the same pull-then-push sync as the Git
// bar. It renders the shared Banner component, role=alert and named action (R3, USR-006), and wraps
// it in a disabled fieldset while another Git operation holds the repository's single slot (R15).
import { Banner } from "../apps/Banner";
import styles from "./Git.module.css";

interface Props {
  /** Runs the existing pull-then-push Sync; never called automatically. */
  onSync: () => void;
  /** True while another Git operation is running: Sync cannot start a second one (R15). */
  busy?: boolean;
}

export function SyncOffer({ onSync, busy = false }: Props) {
  return (
    <div className={styles.syncOffer}>
      <fieldset className={styles.syncOfferGroup} disabled={busy}>
        <Banner kind="info" actions={[{ label: "Sync now", onClick: () => busy || onSync() }]}>
          Committed. Sync to pull and push when you are ready.
          {busy ? " A Git operation is running." : ""}
        </Banner>
      </fieldset>
    </div>
  );
}
