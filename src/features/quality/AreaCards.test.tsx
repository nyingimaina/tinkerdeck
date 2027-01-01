import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AreaCounts, AreaRules } from "../../api/quality";
import { AreaCards } from "./AreaCards";

// jsdom measures everything as zero wide, so the charts get a fixed width instead.
vi.mock("recharts", async (importOriginal) => {
  const { cloneElement } = await import("react");
  const actual = await importOriginal<typeof import("recharts")>();
  return {
    ...actual,
    ResponsiveContainer: ({ children, height }: { children: import("react").ReactElement; height: number }) =>
      cloneElement(children, { width: 320, height }),
  };
});

const none = { high: 0, medium: 0, low: 0 };
const byArea: AreaCounts = {
  security: { high: 1, medium: 0, low: 7 },
  health: { high: 0, medium: 0, low: 2 },
  efficiency: none,
  unsorted: { high: 1, medium: 0, low: 0 },
};
const rules: AreaRules = { security: 2, health: 1, efficiency: 3, unsorted: 1 };

const card = (name: string) => screen.getByRole("listitem", { name });

describe("area cards", () => {
  it("R5/R6: each area is rated in words with its numbers, and one with no findings shows zeros, not a chart", () => {
    render(<AreaCards byArea={byArea} rulesByArea={rules} partly={false} onSelect={vi.fn()} />);
    expect(card("Security")).toHaveTextContent("Blocking");
    expect(card("Health")).toHaveTextContent("Needs attention");
    expect(within(card("Health")).getByRole("button", { name: "Health Low 2" })).toBeEnabled();
    expect(card("Efficiency")).toHaveTextContent("GoodHigh 0 · Medium 0 · Low 0No findings");
    expect(within(card("Efficiency")).queryByTestId("severity-chart")).not.toBeInTheDocument();
    expect(screen.getByText("1 finding comes from rules with no area and counts only in the whole rating.")).toBeInTheDocument();
  });

  it("R6: a partly checked area with no findings is Good only in the part checked", () => {
    render(<AreaCards byArea={byArea} rulesByArea={rules} partly />);
    expect(card("Efficiency")).toHaveTextContent("Good in the part checked");
  });

  it("R6: an area with no rules, or no check at all, is Not measured with no numbers", () => {
    const { rerender } = render(<AreaCards byArea={byArea} rulesByArea={{ ...rules, efficiency: 0 }} partly={false} />);
    expect(card("Efficiency").textContent).toBe("EfficiencyNot measured");
    rerender(<AreaCards byArea={null} rulesByArea={null} partly={false} />);
    for (const name of ["Security", "Health", "Efficiency"]) expect(card(name).textContent).toBe(`${name}Not measured`);
  });

  it("R9: the list and its cards are named Areas and by area unless told otherwise, and can carry more", () => {
    const { rerender } = render(<AreaCards byArea={byArea} rulesByArea={rules} partly={false} />);
    expect(screen.getByRole("list", { name: "Areas" })).toBeInTheDocument();
    expect(card("Security")).toBeInTheDocument();
    const detail = (area: string) => <p>About {area}</p>;
    rerender(
      <AreaCards byArea={byArea} rulesByArea={rules} partly={false} label="Overview" cardName="overview" detail={detail} />,
    );
    expect(screen.getByRole("list", { name: "Overview" })).toBeInTheDocument();
    expect(card("Health overview")).toHaveTextContent("About health");
  });

  it("R5: choosing an area's severity asks for that area's findings and their whole count", () => {
    const onSelect = vi.fn();
    render(<AreaCards byArea={byArea} rulesByArea={rules} partly={false} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "Security Low 7" }));
    expect(onSelect).toHaveBeenCalledWith({ severity: "low", area: "security", total: 7 });
  });

  it("R5: without a way to open findings the numbers are text and there are no buttons", () => {
    render(<AreaCards byArea={byArea} rulesByArea={rules} partly={false} />);
    expect(card("Security")).toHaveTextContent("High 1 · Medium 0 · Low 7");
    expect(within(card("Security")).getByTestId("severity-chart")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
