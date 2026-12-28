// @ts-expect-error -- Node's fs is available to the test runner; the window build ships no Node types.
import { readFileSync } from "node:fs";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AppFooter } from "./AppFooter";

describe("AppFooter", () => {
  it("R2: keeps a persistent status footer that shows the app version", () => {
    render(<AppFooter version="2.0.0" />);
    const footer = screen.getByRole("contentinfo", { name: "Status" });
    expect(footer).toHaveTextContent("Tinkerdeck");
    expect(footer).toHaveTextContent("v2.0.0");
  });

  it("R2: adds no control that duplicates a primary action", () => {
    render(<AppFooter version="2.0.0" />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("R2: says so plainly when the version is not available", () => {
    render(<AppFooter version="" />);
    expect(screen.getByRole("contentinfo", { name: "Status" })).toHaveTextContent("version unknown");
  });

  it("R6: keeps one sidebar toggle that reads and reports the shared sidebar state", async () => {
    const onToggle = vi.fn();
    render(<AppFooter version="2.0.0" sidebarCollapsed={false} onToggleSidebar={onToggle} />);
    const toggle = screen.getByRole("button", { name: "Toggle sidebar" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(screen.getAllByRole("button")).toHaveLength(1);
    await userEvent.click(toggle);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("R6: shows the footer toggle in its collapsed state when the sidebar is collapsed", () => {
    render(<AppFooter version="2.0.0" sidebarCollapsed onToggleSidebar={() => {}} />);
    expect(screen.getByRole("button", { name: "Toggle sidebar" })).toHaveAttribute("aria-pressed", "true");
  });

  it("R6: the footer stays above optional parts: the toggle is rendered beside the version, never instead of it", () => {
    render(<AppFooter version="2.0.0" sidebarCollapsed={false} onToggleSidebar={() => {}} />);
    const footer = screen.getByRole("contentinfo", { name: "Status" });
    expect(footer).toHaveTextContent("Tinkerdeck");
    expect(footer).toHaveTextContent("v2.0.0");
    expect(footer).toContainElement(screen.getByRole("button", { name: "Toggle sidebar" }));
  });

  it("R4: shows the workspace's current branch as a clickable control and opens the Git tab", async () => {
    const onOpenGit = vi.fn();
    render(
      <AppFooter
        version="2.0.0"
        sidebarCollapsed={false}
        onToggleSidebar={() => {}}
        branch="feature/login"
        onOpenGit={onOpenGit}
      />,
    );
    const branch = screen.getByRole("button", { name: /feature\/login/ });
    expect(branch).toBeInTheDocument();
    await userEvent.click(branch);
    expect(onOpenGit).toHaveBeenCalledTimes(1);
  });

  it("R4: shows no branch control or empty placeholder when the branch is absent", () => {
    const { rerender } = render(<AppFooter version="2.0.0" />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("contentinfo", { name: "Status" })).toHaveTextContent("Tinkerdeck");

    rerender(<AppFooter version="2.0.0" branch={null} onOpenGit={() => {}} />);
    expect(screen.queryByRole("button")).toBeNull();

    rerender(<AppFooter version="2.0.0" branch="" onOpenGit={() => {}} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("R4: a long branch name is truncated and does not push the sidebar toggle or version out of reach", () => {
    const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
    const css = readFileSync(`${cwd}/src/features/apps/AppFooter.module.css`, "utf8");
    const branch = /\.branch\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    const name = /\.branchName\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    const footer = /\.footer\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(branch).toMatch(/max-width:/);
    expect(name).toMatch(/overflow:\s*hidden/);
    expect(name).toMatch(/text-overflow:\s*ellipsis/);
    expect(name).toMatch(/white-space:\s*nowrap/);
    expect(footer).toMatch(/display:\s*flex/);
    expect(footer).toMatch(/white-space:\s*nowrap/);
  });
});

describe("AppFooter resource readout slot (R8)", () => {
  it("R8: renders the readout immediately before the version and keeps the version visible beside it", () => {
    render(
      <AppFooter
        version="2.0.0"
        resourceReadout={<button type="button">12.5% · 1.2 GB</button>}
      />,
    );
    const footer = screen.getByRole("contentinfo", { name: "Status" });
    const version = screen.getByTitle("Tinkerdeck version");
    const readout = screen.getByRole("button", { name: "12.5% · 1.2 GB" });
    expect(footer).toContainElement(version);
    expect(version.previousElementSibling).toContainElement(readout);
    expect(footer).toHaveTextContent("v2.0.0");
  });

  it("R8: with the readout off the footer keeps the version and leaves no empty placeholder", () => {
    const { rerender } = render(<AppFooter version="2.0.0" />);
    const footer = screen.getByRole("contentinfo", { name: "Status" });
    const version = screen.getByTitle("Tinkerdeck version");
    expect(footer).toHaveTextContent("v2.0.0");
    expect(version.previousElementSibling?.textContent).toBe("");
    expect(screen.queryByRole("button")).toBeNull();

    rerender(<AppFooter version="2.0.0" resourceReadout={null} />);
    expect(version.previousElementSibling?.textContent).toBe("");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("R8: a long readout shrinks and clips in its slot instead of pushing or overlapping the version", () => {
    const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
    const css = readFileSync(`${cwd}/src/features/apps/AppFooter.module.css`, "utf8");
    const slot = /\.readoutSlot\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    const version = /\.version\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    const footer = /\.footer\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(slot).toMatch(/flex:\s*0 1 auto/);
    expect(slot).toMatch(/min-width:\s*0/);
    expect(slot).toMatch(/overflow:\s*hidden/);
    expect(version).toMatch(/flex:\s*0 0 auto/);
    expect(footer).toMatch(/display:\s*flex/);
    expect(footer).toMatch(/white-space:\s*nowrap/);
  });
});
