// Window-level privacy and bounds for the opt-in stdin prompt flow (R16, R17, A2): prompt text,
// options and answers stay in memory for the queue/form, never touch storage, logs, errors or
// the network, only the answer plus one Enter goes to that terminal's stdin, and the queue holds
// at most 10 pending prompts per terminal in arrival order.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StdinPromptEvent } from "../../api/tauri";
import type { TermState } from "../../state/model";
import { StdinPromptPane } from "./StdinPromptPane";
import { useStdinPrompts } from "./useStdinPrompts";

const h = vi.hoisted(() => ({
  writeInput: vi.fn(async (_terminalId: string, _data: number[]) => {}),
  saveWorkspaces: vi.fn(async () => true),
  cb: null as null | ((event: StdinPromptEvent) => void),
}));

vi.mock("../../api/tauri", () => ({
  api: { writeInput: h.writeInput, saveWorkspaces: h.saveWorkspaces },
  onStdinPrompt: vi.fn(async (cb: (event: StdinPromptEvent) => void) => {
    h.cb = cb;
    return () => {};
  }),
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

const running = (): TermState => ({ kind: "running" });

function PromptHost() {
  const ctl = useStdinPrompts({ stateOf: running });
  return (
    <div>
      <output data-testid="queue-size">{ctl.queue.pending.length}</output>
      {ctl.current && (
        <StdinPromptPane
          key={ctl.current.id}
          prompt={ctl.current}
          terminalName="api"
          workspaceName="Shop"
          onSubmit={ctl.submit}
          onDismiss={ctl.dismiss}
        />
      )}
    </div>
  );
}

const event = (
  prompt: string,
  extra: Partial<StdinPromptEvent> = {},
): StdinPromptEvent => ({
  terminalId: "t1",
  workspaceId: "a1",
  prompt,
  inputType: "text",
  options: [],
  ...extra,
});

async function emit(value: StdinPromptEvent) {
  await waitFor(() => expect(h.cb).toBeTypeOf("function"));
  act(() => {
    h.cb?.(value);
  });
}

const bytesText = (data: number[]) => new TextDecoder().decode(new Uint8Array(data));

const storedText = () =>
  [
    ...Array.from({ length: localStorage.length }, (_, i) => {
      const key = localStorage.key(i) ?? "";
      return `${key}=${localStorage.getItem(key) ?? ""}`;
    }),
    ...Array.from({ length: sessionStorage.length }, (_, i) => {
      const key = sessionStorage.key(i) ?? "";
      return `${key}=${sessionStorage.getItem(key) ?? ""}`;
    }),
  ].join("\n");

function guardExfiltration() {
  const fetchSpy = vi.fn(async () => {
    throw new Error("network is not allowed");
  });
  const wsSpy = vi.fn();
  const beacon = vi.fn(() => true);
  vi.stubGlobal("fetch", fetchSpy);
  vi.stubGlobal("WebSocket", wsSpy);
  vi.stubGlobal("EventSource", vi.fn());
  Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });
  return {
    fetchSpy,
    wsSpy,
    beacon,
    setItem: vi.spyOn(Storage.prototype, "setItem"),
    xhrOpen: vi.spyOn(XMLHttpRequest.prototype, "open"),
    xhrSend: vi.spyOn(XMLHttpRequest.prototype, "send"),
    logs: [
      vi.spyOn(console, "log").mockImplementation(() => {}),
      vi.spyOn(console, "warn").mockImplementation(() => {}),
      vi.spyOn(console, "error").mockImplementation(() => {}),
      vi.spyOn(console, "info").mockImplementation(() => {}),
    ],
  };
}

function expectQuiet(guard: ReturnType<typeof guardExfiltration>, secrets: string[]) {
  expect(guard.setItem).not.toHaveBeenCalled();
  expect(guard.fetchSpy).not.toHaveBeenCalled();
  expect(guard.wsSpy).not.toHaveBeenCalled();
  expect(guard.beacon).not.toHaveBeenCalled();
  expect(guard.xhrOpen).not.toHaveBeenCalled();
  expect(guard.xhrSend).not.toHaveBeenCalled();
  for (const log of guard.logs) {
    const text = log.mock.calls.flat().map(String).join(" ");
    for (const secret of secrets) expect(text).not.toContain(secret);
  }
  const stored = storedText();
  for (const secret of secrets) expect(stored).not.toContain(secret);
}

beforeEach(() => {
  h.writeInput.mockReset();
  h.writeInput.mockImplementation(async () => {});
  h.saveWorkspaces.mockReset();
  h.saveWorkspaces.mockImplementation(async () => true);
  h.cb = null;
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("stdin prompt privacy in the window (R16, A2)", () => {
  it("R16/A2: a secret prompt, its option and the answer stay in memory, are sent only to stdin, and touch no config, storage, log or network", async () => {
    const guard = guardExfiltration();
    const secretPrompt = "Enter the production vault password";
    const secretAnswer = "s3cr3t-password-value-42";

    render(<PromptHost />);
    await emit(
      event(secretPrompt, {
        inputType: "select",
        options: ["staging", secretAnswer],
      }),
    );
    expect(await screen.findByText(secretPrompt)).toBeInTheDocument();
    const select = screen.getByLabelText("Answer");
    fireEvent.change(select, { target: { value: secretAnswer } });
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(h.writeInput).toHaveBeenCalledTimes(1));
    expect(h.writeInput).toHaveBeenCalledWith("t1", expect.any(Array));
    expect(bytesText(h.writeInput.mock.calls[0][1])).toBe(`${secretAnswer}\r`);
    expect(h.saveWorkspaces).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText(secretPrompt)).toBeNull());
    expect(screen.queryByDisplayValue(secretAnswer)).toBeNull();
    expectQuiet(guard, [secretPrompt, secretAnswer, "staging"]);
  });

  it("R16/A2: a failed delivery reports only a generic error and never quotes the answer or backend detail", async () => {
    const guard = guardExfiltration();
    const secretPrompt = "Paste the deploy token";
    const secretAnswer = "tok-SECRET-9981";
    h.writeInput.mockRejectedValueOnce(
      new Error(`write failed for ${secretAnswer}: backend socket closed`),
    );

    render(<PromptHost />);
    await emit(event(secretPrompt));
    expect(await screen.findByText(secretPrompt)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Answer"), {
      target: { value: secretAnswer },
    });
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not send the answer.");
    expect(alert).not.toHaveTextContent(secretAnswer);
    expect(alert).not.toHaveTextContent(secretPrompt);
    expect(alert).not.toHaveTextContent("write failed");
    expect(alert).not.toHaveTextContent("backend socket");
    expect(screen.getByText(secretPrompt)).toBeInTheDocument();
    expect(h.saveWorkspaces).not.toHaveBeenCalled();
    expectQuiet(guard, [secretPrompt, secretAnswer, "backend socket"]);
  });

  it("R16: after the window closes, an unanswered prompt and any entered but unsubmitted value are gone", async () => {
    const guard = guardExfiltration();
    const promptText = "Unanswered vault question";
    const typed = "typed-but-never-submitted-123";
    const first = render(<PromptHost />);
    await emit(event(promptText));
    expect(await screen.findByText(promptText)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Answer"), { target: { value: typed } });
    expect(screen.getByLabelText("Answer")).toHaveValue(typed);
    expect(screen.getByTestId("queue-size")).toHaveTextContent("1");

    first.unmount();
    expect(document.body.textContent ?? "").not.toContain(promptText);
    expect(document.body.textContent ?? "").not.toContain(typed);
    expect(storedText()).not.toContain(promptText);
    expect(storedText()).not.toContain(typed);
    expect(h.writeInput).not.toHaveBeenCalled();

    render(<PromptHost />);
    expect(screen.getByTestId("queue-size")).toHaveTextContent("0");
    expect(screen.queryByText(promptText)).toBeNull();
    expect(screen.queryByLabelText("Answer")).toBeNull();
    expectQuiet(guard, [promptText, typed]);
  });
});

describe("stdin prompt bounds at scale (R17, A1, A2)", () => {
  it("R17/A1/A2: 12 declarations keep only the first 10 pending in arrival order, ignoring the 11th and 12th without crash or extra entry", async () => {
    const guard = guardExfiltration();
    render(<PromptHost />);
    await emit(event("Question 0"));
    await screen.findByText("Question 0");
    for (let i = 1; i < 12; i += 1) await emit(event(`Question ${i}`));

    expect(await screen.findByTestId("queue-size")).toHaveTextContent("10");
    expect(screen.getByText("Question 0")).toBeInTheDocument();
    expect(screen.queryByText("Question 1")).toBeNull();
    expect(screen.queryByText("Question 10")).toBeNull();
    expect(screen.queryByText("Question 11")).toBeNull();

    for (let i = 0; i < 10; i += 1) {
      expect(await screen.findByText(`Question ${i}`)).toBeInTheDocument();
      expect(screen.queryByText("Question 10")).toBeNull();
      expect(screen.queryByText("Question 11")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await waitFor(() =>
        expect(screen.getByTestId("queue-size")).toHaveTextContent(String(9 - i)),
      );
    }
    await waitFor(() => expect(screen.queryByText(/^Question /)).toBeNull());
    expect(screen.getByTestId("queue-size")).toHaveTextContent("0");
    expect(screen.queryByLabelText("Answer")).toBeNull();
    expect(h.writeInput).not.toHaveBeenCalled();
    expect(h.saveWorkspaces).not.toHaveBeenCalled();
    expectQuiet(guard, ["Question 0", "Question 9", "Question 10", "Question 11"]);
  });

  it("R17/A2: a 1,000+ character prompt and a 100-option dropdown render inside the form, and answering stays in memory", async () => {
    const guard = guardExfiltration();
    const longPrompt = `Explain the deployment: ${"q".repeat(1100)}`;
    expect(longPrompt.length).toBeGreaterThanOrEqual(1000);
    const options = Array.from({ length: 100 }, (_, i) => `option-${String(i).padStart(3, "0")}`);

    render(<PromptHost />);
    await emit(event(longPrompt, { inputType: "select", options }));
    expect(await screen.findByText(longPrompt)).toBeInTheDocument();
    const select = screen.getByLabelText("Answer");
    const rendered = [...select.querySelectorAll("option")].map((o) => o.getAttribute("value"));
    expect(rendered).toHaveLength(101);
    expect(rendered.slice(1)).toEqual(options);
    expect(screen.getByRole("button", { name: "Submit" })).toBeInTheDocument();

    fireEvent.change(select, { target: { value: options[99] } });
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(h.writeInput).toHaveBeenCalledTimes(1));
    expect(bytesText(h.writeInput.mock.calls[0][1])).toBe(`${options[99]}\r`);
    await waitFor(() => expect(screen.queryByText(longPrompt)).toBeNull());
    expect(h.saveWorkspaces).not.toHaveBeenCalled();
    expectQuiet(guard, [longPrompt, options[99]]);
  });
});
