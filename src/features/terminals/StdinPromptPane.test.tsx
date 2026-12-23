// @ts-expect-error -- Node's fs is available to the test runner; the window build ships no Node types.
import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StdinPromptPane } from "./StdinPromptPane";
import type { PendingStdinPrompt } from "./stdinPrompt";

const prompt = (over: Partial<PendingStdinPrompt> = {}): PendingStdinPrompt => ({
  id: "stdin-prompt-1",
  terminalId: "t1",
  workspaceId: "a1",
  prompt: "Your name?",
  inputType: "text",
  options: [],
  ...over,
});

function renderPane(over: Partial<PendingStdinPrompt> = {}, props: Partial<React.ComponentProps<typeof StdinPromptPane>> = {}) {
  const onSubmit = props.onSubmit ?? vi.fn(async () => null);
  const onDismiss = props.onDismiss ?? vi.fn();
  const current = prompt(over);
  const result = render(
    <StdinPromptPane
      prompt={current}
      terminalName="api"
      workspaceName="Shop"
      onSubmit={onSubmit}
      onDismiss={onDismiss}
      {...props}
    />,
  );
  return { ...result, onSubmit, onDismiss, current };
}

const submitButton = () => screen.getByRole("button", { name: "Submit" });

describe("StdinPromptPane controls and metadata (R11, R12, R13)", () => {
  it("R11: shows the prompt text, the requesting terminal and workspace in a non-blocking side pane", () => {
    renderPane({ prompt: "Deploy to which environment?" });
    expect(screen.getByText("Deploy to which environment?")).toBeInTheDocument();
    expect(screen.getByText(/Requested by/)).toHaveTextContent("Requested by api in Shop");
    expect(screen.getByText("Input requested")).toBeInTheDocument();
    expect(document.querySelector('[class*="ZestResponsiveLayout-module_sidePane"]')).not.toBeNull();
    expect(document.querySelector('[class*="ZestResponsiveLayout-module_detailOverlayVisible"]')).toBeNull();
  });

  it("R11/R12: text, number, date and select declarations present their matching controls", () => {
    const { rerender, onSubmit, onDismiss } = renderPane({ inputType: "text" });
    const text = screen.getByLabelText("Answer");
    expect(text.tagName).toBe("INPUT");
    expect(text).toHaveAttribute("type", "text");

    rerender(
      <StdinPromptPane
        prompt={prompt({ inputType: "number" })}
        terminalName="api"
        workspaceName="Shop"
        onSubmit={onSubmit}
        onDismiss={onDismiss}
      />,
    );
    const number = screen.getByLabelText("Answer");
    expect(number.className).toMatch(/ZestTextbox-module_textbox/);
    expect(number).toHaveAttribute("inputmode", "decimal");
    expect(number).toHaveAttribute("placeholder", "Enter a number");

    rerender(
      <StdinPromptPane
        prompt={prompt({ inputType: "date" })}
        terminalName="api"
        workspaceName="Shop"
        onSubmit={onSubmit}
        onDismiss={onDismiss}
      />,
    );
    const date = screen.getByLabelText("Answer");
    expect(date).toHaveAttribute("type", "date");

    rerender(
      <StdinPromptPane
        prompt={prompt({ inputType: "select", options: ["staging", "production"] })}
        terminalName="api"
        workspaceName="Shop"
        onSubmit={onSubmit}
        onDismiss={onDismiss}
      />,
    );
    const select = screen.getByRole("combobox", { name: "Answer" });
    expect(select.tagName).toBe("SELECT");
    expect(
      [...select.querySelectorAll("option")].map((o) => o.getAttribute("value")),
    ).toEqual(["", "staging", "production"]);
  });

  it("R11/R13: an empty text answer is allowed and submits as the empty string", async () => {
    const { onSubmit } = renderPane({ inputType: "text" });
    await userEvent.click(submitButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith("stdin-prompt-1", "");
  });
});

describe("StdinPromptPane validation and delivery (R11, R13, A4)", () => {
  it("A4: invalid number, date and select values show an inline error next to the field and are not sent", async () => {
    const { onSubmit, rerender } = renderPane({ inputType: "number" });

    await userEvent.click(submitButton());
    expect(screen.getByRole("alert")).toHaveTextContent(/Enter a number/);
    expect(screen.getByLabelText("Answer")).toHaveAttribute("aria-invalid", "true");
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Answer"), { target: { value: "abc" } });
    await userEvent.click(submitButton());
    expect(screen.getByRole("alert")).toHaveTextContent(/number/i);
    expect(onSubmit).not.toHaveBeenCalled();

    rerender(
      <StdinPromptPane
        prompt={prompt({ id: "p-date", inputType: "date" })}
        terminalName="api"
        onSubmit={onSubmit}
        onDismiss={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Answer"), { target: { value: "2024-02-30" } });
    await userEvent.click(submitButton());
    expect(screen.getByRole("alert")).toHaveTextContent(/date/i);
    expect(onSubmit).not.toHaveBeenCalled();

    rerender(
      <StdinPromptPane
        prompt={prompt({ id: "p-select", inputType: "select", options: ["staging", "production"] })}
        terminalName="api"
        onSubmit={onSubmit}
        onDismiss={vi.fn()}
      />,
    );
    await userEvent.click(submitButton());
    expect(screen.getByRole("alert")).toHaveTextContent(/Choose one of the options/);
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole("combobox", { name: "Answer" }), {
      target: { value: "production" },
    });
    await userEvent.click(submitButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith("p-select", "production");
  });

  it("A4: an answer containing a line break is rejected inline and never submitted", async () => {
    const { onSubmit } = renderPane({ inputType: "select", options: ["line one\nline two"] });
    fireEvent.change(screen.getByRole("combobox", { name: "Answer" }), {
      target: { value: "line one\nline two" },
    });
    await userEvent.click(submitButton());
    expect(screen.getByRole("alert")).toHaveTextContent(/line breaks/);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("A4: pressing Submit twice quickly calls onSubmit once while the first write is in flight", async () => {
    let release!: (value: string | null) => void;
    const onSubmit = vi.fn(
      () =>
        new Promise<string | null>((resolve) => {
          release = resolve;
        }),
    );
    renderPane({ inputType: "text" }, { onSubmit });
    fireEvent.change(screen.getByLabelText("Answer"), { target: { value: "Ada" } });

    await act(async () => {
      fireEvent.click(submitButton());
      fireEvent.click(submitButton());
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("stdin-prompt-1", "Ada");
    await act(async () => {
      release(null);
    });
  });

  it("A4/R11: a failed delivery shows an inline error and leaves the form open, never pretending it was sent", async () => {
    const onSubmit = vi.fn(async () => "The terminal is gone.");
    renderPane({ inputType: "text" }, { onSubmit });
    fireEvent.change(screen.getByLabelText("Answer"), { target: { value: "Ada" } });
    await userEvent.click(submitButton());
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("The terminal is gone."));
    expect(screen.getByLabelText("Answer")).toHaveValue("Ada");
    expect(screen.getByLabelText("Answer")).toHaveAttribute("aria-invalid", "true");

    // Editing the field clears the error so a retry is clear.
    fireEvent.change(screen.getByLabelText("Answer"), { target: { value: "Ada L" } });
    expect(screen.queryByRole("alert")).toBeNull();
    await userEvent.click(submitButton());
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });
});

describe("StdinPromptPane cancellation, focus and large input (R11, A4, A5)", () => {
  it("R11: Cancel and the pane close control dismiss without submitting anything", async () => {
    const { onDismiss, onSubmit } = renderPane({ inputType: "text" });
    fireEvent.change(screen.getByLabelText("Answer"), { target: { value: "unsent" } });
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onDismiss).toHaveBeenCalledWith("stdin-prompt-1");
    expect(onSubmit).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Dismiss input prompt" }));
    expect(onDismiss).toHaveBeenCalledTimes(2);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("A3/R11: switching to another prompt resets the input value, error and sending state", async () => {
    const { rerender, onSubmit, onDismiss } = renderPane({ id: "p1", inputType: "number" });
    await userEvent.click(submitButton());
    expect(screen.getByRole("alert")).toBeInTheDocument();

    rerender(
      <StdinPromptPane
        prompt={prompt({ id: "p2", prompt: "Next question?", inputType: "text" })}
        terminalName="api"
        onSubmit={onSubmit}
        onDismiss={onDismiss}
      />,
    );
    expect(screen.getByLabelText("Answer")).toHaveValue("");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Next question?")).toBeInTheDocument();
  });

  it("R11: rendering the form does not steal focus from a terminal, and Escape dismisses only while focus is in the form", async () => {
    const outside = document.createElement("input");
    document.body.appendChild(outside);
    outside.focus();
    expect(outside).toHaveFocus();

    const { onDismiss } = renderPane({ inputType: "text" });
    expect(screen.getByLabelText("Answer")).not.toHaveFocus();
    expect(outside).toHaveFocus();

    await userEvent.keyboard("{Escape}");
    expect(onDismiss).not.toHaveBeenCalled();

    act(() => screen.getByLabelText("Answer").focus());
    await userEvent.keyboard("{Escape}");
    expect(onDismiss).toHaveBeenCalledTimes(1);
    outside.remove();
  });

  it("R2/A5: the prompt can be reached, answered, submitted and cancelled with the keyboard only", async () => {
    const user = userEvent.setup();
    const { onSubmit, unmount } = renderPane({ inputType: "text" });
    const field = screen.getByLabelText("Answer");
    let reachedField = false;
    for (let i = 0; i < 6 && !reachedField; i++) {
      await user.tab();
      reachedField = document.activeElement === field;
    }
    expect(reachedField).toBe(true);

    await user.keyboard("Ada{Enter}");
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("stdin-prompt-1", "Ada"));
    unmount();

    const { onDismiss, onSubmit: onSubmitAgain } = renderPane({ inputType: "text" });
    const cancel = screen.getByRole("button", { name: "Cancel" });
    let reachedCancel = false;
    for (let i = 0; i < 8 && !reachedCancel; i++) {
      await user.tab();
      reachedCancel = document.activeElement === cancel;
    }
    expect(reachedCancel).toBe(true);

    await user.keyboard("{Enter}");
    expect(onDismiss).toHaveBeenCalledWith("stdin-prompt-1");
    expect(onSubmitAgain).not.toHaveBeenCalled();
  });

  it("R17/R11/A5: a 1,000+ character prompt and 100 options stay usable with scrolling and Submit visible", () => {
    const longPrompt = "Q".repeat(2000);
    expect(longPrompt.length).toBeGreaterThanOrEqual(1000);
    const options = Array.from({ length: 100 }, (_, i) => `option-${i}-${"x".repeat(180)}`);
    renderPane({ inputType: "select", prompt: longPrompt, options });
    expect(screen.getByText(longPrompt)).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Answer" }).querySelectorAll("option")).toHaveLength(101);
    expect(submitButton()).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();

    const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
    const css = readFileSync(`${cwd}/src/features/terminals/StdinPromptPane.module.css`, "utf8");
    const block = (selector: string) => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
    };
    const question = block(".question");
    expect(question).toMatch(/overflow-wrap:\s*anywhere/);
    expect(question).toMatch(/white-space:\s*pre-wrap/);
    expect(question).toMatch(/max-height:/);
    expect(question).toMatch(/overflow-y:\s*auto/);
    const actions = block(".actions");
    expect(actions).toMatch(/flex-wrap:\s*wrap/);
    expect(actions).toMatch(/position:\s*sticky/);
    expect(actions).toMatch(/bottom:\s*0/);
    expect(block(".select")).toMatch(/width:\s*100%/);
    expect(css).toMatch(/@media\s*\(min-width:\s*640px\)/);
  });
});

describe("StdinPromptPane privacy (R16, A2)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("R16/A2: an entered answer is held only by the open form, never stored or logged, and a thrown delivery error never quotes it", async () => {
    const storageSet = vi.spyOn(Storage.prototype, "setItem");
    const logs = [
      vi.spyOn(console, "log").mockImplementation(() => {}),
      vi.spyOn(console, "warn").mockImplementation(() => {}),
      vi.spyOn(console, "error").mockImplementation(() => {}),
    ];
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const answer = "sample-answer-42";

    const onSubmit = vi.fn(async () => null);
    const { unmount } = renderPane(
      { inputType: "text", prompt: "Enter the secret" },
      { onSubmit },
    );
    fireEvent.change(screen.getByLabelText("Answer"), { target: { value: answer } });
    expect(screen.getByLabelText("Answer")).toHaveValue(answer);
    await userEvent.click(submitButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("stdin-prompt-1", answer));
    expect(storageSet).not.toHaveBeenCalled();
    expect(logs[0]).not.toHaveBeenCalled();
    expect(logs[2]).not.toHaveBeenCalled();
    for (const log of logs) {
      const text = log.mock.calls.flat().map(String).join(" ");
      expect(text).not.toContain(answer);
      expect(text).not.toContain("Enter the secret");
    }
    expect(fetchSpy).not.toHaveBeenCalled();

    // Closing the form (and the app) drops the entered value from the window.
    unmount();
    expect(document.body.textContent ?? "").not.toContain(answer);
    expect(document.body.textContent ?? "").not.toContain("Enter the secret");

    // A thrown failure that includes the answer in its message is replaced by a generic inline
    // error, so no answer content reaches the error banner.
    const failing = vi.fn(async () => {
      throw new Error(`backend failed while sending ${answer}`);
    });
    renderPane({ inputType: "text", prompt: "Enter the secret again" }, { onSubmit: failing });
    fireEvent.change(screen.getByLabelText("Answer"), { target: { value: answer } });
    await userEvent.click(submitButton());
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Could not send the answer."),
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent(answer);
    expect(screen.getByRole("alert")).not.toHaveTextContent("backend failed");
    expect(storageSet).not.toHaveBeenCalled();
    expect(logs[0]).not.toHaveBeenCalled();
    expect(logs[2]).not.toHaveBeenCalled();
    for (const log of logs) {
      const text = log.mock.calls.flat().map(String).join(" ");
      expect(text).not.toContain(answer);
      expect(text).not.toContain("Enter the secret");
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
