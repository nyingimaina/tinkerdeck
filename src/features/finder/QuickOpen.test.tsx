import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FinderFiles } from "../../api/explorer";
import type { AppDef } from "../../state/model";

vi.mock("../../api/explorer", () => ({
  explorerApi: {
    files: vi.fn(),
    cancel: vi.fn(async () => undefined),
  },
}));
vi.mock("../../api/tauri", () => ({ errorText: (e: unknown) => String(e), pickFolder: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));

import { open as osFileChooser, save as osSaveChooser } from "@tauri-apps/plugin-dialog";
import { explorerApi } from "../../api/explorer";
import { pickFolder } from "../../api/tauri";
import { taskRegistry } from "../../shared/tasks/taskRegistry";
import { QuickOpen } from "./QuickOpen";
import { RESULT_LIMIT } from "./rows";

const apps: AppDef[] = [
  { id: "one", name: "Alpha", root: "C:\\one", terminals: [] },
  { id: "two", name: "Beta", root: "C:\\two", terminals: [] },
];

const reply = (files: FinderFiles["files"]): FinderFiles => ({
  files,
  truncated: false,
  unreadable: [],
  cancelled: false,
});

const renderQuick = (over: { allWorkspaces?: boolean; onOpen?: (p: string) => void; onToggleScope?: () => void } = {}) =>
  render(
    <QuickOpen
      apps={apps}
      currentAppId="one"
      allWorkspaces={over.allWorkspaces ?? false}
      onToggleScope={over.onToggleScope ?? vi.fn()}
      onOpen={over.onOpen ?? vi.fn()}
      onClose={vi.fn()}
    />,
  );

beforeEach(() => {
  vi.mocked(explorerApi.files).mockReset().mockResolvedValue(reply([]));
  vi.mocked(explorerApi.cancel).mockReset().mockResolvedValue(undefined);
  vi.mocked(osFileChooser).mockReset();
  vi.mocked(osSaveChooser).mockReset();
  vi.mocked(pickFolder).mockReset();
});

describe("quick open (R1, R3)", () => {
  it("R5, R6: listing files is a task with no Stop, dropped when the panel closes", async () => {
    taskRegistry.reset();
    vi.mocked(explorerApi.files).mockReturnValue(new Promise(() => {}));
    const view = renderQuick();

    await userEvent.type(await screen.findByLabelText("Search files"), "a");
    expect(taskRegistry.getSnapshot()).toMatchObject([{ label: "Listing files", state: "running", cancel: null }]);
    view.unmount();

    expect(taskRegistry.getSnapshot()).toEqual([]);
  });

  it("R1: a listing that fails says why", async () => {
    vi.mocked(explorerApi.files).mockRejectedValue("The folder is gone.");
    renderQuick();

    await userEvent.type(await screen.findByLabelText("Search files"), "a");

    expect(await screen.findByRole("alert")).toHaveTextContent("The folder is gone.");
  });

  it("R1: a blank query shows a hint and lists no files", async () => {
    vi.mocked(explorerApi.files).mockResolvedValue(reply([{ root: "C:\\one", path: "C:\\one\\a.ts" }]));
    renderQuick();

    expect(await screen.findByText("Start typing to find a file.")).toBeInTheDocument();
    expect(screen.queryByRole("option")).toBeNull();
    expect(await screen.findByLabelText("Search files")).toHaveFocus();
  });

  it("R1: typing lists a matching file with its workspace and relative path, and choosing it opens it", async () => {
    const onOpen = vi.fn();
    vi.mocked(explorerApi.files).mockResolvedValue(
      reply([
        { root: "C:\\one", path: "C:\\one\\src\\deep\\deep.ts" },
        { root: "C:\\one", path: "C:\\one\\other.ts" },
      ]),
    );
    renderQuick({ onOpen });

    const input = await screen.findByLabelText("Search files");
    await userEvent.type(input, "deep");

    const option = await screen.findByRole("option", { name: /Alpha/ });
    expect(option).toHaveTextContent("Alpha");
    expect(option).toHaveTextContent("src\\deep\\deep.ts");

    await userEvent.click(option);
    expect(onOpen).toHaveBeenCalledWith("C:\\one\\src\\deep\\deep.ts");
  });

  it("R1: the picker never opens the operating-system file chooser", async () => {
    vi.mocked(explorerApi.files).mockResolvedValue(reply([{ root: "C:\\one", path: "C:\\one\\a.ts" }]));
    const onOpen = vi.fn();
    renderQuick({ onOpen });

    await userEvent.type(await screen.findByLabelText("Search files"), "a");
    await userEvent.click(await screen.findByRole("option", { name: /Alpha/ }));

    expect(onOpen).toHaveBeenCalledWith("C:\\one\\a.ts");
    expect(osFileChooser).not.toHaveBeenCalled();
    expect(osSaveChooser).not.toHaveBeenCalled();
    expect(pickFolder).not.toHaveBeenCalled();
  });

  it("R1: the same file name in two workspaces appears as two distinct rows when widened", async () => {
    vi.mocked(explorerApi.files).mockResolvedValue(
      reply([
        { root: "C:\\one", path: "C:\\one\\same.ts" },
        { root: "C:\\two", path: "C:\\two\\same.ts" },
      ]),
    );
    renderQuick({ allWorkspaces: true });

    await userEvent.type(await screen.findByLabelText("Search files"), "same");

    const options = await screen.findAllByRole("option");
    expect(options).toHaveLength(2);
    expect(options.map((o) => o.getAttribute("aria-label"))).toEqual(
      expect.arrayContaining(["Alpha same.ts", "Beta same.ts"]),
    );
  });

  it("R1: a long relative path keeps its full text for hover and assistive technology", async () => {
    vi.mocked(explorerApi.files).mockResolvedValue(
      reply([{ root: "C:\\one", path: "C:\\one\\a\\very\\long\\folder\\chain\\needle.ts" }]),
    );
    renderQuick();

    await userEvent.type(await screen.findByLabelText("Search files"), "needle");
    const option = await screen.findByRole("option", { name: /Alpha/ });

    const relative = "a\\very\\long\\folder\\chain\\needle.ts";
    expect(option).toHaveTextContent(relative);
    expect(option).toHaveAttribute("title", "C:\\one\\a\\very\\long\\folder\\chain\\needle.ts");
  });

  it("R1: nothing matching shows a clear empty message and stays open", async () => {
    renderQuick();
    await userEvent.type(await screen.findByLabelText("Search files"), "zzzz");

    expect(await screen.findByText("No files match.")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Quick open file" })).toBeInTheDocument();
  });

  it("R1: a loading state is announced while the index is read", async () => {
    vi.mocked(explorerApi.files).mockReturnValue(new Promise(() => {}));
    renderQuick();

    await userEvent.type(await screen.findByLabelText("Search files"), "a");
    expect(await screen.findByText("Loading files…")).toBeInTheDocument();
  });

  it("R3: the scope control names its state and asks the owner to toggle", async () => {
    const onToggleScope = vi.fn();
    renderQuick({ onToggleScope });

    const scope = screen.getByRole("button", { name: "Scope: current workspace" });
    expect(scope).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(scope);
    expect(onToggleScope).toHaveBeenCalledTimes(1);
  });

  it("R3: an unreadable workspace is reported without hiding the rest", async () => {
    vi.mocked(explorerApi.files).mockResolvedValue({
      ...reply([{ root: "C:\\one", path: "C:\\one\\keep.ts" }]),
      unreadable: ["C:\\gone"],
    });
    renderQuick({ allWorkspaces: true });
    await userEvent.type(await screen.findByLabelText("Search files"), "keep");

    await waitFor(() => expect(screen.getByText(/Could not search: C:\\gone/)).toBeInTheDocument());
    expect(within(screen.getByRole("dialog", { name: "Quick open file" })).getByRole("option")).toBeInTheDocument();
  });

  it("A4: closing the picker cancels the in-flight index", async () => {
    vi.mocked(explorerApi.files).mockReturnValue(new Promise<FinderFiles>(() => {}));
    const view = renderQuick();

    await userEvent.type(await screen.findByLabelText("Search files"), "a");
    await waitFor(() => expect(explorerApi.files).toHaveBeenCalledTimes(1));
    const id = vi.mocked(explorerApi.files).mock.calls[0][1];

    view.unmount();

    expect(explorerApi.cancel).toHaveBeenCalledWith(id);
  });

  it("A3: opening with a blank query starts no walk and shows the hint", async () => {
    vi.mocked(explorerApi.files).mockResolvedValue(
      reply([{ root: "C:\\one", path: "C:\\one\\a.ts" }]),
    );
    renderQuick();

    expect(await screen.findByText("Start typing to find a file.")).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 0));
    expect(explorerApi.files).not.toHaveBeenCalled();
  });

  it("A3: the first non-blank character starts exactly one walk and further typing filters", async () => {
    vi.mocked(explorerApi.files).mockResolvedValue(
      reply([
        { root: "C:\\one", path: "C:\\one\\alpha.ts" },
        { root: "C:\\one", path: "C:\\one\\alphabet.ts" },
      ]),
    );
    renderQuick();

    const input = await screen.findByLabelText("Search files");
    await userEvent.type(input, "a");
    await waitFor(() => expect(explorerApi.files).toHaveBeenCalledTimes(1));

    await userEvent.type(input, "lpha");
    expect(await screen.findAllByRole("option")).toHaveLength(2);
    expect(explorerApi.files).toHaveBeenCalledTimes(1);
  });

  it("A3: a whitespace-only query starts no walk", async () => {
    renderQuick();

    await userEvent.type(await screen.findByLabelText("Search files"), "   ");
    await new Promise((r) => setTimeout(r, 0));
    expect(explorerApi.files).not.toHaveBeenCalled();
  });

  it("A3: clearing the query cancels the running walk and starts no new one", async () => {
    vi.mocked(explorerApi.files).mockReturnValue(new Promise<FinderFiles>(() => {}));
    renderQuick();

    const input = await screen.findByLabelText("Search files");
    await userEvent.type(input, "a");
    await waitFor(() => expect(explorerApi.files).toHaveBeenCalledTimes(1));
    const id = vi.mocked(explorerApi.files).mock.calls[0][1];

    await userEvent.clear(input);

    await waitFor(() => expect(explorerApi.cancel).toHaveBeenCalledWith(id));
    expect(explorerApi.files).toHaveBeenCalledTimes(1);
  });

  it("R6: more matches than the limit shows 200 rows and the 200 note", async () => {
    vi.mocked(explorerApi.files).mockResolvedValue(
      reply(
        Array.from({ length: RESULT_LIMIT + 1 }, (_, i) => ({
          root: "C:\\one",
          path: `C:\\one\\hit-${i}.ts`,
        })),
      ),
    );
    renderQuick();

    await userEvent.type(await screen.findByLabelText("Search files"), "hit");

    expect(await screen.findAllByRole("option")).toHaveLength(RESULT_LIMIT);
    expect(screen.getByText("Showing the first 200 matches.")).toBeInTheDocument();
  });

  it("R6: exactly the limit shows no note", async () => {
    vi.mocked(explorerApi.files).mockResolvedValue(
      reply(
        Array.from({ length: RESULT_LIMIT }, (_, i) => ({
          root: "C:\\one",
          path: `C:\\one\\hit-${i}.ts`,
        })),
      ),
    );
    renderQuick();

    await userEvent.type(await screen.findByLabelText("Search files"), "hit");

    expect(await screen.findAllByRole("option")).toHaveLength(RESULT_LIMIT);
    expect(screen.queryByText("Showing the first 200 matches.")).toBeNull();
  });

  it("R6: an index that hits its walk cap reports that, not the 200-match note", async () => {
    vi.mocked(explorerApi.files).mockResolvedValue({
      ...reply([{ root: "C:\\one", path: "C:\\one\\hit.ts" }]),
      truncated: true,
    });
    renderQuick();

    await userEvent.type(await screen.findByLabelText("Search files"), "hit");

    expect(await screen.findByText("The file index is limited, so some files may be missing.")).toBeInTheDocument();
    expect(screen.queryByText("Showing the first 200 matches.")).toBeNull();
  });

  it("R6: clearing and retyping the same term applies the limit again", async () => {
    vi.mocked(explorerApi.files).mockResolvedValue(
      reply(
        Array.from({ length: RESULT_LIMIT + 1 }, (_, i) => ({
          root: "C:\\one",
          path: `C:\\one\\hit-${i}.ts`,
        })),
      ),
    );
    renderQuick();

    const input = await screen.findByLabelText("Search files");
    await userEvent.type(input, "hit");
    expect(await screen.findAllByRole("option")).toHaveLength(RESULT_LIMIT);
    expect(screen.getByText("Showing the first 200 matches.")).toBeInTheDocument();

    await userEvent.clear(input);
    await waitFor(() => expect(screen.queryByRole("option")).toBeNull());

    await userEvent.type(input, "hit");
    expect(await screen.findAllByRole("option")).toHaveLength(RESULT_LIMIT);
    expect(screen.getByText("Showing the first 200 matches.")).toBeInTheDocument();
    expect(explorerApi.files).toHaveBeenCalledTimes(2);
  });
});
