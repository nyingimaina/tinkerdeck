import { useMemo, useState, type MouseEvent as ReactMouseEvent } from "react";
import { relativeTime } from "../../state/home";
import { graphRows, statusWord, type Branches, type CommitFile, type CommitInfo } from "../../state/git";
import { GitContextMenu, type GitMenuItem, type GitMenuTarget } from "./GitContextMenu";
import { copyText } from "../explorer/clipboard";
import styles from "./Git.module.css";

const LANE = 14;
const ROW = 34;
const COLORS = ["#38bdf8", "#34d399", "#f59e0b", "#f472b6", "#a78bfa", "#fb7185", "#22d3ee", "#a3e635"];
const color = (i: number) => COLORS[i % COLORS.length];

export type BranchAction = "switch" | "rename" | "delete" | "merge";
export type CommitAction = "branch" | "branch-here" | "tag" | "checkout" | "merge";
export type TagAction = "push" | "delete" | "delete-remote";

interface Props {
  commits: CommitInfo[] | null;
  loadFiles: (hash: string) => Promise<CommitFile[]>;
  /** Loaded once when History opens, so a label can be told apart from a remote label (R7). */
  branches?: Branches | null;
  /** True in detached HEAD, so the current commit also offers "New branch here" (R2, R7). */
  detached?: boolean;
  /** The detached HEAD's short hash, to mark which commit is the current one (R2, R7). */
  head?: string | null;
  /** True while a Git operation runs, so another action cannot start from a menu (R15). */
  busy?: boolean;
  onBranchAction?: (action: BranchAction, name: string) => void;
  onCommitAction?: (action: CommitAction, hash: string) => void;
  onTagAction?: (action: TagAction, name: string) => void;
}

const TAG_PREFIX = "tag: ";

export function HistoryView({
  commits,
  loadFiles,
  branches,
  detached = false,
  head = null,
  busy = false,
  onBranchAction,
  onCommitAction,
  onTagAction,
}: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const [files, setFiles] = useState<Record<string, CommitFile[] | "error">>({});
  const graph = useMemo(() => graphRows(commits ?? []), [commits]);
  const local = useMemo(() => new Set(branches?.local ?? []), [branches]);

  // Clicking or activating a local branch or tag label opens the same menu as its right-click /
  // keyboard path, so the label is a real control rather than a button that silently no-ops (R7).
  const openLabelMenu = (e: ReactMouseEvent<HTMLButtonElement>) => {
    const node = e.currentTarget;
    const rect = node.getBoundingClientRect();
    node.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: rect.left + 8,
        clientY: rect.top + 8,
      }),
    );
  };

  const itemsFor = (target: GitMenuTarget): GitMenuItem[] => {
    if (target.kind === "commit") {
      const items: GitMenuItem[] = [
        {
          id: "branch",
          label: "New branch from this commit",
          disabled: busy,
          onSelect: () => onCommitAction?.("branch", target.name),
        },
        {
          id: "tag",
          label: "New tag on this commit",
          disabled: busy,
          onSelect: () => onCommitAction?.("tag", target.name),
        },
      ];
      // In detached HEAD the current commit also offers the way back onto a branch (R7).
      if (detached && !!head && (target.name === head || target.name.startsWith(head))) {
        items.push({
          id: "branch-here",
          label: "New branch here",
          disabled: busy,
          onSelect: () => onCommitAction?.("branch-here", target.name),
        });
      }
      // Check out any commit; merging a commit needs a checked-out branch to merge into (R1).
      items.push({
        id: "checkout",
        label: "Check out this commit",
        disabled: busy,
        onSelect: () => onCommitAction?.("checkout", target.name),
      });
      if (!detached) {
        items.push({
          id: "merge",
          label: "Merge into current branch",
          disabled: busy,
          onSelect: () => onCommitAction?.("merge", target.name),
        });
      }
      items.push({
        id: "copy-hash",
        label: "Copy commit hash",
        onSelect: () => void copyText(target.name),
      });
      return items;
    }
    if (target.kind === "branch") {
      const items: GitMenuItem[] = [
        {
          id: "switch",
          label: "Switch",
          disabled: target.name === branches?.current || busy,
          onSelect: () => onBranchAction?.("switch", target.name),
        },
        {
          id: "rename",
          label: "Rename",
          disabled: busy,
          onSelect: () => onBranchAction?.("rename", target.name),
        },
      ];
      // The checked-out branch can never be deleted, so it is not offered (R2, R7).
      if (target.name !== branches?.current) {
        items.push({
          id: "delete",
          label: "Delete",
          disabled: busy,
          onSelect: () => onBranchAction?.("delete", target.name),
        });
      }
      // Merging a branch into itself, or on a detached HEAD, does not apply, so it is not offered (R1).
      if (!detached && target.name !== branches?.current) {
        items.push({
          id: "merge",
          label: "Merge into current branch",
          disabled: busy,
          onSelect: () => onBranchAction?.("merge", target.name),
        });
      }
      items.push({
        id: "copy-branch",
        label: "Copy branch name",
        onSelect: () => void copyText(target.name),
      });
      return items;
    }
    if (target.kind === "tag") {
      return [
        { id: "push", label: "Push tag", disabled: busy, onSelect: () => onTagAction?.("push", target.name) },
        { id: "delete", label: "Delete tag", disabled: busy, onSelect: () => onTagAction?.("delete", target.name) },
        {
          id: "delete-remote",
          label: "Delete tag on remote",
          disabled: busy,
          onSelect: () => onTagAction?.("delete-remote", target.name),
        },
        {
          id: "copy-tag",
          label: "Copy tag name",
          onSelect: () => void copyText(target.name),
        },
      ];
    }
    if (target.kind === "remote-ref") {
      return [
        {
          id: "copy-ref",
          label: "Copy ref name",
          onSelect: () => void copyText(target.name),
        },
      ];
    }
    return [];
  };

  if (!commits) return <p className={styles.muted}>Loading history…</p>;
  if (commits.length === 0) return <p className={styles.muted}>No commits yet.</p>;

  const width = Math.max(1, graph.maxLanes) * LANE + 8;
  const x = (col: number) => col * LANE + LANE / 2 + 2;

  const toggle = async (hash: string) => {
    setOpen((o) => (o === hash ? null : hash));
    if (!files[hash]) {
      try {
        const f = await loadFiles(hash);
        setFiles((m) => ({ ...m, [hash]: f }));
      } catch {
        setFiles((m) => ({ ...m, [hash]: "error" }));
      }
    }
  };

  return (
    <GitContextMenu label="Git actions" itemsFor={itemsFor}>
      <ol className={styles.history} aria-label="Commit history" aria-busy={busy}>
        {graph.rows.map((r) => {
          const mid = ROW / 2;
          const isLocal = (ref: string) => local.has(ref) && !ref.startsWith("tag: ");
          return (
            <li key={r.commit.hash}>
              <div className={styles.commitLine}>
                <button
                  className={styles.commitRow}
                  data-git-kind="commit"
                  data-git-name={r.commit.hash}
                  onClick={() => toggle(r.commit.hash)}
                  aria-expanded={open === r.commit.hash}
                >
                  <svg width={width} height={ROW} className={styles.graph} aria-hidden="true">
                    {r.before.map((h, i) =>
                      h ? <line key={`t${i}`} x1={x(i)} y1={0} x2={x(i)} y2={mid} stroke={color(i)} strokeWidth={2} /> : null,
                    )}
                    {r.after.map((h, i) =>
                      h && !r.parentCols.includes(i) ? (
                        <line key={`b${i}`} x1={x(i)} y1={mid} x2={x(i)} y2={ROW} stroke={color(i)} strokeWidth={2} />
                      ) : null,
                    )}
                    {r.parentCols.map((c, i) => (
                      <line key={`p${i}`} x1={x(r.col)} y1={mid} x2={x(c)} y2={ROW} stroke={color(c)} strokeWidth={2} />
                    ))}
                    <circle cx={x(r.col)} cy={mid} r={r.commit.parents.length > 1 ? 4 : 5} fill={color(r.col)} stroke="var(--panel)" strokeWidth={2} />
                  </svg>
                  <span className={styles.subject}>{r.commit.subject}</span>
                </button>
                {r.commit.refs.length > 0 && (
                  <span className={styles.refs}>
                    {r.commit.refs.map((ref) => {
                      if (isLocal(ref)) {
                        return (
                          <button
                            key={ref}
                            type="button"
                            className={styles.ref}
                            data-git-kind="branch"
                            data-git-name={ref}
                            aria-label={ref}
                            aria-haspopup="menu"
                            onClick={openLabelMenu}
                          >
                            {ref}
                          </button>
                        );
                      }
                      // A tag label is its own focusable control too, named without the prefix so
                      // its actions use the tag's real name (R6, R7).
                      if (ref.startsWith(TAG_PREFIX)) {
                        const tag = ref.slice(TAG_PREFIX.length);
                        return (
                          <button
                            key={ref}
                            type="button"
                            className={styles.ref}
                            data-git-kind="tag"
                            data-git-name={tag}
                            aria-label={ref}
                            aria-haspopup="menu"
                            onClick={openLabelMenu}
                          >
                            {ref}
                          </button>
                        );
                      }
                      return (
                        <button
                          key={ref}
                          type="button"
                          className={styles.ref}
                          data-git-kind="remote-ref"
                          data-git-name={ref}
                          aria-label={ref}
                          aria-haspopup="menu"
                          onClick={openLabelMenu}
                        >
                          {ref}
                        </button>
                      );
                    })}
                  </span>
                )}
                <span className={styles.meta}>
                  {r.commit.short} · {r.commit.author} · {relativeTime(r.commit.date)}
                </span>
              </div>
              {open === r.commit.hash && (
                <ul className={styles.commitFiles}>
                  {!files[r.commit.hash] && <li className={styles.muted}>Loading files…</li>}
                  {files[r.commit.hash] === "error" && <li className={styles.muted}>Could not read the files.</li>}
                  {Array.isArray(files[r.commit.hash]) &&
                    (files[r.commit.hash] as CommitFile[]).map((f) => (
                      <li key={`${f.status}${f.path}`}>
                        <span className={styles.badge} title={statusWord(f.status)}>
                          {f.status}
                        </span>{" "}
                        {f.path}
                      </li>
                    ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
    </GitContextMenu>
  );
}
