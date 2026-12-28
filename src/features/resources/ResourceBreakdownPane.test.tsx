// @ts-expect-error -- Node's fs is available to the test runner; the window build ships no Node types.
import { readFileSync } from "node:fs";
import { useRef, useState } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ResourceUsage } from "../../api/resources";
import type { AppDef } from "../../state/model";

vi.mock("../../api/resources", () => ({
  resourceApi: { usage: vi.fn(), onUsage: vi.fn(), setReadout: vi.fn() },
}));

import { ResourceBreakdownPane } from "./ResourceBreakdownPane";
import { RESOURCE_BREAKDOWN_PANE_ID } from "./resourceFormat";
import { ResourceUsageContext } from "./ResourceUsageProvider";

const workspace = (id: string, name: string): AppDef => ({ id, name, root: "C:\\work", terminals: [] });
const workspaces = [workspace("ws-1", "Shop"), workspace("ws-2", "Api"), workspace("ws-3", "Idle")];

const ready = (over: Partial<ResourceUsage> = {}): ResourceUsage => ({
  state: "ready",
  total: { cpuPercent: 20, memoryBytes: 2 * 1024 ** 3 },
  breakdown: [
    { workspaceId: "ws-1", cpuPercent: 10, memoryBytes: 1024 ** 3 },
    { workspaceId: "ws-2", cpuPercent: 6, memoryBytes: 512 * 1024 ** 2 },
    { workspaceId: null, cpuPercent: 4, memoryBytes: 512 * 1024 ** 2 },
  ],
  ...over,
});

const measuring: ResourceUsage = { state: "measuring", total: { cpuPercent: 0, memoryBytes: 0 }, breakdown: [] };
const unavailable: ResourceUsage = { state: "unavailable", total: { cpuPercent: 0, memoryBytes: 0 }, breakdown: [] };

interface HarnessProps {
  usage: ResourceUsage;
  currentWorkspaceId?: string | null;
  initialOpen?: boolean;
}

function Harness({ usage, currentWorkspaceId = "ws-1", initialOpen = true }: HarnessProps) {
  const [open, setOpen] = useState(initialOpen);
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    <ResourceUsageContext.Provider value={usage}>
      <button ref={triggerRef} type="button" onClick={() => setOpen((v) => !v)}>
        Stats
      </button>
      <ResourceBreakdownPane
        open={open}
        currentWorkspaceId={currentWorkspaceId}
        workspaces={workspaces}
        onClose={() => setOpen(false)}
        triggerRef={triggerRef}
      />
    </ResourceUsageContext.Provider>
  );
}

const rowLabels = (dialog: HTMLElement) =>
  within(dialog)
    .getAllByRole("listitem")
    .map((row) => row.firstElementChild?.textContent ?? "");

describe("ResourceBreakdownPane (R9, R10)", () => {
  it("R9: opens above the footer showing current workspace, other active workspaces, then the Tinkerdeck base row", () => {
    render(<Harness usage={ready()} />);
    const dialog = screen.getByRole("dialog", { name: "Resource usage" });
    expect(dialog).toHaveAttribute("id", RESOURCE_BREAKDOWN_PANE_ID);
    expect(dialog).toHaveAttribute("data-open", "true");

    expect(rowLabels(dialog)).toEqual(["Shop", "Api", "Tinkerdeck"]);
    const rows = within(dialog).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("10.0%");
    expect(rows[0]).toHaveTextContent("1.0 GB");
    expect(rows[1]).toHaveTextContent("6.0%");
    expect(rows[1]).toHaveTextContent("512.0 MB");
    expect(rows[2]).toHaveTextContent("4.0%");
    expect(rows[2]).toHaveTextContent("512.0 MB");
    expect(within(dialog).getByText("Resource usage")).toBeInTheDocument();
  });

  it("R9: always shows the current workspace with zero usage and leaves idle other workspaces out", () => {
    render(
      <Harness
        usage={ready({
          total: { cpuPercent: 4, memoryBytes: 512 },
          breakdown: [{ workspaceId: null, cpuPercent: 4, memoryBytes: 512 }],
        })}
        currentWorkspaceId="ws-1"
      />,
    );
    const dialog = screen.getByRole("dialog", { name: "Resource usage" });
    expect(rowLabels(dialog)).toEqual(["Shop", "Tinkerdeck"]);
    const rows = within(dialog).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("0.0%");
    expect(rows[0]).toHaveTextContent("0 B");
    expect(rows[1]).toHaveTextContent("4.0%");
  });

  it("R9: keeps app, WebView and sidecar usage only in the Tinkerdeck base row", () => {
    render(<Harness usage={ready()} currentWorkspaceId="ws-1" />);
    const dialog = screen.getByRole("dialog", { name: "Resource usage" });
    const rows = within(dialog).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("10.0%");
    expect(rows[0]).not.toHaveTextContent("4.0%");
    expect(rows[2]).toHaveAccessibleName("Tinkerdeck base usage");
    expect(rows[2]).toHaveTextContent("4.0%");
  });

  it("R9: updates its rows with each new sample while open", () => {
    const { rerender } = render(<Harness usage={ready()} />);
    const dialog = screen.getByRole("dialog", { name: "Resource usage" });
    expect(within(dialog).getAllByRole("listitem")[0]).toHaveTextContent("10.0%");

    rerender(
      <Harness
        usage={ready({
          total: { cpuPercent: 50, memoryBytes: 3 * 1024 ** 3 },
          breakdown: [
            { workspaceId: "ws-1", cpuPercent: 35, memoryBytes: 2 * 1024 ** 3 },
            { workspaceId: null, cpuPercent: 15, memoryBytes: 1024 ** 3 },
          ],
        })}
      />,
    );
    const rows = within(dialog).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("35.0%");
    expect(rows[0]).toHaveTextContent("2.0 GB");
    expect(rowLabels(dialog)).toEqual(["Shop", "Tinkerdeck"]);
  });

  it("R9: there is always one pane, and toggling the trigger does not open a second one on top", async () => {
    render(<Harness usage={ready()} initialOpen />);
    const stats = screen.getByRole("button", { name: "Stats" });
    expect(screen.getAllByRole("dialog", { name: "Resource usage" })).toHaveLength(1);

    await userEvent.click(stats);
    expect(screen.queryByRole("dialog", { name: "Resource usage" })).toBeNull();
    expect(document.querySelectorAll(`#${RESOURCE_BREAKDOWN_PANE_ID}`)).toHaveLength(1);

    await userEvent.click(stats);
    expect(screen.getAllByRole("dialog", { name: "Resource usage" })).toHaveLength(1);
    expect(document.querySelectorAll(`#${RESOURCE_BREAKDOWN_PANE_ID}`)).toHaveLength(1);
  });

  it("R9: closes on Escape and outside click, stays open on inside click, and returns focus to the trigger", async () => {
    render(<Harness usage={ready()} initialOpen={false} />);
    const stats = screen.getByRole("button", { name: "Stats" });
    await userEvent.click(stats);
    const dialog = screen.getByRole("dialog", { name: "Resource usage" });
    expect(within(dialog).getByRole("button", { name: "Close resource breakdown" })).toHaveFocus();

    await userEvent.click(within(dialog).getByText("Resource usage"));
    expect(screen.getByRole("dialog", { name: "Resource usage" })).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Resource usage" })).toBeNull();
    expect(stats).toHaveFocus();

    await userEvent.click(stats);
    await userEvent.click(document.body);
    expect(screen.queryByRole("dialog", { name: "Resource usage" })).toBeNull();

    await userEvent.click(stats);
    await userEvent.click(screen.getByRole("button", { name: "Close resource breakdown" }));
    expect(screen.queryByRole("dialog", { name: "Resource usage" })).toBeNull();
    expect(stats).toHaveFocus();
  });

  it("R10: shows Measuring… or Usage unavailable instead of blank rows or stale figures", () => {
    const { rerender } = render(<Harness usage={measuring} />);
    let dialog = screen.getByRole("dialog", { name: "Resource usage" });
    expect(within(dialog).getByRole("status")).toHaveTextContent("Measuring…");
    expect(within(dialog).queryAllByRole("listitem")).toHaveLength(0);
    expect(dialog).not.toHaveTextContent("0.0%");
    expect(dialog).not.toHaveTextContent("0 B");

    rerender(<Harness usage={ready()} />);
    dialog = screen.getByRole("dialog", { name: "Resource usage" });
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(3);

    rerender(<Harness usage={unavailable} />);
    dialog = screen.getByRole("dialog", { name: "Resource usage" });
    expect(within(dialog).getByRole("status")).toHaveTextContent("Usage unavailable");
    expect(within(dialog).queryAllByRole("listitem")).toHaveLength(0);
    expect(dialog).not.toHaveTextContent("10.0%");
    expect(dialog).not.toHaveTextContent("GB");
  });

  it("R9/R10: slides up above the footer, keeps the base row distinct, and drops animation under reduced motion", async () => {
    const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
    const css = readFileSync(`${cwd}/src/features/resources/ResourceBreakdownPane.module.css`, "utf8");
    const pane = /\.pane\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    const open = /\.open\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    const base = /\.baseRow\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(pane).toMatch(/position:\s*fixed/);
    expect(pane).toMatch(/bottom:\s*32px/);
    expect(pane).toMatch(/transform:\s*translateY\(12px\)/);
    expect(pane).toMatch(/transition:/);
    expect(open).toMatch(/transform:\s*translateY\(0\)/);
    expect(base).toMatch(/border-top:\s*1px dashed/);
    expect(base).toMatch(/background:\s*transparent/);
    expect(css).toContain("@keyframes rowArrival");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toMatch(/transition:\s*none/);
    expect(reduced).toMatch(/animation:\s*none/);

    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      ...original(query),
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    try {
      render(<Harness usage={ready()} initialOpen={false} />);
      await userEvent.click(screen.getByRole("button", { name: "Stats" }));
      expect(screen.getByRole("dialog", { name: "Resource usage" })).toBeInTheDocument();
      await userEvent.keyboard("{Escape}");
      expect(screen.queryByRole("dialog", { name: "Resource usage" })).toBeNull();
    } finally {
      window.matchMedia = original;
    }
  });
});
