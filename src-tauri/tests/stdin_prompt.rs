#![cfg(windows)]

//! Core characterization and feature tests for opt-in stdin prompts (R10, R11, R12, R13, A1,
//! A2, A5, A6, A8). Scanner tests need no window; runtime tests use real PowerShell processes.

use parking_lot::Mutex;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tinkerdeck_lib::features::stdin_prompt::{
    PromptEvent, PromptInputType, PromptRequest, Scanner, MAX_OPTIONS, MAX_OPTION_CHARS,
    MAX_PAYLOAD_BYTES, MAX_PROMPT_CHARS,
};
use tinkerdeck_lib::model::TerminalDef;
use tinkerdeck_lib::runtime::Runtime;
use tinkerdeck_lib::state::TermState;

fn bel(payload: &str) -> Vec<u8> {
    format!("\x1b]697;{payload}\x07").into_bytes()
}

fn st(payload: &str) -> Vec<u8> {
    format!("\x1b]697;{payload}\x1b\\").into_bytes()
}

fn scan(chunks: &[&[u8]]) -> Vec<PromptRequest> {
    let mut scanner = Scanner::new();
    let mut found = Vec::new();
    for chunk in chunks {
        found.extend(scanner.feed(chunk));
    }
    found
}

fn text(prompt: &str) -> PromptRequest {
    PromptRequest {
        prompt: prompt.to_string(),
        input_type: PromptInputType::Text,
        options: Vec::new(),
    }
}

#[test]
fn a1_parses_every_declared_type_and_both_terminators() {
    let text_req = scan(&[&bel(r#"{"prompt":"Your name?","type":"text"}"#)]);
    assert_eq!(text_req, vec![text("Your name?")]);

    let number = scan(&[&st(r#"{"prompt":"How many?","type":"number"}"#)]);
    assert_eq!(
        number,
        vec![PromptRequest {
            prompt: "How many?".into(),
            input_type: PromptInputType::Number,
            options: Vec::new(),
        }]
    );

    let date = scan(&[&bel(r#"{"prompt":"Start date?","type":"date"}"#)]);
    assert_eq!(
        date,
        vec![PromptRequest {
            prompt: "Start date?".into(),
            input_type: PromptInputType::Date,
            options: Vec::new(),
        }]
    );

    let select = scan(&[&st(
        r#"{"prompt":"Deploy where?","type":"select","options":["staging","production"]}"#,
    )]);
    assert_eq!(
        select,
        vec![PromptRequest {
            prompt: "Deploy where?".into(),
            input_type: PromptInputType::Select,
            options: vec!["staging".into(), "production".into()],
        }]
    );
}

#[test]
fn a1_malformed_unknown_and_incomplete_declarations_open_no_prompt() {
    let payloads = [
        "not json",
        r#"{"type":"text"}"#,
        r#"{"prompt":"   ","type":"text"}"#,
        r#"{"prompt":42,"type":"text"}"#,
        r#"{"prompt":"Missing type"}"#,
        r#"{"prompt":"Unknown type","type":"boolean"}"#,
        r#"{"prompt":"No options","type":"select"}"#,
        r#"{"prompt":"Empty options","type":"select","options":[]}"#,
        r#"{"prompt":"Non-string option","type":"select","options":["ok",3]}"#,
        r#"{"prompt":"Options not array","type":"select","options":"one"}"#,
        r#"{"prompt":"Wrong root","type":"text"} trailing"#,
    ];
    for payload in payloads {
        let found = scan(&[&bel(payload)]);
        assert!(found.is_empty(), "payload must be ignored: {payload}");
    }

    // Unknown OSC identifiers and ordinary escape sequences produce nothing.
    assert!(scan(&[b"\x1b]698;{\"prompt\":\"x\",\"type\":\"text\"}\x07"]).is_empty());
    assert!(scan(&[b"\x1b]133;A\x07"]).is_empty());
    assert!(scan(&[b"\x1b[31mred\x1b[0m"]).is_empty());

    // A truncated declaration with no terminator is not acted on when only part has arrived.
    let mut scanner = Scanner::new();
    assert!(scanner.feed(b"\x1b]697;{\"prompt\":\"cut\"}").is_empty());
    assert!(scanner.feed(b"").is_empty());
    assert!(scan(&[b"\x1b]697;{\"prompt\":\"cut\""]).is_empty());
}

#[test]
fn a5_payload_prompt_and_option_caps_are_enforced_and_scanner_recovers() {
    let exact_prompt = "p".repeat(MAX_PROMPT_CHARS);
    let prompt_json = format!(r#"{{"prompt":"{exact_prompt}","type":"text"}}"#);
    assert_eq!(
        scan(&[&bel(&prompt_json)]),
        vec![text(&exact_prompt)],
        "a prompt at the cap is accepted"
    );
    let long_prompt = "p".repeat(MAX_PROMPT_CHARS + 1);
    let too_long_prompt = format!(r#"{{"prompt":"{long_prompt}","type":"text"}}"#);
    assert!(scan(&[&bel(&too_long_prompt)]).is_empty());

    let options = (0..MAX_OPTIONS)
        .map(|i| format!("\"o{i}\""))
        .collect::<Vec<_>>()
        .join(",");
    let exact_select = format!(r#"{{"prompt":"Pick","type":"select","options":[{options}]}}"#);
    assert_eq!(scan(&[&bel(&exact_select)]).len(), 1);

    let too_many = (0..=MAX_OPTIONS)
        .map(|i| format!("\"o{i}\""))
        .collect::<Vec<_>>()
        .join(",");
    let too_many_json = format!(r#"{{"prompt":"Pick","type":"select","options":[{too_many}]}}"#);
    assert!(scan(&[&bel(&too_many_json)]).is_empty());

    let exact_option = "x".repeat(MAX_OPTION_CHARS);
    let exact_option_json =
        format!(r#"{{"prompt":"Pick","type":"select","options":["{exact_option}"]}}"#);
    assert_eq!(scan(&[&bel(&exact_option_json)]).len(), 1);
    let long_option = "x".repeat(MAX_OPTION_CHARS + 1);
    let long_option_json =
        format!(r#"{{"prompt":"Pick","type":"select","options":["{long_option}"]}}"#);
    assert!(scan(&[&bel(&long_option_json)]).is_empty());

    // Oversized payloads are discarded; the scanner stays bounded and recognizes a later valid request.
    let pad = "x".repeat(MAX_PAYLOAD_BYTES);
    let oversized = format!(r#"{{"prompt":"ok","type":"text","pad":"{pad}"}}"#);
    assert!(oversized.len() > MAX_PAYLOAD_BYTES);
    let mut chunks = bel(&oversized);
    let valid = bel(r#"{"prompt":"After big one","type":"text"}"#);
    chunks.extend_from_slice(&valid);
    let found = scan(&[&chunks]);
    assert_eq!(found, vec![text("After big one")]);

    // An oversized candidate split across chunks is still discarded once its terminator arrives.
    let mut scanner = Scanner::new();
    let mut split = bel(&oversized);
    let cut = split.len() / 2;
    let rest = split.split_off(cut);
    assert!(scanner.feed(&split).is_empty());
    assert!(scanner.feed(&rest).is_empty());
    assert_eq!(
        scanner.feed(&valid),
        vec![text("After big one")],
        "scanner recovers after an oversized sequence"
    );
}

#[test]
fn r10_a_request_split_across_chunks_is_recognized_once_when_complete() {
    let mut scanner = Scanner::new();
    let sequence = bel(r#"{"prompt":"Name?","type":"text"}"#);

    // Split inside the ESC prefix and inside the JSON payload.
    assert!(scanner.feed(b"ordinary output before ").is_empty());
    assert!(scanner.feed(&sequence[..2]).is_empty());
    assert!(scanner.feed(&sequence[2..9]).is_empty());
    assert!(scanner.feed(&sequence[9..20]).is_empty());
    let rest = &sequence[20..];
    assert_eq!(scanner.feed(rest), vec![text("Name?")]);
    assert!(scanner.feed(b"ordinary output after").is_empty());
}

#[test]
fn r10_r12_similar_escape_like_text_is_ignored_and_two_requests_stay_in_order() {
    let mut stream = Vec::new();
    stream.extend_from_slice(b"plain text that looks like \x1b]697; but is not");
    stream.extend_from_slice(b"\x07 and \x1b]697;not-json\x07 and \x1b[33mcolour\x1b[0m|");
    let first = bel(r#"{"prompt":"First","type":"text"}"#);
    let second = bel(r#"{"prompt":"Second","type":"select","options":["a","b"]}"#);
    stream.extend_from_slice(&first);
    stream.extend_from_slice(&second);
    stream.extend_from_slice(b"tail");

    let mut scanner = Scanner::new();
    let mut found = Vec::new();
    for chunk in stream.chunks(7) {
        found.extend(scanner.feed(chunk));
    }
    assert_eq!(
        found,
        vec![
            text("First"),
            PromptRequest {
                prompt: "Second".into(),
                input_type: PromptInputType::Select,
                options: vec!["a".into(), "b".into()],
            },
        ]
    );
}

#[test]
fn a6_prompt_event_has_the_agreed_camel_case_field_names() {
    let event = PromptEvent::from_request(
        "t1",
        "a1",
        PromptRequest {
            prompt: "Deploy where?".into(),
            input_type: PromptInputType::Select,
            options: vec!["staging".into(), "production".into()],
        },
    );
    let value = serde_json::to_value(&event).expect("serialize prompt event");
    assert_eq!(
        value,
        serde_json::json!({
            "terminalId": "t1",
            "workspaceId": "a1",
            "prompt": "Deploy where?",
            "inputType": "select",
            "options": ["staging", "production"],
        })
    );
    let text_event = PromptEvent::from_request("t2", "a2", text("Name?"));
    let text_value = serde_json::to_value(&text_event).expect("serialize text event");
    assert_eq!(text_value["inputType"], "text");
    assert_eq!(text_value["options"], serde_json::json!([]));
}

#[test]
fn a6_prompt_notices_target_only_the_main_webview() {
    let lib = include_str!("../src/lib.rs");
    assert_eq!(
        lib.matches("\"stdin-prompt\"").count(),
        1,
        "the stdin-prompt event is emitted from exactly one place"
    );
    let start = lib
        .find("let prompt_handle = app.handle().clone();")
        .expect("lib.rs wires the stdin prompt emitter");
    let rest = &lib[start..];
    let end = rest
        .find("let state = Arc::new(AppState {")
        .expect("the prompt emitter wiring sits before the managed state");
    let emitter = &rest[..end];
    assert!(
        emitter.contains("rt.set_prompt_emitter("),
        "the wired handle feeds the runtime's prompt emitter"
    );

    let emit_call = emitter
        .find(".emit_to(")
        .expect("prompt notices use targeted emit_to, never a broadcast emit");
    let after_call = &emitter[emit_call..];
    let target = after_call
        .find("tauri::EventTarget::webview(\"main\")")
        .expect("the prompt notice target is the main webview only");
    let event = after_call
        .find("\"stdin-prompt\"")
        .expect("the prompt emitter sends the stdin-prompt event");
    assert!(
        target < event,
        "stdin-prompt is the event of the main-webview emit_to call"
    );
    assert!(
        !emitter.contains(".emit("),
        "prompt notices must not broadcast with emit()"
    );
    for wrong_target in [
        "EventTarget::any()",
        "EventTarget::app()",
        "EventTarget::window(",
        "EventTarget::webview(\"browser",
    ] {
        assert!(
            !emitter.contains(wrong_target),
            "a browser child webview must never receive stdin-prompt: found {wrong_target}"
        );
    }
}

// ---------------------------------------------------------------- runtime characterization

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

fn wait_state(
    t: &Arc<tinkerdeck_lib::runtime::Terminal>,
    pred: impl Fn(&TermState) -> bool,
    secs: u64,
) -> TermState {
    let start = Instant::now();
    loop {
        let s = t.state();
        if pred(&s) {
            return s;
        }
        assert!(
            start.elapsed() < Duration::from_secs(secs),
            "timed out in state {s:?}"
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
            "timed out waiting for prompt events"
        );
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn attach_and_read(rt: &Arc<Runtime>, workspace: &str, id: &str) -> Vec<u8> {
    let received = Arc::new(Mutex::new(Vec::<u8>::new()));
    let r2 = received.clone();
    rt.attach(
        workspace,
        id,
        Box::new(move |bytes| {
            r2.lock().extend(bytes);
            true
        }),
    );
    rt.flush_once();
    let out = received.lock().clone();
    out
}

#[test]
fn a2_a8_runtime_scans_live_output_once_records_the_terminal_and_keeps_output_bytes() {
    let h = harness();
    let cmd = concat!(
        "$esc=[char]27; $bel=[char]7; ",
        "[Console]::Out.Write('before|'); ",
        "[Console]::Error.Write('err|'); ",
        "[Console]::Out.Write($esc + '[31mred|'); ",
        "[Console]::Out.Write($esc + ']697;' + '{\"prompt\":\"Your name?\",\"type\":\"text\"}' + $bel); ",
        "[Console]::Out.Write('after')"
    );
    h.rt.start("ws1", &h.root, &def("t1", cmd), "powershell.exe");
    let t = h.rt.get("t1").expect("terminal exists");
    assert_eq!(
        wait_state(&t, |s| matches!(s, TermState::Exited { .. }), 30),
        TermState::Exited { code: 0 }
    );

    let events = wait_events(&h.events, 1, 10);
    assert_eq!(
        events.len(),
        1,
        "exactly one request from live output: {events:?}"
    );
    assert_eq!(events[0].terminal_id, "t1");
    assert_eq!(events[0].workspace_id, "ws1");
    assert_eq!(events[0].prompt, "Your name?");
    assert_eq!(events[0].input_type, PromptInputType::Text);
    assert!(events[0].options.is_empty());

    // Existing output behavior: raw bytes, ordinary escapes and stderr stay on the combined stream
    // in the original order, including the declaration bytes themselves (A8).
    let out = attach_and_read(&h.rt, "ws1", "t1");
    let text_out = String::from_utf8_lossy(&out);
    assert!(text_out.contains("before|"), "{text_out:?}");
    assert!(
        text_out.contains("err|"),
        "stderr is shown as ordinary output: {text_out:?}"
    );
    assert!(
        text_out.contains("\x1b[31mred|"),
        "ordinary escape sequence preserved: {text_out:?}"
    );
    assert!(
        text_out.contains("\x1b]697;{\"prompt\":\"Your name?\",\"type\":\"text\"}\x07"),
        "output bytes are unchanged: {text_out:?}"
    );
    let before = text_out.find("before|").expect("before marker");
    let after = text_out.find("after").expect("after marker");
    assert!(
        before < after,
        "program output before and after is in order"
    );

    // Reattach replays the ring again for the UI, but the live scanner does not re-emit a prompt (A2, A8).
    let replay = attach_and_read(&h.rt, "ws1", "t1");
    assert!(
        String::from_utf8_lossy(&replay)
            .contains("\x1b]697;{\"prompt\":\"Your name?\",\"type\":\"text\"}\x07"),
        "reattach still replays old output to the UI"
    );
    std::thread::sleep(Duration::from_millis(150));
    assert_eq!(
        h.events.lock().len(),
        1,
        "reattach must not duplicate the prompt event"
    );
}

#[test]
fn r13_a8_write_input_still_delivers_typed_keys_and_one_line_answers_to_a_reading_program() {
    let h = harness();
    let cmd = concat!(
        "$esc=[char]27; $bel=[char]7; ",
        "[Console]::Out.Write($esc + ']697;' + '{\"prompt\":\"Name?\",\"type\":\"text\"}' + $bel); ",
        "$line=[Console]::ReadLine(); ",
        "[Console]::Out.Write('got:' + $line)"
    );
    h.rt.start("ws1", &h.root, &def("t1", cmd), "powershell.exe");
    let t = h.rt.get("t1").expect("terminal exists");
    wait_state(&t, |s| matches!(s, TermState::Running), 10);
    let events = wait_events(&h.events, 1, 15);
    assert_eq!(events[0].prompt, "Name?");

    // One answer line plus Enter (CR, the byte xterm sends for Enter) through the existing
    // verbatim writer path; the program reads it and continues.
    h.rt.write_input("t1", b"Ada \"Countess\" Lovelace, 1815\r")
        .expect("write input");
    assert_eq!(
        wait_state(&t, |s| matches!(s, TermState::Exited { .. }), 20),
        TermState::Exited { code: 0 }
    );
    let out = attach_and_read(&h.rt, "ws1", "t1");
    let text_out = String::from_utf8_lossy(&out);
    assert!(
        text_out.contains("got:Ada \"Countess\" Lovelace, 1815"),
        "program received the answer line unchanged: {text_out:?}"
    );
    assert!(
        h.rt.write_input("nope", b"x").is_err(),
        "unknown terminal still errors"
    );
}

#[test]
fn a8_characterization_write_input_passes_supplied_bytes_through_unchanged() {
    let h = harness();
    let cmd = concat!(
        "$line=[Console]::ReadLine(); ",
        "[Console]::Out.Write('got:' + $line)"
    );
    h.rt.start("ws1", &h.root, &def("t1", cmd), "powershell.exe");
    let t = h.rt.get("t1").expect("terminal exists");
    wait_state(&t, |s| matches!(s, TermState::Running), 10);

    // Existing write_input behaviour: the supplied bytes reach the PTY verbatim, with no
    // LF-to-CR rewriting. A trailing bare LF is not Enter, so the line is not submitted.
    h.rt.write_input("t1", b"plain typed keys\n")
        .expect("write input");
    std::thread::sleep(Duration::from_millis(750));
    assert!(
        matches!(t.state(), TermState::Running),
        "a trailing bare LF must not be rewritten to Enter: {:?}",
        t.state()
    );
    assert!(
        !String::from_utf8_lossy(&t.output_since(0).0).contains("got:"),
        "the program must still be waiting for Enter"
    );

    // Typing Enter (CR) submits the same bytes unchanged, exactly as typed keystrokes do.
    h.rt.write_input("t1", b"\r").expect("write enter");
    assert_eq!(
        wait_state(&t, |s| matches!(s, TermState::Exited { .. }), 20),
        TermState::Exited { code: 0 }
    );
    let out = attach_and_read(&h.rt, "ws1", "t1");
    let text_out = String::from_utf8_lossy(&out);
    assert!(
        text_out.contains("got:plain typed keys"),
        "typed characters arrived unchanged: {text_out:?}"
    );

    // Writing to an already exited terminal still does nothing and returns Ok.
    assert!(h.rt.write_input("t1", b"late\r").is_ok());
}

#[test]
fn a8_combined_output_and_exit_state_characterization_are_unchanged_without_a_declaration() {
    let h = harness();
    let cmd = concat!(
        "$esc=[char]27; ",
        "[Console]::Out.Write('plain-out|'); ",
        "[Console]::Error.Write('plain-err|'); ",
        "[Console]::Out.Write($esc + '[32mgreen'); ",
        "exit 5"
    );
    h.rt.start("ws1", &h.root, &def("t1", cmd), "powershell.exe");
    let t = h.rt.get("t1").expect("terminal exists");
    assert_eq!(
        wait_state(&t, |s| matches!(s, TermState::Exited { .. }), 30),
        TermState::Exited { code: 5 }
    );
    assert!(
        h.events.lock().is_empty(),
        "a non-opted-in program opens no prompt"
    );
    let out = attach_and_read(&h.rt, "ws1", "t1");
    let text_out = String::from_utf8_lossy(&out);
    assert!(text_out.contains("plain-out|"));
    assert!(text_out.contains("plain-err|"));
    assert!(text_out.contains("\x1b[32mgreen"));
}

// ---------------------------------------------------------------- R16 / R17 hardening

#[test]
fn r17_prompt_text_over_1000_chars_and_100_options_are_delivered_in_arrival_order() {
    let prompt = format!("Question: {}", "q".repeat(1200));
    assert!(prompt.chars().count() >= 1000);
    let options: Vec<String> = (0..MAX_OPTIONS).map(|i| format!("choice-{i:03}")).collect();
    assert_eq!(options.len(), 100);
    let payload = serde_json::json!({
        "prompt": prompt,
        "type": "select",
        "options": options,
    })
    .to_string();
    let found = scan(&[&bel(&payload)]);
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].prompt, prompt);
    assert_eq!(found[0].input_type, PromptInputType::Select);
    assert_eq!(found[0].options, options);

    let event = PromptEvent::from_request("t1", "w1", found[0].clone());
    let value = serde_json::to_value(&event).expect("serialize prompt event");
    assert_eq!(value["prompt"], prompt);
    let delivered = value["options"].as_array().expect("options array");
    assert_eq!(delivered.len(), 100);
    assert_eq!(delivered[0], "choice-000");
    assert_eq!(delivered[99], "choice-099");
}

#[test]
fn r16_prompt_text_options_and_answers_stay_in_memory_and_out_of_logs_errors_and_config() {
    // The prompt scanner and runtime add no logging around prompt data (R16, A2).
    for (name, source) in [
        (
            "stdin_prompt/mod.rs",
            include_str!("../src/features/stdin_prompt/mod.rs"),
        ),
        ("runtime.rs", include_str!("../src/runtime.rs")),
    ] {
        for forbidden in ["println!", "eprintln!", "dbg!", "log::", "tracing::"] {
            assert!(
                !source.contains(forbidden),
                "{name} must not log prompt data ({forbidden})"
            );
        }
    }

    // An event carries only the declaration fields: there is no field for an answer, and the
    // option/prompt text is never written to a config or file by the core.
    let secret_prompt = "Enter the vault password";
    let event = PromptEvent::from_request("t1", "w1", text(secret_prompt));
    let value = serde_json::to_value(&event).expect("serialize prompt event");
    let object = value.as_object().expect("prompt event object");
    assert_eq!(
        object.len(),
        5,
        "event has only the agreed declaration fields"
    );
    for key in [
        "terminalId",
        "workspaceId",
        "prompt",
        "inputType",
        "options",
    ] {
        assert!(object.contains_key(key), "missing event key {key}");
    }
    assert!(!value.to_string().contains("answer"));
    assert_eq!(value["prompt"], secret_prompt);

    // A failed delivery returns a generic error that never quotes the answer or prompt text.
    let answer = "hunter2-Secret!";
    let h = harness();
    let missing =
        h.rt.write_input("missing-terminal", answer.as_bytes())
            .expect_err("unknown terminal refuses input");
    assert!(
        !missing.contains(answer),
        "error must not quote the answer: {missing}"
    );
    assert!(
        !missing.contains(secret_prompt),
        "error must not quote the prompt: {missing}"
    );
}
