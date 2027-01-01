import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrendPoint } from "../../api/quality";

const { quality } = vi.hoisted(() => ({ quality: { historyTrends: vi.fn() } }));
vi.mock("../../api/quality", () => ({ qualityApi: quality }));
vi.mock("../../api/tauri", () => ({ api: {}, errorText: String }));
// jsdom has no layout, so the chart is given a fixed size.
vi.mock("recharts", async (importOriginal) => {
  const { cloneElement } = await import("react");
  return {
    ...(await importOriginal<typeof import("recharts")>()),
    ResponsiveContainer: ({ children, height }: { children: import("react").ReactElement; height: number }) =>
      cloneElement(children, { width: 320, height }),
  };
});

import { taskRegistry } from "../../shared/tasks/taskRegistry";
import { TrendsView } from "./TrendsView";
// Lazy, and brings recharts; load it up front so no test's time limit pays for that.
import "./TrendChart";

const counts = { high: 1, medium: 2, low: 3 };
const point = (id: number, over: Partial<TrendPoint> = {}): TrendPoint => ({
  id: `p${id}`,
  // Minutes apart, all on one day.
  finishedAt: new Date(2027, 0, 1, 9, id % 60).getTime() + Math.floor(id / 60) * 3_600_000,
  partly: false,
  missed: "",
  security: counts,
  health: counts,
  efficiency: counts,
  unsorted: { high: 0, medium: 0, low: 0 },
  ...over,
});
const points = (count: number) => Array.from({ length: count }, (_, i) => point(i));

const view = (active = true) => <TrendsView workspaceId="w" active={active} />;
const graph = (name: string) => screen.findByRole("figure", { name: `${name} trend` });
const drawn = (figure: HTMLElement) => figure.querySelectorAll('[data-point="high"]');

beforeEach(() => {
  taskRegistry.reset();
  quality.historyTrends.mockReset();
  quality.historyTrends.mockResolvedValue(points(3));
});

describe("trends", () => {
  it("R3: three graphs each show the three checks of one day as separate points", async () => {
    render(view());

    for (const name of ["Security", "Health", "Efficiency"]) {
      const figure = await graph(name);
      expect(drawn(figure)).toHaveLength(3);
      expect(figure.querySelectorAll('[data-point="medium"]')).toHaveLength(3);
      expect(figure.querySelectorAll('[data-point="low"]')).toHaveLength(3);
      expect(within(figure).getByText(/dashed line, squares/)).toBeInTheDocument();
    }
    expect(screen.queryByRole("navigation", { name: "Graph range" })).toBeNull();
  });

  it("R3: a partly checked point has its own focusable marker that states what was missed", async () => {
    quality.historyTrends.mockResolvedValue([point(1), point(2, { partly: true, missed: "big.rs" })]);
    render(view());

    const figure = await graph("Security");
    const marker = within(figure).getByRole("button", { name: /Partly checked,.*Not checked: big\.rs/ });
    expect(marker).toHaveAttribute("tabindex", "0");
    fireEvent.focus(marker);
    expect(within(figure).getByRole("status")).toHaveTextContent("Not checked: big.rs");
    expect(within(figure).getAllByRole("button")).toHaveLength(1);
  });

  it("R3: an area with no rules draws no point there", async () => {
    quality.historyTrends.mockResolvedValue([point(1), point(2, { health: null })]);
    render(view());

    expect(drawn(await graph("Health"))).toHaveLength(1);
    expect(drawn(await graph("Security"))).toHaveLength(2);
  });

  it("R3: the values are also there as a table", async () => {
    quality.historyTrends.mockResolvedValue([point(1), point(2, { health: null, partly: true, missed: "big.rs" })]);
    render(view());
    await graph("Security");

    fireEvent.click(screen.getByRole("button", { name: "Show the values as a table" }));

    const table = screen.getByRole("table");
    expect(table).toHaveTextContent("High 1 · Medium 2 · Low 3");
    expect(table).toHaveTextContent("Not measured");
    expect(table).toHaveTextContent("Partly checked. Not checked: big.rs");
  });

  it("R3: with no qualifying check it says to run one, with one that a second is needed", async () => {
    quality.historyTrends.mockResolvedValue([]);
    const { unmount } = render(view());
    expect(await screen.findByText("Run a whole-project check to see trends here.")).toBeInTheDocument();
    unmount();

    quality.historyTrends.mockResolvedValue([point(1)]);
    render(view());
    expect(await screen.findByText("A second check is needed to see a trend.")).toBeInTheDocument();
    expect(drawn(await graph("Security"))).toHaveLength(1);
  });

  it("R6: with no qualifying check every area reads Not measured, with no numbers", async () => {
    quality.historyTrends.mockResolvedValue([]);
    render(view());

    for (const name of ["Security", "Health", "Efficiency"]) {
      expect((await screen.findByRole("listitem", { name })).textContent).toBe(`${name}Not measured`);
    }
  });

  it("A3: says how many findings are on no graph", async () => {
    quality.historyTrends.mockResolvedValue([point(1, { unsorted: { high: 1, medium: 1, low: 0 } })]);
    render(view());

    expect(await screen.findByText(/2 findings in the newest plotted check, from rules with no area, are not on any graph/)).toBeInTheDocument();
  });

  it("A6: 120 checks are shown 50 at a time, and Earlier and Later reach all of them", async () => {
    quality.historyTrends.mockResolvedValue(points(120));
    render(view());
    expect(await screen.findByText("Checks 71 to 120 of 120")).toBeInTheDocument();
    expect(drawn(await graph("Security"))).toHaveLength(50);
    expect(screen.getByRole("button", { name: "Later" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Earlier" }));
    fireEvent.click(screen.getByRole("button", { name: "Earlier" }));

    expect(screen.getByText("Checks 1 to 20 of 120")).toBeInTheDocument();
    expect(drawn(await graph("Security"))).toHaveLength(20);
    expect(screen.getByRole("button", { name: "Earlier" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    expect(screen.getByText("Checks 21 to 70 of 120")).toBeInTheDocument();
  });

  it("R3: says it is loading, reports a history that cannot be read, and reads again on request", async () => {
    let fail: (reason: string) => void = () => {};
    quality.historyTrends.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    render(view());
    expect(screen.getByRole("status")).toHaveTextContent("Loading trends…");

    await act(async () => fail("damaged"));
    expect(screen.getByRole("alert")).toHaveTextContent("Trends could not be read: damaged");
    expect(screen.queryByText(/Run a whole-project check/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await graph("Security")).toBeInTheDocument();
  });

  const none = { items: [], more: 0 };
  const changed = point(2, {
    health: null,
    changes: {
      security: {
        items: [
          { rule: "no-injection", what: "added", from: null, to: null },
          { rule: "mine", what: "added", from: null, to: null },
          { rule: "old", what: "removed", from: null, to: null },
          { rule: "hard", what: "severity", from: "low", to: "high" },
        ],
        more: 2,
      },
      health: {
        items: [
          { rule: "gone", what: "movedOut", from: "health", to: null },
          { rule: "in", what: "movedIn", from: "security", to: "health" },
        ],
        more: 0,
      },
      efficiency: none,
    },
  });
  const securityWords =
    "Added or switched on: no-injection, mine. Removed or switched off: old. Severity changed: hard (Low to High). And 2 more.";
  const healthWords = "Moved to no area: gone. Moved here from Security: in.";

  it("R10: only the graph of an area whose rules changed has a mark, which lists the changes", async () => {
    const same = { security: none, health: none, efficiency: none };
    quality.historyTrends.mockResolvedValue([point(1, { changes: same }), changed, point(3, { changes: same })]);
    render(view());

    const security = await graph("Security");
    const mark = within(security).getByRole("button", { name: /^Rules changed,/ });
    expect(mark).toHaveAttribute("tabindex", "0");
    expect(mark.getAttribute("aria-label")).toContain(securityWords);
    fireEvent.focus(mark);
    expect(within(security).getByRole("status")).toHaveTextContent(securityWords);
    expect(within(security).getAllByRole("button")).toHaveLength(1);

    // Its area has no values at this point, and it is still marked.
    const health = await graph("Health");
    const moved = within(health).getByRole("button", { name: /^Rules changed,/ });
    fireEvent.mouseEnter(moved);
    expect(within(health).getByRole("status")).toHaveTextContent(healthWords);

    const efficiency = await graph("Efficiency");
    expect(within(efficiency).queryByRole("button")).toBeNull();
    // A flag and its words: not colour alone.
    expect(within(efficiency).getByText("Rules changed")).toBeInTheDocument();
  });

  it("A2: the table names the area and rules of each marked check and is empty for the others", async () => {
    quality.historyTrends.mockResolvedValue([point(1), changed]);
    render(view());
    await graph("Security");

    fireEvent.click(screen.getByRole("button", { name: "Show the values as a table" }));

    const [head, first, second] = within(screen.getByRole("table")).getAllByRole("row");
    const last = (row: HTMLElement, role: "columnheader" | "cell") => within(row).getAllByRole(role).slice(-1)[0];
    expect(last(head, "columnheader")).toHaveTextContent("Rules changed");
    expect(last(first, "cell")).toHaveTextContent(/^$/);
    expect(last(second, "cell")).toHaveTextContent(
      `Security: ${securityWords} Health: ${healthWords}`,
    );
  });

  it("R3: a hidden view reads nothing", () => {
    render(view(false));

    expect(quality.historyTrends).not.toHaveBeenCalled();
  });
});
