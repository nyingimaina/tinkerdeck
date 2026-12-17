import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BUILTIN_THEMES } from "../../themes/builtin";
import type { Theme } from "../../themes/types";
import { ThemePickerPanel } from "./ThemePicker";

const night: Theme = { ...BUILTIN_THEMES[0], id: "vsc-night", name: "Night Owl", source: "vscode" };

function setup(over: Partial<Parameters<typeof ThemePickerPanel>[0]> = {}) {
  const p = {
    themes: [...BUILTIN_THEMES, night],
    activeId: "tinkerdeck-dark",
    onSelect: vi.fn(),
    onRemove: vi.fn(),
    onImportText: vi.fn(async () => null as string | null),
    onFind: vi.fn(),
    ...over,
  };
  render(<ThemePickerPanel {...p} />);
  return p;
}

describe("ThemePickerPanel (R9)", () => {
  it("R9: lists built-in and imported themes as radios with the active one marked", () => {
    setup();
    const group = screen.getByRole("radiogroup", { name: "Colour theme" });
    const radios = within(group).getAllByRole("radio");
    expect(radios).toHaveLength(BUILTIN_THEMES.length + 1);
    expect(within(group).getByRole("radio", { name: /Tinkerdeck Dark/ })).toHaveAttribute("aria-checked", "true");
    expect(within(group).getByRole("radio", { name: /Night Owl/ })).toHaveAttribute("aria-checked", "false");
    expect(within(group).getByText("Imported")).toBeInTheDocument();
  });

  it("R9: selecting a theme calls onSelect and only imported themes can be removed", async () => {
    const p = setup();
    await userEvent.click(screen.getByRole("radio", { name: /Night Owl/ }));
    expect(p.onSelect).toHaveBeenCalledWith("vsc-night");
    expect(screen.queryByRole("button", { name: "Remove Tinkerdeck Dark" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Remove Night Owl" }));
    expect(p.onRemove).toHaveBeenCalledWith("vsc-night");
  });

  it("R9: theme choices, remove and action controls use the shared ZestButton component", () => {
    setup();
    expect(screen.getByRole("radio", { name: /Night Owl/ }).className).toContain("ZestButton-module_button__");
    expect(screen.getByRole("button", { name: "Remove Night Owl" }).className).toContain("ZestButton-module_button__");
    expect(screen.getByRole("button", { name: "Find more themes…" }).className).toContain("ZestButton-module_button__");
    expect(screen.getByRole("button", { name: "Import a VS Code theme file…" }).className).toContain(
      "ZestButton-module_button__",
    );
  });

  it("R9: offers find, import and a labelled file input, and reports an import error inline", async () => {
    const p = setup({ onImportText: vi.fn(async () => "That file is not valid JSON.") });
    await userEvent.click(screen.getByRole("button", { name: "Find more themes…" }));
    expect(p.onFind).toHaveBeenCalledTimes(1);

    const input = screen.getByLabelText("Import a VS Code theme file") as HTMLInputElement;
    expect(input).toHaveAttribute("type", "file");
    expect(input.accept).toContain(".json");
    await userEvent.upload(input, new File(['{"colors":{}}'], "mine-color-theme.json", { type: "application/json" }));
    await waitFor(() => expect(p.onImportText).toHaveBeenCalledWith('{"colors":{}}', "mine-color-theme.json"));
    expect(await screen.findByRole("alert")).toHaveTextContent("not valid JSON");
  });

  it("R9: a successful import clears the error and reports a file read failure", async () => {
    const p = setup({ onImportText: vi.fn(async () => null) });
    await userEvent.upload(screen.getByLabelText("Import a VS Code theme file"), new File(["{}"], "ok.json"));
    await waitFor(() => expect(p.onImportText).toHaveBeenCalledWith("{}", "ok.json"));
    expect(screen.queryByRole("alert")).toBeNull();

    const original = globalThis.FileReader;
    class FailingReader {
      onload: (() => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      readAsText() {
        this.onerror?.(new Error("read failed"));
      }
    }
    (globalThis as unknown as { FileReader: typeof FileReader }).FileReader = FailingReader as unknown as typeof FileReader;
    try {
      await userEvent.upload(screen.getByLabelText("Import a VS Code theme file"), new File(["x"], "bad.json"));
      expect(await screen.findByRole("alert")).toHaveTextContent("could not be read");
    } finally {
      (globalThis as unknown as { FileReader: typeof FileReader }).FileReader = original;
    }
  });
});
