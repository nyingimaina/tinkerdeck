import { useState } from "react";
import ZestButton from "jattac.libs.web.zest-button";
import ZestTabs from "jattac.libs.web.zest-tabs";
import type { ShellInfo } from "../../api/tauri";
import type { Theme } from "../../themes/types";
import type { UpdatePhase } from "../../state/useUpdates";
import { Dialog } from "../apps/Dialog";
import { HakiriSettingsBody } from "../hakiri/HakiriSettings";
import { ThemePickerPanel } from "../themes/ThemePicker";
import { UpdateSettingsBlock } from "../updates/UpdateUI";
import styles from "./SettingsDialog.module.css";

export type SettingsTab = "appearance" | "motion" | "git" | "updates";

const TABS: { value: SettingsTab; label: string }[] = [
  { value: "appearance", label: "Appearance" },
  { value: "motion", label: "Motion" },
  { value: "git", label: "Git" },
  { value: "updates", label: "Updates" },
];

export interface SettingsDialogProps {
  /** The tab shown on open; revoked Hakiri entry points open the Git tab (R9). */
  initialTab?: SettingsTab;
  onClose: () => void;
  // Appearance
  shell: string;
  shells: ShellInfo[];
  onShellChange: (id: string) => void;
  themeKind: "light" | "dark";
  onToggleTheme: () => void;
  themes: Theme[];
  activeThemeId: string;
  onSelectTheme: (id: string) => void;
  onRemoveTheme: (id: string) => void;
  onImportTheme: (text: string, fileName: string) => Promise<string | null>;
  onFindThemes: () => void;
  // Motion
  workspaceSwitchAnimation: boolean;
  tabSwitchAnimation: boolean;
  onWorkspaceSwitchAnimation: (on: boolean) => void;
  onTabSwitchAnimation: (on: boolean) => void;
  resourceReadout: boolean;
  onResourceReadout: (on: boolean) => void;
  // Updates
  version: string;
  autoCheck: boolean;
  phase: UpdatePhase;
  upToDate: boolean;
  available: string | null;
  updateError: string | null;
  onAutoCheck: (on: boolean) => void;
  onCheckNow: () => void;
}

/**
 * The single home for config-backed settings (R9): Appearance, Motion, Git (Hakiri) and Updates.
 * Panels mount on first visit and stay mounted hidden, so switching tabs keeps drafts and never
 * repeats the one-time Hakiri status/model requests (A3).
 */
export function SettingsDialog({
  initialTab = "appearance",
  onClose,
  shell,
  shells,
  onShellChange,
  themeKind,
  onToggleTheme,
  themes,
  activeThemeId,
  onSelectTheme,
  onRemoveTheme,
  onImportTheme,
  onFindThemes,
  workspaceSwitchAnimation,
  tabSwitchAnimation,
  onWorkspaceSwitchAnimation,
  onTabSwitchAnimation,
  resourceReadout,
  onResourceReadout,
  version,
  autoCheck,
  phase,
  upToDate,
  available,
  updateError,
  onAutoCheck,
  onCheckNow,
}: SettingsDialogProps) {
  const [active, setActive] = useState<SettingsTab>(initialTab);
  const [visited, setVisited] = useState<Set<SettingsTab>>(() => new Set([initialTab]));
  const shellKnown = shells.length === 0 || shells.some((s) => s.id === shell);

  const selectTab = (next: SettingsTab) => {
    setActive(next);
    setVisited((prev) => (prev.has(next) ? prev : new Set(prev).add(next)));
  };

  return (
    <Dialog title="Settings" actions={[{ label: "Close", onClick: onClose }]}>
      <div className={styles.settings}>
        <ZestTabs
          id="settings-tabs"
          items={TABS}
          activeValue={active}
          onChange={(value) => selectTab(value as SettingsTab)}
        />
        <div className={styles.panels}>
          {visited.has("appearance") && (
            <section
              role="tabpanel"
              aria-label="Appearance"
              className={styles.panel}
              hidden={active !== "appearance"}
            >
              <div className={styles.field}>
                <label htmlFor="settings-shell">Shell</label>
                <select
                  id="settings-shell"
                  className={styles.select}
                  value={shell}
                  onChange={(e) => onShellChange(e.target.value)}
                >
                  {!shellKnown && <option value={shell}>{shell} (not found)</option>}
                  {(shells.length > 0 ? shells : [{ id: shell, name: shell, path: "" }]).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className={styles.field}>
                <span className={styles.label}>Theme</span>
                <ThemePickerPanel
                  themes={themes}
                  activeId={activeThemeId}
                  onSelect={onSelectTheme}
                  onRemove={onRemoveTheme}
                  onImportText={onImportTheme}
                  onFind={onFindThemes}
                />
              </div>

              <div className={styles.field}>
                <span className={styles.label}>Light or dark</span>
                <ZestButton
                  type="button"
                  onClick={onToggleTheme}
                  aria-label="Toggle theme"
                  title="Toggle light and dark (Ctrl+Alt+T)"
                  zest={{ buttonStyle: "outline", visualOptions: { size: "sm", stretch: true } }}
                >
                  {themeKind === "dark" ? "☀" : "☾"} Switch to {themeKind === "dark" ? "light" : "dark"} theme
                </ZestButton>
              </div>
            </section>
          )}

          {visited.has("motion") && (
            <section role="tabpanel" aria-label="Motion" className={styles.panel} hidden={active !== "motion"}>
              <label className={styles.check}>
                <input
                  type="checkbox"
                  checked={workspaceSwitchAnimation}
                  onChange={(e) => onWorkspaceSwitchAnimation(e.target.checked)}
                />
                <span>Workspace switch animation</span>
              </label>
              <p className={styles.hint}>Plays an exit and entry animation when switching between workspaces.</p>
              <label className={styles.check}>
                <input
                  type="checkbox"
                  checked={tabSwitchAnimation}
                  onChange={(e) => onTabSwitchAnimation(e.target.checked)}
                />
                <span>Tab switch animation</span>
              </label>
              <p className={styles.hint}>Plays an exit and entry animation when switching tabs in a workspace.</p>
              <p className={styles.hint}>
                Animations are always off while the operating system asks for reduced motion.
              </p>
              <label className={styles.check}>
                <input
                  type="checkbox"
                  checked={resourceReadout}
                  onChange={(e) => onResourceReadout(e.target.checked)}
                />
                <span>Resource usage readout</span>
              </label>
              <p className={styles.hint}>
                Shows Tinkerdeck&apos;s CPU and memory usage in the footer; click it to see the breakdown.
              </p>
            </section>
          )}

          {visited.has("git") && (
            <section role="tabpanel" aria-label="Git" className={styles.panel} hidden={active !== "git"}>
              <HakiriSettingsBody />
            </section>
          )}

          {visited.has("updates") && (
            <section role="tabpanel" aria-label="Updates" className={styles.panel} hidden={active !== "updates"}>
              <UpdateSettingsBlock
                version={version}
                autoCheck={autoCheck}
                phase={phase}
                upToDate={upToDate}
                available={available}
                error={updateError}
                onAutoCheck={onAutoCheck}
                onCheckNow={onCheckNow}
              />
            </section>
          )}
        </div>
      </div>
    </Dialog>
  );
}
