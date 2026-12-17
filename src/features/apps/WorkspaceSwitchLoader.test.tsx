// @ts-expect-error -- Node's fs is available to the test runner; the window build ships no Node types.
import { readFileSync } from "node:fs";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { WorkspaceSwitchLoader } from "./WorkspaceSwitchLoader";

const readCss = () => readFileSync("src/features/apps/WorkspaceSwitchLoader.module.css", "utf8") as string;

describe("WorkspaceSwitchLoader (R5)", () => {
  it("R5: is a visible, accessible status label without relying on colour alone", () => {
    render(<WorkspaceSwitchLoader />);
    const status = screen.getByRole("status", { name: "Switching workspace…" });
    expect(status).toHaveTextContent("Switching workspace…");
    // The bouncing dots are decorative; the wording carries the meaning.
    expect(status.querySelector('[aria-hidden="true"]')).not.toBeNull();
    expect(status.className).toMatch(/loader/);
  });

  it("R5: renders nothing when not visible", () => {
    const { container } = render(<WorkspaceSwitchLoader visible={false} />);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("R5: accepts a custom accessible label and never blocks the pointer", () => {
    render(<WorkspaceSwitchLoader label="Opening workspace…" />);
    expect(screen.getByRole("status", { name: "Opening workspace…" })).toHaveTextContent("Opening workspace…");
    const css = readCss();
    expect(css).toMatch(/\.loader\s*\{[^}]*pointer-events:\s*none/s);
  });

  it("R5: has a playful animation that is removed under prefers-reduced-motion", () => {
    const css = readCss();
    expect(css).toMatch(/@keyframes\s+loader-bounce/);
    expect(css).toMatch(/\.dot\s*\{[^}]*animation:\s*loader-bounce/s);
    const reduced = css.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*)\}\s*$/);
    expect(reduced).not.toBeNull();
    expect(reduced?.[1]).toMatch(/\.dot\s*\{[^}]*animation:\s*none/s);
  });
});
