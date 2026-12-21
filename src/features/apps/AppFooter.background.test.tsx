import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AppFooter } from "./AppFooter";

describe("AppFooter: background-terminal menu slot (R1, R5, A2)", () => {
  it("R1/A2: renders a supplied background-terminal menu beside the existing footer controls without replacing them", () => {
    render(
      <AppFooter
        version="2.0.0"
        sidebarCollapsed={false}
        onToggleSidebar={() => {}}
        branch="main"
        onOpenGit={() => {}}
        backgroundMenu={<button type="button">Background (2)</button>}
      />,
    );
    const footer = screen.getByRole("contentinfo", { name: "Status" });
    expect(footer).toHaveTextContent("Tinkerdeck");
    expect(footer).toHaveTextContent("v2.0.0");
    expect(within(footer).getByRole("button", { name: "Toggle sidebar" })).toBeInTheDocument();
    expect(within(footer).getByRole("button", { name: /main/ })).toBeInTheDocument();
    expect(within(footer).getByRole("button", { name: "Background (2)" })).toBeInTheDocument();
  });

  it("R5: renders no placeholder or extra control when no background-terminal menu is supplied", () => {
    const { rerender } = render(<AppFooter version="2.0.0" />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    rerender(<AppFooter version="2.0.0" backgroundMenu={null} />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
