import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HakiriToolModels, ModelListing } from "../../api/tauri";

const { api } = vi.hoisted(() => ({
  api: {
    hakiriStatus: vi.fn(),
    hakiriModels: vi.fn(),
    setHakiriCommitMessageModel: vi.fn(),
    hakiriGenerateCommitMessage: vi.fn(),
  },
}));
vi.mock("../../api/tauri", () => ({ api, errorText: (e: unknown) => (typeof e === "string" ? e : String(e)) }));

import { HakiriSettings } from "./HakiriSettings";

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

const renderScreen = () => render(<HakiriSettings onClose={vi.fn()} />);
const dialog = () => screen.getByRole("dialog", { name: "Hakiri settings" });
const modelInput = () => within(dialog()).getByLabelText("Commit-message model");
const testButton = () => within(dialog()).getByRole("button", { name: "Test" });
const saveButton = () => within(dialog()).getByRole("button", { name: "Save" });

beforeEach(() => {
  api.hakiriStatus.mockReset();
  api.hakiriStatus.mockResolvedValue({ available: true, commitMessageModel: null });
  api.hakiriModels.mockReset();
  api.hakiriModels.mockResolvedValue(listing());
  api.setHakiriCommitMessageModel.mockReset();
  api.setHakiriCommitMessageModel.mockResolvedValue(undefined);
  api.hakiriGenerateCommitMessage.mockReset();
});

describe("Hakiri settings screen (R3)", () => {
  it("R3 shows the saved model and availability immediately, without running a model listing", async () => {
    api.hakiriStatus.mockResolvedValue({ available: true, commitMessageModel: "opus" });
    renderScreen();

    expect(await within(dialog()).findByText(/Hakiri is available on this machine/)).toBeInTheDocument();
    expect(within(dialog()).getByText("opus")).toBeInTheDocument();
    expect(modelInput()).toHaveValue("opus");
    expect(api.hakiriModels).not.toHaveBeenCalled();
  });

  it("R3 opening before any model is saved says no model is chosen, without an error", async () => {
    renderScreen();

    expect(await within(dialog()).findByText(/No model chosen/)).toBeInTheDocument();
    expect(modelInput()).toHaveValue("");
    expect(within(dialog()).queryByRole("alert")).toBeNull();
  });

  it("R3 saves the trimmed model through the existing setting and touches nothing else", async () => {
    api.hakiriStatus.mockResolvedValue({ available: true, commitMessageModel: "opus" });
    renderScreen();
    await waitFor(() => expect(modelInput()).toHaveValue("opus"));

    await userEvent.clear(modelInput());
    await userEvent.type(modelInput(), "  sonnet  ");
    await userEvent.click(saveButton());

    await waitFor(() => expect(api.setHakiriCommitMessageModel).toHaveBeenCalledWith("sonnet"));
    expect(api.setHakiriCommitMessageModel).toHaveBeenCalledTimes(1);
    expect(modelInput()).toHaveValue("sonnet");
    expect(within(dialog()).getByText("sonnet")).toBeInTheDocument();
    expect(await within(dialog()).findByText(/Saved\. Commit messages will use/)).toBeInTheDocument();
    // Saving the model never generates, commits or lists models.
    expect(api.hakiriGenerateCommitMessage).not.toHaveBeenCalled();
    expect(api.hakiriModels).not.toHaveBeenCalled();
  });

  it("R3 clearing the model saves it empty so Hakiri's own default is used", async () => {
    api.hakiriStatus.mockResolvedValue({ available: true, commitMessageModel: "opus" });
    renderScreen();
    await waitFor(() => expect(modelInput()).toHaveValue("opus"));

    await userEvent.clear(modelInput());
    await userEvent.click(saveButton());

    await waitFor(() => expect(api.setHakiriCommitMessageModel).toHaveBeenCalledWith(null));
    expect(await within(dialog()).findByText(/Hakiri will use its own default model/)).toBeInTheDocument();
    expect(within(dialog()).getByText(/No model chosen/)).toBeInTheDocument();
  });

  it("R3 a failed save keeps the previous model in effect and shows an error", async () => {
    api.hakiriStatus.mockResolvedValue({ available: true, commitMessageModel: "opus" });
    api.setHakiriCommitMessageModel.mockRejectedValue("The config file is locked.");
    renderScreen();
    await waitFor(() => expect(modelInput()).toHaveValue("opus"));

    await userEvent.clear(modelInput());
    await userEvent.type(modelInput(), "sonnet");
    await userEvent.click(saveButton());

    const error = await within(dialog()).findByRole("alert");
    expect(error).toHaveTextContent("Could not save the model.");
    expect(error).toHaveTextContent("The config file is locked.");
    expect(error).toHaveTextContent("The previously saved model is still in effect.");
    expect(within(dialog()).getByText("opus")).toBeInTheDocument();
  });
});

describe("Hakiri settings Test action (R4, A2)", () => {
  it("R4 passes when Hakiri starts and the shown model appears in the returned list, without generating or saving", async () => {
    api.hakiriStatus.mockResolvedValue({ available: true, commitMessageModel: "opus" });
    renderScreen();
    await waitFor(() => expect(modelInput()).toHaveValue("opus"));

    await userEvent.click(testButton());

    expect(await within(dialog()).findByText(/Test passed: Hakiri started and reported the model/)).toBeInTheDocument();
    expect(api.hakiriModels).toHaveBeenCalledTimes(1);
    expect(api.hakiriGenerateCommitMessage).not.toHaveBeenCalled();
    expect(api.setHakiriCommitMessageModel).not.toHaveBeenCalled();
  });

  it("R4 passes with no model shown and says Hakiri's default will be used", async () => {
    renderScreen();
    await within(dialog()).findByText(/No model chosen/);

    await userEvent.click(testButton());

    expect(await within(dialog()).findByText(/No specific model is selected/)).toBeInTheDocument();
  });

  it("R4 uses the model currently shown, including an unsaved change, and does not save it", async () => {
    api.hakiriStatus.mockResolvedValue({ available: true, commitMessageModel: "opus" });
    api.hakiriModels.mockResolvedValue(listing({ tools: [tool({ models: ["sonnet"] })] }));
    renderScreen();
    await waitFor(() => expect(modelInput()).toHaveValue("opus"));

    await userEvent.clear(modelInput());
    await userEvent.type(modelInput(), "sonnet");
    await userEvent.click(testButton());

    expect(await within(dialog()).findByText(/Test passed: Hakiri started and reported the model/)).toBeInTheDocument();
    expect(api.setHakiriCommitMessageModel).not.toHaveBeenCalled();
  });

  it("R4 fails clearly when Hakiri cannot be started", async () => {
    api.hakiriModels.mockRejectedValue("hakiri was not found");
    renderScreen();
    await within(dialog()).findByText(/No model chosen/);

    await userEvent.click(testButton());

    const alert = await within(dialog()).findByRole("alert");
    expect(alert).toHaveTextContent("Test failed: Hakiri could not be started.");
    expect(alert).toHaveTextContent("hakiri was not found");
  });

  it("R4 fails clearly when the listing is not usable", async () => {
    api.hakiriModels.mockResolvedValue({ listed: false, tools: [] });
    renderScreen();
    await within(dialog()).findByText(/No model chosen/);

    await userEvent.click(testButton());

    const alert = await within(dialog()).findByRole("alert");
    expect(alert).toHaveTextContent("Hakiri could not be started");
    expect(alert).toHaveTextContent("no models available");
    expect(within(dialog()).queryByText(/Test passed/)).toBeNull();
  });

  it("R4 reports no models available when Hakiri returns a usable list with no installed tools", async () => {
    api.hakiriModels.mockResolvedValue(listing({ tools: [tool({ found: false, ready: false, models: [] })] }));
    renderScreen();
    await within(dialog()).findByText(/No model chosen/);

    await userEvent.click(testButton());

    expect(await within(dialog()).findByText(/no installed tools, so there are no models available/)).toBeInTheDocument();
    expect(within(dialog()).queryByText(/Test passed/)).toBeNull();
  });

  it("R4 reports a typed model that no returned list contains instead of silently passing", async () => {
    api.hakiriStatus.mockResolvedValue({ available: true, commitMessageModel: "opus" });
    api.hakiriModels.mockResolvedValue(listing({ tools: [tool({ models: ["opus", "sonnet"] })] }));
    renderScreen();
    await waitFor(() => expect(modelInput()).toHaveValue("opus"));

    await userEvent.clear(modelInput());
    await userEvent.type(modelInput(), "ghost-model");
    await userEvent.click(testButton());

    const alert = await within(dialog()).findByRole("alert");
    expect(alert).toHaveTextContent("ghost-model");
    expect(alert).toHaveTextContent("could not be verified");
    expect(within(dialog()).queryByText(/Test passed/)).toBeNull();
  });

  it("R4/A2 pressing Test twice quickly starts at most one listing", async () => {
    let resolve!: (value: ModelListing) => void;
    api.hakiriModels.mockReturnValue(
      new Promise<ModelListing>((r) => {
        resolve = r;
      }),
    );
    renderScreen();
    await within(dialog()).findByText(/No model chosen/);

    await userEvent.click(testButton());
    const running = within(dialog()).getByRole("button", { name: "Testing…" });
    expect(running).toBeDisabled();
    await userEvent.click(running);

    expect(api.hakiriModels).toHaveBeenCalledTimes(1);

    resolve(listing());
    expect(await within(dialog()).findByText(/Test passed/)).toBeInTheDocument();
  });

  it("R4/A2 a later failure replaces the earlier success instead of leaving it visible", async () => {
    api.hakiriModels
      .mockResolvedValueOnce(listing())
      .mockRejectedValueOnce("Hakiri stopped responding");
    renderScreen();
    await within(dialog()).findByText(/No model chosen/);

    await userEvent.click(testButton());
    expect(await within(dialog()).findByText(/Test passed/)).toBeInTheDocument();

    await userEvent.click(testButton());
    expect(await within(dialog()).findByText(/Test failed/)).toBeInTheDocument();
    expect(within(dialog()).queryByText(/Test passed/)).toBeNull();
  });
});
