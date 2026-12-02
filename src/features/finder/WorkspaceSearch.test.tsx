import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FinderFind, FinderHit } from "../../api/explorer";
import type { AppDef } from "../../state/model";

vi.mock("../../api/explorer", () => ({
  explorerApi: {
    find: vi.fn(),
    cancel: vi.fn(async () => undefined),
  },
}));
vi.mock("../../api/tauri", () => ({ errorText: (e: unknown) => String(e) }));

import { explorerApi } from "../../api/explorer";
import { WorkspaceSearch } from "./WorkspaceSearch";

const apps: AppDef[] = [
  { id: "one", name: "Alpha", root: "C:\\one", terminals: [] },
  { id: "two", name: "Beta", root: "C:\\two", terminals: [] },
];

const reply = (hits: FinderHit[]): FinderFind => ({ hits, truncated: false, unreadable: [], cancelled: false });
const hit = (over: Partial<FinderHit> = {}): FinderHit => ({
  root: "C:\\one",
  path: "C:\\one\\src\\a.ts",
  line: 4,
  snippet: "const needle = 1",
  ...over,
});

const deferred = () => {
  let resolve!: (value: FinderFind) => void;
  const promise = new Promise<FinderFind>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

const renderSearch = (over: { allWorkspaces?: boolean; onOpen?: (p: string, l: number) => void; onToggleScope?: () => void } = {}) =>
  render(
    <WorkspaceSearch
      apps={apps}
      currentAppId="one"
      allWorkspaces={over.allWorkspaces ?? false}
      onToggleScope={over.onToggleScope ?? vi.fn()}
      onOpen={over.onOpen ?? vi.fn()}
      onClose={vi.fn()}
    />,
  );

beforeEach(() => {
  vi.mocked(explorerApi.find).mockReset().mockResolvedValue(reply([]));
  vi.mocked(explorerApi.cancel).mockReset().mockResolvedValue(undefined);
});

describe("workspace search (R2, R3)", () => {
  it("R2: a blank or whitespace term runs no search", async () => {
    renderSearch();

    expect(await screen.findByText("Type a term to search the workspace.")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Search workspace text"), "   ");
    await new Promise((r) => setTimeout(r, 350));

    expect(explorerApi.find).not.toHaveBeenCalled();
  });

  it("R2: a term with no matches shows a clear no-results message", async () => {
    renderSearch();

    await userEvent.type(await screen.findByLabelText("Search workspace text"), "nomatch");

    expect(await screen.findByText("No matches.")).toBeInTheDocument();
  });

  it("R2: typing lists a match with its workspace, relative path and snippet, and choosing it opens the line", async () => {
    const onOpen = vi.fn();
    vi.mocked(explorerApi.find).mockResolvedValue(reply([hit()]));
    renderSearch({ onOpen });

    await userEvent.type(await screen.findByLabelText("Search workspace text"), "needle");
    const option = await screen.findByRole("option", { name: /Alpha/ });
    expect(option).toHaveTextContent("Alpha");
    expect(option).toHaveTextContent("src\\a.ts");
    expect(option).toHaveTextContent("const needle = 1");

    await userEvent.click(option);
    expect(onOpen).toHaveBeenCalledWith("C:\\one\\src\\a.ts", 4);
  });

  it("R2: the same content in two workspaces stays distinguishable", async () => {
    vi.mocked(explorerApi.find).mockResolvedValue(
      reply([hit(), hit({ root: "C:\\two", path: "C:\\two\\b.ts" })]),
    );
    renderSearch({ allWorkspaces: true });

    await userEvent.type(await screen.findByLabelText("Search workspace text"), "needle");
    const options = await screen.findAllByRole("option");

    expect(options).toHaveLength(2);
    expect(options.map((o) => o.getAttribute("aria-label"))).toEqual(
      expect.arrayContaining([expect.stringMatching(/^Alpha /), expect.stringMatching(/^Beta /)]),
    );
  });

  it("R2: an unreadable workspace is reported and the remaining results still show", async () => {
    vi.mocked(explorerApi.find).mockResolvedValue({ ...reply([hit()]), unreadable: ["C:\\gone"] });
    renderSearch({ allWorkspaces: true });

    await userEvent.type(await screen.findByLabelText("Search workspace text"), "needle");

    expect(await screen.findByText(/Could not search: C:\\gone/)).toBeInTheDocument();
    expect(await screen.findByRole("option", { name: /Alpha/ })).toBeInTheDocument();
  });

  it("R2: a slow old term's results are discarded, never shown over the new term's", async () => {
    const first = deferred();
    const second = deferred();
    vi.mocked(explorerApi.find)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    renderSearch();

    const input = await screen.findByLabelText("Search workspace text");
    await userEvent.type(input, "old");
    await waitFor(() => expect(explorerApi.find).toHaveBeenCalledTimes(1));

    await userEvent.clear(input);
    await userEvent.type(input, "new");
    await waitFor(() => expect(explorerApi.find).toHaveBeenCalledTimes(2));

    first.resolve(reply([hit({ snippet: "STALE MATCH" })]));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText("STALE MATCH")).toBeNull();

    second.resolve(reply([hit({ snippet: "FRESH MATCH" })]));
    expect(await screen.findByText("FRESH MATCH")).toBeInTheDocument();
  });

  it("R3: the search panel shows the shared scope control and reflects the one shared scope", async () => {
    const onToggleScope = vi.fn();
    const view = renderSearch({ onToggleScope });

    const scope = screen.getByRole("button", { name: "Scope: current workspace" });
    expect(scope).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(scope);
    expect(onToggleScope).toHaveBeenCalledTimes(1);

    view.rerender(
      <WorkspaceSearch
        apps={apps}
        currentAppId="one"
        allWorkspaces
        onToggleScope={onToggleScope}
        onOpen={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Scope: all workspaces" })).toHaveAttribute("aria-pressed", "true");
  });

  it("R3: widening the scope during a search discards the old scope's in-flight results", async () => {
    const narrow = deferred();
    const wide = deferred();
    vi.mocked(explorerApi.find)
      .mockReturnValueOnce(narrow.promise)
      .mockReturnValueOnce(wide.promise);
    const view = renderSearch();

    const input = await screen.findByLabelText("Search workspace text");
    await userEvent.type(input, "needle");
    await waitFor(() => expect(explorerApi.find).toHaveBeenCalledTimes(1));
    expect(vi.mocked(explorerApi.find).mock.calls[0][0]).toEqual(["C:\\one"]);

    view.rerender(
      <WorkspaceSearch
        apps={apps}
        currentAppId="one"
        allWorkspaces
        onToggleScope={vi.fn()}
        onOpen={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await waitFor(() => expect(explorerApi.find).toHaveBeenCalledTimes(2));
    expect(vi.mocked(explorerApi.find).mock.calls[1][0]).toEqual(["C:\\one", "C:\\two"]);

    narrow.resolve(reply([hit({ snippet: "NARROW STALE" })]));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText("NARROW STALE")).toBeNull();

    wide.resolve(reply([hit({ snippet: "WIDE FRESH" })]));
    expect(await screen.findByText("WIDE FRESH")).toBeInTheDocument();
  });

  it("A4: closing the surface cancels the in-flight search", async () => {
    const running = deferred();
    vi.mocked(explorerApi.find).mockReturnValueOnce(running.promise);
    const view = renderSearch();

    await userEvent.type(await screen.findByLabelText("Search workspace text"), "needle");
    await waitFor(() => expect(explorerApi.find).toHaveBeenCalledTimes(1));
    const id = vi.mocked(explorerApi.find).mock.calls[0][2];

    view.unmount();

    expect(explorerApi.cancel).toHaveBeenCalledWith(id);
  });

  it("A4: clearing the term cancels the running search", async () => {
    const running = deferred();
    vi.mocked(explorerApi.find).mockReturnValueOnce(running.promise);
    renderSearch();

    const input = await screen.findByLabelText("Search workspace text");
    await userEvent.type(input, "needle");
    await waitFor(() => expect(explorerApi.find).toHaveBeenCalledTimes(1));
    const id = vi.mocked(explorerApi.find).mock.calls[0][2];

    await userEvent.clear(input);

    await waitFor(() => expect(explorerApi.cancel).toHaveBeenCalledWith(id));
  });

  it("R6: a truncated search says results were limited and never claims a count", async () => {
    vi.mocked(explorerApi.find).mockResolvedValue({ ...reply([hit()]), truncated: true });
    renderSearch();

    await userEvent.type(await screen.findByLabelText("Search workspace text"), "needle");

    const limited = await screen.findByText("Results were limited.");
    expect(limited).toHaveAttribute("role", "status");
    expect(screen.queryByText(/first 200/i)).toBeNull();
    expect(await screen.findByRole("option", { name: /Alpha/ })).toBeInTheDocument();
  });

  it("R6: a size-budget stop with no hits does not claim there were no matches", async () => {
    vi.mocked(explorerApi.find).mockResolvedValue({ ...reply([]), truncated: true });
    renderSearch();

    await userEvent.type(await screen.findByLabelText("Search workspace text"), "needle");

    expect(await screen.findByText("Results were limited.")).toBeInTheDocument();
    expect(screen.queryByText("No matches.")).toBeNull();
  });

  it("A1: a complete search with exactly the limit shows no limited note", async () => {
    const hits = Array.from({ length: 200 }, (_, i) =>
      hit({ path: `C:\\one\\f${i}.ts`, line: i + 1 }),
    );
    vi.mocked(explorerApi.find).mockResolvedValue(reply(hits));
    renderSearch();

    await userEvent.type(await screen.findByLabelText("Search workspace text"), "needle");

    expect(await screen.findAllByRole("option")).toHaveLength(200);
    expect(screen.queryByText("Results were limited.")).toBeNull();
  });
});
