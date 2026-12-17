import { appButton, isExecutable, rollup, type AppDef, type TermState } from "../../state/model";
import { homeSections, relativeTime } from "../../state/home";
import { consoleId } from "../../state/console";
import { WorkspaceContextMenu } from "../apps/WorkspaceContextMenu";
import { StatusDot } from "../terminals/StatusDot";
import styles from "./HomeScreen.module.css";

interface Props {
  workspaces: AppDef[];
  stateOf: (terminalId: string) => TermState;
  /** root folder -> exists on disk (missing keys are treated as existing). */
  folderExists: Record<string, boolean>;
  onOpen: (workspaceId: string) => void;
  onStartAll: (workspaceId: string) => void;
  onStopAll: (workspaceId: string) => void;
  onToggleFavourite: (workspaceId: string) => void;
  /** Workspace context-menu actions that reuse the app's existing workspace handlers (R3). */
  onEdit?: (workspaceId: string) => void;
  onReveal?: (workspaceId: string) => void;
  onDelete?: (workspaceId: string) => void;
  onAdd: () => void;
  onOpenFolder: () => void;
  /** Extra terminal ids of a workspace (its console instances) that count as running. */
  consoleIdsOf?: (workspaceId: string) => string[];
}

type CardProps = Pick<Props, "stateOf" | "folderExists" | "onOpen" | "onStartAll" | "onStopAll" | "onToggleFavourite" | "consoleIdsOf"> & {
  workspace: AppDef;
  showTime?: boolean;
};

// Module-level components: defining them inside HomeScreen would remount every card on each render.
function Card({ workspace, showTime, stateOf, folderExists, onOpen, onStartAll, onStopAll, onToggleFavourite, consoleIdsOf }: CardProps) {
  // The dot and the Start all / Stop all state follow only executable terminals (R11); a
  // terminal marked non-executable never turns the card green or flips it to Stop. Consoles are
  // not configured terminals and keep counting as before.
  const executable = workspace.terminals.filter(isExecutable);
  const states = executable.map((t) => stateOf(t.id));
  const upCount = [...executable.map((t) => t.id), consoleId(workspace.id), ...(consoleIdsOf?.(workspace.id) ?? [])].filter((id) => {
    const s = stateOf(id);
    return s.kind === "running" || s.kind === "detached" || s.kind === "starting";
  }).length;
  const missing = folderExists[workspace.root] === false;
  return (
    <div className={`${styles.card} ${missing ? styles.missing : ""}`} data-workspace={workspace.id}>
      <button className={styles.cardMain} onClick={() => onOpen(workspace.id)} aria-label={`Open ${workspace.name}`}>
        <span className={styles.cardTitle}>
          <StatusDot rollup={rollup(states)} />
          <span className={styles.name}>{workspace.name}</span>
        </span>
        <span className={styles.root} title={workspace.root}>
          {workspace.root}
        </span>
        <span className={styles.sub}>
          {missing ? "Folder not found" : upCount > 0 ? `${upCount} running` : `${workspace.terminals.length} terminal${workspace.terminals.length === 1 ? "" : "s"}`}
          {showTime && workspace.lastOpened ? ` · ${relativeTime(workspace.lastOpened)}` : ""}
        </span>
      </button>
      <div className={styles.cardActions}>
        <button
          className={`${styles.star} ${workspace.favourite ? styles.starOn : ""}`}
          aria-label={workspace.favourite ? `Remove ${workspace.name} from favourites` : `Add ${workspace.name} to favourites`}
          aria-pressed={!!workspace.favourite}
          onClick={() => onToggleFavourite(workspace.id)}
        >
          {workspace.favourite ? "★" : "☆"}
        </button>
        {appButton(states) === "stop" || upCount > 0 ? (
          <button onClick={() => onStopAll(workspace.id)} aria-label={`Stop all in ${workspace.name}`}>
            ■ Stop all
          </button>
        ) : (
          <button disabled={missing || workspace.terminals.length === 0} onClick={() => onStartAll(workspace.id)} aria-label={`Start all in ${workspace.name}`}>
            ▶ Start all
          </button>
        )}
      </div>
    </div>
  );
}

function Section({ title, list, showTime, ...card }: Omit<CardProps, "workspace" | "showTime"> & { title: string; list: AppDef[]; showTime?: boolean }) {
  if (list.length === 0) return null;
  return (
    <section className={styles.section} aria-label={title}>
      <h3>{title}</h3>
      <div className={styles.grid}>
        {list.map((a) => (
          <Card key={a.id} workspace={a} showTime={showTime} {...card} />
        ))}
      </div>
    </section>
  );
}

export function HomeScreen({
  workspaces,
  onAdd,
  onOpenFolder,
  onEdit,
  onReveal,
  onDelete,
  ...card
}: Props) {
  const { running, favourites, recent } = homeSections(workspaces, card.stateOf, card.consoleIdsOf);

  return (
    <WorkspaceContextMenu
      workspaces={workspaces}
      stateOf={card.stateOf}
      consoleIdsOf={card.consoleIdsOf}
      folderExists={card.folderExists}
      onOpen={card.onOpen}
      onEdit={(workspaceId) => onEdit?.(workspaceId)}
      onStartAll={card.onStartAll}
      onStopAll={card.onStopAll}
      onToggleFavourite={card.onToggleFavourite}
      onReveal={onReveal ? (workspaceId) => onReveal(workspaceId) : undefined}
      onDelete={(workspaceId) => onDelete?.(workspaceId)}
    >
      <div className={styles.home}>
        <h2 className={styles.title}>Home</h2>
        <Section title="Running now" list={running} {...card} />
        <Section title="Favourites" list={favourites} {...card} />
        <Section title="Recent" list={recent} showTime {...card} />
        {favourites.length === 0 && recent.length === 0 && running.length === 0 && (
          <p className={styles.hint}>Star a workspace to pin it here. Recently opened workspaces show up automatically.</p>
        )}
        <section className={styles.section} aria-label="Add">
          <h3>Add</h3>
          <div className={styles.grid}>
            <button className={styles.addCard} onClick={onOpenFolder}>
              <span className={styles.plus}>📁</span>
              Open folder…
              <small>Pick a workspace and we set it up</small>
            </button>
            <button className={styles.addCard} onClick={onAdd}>
              <span className={styles.plus}>＋</span>
              New workspace
              <small>Choose terminals yourself</small>
            </button>
          </div>
        </section>
        {workspaces.length > 0 && <Section title="All workspaces" list={workspaces} {...card} />}
      </div>
    </WorkspaceContextMenu>
  );
}
