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
import { QuickOpen } from "./QuickOpen";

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

    await waitFor(() => expect(explorerApi.files).toHaveBeenCalledTimes(1));
    const id = vi.mocked(explorerApi.files).mock.calls[0][1];

    view.unmount();

    expect(explorerApi.cancel).toHaveBeenCalledWith(id);
  });
});
