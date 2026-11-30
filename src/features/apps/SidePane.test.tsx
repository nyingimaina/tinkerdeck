// @ts-expect-error -- Node's fs is available to the test runner; the window build ships no Node types.
import { readFileSync } from "node:fs";
import { useEffect } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BranchMenu } from "../git/BranchMenu";
import { Dialog } from "./Dialog";
import { SidePane } from "./SidePane";

const pane = () => document.querySelector('[class*="ZestResponsiveLayout-module_sidePane"]');
const behindContent = () => document.querySelector('[class*="ZestResponsiveLayout-module_detailPane"]');

const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
const readJson = (path: string) => JSON.parse(readFileSync(`${cwd}/${path}`, "utf8"));

/** Stands in for the command palette: a blocking modal above the pane that owns Escape. */
function FakePalette({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label="Command palette">
      palette
    </div>
  );
}

describe("SidePane", () => {
  it("A2: package.json and package-lock.json record the approved 2.8.0 responsive-layout package", () => {
    const pkg = readJson("package.json") as { dependencies?: Record<string, string> };
    expect(pkg.dependencies?.["jattac.libs.web.zest-responsive-layout"]).toBe("^2.8.0");

    const lock = readJson("package-lock.json") as {
      packages?: Record<string, { version?: string }>;
    };
    const entry = lock.packages?.["node_modules/jattac.libs.web.zest-responsive-layout"];
    expect(entry?.version).toBe("2.8.0");
  });

  it("R8/A2: renders its content inside the approved package's side pane with its own stylesheet", () => {
    render(
      <SidePane title="Find themes">
        <p>Body</p>
      </SidePane>,
    );
    expect(screen.getByText("Body")).toBeInTheDocument();
    expect(pane()).not.toBeNull();
    const css = [...document.head.querySelectorAll("style")]
      .map((s) => s.textContent ?? "")
      .join("\n");
    expect(css).toContain("ZestResponsiveLayout-module_sidePane");
  });

  it("A3: the close control has an accessible name and runs the close action", async () => {
    const onClose = vi.fn();
    render(
      <SidePane onClose={onClose} closeLabel="Close Find themes">
        <p>Body</p>
      </SidePane>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Close Find themes" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("A3: Escape dismisses a pane that has a close action", async () => {
    const onClose = vi.fn();
    render(
      <SidePane onClose={onClose}>
        <p>Body</p>
      </SidePane>,
    );
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("A3: a pane with no close action has no close control and Escape does nothing", async () => {
    render(
      <SidePane>
        <p>Body</p>
      </SidePane>,
    );
    expect(screen.queryByRole("button")).toBeNull();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByText("Body")).toBeInTheDocument();
  });

  it("R8: the pane takes the app theme's panel and text colours so dialogs stay readable in the dark theme", () => {
    render(
      <SidePane onClose={vi.fn()}>
        <p>Body</p>
      </SidePane>,
    );
    const element = pane() as HTMLElement;
    const style = element.getAttribute("style") ?? "";
    expect(style).toContain("background: var(--panel)");
    expect(style).toContain("color: var(--text)");
    expect(style).toContain("--zest-pane-bg: var(--panel)");
    expect(style).toContain("--zest-pane-divider: var(--border)");
  });

  it("R8: at a 360px-wide window the package uses its full-width mobile pane", () => {
    const width = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 360 });
    try {
      render(
        <SidePane onClose={vi.fn()}>
          <p>Body</p>
        </SidePane>,
      );
      expect(pane()?.className).toContain("mobileOverlay");
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    }
  });

  it("A5: a non-blocking pane drops the blocking host and leaves the app behind clickable and undimmed", async () => {
    const behind = vi.fn();
    const { container } = render(
      <>
        <button onClick={behind}>Behind</button>
        <SidePane nonBlocking title="Git" onClose={vi.fn()}>
          <p>Pane body</p>
        </SidePane>
      </>,
    );

    // No hand-built full-window host wraps the layout, and the package's own dimming overlay is off.
    const layout = container.querySelector('[class*="ZestResponsiveLayout-module_container"]');
    expect(layout?.parentElement).toBe(container);
    expect(document.querySelector('[class*="ZestResponsiveLayout-module_detailOverlayVisible"]')).toBeNull();

    // The package's non-modal mode removes the inert/aria-hidden screen that would disable the app.
    expect(behindContent()).not.toHaveAttribute("inert");
    expect(behindContent()).not.toHaveAttribute("aria-hidden");

    await userEvent.click(screen.getByRole("button", { name: "Behind" }));
    expect(behind).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Pane body")).toBeInTheDocument();
  });

  it("A5: blocking panes still dim and disable the app behind, so Dialog and the branch picker stay modal", () => {
    render(
      <SidePane title="Quit?">
        <p>Body</p>
      </SidePane>,
    );
    expect(behindContent()).toHaveAttribute("inert");
    expect(behindContent()).toHaveAttribute("aria-hidden", "true");
  });

  it("R8/A5: the real Dialog keeps the blocking overlay, so the app behind stays dimmed and disabled", () => {
    render(
      <Dialog
        title="Delete?"
        actions={[
          { label: "Delete", onClick: vi.fn() },
          { label: "Cancel", onClick: vi.fn() },
        ]}
      >
        <p>confirm</p>
      </Dialog>,
    );
    expect(screen.getByRole("dialog", { name: "Delete?" })).toBeInTheDocument();
    expect(document.querySelector('[class*="ZestResponsiveLayout-module_detailOverlayVisible"]')).not.toBeNull();
    expect(behindContent()).toHaveAttribute("inert");
    expect(behindContent()).toHaveAttribute("aria-hidden", "true");
  });

  it("R8/A5: the real branch picker keeps the blocking overlay, so the app behind stays dimmed and disabled", () => {
    render(
      <BranchMenu
        branches={{ current: "main", local: ["main", "feature"], remote: ["release"] }}
        onPick={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole("dialog", { name: "Switch branch" })).toBeInTheDocument();
    expect(document.querySelector('[class*="ZestResponsiveLayout-module_detailOverlayVisible"]')).not.toBeNull();
    expect(behindContent()).toHaveAttribute("inert");
    expect(behindContent()).toHaveAttribute("aria-hidden", "true");
  });

  it("A5: at 360px the non-blocking pane follows the mobile presentation and stays usable", async () => {
    const width = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 360 });
    const onClose = vi.fn();
    const inside = vi.fn();
    try {
      render(
        <SidePane nonBlocking title="Git" onClose={onClose}>
          <button onClick={inside}>Inside</button>
        </SidePane>,
      );
      expect(pane()?.className).toContain("mobileOverlay");
      await userEvent.click(screen.getByRole("button", { name: "Inside" }));
      expect(inside).toHaveBeenCalledTimes(1);
      await userEvent.keyboard("{Escape}");
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    }
  });

  it("R8: Escape closes the dialog above a non-blocking pane and leaves the pane open", async () => {
    const paneClose = vi.fn();
    const dialogCancel = vi.fn();
    render(
      <>
        <SidePane nonBlocking title="Edit workspace" onClose={paneClose}>
          <p>form</p>
        </SidePane>
        <Dialog
          title="Delete?"
          actions={[
            { label: "Delete", onClick: vi.fn() },
            { label: "Cancel", onClick: dialogCancel },
          ]}
        >
          <p>confirm</p>
        </Dialog>
      </>,
    );

    await userEvent.keyboard("{Escape}");
    expect(dialogCancel).toHaveBeenCalledTimes(1);
    expect(paneClose).not.toHaveBeenCalled();
    expect(screen.getByText("form")).toBeInTheDocument();
  });

  it("R8: a pane mounted but marked inactive ignores Escape", async () => {
    const onClose = vi.fn();
    render(
      <SidePane nonBlocking active={false} onClose={onClose}>
        <p>Body</p>
      </SidePane>,
    );
    await userEvent.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("R8: Escape closes a blocking surface above a non-blocking pane and leaves the pane open", async () => {
    const paneClose = vi.fn();
    const paletteClose = vi.fn();
    render(
      <>
        <SidePane nonBlocking title="Edit workspace" onClose={paneClose}>
          <p>form</p>
        </SidePane>
        <FakePalette onClose={paletteClose} />
      </>,
    );

    await userEvent.keyboard("{Escape}");
    expect(paletteClose).toHaveBeenCalledTimes(1);
    expect(paneClose).not.toHaveBeenCalled();
    expect(screen.getByText("form")).toBeInTheDocument();
  });
});

// The window's test renderer paints no CSS (vite.config.ts sets test.css false), so the pane's
// arrival rules are read from the stylesheet raw, the same way CommandPalette.styles.test.ts does.
const paneCss = readFileSync(`${cwd}/src/features/apps/SidePane.module.css`, "utf8");
const escapeSelector = (selector: string) => selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const cssBlock = (source: string, selector: string): string =>
  new RegExp(`${escapeSelector(selector)}\\s*\\{([^}]*)\\}`).exec(source)?.[1] ?? "";
const cssDeclaration = (block: string, property: string): string =>
  new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+);`).exec(block)?.[1]?.trim() ?? "";
// The .overlay prefix keeps the non-blocking panes (add/edit form, git drawer) out; the trailing
// __ matches only the pane surface, not the package's header or content columns (R3).
const paneSurfaceSelector = '.overlay [class*="ZestResponsiveLayout-module_sidePane__"]';
const reducedMotion = paneCss.slice(paneCss.indexOf("@media (prefers-reduced-motion: reduce)"));

describe("Side pane arrival styling (R3)", () => {
  it("R3: the whole pane arrives with a short slide-and-fade keyframe", () => {
    const frames = /@keyframes\s+sidePaneArrival\s*\{([\s\S]*?)\n\}/.exec(paneCss)?.[1] ?? "";
    expect(frames).toContain("opacity: 0");
    expect(frames).toContain("translateX(24px)");
    expect(frames).toContain("opacity: 1");
    expect(frames).toContain("translateX(0)");
    // Only composited opacity/transform move: no wipe/width/clip motion, and no pointer-events
    // change that could swallow a click on the confirm while the arrival runs.
    expect(frames).not.toMatch(/\b(?:width|height|clip-path)\b/);
    expect(frames).not.toContain("pointer-events");
  });

  it("R3: the 140ms ease-out arrival runs on the blocking pane surface, not the overlay or its columns", () => {
    const ruleBlock = cssBlock(paneCss, paneSurfaceSelector);
    expect(cssDeclaration(ruleBlock, "animation")).toBe("sidePaneArrival 140ms ease-out");
    // The overlay wrapper itself and the package's header/content remain outside the motion.
    expect(cssDeclaration(cssBlock(paneCss, ".overlay"), "animation")).toBe("");
    expect(paneSurfaceSelector).not.toContain("_sidePaneHeader");
    expect(paneSurfaceSelector).not.toContain("_sidePaneContent");
  });

  it("R3: the arrival is a one-shot motion with no fill mode or second transition fighting it", () => {
    const ruleBlock = cssBlock(paneCss, paneSurfaceSelector);
    expect(ruleBlock).not.toContain("infinite");
    expect(ruleBlock).not.toMatch(/\b(?:forwards|backwards|both)\b/);
    expect(ruleBlock).not.toContain("transition");
  });

  it("R3: reduced motion removes the slide while the fixed pane and its confirm stay put", () => {
    expect(paneCss).toContain("@media (prefers-reduced-motion: reduce)");
    const ruleBlock = cssBlock(reducedMotion, paneSurfaceSelector);
    expect(cssDeclaration(ruleBlock, "animation")).toBe("none");
  });
});

describe("Side pane close control (R1)", () => {
  it("R1: the pane's own Close stays a normal bordered button, quieter than the full-width confirm", () => {
    const close = cssBlock(paneCss, ".close");
    // A normal button: a bordered, panel-coloured control, not a solid accent/red fill.
    expect(cssDeclaration(close, "border")).toBe("1px solid var(--border)");
    expect(cssDeclaration(close, "background")).toBe("var(--panel-2)");
    expect(cssDeclaration(close, "width")).toBe("");
    // It keeps the small 32px height instead of the 44px full-width confirm block, and never
    // borrows the confirm's accent/red fill, so it does not compete for attention.
    expect(cssDeclaration(close, "min-height")).toBe("32px");
    expect(close).not.toMatch(/var\(--(?:accent|red)\)/);
    // Demoting it still leaves focus visible, so the control stays keyboard-reachable.
    expect(cssDeclaration(cssBlock(paneCss, ".close:focus-visible"), "outline")).toContain("var(--accent)");
  });
});
