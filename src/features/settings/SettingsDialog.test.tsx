// @ts-expect-error -- Node's fs is available to the test runner; the window build ships no Node types.
import { readFileSync } from "node:fs";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BUILTIN_THEMES } from "../../themes/builtin";
import type { Theme } from "../../themes/types";
import type { SettingsDialogProps } from "./SettingsDialog";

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

import { SettingsDialog } from "./SettingsDialog";

const night: Theme = { ...BUILTIN_THEMES[0], id: "vsc-night", name: "Night Owl", source: "vscode" };

const props = (over: Partial<SettingsDialogProps> = {}): SettingsDialogProps => ({
  initialTab: "appearance",
  onClose: vi.fn(),
  shell: "powershell.exe",
  shells: [
    { id: "powershell.exe", name: "Windows PowerShell", path: "a" },
    { id: "pwsh.exe", name: "PowerShell 7", path: "b" },
  ],
  onShellChange: vi.fn(),
  themeKind: "dark",
  onToggleTheme: vi.fn(),
  themes: [...BUILTIN_THEMES, night],
  activeThemeId: "tinkerdeck-dark",
  onSelectTheme: vi.fn(),
  onRemoveTheme: vi.fn(),
  onImportTheme: vi.fn(async () => null),
  onFindThemes: vi.fn(),
  workspaceSwitchAnimation: true,
  tabSwitchAnimation: true,
  onWorkspaceSwitchAnimation: vi.fn(),
  onTabSwitchAnimation: vi.fn(),
  resourceReadout: true,
  onResourceReadout: vi.fn(),
  version: "3.4.0",
  autoCheck: true,
  phase: "idle",
  upToDate: false,
  available: null,
  updateError: null,
  onAutoCheck: vi.fn(),
  onCheckNow: vi.fn(),
  ...over,
});

const renderDialog = (over: Partial<SettingsDialogProps> = {}) => {
  const p = props(over);
  render(<SettingsDialog {...p} />);
  return { p, dialog: screen.getByRole("dialog", { name: "Settings" }) };
};

const tab = (name: string) => screen.getByRole("tab", { name });

beforeEach(() => {
  api.hakiriStatus.mockReset();
  api.hakiriStatus.mockResolvedValue({ available: true, commitMessageModel: null, executablePath: null });
  api.hakiriModels.mockReset();
  api.hakiriModels.mockResolvedValue({
    listed: true,
    tools: [{ id: "claude", title: "Claude", found: true, ready: true, listsModels: true, models: ["opus"], error: null }],
  });
  api.setHakiriCommitMessageSelection.mockReset();
  api.setHakiriCommitMessageSelection.mockResolvedValue(undefined);
  api.setHakiriExecutable.mockReset();
  api.setHakiriExecutable.mockResolvedValue(undefined);
  pickExecutable.mockReset();
  pickExecutable.mockResolvedValue(null);
});

describe("SettingsDialog (R8, R9, A3)", () => {
  it("R9: is a Settings dialog with Appearance, Motion, Git and Updates tabs built with zest tabs", async () => {
    const { dialog } = renderDialog();
    expect(within(dialog).getByRole("tablist")).toBeInTheDocument();
    expect(within(dialog).getAllByRole("tab").map((t) => t.textContent)).toEqual([
      "Appearance",
      "Motion",
      "Git",
      "Updates",
    ]);
    expect(tab("Appearance")).toHaveAttribute("aria-selected", "true");
    expect(within(dialog).getByRole("tabpanel", { name: "Appearance" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("tabpanel", { name: "Motion" })).toBeNull();

    await userEvent.click(tab("Motion"));
    expect(within(dialog).getByRole("tabpanel", { name: "Motion" })).toBeInTheDocument();
    await userEvent.click(tab("Updates"));
    expect(within(dialog).getByRole("tabpanel", { name: "Updates" })).toBeInTheDocument();
  });

  it("A3: panels mount on first visit only, so Hakiri loads once and typed values survive tab switches", async () => {
    const { dialog } = renderDialog();
    expect(api.hakiriStatus).not.toHaveBeenCalled();

    await userEvent.click(tab("Git"));
    expect(await within(dialog).findByText(/No model chosen/)).toBeInTheDocument();
    await waitFor(() => expect(api.hakiriStatus).toHaveBeenCalledTimes(1));
    expect(api.hakiriModels).toHaveBeenCalledTimes(1);

    const input = await within(dialog).findByLabelText("Filter models") as HTMLInputElement;
    await userEvent.type(input, "my-model");
    expect(input).toHaveValue("my-model");

    await userEvent.click(tab("Appearance"));
    expect(within(dialog).queryByRole("tabpanel", { name: "Git" })).toBeNull();
    expect(api.hakiriStatus).toHaveBeenCalledTimes(1);
    await userEvent.click(tab("Git"));
    expect(within(dialog).getByDisplayValue("my-model")).toBeInTheDocument();
    expect(api.hakiriStatus).toHaveBeenCalledTimes(1);
    expect(api.hakiriModels).toHaveBeenCalledTimes(1);
  });

  it("R9: initialTab Git opens directly on the Git tab without mounting Appearance", async () => {
    const { dialog } = renderDialog({ initialTab: "git" });
    expect(tab("Git")).toHaveAttribute("aria-selected", "true");
    expect(within(dialog).getByRole("tabpanel", { name: "Git" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("tabpanel", { name: "Appearance" })).toBeNull();
    expect(await within(dialog).findByText(/Hakiri is available/)).toBeInTheDocument();
  });

  it("R9: Appearance offers shell selection, inline theme select/remove/find/import and the light/dark toggle", async () => {
    const { p, dialog } = renderDialog({ shell: "wsl.exe" });
    const shell = within(dialog).getByLabelText("Shell") as HTMLSelectElement;
    expect(within(shell).getByRole("option", { name: "wsl.exe (not found)" })).toBeInTheDocument();
    await userEvent.selectOptions(shell, "pwsh.exe");
    expect(p.onShellChange).toHaveBeenCalledWith("pwsh.exe");

    await userEvent.click(within(dialog).getByRole("radio", { name: /Night Owl/ }));
    expect(p.onSelectTheme).toHaveBeenCalledWith("vsc-night");
    expect(within(dialog).queryByRole("button", { name: "Remove Tinkerdeck Dark" })).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove Night Owl" }));
    expect(p.onRemoveTheme).toHaveBeenCalledWith("vsc-night");
    await userEvent.click(within(dialog).getByRole("button", { name: "Find more themes…" }));
    expect(p.onFindThemes).toHaveBeenCalledTimes(1);
    await userEvent.upload(
      within(dialog).getByLabelText("Import a VS Code theme file"),
      new File(["{}"], "mine.json"),
    );
    await waitFor(() => expect(p.onImportTheme).toHaveBeenCalledWith("{}", "mine.json"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Toggle theme" }));
    expect(p.onToggleTheme).toHaveBeenCalledTimes(1);
  });

  it("R8/R9: Motion shows both toggles independently and reflects the values passed in", async () => {
    const { p, dialog } = renderDialog({ workspaceSwitchAnimation: true, tabSwitchAnimation: false });
    await userEvent.click(tab("Motion"));
    const workspace = within(dialog).getByRole("checkbox", { name: "Workspace switch animation" });
    const tabs = within(dialog).getByRole("checkbox", { name: "Tab switch animation" });
    expect(workspace).toBeChecked();
    expect(tabs).not.toBeChecked();
    await userEvent.click(workspace);
    expect(p.onWorkspaceSwitchAnimation).toHaveBeenCalledWith(false);
    expect(p.onTabSwitchAnimation).not.toHaveBeenCalled();
    await userEvent.click(tabs);
    expect(p.onTabSwitchAnimation).toHaveBeenCalledWith(true);
  });

  it("R7: Motion offers the resource readout checkbox with a short hint and reflects the saved choice", async () => {
    const { p, dialog } = renderDialog({ resourceReadout: true });
    await userEvent.click(tab("Motion"));
    const readout = within(dialog).getByRole("checkbox", { name: "Resource usage readout" });
    expect(readout).toBeChecked();
    expect(readout).toHaveAccessibleName();
    expect(
      within(dialog).getByText(/Shows Tinkerdeck's CPU and memory usage in the footer/),
    ).toBeInTheDocument();
    await userEvent.click(readout);
    expect(p.onResourceReadout).toHaveBeenCalledWith(false);
    expect(p.onWorkspaceSwitchAnimation).not.toHaveBeenCalled();
    expect(p.onTabSwitchAnimation).not.toHaveBeenCalled();
  });

  it("R7: the resource readout checkbox shows unchecked when the saved preference is off", async () => {
    const { dialog } = renderDialog({ resourceReadout: false });
    await userEvent.click(tab("Motion"));
    expect(
      within(dialog).getByRole("checkbox", { name: "Resource usage readout" }),
    ).not.toBeChecked();
  });

  it("R9: Updates shows version, auto-check, Check now and a status or error", async () => {
    const { p, dialog } = renderDialog({ initialTab: "updates", autoCheck: false, available: "1.3.0" });
    expect(within(dialog).getByText("Version 3.4.0")).toBeInTheDocument();
    const auto = within(dialog).getByLabelText(/Check for updates automatically/);
    expect(auto).not.toBeChecked();
    await userEvent.click(auto);
    expect(p.onAutoCheck).toHaveBeenCalledWith(true);
    expect(within(dialog).getByText("Version 1.3.0 is available.")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Check now" }));
    expect(p.onCheckNow).toHaveBeenCalledTimes(1);
  });

  it("R9: the light/dark toggle uses the shared ZestButton component", () => {
    renderDialog();
    expect(screen.getByRole("button", { name: "Toggle theme" }).className).toContain("ZestButton-module_button__");
  });

  it("R9: closes from the Close action", async () => {
    const { p, dialog } = renderDialog();
    await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(p.onClose).toHaveBeenCalledTimes(1);
  });

  it("R9: every control has an accessible name and the panels stay usable at the minimum window width", async () => {
    const { dialog } = renderDialog();
    const shell = within(dialog).getByLabelText("Shell");
    expect(shell).toHaveAccessibleName();
    expect(within(dialog).getByRole("radiogroup", { name: "Colour theme" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Toggle theme" })).toHaveAccessibleName();
    await userEvent.click(tab("Motion"));
    expect(within(dialog).getByRole("checkbox", { name: "Workspace switch animation" })).toHaveAccessibleName();
    expect(within(dialog).getByRole("checkbox", { name: "Tab switch animation" })).toHaveAccessibleName();
    // Keyboard reaches the tabs and controls natively; tab buttons have tabIndex 0/-1 per zest tabs.
    expect(tab("Motion")).toHaveAttribute("tabindex", "0");
    expect(tab("Appearance")).toHaveAttribute("tabindex", "-1");

    const css = readFileSync("src/features/settings/SettingsDialog.module.css", "utf8") as string;
    expect(css).toMatch(/\.settings\s*\{[^}]*min-width:\s*0/s);
    expect(css).toMatch(/\.panels\s*\{[^}]*min-width:\s*0/s);
    expect(css).toMatch(/\.panels\s*\{[^}]*overflow-y:\s*auto/s);
    expect(css).toMatch(/\.panels\s*\{[^}]*overflow-x:\s*hidden/s);
    expect(css).toMatch(/\.panel\s*\{[^}]*min-width:\s*0/s);
  });
});
