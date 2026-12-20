import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserState } from "../../api/browser";
import { SKELETON_FALLBACK_MS, refreshWorkspaceBrowser, useWorkspaceBrowser } from "./useWorkspaceBrowser";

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

const emit = (next: BrowserState) => {
  act(() => {
    for (const listener of [...listeners]) listener(next);
  });
};

function Harness({
  workspaceId,
  active,
  obscured = false,
}: {
  workspaceId: string;
  active: boolean;
  obscured?: boolean;
}) {
  const browser = useWorkspaceBrowser({ workspaceId, active, obscured });
  return (
    <div>
      <input
        aria-label="address"
        value={browser.address}
        onChange={(event) => browser.setAddress(event.target.value)}
      />
      <button onClick={browser.submit}>go</button>
      <button onClick={browser.back}>back</button>
      <button onClick={browser.forward}>forward</button>
      <button onClick={browser.reload}>reload</button>
      <output data-testid="url">{browser.state.url}</output>
      <output data-testid="skeleton">{String(browser.showSkeleton)}</output>
      <output data-testid="error">{browser.error ?? ""}</output>
      <div ref={browser.surfaceRef} data-testid="surface" />
    </div>
  );
}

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

describe("workspace browser hook", () => {
  it("R1: creates the page only on the first active visit, never before", async () => {
    const { rerender } = render(<Harness workspaceId="a" active={false} />);
    expect(api.open).not.toHaveBeenCalled();

    rerender(<Harness workspaceId="a" active />);
    await waitFor(() => expect(api.open).toHaveBeenCalledTimes(1));
    expect(api.open.mock.calls[0][0]).toBe("a");

    rerender(<Harness workspaceId="a" active />);
    await Promise.resolve();
    expect(api.open).toHaveBeenCalledTimes(1);
  });

  it("R1: the neutral start page keeps the native pane hidden behind the HTML start state", async () => {
    // The core reports a live about:blank child webview on first visit; the hook must not reveal it
    // or it would paint over the start state with a raw blank native page.
    api.open.mockResolvedValue(stateOf("a", { url: "about:blank", live: true }));
    render(<Harness workspaceId="a" active />);
    await waitFor(() => expect(api.open).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(api.setVisible).toHaveBeenCalledWith("a", false));
    expect(api.setVisible).not.toHaveBeenCalledWith("a", true);
  });

  it("R1: never shows another workspace's page or address", async () => {
    api.open.mockResolvedValue(stateOf("a", { live: true }));
    render(<Harness workspaceId="a" active />);
    await waitFor(() => expect(api.open).toHaveBeenCalledTimes(1));

    emit(stateOf("b", { url: "https://beta.example/", live: true }));
    expect(screen.getByLabelText("address")).toHaveValue("");
    expect(screen.getByTestId("url")).toHaveTextContent("about:blank");

    emit(stateOf("a", { url: "https://alpha.example/", live: true }));
    expect(screen.getByLabelText("address")).toHaveValue("https://alpha.example/");
  });

  it("R5: the address bar follows redirects and in-page pushState events", async () => {
    render(<Harness workspaceId="a" active />);
    await waitFor(() => expect(api.open).toHaveBeenCalledTimes(1));

    emit(stateOf("a", { url: "https://typed.example", live: true }));
    emit(stateOf("a", { url: "https://final.example/after-redirect", live: true }));
    expect(screen.getByLabelText("address")).toHaveValue("https://final.example/after-redirect");

    emit(stateOf("a", { url: "https://final.example/in-page/route", live: true }));
    expect(screen.getByLabelText("address")).toHaveValue("https://final.example/in-page/route");
  });

  it("R5: a typed address and a search term both navigate", async () => {
    render(<Harness workspaceId="a" active />);
    await waitFor(() => expect(api.open).toHaveBeenCalledTimes(1));

    await userEvent.type(screen.getByLabelText("address"), "example.com");
    await userEvent.click(screen.getByRole("button", { name: "go" }));
    await waitFor(() =>
      expect(api.navigate).toHaveBeenCalledWith(
        "a",
        "https://example.com",
        expect.objectContaining({ width: expect.any(Number) }),
      ),
    );

    await userEvent.clear(screen.getByLabelText("address"));
    await userEvent.type(screen.getByLabelText("address"), "news today");
    await userEvent.click(screen.getByRole("button", { name: "go" }));
    await waitFor(() =>
      expect(api.navigate).toHaveBeenLastCalledWith(
        "a",
        "https://duckduckgo.com/?q=news%20today",
        expect.anything(),
      ),
    );
  });

  it("A1: a non-web scheme is refused inline and never reaches the core", async () => {
    render(<Harness workspaceId="a" active />);
    await waitFor(() => expect(api.open).toHaveBeenCalledTimes(1));

    await userEvent.type(screen.getByLabelText("address"), "javascript:alert(1)");
    await userEvent.click(screen.getByRole("button", { name: "go" }));

    expect(api.navigate).not.toHaveBeenCalled();
    expect(screen.getByTestId("error")).toHaveTextContent(
      "Only web addresses (http, https or about:blank) can be opened.",
    );
  });

  it("R4: a navigation that cannot be reached surfaces an error and a later success clears it", async () => {
    render(<Harness workspaceId="a" active />);
    await waitFor(() => expect(api.open).toHaveBeenCalledTimes(1));

    api.navigate.mockRejectedValueOnce(new Error("net::ERR_NAME_NOT_RESOLVED"));
    await userEvent.type(screen.getByLabelText("address"), "unreachable.example");
    await userEvent.click(screen.getByRole("button", { name: "go" }));
    await waitFor(() =>
      expect(screen.getByTestId("error")).toHaveTextContent("net::ERR_NAME_NOT_RESOLVED"),
    );

    // The hook stays usable: a reachable address navigates and clears the error.
    api.navigate.mockResolvedValueOnce(stateOf("a", { url: "https://works.example/", live: true }));
    await userEvent.clear(screen.getByLabelText("address"));
    await userEvent.type(screen.getByLabelText("address"), "works.example");
    await userEvent.click(screen.getByRole("button", { name: "go" }));
    await waitFor(() => expect(screen.getByTestId("error")).toHaveTextContent(""));
    expect(api.navigate).toHaveBeenLastCalledWith("a", "https://works.example", expect.anything());
  });

  it("R3: a remembered address that can no longer be reached restores into an error, not a dead pane", async () => {
    api.open.mockRejectedValueOnce(new Error("This site can't be reached."));
    render(<Harness workspaceId="a" active />);
    await waitFor(() =>
      expect(screen.getByTestId("error")).toHaveTextContent("This site can't be reached."),
    );

    // The pane is still usable afterwards: a fresh address navigates and clears the error.
    api.navigate.mockResolvedValueOnce(stateOf("a", { url: "https://example.com/", live: true }));
    await userEvent.type(screen.getByLabelText("address"), "example.com");
    await userEvent.click(screen.getByRole("button", { name: "go" }));
    await waitFor(() => expect(screen.getByTestId("error")).toHaveTextContent(""));
    expect(api.navigate).toHaveBeenCalledWith("a", "https://example.com", expect.anything());
  });

  it("R5: Back, Forward and Reload perform their named navigation", async () => {
    render(<Harness workspaceId="a" active />);
    await waitFor(() => expect(api.open).toHaveBeenCalledTimes(1));
    emit(stateOf("a", { url: "https://example.com", live: true, canBack: true, canForward: true }));

    await userEvent.click(screen.getByRole("button", { name: "back" }));
    await userEvent.click(screen.getByRole("button", { name: "forward" }));
    await userEvent.click(screen.getByRole("button", { name: "reload" }));

    expect(api.back).toHaveBeenCalledWith("a");
    expect(api.forward).toHaveBeenCalledWith("a");
    expect(api.reload).toHaveBeenCalledWith("a");
    expect(screen.getByTestId("error")).toHaveTextContent("");
  });

  it("A4: an overlay hides the native page and closing it shows the same page again", async () => {
    api.open.mockResolvedValue(stateOf("a", { url: "https://example.com", live: true }));
    const { rerender } = render(<Harness workspaceId="a" active />);
    await waitFor(() => expect(api.setVisible).toHaveBeenCalledWith("a", true));
    api.setVisible.mockClear();

    rerender(<Harness workspaceId="a" active obscured />);
    await waitFor(() => expect(api.setVisible).toHaveBeenCalledWith("a", false));

    rerender(<Harness workspaceId="a" active />);
    await waitFor(() => expect(api.setVisible).toHaveBeenCalledWith("a", true));
    expect(api.open).toHaveBeenCalledTimes(1);
  });

  it("A4: leaving the tab hides the native page at once and does not offload it", async () => {
    api.open.mockResolvedValue(stateOf("a", { url: "https://example.com", live: true }));
    const { rerender } = render(<Harness workspaceId="a" active />);
    await waitFor(() => expect(api.setVisible).toHaveBeenCalledWith("a", true));
    api.setVisible.mockClear();

    rerender(<Harness workspaceId="a" active={false} />);
    await waitFor(() => expect(api.setVisible).toHaveBeenCalledWith("a", false));
    expect(api.offload).not.toHaveBeenCalled();
  });

  it("R3: a real load stays behind the skeleton until it finishes", async () => {
    api.open.mockResolvedValue(stateOf("a", { url: "https://previous.example/", live: true }));
    render(<Harness workspaceId="a" active />);
    await waitFor(() => expect(api.setVisible).toHaveBeenCalledWith("a", true));

    emit(stateOf("a", { url: "https://example.com", live: true, loading: true }));
    expect(screen.getByTestId("skeleton")).toHaveTextContent("true");
    expect(api.setVisible).toHaveBeenLastCalledWith("a", false);

    emit(stateOf("a", { url: "https://example.com", live: true, loading: false }));
    expect(screen.getByTestId("skeleton")).toHaveTextContent("false");
    expect(api.setVisible).toHaveBeenLastCalledWith("a", true);
  });

  it("REV-1/R5: a failed per-tab refresh shows the mounted tab's error state and a later success clears it", async () => {
    render(<Harness workspaceId="a" active />);
    await waitFor(() => expect(api.open).toHaveBeenCalledTimes(1));

    api.reload.mockRejectedValueOnce(new Error("page unreachable"));
    await act(async () => {
      await refreshWorkspaceBrowser("a");
    });
    expect(api.reload).toHaveBeenCalledWith("a");
    await waitFor(() => expect(screen.getByTestId("error")).toHaveTextContent("page unreachable"));

    api.reload.mockResolvedValueOnce(stateOf("a", { url: "https://example.com/", live: true }));
    await act(async () => {
      await refreshWorkspaceBrowser("a");
    });
    await waitFor(() => expect(screen.getByTestId("error")).toHaveTextContent(""));
    expect(screen.getByTestId("url")).toHaveTextContent("https://example.com/");
  });

  it("REV-1/R5: a failed per-tab refresh for an unmounted Browser tab shows its error state when mounted", async () => {
    api.reload.mockRejectedValueOnce(new Error("page unreachable"));
    await refreshWorkspaceBrowser("pending-ws");
    expect(api.reload).toHaveBeenCalledWith("pending-ws");

    render(<Harness workspaceId="pending-ws" active />);
    await waitFor(() => expect(screen.getByTestId("error")).toHaveTextContent("page unreachable"));
    expect(api.open).toHaveBeenCalledWith("pending-ws", expect.anything());
  });

  it("REV-1/R5: a successful per-tab refresh for an unmounted Browser tab clears an earlier pending error", async () => {
    api.reload.mockRejectedValueOnce(new Error("page unreachable"));
    await refreshWorkspaceBrowser("pending-ok");
    api.reload.mockResolvedValueOnce(stateOf("pending-ok"));

    await refreshWorkspaceBrowser("pending-ok");

    render(<Harness workspaceId="pending-ok" active />);
    await waitFor(() => expect(api.open).toHaveBeenCalledWith("pending-ok", expect.anything()));
    expect(screen.getByTestId("error")).toHaveTextContent("");
  });

  it("R3: a load that never finishes is revealed after a bounded fallback", async () => {
    vi.useFakeTimers();
    try {
      api.open.mockReturnValue(new Promise<BrowserState>(() => {}));
      render(<Harness workspaceId="a" active />);

      emit(stateOf("a", { url: "https://slow.example", live: true, loading: true }));
      expect(screen.getByTestId("skeleton")).toHaveTextContent("true");

      act(() => {
        vi.advanceTimersByTime(SKELETON_FALLBACK_MS);
      });
      expect(screen.getByTestId("skeleton")).toHaveTextContent("false");
      expect(api.setVisible).toHaveBeenLastCalledWith("a", true);
    } finally {
      vi.useRealTimers();
    }
  });
});
