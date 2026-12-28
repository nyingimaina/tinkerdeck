// @ts-expect-error -- Node's fs is available to the test runner; the window build ships no Node types.
import { readFileSync } from "node:fs";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ResourceUsage } from "../../api/resources";

vi.mock("../../api/resources", () => ({
  resourceApi: { usage: vi.fn(), onUsage: vi.fn(), setReadout: vi.fn() },
}));

import { ResourceReadout } from "./ResourceReadout";
import { RESOURCE_BREAKDOWN_PANE_ID } from "./resourceFormat";
import { ResourceUsageContext } from "./ResourceUsageProvider";

const ready = (cpuPercent: number, memoryBytes = 1024 ** 3): ResourceUsage => ({
  state: "ready",
  total: { cpuPercent, memoryBytes },
  breakdown: [],
});

const measuring: ResourceUsage = { state: "measuring", total: { cpuPercent: 0, memoryBytes: 0 }, breakdown: [] };
const unavailable: ResourceUsage = { state: "unavailable", total: { cpuPercent: 0, memoryBytes: 0 }, breakdown: [] };

const renderReadout = (usage: ResourceUsage, open = false, onToggle = vi.fn()) => {
  const view = render(
    <ResourceUsageContext.Provider value={usage}>
      <ResourceReadout open={open} onToggle={onToggle} />
    </ResourceUsageContext.Provider>,
  );
  return { ...view, onToggle };
};

describe("ResourceReadout (R8, R10)", () => {
  it("R8: renders a clickable footer button showing CPU and memory with the pane wiring", async () => {
    const { onToggle } = renderReadout(ready(12.5, 1.5 * 1024 ** 3));
    const button = screen.getByRole("button", { name: /Resource usage: 12\.5% CPU, 1\.5 GB memory/ });
    expect(button).toHaveTextContent("12.5%");
    expect(button).toHaveTextContent("1.5 GB");
    expect(button).toHaveAttribute("aria-haspopup", "dialog");
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button).toHaveAttribute("aria-controls", RESOURCE_BREAKDOWN_PANE_ID);

    await userEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("R8/R9: reports an open pane through aria-expanded and still toggles", async () => {
    const { onToggle } = renderReadout(ready(5), true);
    const button = screen.getByRole("button", { name: /Resource usage/ });
    expect(button).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("R10: shows Measuring… before the first reading and Usage unavailable after failure, never fake zeros", () => {
    const { rerender } = render(
      <ResourceUsageContext.Provider value={measuring}>
        <ResourceReadout open={false} onToggle={() => {}} />
      </ResourceUsageContext.Provider>,
    );
    const button = screen.getByRole("button", { name: "Resource usage: Measuring…" });
    expect(button).toHaveTextContent("Measuring…");
    expect(button).not.toHaveTextContent("0.0%");

    rerender(
      <ResourceUsageContext.Provider value={unavailable}>
        <ResourceReadout open={false} onToggle={() => {}} />
      </ResourceUsageContext.Provider>,
    );
    expect(screen.getByRole("button", { name: "Resource usage: Usage unavailable" })).toHaveTextContent(
      "Usage unavailable",
    );
    expect(screen.getByRole("button", { name: /Usage unavailable/ })).not.toHaveTextContent("0.0%");
  });

  it("R6/R8: updates the visible figures when a new live sample arrives", async () => {
    const { rerender } = render(
      <ResourceUsageContext.Provider value={ready(10)}>
        <ResourceReadout open={false} onToggle={() => {}} />
      </ResourceUsageContext.Provider>,
    );
    expect(screen.getByRole("button", { name: /10\.0%/ })).toBeInTheDocument();

    rerender(
      <ResourceUsageContext.Provider value={ready(22.5, 2 * 1024 ** 3)}>
        <ResourceReadout open={false} onToggle={() => {}} />
      </ResourceUsageContext.Provider>,
    );
    expect(screen.getByRole("button", { name: /22\.5% CPU, 2\.0 GB memory/ })).toBeInTheDocument();
  });

  it("R8/R10: uses the muted 12px tabular-numeral style, truncates long values and respects reduced motion", () => {
    const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
    const css = readFileSync(`${cwd}/src/features/resources/ResourceReadout.module.css`, "utf8");
    const rule = /\.readout\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toMatch(/font-size:\s*12px/);
    expect(rule).toMatch(/font-variant-numeric:\s*tabular-nums/);
    expect(rule).toMatch(/color:\s*var\(--muted\)/);
    expect(rule).toMatch(/max-width:/);
    expect(rule).toMatch(/overflow:\s*hidden/);
    expect(rule).toMatch(/white-space:\s*nowrap/);
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toMatch(/animation:\s*none/);
  });
});
