import { Command } from "cmdk";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AppDef } from "../../state/model";
import { FinderDialog } from "./FinderDialog";
import { fileRow, filterFileRows, RESULT_LIMIT } from "./rows";
import { ScopeToggle } from "./ScopeToggle";
import { ResultRow } from "./ResultRow";
import { finderRoots, rootPaths } from "./scope";
import { useQuickOpen } from "./useQuickOpen";
import styles from "./Finder.module.css";

interface Props {
  apps: readonly AppDef[];
  currentAppId: string | null;
  allWorkspaces: boolean;
  onToggleScope: () => void;
  onOpen: (path: string) => void;
  onClose: () => void;
}

/**
 * The Ctrl+P quick-file picker (R1, R3): its own file rows, filtered as the user types, each
 * naming the workspace and relative path, with the shared scope toggle and a chosen file handed
 * back to the editor. A blank query shows a hint instead of dumping the whole tree.
 */
export function QuickOpen({ apps, currentAppId, allWorkspaces, onToggleScope, onOpen, onClose }: Props) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const roots = useMemo(() => finderRoots(apps, currentAppId, allWorkspaces), [apps, currentAppId, allWorkspaces]);
  const paths = useMemo(() => rootPaths(roots), [roots]);
  // Start the index only after the first non-blank query, so opening Ctrl+P walks nothing (A3).
  const data = useQuickOpen(paths, query.trim() !== "");
  const allRows = useMemo(() => data.files.map((file) => fileRow(file, apps)), [data.files, apps]);
  const { rows, limited } = useMemo(() => filterFileRows(allRows, query, RESULT_LIMIT), [allRows, query]);

  useEffect(() => {
    input.current?.focus();
  }, []);

  const status = data.error
    ? null
    : query.trim() === ""
      ? "Start typing to find a file."
      : data.loading
        ? "Loading files…"
        : rows.length === 0 && !data.truncated
          ? "No files match."
          : "";

  return (
    <FinderDialog label="Quick open file" onClose={onClose}>
      <Command shouldFilter={false} label="Quick open file" className={styles.command}>
        <div className={styles.head}>
          <Command.Input
            ref={input}
            className={styles.search}
            aria-label="Search files"
            placeholder="Type a file name."
            value={query}
            onValueChange={setQuery}
          />
          <ScopeToggle all={allWorkspaces} onToggle={onToggleScope} />
        </div>
        {data.error && (
          <p role="alert" className={styles.error}>
            {data.error}
          </p>
        )}
        {status && (
          <p role="status" className={styles.status}>
            {status}
          </p>
        )}
        {limited && (
          <p role="status" className={styles.status}>
            Showing the first {RESULT_LIMIT} matches.
          </p>
        )}
        {data.truncated && (
          <p role="status" className={styles.status}>
            The file index is limited, so some files may be missing.
          </p>
        )}
        {data.unreadable.length > 0 && (
          <p role="status" className={styles.status}>
            Could not search: {data.unreadable.join(", ")}.
          </p>
        )}
        <Command.List className={styles.list} aria-label="Files">
          {rows.map((row) => (
            <Command.Item key={row.key} value={row.key} onSelect={() => onOpen(row.path)} asChild>
              <ResultRow workspaceName={row.workspaceName} relative={row.relative} fullPath={row.path} />
            </Command.Item>
          ))}
        </Command.List>
      </Command>
    </FinderDialog>
  );
}
