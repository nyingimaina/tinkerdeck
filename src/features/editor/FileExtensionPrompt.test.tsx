import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { KNOWN_EXTENSIONS } from "../../state/fileKinds";
import { FileExtensionPrompt } from "./FileExtensionPrompt";

const setup = (title = "new 1") => {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  const view = render(<FileExtensionPrompt title={title} onConfirm={onConfirm} onCancel={onCancel} />);
  const input = screen.getByRole("textbox", { name: "File extension" }) as HTMLInputElement;
  return { onConfirm, onCancel, input, unmount: view.unmount };
};

describe("first-save file extension prompt (R10, A1)", () => {
  it("R10: the extension field is the shared Zest textbox", () => {
    const { input } = setup();
    expect(input.tagName).toBe("INPUT");
    expect(input.className).toContain("ZestTextbox-module_textbox__");
  });

  it("A1: offers every known extension from the fileKinds table and saves with a picked one", async () => {
    const { onConfirm, input } = setup("new 2");
    const select = screen.getByRole("combobox", { name: "Known extensions" });
    const optionValues = within(select)
      .getAllByRole("option")
      .map((o) => (o as HTMLOptionElement).value)
      .filter(Boolean);
    expect(optionValues).toEqual(KNOWN_EXTENSIONS);

    await userEvent.selectOptions(select, "md");
    expect(input.value).toBe("md");
    expect(screen.getByText("new 2.md")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith("md");
  });

  it("A1: accepts a valid custom extension typed by the user and normalises it", async () => {
    const { onConfirm, input } = setup();
    await userEvent.type(input, "MyExt");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onConfirm).toHaveBeenCalledWith("myext");
  });

  it("A1: refuses a blank extension with an inline message and saves nothing", async () => {
    const { onConfirm, onCancel } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/extension/i);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("A1: refuses a bare dot, spaces, dots and path separators before any save dialog", async () => {
    const { onConfirm, input } = setup();
    for (const bad of [".", "m d", "a.b", "../md", "a/b", "a\\b"]) {
      await userEvent.clear(input);
      await userEvent.type(input, bad);
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(screen.getByRole("alert"), bad).toBeInTheDocument();
      expect(onConfirm).not.toHaveBeenCalled();
    }
  });

  it("R10: Enter on a valid extension confirms, and cancel or Escape dismisses without saving", async () => {
    const first = setup();
    await userEvent.type(first.input, "txt{Enter}");
    expect(first.onConfirm).toHaveBeenCalledWith("txt");
    expect(first.onCancel).not.toHaveBeenCalled();
  });

  it("R10: Cancel dismisses the prompt and Escape does the same, both without saving", async () => {
    const { onCancel, onConfirm, unmount } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    unmount();

    const escaped = setup();
    await userEvent.keyboard("{Escape}");
    expect(escaped.onCancel).toHaveBeenCalledTimes(1);
    expect(escaped.onConfirm).not.toHaveBeenCalled();
  });
});
