import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import ZestButton from "jattac.libs.web.zest-button";
import ZestTextbox from "jattac.libs.web.zest-textbox";
import { qualityApi, type Rule, type RuleInput, type RuleScope, type RulesView } from "../../api/quality";
import { errorText } from "../../api/tauri";
import { trackTask } from "../../shared/tasks/trackTask";
import { AREAS } from "./chartStyle";
import styles from "./Quality.module.css";

/** The core's limits; it validates again, these only stop typing past them. */
const MAX_ID = 64;
const MAX_TEXT = 300;

interface Editing {
  scope: RuleScope;
  /** The id being replaced; null for a new rule. */
  originalId: string | null;
  rule: RuleInput;
  /** True once the id was typed, so it is no longer suggested from the wording. */
  idTouched: boolean;
  /** True once an area was picked, so a shipped rule's area is no longer filled in. */
  areaTouched: boolean;
}

const slug = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .slice(0, 5)
    .join("-")
    .slice(0, MAX_ID);

type FieldEvent = ChangeEvent<HTMLInputElement | HTMLTextAreaElement>;

interface Props {
  workspaceId: string;
  /** Changes when the core saved rules on its own, so the list is read again. */
  reloadKey: number;
}

/** Both rule layers in plain words: add, edit, delete, and switch shipped rules (R3, R4, R5). */
export function RulesEditor({ workspaceId, reloadKey }: Props) {
  const [view, setView] = useState<RulesView | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Set by a save that had no area picked; the message goes once one is.
  const [noArea, setNoArea] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  // Only the newest answer is shown, so a slow load never undoes a later change.
  const latest = useRef(0);

  const apply = async (label: "Loading rules" | "Saving rules", call: () => Promise<RulesView>): Promise<boolean> => {
    const turn = ++latest.current;
    setBusy(true);
    setProblem(null);
    try {
      const next = await trackTask({ label, workspaceId }, call);
      if (turn === latest.current) setView(next);
      return true;
    } catch (e) {
      setProblem(errorText(e));
      return false;
    } finally {
      if (turn === latest.current) setBusy(false);
    }
  };

  useEffect(() => {
    void apply("Loading rules", () => qualityApi.rules(workspaceId));
  }, [workspaceId, reloadKey]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    const { scope, originalId, rule } = editing;
    if (!rule.area) {
      setNoArea(true);
      return;
    }
    if (await apply("Saving rules", () => qualityApi.saveRule(scope, workspaceId, originalId, rule))) setEditing(null);
  };

  const change = (part: Partial<RuleInput>) =>
    setEditing((now) => {
      if (!now) return now;
      const rule = { ...now.rule, ...part };
      const idTouched = now.idTouched || part.id !== undefined;
      if (!idTouched && part.text !== undefined) rule.id = slug(part.text);
      const areaTouched = now.areaTouched || part.area !== undefined;
      // A new rule that replaces a shipped one starts in that rule's area (R7).
      if (!areaTouched && now.originalId === null) {
        const id = rule.id.toLowerCase();
        rule.area = view?.defaults.find((d) => d.rule.id.toLowerCase() === id)?.rule.area ?? "";
      }
      return { ...now, rule, idTouched, areaTouched };
    });

  const startNew = () => {
    setProblem(null);
    setNoArea(false);
    const rule = { id: "", text: "", severity: "medium", check: "", area: "" };
    setEditing({ scope: "workspace", originalId: null, idTouched: false, areaTouched: false, rule });
  };

  const own = (scope: RuleScope, rule: Rule, note: string | null) => {
    const key = `${scope}:${rule.id}`;
    return (
      <li key={key} className={styles.card}>
        <RuleWords rule={rule} />
        {note && <span className={styles.hint}>{note}</span>}
        <div className={styles.actions}>
          <ZestButton
            type="button"
            disabled={busy}
            aria-label={`Edit ${scope} rule ${rule.id}`}
            zest={{ buttonStyle: "outline", visualOptions: { size: "sm" } }}
            onClick={() => {
              setProblem(null);
              setNoArea(false);
              const typed = { ...rule, area: rule.area ?? "" };
              setEditing({ scope, originalId: rule.id, idTouched: true, areaTouched: true, rule: typed });
            }}
          >
            Edit
          </ZestButton>
          <ZestButton
            type="button"
            disabled={busy}
            aria-label={`${confirming === key ? "Confirm delete" : "Delete"} ${scope} rule ${rule.id}`}
            // The second press is the confirmation, so it must not be swallowed as a rage click.
            zest={{ buttonStyle: "outline", visualOptions: { size: "sm" }, busyOptions: { preventRageClick: false, handleInternally: false } }}
            onClick={() => {
              if (confirming !== key) {
                setConfirming(key);
                return;
              }
              setConfirming(null);
              void apply("Saving rules", () => qualityApi.deleteRule(scope, workspaceId, rule.id));
            }}
          >
            {confirming === key ? "Confirm delete" : "Delete"}
          </ZestButton>
        </div>
      </li>
    );
  };

  const replaced = "Replaced in this workspace by the workspace rule with the same id.";
  const replacedByGlobal = "Replaced by your global rule with the same id.";
  const noteFor = (ruleId: string) => {
    const key = ruleId.toLowerCase();
    if ((view?.workspace ?? []).some((rule) => rule.id.toLowerCase() === key)) return replaced;
    if ((view?.global ?? []).some(({ rule }) => rule.id.toLowerCase() === key)) return replacedByGlobal;
    return replaced;
  };

  return (
    <div className={styles.stack}>
      {view?.notice && (
        <p className={styles.error} role="alert">
          {view.notice}
        </p>
      )}
      {problem && (
        <p className={styles.error} role="alert">
          {problem}
        </p>
      )}
      {!view && !problem && <p role="status">Loading rules…</p>}

      {editing ? (
        <form className={styles.stack} aria-label={editing.originalId ? "Edit rule" : "New rule"} onSubmit={(e) => void submit(e)}>
          <label className={styles.field}>
            <span>The rule in plain words (required)</span>
            <ZestTextbox
              aria-label="Rule wording"
              value={editing.rule.text}
              placeholder="Do not log personal data."
              maxLength={MAX_TEXT}
              autoFocus
              zest={{ stretch: true, zSize: "sm" }}
              onChange={(e: FieldEvent) => change({ text: e.target.value })}
            />
          </label>
          <label className={styles.field}>
            <span>How it is judged (required)</span>
            <ZestTextbox
              aria-label="Rule check"
              value={editing.rule.check}
              placeholder="A changed line writes a name or email to a log."
              maxLength={MAX_TEXT}
              zest={{ stretch: true, zSize: "sm" }}
              onChange={(e: FieldEvent) => change({ check: e.target.value })}
            />
          </label>
          <div className={styles.grid}>
            <label className={styles.field}>
              <span>Id (required)</span>
              <ZestTextbox
                aria-label="Rule id"
                value={editing.rule.id}
                maxLength={MAX_ID}
                spellCheck={false}
                zest={{ stretch: true, zSize: "sm" }}
                onChange={(e: FieldEvent) => change({ id: e.target.value })}
              />
            </label>
            <div className={styles.field}>
              <label className={styles.field}>
                <span>Area (required)</span>
                <select
                  className={styles.select}
                  value={editing.rule.area}
                  aria-invalid={noArea && !editing.rule.area}
                  aria-describedby={noArea && !editing.rule.area ? `area-missing-${workspaceId}` : undefined}
                  onChange={(e) => change({ area: e.target.value })}
                >
                  <option value="" disabled>
                    Choose an area…
                  </option>
                  {AREAS.map((area) => (
                    <option key={area.value} value={area.value}>
                      {area.label}
                    </option>
                  ))}
                </select>
              </label>
              {noArea && !editing.rule.area && (
                <span id={`area-missing-${workspaceId}`} className={styles.error} role="alert">
                  Pick an area: Security, Health or Efficiency.
                </span>
              )}
            </div>
            <label className={styles.field}>
              <span>Severity</span>
              <select className={styles.select} value={editing.rule.severity} onChange={(e) => change({ severity: e.target.value })}>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </label>
            {editing.originalId === null && (
              <label className={styles.field}>
                <span>Applies to</span>
                <select
                  className={styles.select}
                  value={editing.scope}
                  onChange={(e) => setEditing({ ...editing, scope: e.target.value as RuleScope })}
                >
                  <option value="workspace">This workspace only</option>
                  <option value="global">Every workspace</option>
                </select>
              </label>
            )}
          </div>
          <div className={styles.actions}>
            <ZestButton type="submit" disabled={busy}>
              Save rule
            </ZestButton>
            <ZestButton
              type="button"
              zest={{ buttonStyle: "outline" }}
              onClick={() => {
                setProblem(null);
                setEditing(null);
              }}
            >
              Cancel
            </ZestButton>
          </div>
        </form>
      ) : (
        <div className={styles.actions}>
          <ZestButton type="button" disabled={!view} onClick={startNew}>
            Add rule
          </ZestButton>
        </div>
      )}

      {view && (
        <>
          <section className={styles.stack} aria-label="This workspace's rules">
            <h3 className={styles.heading}>This workspace</h3>
            {view.workspace.length === 0 && <p className={styles.hint}>No rules of its own yet; global rules apply.</p>}
            <ul className={styles.list}>{view.workspace.map((rule) => own("workspace", rule, null))}</ul>
          </section>
          <section className={styles.stack} aria-label="Your global rules">
            <h3 className={styles.heading}>Your global rules</h3>
            {view.global.length === 0 && <p className={styles.hint}>No global rules of your own yet.</p>}
            <ul className={styles.list}>
              {view.global.map(({ rule, overridden }) => own("global", rule, overridden ? replaced : null))}
            </ul>
          </section>
          <section className={styles.stack} aria-label="Shipped rules">
            <h3 className={styles.heading}>Shipped rules</h3>
            <ul className={styles.list}>
              {view.defaults.map(({ rule, enabled, overridden }) => (
                <li key={rule.id} className={styles.card}>
                  <RuleWords rule={rule} />
                  {overridden && <span className={styles.hint}>{noteFor(rule.id)}</span>}
                  <label className={styles.choice}>
                    <input
                      type="checkbox"
                      checked={enabled}
                      disabled={busy}
                      aria-label={`Use shipped rule ${rule.id}`}
                      onChange={(e) => {
                        const on = e.target.checked;
                        void apply("Saving rules", () => qualityApi.setDefaultEnabled(workspaceId, rule.id, on));
                      }}
                    />
                    Switched on
                  </label>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

function RuleWords({ rule }: { rule: Rule }) {
  return (
    <>
      <span className={`${styles.badge} ${styles[rule.severity]}`}>{rule.severity}</span>
      <span className={styles.hint}>Area: {AREAS.find((a) => a.value === rule.area)?.label ?? "No area yet"}</span>
      <strong>{rule.text}</strong>
      <span>Judged by: {rule.check}</span>
      <span className={styles.path}>{rule.id}</span>
    </>
  );
}
