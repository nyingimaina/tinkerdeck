// One workspace's browser tab surface (R1, R3, R4, R5, A4, A7, A8).
//
// The chrome is drawn in HTML above the native child webview: an address bar (ZestTextbox) plus
// Back, Forward and Reload (ZestButton), as the house rule requires (A7). Every control is a real
// keyboard- and pointer-operable control with an accessible name, and the address bar submits the
// typed value through the hook, which refuses non-web schemes and turns other text into a search.

import type { ChangeEvent, KeyboardEvent } from "react";
import ZestButton from "jattac.libs.web.zest-button";
import ZestTextbox from "jattac.libs.web.zest-textbox";
import { MAX_ADDRESS_LENGTH, START_ADDRESS } from "./browserAddress";
import { useWorkspaceBrowser } from "./useWorkspaceBrowser";
import styles from "./WorkspaceBrowser.module.css";

interface Props {
  /** The workspace whose one browser this is (R1). */
  workspaceId: string;
  /** Its Browser tab is selected and its workspace is on screen. */
  active: boolean;
  /** An app overlay covers the page; hide the native pane without offloading (A4). */
  obscured?: boolean;
}

export function WorkspaceBrowser({ workspaceId, active, obscured = false }: Props) {
  const browser = useWorkspaceBrowser({ workspaceId, active, obscured });
  const atStart = browser.state.url.toLowerCase() === START_ADDRESS;

  return (
    <section className={styles.browser} aria-label="Browser" data-active={active ? "true" : "false"}>
      <form
        className={styles.chrome}
        aria-label="Browser navigation"
        onSubmit={(event) => {
          event.preventDefault();
          browser.submit();
        }}
      >
        <div className={styles.nav}>
          <ZestButton
            type="button"
            aria-label="Back"
            title="Back"
            disabled={!browser.state.canBack}
            onClick={browser.back}
            zest={{ buttonStyle: "text", visualOptions: { size: "sm" }, semanticType: "back" }}
          >
            Back
          </ZestButton>
          <ZestButton
            type="button"
            aria-label="Forward"
            title="Forward"
            disabled={!browser.state.canForward}
            onClick={browser.forward}
            zest={{ buttonStyle: "text", visualOptions: { size: "sm" }, semanticType: "next" }}
          >
            Forward
          </ZestButton>
          <ZestButton
            type="button"
            aria-label="Reload"
            title="Reload"
            disabled={!browser.state.live}
            onClick={browser.reload}
            zest={{ buttonStyle: "text", visualOptions: { size: "sm" }, semanticType: "reload" }}
          >
            Reload
          </ZestButton>
        </div>
        <ZestTextbox
          className={styles.address}
          aria-label="Address bar"
          placeholder="Enter an address or search"
          type="text"
          value={browser.address}
          onChange={(event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
            browser.setAddress(event.target.value)
          }
          onKeyDown={(event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
            if (event.key === "Enter") {
              event.preventDefault();
              browser.submit();
            }
          }}
          zest={{ stretch: true, zSize: "sm" }}
          maxLength={MAX_ADDRESS_LENGTH}
          spellCheck={false}
          autoComplete="off"
        />
        {browser.loading && (
          <span className={styles.loading} role="status" aria-live="polite">
            Loading
          </span>
        )}
      </form>

      {browser.error && (
        <p className={styles.error} role="alert">
          {browser.error}
        </p>
      )}

      <div ref={browser.surfaceRef} className={styles.surface}>
        {atStart && !browser.loading && (
          <div className={styles.start}>
            <p className={styles.startTitle}>Browser</p>
            <p className={styles.startHint}>Type an address or a search term above to open a page.</p>
          </div>
        )}
        {browser.showSkeleton && (
          <div className={styles.skeleton} role="status" aria-live="polite">
            <span className={styles.spinner} aria-hidden="true" />
            <span>Loading page…</span>
          </div>
        )}
        {!browser.state.live && !atStart && (
          <div className={styles.paused} role="status">
            This page is paused. Choose the workspace again to reload it.
          </div>
        )}
      </div>
    </section>
  );
}
