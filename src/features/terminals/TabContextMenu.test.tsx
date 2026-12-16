import { createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { TabContextMenu } from "./TabContextMenu";
import type { TabMenuItem, TabMenuTarget } from "./tabMenu";

function Harness({
  itemsFor,
  onSelectTab,
}: {
  itemsFor: (target: TabMenuTarget) => TabMenuItem[];
  onSelectTab?: (id: string) => void;
}) {
  const [selected, setSelected] = useState("t1");
  return (
    <TabContextMenu
      label="Tab actions"
      resolveTarget={(id) => ({ kind: id.startsWith("console") ? "console" : "terminal", id })}
      itemsFor={itemsFor}
    >
      <div>
        <div
          role="tab"
          data-value="t1"
          aria-selected={selected === "t1"}
          tabIndex={selected === "t1" ? 0 : -1}
          onClick={() => {
            setSelected("t1");
            onSelectTab?.("t1");
          }}
        >
          api
        </div>
        <div
          role="tab"
          data-value="t2"
          aria-selected={selected === "t2"}
          tabIndex={selected === "t2" ? 0 : -1}
          onClick={() => {
            setSelected("t2");
            onSelectTab?.("t2");
          }}
        >
          worker
        </div>
        <div
          role="tab"
          data-value="console-a"
          aria-selected={selected === "console-a"}
          tabIndex={selected === "console-a" ? 0 : -1}
          onClick={() => {
            setSelected("console-a");
            onSelectTab?.("console-a");
          }}
        >
          Console
        </div>
      </div>
    </TabContextMenu>
  );
}

const item = (label: string): TabMenuItem => ({
  id: label,
  label,
  disabled: false,
  onSelect: vi.fn(),
});

describe("TabContextMenu (R3, A3)", () => {
  it("R3: right-clicking a tab opens its menu without selecting it, and choosing acts on that tab", async () => {
    const onSelectTab = vi.fn();
    const close = vi.fn();
    const targetFor = vi.fn((t: TabMenuTarget) => [
      { id: "close", label: `Close ${t.id}`, disabled: false, onSelect: close },
    ]);
    render(<Harness itemsFor={targetFor} onSelectTab={onSelectTab} />);

    const t1 = screen.getByRole("tab", { name: "api" });
    const t2 = screen.getByRole("tab", { name: "worker" });
    fireEvent.contextMenu(t2, { clientX: 12, clientY: 12 });

    const menu = await screen.findByRole("menu", { name: "Tab actions" });
    expect(within(menu).getByRole("menuitem", { name: "Close t2" })).toBeInTheDocument();
    expect(targetFor).toHaveBeenCalledWith({ kind: "terminal", id: "t2" });
    expect(t1).toHaveAttribute("aria-selected", "true");
    expect(t2).toHaveAttribute("aria-selected", "false");
    expect(onSelectTab).not.toHaveBeenCalled();

    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close t2" }));
    expect(close).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("R3: Escape and clicking outside close the menu and put focus back on the tab", async () => {
    render(<Harness itemsFor={() => [item("Close")]} />);
    const t1 = screen.getByRole("tab", { name: "api" });

    fireEvent.contextMenu(t1, { clientX: 12, clientY: 12 });
    await screen.findByRole("menu");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(t1).toHaveFocus();

    fireEvent.contextMenu(t1, { clientX: 12, clientY: 12 });
    await screen.findByRole("menu");
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(t1).toHaveFocus();
  });

  it("R3: right-clicking a tab near the edge of the strip still shows the whole menu", async () => {
    render(
      <Harness
        itemsFor={() => [
          item("Copy tab name"),
          item("Close"),
          item("Close others"),
          item("Close all"),
          item("Reopen Console"),
        ]}
      />,
    );
    fireEvent.contextMenu(screen.getByRole("tab", { name: "worker" }), {
      clientX: window.innerWidth,
      clientY: window.innerHeight,
    });
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
      "Copy tab name",
      "Close",
      "Close others",
      "Close all",
      "Reopen Console",
    ]);
  });

  it("R3: a disabled item is shown disabled and choosing it does nothing", async () => {
    const onSelect = vi.fn();
    render(
      <Harness
        itemsFor={() => [{ id: "reopen", label: "Reopen Console", disabled: true, onSelect }]}
      />,
    );
    fireEvent.contextMenu(screen.getByRole("tab", { name: "Console" }), { clientX: 12, clientY: 12 });
    const menu = await screen.findByRole("menu");
    const disabled = within(menu).getByRole("menuitem", { name: "Reopen Console" });
    expect(disabled).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(disabled);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("A3: the Menu key and Shift+F10 open the focused tab's menu, and closing returns focus to it", async () => {
    render(<Harness itemsFor={() => [item("Close")]} />);
    const t2 = screen.getByRole("tab", { name: "worker" });

    t2.focus();
    fireEvent.keyDown(t2, { key: "ContextMenu" });
    expect(await screen.findByRole("menu")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(t2).toHaveFocus();

    t2.focus();
    fireEvent.keyDown(t2, { key: "F10", shiftKey: true });
    const menu = await screen.findByRole("menu");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(t2).toHaveFocus();
  });

  it("R3: right-clicking outside a tab opens no empty menu", () => {
    render(<Harness itemsFor={() => [item("Close")]} />);
    fireEvent.contextMenu(screen.getByRole("tab", { name: "api" }).parentElement!, {
      clientX: 1,
      clientY: 1,
    });
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

function BlankHarness({
  onSelectTab,
  blankItems,
}: {
  onSelectTab?: (id: string) => void;
  blankItems?: TabMenuItem[];
}) {
  const [selected, setSelected] = useState("t1");
  return (
    <TabContextMenu
      label="Tab actions"
      resolveTarget={(id) => ({ kind: "terminal", id })}
      itemsFor={(t) => [{ id: "close", label: `Close ${t.id}`, disabled: false, onSelect: vi.fn() }]}
      blankItems={blankItems}
    >
      <div className="strip-body">
        <div
          role="tab"
          data-value="t1"
          aria-selected={selected === "t1"}
          tabIndex={selected === "t1" ? 0 : -1}
          onClick={() => {
            setSelected("t1");
            onSelectTab?.("t1");
          }}
        >
          api
        </div>
        <div
          role="tab"
          data-value="t2"
          aria-selected={selected === "t2"}
          tabIndex={selected === "t2" ? 0 : -1}
          onClick={() => {
            setSelected("t2");
            onSelectTab?.("t2");
          }}
        >
          worker
        </div>
        <div data-testid="blank-strip" />
      </div>
    </TabContextMenu>
  );
}

describe("TabContextMenu blank strip menu (R7)", () => {
  it("R7: right-clicking blank space shows only the supplied blank items without selecting a tab", async () => {
    const onSelectTab = vi.fn();
    const closeAll = vi.fn();
    const reopen = vi.fn();
    render(
      <BlankHarness
        onSelectTab={onSelectTab}
        blankItems={[
          { id: "closeAll", label: "Close all", disabled: false, onSelect: closeAll },
          { id: "reopenConsole", label: "Reopen Console", disabled: false, onSelect: reopen },
        ]}
      />,
    );
    const t1 = screen.getByRole("tab", { name: "api" });
    fireEvent.contextMenu(screen.getByTestId("blank-strip"), { clientX: 24, clientY: 24 });

    const menu = await screen.findByRole("menu", { name: "Tab actions" });
    expect(within(menu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
      "Close all",
      "Reopen Console",
    ]);
    expect(t1).toHaveAttribute("aria-selected", "true");
    expect(onSelectTab).not.toHaveBeenCalled();

    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close all" }));
    expect(closeAll).toHaveBeenCalledTimes(1);
    expect(reopen).not.toHaveBeenCalled();
  });

  it("R7: right-clicking blank strip space suppresses the native context menu and opens the blank menu", async () => {
    render(
      <BlankHarness
        blankItems={[{ id: "closeAll", label: "Close all", disabled: false, onSelect: vi.fn() }]}
      />,
    );
    const blank = screen.getByTestId("blank-strip");
    const event = createEvent.contextMenu(blank, { clientX: 24, clientY: 24 });
    expect(event.defaultPrevented).toBe(false);
    fireEvent(blank, event);
    expect(event.defaultPrevented).toBe(true);
    const menu = await screen.findByRole("menu", { name: "Tab actions" });
    expect(within(menu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Close all"]);
  });

  it("R7: Escape dismisses the blank menu and leaves focus on the previously focused tab", async () => {
    render(
      <BlankHarness
        blankItems={[{ id: "closeAll", label: "Close all", disabled: true, onSelect: vi.fn() }]}
      />,
    );
    const t1 = screen.getByRole("tab", { name: "api" });
    t1.focus();
    fireEvent.contextMenu(screen.getByTestId("blank-strip"), { clientX: 24, clientY: 24 });
    expect(await screen.findByRole("menu", { name: "Tab actions" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(t1).toHaveFocus();
  });
});
