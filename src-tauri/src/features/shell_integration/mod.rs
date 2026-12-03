//! Per-shell completion hooks for interactive Consoles (R6, A1).
//!
//! A Console is an interactive shell with an empty command. Only those launches are touched: the
//! hook tells the shell to write OSC 633 (PowerShell/pwsh) or OSC 133 (Git Bash/WSL bash) marks
//! around each command, which the window turns into a completion report. A non-interactive app
//! command, cmd.exe, and any shell that cannot emit marks keep their launch exactly as it was.

use crate::shells::{self, Spec};

/// The OSC kind PowerShell and pwsh use for shell integration.
pub const POWERSHELL_OSC: u16 = 633;
/// The OSC kind bash uses for shell integration.
pub const BASH_OSC: u16 = 133;

/// Bash runs this before every prompt; the previous command's exit status is `$?`.
/// It marks the end of a command and the start of the next prompt.
pub const BASH_PROMPT_COMMAND: &str = r#"printf '\033]133;D;%s\a\033]133;A\a' "$?""#;
/// Bash expands `PS0` like a prompt (it is displayed, not executed) before running a command, so
/// the marks must be raw prompt escapes, not a literal `printf` command. A `printf` invocation
/// there would be shown verbatim and corrupt the Console; `\033`/`\a` are decoded to ESC/BEL.
pub const BASH_PS0: &str = r#"\033]133;B\a\033]133;C\a"#;

/// A PowerShell prompt/Enter hook that emits OSC 633 marks. It is wrapped in `try`/`catch` so a
/// host without PSReadLine still opens a usable Console, just without a verdict.
///
/// `$?` is captured on the very first line: any assignment (including `$__tdCode = ...`) resets
/// `$?` to `$true`, so reading it afterwards would describe the hook, not the finished command.
///
/// `$LASTEXITCODE` is the only code the shell actually supplies, and only native commands set it.
/// The hook clears it at the end of each prompt, so a non-null value at the next prompt belongs to
/// the command that just ran. A cmdlet leaves it null and therefore gets an OSC 633;D with no code:
/// the Console shows the command completed without inventing a success or failure verdict. The
/// user's own prompt is captured before it is wrapped and is rendered unchanged afterwards.
pub const POWERSHELL_HOOK: &str = r#"
try {
  $global:__tdOriginalPrompt = $function:prompt
  function global:prompt {
    $__tdOk = $?
    $__tdCode = $global:LASTEXITCODE
    $__tdHasCode = ($null -ne $__tdCode) -and (($__tdOk) -or ($__tdCode -ne 0))
    if ($__tdHasCode) {
      [Console]::Write("$([char]27)]633;D;$__tdCode$([char]7)")
    } else {
      [Console]::Write("$([char]27)]633;D$([char]7)")
    }
    [Console]::Write("$([char]27)]633;A$([char]7)")
    if ($global:__tdOriginalPrompt) {
      & $global:__tdOriginalPrompt
    } else {
      "PS $($ExecutionContext.SessionState.Path.CurrentLocation)> "
    }
    $global:LASTEXITCODE = $null
  }
  Set-PSReadLineKeyHandler -Key Enter -ScriptBlock {
    [Console]::Write("$([char]27)]633;B$([char]7)")
    [Microsoft.PowerShell.PSConsoleReadLine]::AcceptLine()
    [Console]::Write("$([char]27)]633;C$([char]7)")
  }
} catch { }
"#;

/// True when a Console in this shell gets completion marks.
pub fn hooks_supported(shell: &str) -> bool {
    matches!(
        shell,
        shells::POWERSHELL | shells::PWSH | shells::GITBASH | shells::WSL
    )
}

fn set_env(spec: &mut Spec, key: &str, value: &str) {
    match spec.env.iter_mut().find(|(k, _)| k == key) {
        Some((_, v)) => *v = value.to_string(),
        None => spec.env.push((key.to_string(), value.to_string())),
    }
}

fn with_powershell_hook(mut spec: Spec) -> Spec {
    spec.args.push("-NoExit".into());
    spec.args.push("-Command".into());
    spec.args.push(POWERSHELL_HOOK.trim().to_string());
    spec
}

fn with_bash_env(mut spec: Spec) -> Spec {
    set_env(&mut spec, "PROMPT_COMMAND", BASH_PROMPT_COMMAND);
    set_env(&mut spec, "PS0", BASH_PS0);
    spec
}

/// WSLENV controls which Windows variables pass into the distro. Keep whatever the user already
/// forwards, and add the two hooks once. Only bash reads them; a distro without bash shows no
/// verdict, which is out of scope (R6/R11 edge case).
fn wsl_env_value() -> String {
    let existing = std::env::var("WSLENV").unwrap_or_default();
    let mut parts: Vec<&str> = existing
        .split(':')
        .filter(|p| !p.is_empty() && *p != "PROMPT_COMMAND" && *p != "PS0")
        .collect();
    parts.push("PROMPT_COMMAND");
    parts.push("PS0");
    parts.join(":")
}

fn with_wsl_env(mut spec: Spec) -> Spec {
    // A WSL Console starts bash explicitly so the OSC 133 hooks below actually load (R11). The
    // existing `--cd <path>` stays first, so the working directory is unchanged; `--login` keeps
    // the distro's login behaviour and `-i` keeps it interactive. A distro that has no bash still
    // fails to start with its own message rather than being silently switched to another shell.
    spec.args.extend(
        ["-e", "bash", "--login", "-i"]
            .into_iter()
            .map(String::from),
    );
    set_env(&mut spec, "PROMPT_COMMAND", BASH_PROMPT_COMMAND);
    set_env(&mut spec, "PS0", BASH_PS0);
    let forwarded = wsl_env_value();
    set_env(&mut spec, "WSLENV", &forwarded);
    spec
}

/// Add completion hooks to an interactive Console launch (R6, A1).
///
/// `command` is the terminal's configured command: only an empty one is an interactive Console.
/// Everything else, including cmd.exe, is returned unchanged so existing launches do not move.
pub fn augment(spec: Spec, shell: &str, command: &str) -> Spec {
    if !command.trim().is_empty() {
        return spec;
    }
    match shell {
        shells::POWERSHELL | shells::PWSH => with_powershell_hook(spec),
        shells::GITBASH => with_bash_env(spec),
        shells::WSL => with_wsl_env(spec),
        _ => spec,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    fn cwd() -> &'static Path {
        Path::new("E:\\code\\Qonsol\\frontend")
    }

    #[test]
    fn r6_powershell_interactive_console_gets_osc_633() {
        let s = augment(
            shells::spec(shells::POWERSHELL, "p", "", cwd()),
            shells::POWERSHELL,
            "",
        );
        assert_eq!(&s.args[..3], ["-NoLogo", "-NoExit", "-Command"]);
        assert!(s.args[3].contains("633"));
        assert!(s.args[3].contains("prompt"));
    }

    #[test]
    fn r6_bash_interactive_console_gets_osc_133_env_hooks() {
        let s = augment(
            shells::spec(shells::GITBASH, "b", "", cwd()),
            shells::GITBASH,
            "",
        );
        assert!(s
            .env
            .contains(&("PROMPT_COMMAND".into(), BASH_PROMPT_COMMAND.into())));
        assert!(s.env.contains(&("PS0".into(), BASH_PS0.into())));
        assert!(BASH_PROMPT_COMMAND.contains("133;D"));
    }

    #[test]
    fn r6_cmd_and_commands_are_not_changed() {
        let cmd = shells::spec(shells::CMD, "c", "", cwd());
        assert_eq!(augment(cmd.clone(), shells::CMD, ""), cmd);

        let command = shells::spec(shells::POWERSHELL, "p", "npm test", cwd());
        assert_eq!(
            augment(command.clone(), shells::POWERSHELL, "npm test"),
            command
        );
    }
}
