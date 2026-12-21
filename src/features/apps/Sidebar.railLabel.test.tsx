// @ts-expect-error node:fs is available test-time only
import { readFileSync } from "node:fs";
// @ts-expect-error node:path is available test-time only
import { join } from "node:path";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RailStatusDot, Sidebar } from "./Sidebar";
import type { AppDef, TermState } from "../../state/model";

declare const process: { cwd(): string };

const sidebarCss = readFileSync(join(process.cwd(), "src/features/apps/Sidebar.module.css"), "utf8");
const cssBlock = (selector: string): string =>
  new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`).exec(sidebarCss)?.[1] ?? "";
const cssDeclaration = (source: string, property: string): string =>
  new RegExp(`(?:^|;|\\s)${property}\\s*:\\s*([^;]+);`).exec(source)?.[1]?.trim() ?? "";

const app = (id: string, name: string): AppDef => ({
  id,
  name,
  root: `E:\\${id}`,
  terminals: [{ id: `${id}-t`, name: "api", cwd: ".", command: "", env: {} }],
});

const apps: AppDef[] = [app("a1", "pdfer"), app("a2", "projects")];
const stopped: TermState = { kind: "stopped" };
const stateOf = (): TermState => stopped;

const noMotion = ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addListener() {},
  removeListener() {},
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;

const reducedMotion = ((query: string) => ({
  matches: query.includes("prefers-reduced-motion"),
  media: query,
  onchange: null,
  addListener() {},
  removeListener() {},
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;

function renderCollapsed(workspaces: AppDef[] = apps, extra: Record<string, unknown> = {}) {
  const handlers = {
    onSelectApp: vi.fn(),
    onSelectTerminal: vi.fn(),
    onHome: vi.fn(),
    onTogglePane: vi.fn(),
  };
  const view = render(
    <Sidebar
      apps={workspaces}
      selectedAppId={workspaces[0]?.id ?? null}
      selectedTerminalId={null}
      stateOf={stateOf}
      homeActive={false}
      paneCollapsed
      {...handlers}
      {...extra}
    />,
  );
  return { ...view, ...handlers };
}

const labels = () => Array.from(document.body.querySelectorAll<HTMLElement>("[data-rail-label]"));

function place(element: HTMLElement, left: number, top: number) {
  element.getBoundingClientRect = () =>
    ({
      left,
      top,
      right: left + 36,
      bottom: top + 36,
      width: 36,
      height: 36,
      x: left,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect;
}

async function tabTo(user: ReturnType<typeof userEvent.setup>, target: HTMLElement) {
  for (let i = 0; i < 20; i++) {
    if (document.activeElement === target) return;
    await user.tab();
  }
  expect(document.activeElement).toBe(target);
}

beforeEach(() => {
  localStorage.clear();
  window.matchMedia = noMotion;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("collapsed rail workspace label (R1)", () => {
  it("R1: hovering a collapsed square shows its full name in a styled label attached to its right, outside the rail", async () => {
    const user = userEvent.setup();
    renderCollapsed();
    expect(labels()).toHaveLength(0);
    expect(screen.queryByText("pdfer")).toBeNull();

    const square = screen.getByRole("button", { name: "Open pdfer" });
    place(square, 6, 50);
    await user.hover(square);

    expect(labels()).toHaveLength(1);
    const label = labels()[0];
    expect(label).toHaveTextContent("pdfer");
    expect(label.parentElement).toBe(document.body);
    expect(label.closest("nav")).toBeNull();
    expect(label.style.left).toBe("42px");
    expect(label.style.top).toBe("50px");
    expect(label.className).toMatch(/label/);
  });

  it("R1: two workspaces starting with the same letter each show their own distinct full name", async () => {
    const user = userEvent.setup();
    renderCollapsed();
    const pdfer = screen.getByRole("button", { name: "Open pdfer" });
    const projects = screen.getByRole("button", { name: "Open projects" });

    await user.hover(pdfer);
    expect(labels()).toHaveLength(1);
    expect(labels()[0]).toHaveTextContent("pdfer");

    await user.unhover(pdfer);
    await user.hover(projects);
    expect(labels()).toHaveLength(1);
    expect(labels()[0]).toHaveTextContent("projects");
    expect(labels()[0]).not.toHaveTextContent("pdfer");
  });

  it("R1: a very long name with punctuation and non-English characters shows in full and stays inside the window", async () => {
    const user = userEvent.setup();
    const longName = "Café: build (2/3) — 日本語 workspaces with a very long name that should wrap";
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(320);
    renderCollapsed([app("a1", longName)]);
    const square = screen.getByRole("button", { name: `Open ${longName}` });
    place(square, 6, 50);
    await user.hover(square);

    const label = labels()[0];
    expect(label.textContent).toBe(longName);
    const left = parseFloat(label.style.left);
    const maxWidth = parseFloat(label.style.maxWidth);
    expect(left).toBeGreaterThanOrEqual(8);
    expect(maxWidth).toBeGreaterThan(0);
    expect(left + maxWidth).toBeLessThanOrEqual(320 - 8);
  });

  it("R1: a long name on a square near the bottom moves up to stay fully inside the window", async () => {
    const user = userEvent.setup();
    const longName = "Café: build (2/3) — 日本語 workspaces with a very long name that should wrap";
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const height = this.hasAttribute("data-rail-label") ? 60 : 0;
      return {
        left: 0,
        top: 0,
        right: 120,
        bottom: height,
        width: 120,
        height,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      } as DOMRect;
    });
    renderCollapsed([app("a1", longName)]);
    const square = screen.getByRole("button", { name: `Open ${longName}` });
    place(square, 6, 560);
    await user.hover(square);

    const label = labels()[0];
    expect(label.textContent).toBe(longName);
    const top = parseFloat(label.style.top);
    const maxHeight = parseFloat(label.style.maxHeight);
    expect(top).toBe(600 - 8 - 60);
    expect(maxHeight).toBe(60);
    expect(top + maxHeight).toBeLessThanOrEqual(600 - 8);
  });

  it("R1: a blank stored name shows ? in its label instead of an empty label", async () => {
    const user = userEvent.setup();
    renderCollapsed([app("a1", "   ")]);
    const square = document.querySelector<HTMLElement>("[data-workspace-id='a1']") as HTMLElement;
    await user.hover(square);
    expect(labels()).toHaveLength(1);
    expect(labels()[0].textContent).toBe("?");
  });
});

describe("collapsed rail label reveal (R2)", () => {
  it("R2: hover plays the reveal animation and finishes with the full name readable", async () => {
    const user = userEvent.setup();
    renderCollapsed();
    await user.hover(screen.getByRole("button", { name: "Open pdfer" }));
    const label = labels()[0];
    expect(label).toHaveTextContent("pdfer");
    expect(label.className).toMatch(/reveal/);
  });

  it("R2: moving the pointer off before the animation finishes removes the label instead of leaving it half-shown", async () => {
    const user = userEvent.setup();
    renderCollapsed();
    const square = screen.getByRole("button", { name: "Open pdfer" });
    await user.hover(square);
    expect(labels()).toHaveLength(1);
    await user.unhover(square);
    expect(labels()).toHaveLength(0);
  });

  it("R2: moving quickly across several squares leaves only the last square's label fully revealed", async () => {
    const user = userEvent.setup();
    const three = [app("a1", "pdfer"), app("a2", "projects"), app("a3", "Qonsol")];
    renderCollapsed(three);
    const first = screen.getByRole("button", { name: "Open pdfer" });
    const second = screen.getByRole("button", { name: "Open projects" });
    const third = screen.getByRole("button", { name: "Open Qonsol" });

    await user.hover(first);
    await user.unhover(first);
    await user.hover(second);
    await user.unhover(second);
    await user.hover(third);
    await user.unhover(third);
    await user.hover(second);

    expect(labels()).toHaveLength(1);
    expect(labels()[0]).toHaveTextContent("projects");
    expect(labels()[0]).not.toHaveTextContent("Qonsol");
    expect(labels()[0].className).toMatch(/reveal/);
  });

  it("R2: keyboard focus uses the same animated reveal", async () => {
    const user = userEvent.setup();
    renderCollapsed();
    const square = screen.getByRole("button", { name: "Open pdfer" });
    await tabTo(user, square);
    expect(labels()).toHaveLength(1);
    expect(labels()[0]).toHaveTextContent("pdfer");
    expect(labels()[0].className).toMatch(/reveal/);
  });

  it("R2: under reduced motion the label appears immediately in its final state without animation", async () => {
    window.matchMedia = reducedMotion;
    const user = userEvent.setup();
    renderCollapsed();
    const square = screen.getByRole("button", { name: "Open pdfer" });
    await user.hover(square);
    const label = labels()[0];
    expect(label).toHaveTextContent("pdfer");
    expect(label.className).not.toMatch(/reveal/);
  });

  it("R2: the label does not prevent clicking the workspace square while it is shown", async () => {
    const user = userEvent.setup();
    const { onSelectApp } = renderCollapsed();
    const square = screen.getByRole("button", { name: "Open pdfer" });
    await user.hover(square);
    expect(labels()).toHaveLength(1);
    await user.click(square);
    expect(onSelectApp).toHaveBeenCalledWith("a1");
  });
});

describe("collapsed rail label hover lifecycle (R3)", () => {
  it("R3: moving the pointer off the square to anywhere else, including out of the rail, hides the label", async () => {
    const user = userEvent.setup();
    renderCollapsed();
    const square = screen.getByRole("button", { name: "Open pdfer" });
    const other = screen.getByRole("button", { name: "Workspaces" });

    await user.hover(square);
    expect(labels()).toHaveLength(1);
    await user.unhover(square);
    await user.hover(other);
    expect(labels()).toHaveLength(0);

    await user.hover(square);
    expect(labels()).toHaveLength(1);
    await user.unhover(square);
    await user.pointer({ target: document.body, coords: { x: 600, y: 400 } });
    expect(labels()).toHaveLength(0);
  });

  it("R3: leaving a square and hovering it again replays the reveal for that workspace", async () => {
    const user = userEvent.setup();
    renderCollapsed();
    const square = screen.getByRole("button", { name: "Open pdfer" });
    await user.hover(square);
    const first = labels()[0];
    await user.unhover(square);
    expect(labels()).toHaveLength(0);
    await user.hover(square);
    const second = labels()[0];
    expect(second).toHaveTextContent("pdfer");
    expect(second).not.toBe(first);
    expect(second.className).toMatch(/reveal/);
  });

  it("R3: hovering quickly across several squares and stopping on one leaves only that square's label", async () => {
    const user = userEvent.setup();
    const three = [app("a1", "pdfer"), app("a2", "projects"), app("a3", "Qonsol")];
    renderCollapsed(three);
    for (const name of ["pdfer", "projects", "Qonsol"]) {
      await user.hover(screen.getByRole("button", { name: `Open ${name}` }));
      expect(labels()).toHaveLength(1);
    }
    expect(labels()).toHaveLength(1);
    expect(labels()[0].textContent).toBe("Qonsol");
  });

  it("R3: moving the pointer directly from one square to another shows only the newly hovered label", async () => {
    const user = userEvent.setup();
    renderCollapsed();
    const pdfer = screen.getByRole("button", { name: "Open pdfer" });
    const projects = screen.getByRole("button", { name: "Open projects" });
    await user.hover(pdfer);
    expect(labels()).toHaveLength(1);
    expect(labels()[0]).toHaveTextContent("pdfer");

    await user.hover(projects);
    expect(labels()).toHaveLength(1);
    expect(labels()[0]).toHaveTextContent("projects");
    expect(labels()[0]).not.toHaveTextContent("pdfer");
  });
});

describe("collapsed rail label keyboard focus (R4, A1)", () => {
  it("R4: tabbing to a square shows its label and tabbing out of the rail hides it; Shift+Tab back shows it again", async () => {
    const user = userEvent.setup();
    const onSelectApp = vi.fn();
    const onSelectTerminal = vi.fn();
    const onHome = vi.fn();
    const onTogglePane = vi.fn();
    render(
      <>
        <Sidebar
          apps={apps}
          selectedAppId="a1"
          selectedTerminalId={null}
          stateOf={stateOf}
          homeActive={false}
          paneCollapsed
          onSelectApp={onSelectApp}
          onSelectTerminal={onSelectTerminal}
          onHome={onHome}
          onTogglePane={onTogglePane}
        />
        <button>After rail</button>
      </>,
    );
    const pdfer = screen.getByRole("button", { name: "Open pdfer" });
    const projects = screen.getByRole("button", { name: "Open projects" });
    const after = screen.getByRole("button", { name: "After rail" });

    await tabTo(user, pdfer);
    expect(labels()).toHaveLength(1);
    expect(labels()[0]).toHaveTextContent("pdfer");

    await user.tab();
    expect(document.activeElement).toBe(projects);
    expect(labels()).toHaveLength(1);
    expect(labels()[0]).toHaveTextContent("projects");

    await user.tab();
    expect(document.activeElement).toBe(after);
    expect(labels()).toHaveLength(0);

    await user.tab({ shift: true });
    expect(document.activeElement).toBe(projects);
    expect(labels()).toHaveLength(1);
    expect(labels()[0]).toHaveTextContent("projects");

    await user.tab({ shift: true });
    expect(document.activeElement).toBe(pdfer);
    expect(labels()).toHaveLength(1);
    expect(labels()[0]).toHaveTextContent("pdfer");
  });

  it("R4/A1: hovering one square while another has keyboard focus shows only the hovered label, and focus returns on leave", async () => {
    const user = userEvent.setup();
    renderCollapsed();
    const pdfer = screen.getByRole("button", { name: "Open pdfer" });
    const projects = screen.getByRole("button", { name: "Open projects" });

    await tabTo(user, projects);
    expect(labels()).toHaveLength(1);
    expect(labels()[0]).toHaveTextContent("projects");

    await user.hover(pdfer);
    expect(labels()).toHaveLength(1);
    expect(labels()[0]).toHaveTextContent("pdfer");

    await user.unhover(pdfer);
    expect(labels()).toHaveLength(1);
    expect(labels()[0]).toHaveTextContent("projects");
    expect(labels()[0].className).toMatch(/reveal/);
  });

  it("R4: a focused square stays operable with Enter and Space while its label is shown", async () => {
    const user = userEvent.setup();
    const { onSelectApp } = renderCollapsed();
    const pdfer = screen.getByRole("button", { name: "Open pdfer" });
    await tabTo(user, pdfer);
    expect(labels()).toHaveLength(1);
    await user.keyboard("{Enter}");
    expect(onSelectApp).toHaveBeenCalledWith("a1");
    await user.keyboard(" ");
    expect(onSelectApp).toHaveBeenCalledTimes(2);
    expect(labels()).toHaveLength(1);
  });

  it("A1: clicking a square with the mouse and moving the pointer off hides the label even though the square keeps focus", async () => {
    const user = userEvent.setup();
    const { onSelectApp } = renderCollapsed();
    const square = screen.getByRole("button", { name: "Open pdfer" });
    await user.click(square);
    expect(onSelectApp).toHaveBeenCalledWith("a1");
    expect(document.activeElement).toBe(square);
    expect(labels()).toHaveLength(1);

    await user.unhover(square);
    expect(document.activeElement).toBe(square);
    expect(labels()).toHaveLength(0);
  });

  it("A1/R3: clicking an already keyboard-focused square with the mouse does not pin its label after the pointer leaves", async () => {
    const user = userEvent.setup();
    const { onSelectApp } = renderCollapsed();
    const square = screen.getByRole("button", { name: "Open pdfer" });
    await tabTo(user, square);
    expect(labels()).toHaveLength(1);
    expect(labels()[0]).toHaveTextContent("pdfer");

    await user.click(square);
    expect(onSelectApp).toHaveBeenCalledWith("a1");
    expect(document.activeElement).toBe(square);

    await user.unhover(square);
    expect(document.activeElement).toBe(square);
    expect(labels()).toHaveLength(0);
  });
});

describe("collapsed rail label cleanup (A2)", () => {
  it("A2: scrolling the collapsed rail removes the label immediately", async () => {
    const user = userEvent.setup();
    renderCollapsed();
    const navigation = screen.getByRole("navigation", { name: "Workspaces (collapsed)" });
    const square = screen.getByRole("button", { name: "Open pdfer" });

    await user.hover(square);
    expect(labels()).toHaveLength(1);
    fireEvent.scroll(navigation);
    expect(labels()).toHaveLength(0);

    await tabTo(user, screen.getByRole("button", { name: "Open pdfer" }));
    expect(labels()).toHaveLength(1);
    fireEvent.scroll(navigation);
    expect(labels()).toHaveLength(0);
  });

  it("A2: expanding the sidebar removes the label and releases the rail and window listeners", async () => {
    const winAdd = vi.spyOn(window, "addEventListener");
    const winRemove = vi.spyOn(window, "removeEventListener");
    const elAdd = vi.spyOn(Element.prototype, "addEventListener");
    const elRemove = vi.spyOn(Element.prototype, "removeEventListener");
    const user = userEvent.setup();

    function Harness() {
      const [collapsed, setCollapsed] = useState(true);
      return (
        <Sidebar
          apps={apps}
          selectedAppId="a1"
          selectedTerminalId={null}
          stateOf={stateOf}
          homeActive={false}
          paneCollapsed={collapsed}
          onSelectApp={vi.fn()}
          onSelectTerminal={vi.fn()}
          onHome={vi.fn()}
          onTogglePane={() => setCollapsed((value) => !value)}
        />
      );
    }

    render(<Harness />);
    const square = screen.getByRole("button", { name: "Open pdfer" });
    await user.hover(square);
    expect(labels()).toHaveLength(1);
    expect(winAdd.mock.calls.some(([type]) => type === "keydown")).toBe(true);
    expect(winAdd.mock.calls.some(([type]) => type === "pointerdown")).toBe(true);
    expect(elAdd.mock.calls.some(([type]) => type === "scroll")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));

    expect(labels()).toHaveLength(0);
    expect(document.body.querySelector("[data-rail-label]")).toBeNull();
    expect(winRemove.mock.calls.some(([type]) => type === "keydown")).toBe(true);
    expect(winRemove.mock.calls.some(([type]) => type === "pointerdown")).toBe(true);
    expect(elRemove.mock.calls.some(([type]) => type === "scroll")).toBe(true);
  });
});

describe("collapsed rail accessible names and tooltips (R5)", () => {
  it("R5: workspace squares have no native title and keep the accessible name Open <name>", async () => {
    const user = userEvent.setup();
    renderCollapsed();
    const square = screen.getByRole("button", { name: "Open pdfer" });
    expect(square).not.toHaveAttribute("title");
    expect(square.querySelectorAll("[title]")).toHaveLength(0);
    expect(screen.getAllByRole("button", { name: /^Open pdfer$/ })).toHaveLength(1);

    await user.hover(square);
    expect(labels()).toHaveLength(1);
    const label = labels()[0];
    expect(label).toHaveAttribute("aria-hidden", "true");
    expect(label).not.toHaveAttribute("tabindex");
    expect(label.getAttribute("role")).toBeNull();
    expect(square).not.toHaveAttribute("title");
    expect(square.querySelectorAll("[title]")).toHaveLength(0);
  });

  it("R5: hovering the status dot inside a collapsed workspace square shows only the styled label, never a native tooltip", async () => {
    const user = userEvent.setup();
    renderCollapsed();
    const square = screen.getByRole("button", { name: "Open pdfer" });
    const dot = square.querySelector('[role="img"]') as HTMLElement;
    expect(dot).not.toBeNull();
    expect(dot).not.toHaveAttribute("title");
    expect(dot.closest("[title]")).toBeNull();

    await user.hover(dot);
    expect(labels()).toHaveLength(1);
    expect(labels()[0]).toHaveTextContent("pdfer");
    expect(dot.closest("[title]")).toBeNull();
  });

  it("R5: Expand sidebar, Workspaces and Home keep their native titles and show no custom label", async () => {
    const user = userEvent.setup();
    renderCollapsed();
    const expand = screen.getByRole("button", { name: "Expand sidebar" });
    const workspaces = screen.getByRole("button", { name: "Workspaces" });
    const home = screen.getByRole("button", { name: "Home" });

    expect(expand).toHaveAttribute("title", "Expand sidebar (Ctrl+B)");
    expect(workspaces).toHaveAttribute("title", "Workspaces");
    expect(home).toHaveAttribute("title", "Home");

    for (const control of [expand, workspaces, home]) {
      await user.hover(control);
      expect(labels()).toHaveLength(0);
    }
  });
});

describe("collapsed rail label cleared on scroll and expand (R6)", () => {
  it("R6: scrolling the rail with the mouse wheel or keyboard while the label is visible hides it", async () => {
    const user = userEvent.setup();
    renderCollapsed();
    const navigation = screen.getByRole("navigation", { name: "Workspaces (collapsed)" });
    const square = screen.getByRole("button", { name: "Open pdfer" });

    await user.hover(square);
    expect(labels()).toHaveLength(1);
    fireEvent.wheel(navigation, { deltaY: 120 });
    fireEvent.scroll(navigation);
    expect(labels()).toHaveLength(0);

    await tabTo(user, square);
    expect(labels()).toHaveLength(1);
    fireEvent.keyDown(navigation, { key: "PageDown" });
    fireEvent.scroll(navigation);
    expect(labels()).toHaveLength(0);
  });

  it("R6: after scrolling stops with the pointer stationary over a square, the label stays hidden until the pointer enters a square again or keyboard focus enters a square", async () => {
    const user = userEvent.setup();
    renderCollapsed();
    const navigation = screen.getByRole("navigation", { name: "Workspaces (collapsed)" });
    const pdfer = screen.getByRole("button", { name: "Open pdfer" });
    const projects = screen.getByRole("button", { name: "Open projects" });

    await user.hover(pdfer);
    expect(labels()).toHaveLength(1);
    fireEvent.scroll(navigation);
    expect(labels()).toHaveLength(0);
    // The pointer is still over pdfer, but no new pointerenter fires, so no label returns.
    expect(labels()).toHaveLength(0);

    await user.unhover(pdfer);
    await user.hover(projects);
    expect(labels()).toHaveLength(1);
    expect(labels()[0]).toHaveTextContent("projects");
    await user.unhover(projects);
    expect(labels()).toHaveLength(0);

    await tabTo(user, pdfer);
    expect(labels()).toHaveLength(1);
    expect(labels()[0]).toHaveTextContent("pdfer");
  });

  it("R6: expanding the sidebar through the Expand sidebar control while the pointer is still over a square removes the label immediately", async () => {
    const user = userEvent.setup();

    function Harness() {
      const [collapsed, setCollapsed] = useState(true);
      return (
        <Sidebar
          apps={apps}
          selectedAppId="a1"
          selectedTerminalId={null}
          stateOf={stateOf}
          homeActive={false}
          paneCollapsed={collapsed}
          onSelectApp={vi.fn()}
          onSelectTerminal={vi.fn()}
          onHome={vi.fn()}
          onTogglePane={() => setCollapsed((value) => !value)}
        />
      );
    }

    render(<Harness />);
    const square = screen.getByRole("button", { name: "Open pdfer" });
    await user.hover(square);
    expect(labels()).toHaveLength(1);
    expect(labels()[0]).toHaveTextContent("pdfer");

    // Activate Expand with the pointer stationary over the square, so clearing is proven to come
    // from the expand itself and not from a pointerleave caused by moving to the Expand button.
    fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(labels()).toHaveLength(0);
    expect(document.body.querySelector("[data-rail-label]")).toBeNull();
    expect(screen.getByRole("navigation", { name: "Workspaces" })).toBeInTheDocument();
    expect(screen.getByText("pdfer")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(labels()).toHaveLength(0);
    expect(screen.queryByText("pdfer")).toBeNull();
  });
});

describe("collapsed rail appearance and behaviour preserved (R7)", () => {
  it("R7: collapsed rail and workspace squares keep their 48px/36x36 sizing and status dot classes", () => {
    const rail = cssBlock(".rail");
    const railButton = cssBlock(".rail button");
    expect(cssDeclaration(rail, "width")).toBe("48px");
    expect(cssDeclaration(rail, "overflow-y")).toBe("auto");
    expect(cssDeclaration(railButton, "width")).toBe("36px");
    expect(cssDeclaration(railButton, "height")).toBe("36px");
  });

  it("R7: collapsed workspace squares keep their initial, status dot, selected highlight and click-to-open", async () => {
    const user = userEvent.setup();
    const { onSelectApp } = renderCollapsed();
    const selected = screen.getByRole("button", { name: "Open pdfer" });
    const other = screen.getByRole("button", { name: "Open projects" });

    expect(selected).toHaveTextContent("P");
    expect(selected.className).toMatch(/railOn/);
    expect(other.className).not.toMatch(/railOn/);
    expect(within(selected).getByRole("img", { name: "Workspace status: grey" })).toBeInTheDocument();

    await user.click(other);
    expect(onSelectApp).toHaveBeenCalledWith("a2");
  });

  it("R7: clicking a collapsed workspace square while its label is visible still selects that workspace", async () => {
    const user = userEvent.setup();
    const { onSelectApp } = renderCollapsed();
    const square = screen.getByRole("button", { name: "Open projects" });
    await user.hover(square);
    expect(labels()).toHaveLength(1);
    expect(labels()[0]).toHaveTextContent("projects");

    await user.click(square);
    expect(onSelectApp).toHaveBeenCalledWith("a2");
  });

  it("R7: activating a collapsed workspace square with Enter or Space while its label is visible still selects that workspace", async () => {
    const user = userEvent.setup();
    const { onSelectApp } = renderCollapsed();
    const square = screen.getByRole("button", { name: "Open projects" });
    await tabTo(user, square);
    expect(labels()).toHaveLength(1);

    await user.keyboard("{Enter}");
    expect(onSelectApp).toHaveBeenLastCalledWith("a2");
    await user.keyboard(" ");
    expect(onSelectApp).toHaveBeenCalledTimes(2);
    expect(onSelectApp).toHaveBeenLastCalledWith("a2");
  });

  it("R7: a collapsed rail with many workspaces scrolls as before and still shows every square's initial and status dot", () => {
    const many = Array.from({ length: 20 }, (_, index) =>
      app(`w${index}`, `Workspace ${String.fromCharCode(65 + (index % 26))}${index}`),
    );
    renderCollapsed(many);
    const navigation = screen.getByRole("navigation", { name: "Workspaces (collapsed)" });
    expect(navigation.className).toMatch(/rail/);
    expect(navigation.querySelectorAll("button[data-workspace-id]")).toHaveLength(20);

    for (const workspace of many) {
      const square = screen.getByRole("button", { name: `Open ${workspace.name}` });
      const initial = workspace.name.trim().charAt(0).toUpperCase();
      expect(square.children[0]).toHaveTextContent(initial);
      expect(within(square).getByRole("img", { name: "Workspace status: grey" })).toBeInTheDocument();
    }
  });

  it("R7: only workspace squares get the label; the Expand sidebar, Workspaces and Home buttons never show it", async () => {
    const user = userEvent.setup();
    renderCollapsed();
    for (const name of ["Expand sidebar", "Workspaces", "Home"]) {
      const control = screen.getByRole("button", { name });
      await user.hover(control);
      expect(labels()).toHaveLength(0);
      await user.unhover(control);
      await tabTo(user, control);
      expect(labels()).toHaveLength(0);
    }
  });

  it("R7: the expanded sidebar keeps its workspace rows with full names and no rail label", () => {
    render(
      <Sidebar
        apps={apps}
        selectedAppId="a1"
        selectedTerminalId={null}
        stateOf={stateOf}
        homeActive={false}
        paneCollapsed={false}
        onSelectApp={vi.fn()}
        onSelectTerminal={vi.fn()}
        onHome={vi.fn()}
        onTogglePane={vi.fn()}
      />,
    );
    expect(screen.getByText("pdfer")).toBeInTheDocument();
    expect(screen.getByText("projects")).toBeInTheDocument();
    expect(labels()).toHaveLength(0);
    expect(document.body.querySelector("[data-rail-label]")).toBeNull();
  });

  it("R7: the rail status dot renders the same greyTick check glyph as StatusDot without a native title", () => {
    render(<RailStatusDot kind="greyTick" />);
    const dot = screen.getByRole("img", { name: "Workspace status: greyTick" });
    expect(dot).toHaveTextContent("✓");
    expect(dot).not.toHaveAttribute("title");
  });
});

describe("collapsed rail label is purely visual (R8)", () => {
  it("R8: while the label extends over a control in the main area, clicking that underlying control still activates it", async () => {
    const user = userEvent.setup();
    const onMainClick = vi.fn();
    render(
      <>
        <Sidebar
          apps={apps}
          selectedAppId="a1"
          selectedTerminalId={null}
          stateOf={stateOf}
          homeActive={false}
          paneCollapsed
          onSelectApp={vi.fn()}
          onSelectTerminal={vi.fn()}
          onHome={vi.fn()}
          onTogglePane={vi.fn()}
        />
        <main>
          <button onClick={onMainClick}>Under label</button>
        </main>
      </>,
    );
    const square = screen.getByRole("button", { name: "Open pdfer" });
    await user.hover(square);
    expect(labels()).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "Under label" }));
    expect(onMainClick).toHaveBeenCalledTimes(1);
  });

  it("R8: the label cannot receive keyboard focus and never appears in the tab order", async () => {
    const user = userEvent.setup();
    renderCollapsed();
    const square = screen.getByRole("button", { name: "Open pdfer" });
    await tabTo(user, square);
    const label = labels()[0];
    expect(label).not.toHaveAttribute("tabindex");
    expect(label.tabIndex).toBe(-1);
    label.focus();
    expect(document.activeElement).toBe(square);
    expect(document.activeElement).not.toBe(label);
  });

  it("R8: pressing Tab while the label is visible moves focus in the normal sidebar order and never lands on the label", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Sidebar
          apps={apps}
          selectedAppId="a1"
          selectedTerminalId={null}
          stateOf={stateOf}
          homeActive={false}
          paneCollapsed
          onSelectApp={vi.fn()}
          onSelectTerminal={vi.fn()}
          onHome={vi.fn()}
          onTogglePane={vi.fn()}
        />
        <button>After rail</button>
      </>,
    );
    const square = screen.getByRole("button", { name: "Open pdfer" });
    await tabTo(user, square);
    const label = labels()[0];
    expect(label).toHaveTextContent("pdfer");

    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open projects" }));
    expect(document.activeElement).not.toBe(label);
  });

  it("R8: moving the pointer across the label away from the square treats it as leaving the square", async () => {
    const user = userEvent.setup();
    renderCollapsed();
    const square = screen.getByRole("button", { name: "Open pdfer" });
    place(square, 6, 50);
    await user.hover(square);
    expect(labels()).toHaveLength(1);
    const label = labels()[0];
    expect(label.style.left).toBe("42px");
    expect(label.style.top).toBe("50px");

    await user.pointer({ target: document.body, coords: { x: 60, y: 55 } });
    expect(labels()).toHaveLength(0);
  });
});

describe("collapsed rail renders no workspace names at rest (R9)", () => {
  it("R9: on first render of the collapsed rail none of the workspace full names are in the DOM", () => {
    renderCollapsed();
    const navigation = screen.getByRole("navigation", { name: "Workspaces (collapsed)" });
    expect(labels()).toHaveLength(0);
    expect(screen.queryByText("pdfer")).toBeNull();
    expect(screen.queryByText("projects")).toBeNull();
    expect(document.body.textContent).not.toContain("pdfer");
    expect(document.body.textContent).not.toContain("projects");
    for (const square of navigation.querySelectorAll<HTMLElement>("button[data-workspace-id]")) {
      expect(square.children).toHaveLength(2);
    }
  });

  it("R9: after hovering a square and leaving it, the previously shown workspace name is removed from the DOM", async () => {
    const user = userEvent.setup();
    renderCollapsed();
    const square = screen.getByRole("button", { name: "Open pdfer" });
    await user.hover(square);
    expect(labels()).toHaveLength(1);
    expect(document.body.textContent).toContain("pdfer");

    await user.unhover(square);
    expect(labels()).toHaveLength(0);
    expect(document.body.textContent).not.toContain("pdfer");
  });

  it("R9: after keyboard focus leaves the rail, the previously shown workspace name is removed from the DOM", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Sidebar
          apps={apps}
          selectedAppId="a1"
          selectedTerminalId={null}
          stateOf={stateOf}
          homeActive={false}
          paneCollapsed
          onSelectApp={vi.fn()}
          onSelectTerminal={vi.fn()}
          onHome={vi.fn()}
          onTogglePane={vi.fn()}
        />
        <button>After rail</button>
      </>,
    );
    const square = screen.getByRole("button", { name: "Open projects" });
    await tabTo(user, square);
    expect(labels()).toHaveLength(1);
    expect(document.body.textContent).toContain("projects");

    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "After rail" }));
    expect(labels()).toHaveLength(0);
    expect(document.body.textContent).not.toContain("projects");
  });
});
