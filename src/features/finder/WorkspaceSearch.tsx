import { Command } from "cmdk";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AppDef } from "../../state/model";
import { FinderDialog } from "./FinderDialog";
import { searchRow } from "./rows";
import { ScopeToggle } from "./ScopeToggle";
import { ResultRow } from "./ResultRow";
import { finderRoots, rootPaths } from "./scope";
import { useWorkspaceSearch } from "./useWorkspaceSearch";
import styles from "./Finder.module.css";

interface Props {
  apps: readonly AppDef[];
  currentAppId: string | null;
  allWorkspaces: boolean;
  onToggleScope: () => void;
  onOpen: (path: string, line: number) => void;
  onClose: () => void;
}

/**
 * The Ctrl+Shift+F content search (R2, R3): its own match rows, each naming the workspace and
 * relative path and showing the core's shortened snippet, with the shared scope toggle. A blank
 * term runs no search; a running search shows a loading state and stops when the panel closes.
 */
export function WorkspaceSearch({ apps, currentAppId, allWorkspaces, onToggleScope, onOpen, onClose }: Props) {
  const [term, setTerm] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const roots = useMemo(() => finderRoots(apps, currentAppId, allWorkspaces), [apps, currentAppId, allWorkspaces]);
  const paths = useMemo(() => rootPaths(roots), [roots]);
  const data = useWorkspaceSearch(paths, term, true);
  const rows = useMemo(() => data.hits.map((hit) => searchRow(hit, apps)), [data.hits, apps]);

  useEffect(() => {
    input.current?.focus();
  }, []);

  const blank = term.trim() === "";
  const status = data.error
    ? null
    : blank
      ? "Type a term to search the workspace."
      : data.loading
        ? "Searching…"
        : data.stopped
          ? "Search stopped."
        : rows.length === 0 && !data.truncated
          ? "No matches."
          : "";

  return (
    <FinderDialog label="Search workspace" onClose={onClose}>
      <Command shouldFilter={false} label="Search workspace" className={styles.command}>
        <div className={styles.head}>
          <Command.Input
            ref={input}
            className={styles.search}
            aria-label="Search workspace text"
            placeholder="Type a term to find in files."
            value={term}
            onValueChange={setTerm}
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
        {!blank && data.loading && (
          <button type="button" className={styles.cancel} onClick={onClose}>
            Cancel search
          </button>
        )}
        {data.truncated && (
          <p role="status" className={styles.status}>
            Results were limited.
          </p>
        )}
        {data.unreadable.length > 0 && (
          <p role="status" className={styles.status}>
            Could not search: {data.unreadable.join(", ")}.
          </p>
        )}
        <Command.List className={styles.list} aria-label="Matches">
          {rows.map((row) => (
            <Command.Item
              key={row.key}
              value={row.key}
              onSelect={() => onOpen(row.path, row.line)}
              asChild
            >
              <ResultRow
                workspaceName={row.workspaceName}
                relative={row.relative}
                fullPath={`${row.path}:${row.line}`}
                snippet={row.snippet}
              />
            </Command.Item>
          ))}
        </Command.List>
      </Command>
    </FinderDialog>
  );
}
