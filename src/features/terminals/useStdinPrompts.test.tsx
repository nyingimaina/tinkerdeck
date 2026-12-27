import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StdinPromptEvent } from "../../api/tauri";
import type { TermState } from "../../state/model";
import { useStdinPrompts } from "./useStdinPrompts";
import { rememberDetectionChoice, setDetectionOff } from "./stdinDetectionPrefs";

const h = vi.hoisted(() => ({
  writeInput: vi.fn(async (_terminalId: string, _data: number[]) => {}),
  cb: null as null | ((event: StdinPromptEvent) => void),
  unlisten: vi.fn(),
}));

vi.mock("../../api/tauri", () => ({
  api: { writeInput: h.writeInput },
  onStdinPrompt: vi.fn(async (cb: (event: StdinPromptEvent) => void) => {
    h.cb = cb;
    return h.unlisten;
  }),
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

const event = (
  terminalId: string,
  prompt: string,
  extra: Partial<StdinPromptEvent> = {},
): StdinPromptEvent => ({
  terminalId,
  workspaceId: "a1",
  prompt,
  inputType: "text",
  options: [],
  ...extra,
});

function harness(initial: Record<string, TermState> = { t1: { kind: "running" }, t2: { kind: "running" } }) {
  const states: Record<string, TermState> = { ...initial };
  const makeStateOf = () => (id: string): TermState => states[id] ?? { kind: "stopped" };
  const view = renderHook(({ stateOf }: { stateOf: (id: string) => TermState }) => useStdinPrompts({ stateOf }), {
    initialProps: { stateOf: makeStateOf() },
  });
  return {
    ...view,
    states,
    setState(id: string, state: TermState) {
      states[id] = state;
      view.rerender({ stateOf: makeStateOf() });
    },
  };
}

async function emit(eventValue: StdinPromptEvent) {
  await waitFor(() => expect(h.cb).toBeTypeOf("function"));
  act(() => h.cb?.(eventValue));
}

beforeEach(() => {
  h.writeInput.mockReset();
  h.writeInput.mockImplementation(async () => {});
  h.unlisten.mockReset();
  h.cb = null;
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("useStdinPrompts subscription and queue (R10, R11, A3, A7)", () => {
  it("R10/R11/A7: a valid event queues a prompt for that terminal and marks it pending without writing input", async () => {
    const { result } = harness();
    await emit(event("t1", "Your name?"));
    expect(result.current.current).toMatchObject({
      terminalId: "t1",
      workspaceId: "a1",
      prompt: "Your name?",
      inputType: "text",
    });
    expect([...result.current.pendingInputIds]).toEqual(["t1"]);
    expect(h.writeInput).not.toHaveBeenCalled();
  });

  it("R11/A3: several prompts from one or several terminals show one at a time in arrival order, then the next", async () => {
    const { result } = harness();
    await emit(event("t1", "First"));
    await emit(event("t2", "Second"));
    await emit(event("t1", "Third"));
    expect(result.current.current?.prompt).toBe("First");

    act(() => result.current.dismiss(result.current.current!.id));
    expect(result.current.current?.prompt).toBe("Second");
    expect([...result.current.pendingInputIds].sort()).toEqual(["t1", "t2"]);

    await act(async () => {
      const error = await result.current.submit(result.current.current!.id, "");
      expect(error).toBeNull();
    });
    expect(result.current.current?.prompt).toBe("Third");
    expect([...result.current.pendingInputIds]).toEqual(["t1"]);
  });

  it("R17/A1: the queue keeps at most 10 prompts per terminal in arrival order and ignores the 11th while other terminals' prompts wait", async () => {
    const { result } = harness();
    await emit(event("t2", "Other"));
    for (let i = 0; i < 12; i += 1) await emit(event("t1", `Q${i}`));
    const forT1 = result.current.queue.pending.filter((p) => p.terminalId === "t1");
    expect(forT1).toHaveLength(10);
    expect(forT1.map((p) => p.prompt)).toEqual([
      "Q0",
      "Q1",
      "Q2",
      "Q3",
      "Q4",
      "Q5",
      "Q6",
      "Q7",
      "Q8",
      "Q9",
    ]);
    expect(result.current.queue.pending.filter((p) => p.terminalId === "t2")).toHaveLength(1);
    expect(result.current.current?.prompt).toBe("Other");
    expect(result.current.queue.pending.map((p) => p.prompt)).not.toContain("Q10");
    expect(result.current.queue.pending.map((p) => p.prompt)).not.toContain("Q11");
    expect(result.current.queue.pending).toHaveLength(11);
  });

  it("A7: a terminal that stops, exits, becomes detached or fails while its prompt is open loses the prompt and mark without a write", async () => {
    for (const stopped of [
      { kind: "stopped" },
      { kind: "exited", code: 0 },
      { kind: "detached" },
      { kind: "failedToStart", reason: "missing shell" },
    ] satisfies TermState[]) {
      const { result, setState, unmount } = harness();
      await emit(event("t1", "Give input"));
      expect(result.current.current?.prompt).toBe("Give input");
      setState("t1", stopped);
      await waitFor(() => expect(result.current.current).toBeNull());
      expect(result.current.pendingInputIds.size).toBe(0);
      expect(h.writeInput).not.toHaveBeenCalled();
      unmount();
      h.writeInput.mockClear();
    }
  });

  it("R11/A7: submitting after the program became detached closes the prompt without sending and never reports success", async () => {
    const { result, states } = harness();
    await emit(event("t1", "Still running?"));
    const id = result.current.current!.id;
    states.t1 = { kind: "detached" };
    await act(async () => {
      expect(await result.current.submit(id, "answer")).toBeNull();
    });
    expect(h.writeInput).not.toHaveBeenCalled();
    expect(result.current.current).toBeNull();
    expect(result.current.pendingInputIds.size).toBe(0);
  });

  it("R11/A7: an event for a detached terminal opens no form and sets no pending mark", async () => {
    const { result } = harness({ t1: { kind: "detached" } });
    await emit(event("t1", "Late prompt?"));
    expect(result.current.current).toBeNull();
    expect(result.current.pendingInputIds.size).toBe(0);
    expect(h.writeInput).not.toHaveBeenCalled();
  });

  it("R1/R2: answering a hooked prompt directly in the terminal emits a clear event that closes the queued prompt and waiting state without sending input", async () => {
    const { result } = harness();
    await emit(event("t1", "Typed directly?"));
    expect(result.current.current?.prompt).toBe("Typed directly?");
    expect([...result.current.pendingInputIds]).toEqual(["t1"]);

    await emit(event("t1", "", { inputType: "clear" }));
    expect(result.current.current).toBeNull();
    expect(result.current.pendingInputIds.size).toBe(0);
    expect(result.current.queue.pending).toEqual([]);
    expect(h.writeInput).not.toHaveBeenCalled();
  });

  it("R1: a clear event closes only that terminal's earliest wait and leaves other terminals and later prompts in order", async () => {
    const { result } = harness();
    await emit(event("t1", "t1 first"));
    await emit(event("t2", "t2 first"));
    await emit(event("t1", "t1 second"));

    await emit(event("t1", "", { inputType: "clear" }));
    expect(result.current.queue.pending.map((p) => p.prompt)).toEqual(["t2 first", "t1 second"]);
    expect(result.current.current?.prompt).toBe("t2 first");
    expect([...result.current.pendingInputIds].sort()).toEqual(["t1", "t2"]);

    await emit(event("t2", "", { inputType: "clear" }));
    expect(result.current.current?.prompt).toBe("t1 second");
    expect([...result.current.pendingInputIds]).toEqual(["t1"]);

    await emit(event("t1", "", { inputType: "clear" }));
    expect(result.current.current).toBeNull();
    expect(result.current.pendingInputIds.size).toBe(0);
    expect(h.writeInput).not.toHaveBeenCalled();
  });

  it("R11/A7: dismiss sends nothing, clears the prompt and mark, and a closed prompt can never accept a later answer", async () => {
    const { result } = harness();
    await emit(event("t1", "One"));
    const id = result.current.current!.id;
    act(() => result.current.dismiss(id));
    expect(result.current.current).toBeNull();
    expect(result.current.pendingInputIds.size).toBe(0);
    await act(async () => {
      expect(await result.current.submit(id, "late")).toBeNull();
    });
    expect(h.writeInput).not.toHaveBeenCalled();
  });
});

describe("useStdinPrompts answer delivery (R10, R11, R13, A4)", () => {
  it("R11/R13: submit writes the answer plus exactly one trailing Enter (CR) through api.writeInput and closes that prompt", async () => {
    const { result } = harness();
    await emit(event("t1", "Your name?"));
    const id = result.current.current!.id;
    const answer = `Ada "Countess" Lovelace; 1815`;
    await act(async () => {
      expect(await result.current.submit(id, answer)).toBeNull();
    });
    expect(h.writeInput).toHaveBeenCalledTimes(1);
    const [terminalId, data] = h.writeInput.mock.calls[0];
    expect(terminalId).toBe("t1");
    expect(new TextDecoder().decode(new Uint8Array(data))).toBe(`${answer}\r`);
    expect(result.current.current).toBeNull();
    expect(result.current.pendingInputIds.size).toBe(0);
  });

  it("A4: invalid number, date, select or CR/LF answers are rejected inline with no writeInput call", async () => {
    const { result } = harness();
    await emit(event("t1", "Count?", { inputType: "number" }));
    let id = result.current.current!.id;
    await act(async () => {
      expect(await result.current.submit(id, "")).toMatch(/number/i);
      expect(await result.current.submit(id, "abc")).toMatch(/number/i);
      expect(await result.current.submit(id, "Infinity")).toMatch(/number/i);
      expect(await result.current.submit(id, "1\n2")).toMatch(/line breaks/i);
    });
    expect(h.writeInput).not.toHaveBeenCalled();
    expect(result.current.current).not.toBeNull();

    act(() => result.current.dismiss(id));
    await emit(event("t1", "When?", { inputType: "date" }));
    id = result.current.current!.id;
    await act(async () => {
      expect(await result.current.submit(id, "2024-02-30")).toMatch(/date/i);
    });
    expect(h.writeInput).not.toHaveBeenCalled();

    act(() => result.current.dismiss(id));
    await emit(event("t1", "Env?", { inputType: "select", options: ["staging", "production"] }));
    id = result.current.current!.id;
    await act(async () => {
      expect(await result.current.submit(id, "")).toMatch(/option/i);
      expect(await result.current.submit(id, "dev")).toMatch(/option/i);
    });
    expect(h.writeInput).not.toHaveBeenCalled();

    await act(async () => {
      expect(await result.current.submit(id, "production")).toBeNull();
    });
    expect(h.writeInput).toHaveBeenCalledTimes(1);
  });

  it("R5/R11/A4: pressing Submit twice quickly performs at most one writeInput call", async () => {
    let release!: () => void;
    h.writeInput.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const { result } = harness();
    await emit(event("t1", "Name?"));
    const id = result.current.current!.id;

    let first!: Promise<string | null>;
    let second!: Promise<string | null>;
    act(() => {
      first = result.current.submit(id, "Ada");
      second = result.current.submit(id, "Ada");
    });
    expect(h.writeInput).toHaveBeenCalledTimes(1);
    await act(async () => {
      release();
      expect(await first).toBeNull();
      expect(await second).toBeNull();
    });
    expect(h.writeInput).toHaveBeenCalledTimes(1);
    expect(result.current.current).toBeNull();
  });

  it("R5/R16/R11/A4: a failed writeInput reports only a generic delivery error without the answer or backend text and keeps the prompt open", async () => {
    const answer = "sample-answer-value";
    h.writeInput.mockRejectedValueOnce(new Error(`write failed for ${answer} (internal detail)`));
    const { result } = harness();
    await emit(event("t1", "Password?"));
    const id = result.current.current!.id;
    await act(async () => {
      const message = await result.current.submit(id, answer);
      expect(message).toBe("Could not send the answer.");
      expect(message).not.toContain(answer);
      expect(message).not.toContain("internal detail");
      expect(message).not.toContain("write failed");
    });
    expect(result.current.current?.id).toBe(id);
    expect(result.current.pendingInputIds.has("t1")).toBe(true);

    await act(async () => {
      expect(await result.current.submit(id, "Ada")).toBeNull();
    });
    expect(h.writeInput).toHaveBeenCalledTimes(2);
    expect(result.current.current).toBeNull();
  });

  it("R13: an answer with spaces, quotes and punctuation arrives unchanged as one line", async () => {
    const { result } = harness();
    await emit(event("t1", "Comment?"));
    const answer = `hello, "world" & 'friends' — /path/to/file?x=1`;
    await act(async () => {
      expect(await result.current.submit(result.current.current!.id, answer)).toBeNull();
    });
    const data = h.writeInput.mock.calls[0][1];
    expect(new TextDecoder().decode(new Uint8Array(data))).toBe(`${answer}\r`);
  });
});

describe("useStdinPrompts detected choices (R1, R3, R4, A2)", () => {
  it("R1/R3/A2: while detection is on, submit requires a detected option and writes the picked token unchanged", async () => {
    const { result } = harness();
    await emit(event("t1", "Overwrite? [Y/n]"));
    const id = result.current.current!.id;
    expect(result.current.current?.detectedOptions).toEqual(["Y", "n"]);

    await act(async () => {
      expect(await result.current.submit(id, "")).toMatch(/Choose one of the options/);
      expect(await result.current.submit(id, "maybe")).toMatch(/Choose one of the options/);
    });
    expect(h.writeInput).not.toHaveBeenCalled();

    await act(async () => {
      expect(await result.current.submit(id, "Y")).toBeNull();
    });
    expect(h.writeInput).toHaveBeenCalledTimes(1);
    expect(new TextDecoder().decode(new Uint8Array(h.writeInput.mock.calls[0][1]))).toBe("Y\r");
    expect(result.current.current).toBeNull();
  });

  it("R3/A2: a remembered detection-off question accepts free text including empty unchanged", async () => {
    setDetectionOff("Overwrite? [Y/n]", true);
    const { result } = harness();
    await emit(event("t1", "Overwrite? [Y/n]"));
    const id = result.current.current!.id;
    await act(async () => {
      expect(await result.current.submit(id, "")).toBeNull();
    });
    expect(new TextDecoder().decode(new Uint8Array(h.writeInput.mock.calls[0][1]))).toBe("\r");

    await emit(event("t1", "Overwrite? [Y/n]"));
    const second = result.current.current!.id;
    await act(async () => {
      expect(await result.current.submit(second, "custom free text")).toBeNull();
    });
    expect(new TextDecoder().decode(new Uint8Array(h.writeInput.mock.calls[1][1]))).toBe(
      "custom free text\r",
    );
  });

  it("R3/A2: a live switch to detection off still validates as plain text when the storage write fails", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota exceeded");
    });
    const { result } = harness();
    await emit(event("t1", "Delete? [Y/n]"));
    const id = result.current.current!.id;
    await act(() => {
      rememberDetectionChoice(result.current.current!, false);
    });
    await act(async () => {
      expect(await result.current.submit(id, "12345")).toBeNull();
    });
    expect(new TextDecoder().decode(new Uint8Array(h.writeInput.mock.calls[0][1]))).toBe("12345\r");
  });

  it("R4: declared select options are validated and written unchanged even when the question looks like a choice list", async () => {
    setDetectionOff("Deploy [Y/n]?", true);
    const { result } = harness();
    await emit(
      event("t1", "Deploy [Y/n]?", {
        inputType: "select",
        options: ["staging", "production"],
      }),
    );
    const id = result.current.current!.id;
    expect(result.current.current?.detectedOptions).toEqual([]);
    await act(async () => {
      expect(await result.current.submit(id, "Y")).toMatch(/Choose one of the options/);
      expect(await result.current.submit(id, "production")).toBeNull();
    });
    expect(h.writeInput).toHaveBeenCalledTimes(1);
    expect(new TextDecoder().decode(new Uint8Array(h.writeInput.mock.calls[0][1]))).toBe(
      "production\r",
    );
  });

  it("R5: a visible detected dropdown rejects empty, case-different and line-break answers, then accepts case-different free text unchanged once detection is off", async () => {
    const { result } = harness();
    await emit(event("t1", "Overwrite? [Y/n]"));
    const id = result.current.current!.id;
    await act(async () => {
      expect(await result.current.submit(id, "")).toBe("Choose one of the options.");
      expect(await result.current.submit(id, "y")).toBe("Choose one of the options.");
      expect(await result.current.submit(id, "Y\nn")).toMatch(/line breaks/);
    });
    expect(h.writeInput).not.toHaveBeenCalled();

    await act(async () => {
      rememberDetectionChoice(result.current.current!, false);
    });
    await act(async () => {
      expect(await result.current.submit(id, "y")).toBeNull();
    });
    expect(h.writeInput).toHaveBeenCalledTimes(1);
    expect(new TextDecoder().decode(new Uint8Array(h.writeInput.mock.calls[0][1]))).toBe("y\r");
  });

  it("R5: a prompt removed, superseded by a clear or belonging to a stopped terminal while the form is open sends nothing", async () => {
    const { result, states } = harness();
    await emit(event("t1", "Overwrite? [Y/n]"));
    const removedId = result.current.current!.id;
    act(() => result.current.dismiss(removedId));
    await act(async () => {
      expect(await result.current.submit(removedId, "Y")).toBeNull();
    });
    expect(h.writeInput).not.toHaveBeenCalled();

    await emit(event("t1", "Overwrite? [Y/n]"));
    const clearedId = result.current.current!.id;
    await emit(event("t1", "", { inputType: "clear" }));
    await act(async () => {
      expect(await result.current.submit(clearedId, "Y")).toBeNull();
    });
    expect(h.writeInput).not.toHaveBeenCalled();

    await emit(event("t1", "Continue? [Y/n]"));
    const stoppedId = result.current.current!.id;
    states.t1 = { kind: "stopped" };
    await act(async () => {
      expect(await result.current.submit(stoppedId, "Y")).toBeNull();
    });
    expect(h.writeInput).not.toHaveBeenCalled();
    expect(result.current.current).toBeNull();
  });
});

describe("useStdinPrompts privacy (R16, A2)", () => {
  it("R16/A2: prompt text, options and answer stay only in memory; no storage, logs or network and a new session starts empty", async () => {
    const storageSet = vi.spyOn(Storage.prototype, "setItem");
    const logs = [
      vi.spyOn(console, "log").mockImplementation(() => {}),
      vi.spyOn(console, "warn").mockImplementation(() => {}),
      vi.spyOn(console, "error").mockImplementation(() => {}),
    ];
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const secretPrompt = "Enter the production vault password";
    const secretOption = "s3cr3t-password-option";
    const first = harness();
    await emit(
      event("t1", secretPrompt, { inputType: "select", options: [secretOption, "other"] }),
    );
    expect(first.result.current.current?.prompt).toBe(secretPrompt);
    expect(first.result.current.current?.options).toEqual([secretOption, "other"]);

    await act(async () => {
      expect(await first.result.current.submit(first.result.current.current!.id, secretOption)).toBeNull();
    });
    expect(h.writeInput).toHaveBeenCalledTimes(1);
    expect(new TextDecoder().decode(new Uint8Array(h.writeInput.mock.calls[0][1]))).toBe(
      `${secretOption}\r`,
    );
    expect(storageSet).not.toHaveBeenCalled();
    for (const log of logs) expect(log).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();

    first.unmount();
    const second = harness();
    expect(second.result.current.current).toBeNull();
    expect(second.result.current.queue.pending).toEqual([]);
    expect(document.body.textContent ?? "").not.toContain(secretPrompt);
    expect(document.body.textContent ?? "").not.toContain(secretOption);
    second.unmount();
  });
});
