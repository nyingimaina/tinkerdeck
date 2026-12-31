import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MAX_NAME, type TerminalDef } from "../../state/model";
import { NEW_TAB_KINDS, NewTabChooser, chooserTerminal } from "./NewTabChooser";

const shell = (id: string, name: string, path = `C:\\${id}`) => ({ id, name, path });

const setup = (shells = [shell("powershell.exe", "Windows PowerShell"), shell("cmd.exe", "Command Prompt")]) => {
  const onChoose = vi.fn();
  const onClose = vi.fn();
  render(<NewTabChooser shells={shells} onChoose={onChoose} onClose={onClose} />);
  return { onChoose, onClose };
};

describe("NewTabChooser options (R8, R9)", () => {
  it("R8: the non-blocking chooser lists Terminal, Editor, Console, Browser and Git in a side pane", () => {
    setup();
    expect(screen.getByRole("button", { name: "Close new tab" })).toBeInTheDocument();
    const group = screen.getByRole("group", { name: "New tab options" });
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual(
      NEW_TAB_KINDS.map((k) => k.label),
    );
    expect(NEW_TAB_KINDS.map((k) => k.label)).toEqual(["Terminal", "Editor", "Console", "Browser", "Git"]);
  });

  it("R9: the tab kinds, installed shell choices and Cancel are the shared Zest button", async () => {
    setup();
    for (const { label } of NEW_TAB_KINDS) {
      const button = screen.getByRole("button", { name: label });
      expect(button.tagName).toBe("BUTTON");
      expect(button.className).toContain("ZestButton-module_button__");
    }
    await userEvent.click(screen.getByRole("button", { name: "Terminal" }));
    for (const name of ["Windows PowerShell", "Command Prompt", "Cancel"]) {
      const button = screen.getByRole("button", { name });
      expect(button.tagName).toBe("BUTTON");
      expect(button.className).toContain("ZestButton-module_button__");
    }
  });

  it("R9: choosing Editor, Console, Browser or Git reports that choice directly", async () => {
    for (const kind of ["editor", "console", "browser", "git"] as const) {
      const onChoose = vi.fn();
      const { unmount } = render(
        <NewTabChooser shells={[shell("powershell.exe", "Windows PowerShell")]} onChoose={onChoose} onClose={vi.fn()} />,
      );
      const label = NEW_TAB_KINDS.find((k) => k.kind === kind)?.label ?? kind;
      await userEvent.click(screen.getByRole("button", { name: label }));
      expect(onChoose).toHaveBeenCalledWith(kind);
      unmount();
    }
  });
});

describe("NewTabChooser code checks (R1)", () => {
  it("R1: offers Quality apart from the tab kinds and reports that choice", async () => {
    const { onChoose } = setup();
    const checks = screen.getByRole("group", { name: "Code checks" });
    await userEvent.click(within(checks).getByRole("button", { name: "Quality" }));
    expect(onChoose).toHaveBeenCalledWith("quality");
  });
});

describe("NewTabChooser terminal kind picker (R9, A3)", () => {
  it("R9: choosing Terminal asks which installed shell to open and opens nothing until one is picked", async () => {
    const { onChoose } = setup();

    await userEvent.click(screen.getByRole("button", { name: "Terminal" }));
    expect(onChoose).not.toHaveBeenCalled();

    const shells = screen.getByRole("group", { name: "Installed shells" });
    expect(within(shells).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Windows PowerShell",
      "Command Prompt",
    ]);
    expect(screen.getByText("Which kind of terminal should open?")).toBeInTheDocument();

    await userEvent.click(within(shells).getByRole("button", { name: "Command Prompt" }));
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith("terminal", "cmd.exe");
  });

  it("R9: when only one shell is installed it is still presented as the choice rather than opening silently", async () => {
    const { onChoose } = setup([shell("pwsh.exe", "PowerShell 7")]);
    await userEvent.click(screen.getByRole("button", { name: "Terminal" }));
    expect(onChoose).not.toHaveBeenCalled();
    const shells = screen.getByRole("group", { name: "Installed shells" });
    expect(within(shells).getAllByRole("button").map((b) => b.textContent)).toEqual(["PowerShell 7"]);

    await userEvent.click(within(shells).getByRole("button", { name: "PowerShell 7" }));
    expect(onChoose).toHaveBeenCalledWith("terminal", "pwsh.exe");
  });

  it("R9: cancelling the shell picker opens no terminal and leaves selection unchanged", async () => {
    const { onChoose, onClose } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Terminal" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onChoose).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("R9: dismissing the shell picker with Escape or Close opens no terminal", async () => {
    const { onChoose, onClose } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Terminal" }));
    await userEvent.keyboard("{Escape}");
    expect(onChoose).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Close new tab" }));
    expect(onChoose).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("R9: with no installed shells the picker says so and offers no terminal to open", async () => {
    const { onChoose } = setup([]);
    await userEvent.click(screen.getByRole("button", { name: "Terminal" }));
    expect(screen.getByRole("status")).toHaveTextContent(/No installed shells/);
    expect(screen.queryByRole("group", { name: "Installed shells" })).toBeNull();
    expect(screen.queryByRole("button", { name: /PowerShell|Prompt/ })).toBeNull();
    expect(onChoose).not.toHaveBeenCalled();
  });

  it("A3: a terminal for a chosen shell has a valid unique name, workspace-root cwd, empty command and that shell", () => {
    const existing: TerminalDef[] = [
      { id: "t1", name: "Windows PowerShell", cwd: ".", command: "", env: {}, executable: true },
    ];
    const terminal = chooserTerminal(shell("powershell.exe", "Windows PowerShell"), existing);

    expect(terminal.id).toBeTruthy();
    expect(terminal.id).not.toBe("t1");
    expect(terminal.name).toBe("Windows PowerShell 2");
    expect(terminal.name.length).toBeLessThanOrEqual(MAX_NAME);
    expect(terminal.cwd).toBe(".");
    expect(terminal.command).toBe("");
    expect(terminal.shell).toBe("powershell.exe");
    expect(terminal.executable).toBe(true);
    expect(existing.map((t) => t.name)).toEqual(["Windows PowerShell"]);
  });

  it("A3: a long shell name is cut to the 40-character limit and repeats stay unique without exceeding it", () => {
    const long = shell("long.exe", "x".repeat(60));
    const first = chooserTerminal(long, []);
    expect(first.name.length).toBe(MAX_NAME);
    const second = chooserTerminal(long, [first]);
    expect(second.name).not.toBe(first.name);
    expect(second.name.length).toBeLessThanOrEqual(MAX_NAME);
    expect(second.name.length).toBeGreaterThan(0);
    expect(second.name.trim().toLowerCase()).toContain("2");
  });

  it("A3: an unnamed shell falls back to a valid non-empty unique name", () => {
    const t = chooserTerminal({ id: "shell.exe", name: "   " }, []);
    expect(t.name).toBe("shell.exe");
    expect(t.name.length).toBeLessThanOrEqual(MAX_NAME);
    const blank = chooserTerminal({ id: "  ", name: "  " }, []);
    expect(blank.name).toBe("Terminal");
  });

  it("A3: the saved terminal keeps the chosen shell and workspace-root cwd through a JSON reload", () => {
    const created = chooserTerminal(shell("git-bash.exe", "Git Bash"), []);
    const saved = JSON.parse(
      JSON.stringify({ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [created] }),
    ) as { terminals: TerminalDef[] };
    expect(saved.terminals).toHaveLength(1);
    expect(saved.terminals[0].name).toBe(created.name);
    expect(saved.terminals[0].shell).toBe("git-bash.exe");
    expect(saved.terminals[0].cwd).toBe(".");
    expect(saved.terminals[0].id).toBe(created.id);
  });
});
