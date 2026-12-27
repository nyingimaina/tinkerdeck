// @ts-expect-error -- Node's fs is available to the test runner; the window build ships no Node types.
import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StdinPromptPane } from "./StdinPromptPane";
import { detectPromptChoices, type PendingStdinPrompt } from "./stdinPrompt";
import { STDIN_DETECTION_OFF_KEY, setDetectionOff } from "./stdinDetectionPrefs";

const prompt = (over: Partial<PendingStdinPrompt> = {}): PendingStdinPrompt => ({
  id: "stdin-prompt-1",
  terminalId: "t1",
  workspaceId: "a1",
  prompt: "Your name?",
  inputType: "text",
  options: [],
  detectedOptions: [],
  ...over,
});

const detectedPrompt = (
  question: string,
  over: Partial<PendingStdinPrompt> = {},
): PendingStdinPrompt =>
  prompt({
    prompt: question,
    detectedOptions: detectPromptChoices("text", question),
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
  it("R5/A4: invalid number, date and select values show an inline error next to the field and are not sent", async () => {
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

  it("R5/A4: an answer containing a line break is rejected inline and never submitted", async () => {
    const { onSubmit } = renderPane({ inputType: "select", options: ["line one\nline two"] });
    fireEvent.change(screen.getByRole("combobox", { name: "Answer" }), {
      target: { value: "line one\nline two" },
    });
    await userEvent.click(submitButton());
    expect(screen.getByRole("alert")).toHaveTextContent(/line breaks/);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("R5/A4: pressing Submit twice quickly calls onSubmit once while the first write is in flight", async () => {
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

  it("R5/A4/R11: a failed delivery shows an inline error and leaves the form open, never pretending it was sent", async () => {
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

describe("StdinPromptPane choice detection and switch (R1, R2, R3, R4, A2, A3)", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it("R1/R2: a detected yes/no text prompt opens as a dropdown and picking each option submits its printed token", async () => {
    const { rerender, onSubmit } = renderPane(detectedPrompt("Overwrite? [Y/n]"));
    const select = screen.getByRole("combobox", { name: "Answer" });
    expect([...select.querySelectorAll("option")].map((o) => o.getAttribute("value"))).toEqual([
      "",
      "Y",
      "n",
    ]);
    expect(screen.queryByRole("textbox", { name: "Answer" })).toBeNull();

    fireEvent.change(select, { target: { value: "Y" } });
    await userEvent.click(submitButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("stdin-prompt-1", "Y"));

    rerender(
      <StdinPromptPane
        prompt={detectedPrompt("Overwrite? [Y/n]", { id: "stdin-prompt-2" })}
        terminalName="api"
        workspaceName="Shop"
        onSubmit={onSubmit}
        onDismiss={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Answer" }), {
      target: { value: "n" },
    });
    await userEvent.click(submitButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("stdin-prompt-2", "n"));
  });

  it("R1/R2/R3: a text prompt without detected choices stays a plain text box with typed answers and no switch", async () => {
    const { onSubmit } = renderPane({ prompt: "Script is waiting for input" });
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    const field = screen.getByRole("textbox", { name: "Answer" });
    expect(field.tagName).toBe("INPUT");
    expect(field).toHaveAttribute("type", "text");

    fireEvent.change(field, { target: { value: "typed answer" } });
    await userEvent.click(submitButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("stdin-prompt-1", "typed answer"));
  });

  it("R3: the detection switch has role, label, state, sits beneath the field, swaps controls immediately and stays visible when off", async () => {
    renderPane(detectedPrompt("Proceed? [y/N]"));
    const sw = screen.getByRole("switch", { name: "Detect choices from prompt" });
    expect(sw).toHaveAttribute("aria-checked", "true");
    expect(sw).toHaveTextContent("Detect choices from prompt");
    const field = screen.getByRole("combobox", { name: "Answer" });
    expect(field.compareDocumentPosition(sw) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await userEvent.click(sw);
    expect(sw).toBeInTheDocument();
    expect(sw).toHaveAttribute("aria-checked", "false");
    expect(screen.queryByRole("combobox", { name: "Answer" })).toBeNull();
    const textbox = screen.getByRole("textbox", { name: "Answer" });
    expect(textbox).toHaveAttribute("type", "text");

    await userEvent.click(sw);
    expect(sw).toHaveAttribute("aria-checked", "true");
    const restored = screen.getByRole("combobox", { name: "Answer" });
    expect([...restored.querySelectorAll("option")].map((o) => o.getAttribute("value"))).toEqual([
      "",
      "y",
      "N",
    ]);
  });

  it("R3/A2: turning detection off switches validation to plain text and turning it back on reuses the stored detected options without re-detection", async () => {
    const onSubmit = vi.fn(async () => null);
    renderPane(
      prompt({
        prompt: "Pick [1/2/3]",
        detectedOptions: ["Y", "n"],
      }),
      { onSubmit },
    );
    await userEvent.click(submitButton());
    expect(screen.getByRole("alert")).toHaveTextContent(/Choose one of the options/);
    expect(onSubmit).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("switch", { name: "Detect choices from prompt" }));
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Answer" }), {
      target: { value: "free text the script expects" },
    });
    await userEvent.click(submitButton());
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith("stdin-prompt-1", "free text the script expects"),
    );

    await userEvent.click(screen.getByRole("switch", { name: "Detect choices from prompt" }));
    const restored = screen.getByRole("combobox", { name: "Answer" });
    expect([...restored.querySelectorAll("option")].map((o) => o.getAttribute("value"))).toEqual([
      "",
      "Y",
      "n",
    ]);
  });

  it("R3: toggling the switch clears the selected or typed value and any error, and never submits or dismisses", async () => {
    const onSubmit = vi.fn(async () => "The terminal is gone.");
    const onDismiss = vi.fn();
    renderPane(detectedPrompt("Overwrite? [Y/n]"), { onSubmit, onDismiss });
    fireEvent.change(screen.getByRole("combobox", { name: "Answer" }), {
      target: { value: "Y" },
    });
    await userEvent.click(submitButton());
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("The terminal is gone."));
    expect(onSubmit).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("switch", { name: "Detect choices from prompt" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Answer" })).toHaveValue("");
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onDismiss).not.toHaveBeenCalled();
    expect(screen.getByText("Overwrite? [Y/n]")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox", { name: "Answer" }), {
      target: { value: "typed" },
    });
    await userEvent.click(screen.getByRole("switch", { name: "Detect choices from prompt" }));
    expect(screen.getByRole("combobox", { name: "Answer" })).toHaveValue("");
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("R3: switching to a different prompt resets the switch state from the new question text even when questions look similar", async () => {
    const onSubmit = vi.fn(async () => null);
    const { rerender } = renderPane(detectedPrompt("Overwrite? [Y/n]", { id: "p1" }), {
      onSubmit,
    });
    await userEvent.click(screen.getByRole("switch", { name: "Detect choices from prompt" }));
    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "false");
    fireEvent.change(screen.getByRole("textbox", { name: "Answer" }), {
      target: { value: "draft" },
    });

    rerender(
      <StdinPromptPane
        prompt={detectedPrompt("Overwrite? [y/n]", { id: "p2" })}
        terminalName="api"
        workspaceName="Shop"
        onSubmit={onSubmit}
        onDismiss={vi.fn()}
      />,
    );
    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("combobox", { name: "Answer" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Answer" })).toHaveValue("");

    await userEvent.click(screen.getByRole("switch"));
    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "false");

    rerender(
      <StdinPromptPane
        prompt={detectedPrompt("Overwrite? [Y/n]", { id: "p3" })}
        terminalName="api"
        workspaceName="Shop"
        onSubmit={onSubmit}
        onDismiss={vi.fn()}
      />,
    );
    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("textbox", { name: "Answer" })).toHaveValue("");
  });

  it("R3: the detection switch is keyboard operable and has visible focus styling", async () => {
    renderPane(detectedPrompt("Overwrite? [Y/n]"));
    const sw = screen.getByRole("switch", { name: "Detect choices from prompt" });
    act(() => sw.focus());
    expect(sw).toHaveFocus();
    await userEvent.keyboard(" ");
    expect(sw).toHaveAttribute("aria-checked", "false");
    await userEvent.keyboard("{Enter}");
    expect(sw).toHaveAttribute("aria-checked", "true");

    const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
    const css = readFileSync(`${cwd}/src/features/terminals/StdinPromptPane.module.css`, "utf8");
    expect(css).toMatch(/\.switch:focus-visible\s*\{[^}]*outline:\s*2px solid/);
  });

  it("R4/R3: a declared select prompt keeps its declared options, submits them and shows no switch even with a choice-like question or stored opt-out", async () => {
    const question = "Deploy [Y/n]?";
    setDetectionOff(question, true);
    const onSubmit = vi.fn(async () => null);
    const { rerender } = renderPane(
      { inputType: "select", prompt: question, options: ["staging", "production"] },
      { onSubmit },
    );
    const select = screen.getByRole("combobox", { name: "Answer" });
    expect([...select.querySelectorAll("option")].map((o) => o.getAttribute("value"))).toEqual([
      "",
      "staging",
      "production",
    ]);
    expect(screen.queryByRole("switch")).toBeNull();
    fireEvent.change(select, { target: { value: "production" } });
    await userEvent.click(submitButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("stdin-prompt-1", "production"));

    rerender(
      <StdinPromptPane
        prompt={prompt({
          id: "single",
          inputType: "select",
          prompt: question,
          options: ["only-option"],
        })}
        terminalName="api"
        workspaceName="Shop"
        onSubmit={onSubmit}
        onDismiss={vi.fn()}
      />,
    );
    const single = screen.getByRole("combobox", { name: "Answer" });
    expect([...single.querySelectorAll("option")].map((o) => o.getAttribute("value"))).toEqual([
      "",
      "only-option",
    ]);
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("R7/A3: docs state detection reads only hooked text question text, describe the auto-detected dropdown and per-field switch, and record switched-off question text stored locally until detection returns", () => {
    const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
    const docs = readFileSync(`${cwd}/docs/stdin-prompts.md`, "utf8");
    const flat = (text: string) => text.replace(/\s+/g, " ");
    const flatDocs = flat(docs);
    const section = (heading: string) => {
      const start = docs.indexOf(`## ${heading}`);
      expect(start).toBeGreaterThanOrEqual(0);
      const next = docs.indexOf("\n## ", start + 1);
      return flat(docs.slice(start, next < 0 ? undefined : next));
    };
    const form = section("What the form does");
    const privacy = section("Privacy and locality");
    const limits = section("Ignored input and limits");

    expect(form).toContain(
      "bracketed `[..]` or parenthesised `(..)` slash-separated choice list",
    );
    expect(form).toContain("auto-detected dropdown");
    expect(form).toContain("per-field switch labelled `Detect choices from prompt`");
    expect(form).toContain("`select`, `number` and `date` prompts never show it");
    expect(form).toContain("detection never runs for `number`, `date` or `select` prompts");
    expect(form).toContain(
      "Declared `select` prompts keep their own declared options and never show the switch",
    );

    expect(privacy).toContain(
      "exact question text of prompts whose detection was turned off",
    );
    expect(privacy).toContain("local storage under `td.stdinPromptDetectionOff`");
    expect(privacy).toContain("until detection is turned back on");
    expect(privacy).toContain("turning detection back on removes the entry immediately");
    expect(privacy).toMatch(/at most 500 texts/);
    expect(privacy).toContain("Answers and all other prompt text stay in memory only");
    expect(privacy).toContain("never reach logs or the network");

    expect(limits).toContain("detection reads only the question text of hooked `text` prompts");
    expect(limits).toContain("guessing from silence or output gaps stays ruled out");
    expect(limits).toContain("nothing is guessed from terminal output");
    expect(limits).not.toContain("no guessing of options from prompt text");
    expect(limits).toContain("Native programs that prompt on their own stdin are never detected");
    expect(flatDocs).toContain(
      "The generic label contains no choice list, so it never opens as a detected dropdown",
    );
    for (const sentence of flatDocs.split(/(?<=[.!?])\s+/)) {
      if (/\bPause\b/.test(sentence)) expect(sentence).not.toMatch(/\bdetect/i);
    }
  });
});

describe("StdinPromptPane control-driven validation and remembered detection (R5, R6)", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("R5: a visible auto-detected dropdown rejects empty and unlisted answers with 'Choose one of the options.' while a visible plain text box sends any free text unchanged", async () => {
    const onSubmit = vi.fn(async () => null);
    const first = renderPane(detectedPrompt("Overwrite? [Y/n]"), { onSubmit });
    await userEvent.click(submitButton());
    expect(screen.getByRole("alert")).toHaveTextContent("Choose one of the options.");
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("combobox", { name: "Answer" }), {
      target: { value: "n" },
    });
    await userEvent.click(submitButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("stdin-prompt-1", "n"));
    first.unmount();

    setDetectionOff("Overwrite? [Y/n]", true);
    const free = vi.fn(async () => null);
    renderPane(detectedPrompt("Overwrite? [Y/n]"), { onSubmit: free });
    fireEvent.change(screen.getByRole("textbox", { name: "Answer" }), {
      target: { value: "maybe" },
    });
    await userEvent.click(submitButton());
    await waitFor(() => expect(free).toHaveBeenCalledWith("stdin-prompt-1", "maybe"));
  });

  it("R5: after toggling the switch the cleared value counts as empty: the dropdown requires a fresh pick while the text box may submit empty", async () => {
    const onSubmit = vi.fn(async () => null);
    renderPane(detectedPrompt("Continue? [Y/n]"), { onSubmit });
    const sw = screen.getByRole("switch", { name: "Detect choices from prompt" });
    fireEvent.change(screen.getByRole("combobox", { name: "Answer" }), {
      target: { value: "Y" },
    });
    await userEvent.click(sw);
    expect(screen.getByRole("textbox", { name: "Answer" })).toHaveValue("");
    await userEvent.click(submitButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("stdin-prompt-1", ""));
    expect(screen.queryByRole("alert")).toBeNull();

    onSubmit.mockClear();
    await userEvent.click(sw);
    expect(screen.getByRole("combobox", { name: "Answer" })).toHaveValue("");
    await userEvent.click(submitButton());
    expect(screen.getByRole("alert")).toHaveTextContent("Choose one of the options.");
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("combobox", { name: "Answer" }), {
      target: { value: "Y" },
    });
    await userEvent.click(submitButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("stdin-prompt-1", "Y"));
  });

  it("R6: turning detection off stores the exact question text under a td.* key so the same question opens as a text box in another terminal or after a restart, and turning it back on removes it so the dropdown returns", async () => {
    const first = renderPane(detectedPrompt("Overwrite file? [Y/n]", { id: "p1" }));
    await userEvent.click(screen.getByRole("switch", { name: "Detect choices from prompt" }));
    expect(screen.getByRole("textbox", { name: "Answer" })).toBeInTheDocument();
    expect(STDIN_DETECTION_OFF_KEY.startsWith("td.")).toBe(true);
    expect(JSON.parse(localStorage.getItem(STDIN_DETECTION_OFF_KEY) ?? "null")).toEqual([
      "Overwrite file? [Y/n]",
    ]);
    first.unmount();

    const second = renderPane(detectedPrompt("Overwrite file? [Y/n]", { id: "p2" }));
    expect(screen.getByRole("switch", { name: "Detect choices from prompt" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    expect(screen.getByRole("textbox", { name: "Answer" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("switch", { name: "Detect choices from prompt" }));
    expect(screen.getByRole("combobox", { name: "Answer" })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(STDIN_DETECTION_OFF_KEY) ?? "null")).toEqual([]);
    second.unmount();

    renderPane(detectedPrompt("Overwrite file? [Y/n]", { id: "p3" }));
    expect(screen.getByRole("switch", { name: "Detect choices from prompt" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("combobox", { name: "Answer" })).toBeInTheDocument();
  });

  it("R6: a failed storage write never prevents toggling the switch, submitting the current prompt or dismissing it", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota exceeded");
    });
    const onSubmit = vi.fn(async () => null);
    const onDismiss = vi.fn();
    const first = renderPane(detectedPrompt("Delete file? [Y/n]", { id: "p1" }), {
      onSubmit,
      onDismiss,
    });
    const sw = screen.getByRole("switch", { name: "Detect choices from prompt" });
    await userEvent.click(sw);
    expect(sw).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("textbox", { name: "Answer" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Answer" }), {
      target: { value: "keep" },
    });
    await userEvent.click(submitButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("p1", "keep"));
    expect(screen.queryByRole("alert")).toBeNull();
    first.unmount();

    renderPane(detectedPrompt("Delete file? [Y/n]", { id: "p2" }), { onSubmit, onDismiss });
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onDismiss).toHaveBeenCalledWith("p2");
    expect(screen.queryByRole("alert")).toBeNull();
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
