import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "./Sidebar";
import {
  SIDEBAR_WIDTH_DEFAULT,
  SIDEBAR_WIDTH_KEY,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  SIDEBAR_WIDTH_STEP,
} from "./useSidebarWidth";
import type { AppDef, TermState } from "../../state/model";

const apps: AppDef[] = [
  { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [{ id: "t1", name: "api", cwd: ".", command: "", env: {} }] },
  { id: "a2", name: "pdfer", root: "E:\\p", terminals: [] },
];
const stateOf = (_id: string): TermState => ({ kind: "stopped" });

const renderSidebar = (paneCollapsed = false) =>
  render(
    <Sidebar
      apps={apps}
      selectedAppId="a1"
      selectedTerminalId="t1"
      stateOf={stateOf}
      homeActive={false}
      paneCollapsed={paneCollapsed}
      onSelectApp={vi.fn()}
      onSelectTerminal={vi.fn()}
      onHome={vi.fn()}
      onTogglePane={vi.fn()}
      renderExplorer={(id) => <section aria-label={`Explorer ${id}`}>tree {id}</section>}
    />,
  );

const nav = () => screen.getByRole("navigation", { name: "Workspaces" });
const handle = () => screen.getByRole("separator", { name: "Resize sidebar" });
const widthOf = () => parseInt(nav().style.width, 10);

function pointerDown(clientX: number) {
  fireEvent(handle(), new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX }));
}
function pointerMove(clientX: number) {
  fireEvent(window, new MouseEvent("pointermove", { clientX }));
}
function pointerUp(clientX: number) {
  fireEvent(window, new MouseEvent("pointerup", { clientX }));
}

describe("the sidebar's remembered width (R3)", () => {
  beforeEach(() => localStorage.clear());

  it("R3: with nothing stored the sidebar opens at the 240px default", () => {
    renderSidebar();
    expect(widthOf()).toBe(SIDEBAR_WIDTH_DEFAULT);
    expect(localStorage.getItem(SIDEBAR_WIDTH_KEY)).toBeNull();
  });

  it("R3: a stored width is restored on the next visit", () => {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, "420");
    renderSidebar();
    expect(widthOf()).toBe(420);
  });

  it("R3: a missing, corrupt or out-of-range stored width falls back to 240px", () => {
    for (const bad of ["abc", "", "1000", "179", "601", "NaN"]) {
      localStorage.setItem(SIDEBAR_WIDTH_KEY, bad);
      const view = renderSidebar();
      expect(widthOf()).toBe(SIDEBAR_WIDTH_DEFAULT);
      view.unmount();
    }
  });

  it("R3: the bad stored value is replaced by the next completed drag", () => {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, "1000");
    renderSidebar();
    expect(widthOf()).toBe(SIDEBAR_WIDTH_DEFAULT);

    pointerDown(100);
    pointerMove(160);
    pointerUp(160);

    expect(widthOf()).toBe(300);
    expect(localStorage.getItem(SIDEBAR_WIDTH_KEY)).toBe("300");
  });

  it("R3: collapsing and reopening the pane keeps the chosen width", () => {
    function Paned() {
      const [collapsed, setCollapsed] = useState(false);
      return (
        <Sidebar
          apps={apps}
          selectedAppId="a1"
          selectedTerminalId="t1"
          stateOf={stateOf}
          homeActive={false}
          paneCollapsed={collapsed}
          onSelectApp={vi.fn()}
          onSelectTerminal={vi.fn()}
          onHome={vi.fn()}
          onTogglePane={() => setCollapsed((value) => !value)}
          renderExplorer={(id) => <section aria-label={`Explorer ${id}`}>tree {id}</section>}
        />
      );
    }
    render(<Paned />);
    pointerDown(100);
    pointerMove(200);
    pointerUp(200);
    expect(widthOf()).toBe(340);

    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(screen.getByRole("navigation", { name: "Workspaces (collapsed)" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));

    expect(widthOf()).toBe(340);
  });
});

describe("dragging the sidebar edge (R2, R3)", () => {
  beforeEach(() => localStorage.clear());

  it("R2: widening the sidebar grows the room the Files tree has", () => {
    renderSidebar();
    expect(widthOf()).toBe(SIDEBAR_WIDTH_DEFAULT);

    pointerDown(100);
    pointerMove(200);
    expect(widthOf()).toBe(340);

    pointerMove(300);
    expect(widthOf()).toBe(440);
    pointerUp(300);
  });

  it("R3: the width updates live on every move and clamps at 600px and 180px", () => {
    renderSidebar();
    pointerDown(300);
    pointerMove(310);
    expect(widthOf()).toBe(250);

    pointerMove(5000);
    expect(widthOf()).toBe(SIDEBAR_WIDTH_MAX);

    pointerMove(-5000);
    expect(widthOf()).toBe(SIDEBAR_WIDTH_MIN);

    pointerUp(-5000);
    expect(localStorage.getItem(SIDEBAR_WIDTH_KEY)).toBe(String(SIDEBAR_WIDTH_MIN));
  });

  it("R3: a drag writes storage once, when the pointer is released", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    renderSidebar();
    expect(setItem).not.toHaveBeenCalled();

    pointerDown(100);
    pointerMove(140);
    pointerMove(180);
    pointerMove(220);
    expect(setItem).not.toHaveBeenCalled();

    pointerUp(220);
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(SIDEBAR_WIDTH_KEY)).toBe("360");
    setItem.mockRestore();
  });

  it("R3: after the pointer is released no listener remains, so moves change nothing", () => {
    const remove = vi.spyOn(window, "removeEventListener");
    renderSidebar();
    pointerDown(100);
    pointerMove(150);
    pointerUp(150);

    expect(remove).toHaveBeenCalledWith("pointermove", expect.any(Function));
    expect(remove).toHaveBeenCalledWith("pointerup", expect.any(Function));
    expect(remove).toHaveBeenCalledWith("pointercancel", expect.any(Function));
    expect(remove).toHaveBeenCalledWith("blur", expect.any(Function));

    const afterDrag = widthOf();
    const writes = vi.spyOn(Storage.prototype, "setItem");

    pointerMove(400);

    expect(widthOf()).toBe(afterDrag);
    expect(writes).not.toHaveBeenCalled();
    writes.mockRestore();
    remove.mockRestore();
  });

  it("R3: blurring the window mid-drag ends the drag cleanly", () => {
    const remove = vi.spyOn(window, "removeEventListener");
    renderSidebar();
    pointerDown(100);
    pointerMove(200);
    expect(widthOf()).toBe(340);

    fireEvent(window, new Event("blur"));
    expect(localStorage.getItem(SIDEBAR_WIDTH_KEY)).toBe("340");

    expect(remove).toHaveBeenCalledWith("pointermove", expect.any(Function));
    expect(remove).toHaveBeenCalledWith("pointerup", expect.any(Function));
    expect(remove).toHaveBeenCalledWith("pointercancel", expect.any(Function));
    expect(remove).toHaveBeenCalledWith("blur", expect.any(Function));

    pointerMove(500);
    expect(widthOf()).toBe(340);
    remove.mockRestore();
  });

  it("R3: a drag does not hijack text selection", () => {
    renderSidebar();
    const prevented = !fireEvent(
      handle(),
      new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 100, cancelable: true }),
    );
    expect(prevented).toBe(true);
    pointerUp(100);
  });

  it("R3: storage that refuses reads still opens the sidebar at 240px", () => {
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage denied");
    });
    try {
      renderSidebar();
      expect(widthOf()).toBe(SIDEBAR_WIDTH_DEFAULT);
    } finally {
      get.mockRestore();
    }
  });

  it("R3: storage that refuses writes still resizes for this visit", () => {
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage denied");
    });
    try {
      renderSidebar();
      fireEvent.keyDown(handle(), { key: "ArrowRight" });
      expect(widthOf()).toBe(SIDEBAR_WIDTH_DEFAULT + SIDEBAR_WIDTH_STEP);
    } finally {
      set.mockRestore();
    }
  });
});

describe("keyboard resizing (R3)", () => {
  beforeEach(() => localStorage.clear());

  it("R3: the handle is a focusable vertical separator naming its width and bounds", () => {
    renderSidebar();
    const separator = handle();
    expect(separator).toHaveAttribute("aria-orientation", "vertical");
    expect(separator).toHaveAttribute("aria-valuenow", String(SIDEBAR_WIDTH_DEFAULT));
    expect(separator).toHaveAttribute("aria-valuemin", String(SIDEBAR_WIDTH_MIN));
    expect(separator).toHaveAttribute("aria-valuemax", String(SIDEBAR_WIDTH_MAX));
    expect(separator).toHaveAttribute("tabindex", "0");
  });

  it("R3: arrows nudge by a fixed step and Home and End jump to the bounds", () => {
    renderSidebar();
    const separator = handle();

    fireEvent.keyDown(separator, { key: "ArrowRight" });
    expect(widthOf()).toBe(SIDEBAR_WIDTH_DEFAULT + SIDEBAR_WIDTH_STEP);
    expect(localStorage.getItem(SIDEBAR_WIDTH_KEY)).toBe(String(SIDEBAR_WIDTH_DEFAULT + SIDEBAR_WIDTH_STEP));

    fireEvent.keyDown(separator, { key: "ArrowLeft" });
    expect(widthOf()).toBe(SIDEBAR_WIDTH_DEFAULT);

    fireEvent.keyDown(separator, { key: "End" });
    expect(widthOf()).toBe(SIDEBAR_WIDTH_MAX);
    expect(localStorage.getItem(SIDEBAR_WIDTH_KEY)).toBe(String(SIDEBAR_WIDTH_MAX));

    fireEvent.keyDown(separator, { key: "ArrowRight" });
    expect(widthOf()).toBe(SIDEBAR_WIDTH_MAX);

    fireEvent.keyDown(separator, { key: "Home" });
    expect(widthOf()).toBe(SIDEBAR_WIDTH_MIN);
    expect(localStorage.getItem(SIDEBAR_WIDTH_KEY)).toBe(String(SIDEBAR_WIDTH_MIN));

    fireEvent.keyDown(separator, { key: "ArrowLeft" });
    expect(widthOf()).toBe(SIDEBAR_WIDTH_MIN);
  });

  it("R3: the chosen width survives a remount like a drag", () => {
    const first = renderSidebar();
    fireEvent.keyDown(handle(), { key: "End" });
    first.unmount();

    renderSidebar();
    expect(widthOf()).toBe(SIDEBAR_WIDTH_MAX);
  });
});
