//! R6/A1: per-shell completion hooks are added only to interactive Consoles, never to an
//! app-started command or cmd.exe.

use std::path::Path;
use std::time::{Duration, Instant};
use tinkerdeck_lib::features::shell_integration::{
    augment, hooks_supported, BASH_PROMPT_COMMAND, BASH_PS0, POWERSHELL_HOOK,
};
use tinkerdeck_lib::model::TerminalDef;
use tinkerdeck_lib::runtime::Runtime;
use tinkerdeck_lib::shells::{self, Spec};
use tinkerdeck_lib::state::TermState;

fn cwd() -> &'static Path {
    Path::new("E:\\code\\Qonsol\\frontend")
}

fn interactive(id: &str) -> Spec {
    shells::spec(id, "program", "", cwd())
}

fn has_hook(spec: &Spec) -> bool {
    spec.args.iter().any(|a| a.contains("633"))
        || spec.env.iter().any(|(k, v)| {
            k == "PROMPT_COMMAND"
                || k == "PS0"
                || k == "WSLENV"
                || v.contains("133;")
                || v.contains("633;")
        })
}

/// The exit code from the last `OSC 633;D` mark in `stdout`, or an empty string when the mark
/// carried no code (a command that finished without a real exit code). Panics when no mark exists.
fn osc_exit_code(stdout: &str, id: &str) -> String {
    let marker = "633;D";
    let idx = stdout
        .rfind(marker)
        .unwrap_or_else(|| panic!("{id}: no OSC 633;D mark in {stdout:?}"));
    match stdout[idx + marker.len()..].strip_prefix(';') {
        Some(after) => after.chars().take_while(|c| c.is_ascii_digit()).collect(),
        None => String::new(),
    }
}

/// Run the real hook, then `body`, in an actual shell. `body` may call `prompt` itself to model
/// several commands in one session (each prompt is one command finish).
fn run_hook_body(program: &str, hook: &str, body: &str) -> String {
    let dir = tempfile::tempdir().expect("temp dir");
    let script = dir.path().join("hook.ps1");
    std::fs::write(&script, format!("{hook}\n{body}\n")).expect("write hook script");
    let output = std::process::Command::new(program)
        .args([
            "-NoLogo",
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
        ])
        .arg(&script)
        .output()
        .expect("run powershell hook");
    String::from_utf8_lossy(&output.stdout).into_owned()
}

#[test]
fn r6_powershell_and_pwsh_consoles_get_an_osc_633_hook() {
    for id in [shells::POWERSHELL, shells::PWSH] {
        let launch = augment(interactive(id), id, "");
        assert_eq!(
            &launch.args[..3],
            ["-NoLogo", "-NoExit", "-Command"],
            "{id}"
        );
        assert!(launch.args[3].contains("633"), "{id}: {:?}", launch.args);
        assert!(launch.args[3].contains("prompt"), "{id}");
    }
}

#[test]
fn r6_git_bash_console_gets_the_osc_133_prompt_hook() {
    let launch = augment(interactive(shells::GITBASH), shells::GITBASH, "");
    let env = launch
        .env
        .iter()
        .cloned()
        .collect::<std::collections::HashMap<_, _>>();
    assert!(env["PROMPT_COMMAND"].contains("133;D"), "{env:?}");
    assert!(env["PS0"].contains("133;C"), "{env:?}");
}

/// Drive a real interactive bash with the shipped hooks and return stdout+stderr combined (bash
/// writes the `PS0` prompt to stderr, which a Console's pty shows just the same).
fn run_bash_console(program: &str, body: &str) -> String {
    run_bash_console_with(
        program,
        body,
        &[("PROMPT_COMMAND", BASH_PROMPT_COMMAND), ("PS0", BASH_PS0)],
    )
}

/// Drive an interactive bash with exactly `env` set (an empty slice means no hook at all).
fn run_bash_console_with(program: &str, body: &str, env: &[(&str, &str)]) -> String {
    use std::io::Write;
    let mut cmd = std::process::Command::new(program);
    cmd.args(["--norc", "--noprofile", "-i"]);
    for (key, value) in env {
        cmd.env(key, value);
    }
    let mut child = cmd
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .expect("spawn bash");
    child
        .stdin
        .take()
        .expect("bash stdin")
        .write_all(format!("{body}\nexit\n").as_bytes())
        .expect("write bash commands");
    let output = child.wait_with_output().expect("wait for bash");
    let mut combined = String::from_utf8_lossy(&output.stdout).into_owned();
    combined.push_str(&String::from_utf8_lossy(&output.stderr));
    combined
}

/// Drive a real interactive PowerShell with `extra_args` (an empty slice means no hook) and return
/// stdout+stderr combined. The interactive Console launch is `-NoLogo -NoExit`; commands arrive
/// through stdin just as they would from the pty.
fn run_powershell_console(program: &str, extra_args: &[&str], body: &str) -> String {
    use std::io::Write;
    let mut child = std::process::Command::new(program)
        .args(["-NoLogo", "-NoProfile", "-NoExit"])
        .args(extra_args)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .expect("spawn powershell");
    child
        .stdin
        .take()
        .expect("powershell stdin")
        .write_all(format!("{body}\nexit\n").as_bytes())
        .expect("write powershell commands");
    let output = child.wait_with_output().expect("wait for powershell");
    let mut combined = String::from_utf8_lossy(&output.stdout).into_owned();
    combined.push_str(&String::from_utf8_lossy(&output.stderr));
    combined
}

/// REV-3: `PS0` is displayed like a prompt, not executed, so a literal `printf ...` there shows
/// up in the Console. The shipped hook must emit the marks as raw prompt escapes instead.
#[test]
fn r6_git_bash_ps0_emits_marks_without_showing_a_printf_command() {
    let Some(program) = shells::resolve(shells::GITBASH) else {
        return;
    };
    let output = run_bash_console(&program, "echo td-hello");

    assert!(
        output.contains("133;B"),
        "the command-start mark must still be emitted: {output:?}"
    );
    assert!(
        output.contains("133;C"),
        "the command-execution mark must still be emitted: {output:?}"
    );
    assert!(
        !output.contains("printf"),
        "PS0 must not display a literal printf command in the Console: {output:?}"
    );
    assert!(
        output.contains("td-hello"),
        "the Console must still run the command: {output:?}"
    );
}

/// R11 acceptance 2: a Console whose completion hook is missing still opens and runs commands,
/// just without a completion verdict (no OSC marks, so no success/failure is claimed).
#[test]
fn r11_a_shell_whose_hook_is_missing_still_opens_and_runs_without_a_verdict() {
    let mut ran = false;

    for id in [shells::POWERSHELL, shells::PWSH] {
        let Some(program) = shells::resolve(id) else {
            continue;
        };
        ran = true;
        let output = run_powershell_console(&program, &[], "Write-Output td-no-hook");
        assert!(
            output.contains("td-no-hook"),
            "{id}: the Console must still run commands without the hook: {output:?}"
        );
        assert!(
            !output.contains("633;"),
            "{id}: a missing hook must not emit completion marks: {output:?}"
        );
    }

    if let Some(program) = shells::resolve(shells::GITBASH) {
        ran = true;
        let output = run_bash_console_with(&program, "echo td-no-hook", &[]);
        assert!(
            output.contains("td-no-hook"),
            "git bash: the Console must still run commands without the hook: {output:?}"
        );
        assert!(
            !output.contains("133;"),
            "git bash: a missing hook must not emit completion marks: {output:?}"
        );
    }

    assert!(
        ran,
        "no supported shell available to run the missing-hook fallback"
    );
}

/// R11 acceptance 2: a Console whose hook fails still opens and runs commands, just without a
/// completion verdict. For PowerShell the shipped hook's `catch { }` swallows a setup error (a host
/// without PSReadLine); for Git Bash a `PROMPT_COMMAND` that errors at each prompt must not stop it.
#[test]
fn r11_a_shell_whose_hook_fails_still_opens_and_runs_without_a_verdict() {
    let mut ran = false;

    for id in [shells::POWERSHELL, shells::PWSH] {
        let Some(program) = shells::resolve(id) else {
            continue;
        };
        ran = true;
        // Shadowing the cmdlet makes the hook's setup throw exactly like a host without PSReadLine;
        // the shipped try/catch must swallow it so the shell keeps working.
        let failing_hook = format!(
            "function global:Set-PSReadLineKeyHandler {{ throw 'td-hook-threw' }}\n{POWERSHELL_HOOK}"
        );
        let output = run_hook_body(
            &program,
            &failing_hook,
            "Write-Output td-still-works\nprompt | Out-Null",
        );
        assert!(
            output.contains("td-still-works"),
            "{id}: a failing hook must not stop the Console working: {output:?}"
        );
        assert!(
            !output.contains("td-hook-threw"),
            "{id}: the hook error must be swallowed, not shown: {output:?}"
        );
        // The prompt still reports a finish with no code, so no success/failure verdict is invented.
        assert_eq!(
            osc_exit_code(&output, id),
            "",
            "{id}: a failing hook must not invent a verdict, got {output:?}"
        );
    }

    if let Some(program) = shells::resolve(shells::GITBASH) {
        ran = true;
        let output = run_bash_console_with(
            &program,
            "echo td-still-works",
            &[("PROMPT_COMMAND", "td_no_such_command_xyz")],
        );
        assert!(
            output.contains("td-still-works"),
            "git bash: a failing hook must not stop the Console working: {output:?}"
        );
        assert!(
            !output.contains("133;"),
            "git bash: a failing hook must not emit completion marks: {output:?}"
        );
    }

    assert!(
        ran,
        "no supported shell available to run the failing-hook fallback"
    );
}

#[test]
fn r11_wsl_console_starts_bash_explicitly_with_the_working_directory_and_hook() {
    let launch = augment(interactive(shells::WSL), shells::WSL, "");
    let env = launch
        .env
        .iter()
        .cloned()
        .collect::<std::collections::HashMap<_, _>>();
    // The existing --cd comes first, so the workspace folder is unchanged; bash is named
    // explicitly and stays a login, interactive shell (R11).
    assert_eq!(
        launch.args,
        [
            "--cd",
            "E:\\code\\Qonsol\\frontend",
            "-e",
            "bash",
            "--login",
            "-i"
        ],
        "{:?}",
        launch.args
    );
    assert!(env["PROMPT_COMMAND"].contains("133;D"), "{env:?}");
    assert!(env["WSLENV"].contains("PROMPT_COMMAND"), "{env:?}");
}

#[test]
fn r11_launching_a_console_twice_quickly_starts_only_one_shell() {
    let dir = tempfile::tempdir().expect("temp dir");
    let root = dir.path().display().to_string();
    let events = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    let recorded = events.clone();
    let rt = Runtime::new(std::sync::Arc::new(move |payload| {
        recorded.lock().expect("events lock").push(payload);
    }));
    let def = TerminalDef {
        id: "console-app:1".into(),
        name: "Console 1".into(),
        cwd: ".".into(),
        command: String::new(),
        shell: Some(shells::CMD.into()),
        ..Default::default()
    };
    rt.start("app", &root, &def, shells::CMD);
    // A second launch while the first is starting or running must be ignored: only the first
    // launch accepts a Start transition, so exactly one shell is spawned.
    rt.start("app", &root, &def, shells::CMD);
    let term = rt.get("console-app:1").expect("the console started");
    let starts = events
        .lock()
        .expect("events lock")
        .iter()
        .filter(|p| p.terminal_id == "console-app:1" && matches!(p.state, TermState::Starting))
        .count();
    assert_eq!(starts, 1, "a second launch must not start another shell");
    rt.stop(&term);
    assert_eq!(term.state(), TermState::Stopped);
}

#[test]
fn r6_cmd_consoles_get_no_completion_hooks() {
    let launch = augment(interactive(shells::CMD), shells::CMD, "");
    assert_eq!(launch.args, ["/D"]);
    assert!(launch.env.is_empty());
    assert!(!has_hook(&launch));
    assert!(!hooks_supported(shells::CMD));
}

#[test]
fn r6_every_app_started_command_keeps_its_launch_exactly() {
    for id in [
        shells::POWERSHELL,
        shells::PWSH,
        shells::CMD,
        shells::GITBASH,
        shells::WSL,
    ] {
        let before = shells::spec(id, "program", "npm test", cwd());
        let after = augment(before.clone(), id, "npm test");

        assert_eq!(after, before, "{id} command must not move");
    }
}

#[test]
fn r6_powershell_completed_cmdlets_without_an_exit_code_show_no_verdict() {
    let mut ran = false;
    for id in [shells::POWERSHELL, shells::PWSH] {
        let Some(program) = shells::resolve(id) else {
            continue;
        };
        ran = true;
        let hook = augment(interactive(id), id, "").args[3].clone();

        let failed_cmdlet = run_hook_body(
            &program,
            &hook,
            "Get-Item 'C:\\no-such-td-qa8' -ErrorAction SilentlyContinue | Out-Null\nprompt | Out-Null",
        );
        assert_eq!(
            osc_exit_code(&failed_cmdlet, id),
            "",
            "{id}: a failed cmdlet has no exit code, so it must show no verdict, got {failed_cmdlet:?}"
        );

        let succeeded_cmdlet =
            run_hook_body(&program, &hook, "Get-Date | Out-Null\nprompt | Out-Null");
        assert_eq!(
            osc_exit_code(&succeeded_cmdlet, id),
            "",
            "{id}: a successful cmdlet has no exit code, so it must show no verdict, got {succeeded_cmdlet:?}"
        );
    }
    assert!(ran, "no PowerShell available to run the completion hook");
}

#[test]
fn r6_powershell_native_commands_report_their_real_exit_code() {
    let mut ran = false;
    for id in [shells::POWERSHELL, shells::PWSH] {
        let Some(program) = shells::resolve(id) else {
            continue;
        };
        ran = true;
        let hook = augment(interactive(id), id, "").args[3].clone();

        let failed = run_hook_body(
            &program,
            &hook,
            "cmd /c exit 7 | Out-Null\nprompt | Out-Null",
        );
        assert_eq!(
            osc_exit_code(&failed, id),
            "7",
            "{id}: native failure keeps its exact code"
        );

        let succeeded = run_hook_body(
            &program,
            &hook,
            "cmd /c exit 0 | Out-Null\nprompt | Out-Null",
        );
        assert_eq!(
            osc_exit_code(&succeeded, id),
            "0",
            "{id}: native success keeps its zero code"
        );
    }
    assert!(ran, "no PowerShell available to run the completion hook");
}

#[test]
fn r6_powershell_does_not_carry_a_native_code_into_a_later_cmdlet() {
    let mut ran = false;
    for id in [shells::POWERSHELL, shells::PWSH] {
        let Some(program) = shells::resolve(id) else {
            continue;
        };
        ran = true;
        let hook = augment(interactive(id), id, "").args[3].clone();

        // A native command leaves a code; the following cmdlet must not inherit it as a verdict.
        let stdout = run_hook_body(
            &program,
            &hook,
            "cmd /c exit 5 | Out-Null\nprompt | Out-Null\nGet-Date | Out-Null\nprompt | Out-Null",
        );
        assert_eq!(
            osc_exit_code(&stdout, id),
            "",
            "{id}: the cmdlet after a native failure must show no verdict, got {stdout:?}"
        );
    }
    assert!(ran, "no PowerShell available to run the completion hook");
}

#[test]
fn r6_powershell_preserves_the_users_own_prompt() {
    let mut ran = false;
    for id in [shells::POWERSHELL, shells::PWSH] {
        let Some(program) = shells::resolve(id) else {
            continue;
        };
        ran = true;
        let hook = augment(interactive(id), id, "").args[3].clone();
        let stdout = run_hook_body(
            &program,
            &format!("function global:prompt {{ 'MYCUSTOM> ' }}\n{hook}"),
            "prompt",
        );
        assert!(
            stdout.contains("MYCUSTOM> "),
            "{id}: the hook must keep the user's prompt, got {stdout:?}"
        );
        assert!(
            stdout.contains("633;D"),
            "{id}: the hook must still emit the finish mark, got {stdout:?}"
        );
    }
    assert!(ran, "no PowerShell available to run the completion hook");
}

#[test]
fn r6_an_app_started_command_still_reports_its_exact_exit_code() {
    let dir = tempfile::tempdir().expect("temp dir");
    let root = dir.path().display().to_string();
    let rt = Runtime::new(std::sync::Arc::new(|_| {}));
    let def = TerminalDef {
        id: "t".into(),
        name: "t".into(),
        cwd: ".".into(),
        command: "exit 5".into(),
        shell: Some(shells::POWERSHELL.into()),
        ..Default::default()
    };
    rt.start("app", &root, &def, shells::POWERSHELL);
    let term = rt.get("t").expect("terminal exists");
    let start = Instant::now();
    loop {
        if let TermState::Exited { code } = term.state() {
            assert_eq!(code, 5);
            break;
        }
        assert!(
            start.elapsed() < Duration::from_secs(30),
            "terminal did not finish: {:?}",
            term.state()
        );
        std::thread::sleep(Duration::from_millis(25));
    }
}
