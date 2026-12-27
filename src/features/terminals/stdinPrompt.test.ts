import { afterEach, describe, expect, it, vi } from "vitest";
import type { StdinPromptEvent } from "../../api/tauri";
import {
  MAX_PENDING_PROMPTS_PER_TERMINAL,
  acceptsStdinInput,
  completeStdinPrompt,
  currentStdinPrompt,
  detectPromptChoices,
  effectivePromptControl,
  enqueueStdinPrompt,
  initialStdinPromptQueue,
  pendingInputIdsOf,
  pruneStdinPrompts,
  removeStdinPrompt,
  stdinAnswerBytes,
  validateAnswer,
} from "./stdinPrompt";

const event = (terminalId: string, prompt: string, extra: Partial<StdinPromptEvent> = {}): StdinPromptEvent => ({
  terminalId,
  workspaceId: "a1",
  prompt,
  inputType: "text",
  options: [],
  ...extra,
});

describe("stdin prompt queue (R11, R17, A1, A2, A7)", () => {
  it("R17/A1/A2: keeps at most 10 pending prompts per terminal in arrival order and ignores the 11th without disturbing other terminals", () => {
    expect(MAX_PENDING_PROMPTS_PER_TERMINAL).toBe(10);
    let queue = initialStdinPromptQueue();
    queue = enqueueStdinPrompt(queue, event("other", "Other first"));
    for (let i = 0; i < MAX_PENDING_PROMPTS_PER_TERMINAL + 3; i += 1) {
      queue = enqueueStdinPrompt(queue, event("t1", `question ${i}`));
    }
    const forT1 = queue.pending.filter((p) => p.terminalId === "t1");
    expect(forT1).toHaveLength(10);
    expect(forT1.map((p) => p.prompt)).toEqual([
      "question 0",
      "question 1",
      "question 2",
      "question 3",
      "question 4",
      "question 5",
      "question 6",
      "question 7",
      "question 8",
      "question 9",
    ]);
    expect(queue.pending.filter((p) => p.terminalId === "other")).toHaveLength(1);
    expect(currentStdinPrompt(queue)?.prompt).toBe("Other first");
    expect(queue.pending.map((p) => p.prompt)).not.toContain("question 10");
    expect(queue.pending.map((p) => p.prompt)).not.toContain("question 12");

    // Ignored declarations create no 11th entry and the full queue stays unchanged.
    const beforeExtra = queue;
    queue = enqueueStdinPrompt(queue, event("t1", "question 13"));
    expect(queue).toBe(beforeExtra);
    expect(queue.pending).toHaveLength(11);

    // After dismissing the oldest t1 prompt, a new declaration fits into the freed slot at the end.
    const firstT1 = forT1[0];
    queue = removeStdinPrompt(queue, firstT1.id);
    queue = enqueueStdinPrompt(queue, event("t1", "question 14"));
    expect(queue.pending.filter((p) => p.terminalId === "t1").map((p) => p.prompt)).toEqual([
      "question 1",
      "question 2",
      "question 3",
      "question 4",
      "question 5",
      "question 6",
      "question 7",
      "question 8",
      "question 9",
      "question 14",
    ]);
  });

  it("A3: shows one prompt at a time in arrival order across terminals and moves to the next after removal", () => {
    let queue = initialStdinPromptQueue();
    queue = enqueueStdinPrompt(queue, event("t1", "First"));
    queue = enqueueStdinPrompt(queue, event("t2", "Second"));
    queue = enqueueStdinPrompt(queue, event("t1", "Third"));
    expect(queue.pending.map((p) => p.prompt)).toEqual(["First", "Second", "Third"]);

    const first = currentStdinPrompt(queue)!;
    expect(first.prompt).toBe("First");
    expect(first.id).not.toBe("");

    queue = removeStdinPrompt(queue, first.id);
    expect(currentStdinPrompt(queue)?.prompt).toBe("Second");
    queue = removeStdinPrompt(queue, currentStdinPrompt(queue)!.id);
    expect(currentStdinPrompt(queue)?.prompt).toBe("Third");

    // Removing an already answered or dismissed id is a no-op: it cannot remove a newer prompt.
    const before = queue;
    expect(removeStdinPrompt(queue, first.id)).toBe(before);
    expect(currentStdinPrompt(queue)?.prompt).toBe("Third");
  });

  it("A7: pendingInputIds contains every terminal with a queued prompt and clears on removal or pruning", () => {
    let queue = initialStdinPromptQueue();
    queue = enqueueStdinPrompt(queue, event("t1", "One"));
    queue = enqueueStdinPrompt(queue, event("t2", "Two"));
    queue = enqueueStdinPrompt(queue, event("t1", "Three"));
    expect([...pendingInputIdsOf(queue)].sort()).toEqual(["t1", "t2"]);

    const alive = new Set(["t1", "t2"]);
    const pruned = pruneStdinPrompts(queue, (id) => alive.has(id));
    expect(pruned).toBe(queue);

    alive.delete("t1");
    const afterPrune = pruneStdinPrompts(queue, (id) => alive.has(id));
    expect([...pendingInputIdsOf(afterPrune)]).toEqual(["t2"]);
    expect(afterPrune.pending.map((p) => p.prompt)).toEqual(["Two"]);
    expect(currentStdinPrompt(afterPrune)?.prompt).toBe("Two");

    const emptied = removeStdinPrompt(afterPrune, currentStdinPrompt(afterPrune)!.id);
    expect(pendingInputIdsOf(emptied).size).toBe(0);
  });

  it("R1: completeStdinPrompt closes only the earliest pending prompt of that terminal", () => {
    let queue = initialStdinPromptQueue();
    queue = enqueueStdinPrompt(queue, event("t1", "One"));
    queue = enqueueStdinPrompt(queue, event("t2", "Two"));
    queue = enqueueStdinPrompt(queue, event("t1", "Three"));

    const before = queue;
    expect(completeStdinPrompt(queue, "missing")).toBe(before);

    const afterT1 = completeStdinPrompt(queue, "t1");
    expect(afterT1.pending.map((p) => p.prompt)).toEqual(["Two", "Three"]);
    expect([...pendingInputIdsOf(afterT1)].sort()).toEqual(["t1", "t2"]);

    const afterT2 = completeStdinPrompt(afterT1, "t2");
    expect(afterT2.pending.map((p) => p.prompt)).toEqual(["Three"]);
    expect([...pendingInputIdsOf(afterT2)]).toEqual(["t1"]);
    expect(completeStdinPrompt(afterT2, "t2")).toBe(afterT2);
  });

  it("R11/A7: only running and starting terminals can accept stdin prompts; stopped, detached, stopping, exited and failed do not", () => {
    expect(acceptsStdinInput({ kind: "running" })).toBe(true);
    expect(acceptsStdinInput({ kind: "starting" })).toBe(true);
    expect(acceptsStdinInput({ kind: "stopped" })).toBe(false);
    expect(acceptsStdinInput({ kind: "detached" })).toBe(false);
    expect(acceptsStdinInput({ kind: "stopping" })).toBe(false);
    expect(acceptsStdinInput({ kind: "exited", code: 0 })).toBe(false);
    expect(acceptsStdinInput({ kind: "failedToStart", reason: "missing shell" })).toBe(false);
  });
});

describe("stdin answer rules (R11, R13, A4)", () => {
  it("A4: text allows an empty answer while number, date and select reject invalid or missing values", () => {
    expect(validateAnswer("text", "")).toEqual({ ok: true });
    expect(validateAnswer("text", "anything, even punctuation!")).toEqual({ ok: true });

    expect(validateAnswer("number", "").ok).toBe(false);
    expect(validateAnswer("number", "   ").ok).toBe(false);
    expect(validateAnswer("number", "abc").ok).toBe(false);
    expect(validateAnswer("number", "Infinity").ok).toBe(false);
    expect(validateAnswer("number", "NaN").ok).toBe(false);
    expect(validateAnswer("number", "42").ok).toBe(true);
    expect(validateAnswer("number", "-3.5").ok).toBe(true);

    expect(validateAnswer("date", "").ok).toBe(false);
    expect(validateAnswer("date", "2024-02-30").ok).toBe(false);
    expect(validateAnswer("date", "2023-02-29").ok).toBe(false);
    expect(validateAnswer("date", "not-a-date").ok).toBe(false);
    expect(validateAnswer("date", "2024-02-29").ok).toBe(true);

    const options = ["staging", "production"];
    expect(validateAnswer("select", "", options).ok).toBe(false);
    expect(validateAnswer("select", "dev", options).ok).toBe(false);
    expect(validateAnswer("select", "production", options).ok).toBe(true);
  });

  it("R5/A4/R13: any answer containing CR or LF is rejected so one submission can never send extra lines", () => {
    for (const value of ["line\nbreak", "line\rbreak", "a\r\nb"]) {
      expect(validateAnswer("text", value).ok).toBe(false);
      expect(validateAnswer("number", `${value}`).ok).toBe(false);
      expect(validateAnswer("select", value, [value]).ok).toBe(false);
      expect(validateAnswer("date", value).ok).toBe(false);
    }
  });

  it("R5: validation follows the effective control: a visible dropdown requires one of its options, a visible text box accepts any single line including empty, and CR/LF is always rejected", () => {
    const detected = {
      inputType: "text" as const,
      options: [],
      detectedOptions: ["Y", "n"],
    };
    const shownDropdown = effectivePromptControl(detected, true);
    expect(shownDropdown).toMatchObject({
      inputType: "select",
      options: ["Y", "n"],
      detected: true,
    });
    expect(validateAnswer(shownDropdown.inputType, "", shownDropdown.options)).toEqual({
      ok: false,
      message: "Choose one of the options.",
    });
    expect(validateAnswer(shownDropdown.inputType, "y", shownDropdown.options)).toEqual({
      ok: false,
      message: "Choose one of the options.",
    });
    expect(validateAnswer(shownDropdown.inputType, "maybe", shownDropdown.options)).toEqual({
      ok: false,
      message: "Choose one of the options.",
    });
    expect(validateAnswer(shownDropdown.inputType, "Y", shownDropdown.options)).toEqual({
      ok: true,
    });
    expect(validateAnswer(shownDropdown.inputType, "Y\n", shownDropdown.options).message).toMatch(
      /line breaks/,
    );

    const shownText = effectivePromptControl(detected, false);
    expect(shownText).toMatchObject({ inputType: "text", options: [], detected: true });
    expect(validateAnswer(shownText.inputType, "", shownText.options)).toEqual({ ok: true });
    expect(validateAnswer(shownText.inputType, "y", shownText.options)).toEqual({ ok: true });
    expect(validateAnswer(shownText.inputType, "maybe", shownText.options)).toEqual({ ok: true });
    expect(validateAnswer(shownText.inputType, "a\rb", shownText.options).message).toMatch(
      /line breaks/,
    );

    const declaredSelect = effectivePromptControl(
      { inputType: "select", options: ["staging", "production"], detectedOptions: ["Y", "n"] },
      true,
    );
    expect(declaredSelect).toMatchObject({
      inputType: "select",
      options: ["staging", "production"],
      detected: false,
    });
    expect(validateAnswer(declaredSelect.inputType, "", declaredSelect.options)).toEqual({
      ok: false,
      message: "Choose one of the options.",
    });
    expect(validateAnswer(declaredSelect.inputType, "Y", declaredSelect.options)).toEqual({
      ok: false,
      message: "Choose one of the options.",
    });
    expect(
      validateAnswer(declaredSelect.inputType, "production", declaredSelect.options),
    ).toEqual({ ok: true });
  });

  it("R13: the encoded line is the answer unchanged plus exactly one trailing Enter (CR) and no LF", () => {
    const answer = `Ada Lovelace "quoted" ; $HOME, 100% & café`;
    const bytes = stdinAnswerBytes(answer);
    const decoded = new TextDecoder().decode(new Uint8Array(bytes));
    expect(decoded).toBe(`${answer}\r`);
    expect(bytes[bytes.length - 1]).toBe(13);
    expect(bytes.filter((b) => b === 13)).toHaveLength(1);
    expect(bytes.filter((b) => b === 10)).toHaveLength(0);
    expect(new TextDecoder().decode(new Uint8Array(stdinAnswerBytes("")))).toBe("\r");
  });
});

describe("stdin prompt choice detection (R1, R2, R3, R4)", () => {
  it("R1/R2: detects strict yes/no and numbered/lettered choice lists from text question wording and preserves printed tokens", () => {
    expect(detectPromptChoices("text", "Overwrite? [Y/n]")).toEqual(["Y", "n"]);
    expect(detectPromptChoices("text", "Continue? [y/N]")).toEqual(["y", "N"]);
    expect(detectPromptChoices("text", "Deploy now? (yes/no)")).toEqual(["yes", "no"]);
    expect(detectPromptChoices("text", "Proceed? [yes/no]")).toEqual(["yes", "no"]);
    expect(detectPromptChoices("text", "Pick one [1/2/3]")).toEqual(["1", "2", "3"]);
    expect(detectPromptChoices("text", "Branch? (a/b/c)")).toEqual(["a", "b", "c"]);
    expect(detectPromptChoices("text", "Choose [A/B/C/D/E/F]")).toEqual([
      "A",
      "B",
      "C",
      "D",
      "E",
      "F",
    ]);

    // The queue fills detectedOptions once for a text prompt and keeps printed order.
    const queue = enqueueStdinPrompt(initialStdinPromptQueue(), event("t1", "Proceed? [Y/n]"));
    expect(queue.pending[0].detectedOptions).toEqual(["Y", "n"]);
  });

  it("R2: ignores paths, units, dates, fractions, prose, spaced lists, lists over six tokens and the generic Pause question", () => {
    const plain = [
      "Path C:/Users/me?",
      "Speed in km/h?",
      "Dose in mg/dL?",
      "Date 12/25/2026?",
      "When (12/25/2026)?",
      "Half ((1/2))?",
      "Compare a/b for me",
      "Spaced [1 / 2 / 3]?",
      "Too many [1/2/3/4/5/6/7]?",
      "Pairs [1/2]?",
      "Two letters [a/b]?",
      "Mixed [1/a/b]?",
      "Script is waiting for input",
    ];
    for (const question of plain) {
      expect(detectPromptChoices("text", question)).toEqual([]);
    }
  });

  it("R2: inspects only text question wording, uses the first qualifying group and handles a 2000-character question", () => {
    expect(detectPromptChoices("number", "Count? [Y/n]")).toEqual([]);
    expect(detectPromptChoices("date", "When? [1/2/3]")).toEqual([]);
    expect(detectPromptChoices("select", "Env? [Y/n]")).toEqual([]);
    expect(detectPromptChoices("text", "Note (see release notes) then [y/N]?")).toEqual(["y", "N"]);
    expect(detectPromptChoices("text", "First [1/2/3] then (a/b/c)")).toEqual(["1", "2", "3"]);
    expect(detectPromptChoices("text", "Why (prose/words) but (a/b/c)?")).toEqual(["a", "b", "c"]);

    const longQuestion = `${"x".repeat(2000 - "[Y/n]?".length)}[Y/n]?`;
    expect(longQuestion).toHaveLength(2000);
    expect(detectPromptChoices("text", longQuestion)).toEqual(["Y", "n"]);

    // Declared options on a text prompt never create detected choices; only the question text does.
    const withOptions = enqueueStdinPrompt(
      initialStdinPromptQueue(),
      event("t1", "Your name?", { options: ["Y", "n"] }),
    );
    expect(withOptions.pending[0].detectedOptions).toEqual([]);
  });

  it("R2/R3: stored detected options are reused without re-detection and the effective control switches on/off", () => {
    const detected = {
      inputType: "text" as const,
      options: [],
      detectedOptions: ["Y", "n"],
    };
    expect(effectivePromptControl(detected, true)).toEqual({
      inputType: "select",
      options: ["Y", "n"],
      detected: true,
    });
    expect(effectivePromptControl(detected, false)).toEqual({
      inputType: "text",
      options: [],
      detected: true,
    });

    // Even if the question text now looks like a different list, stored choices win.
    const stored = { ...detected, prompt: "Pick [1/2/3]" };
    expect(effectivePromptControl(stored, true).options).toEqual(["Y", "n"]);
    expect(effectivePromptControl({ inputType: "text", options: [], detectedOptions: [] }, true)).toEqual({
      inputType: "text",
      options: [],
      detected: false,
    });
  });

  it("R4: declared select prompts keep their declared options and never become detected controls", () => {
    const declared = {
      inputType: "select" as const,
      options: ["staging", "production"],
      detectedOptions: ["Y", "n"],
      prompt: "Deploy [Y/n]?",
    };
    expect(effectivePromptControl(declared, true)).toEqual({
      inputType: "select",
      options: ["staging", "production"],
      detected: false,
    });
    const selectEvent = enqueueStdinPrompt(
      initialStdinPromptQueue(),
      event("t1", "Deploy [Y/n]?", { inputType: "select", options: ["production"] }),
    );
    expect(selectEvent.pending[0].detectedOptions).toEqual([]);
    expect(effectivePromptControl(selectEvent.pending[0], false)).toEqual({
      inputType: "select",
      options: ["production"],
      detected: false,
    });
  });
});

describe("stdin prompt privacy (R16, A2)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("R16/A2: prompt text, options and a secret-like answer stay in the in-memory queue only, never storage, logs or network", () => {
    const storageSet = vi.spyOn(Storage.prototype, "setItem");
    const consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const secretOption = "prod-token-ABC123";
    const answer = "correct-horse-battery-staple";
    let queue = initialStdinPromptQueue();
    queue = enqueueStdinPrompt(
      queue,
      event("t1", "Paste the production token", { inputType: "select", options: [secretOption] }),
    );
    expect(queue.pending[0].prompt).toBe("Paste the production token");
    expect(queue.pending[0].options).toEqual([secretOption]);
    expect(validateAnswer("select", answer, [secretOption]).ok).toBe(false);
    expect(validateAnswer("select", secretOption, [secretOption]).ok).toBe(true);
    expect(new TextDecoder().decode(new Uint8Array(stdinAnswerBytes(answer)))).toBe(`${answer}\r`);

    // The rules are pure: inspecting the prompt, validating and encoding the answer touches no
    // storage, log or network destination.
    expect(storageSet).not.toHaveBeenCalled();
    expect(consoleLog).not.toHaveBeenCalled();
    expect(consoleWarn).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
