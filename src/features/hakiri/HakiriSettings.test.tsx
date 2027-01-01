import { StrictMode } from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HakiriToolModels, ModelListing } from "../../api/tauri";

const { api, pickExecutable } = vi.hoisted(() => ({
  api: {
    hakiriStatus: vi.fn(),
    hakiriModels: vi.fn(),
    setHakiriCommitMessageModel: vi.fn(),
    setHakiriCommitMessageSelection: vi.fn(),
    setHakiriExecutable: vi.fn(),
    hakiriGenerateCommitMessage: vi.fn(),
  },
  pickExecutable: vi.fn(),
}));
vi.mock("../../api/tauri", () => ({
  api,
  pickExecutable,
  errorText: (e: unknown) => (typeof e === "string" ? e : String(e)),
}));

import { TASK_SHOW_DELAY_MS, taskRegistry } from "../../shared/tasks/taskRegistry";
import { HakiriSettings, HakiriSettingsBody } from "./HakiriSettings";

const tool = (over: Partial<HakiriToolModels> = {}): HakiriToolModels => ({
  id: "claude",
  title: "Claude",
  found: true,
  ready: true,
  listsModels: true,
  models: ["opus", "sonnet"],
  error: null,
  ...over,
});
const listing = (over: Partial<ModelListing> = {}): ModelListing => ({ listed: true, tools: [tool()], ...over });
const partial = (): ModelListing =>
  listing({
    tools: [
      tool({ id: "claude", title: "Claude", models: ["sonnet"] }),
      tool({ id: "legacy", title: "Legacy", listsModels: false, models: [], error: "cannot list" }),
    ],
  });

const renderScreen = () => render(<HakiriSettings onClose={vi.fn()} />);
const dialog = () => screen.getByRole("dialog", { name: "Hakiri settings" });

async function loadedSelect() {
  await within(dialog()).findByRole("option", { name: "Hakiri default" });
  return within(dialog()).getByRole("combobox", { name: "Commit-message model" }) as HTMLSelectElement;
}
async function loadedTyped() {
  return within(dialog()).findByRole("textbox", { name: "Commit-message model" });
}
const testButton = () => within(dialog()).getByRole("button", { name: "Test" });

beforeEach(() => {
  api.hakiriStatus.mockReset();
  api.hakiriStatus.mockResolvedValue({ available: true, commitMessageModel: null, executablePath: null });
  api.hakiriModels.mockReset();
  api.hakiriModels.mockResolvedValue(listing());
  api.setHakiriCommitMessageModel.mockReset();
  api.setHakiriCommitMessageModel.mockResolvedValue(undefined);
  api.setHakiriCommitMessageSelection.mockReset();
  api.setHakiriCommitMessageSelection.mockResolvedValue(undefined);
  api.setHakiriExecutable.mockReset();
  api.setHakiriExecutable.mockResolvedValue(undefined);
  api.hakiriGenerateCommitMessage.mockReset();
  pickExecutable.mockReset();
  pickExecutable.mockResolvedValue(null);
});

describe("Hakiri settings screen (R3, A3)", () => {
  it("R3 shows the saved model and availability and reads the model listing once on open", async () => {
    api.hakiriStatus.mockResolvedValue({ available: true, commitMessageModel: "opus", executablePath: null });
    renderScreen();

    expect(await within(dialog()).findByText(/Hakiri is available on this machine/)).toBeInTheDocument();
    const select = await loadedSelect();
    expect(select.selectedOptions[0].textContent).toBe("opus");
    expect(within(dialog()).getByText(/Model Hakiri uses now/)).toBeInTheDocument();
    expect(api.hakiriModels).toHaveBeenCalledTimes(1);
  });

  it("R3 opening before any model is saved says no model is chosen, without an error", async () => {
    renderScreen();

    expect(await within(dialog()).findByText(/No model chosen/)).toBeInTheDocument();
    const select = await loadedSelect();
    expect(select).toHaveValue("");
    expect(within(dialog()).queryByRole("alert")).toBeNull();
  });

  it("R3 choosing a model from the list saves it through the existing setting and touches nothing else", async () => {
    api.hakiriStatus.mockResolvedValue({ available: true, commitMessageModel: "opus", executablePath: null });
    renderScreen();
    const select = await loadedSelect();

    await userEvent.selectOptions(select, "sonnet");

    await waitFor(() => expect(api.setHakiriCommitMessageSelection).toHaveBeenCalledWith(expect.anything(), "sonnet"));
    expect(api.setHakiriCommitMessageSelection).toHaveBeenCalledTimes(1);
    expect(select.selectedOptions[0].textContent).toBe("sonnet");
    expect(await within(dialog()).findByText(/Saved\. Commit messages will use/)).toBeInTheDocument();
    // Saving the model never generates, commits or lists models again.
    expect(api.hakiriGenerateCommitMessage).not.toHaveBeenCalled();
    expect(api.hakiriModels).toHaveBeenCalledTimes(1);
  });

  it("R3 clearing the model chooses Hakiri default and saves it empty", async () => {
    api.hakiriStatus.mockResolvedValue({ available: true, commitMessageModel: "opus", executablePath: null });
    renderScreen();
    const select = await loadedSelect();

    await userEvent.selectOptions(select, "");

    await waitFor(() => expect(api.setHakiriCommitMessageSelection).toHaveBeenCalledWith(null, null));
    expect(await within(dialog()).findByText(/Hakiri will use its own default model/)).toBeInTheDocument();
    expect(within(dialog()).getByText(/No model chosen/)).toBeInTheDocument();
  });

  it("R3 a failed save keeps the previous model in effect and shows an error", async () => {
    api.hakiriStatus.mockResolvedValue({ available: true, commitMessageModel: "opus", executablePath: null });
    api.setHakiriCommitMessageSelection.mockRejectedValue("The config file is locked.");
    renderScreen();
    const select = await loadedSelect();

    await userEvent.selectOptions(select, "sonnet");

    const error = await within(dialog()).findByRole("alert");
    expect(error).toHaveTextContent("Could not save the model.");
    expect(error).toHaveTextContent("The config file is locked.");
    expect(error).toHaveTextContent("The previously saved model is still in effect.");
    expect(select.selectedOptions[0].textContent).toBe("opus");
  });
});

describe("Hakiri settings Test action (R4, A2)", () => {
  it("R4 passes when Hakiri starts and the shown model appears in the returned list, without generating or saving", async () => {
    api.hakiriStatus.mockResolvedValue({ available: true, commitMessageModel: "opus", executablePath: null });
    renderScreen();
    await loadedSelect();

    await userEvent.click(testButton());

    expect(await within(dialog()).findByText(/Test passed: Hakiri started and reported the model/)).toBeInTheDocument();
    expect(api.hakiriModels).toHaveBeenCalledTimes(2);
    expect(api.hakiriGenerateCommitMessage).not.toHaveBeenCalled();
    expect(api.setHakiriCommitMessageSelection).not.toHaveBeenCalled();
  });

  it("R4 passes with no model shown and says Hakiri's default will be used", async () => {
    renderScreen();
    await loadedSelect();

    await userEvent.click(testButton());

    expect(await within(dialog()).findByText(/No specific model is selected/)).toBeInTheDocument();
  });

  it("R4 uses the model currently shown, including a typed change, and does not save it", async () => {
    api.hakiriModels.mockResolvedValue(partial());
    renderScreen();
    const typed = await within(dialog()).findByRole("textbox", { name: "Model identifier for Legacy" });

    await userEvent.type(typed, "sonnet");
    await userEvent.click(testButton());

    expect(await within(dialog()).findByText(/Test passed: Hakiri started and reported the model/)).toBeInTheDocument();
    expect(api.setHakiriCommitMessageSelection).not.toHaveBeenCalled();
  });

  it("R4 fails clearly when Hakiri cannot be started", async () => {
    api.hakiriModels.mockRejectedValue("hakiri was not found");
    renderScreen();
    await loadedTyped();

    await userEvent.click(testButton());

    const alert = await within(dialog()).findByRole("alert");
    expect(alert).toHaveTextContent("Test failed: Hakiri could not be started.");
    expect(alert).toHaveTextContent("hakiri was not found");
  });

  it("R4 fails clearly when the listing is not usable", async () => {
    api.hakiriModels.mockResolvedValue({ listed: false, tools: [] });
    renderScreen();
    await loadedTyped();

    await userEvent.click(testButton());

    const alert = await within(dialog()).findByRole("alert");
    expect(alert).toHaveTextContent("Hakiri could not be started");
    expect(alert).toHaveTextContent("no models available");
    expect(within(dialog()).queryByText(/Test passed/)).toBeNull();
  });

  it("R4 reports no models available when Hakiri returns a usable list with no installed tools", async () => {
    api.hakiriModels.mockResolvedValue(listing({ tools: [tool({ found: false, ready: false, models: [] })] }));
    renderScreen();
    await loadedTyped();

    await userEvent.click(testButton());

    expect(await within(dialog()).findByText(/no installed tools, so there are no models available/)).toBeInTheDocument();
    expect(within(dialog()).queryByText(/Test passed/)).toBeNull();
  });

  it("R4 reports a typed model that no returned list contains instead of silently passing", async () => {
    api.hakiriModels.mockResolvedValue(partial());
    renderScreen();
    const typed = await within(dialog()).findByRole("textbox", { name: "Model identifier for Legacy" });

    await userEvent.type(typed, "ghost-model");
    await userEvent.click(testButton());

    const alert = await within(dialog()).findByRole("alert");
    expect(alert).toHaveTextContent("ghost-model");
    expect(alert).toHaveTextContent("could not be verified");
    expect(within(dialog()).queryByText(/Test passed/)).toBeNull();
  });

  it("R4/A2 pressing Test twice quickly starts at most one further listing", async () => {
    let resolve!: (value: ModelListing) => void;
    api.hakiriModels.mockReturnValue(
      new Promise<ModelListing>((r) => {
        resolve = r;
      }),
    );
    renderScreen();
    await within(dialog()).findByText(/Hakiri is available on this machine/);

    await userEvent.click(testButton());
    const running = within(dialog()).getByRole("button", { name: "Testing." });
    expect(running).toBeDisabled();
    await userEvent.click(running);

    // One listing on open plus exactly one for the running Test.
    expect(api.hakiriModels).toHaveBeenCalledTimes(2);

    resolve(listing());
    expect(await within(dialog()).findByText(/Test passed/)).toBeInTheDocument();
  });

  it("R4/A2 a later failure replaces the earlier success instead of leaving it visible", async () => {
    api.hakiriModels
      .mockResolvedValueOnce(listing())
      .mockResolvedValueOnce(listing())
      .mockRejectedValueOnce("Hakiri stopped responding");
    renderScreen();
    await loadedSelect();

    await userEvent.click(testButton());
    expect(await within(dialog()).findByText(/Test passed/)).toBeInTheDocument();

    await userEvent.click(testButton());
    expect(await within(dialog()).findByText(/Test failed/)).toBeInTheDocument();
    expect(within(dialog()).queryByText(/Test passed/)).toBeNull();
  });
});

describe("Hakiri settings model control (R5)", () => {
  it("R5 when Hakiri is not found the control explains it and offers the typed fallback, not an empty dropdown", async () => {
    api.hakiriStatus.mockResolvedValue({ available: false, commitMessageModel: null, executablePath: null });
    renderScreen();

    expect(await within(dialog()).findByText(/Hakiri was not found on this machine/)).toBeInTheDocument();
    const typed = await loadedTyped();
    expect(typed).toBeInTheDocument();
    expect(within(dialog()).queryByRole("combobox")).toBeNull();
    expect(within(dialog()).getByText(/Hakiri was not found, so its models cannot be listed/)).toBeInTheDocument();
    expect(api.hakiriModels).not.toHaveBeenCalled();
  });

  it("R5 when the model listing fails the control explains why and offers the typed fallback", async () => {
    api.hakiriModels.mockRejectedValue("Hakiri timed out");
    renderScreen();

    const typed = await loadedTyped();
    expect(typed).toBeInTheDocument();
    expect(within(dialog()).queryByRole("combobox")).toBeNull();
    expect(within(dialog()).getByText(/the listing failed or timed out/)).toBeInTheDocument();
  });

  it("R5 only the tool that cannot list models gets the typed identifier while the other stays selectable", async () => {
    api.hakiriModels.mockResolvedValue(partial());
    renderScreen();
    const select = await loadedSelect();

    expect(within(select).getByRole("option", { name: "sonnet" })).toBeInTheDocument();
    expect(within(dialog()).getByRole("textbox", { name: "Model identifier for Legacy" })).toBeInTheDocument();
    expect(within(dialog()).queryByRole("textbox", { name: "Model identifier for Claude" })).toBeNull();
    expect(within(dialog()).queryByRole("textbox", { name: "Commit-message model" })).toBeNull();
  });

  it("R5 a known list is a dropdown with no typed model that could bypass it", async () => {
    renderScreen();
    await loadedSelect();

    expect(within(dialog()).queryByRole("textbox")).toBeNull();
  });

  it("R5 the developer can set a known model from the list without typing", async () => {
    renderScreen();
    const select = await loadedSelect();

    await userEvent.selectOptions(select, "sonnet");

    await waitFor(() => expect(api.setHakiriCommitMessageSelection).toHaveBeenCalledWith(expect.anything(), "sonnet"));
    expect(within(dialog()).queryByRole("textbox")).toBeNull();
  });
});

describe("Hakiri settings model list (R6)", () => {
  it("R6 groups the reported models by tool and saves the chosen one", async () => {
    api.hakiriModels.mockResolvedValue(
      listing({
        tools: [
          tool({ id: "claude", title: "Claude", models: ["opus"] }),
          tool({ id: "gemini", title: "Gemini", models: ["pro", "flash"] }),
        ],
      }),
    );
    renderScreen();
    const select = await loadedSelect();

    expect(within(select).getAllByRole("group").map((group) => group.getAttribute("label"))).toEqual([
      "Claude",
      "Gemini",
    ]);

    await userEvent.selectOptions(select, "pro");
    await waitFor(() => expect(api.setHakiriCommitMessageSelection).toHaveBeenCalledWith(expect.anything(), "pro"));
  });

  it("R6 keeps a saved model that Hakiri no longer reports as a marked option", async () => {
    api.hakiriStatus.mockResolvedValue({ available: true, commitMessageModel: "retired-model", executablePath: null });
    renderScreen();
    const select = await loadedSelect();

    expect(select.selectedOptions[0].textContent).toBe("retired-model (saved; not reported by Hakiri)");
    expect(
      within(select).getByRole("option", { name: /retired-model \(saved; not reported by Hakiri\)/ }),
    ).toBeInTheDocument();
  });

  it("R6 says so when Hakiri reports no installed tools instead of showing an empty dropdown", async () => {
    api.hakiriModels.mockResolvedValue(listing({ tools: [] }));
    renderScreen();

    expect(await within(dialog()).findByText(/Hakiri reported no installed tools/)).toBeInTheDocument();
    expect(await loadedTyped()).toBeInTheDocument();
    expect(within(dialog()).queryByRole("combobox")).toBeNull();
  });

  it("R6 keeps the typed identifier for a tool that cannot list its models and saves it", async () => {
    api.hakiriModels.mockResolvedValue(partial());
    renderScreen();
    await loadedSelect();

    const typed = within(dialog()).getByRole("textbox", { name: "Model identifier for Legacy" });
    await userEvent.type(typed, "legacy-model");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(api.setHakiriCommitMessageSelection).toHaveBeenCalledWith(expect.anything(), "legacy-model"));
  });

  it("R6 shows a tool's full 500-model list without dropping choices and stays usable", async () => {
    const models = Array.from({ length: 500 }, (_, i) => `model-${i + 1}`);
    api.hakiriModels.mockResolvedValue(listing({ tools: [tool({ id: "big", title: "Big", models })] }));
    renderScreen();
    const select = await loadedSelect();

    expect(within(select).getAllByRole("option")).toHaveLength(501);

    await userEvent.selectOptions(select, "model-500");
    await waitFor(() => expect(api.setHakiriCommitMessageSelection).toHaveBeenCalledWith(expect.anything(), "model-500"));
  });

  it("R6 falls back to the typed identifier when the listing times out and explains why", async () => {
    api.hakiriModels.mockRejectedValue("hakiri --models timed out");
    renderScreen();

    expect(await loadedTyped()).toBeInTheDocument();
    expect(within(dialog()).getByText(/the listing failed or timed out/)).toBeInTheDocument();
  });
});

describe("Hakiri settings location (R7)", () => {
  it("R7 shows automatic discovery and saves the path chosen with the file picker", async () => {
    pickExecutable.mockResolvedValue("C:\\Program Files\\Hakiri\\hakiri.exe");
    renderScreen();
    await loadedSelect();

    expect(within(dialog()).getByText("Automatic discovery")).toBeInTheDocument();
    await userEvent.click(within(dialog()).getByRole("button", { name: "Browse" }));

    await waitFor(() =>
      expect(api.setHakiriExecutable).toHaveBeenCalledWith("C:\\Program Files\\Hakiri\\hakiri.exe"),
    );
    expect(
      await within(dialog()).findByText("C:\\Program Files\\Hakiri\\hakiri.exe"),
    ).toBeInTheDocument();
  });

  it("R7 shows a saved location and cancelling the picker leaves it unchanged", async () => {
    api.hakiriStatus.mockResolvedValue({
      available: true,
      commitMessageModel: null,
      executablePath: "C:\\Tools\\hakiri.exe",
    });
    pickExecutable.mockResolvedValue(null);
    renderScreen();
    await loadedSelect();

    expect(within(dialog()).getByText("C:\\Tools\\hakiri.exe")).toBeInTheDocument();
    await userEvent.click(within(dialog()).getByRole("button", { name: "Browse" }));

    await waitFor(() => expect(pickExecutable).toHaveBeenCalledWith("C:\\Tools\\hakiri.exe"));
    expect(api.setHakiriExecutable).not.toHaveBeenCalled();
    expect(within(dialog()).getByText("C:\\Tools\\hakiri.exe")).toBeInTheDocument();
  });

  it("R7 clearing the location saves empty and returns to automatic discovery", async () => {
    api.hakiriStatus.mockResolvedValue({
      available: true,
      commitMessageModel: null,
      executablePath: "C:\\Tools\\hakiri.exe",
    });
    renderScreen();
    await loadedSelect();

    await userEvent.click(within(dialog()).getByRole("button", { name: "Use automatic discovery" }));

    await waitFor(() => expect(api.setHakiriExecutable).toHaveBeenCalledWith(null));
    expect(await within(dialog()).findByText(/automatic discovery for Hakiri/)).toBeInTheDocument();
    expect(within(dialog()).getByText("Automatic discovery")).toBeInTheDocument();
  });

  it("R7 a rejected location save keeps the previous location and shows an error", async () => {
    api.hakiriStatus.mockResolvedValue({
      available: true,
      commitMessageModel: "opus",
      executablePath: "C:\\Old\\hakiri.exe",
    });
    pickExecutable.mockResolvedValue("C:\\New\\hakiri.exe");
    api.setHakiriExecutable.mockRejectedValue("That file does not exist.");
    renderScreen();
    await loadedSelect();

    await userEvent.click(within(dialog()).getByRole("button", { name: "Browse" }));

    const alert = await within(dialog()).findByRole("alert");
    expect(alert).toHaveTextContent("Could not save the Hakiri location.");
    expect(alert).toHaveTextContent("That file does not exist.");
    expect(alert).toHaveTextContent("The previous location is still in effect.");
    expect(within(dialog()).getByText("C:\\Old\\hakiri.exe")).toBeInTheDocument();
  });

  it("R7 accepts a chosen path with spaces and non-English characters", async () => {
    pickExecutable.mockResolvedValue("C:\\Program Files\\Hakíri 日本\\hakiri.exe");
    renderScreen();
    await loadedSelect();

    await userEvent.click(within(dialog()).getByRole("button", { name: "Browse" }));

    await waitFor(() =>
      expect(api.setHakiriExecutable).toHaveBeenCalledWith("C:\\Program Files\\Hakíri 日本\\hakiri.exe"),
    );
    expect(await within(dialog()).findByText("C:\\Program Files\\Hakíri 日本\\hakiri.exe")).toBeInTheDocument();
  });
});

describe("Hakiri settings listing discipline (A2)", () => {
  it("A2 opening the screen reads status once and starts one listing even under StrictMode", async () => {
    render(
      <StrictMode>
        <HakiriSettings onClose={vi.fn()} />
      </StrictMode>,
    );
    await within(dialog()).findByText(/Hakiri is available on this machine/);
    await loadedSelect();

    expect(api.hakiriStatus).toHaveBeenCalledTimes(1);
    expect(api.hakiriModels).toHaveBeenCalledTimes(1);
  });

  it("A2 choosing a model starts no further listing", async () => {
    renderScreen();
    const select = await loadedSelect();

    await userEvent.selectOptions(select, "sonnet");
    await waitFor(() => expect(api.setHakiriCommitMessageSelection).toHaveBeenCalledWith(expect.anything(), "sonnet"));

    expect(api.hakiriModels).toHaveBeenCalledTimes(1);
  });

  it("A2 saving a location re-reads status and starts one replacement listing", async () => {
    pickExecutable.mockResolvedValue("C:\\Tools\\hakiri.exe");
    renderScreen();
    await loadedSelect();
    expect(api.hakiriStatus).toHaveBeenCalledTimes(1);
    expect(api.hakiriModels).toHaveBeenCalledTimes(1);

    await userEvent.click(within(dialog()).getByRole("button", { name: "Browse" }));

    await waitFor(() => expect(api.hakiriStatus).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(api.hakiriModels).toHaveBeenCalledTimes(2));
  });
});

describe("Hakiri settings resolved version (R6, A2)", () => {
  it("A2 shows the resolved executable and the version it reported", async () => {
    api.hakiriStatus.mockResolvedValue({
      available: true,
      commitMessageModel: null,
      commitMessageTool: null,
      executablePath: null,
      resolvedPath: "C:\\Tools\\hakiri.exe",
      version: "0.3.2",
      versionOutdated: false,
      versionNote: null,
    });
    renderScreen();

    expect(await within(dialog()).findByText(/Hakiri in use/)).toBeInTheDocument();
    expect(within(dialog()).getByText("C:\\Tools\\hakiri.exe")).toBeInTheDocument();
    expect(within(dialog()).getByText(/version 0\.3\.2/)).toBeInTheDocument();
    expect(within(dialog()).queryByText(/older than 0\.3\.2/)).toBeNull();
  });

  it("A2 flags a resolved executable older than 0.3.2 with its note", async () => {
    api.hakiriStatus.mockResolvedValue({
      available: true,
      commitMessageModel: null,
      commitMessageTool: null,
      executablePath: null,
      resolvedPath: "C:\\Tools\\hakiri.exe",
      version: "0.3.1",
      versionOutdated: true,
      versionNote: "Hakiri 0.3.1 is older than 0.3.2. Update Hakiri to write commit messages.",
    });
    renderScreen();

    const alert = await within(dialog()).findByRole("alert");
    expect(alert).toHaveTextContent("older than 0.3.2");
    expect(within(dialog()).getByText(/version 0\.3\.1/)).toBeInTheDocument();
  });

  it("A2 reads the version once from the status, not on every render", async () => {
    api.hakiriStatus.mockResolvedValue({
      available: true,
      commitMessageModel: null,
      commitMessageTool: null,
      executablePath: null,
      resolvedPath: "C:\\Tools\\hakiri.exe",
      version: "0.3.2",
      versionOutdated: false,
      versionNote: null,
    });
    renderScreen();
    await within(dialog()).findByText(/version 0\.3\.2/);

    expect(api.hakiriStatus).toHaveBeenCalledTimes(1);
  });
});

describe("Picking the AI tool and model", () => {
  const two = () =>
    listing({
      tools: [
        tool({ id: "claude-code", title: "Claude Code", ready: false, listsModels: false, models: [] }),
        tool({ id: "opencode", title: "opencode", models: ["opencode-go/glm-5.3", "opencode-go/kimi-k3"] }),
        tool({ id: "codex", title: "Codex", found: false, ready: false, models: [], error: null }),
      ],
    });

  beforeEach(() => api.hakiriModels.mockResolvedValue(two()));

  it("saves the tool together with the picked model", async () => {
    renderScreen();
    const select = await loadedSelect();

    await userEvent.selectOptions(select, "opencode-go/kimi-k3");

    await waitFor(() =>
      expect(api.setHakiriCommitMessageSelection).toHaveBeenCalledWith("opencode", "opencode-go/kimi-k3"),
    );
    expect(api.setHakiriCommitMessageModel).not.toHaveBeenCalled();
  });

  it("says which tools are ready and what the others need", async () => {
    renderScreen();
    await loadedSelect();

    const list = within(dialog()).getByRole("list", { name: "AI tools Hakiri found" });
    expect(list).toHaveTextContent("opencode: ready, 2 models");
    expect(list).toHaveTextContent("Claude Code: installed, needs sign-in or setup");
    expect(list).toHaveTextContent("Codex: not installed");
  });

  it("narrows a long model list by typing part of a name, keeping the saved one", async () => {
    api.hakiriStatus.mockResolvedValue({
      available: true,
      commitMessageTool: "opencode",
      commitMessageModel: "opencode-go/glm-5.3",
      executablePath: null,
    });
    renderScreen();
    const select = await loadedSelect();

    await userEvent.type(within(dialog()).getByRole("searchbox", { name: "Filter models" }), "kimi");

    const shown = within(select).getAllByRole("option").map((o) => o.textContent);
    expect(shown).toEqual(["Hakiri default", "opencode-go/glm-5.3", "opencode-go/kimi-k3"]);
    await userEvent.clear(within(dialog()).getByRole("searchbox", { name: "Filter models" }));
    await userEvent.type(within(dialog()).getByRole("searchbox", { name: "Filter models" }), "nothing");
    expect(within(dialog()).getByText("No model matches.")).toBeInTheDocument();
  });

  it("names the tool beside the model in use", async () => {
    api.hakiriStatus.mockResolvedValue({
      available: true,
      commitMessageTool: "opencode",
      commitMessageModel: "opencode-go/glm-5.3",
      executablePath: null,
    });
    renderScreen();

    expect(await within(dialog()).findByText("opencode-go/glm-5.3 (opencode)")).toBeInTheDocument();
  });
});

describe("Hakiri settings: status and model calls as tasks (R6)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    taskRegistry.reset();
  });
  afterEach(() => {
    act(() => taskRegistry.reset());
    vi.useRealTimers();
  });

  it("R6: a slow status check and model listing are listed as tasks and end as done", async () => {
    let answerStatus!: (v: { available: boolean; commitMessageModel: null; executablePath: null }) => void;
    let answerModels!: (v: ModelListing) => void;
    api.hakiriStatus.mockReturnValue(
      new Promise((resolve) => {
        answerStatus = resolve;
      }),
    );
    api.hakiriModels.mockReturnValue(
      new Promise((resolve) => {
        answerModels = resolve;
      }),
    );
    renderScreen();

    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: "Checking Hakiri", state: "running" })]),
    );
    act(() => void vi.advanceTimersByTime(TASK_SHOW_DELAY_MS));
    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: "Checking Hakiri", state: "running", visible: true })]),
    );
    await act(async () => answerStatus({ available: true, commitMessageModel: null, executablePath: null }));
    await waitFor(() =>
      expect(taskRegistry.getSnapshot()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ label: "Checking Hakiri", state: "done" }),
          expect.objectContaining({ label: "Loading Hakiri models", state: "running" }),
        ]),
      ),
    );
    act(() => void vi.advanceTimersByTime(TASK_SHOW_DELAY_MS));
    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "Loading Hakiri models", state: "running", visible: true }),
      ]),
    );
    await act(async () => answerModels(listing()));
    await waitFor(() =>
      expect(taskRegistry.getSnapshot()).toEqual(
        expect.arrayContaining([expect.objectContaining({ label: "Loading Hakiri models", state: "done" })]),
      ),
    );
  });

  it("R6: a listing Hakiri did not return fails the task with the screen's wording", async () => {
    let answerModels!: (v: ModelListing) => void;
    api.hakiriModels.mockReturnValue(
      new Promise((resolve) => {
        answerModels = resolve;
      }),
    );
    renderScreen();
    await waitFor(() => expect(api.hakiriModels).toHaveBeenCalled());
    act(() => void vi.advanceTimersByTime(TASK_SHOW_DELAY_MS));
    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: "Loading Hakiri models", state: "running" })]),
    );

    await act(async () => answerModels({ listed: false, tools: [] }));
    expect(await within(dialog()).findByText(/Hakiri did not return a usable model list/)).toBeInTheDocument();
    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: "Loading Hakiri models",
          state: "failed",
          text: "Hakiri did not return a usable model list.",
        }),
      ]),
    );
  });
});

describe("HakiriSettingsBody (R9)", () => {
  it("R9 renders the same settings content without its own dialog wrapper for the Settings Git tab", async () => {
    render(<HakiriSettingsBody />);
    expect(screen.queryByRole("dialog", { name: "Hakiri settings" })).toBeNull();
    expect(await screen.findByText(/Hakiri is available on this machine/)).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Commit-message model" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Browse" })).toBeInTheDocument();
  });
});
