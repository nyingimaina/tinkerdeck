import { act, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TAB_TRANSITION, WORKSPACE_TRANSITION } from "./switchMotion";
import { useSwitchMotion, type SwitchMotionController } from "./useSwitchMotion";
import type { SwitchMotionFlags } from "./switchMotion";

interface FakeTransition {
  finished: Promise<void>;
  ready: Promise<void>;
  updateCallbackDone: Promise<void>;
  skipTransition: ReturnType<typeof vi.fn>;
  resolveFinished: () => void;
  rejectFinished: (e?: unknown) => void;
  rejectReady: (e?: unknown) => void;
}

interface Call {
  name: string;
  transition: FakeTransition;
  ran: boolean;
}

const deferred = () => {
  let resolve!: () => void;
  let reject!: (e?: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const makeTransition = (): FakeTransition => {
  const finished = deferred();
  const ready = deferred();
  return {
    finished: finished.promise,
    ready: ready.promise,
    updateCallbackDone: Promise.resolve(),
    skipTransition: vi.fn(),
    resolveFinished: finished.resolve,
    rejectFinished: finished.reject,
    rejectReady: ready.reject,
  };
};

const installViewTransitions = () => {
  const calls: Call[] = [];
  const doc = document as unknown as { startViewTransition?: (callback: () => void) => unknown };
  doc.startViewTransition = (callback: () => void) => {
    const element = document.querySelector<HTMLElement>('[style*="view-transition-name"]');
    const name = element?.style.getPropertyValue("view-transition-name") ?? "";
    const transition = makeTransition();
    const call: Call = { name, transition, ran: false };
    calls.push(call);
    call.ran = true;
    callback();
    return transition;
  };
  return calls;
};

const removeViewTransitions = () => {
  const doc = document as unknown as { startViewTransition?: (callback: () => void) => unknown };
  delete doc.startViewTransition;
};

let controller: SwitchMotionController | null = null;
let setPosition: ((next: { viewKey: string; tabId: string | null }) => void) | null = null;

function Harness({
  initial,
  flags,
}: {
  initial: { viewKey: string; tabId: string | null };
  flags: SwitchMotionFlags;
}) {
  const [position, setPos] = useState(initial);
  setPosition = setPos;
  const motion = useSwitchMotion({ ...flags, viewKey: position.viewKey, tabId: position.tabId });
  controller = motion;
  return (
    <>
      <div ref={motion.viewRef} data-testid="view" />
      <div ref={motion.tabContentRef} data-testid="tab" />
      <span data-testid="position">{`${position.viewKey}:${position.tabId ?? ""}`}</span>
    </>
  );
}

const viewName = (id: string) =>
  document.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.style.getPropertyValue("view-transition-name") ?? "";
const positionText = () => document.querySelector('[data-testid="position"]')?.textContent ?? "";

const setup = (
  initial: { viewKey: string; tabId: string | null },
  flags: SwitchMotionFlags = {},
) => render(<Harness initial={initial} flags={flags} />);

beforeEach(() => {
  controller = null;
  setPosition = null;
});

afterEach(() => {
  removeViewTransitions();
  vi.restoreAllMocks();
});

describe("useSwitchMotion (R6, R7, R8)", () => {
  it("R6: a workspace switch names the view wrapper, applies the update synchronously and clears the name when finished", async () => {
    const calls = installViewTransitions();
    setup({ viewKey: "home", tabId: null }, { workspaceSwitchAnimation: true, tabSwitchAnimation: true });
    act(() => {
      controller!.runWorkspace("workspace:a1", () => setPosition!({ viewKey: "workspace:a1", tabId: "t1" }));
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe(WORKSPACE_TRANSITION);
    expect(calls[0].ran).toBe(true);
    expect(positionText()).toBe("workspace:a1:t1");
    expect(viewName("view")).toBe(WORKSPACE_TRANSITION);
    expect(viewName("tab")).toBe("");
    await act(async () => {
      calls[0].transition.resolveFinished();
      await Promise.resolve();
    });
    expect(viewName("view")).toBe("");
  });

  it("R7: a tab switch names the tab-content wrapper and applies the update immediately", async () => {
    const calls = installViewTransitions();
    setup({ viewKey: "workspace:a1", tabId: "t1" }, { workspaceSwitchAnimation: true, tabSwitchAnimation: true });
    act(() => {
      controller!.runTab("t2", () => setPosition!({ viewKey: "workspace:a1", tabId: "t2" }));
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe(TAB_TRANSITION);
    expect(positionText()).toBe("workspace:a1:t2");
    expect(viewName("tab")).toBe(TAB_TRANSITION);
    expect(viewName("view")).toBe("");
    await act(async () => {
      calls[0].transition.resolveFinished();
      await Promise.resolve();
    });
    expect(viewName("tab")).toBe("");
  });

  it("R7: selecting the already-selected tab runs the update with no transition", () => {
    const calls = installViewTransitions();
    setup({ viewKey: "workspace:a1", tabId: "t1" }, { workspaceSwitchAnimation: true, tabSwitchAnimation: true });
    const update = vi.fn();
    act(() => controller!.runTab("t1", update));
    expect(update).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(0);
    expect(viewName("tab")).toBe("");
  });

  it("R8: absent flags animate both, each toggle only disables its own kind, and both off disables both", () => {
    const calls = installViewTransitions();
    const { unmount } = setup({ viewKey: "home", tabId: null });
    act(() => controller!.runWorkspace("workspace:a1", () => setPosition!({ viewKey: "workspace:a1", tabId: "t1" })));
    expect(calls).toHaveLength(1);
    act(() => calls[0].transition.resolveFinished());
    unmount();

    calls.length = 0;
    const onlyTab = setup(
      { viewKey: "workspace:a1", tabId: "t1" },
      { workspaceSwitchAnimation: false, tabSwitchAnimation: true },
    );
    act(() => controller!.runWorkspace("workspace:a2", () => setPosition!({ viewKey: "workspace:a2", tabId: "t1" })));
    expect(calls).toHaveLength(0);
    expect(positionText()).toBe("workspace:a2:t1");
    act(() => controller!.runTab("t2", () => setPosition!({ viewKey: "workspace:a2", tabId: "t2" })));
    expect(calls).toHaveLength(1);
    act(() => calls[0].transition.resolveFinished());
    onlyTab.unmount();

    calls.length = 0;
    setup(
      { viewKey: "workspace:a1", tabId: "t1" },
      { workspaceSwitchAnimation: true, tabSwitchAnimation: false },
    );
    act(() => controller!.runTab("t2", () => setPosition!({ viewKey: "workspace:a1", tabId: "t2" })));
    expect(calls).toHaveLength(0);
    act(() => controller!.runWorkspace("workspace:a2", () => setPosition!({ viewKey: "workspace:a2", tabId: "t2" })));
    expect(calls).toHaveLength(1);
  });

  it("R6/R7: reduced motion skips both animations even when the toggles are on", () => {
    const calls = installViewTransitions();
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    try {
      setup(
        { viewKey: "workspace:a1", tabId: "t1" },
        { workspaceSwitchAnimation: true, tabSwitchAnimation: true },
      );
      act(() => controller!.runTab("t2", () => setPosition!({ viewKey: "workspace:a1", tabId: "t2" })));
      act(() => controller!.runWorkspace("workspace:a2", () => setPosition!({ viewKey: "workspace:a2", tabId: "t2" })));
      expect(calls).toHaveLength(0);
      expect(positionText()).toBe("workspace:a2:t2");
    } finally {
      window.matchMedia = original;
    }
  });

  it("R6/R7: without the View Transitions API the switch still runs directly", () => {
    removeViewTransitions();
    setup({ viewKey: "home", tabId: null });
    act(() => controller!.runWorkspace("workspace:a1", () => setPosition!({ viewKey: "workspace:a1", tabId: "t1" })));
    act(() => controller!.runTab("t2", () => setPosition!({ viewKey: "workspace:a1", tabId: "t2" })));
    expect(positionText()).toBe("workspace:a1:t2");
    expect(viewName("view")).toBe("");
    expect(viewName("tab")).toBe("");
  });

  it("R6/R7: a rapid switch skips the previous transition and the old finished handler never clears the new name", async () => {
    const calls = installViewTransitions();
    setup({ viewKey: "home", tabId: null });
    act(() => controller!.runWorkspace("workspace:a1", () => setPosition!({ viewKey: "workspace:a1", tabId: "t1" })));
    expect(calls).toHaveLength(1);
    act(() => controller!.runWorkspace("workspace:a2", () => setPosition!({ viewKey: "workspace:a2", tabId: "t2" })));
    expect(calls).toHaveLength(2);
    expect(calls[0].transition.skipTransition).toHaveBeenCalledTimes(1);
    expect(viewName("view")).toBe(WORKSPACE_TRANSITION);
    await act(async () => {
      calls[0].transition.resolveFinished();
      await Promise.resolve();
    });
    expect(viewName("view")).toBe(WORKSPACE_TRANSITION);
    expect(positionText()).toBe("workspace:a2:t2");
    await act(async () => {
      calls[1].transition.resolveFinished();
      await Promise.resolve();
    });
    expect(viewName("view")).toBe("");
  });

  it("R6/R7: a rejected finished or ready promise never rolls back the update and still clears the name", async () => {
    const calls = installViewTransitions();
    setup({ viewKey: "workspace:a1", tabId: "t1" });
    act(() => controller!.runTab("t2", () => setPosition!({ viewKey: "workspace:a1", tabId: "t2" })));
    calls[0].transition.rejectReady(new Error("not ready"));
    act(() => calls[0].transition.rejectFinished(new Error("skip")));
    await Promise.resolve();
    expect(positionText()).toBe("workspace:a1:t2");
    expect(viewName("tab")).toBe("");
  });

  it("R6/R7: a nested switch inside an update runs directly and starts no second transition", () => {
    const calls = installViewTransitions();
    setup({ viewKey: "home", tabId: null });
    act(() => {
      controller!.runWorkspace("workspace:a1", () => {
        setPosition!({ viewKey: "workspace:a1", tabId: "t1" });
        controller!.runTab("t2", () => setPosition!({ viewKey: "workspace:a1", tabId: "t2" }));
      });
    });
    expect(calls).toHaveLength(1);
    expect(positionText()).toBe("workspace:a1:t2");
  });

  it("R6/R7: unmounting skips the active transition and clears both names", () => {
    const calls = installViewTransitions();
    const view = setup({ viewKey: "home", tabId: null });
    act(() => controller!.runWorkspace("workspace:a1", () => setPosition!({ viewKey: "workspace:a1", tabId: "t1" })));
    expect(viewName("view")).toBe(WORKSPACE_TRANSITION);
    view.unmount();
    expect(calls[0].transition.skipTransition).toHaveBeenCalledTimes(1);
  });
});
