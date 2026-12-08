// @ts-expect-error -- Node's fs is available to the test runner; the window build ships no Node types.
import { readFileSync } from "node:fs";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserState } from "../../api/browser";
import { WorkspaceBrowser } from "./WorkspaceBrowser";

const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
const readJson = (path: string) => JSON.parse(readFileSync(`${cwd}/${path}`, "utf8"));

const { api, listeners } = vi.hoisted(() => ({
  api: {
    open: vi.fn(),
    navigate: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    reload: vi.fn(),
    setBounds: vi.fn(),
    setVisible: vi.fn(),
    offload: vi.fn(),
    forget: vi.fn(),
    state: vi.fn(),
    onState: vi.fn(),
  },
  listeners: [] as Array<(state: BrowserState) => void>,
}));

vi.mock("../../api/browser", () => ({ browserApi: api }));
vi.mock("../../api/tauri", () => ({
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

function stateOf(workspaceId: string, over: Partial<BrowserState> = {}): BrowserState {
  return {
    workspaceId,
    url: "about:blank",
    canBack: false,
    canForward: false,
    live: false,
    loading: false,
    ...over,
  };
}

const emit = (next: BrowserState) =>
  act(() => {
    for (const listener of [...listeners]) listener(next);
  });

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  listeners.length = 0;
  api.onState.mockImplementation(async (cb: (state: BrowserState) => void) => {
    listeners.push(cb);
    return () => {};
  });
  api.open.mockResolvedValue(stateOf("a"));
  api.navigate.mockResolvedValue(stateOf("a"));
  api.back.mockResolvedValue(stateOf("a"));
  api.forward.mockResolvedValue(stateOf("a"));
  api.reload.mockResolvedValue(stateOf("a"));
  api.setBounds.mockResolvedValue(undefined);
  api.setVisible.mockResolvedValue(undefined);
});

describe("WorkspaceBrowser", () => {
  it("R1: a neutral start state creates no page until the first active visit", async () => {
    const { rerender } = render(<WorkspaceBrowser workspaceId="a" active={false} />);
    expect(api.open).not.toHaveBeenCalled();
    expect(screen.getByText(/Type an address or a search term/)).toBeInTheDocument();

    rerender(<WorkspaceBrowser workspaceId="a" active />);
    await waitFor(() => expect(api.open).toHaveBeenCalledTimes(1));
    expect(api.open.mock.calls[0][0]).toBe("a");
  });

  it("R1: the neutral start page stays hidden so the HTML start state is what the developer sees", async () => {
    // The core creates the child webview already visible at about:blank and reports it live. A
    // native child paints above HTML (the premise of A4), so the hook must keep it hidden or it
    // covers the styled start state rendered inside the very surface it sits over.
    api.open.mockResolvedValue(stateOf("a", { url: "about:blank", live: true }));
    render(<WorkspaceBrowser workspaceId="a" active />);
    await waitFor(() => expect(api.open).toHaveBeenCalledTimes(1));

    expect(screen.getByText(/Type an address or a search term/)).toBeInTheDocument();
    await waitFor(() => expect(api.setVisible).toHaveBeenCalledWith("a", false));
    expect(api.setVisible).not.toHaveBeenCalledWith("a", true);
  });

  it("R1: another workspace's navigation events never change this address bar", async () => {
    render(<WorkspaceBrowser workspaceId="a" active />);
    await waitFor(() => expect(api.open).toHaveBeenCalledTimes(1));

    emit(stateOf("b", { url: "https://beta.example/", live: true }));
    expect(screen.getByLabelText("Address bar")).toHaveValue("");

    emit(stateOf("a", { url: "https://alpha.example/", live: true }));
    await waitFor(() =>
      expect(screen.getByLabelText("Address bar")).toHaveValue("https://alpha.example/"),
    );
  });

  it("R1: moving to another workspace hides the old page and shows the new start state", async () => {
    const { rerender } = render(<WorkspaceBrowser workspaceId="a" active />);
    await waitFor(() => expect(api.open).toHaveBeenCalledWith("a", expect.anything()));
    emit(stateOf("a", { url: "https://alpha.example/", live: true }));

    rerender(<WorkspaceBrowser workspaceId="b" active />);
    await waitFor(() => expect(api.setVisible).toHaveBeenCalledWith("a", false));
    expect(screen.getByLabelText("Address bar")).toHaveValue("");
    await waitFor(() => expect(api.open).toHaveBeenCalledWith("b", expect.anything()));
  });

  it("R5: the address bar follows redirects and in-page pushState updates", async () => {
    render(<WorkspaceBrowser workspaceId="a" active />);
    await waitFor(() => expect(api.open).toHaveBeenCalledTimes(1));

    emit(stateOf("a", { url: "https://typed.example", live: true }));
    emit(stateOf("a", { url: "https://final.example/after-redirect", live: true }));
    await waitFor(() =>
      expect(screen.getByLabelText("Address bar")).toHaveValue(
        "https://final.example/after-redirect",
      ),
    );

    emit(stateOf("a", { url: "https://final.example/in-page/route", live: true }));
    await waitFor(() =>
      expect(screen.getByLabelText("Address bar")).toHaveValue(
        "https://final.example/in-page/route",
      ),
    );
  });

  it("R5: typing an address and pressing Enter navigates the pane", async () => {
    render(<WorkspaceBrowser workspaceId="a" active />);
    await waitFor(() => expect(api.open).toHaveBeenCalledTimes(1));

    await userEvent.type(screen.getByLabelText("Address bar"), "example.com{Enter}");
    await waitFor(() =>
      expect(api.navigate).toHaveBeenCalledWith(
        "a",
        "https://example.com",
        expect.objectContaining({ width: expect.any(Number) }),
      ),
    );
  });

  it("R5: Back, Forward and Reload perform their named navigation and honour disabled states", async () => {
    render(<WorkspaceBrowser workspaceId="a" active />);
    await waitFor(() => expect(api.open).toHaveBeenCalledTimes(1));

    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Forward" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reload" })).toBeDisabled();

    emit(stateOf("a", { url: "https://example.com", live: true, canBack: true, canForward: true }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Reload" })).toBeEnabled());
    const liveState = stateOf("a", {
      url: "https://example.com",
      live: true,
      canBack: true,
      canForward: true,
    });
    api.back.mockResolvedValue(liveState);
    api.forward.mockResolvedValue(liveState);
    api.reload.mockResolvedValue(liveState);

    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    await userEvent.click(screen.getByRole("button", { name: "Forward" }));
    await userEvent.click(screen.getByRole("button", { name: "Reload" }));

    expect(api.back).toHaveBeenCalledWith("a");
    expect(api.forward).toHaveBeenCalledWith("a");
    expect(api.reload).toHaveBeenCalledWith("a");
  });

  it("A7: the chrome is the Zest text field and buttons, with accessible names", async () => {
    render(<WorkspaceBrowser workspaceId="a" active />);
    await waitFor(() => expect(api.open).toHaveBeenCalledTimes(1));

    // The package renders its own themed input/button, so the control carries the package's own
    // module class. A plain native <input>/<button> would not, which is what makes this fail if the
    // Zest chrome were swapped for native controls (A7 acceptance 1).
    const address = screen.getByLabelText("Address bar");
    expect(address.tagName).toBe("INPUT");
    expect(address.className).toContain("ZestTextbox-module_textbox__");
    expect(address).toHaveAttribute("placeholder", "Enter an address or search");
    for (const name of ["Back", "Forward", "Reload"]) {
      const button = screen.getByRole("button", { name });
      expect(button.tagName).toBe("BUTTON");
      expect(button.className).toContain("ZestButton-module_button__");
    }
  });

  it("R8: Tab reaches Back, Forward, Reload and the address bar in order with a visible focus ring", async () => {
    api.open.mockResolvedValue(
      stateOf("a", { url: "https://example.com", live: true, canBack: true, canForward: true }),
    );
    render(<WorkspaceBrowser workspaceId="a" active />);
    await waitFor(() => expect(api.open).toHaveBeenCalledTimes(1));

    const back = screen.getByRole("button", { name: "Back" });
    const forward = screen.getByRole("button", { name: "Forward" });
    const reload = screen.getByRole("button", { name: "Reload" });
    const address = screen.getByLabelText("Address bar");
    await waitFor(() => expect(reload).toBeEnabled());

    const user = userEvent.setup();
    await user.tab();
    expect(back).toHaveFocus();
    await user.tab();
    expect(forward).toHaveFocus();
    await user.tab();
    expect(reload).toHaveFocus();
    await user.tab();
    expect(address).toHaveFocus();

    // The renderer paints no CSS (vite.config.ts sets test.css false), so the focus ring the focused
    // controls show is checked at the stylesheet source; removing either target or the outline fails.
    const browserCss = readFileSync(
      `${cwd}/src/features/browser/WorkspaceBrowser.module.css`,
      "utf8",
    );
    const focusRule = /([^{}]*:focus-visible[^{}]*)\{([^}]*)\}/.exec(browserCss);
    expect(focusRule).not.toBeNull();
    expect(focusRule?.[1]).toContain("button:focus-visible");
    expect(focusRule?.[1]).toContain(".address:focus-visible");
    expect(focusRule?.[2]).toContain("outline: 2px solid var(--accent)");
  });

  it("A7: package.json and package-lock.json record the mandated Zest textbox and button packages", () => {
    const pkg = readJson("package.json") as { dependencies?: Record<string, string> };
    expect(pkg.dependencies?.["jattac.libs.web.zest-textbox"]).toBe("^0.5.6");
    expect(pkg.dependencies?.["jattac.libs.web.zest-button"]).toBe("^1.9.1");

    const lock = readJson("package-lock.json") as {
      packages?: Record<string, { version?: string }>;
    };
    expect(lock.packages?.["node_modules/jattac.libs.web.zest-textbox"]?.version).toBe("0.5.6");
    expect(lock.packages?.["node_modules/jattac.libs.web.zest-button"]?.version).toBe("1.9.1");
  });

  it("A8: a search term opens a DuckDuckGo result while a non-web scheme is refused inline", async () => {
    render(<WorkspaceBrowser workspaceId="a" active />);
    await waitFor(() => expect(api.open).toHaveBeenCalledTimes(1));

    await userEvent.type(screen.getByLabelText("Address bar"), "news today{Enter}");
    await waitFor(() =>
      expect(api.navigate).toHaveBeenCalledWith(
        "a",
        "https://duckduckgo.com/?q=news%20today",
        expect.anything(),
      ),
    );

    api.navigate.mockClear();
    await userEvent.clear(screen.getByLabelText("Address bar"));
    await userEvent.type(screen.getByLabelText("Address bar"), "javascript:alert(1){Enter}");

    expect(api.navigate).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Only web addresses (http, https or about:blank) can be opened.",
    );
  });

  it("R4: a site that cannot be reached shows an error while the browser stays usable", async () => {
    render(<WorkspaceBrowser workspaceId="a" active />);
    await waitFor(() => expect(api.open).toHaveBeenCalledTimes(1));

    api.navigate.mockRejectedValueOnce(new Error("net::ERR_NAME_NOT_RESOLVED"));
    await userEvent.type(screen.getByLabelText("Address bar"), "unreachable.example{Enter}");
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("net::ERR_NAME_NOT_RESOLVED"),
    );

    // The chrome is still there and a reachable address clears the error.
    expect(screen.getByLabelText("Address bar")).toBeInTheDocument();
    api.navigate.mockResolvedValueOnce(stateOf("a", { url: "https://works.example/", live: true }));
    await userEvent.clear(screen.getByLabelText("Address bar"));
    await userEvent.type(screen.getByLabelText("Address bar"), "works.example{Enter}");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(api.navigate).toHaveBeenLastCalledWith("a", "https://works.example", expect.anything());
  });

  it("R3: a remembered address that can no longer be reached shows an error while the browser stays usable", async () => {
    api.open.mockRejectedValueOnce(new Error("This site can't be reached."));
    render(<WorkspaceBrowser workspaceId="a" active />);
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("This site can't be reached."),
    );

    // A fresh address still navigates and clears the restore error.
    api.navigate.mockResolvedValueOnce(stateOf("a", { url: "https://example.com/", live: true }));
    await userEvent.type(screen.getByLabelText("Address bar"), "example.com{Enter}");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(api.navigate).toHaveBeenCalledWith("a", "https://example.com", expect.anything());
  });

  it("A4: an overlay hides the live page without offloading it and reveals the same page", async () => {
    api.open.mockResolvedValue(stateOf("a", { url: "https://example.com", live: true }));
    const { rerender } = render(<WorkspaceBrowser workspaceId="a" active />);
    await waitFor(() => expect(api.setVisible).toHaveBeenCalledWith("a", true));
    api.setVisible.mockClear();

    rerender(<WorkspaceBrowser workspaceId="a" active obscured />);
    await waitFor(() => expect(api.setVisible).toHaveBeenCalledWith("a", false));
    expect(api.offload).not.toHaveBeenCalled();

    rerender(<WorkspaceBrowser workspaceId="a" active />);
    await waitFor(() => expect(api.setVisible).toHaveBeenCalledWith("a", true));
    expect(api.open).toHaveBeenCalledTimes(1);
  });

  it("R3: a real load stays behind the styled skeleton until it finishes", async () => {
    api.open.mockResolvedValue(stateOf("a", { url: "https://previous.example/", live: true }));
    render(<WorkspaceBrowser workspaceId="a" active />);
    await waitFor(() => expect(api.setVisible).toHaveBeenCalledWith("a", true));

    emit(stateOf("a", { url: "https://example.com", live: true, loading: true }));
    expect(screen.getByText("Loading page…")).toBeInTheDocument();
    expect(api.setVisible).toHaveBeenLastCalledWith("a", false);

    emit(stateOf("a", { url: "https://example.com", live: true, loading: false }));
    await waitFor(() => expect(screen.queryByText("Loading page…")).toBeNull());
    expect(api.setVisible).toHaveBeenLastCalledWith("a", true);
  });
});

// R8 (built before this revision, proven again here through A3): lazy creation and the in-pane
// start, loading and error states already exist. These tests name the delivered requirement so a
// regression that opened a page before the first visit, hid the loading indication, or tore down
// the chrome on an error fails against R8 rather than only an older id.
describe("R8 lazy and in-pane states", () => {
  it("R8/A3: a never-visited workspace shows the neutral start state and creates no page", () => {
    render(<WorkspaceBrowser workspaceId="r8" active={false} />);

    expect(api.open).not.toHaveBeenCalled();
    expect(screen.getByText(/Type an address or a search term/)).toBeInTheDocument();
    const address = screen.getByLabelText("Address bar");
    expect(address).toBeEnabled();
    expect(address).toHaveValue("");
  });

  it("R8/A3: a page load shows an in-pane loading indication", async () => {
    render(<WorkspaceBrowser workspaceId="a" active />);
    await waitFor(() => expect(api.open).toHaveBeenCalledTimes(1));

    emit(stateOf("a", { url: "https://example.com", live: true, loading: true }));
    expect(screen.getByText("Loading page…")).toBeInTheDocument();
    expect(screen.getByText("Loading page…").closest('[role="status"]')).not.toBeNull();
  });

  it("R8/A3: an unreachable address shows an in-pane error with the address editable and the chrome usable", async () => {
    render(<WorkspaceBrowser workspaceId="a" active />);
    await waitFor(() => expect(api.open).toHaveBeenCalledTimes(1));

    api.navigate.mockRejectedValueOnce(new Error("net::ERR_NAME_NOT_RESOLVED"));
    await userEvent.type(screen.getByLabelText("Address bar"), "unreachable.example{Enter}");
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("net::ERR_NAME_NOT_RESOLVED"),
    );

    const address = screen.getByLabelText("Address bar");
    expect(address).toBeEnabled();
    expect(address).toHaveValue("unreachable.example");
    for (const name of ["Back", "Forward", "Reload"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
  });
});
