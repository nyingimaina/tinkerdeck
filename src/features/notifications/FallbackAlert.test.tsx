import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Payload = { title: string; body: string };

const { onFallback, listeners } = vi.hoisted(() => {
  const listeners: ((alert: { title: string; body: string }) => void)[] = [];
  const onFallback = vi.fn(async (cb: (alert: { title: string; body: string }) => void) => {
    listeners.push(cb);
    return () => {};
  });
  return { onFallback, listeners };
});

vi.mock("../../api/notifications", () => ({ notificationsApi: { onFallback } }));

import { AUTO_DISMISS_MS } from "../../shared/useAutoDismiss";
import { FallbackAlert } from "./FallbackAlert";

const emit = (title: string, body: string) => {
  const payload: Payload = { title, body };
  act(() => {
    for (const listener of listeners) listener(payload);
  });
};

beforeEach(() => {
  listeners.length = 0;
  onFallback.mockClear();
});

describe("FallbackAlert", () => {
  it("R6: shows the alert inside the app window when the OS could not show it", () => {
    render(<FallbackAlert />);
    emit("Tinkerdeck task finished", "Build in Web App succeeded after 2m 3s.");
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Tinkerdeck task finished");
    expect(alert).toHaveTextContent("Build in Web App succeeded after 2m 3s.");
  });

  it("R6: draws an in-app alert rather than a browser or Web Push notification", () => {
    const browserNotification = vi.fn();
    vi.stubGlobal("Notification", browserNotification);
    render(<FallbackAlert />);
    emit("Tinkerdeck task finished", "Build succeeded after 2m 3s.");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(browserNotification).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("R7: hides itself about twelve seconds after it appears", () => {
    expect(AUTO_DISMISS_MS).toBe(12_000);
    vi.useFakeTimers();
    try {
      render(<FallbackAlert />);
      emit("Tinkerdeck task finished", "Build succeeded after 2m 3s.");
      expect(screen.getByRole("alert")).toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(AUTO_DISMISS_MS);
      });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("R7: the close control removes the alert immediately and leaves the finished task alone", async () => {
    const user = userEvent.setup();
    render(
      <div>
        <FallbackAlert />
        <p>Task still running elsewhere</p>
      </div>
    );
    emit("Tinkerdeck task finished", "Build succeeded after 2m 3s.");
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("Task still running elsewhere")).toBeInTheDocument();
  });

  it("R7: the close control can be reached and operated with the keyboard alone", async () => {
    const user = userEvent.setup();
    render(<FallbackAlert />);
    emit("Tinkerdeck task finished", "Build succeeded after 2m 3s.");
    await user.tab();
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("R6: appears in the app flow without stealing focus or obstructing the terminal", () => {
    render(
      <div>
        <input aria-label="terminal input" />
        <FallbackAlert />
      </div>
    );
    const input = screen.getByLabelText("terminal input");
    input.focus();
    emit("Tinkerdeck task finished", "Build succeeded after 2m 3s.");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(input).toHaveFocus();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("R7: does not come back on its own for an alert that was already shown and cleared", () => {
    vi.useFakeTimers();
    try {
      render(<FallbackAlert />);
      emit("Tinkerdeck task finished", "Build succeeded after 2m 3s.");
      act(() => {
        vi.advanceTimersByTime(AUTO_DISMISS_MS);
      });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(AUTO_DISMISS_MS * 5);
      });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("R7: the close control does not swallow clicks or keystrokes meant for the rest of the app", async () => {
    const user = userEvent.setup();
    const onOther = vi.fn();
    render(
      <div>
        <button type="button" onClick={onOther}>
          Other action
        </button>
        <FallbackAlert />
      </div>
    );
    emit("Tinkerdeck task finished", "Build succeeded after 2m 3s.");
    const other = screen.getByRole("button", { name: "Other action" });
    await user.click(other);
    expect(onOther).toHaveBeenCalledTimes(1);
    expect(other).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
  });

  it("R7: a second alert replaces the visible one instead of stacking", () => {
    render(<FallbackAlert />);
    emit("Tinkerdeck task finished", "First task succeeded.");
    emit("Tinkerdeck task finished", "Second task finished.");
    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveTextContent("Second task finished.");
    expect(alerts[0]).not.toHaveTextContent("First task succeeded.");
  });
});
