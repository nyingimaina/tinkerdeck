#![cfg(windows)]

//! R1: transparent stdin hooks for app-launched PowerShell, pwsh and Git Bash commands. The
//! preludes emit OSC 697 before delegating to the real input built-in; the existing scanner turns
//! that into a prompt event and the script resumes after the answer.

use parking_lot::Mutex;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tinkerdeck_lib::features::stdin_prompt::hooks;
use tinkerdeck_lib::features::stdin_prompt::{PromptEvent, PromptInputType, Scanner};
use tinkerdeck_lib::model::TerminalDef;
use tinkerdeck_lib::runtime::{Runtime, Terminal};
use tinkerdeck_lib::shells;
use tinkerdeck_lib::state::TermState;

struct Harness {
    rt: Arc<Runtime>,
    events: Arc<Mutex<Vec<PromptEvent>>>,
    _dir: tempfile::TempDir,
    root: String,
}

fn harness() -> Harness {
    let events = Arc::new(Mutex::new(Vec::new()));
    let e2 = events.clone();
    let rt = Runtime::new(Arc::new(|_| {}));
    rt.set_prompt_emitter(Arc::new(move |event| e2.lock().push(event)));
    let dir = tempfile::tempdir().expect("temp dir");
    let root = dir.path().display().to_string();
    Harness {
        rt,
        events,
        _dir: dir,
        root,
    }
}

fn def(id: &str, command: &str) -> TerminalDef {
    TerminalDef {
        id: id.into(),
        name: id.into(),
        cwd: ".".into(),
        command: command.into(),
        ..Default::default()
    }
}

fn wait_state(t: &Arc<Terminal>, pred: impl Fn(&TermState) -> bool, secs: u64) -> TermState {
    let start = Instant::now();
    loop {
        let state = t.state();
        if pred(&state) {
            return state;
        }
        assert!(
            start.elapsed() < Duration::from_secs(secs),
            "timed out in state {state:?}"
        );
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn wait_events(events: &Arc<Mutex<Vec<PromptEvent>>>, count: usize, secs: u64) -> Vec<PromptEvent> {
    let start = Instant::now();
    loop {
        if events.lock().len() >= count {
            return events.lock().clone();
        }
        assert!(
            start.elapsed() < Duration::from_secs(secs),
            "timed out waiting for {count} prompt event(s); got {:?}",
            events.lock()
        );
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn answer(h: &Harness, id: &str, line: &str) {
    h.rt.write_input(id, format!("{line}\r").as_bytes())
        .expect("write answer");
}

fn attach_and_read(h: &Harness, id: &str) -> Vec<u8> {
    let received = Arc::new(Mutex::new(Vec::<u8>::new()));
    let r2 = received.clone();
    h.rt.attach(
        "ws1",
        id,
        Box::new(move |bytes| {
            r2.lock().extend(bytes);
            true
        }),
    );
    h.rt.flush_once();
    let out = received.lock().clone();
    out
}

fn start(h: &Harness, id: &str, command: &str, shell: &str) -> Arc<Terminal> {
    h.rt.start("ws1", &h.root, &def(id, command), shell);
    h.rt.get(id).expect("terminal exists")
}

#[test]
fn r1_powershell_prelude_wraps_read_host_and_pause_and_delegates_original_arguments() {
    let prelude = hooks::powershell_prelude();
    assert!(prelude.contains("try {"));
    assert!(prelude.contains("} catch { }"));
    assert!(prelude.contains("function global:Read-Host"));
    assert!(prelude.contains("function global:Pause"));
    assert!(prelude.contains("Microsoft.PowerShell.Utility\\Read-Host @args"));
    assert!(prelude.contains("-Prompt"));
    assert!(prelude.contains("Script is waiting for input"));
    assert_eq!(hooks::GENERIC_PROMPT, "Script is waiting for input");
    assert!(prelude.contains("2000"));
    assert!(prelude.contains("IsControl"));
    assert!(prelude.contains("Replace('\\', '\\\\')"));
    assert!(prelude.contains("Replace('\"', '\\\"')"));
    assert!(prelude.contains("]697;{\"prompt\":\""));
    assert!(prelude.contains("\",\"type\":\"text\"}"));
    assert!(prelude.contains("[char]27"));
    assert!(prelude.contains("[char]7"));
    assert!(prelude.contains("__TdkInPause"));
    assert!(prelude.contains("__TdkEmitClear"));
    assert!(prelude.contains("{\"type\":\"clear\"}"));
    assert_eq!(hooks::GENERIC_PROMPT, "Script is waiting for input");
    assert_eq!(hooks::MAX_PROMPT_CHARS, 2000);

    // Prelude comes before the unchanged command and its exit-code wrapper, once per launch.
    let s = shells::spec(
        shells::POWERSHELL,
        "p",
        "echo hi",
        std::path::Path::new("."),
    );
    assert_eq!(&s.args[..2], ["-NoLogo", "-Command"]);
    assert!(s.args[2].starts_with(&format!("{}\n", prelude)));
    assert!(s.args[2].contains("\necho hi\n$__ok = $?"));
    assert!(s.args[2].ends_with("exit $LASTEXITCODE }\nif (-not $__ok) { exit 1 }\nexit 0"));
    assert_eq!(s.args[2].matches("function global:Read-Host").count(), 1);

    // Empty commands stay interactive and receive no hook prelude.
    let empty = shells::spec(shells::POWERSHELL, "p", " ", std::path::Path::new("."));
    assert_eq!(empty.args, ["-NoLogo"]);
}

#[test]
fn r1_git_bash_prelude_exports_a_terminal_only_read_with_prompt_extraction() {
    let prelude = hooks::git_bash_prelude();
    assert!(prelude.contains("read() {"));
    assert!(prelude.contains("export -f read"));
    assert!(prelude.contains("[ -t 0 ]"));
    assert!(prelude.contains("builtin read \"${__tdk_orig[@]}\""));
    assert!(prelude.contains("__tdk_prompt"));
    assert!(prelude.contains("builtin read"));
    assert!(prelude.contains("Script is waiting for input"));
    assert!(prelude.contains("2000"));
    assert!(prelude.contains("[[:cntrl:]]"));
    assert!(prelude.contains("]697;{\"prompt\":\"%s\",\"type\":\"text\"}"));
    assert!(prelude.contains("|| true"));
    assert!(prelude.contains("__tdk_no_wait"));
    assert!(prelude.contains("__tdk_emit_clear"));
    assert!(prelude.contains("export -f __tdk_emit_clear"));
    assert!(prelude.contains("{\"type\":\"clear\"}"));
    assert!(prelude.contains("return \"$__tdk_rc\""));

    let s = shells::spec(shells::GITBASH, "b", "npm test", std::path::Path::new("."));
    assert_eq!(&s.args[..2], ["--login", "-c"]);
    assert_eq!(
        s.args[2],
        format!("{}\nnpm test", hooks::git_bash_prelude())
    );
    assert_eq!(s.args[2].matches("export -f read").count(), 1);

    let empty = shells::spec(shells::GITBASH, "b", "  ", std::path::Path::new("."));
    assert_eq!(empty.args, ["--login", "-i"]);
}

#[test]
fn r1_powershell_read_host_emits_prompt_and_resumes_with_exit_code_preserved() {
    let h = harness();
    let t = start(
        &h,
        "ps-read",
        "Read-Host -Prompt 'Your name?'; Write-Output 'after-read'",
        shells::POWERSHELL,
    );
    wait_state(&t, |s| matches!(s, TermState::Running), 20);
    let events = wait_events(&h.events, 1, 20);
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].terminal_id, "ps-read");
    assert_eq!(events[0].workspace_id, "ws1");
    assert_eq!(events[0].prompt, "Your name?");
    assert_eq!(events[0].input_type, PromptInputType::Text);
    assert!(events[0].options.is_empty());

    answer(&h, "ps-read", "Ada");
    assert_eq!(
        wait_state(&t, |s| matches!(s, TermState::Exited { .. }), 20),
        TermState::Exited { code: 0 }
    );
    let out = String::from_utf8_lossy(&attach_and_read(&h, "ps-read")).to_string();
    assert!(out.contains("after-read"), "{out:?}");
    let events = wait_events(&h.events, 2, 20);
    assert_eq!(events.len(), 2, "one prompt and one clear for the wait");
    assert_eq!(events[1].terminal_id, "ps-read");
    assert_eq!(events[1].input_type, PromptInputType::Clear);
}

#[test]
fn r1_powershell_pause_emits_the_generic_label_once_and_resumes() {
    let h = harness();
    let t = start(
        &h,
        "ps-pause",
        "Pause; Write-Output 'after-pause'",
        shells::POWERSHELL,
    );
    wait_state(&t, |s| matches!(s, TermState::Running), 20);
    let events = wait_events(&h.events, 1, 20);
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].prompt, hooks::GENERIC_PROMPT);
    // Pause delegates to Read-Host: the guard must prevent a second prompt for the same wait.
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(
        h.events.lock().len(),
        1,
        "Pause must emit once, not once per hooked layer"
    );

    answer(&h, "ps-pause", "");
    assert_eq!(
        wait_state(&t, |s| matches!(s, TermState::Exited { .. }), 20),
        TermState::Exited { code: 0 }
    );
    let out = String::from_utf8_lossy(&attach_and_read(&h, "ps-pause")).to_string();
    assert!(out.contains("after-pause"), "{out:?}");
    let events = wait_events(&h.events, 2, 20);
    assert_eq!(events.len(), 2, "Pause emits one prompt then one clear");
    assert_eq!(events[1].input_type, PromptInputType::Clear);
}

#[test]
fn r1_powershell_prompts_are_escaped_stripped_capped_and_kept_in_order() {
    let h = harness();
    let long = "L".repeat(2100);
    let cmd = format!(
        "Read-Host -Prompt ('he said \"hi\" \\ path' + [char]10 + [char]27 + ' next'); Read-Host -Prompt ('{long}'); Read-Host -Prompt '   '; Write-Output 'done'"
    );
    let t = start(&h, "ps-escape", &cmd, shells::POWERSHELL);
    wait_state(&t, |s| matches!(s, TermState::Running), 20);
    let events = wait_events(&h.events, 1, 20);
    assert_eq!(
        events[0].prompt, "he said \"hi\" \\ path next",
        "quotes/backslash survive JSON escaping, control characters are removed"
    );
    answer(&h, "ps-escape", "first");

    let events = wait_events(&h.events, 3, 20);
    assert_eq!(events[1].input_type, PromptInputType::Clear);
    assert_eq!(
        events[2].prompt.chars().count(),
        2000,
        "prompt texts over the scanner's cap are capped so the request stays valid"
    );
    assert!(events[2].prompt.chars().all(|c| c == 'L'));
    assert_eq!(events[0].prompt, "he said \"hi\" \\ path next");
    answer(&h, "ps-escape", "second");

    let events = wait_events(&h.events, 5, 20);
    assert_eq!(events[3].input_type, PromptInputType::Clear);
    assert_eq!(
        events[4].prompt,
        hooks::GENERIC_PROMPT,
        "a blank prompt falls back to the generic label"
    );
    answer(&h, "ps-escape", "third");

    assert_eq!(
        wait_state(&t, |s| matches!(s, TermState::Exited { .. }), 20),
        TermState::Exited { code: 0 }
    );
    let events = wait_events(&h.events, 6, 20);
    assert_eq!(events[5].input_type, PromptInputType::Clear);
    assert_eq!(
        events.len(),
        6,
        "three waits produce three prompt/clear pairs in order"
    );
}

#[test]
fn r1_powershell_shadowed_or_removed_hooks_leave_execution_and_exit_code_intact() {
    let h = harness();
    let t = start(
        &h,
        "ps-remove",
        "Remove-Item Function:\\Read-Host -ErrorAction SilentlyContinue; Remove-Item Function:\\Pause -ErrorAction SilentlyContinue; Write-Output 'still-ok'; cmd /c exit 7",
        shells::POWERSHELL,
    );
    assert_eq!(
        wait_state(&t, |s| matches!(s, TermState::Exited { .. }), 20),
        TermState::Exited { code: 7 }
    );
    let out = String::from_utf8_lossy(&attach_and_read(&h, "ps-remove")).to_string();
    assert!(out.contains("still-ok"), "{out:?}");
    assert!(
        h.events.lock().is_empty(),
        "removing the hooks emits nothing and the script still runs"
    );
}

#[test]
fn r1_pwsh_read_host_and_pause_emit_in_order() {
    if shells::resolve(shells::PWSH).is_none() {
        return;
    }
    let h = harness();
    let t = start(
        &h,
        "pwsh-hooks",
        "Read-Host -Prompt 'Pwsh question?'; Pause; Write-Output 'done'",
        shells::PWSH,
    );
    wait_state(&t, |s| matches!(s, TermState::Running), 20);
    let events = wait_events(&h.events, 1, 20);
    assert_eq!(events[0].prompt, "Pwsh question?");
    answer(&h, "pwsh-hooks", "yes");

    let events = wait_events(&h.events, 3, 20);
    assert_eq!(events[1].input_type, PromptInputType::Clear);
    assert_eq!(events[2].prompt, hooks::GENERIC_PROMPT);
    std::thread::sleep(Duration::from_millis(250));
    assert_eq!(h.events.lock().len(), 3);
    answer(&h, "pwsh-hooks", "");

    assert_eq!(
        wait_state(&t, |s| matches!(s, TermState::Exited { .. }), 20),
        TermState::Exited { code: 0 }
    );
    let out = String::from_utf8_lossy(&attach_and_read(&h, "pwsh-hooks")).to_string();
    assert!(out.contains("done"), "{out:?}");
    let events = wait_events(&h.events, 4, 20);
    assert_eq!(events[3].input_type, PromptInputType::Clear);
    assert_eq!(events.len(), 4);
}

#[test]
fn r1_powershell_strict_mode_still_emits_prompts_for_read_host_and_pause() {
    let h = harness();
    let t = start(
        &h,
        "ps-strict",
        "Set-StrictMode -Version Latest; $name = Read-Host -Prompt 'Strict question?'; Read-Host 'Positional'; Pause; Write-Output ('got:' + $name)",
        shells::POWERSHELL,
    );
    wait_state(&t, |s| matches!(s, TermState::Running), 20);
    let events = wait_events(&h.events, 1, 20);
    assert_eq!(
        events[0].prompt, "Strict question?",
        "strict mode must not swallow the Read-Host prompt"
    );
    answer(&h, "ps-strict", "answer");

    let events = wait_events(&h.events, 3, 20);
    assert_eq!(events[1].input_type, PromptInputType::Clear);
    assert_eq!(events[2].prompt, "Positional");
    answer(&h, "ps-strict", "second");

    let events = wait_events(&h.events, 5, 20);
    assert_eq!(events[3].input_type, PromptInputType::Clear);
    assert_eq!(
        events[4].prompt,
        hooks::GENERIC_PROMPT,
        "strict mode must not swallow the Pause prompt"
    );
    std::thread::sleep(Duration::from_millis(250));
    assert_eq!(
        h.events.lock().len(),
        5,
        "Pause emits once under strict mode"
    );
    answer(&h, "ps-strict", "");

    assert_eq!(
        wait_state(&t, |s| matches!(s, TermState::Exited { .. }), 20),
        TermState::Exited { code: 0 }
    );
    let out = String::from_utf8_lossy(&attach_and_read(&h, "ps-strict")).to_string();
    assert!(out.contains("got:answer"), "{out:?}");
    let events = wait_events(&h.events, 6, 20);
    assert_eq!(events[5].input_type, PromptInputType::Clear);
    assert_eq!(events.len(), 6);
}

#[test]
fn r1_a_long_running_powershell_script_not_reading_stdin_emits_no_prompt() {
    let h = harness();
    let t = start(
        &h,
        "ps-long",
        "Start-Sleep -Milliseconds 350; Write-Output 'finished'",
        shells::POWERSHELL,
    );
    assert_eq!(
        wait_state(&t, |s| matches!(s, TermState::Exited { .. }), 20),
        TermState::Exited { code: 0 }
    );
    std::thread::sleep(Duration::from_millis(100));
    assert!(
        h.events.lock().is_empty(),
        "a script that is not reading stdin raises no prompt"
    );
}

#[test]
fn r1_git_bash_terminal_read_emits_and_pipeline_or_file_read_silent_with_exit_code() {
    if shells::resolve(shells::GITBASH).is_none() {
        return;
    }
    let h = harness();
    let cmd = concat!(
        "read -p 'Git name?' name; printf 'got:%s\\n' \"$name\"; ",
        "printf 'frompipe\\n' | (read piped; printf 'pipe:%s\\n' \"$piped\"); ",
        "printf 'fromfile\\n' > tdk_read_probe.txt; read filed < tdk_read_probe.txt; ",
        "rm -f tdk_read_probe.txt; printf 'file:%s\\n' \"$filed\"; exit 5"
    );
    let t = start(&h, "bash-read", cmd, shells::GITBASH);
    wait_state(&t, |s| matches!(s, TermState::Running), 20);
    let events = wait_events(&h.events, 1, 20);
    assert_eq!(events.len(), 1, "{events:?}");
    assert_eq!(events[0].terminal_id, "bash-read");
    assert_eq!(events[0].prompt, "Git name?");
    assert_eq!(events[0].input_type, PromptInputType::Text);
    answer(&h, "bash-read", "Bob");

    assert_eq!(
        wait_state(&t, |s| matches!(s, TermState::Exited { .. }), 20),
        TermState::Exited { code: 5 },
        "the hook must not change the script's exit code"
    );
    std::thread::sleep(Duration::from_millis(150));
    let events = wait_events(&h.events, 2, 20);
    assert_eq!(
        events.len(),
        2,
        "one prompt and one clear: pipeline and file reads emit nothing"
    );
    assert_eq!(events[1].input_type, PromptInputType::Clear);
    let out = String::from_utf8_lossy(&attach_and_read(&h, "bash-read")).to_string();
    assert!(out.contains("got:Bob"), "{out:?}");
    assert!(out.contains("pipe:frompipe"), "{out:?}");
    assert!(out.contains("file:fromfile"), "{out:?}");
}

#[test]
fn r1_git_bash_read_prompt_is_cleaned_escaped_and_capped_in_order() {
    if shells::resolve(shells::GITBASH).is_none() {
        return;
    }
    let h = harness();
    let cmd = concat!(
        "read -p $'he said \"hi\" \\\\ path\\nnext\\u00e9\\U0001F600' name; ",
        "printf -v long 'L%.0s' {1..2100}; read -p \"$long\" name2; ",
        "printf 'first:%s\\n' \"$name\""
    );
    let t = start(&h, "bash-escape", cmd, shells::GITBASH);
    wait_state(&t, |s| matches!(s, TermState::Running), 20);
    let events = wait_events(&h.events, 1, 20);
    assert_eq!(
        events[0].prompt,
        "he said \"hi\" \\ pathnext\u{e9}\u{1f600}"
    );
    answer(&h, "bash-escape", "first");

    let events = wait_events(&h.events, 3, 20);
    assert_eq!(events[1].input_type, PromptInputType::Clear);
    assert_eq!(events[2].prompt.chars().count(), 2000);
    assert!(events[2].prompt.chars().all(|c| c == 'L'));
    assert_eq!(
        events[0].prompt,
        "he said \"hi\" \\ pathnext\u{e9}\u{1f600}"
    );
    answer(&h, "bash-escape", "second");

    assert_eq!(
        wait_state(&t, |s| matches!(s, TermState::Exited { .. }), 20),
        TermState::Exited { code: 0 }
    );
    let events = wait_events(&h.events, 4, 20);
    assert_eq!(events[3].input_type, PromptInputType::Clear);
    assert_eq!(events.len(), 4);
    let out = String::from_utf8_lossy(&attach_and_read(&h, "bash-escape")).to_string();
    assert!(out.contains("first:first"), "{out:?}");
}

#[test]
fn r1_answering_directly_in_the_terminal_emits_clear_only_when_the_input_returns() {
    let h = harness();
    let t = start(
        &h,
        "ps-direct",
        "Read-Host -Prompt 'Direct?'; Start-Sleep -Milliseconds 300; Write-Output 'resumed'",
        shells::POWERSHELL,
    );
    wait_state(&t, |s| matches!(s, TermState::Running), 20);
    let events = wait_events(&h.events, 1, 20);
    assert_eq!(events[0].prompt, "Direct?");
    std::thread::sleep(Duration::from_millis(200));
    assert_eq!(
        h.events.lock().len(),
        1,
        "no clear arrives while the input wait is still pending"
    );

    answer(&h, "ps-direct", "typed-directly");
    let events = wait_events(&h.events, 2, 20);
    assert_eq!(
        events[1].input_type,
        PromptInputType::Clear,
        "the clear arrives once the real input facility returns"
    );
    assert_eq!(
        wait_state(&t, |s| matches!(s, TermState::Exited { .. }), 20),
        TermState::Exited { code: 0 }
    );
    let out = String::from_utf8_lossy(&attach_and_read(&h, "ps-direct")).to_string();
    assert!(out.contains("resumed"), "{out:?}");
}

#[test]
fn r1_clear_declaration_is_valid_only_without_prompt_or_options() {
    let mut scanner = Scanner::new();
    let found = scanner.feed(b"\x1b]697;{\"type\":\"clear\"}\x07");
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].input_type, PromptInputType::Clear);
    assert!(found[0].prompt.is_empty());
    assert!(found[0].options.is_empty());

    for invalid in [
        &b"\x1b]697;{\"prompt\":\"secret\",\"type\":\"clear\"}\x07"[..],
        &b"\x1b]697;{\"type\":\"clear\",\"options\":[\"a\"]}\x07"[..],
    ] {
        let mut scanner = Scanner::new();
        assert!(
            scanner.feed(invalid).is_empty(),
            "a malformed clear declaration is ignored"
        );
    }
}
