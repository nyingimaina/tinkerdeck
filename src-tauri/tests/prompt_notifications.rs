#![cfg(windows)]

//! R2: a waiting-terminal OS notification carries only cleaned terminal and workspace names,
//! is raised best-effort for every detected prompt without blocking the prompt event or form,
//! and clicking it only brings the already-running main window to the front.

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock};
use std::thread::ThreadId;
use std::time::{Duration, Instant};
use tinkerdeck_lib::features::notifications::balloon;
use tinkerdeck_lib::features::notifications::prompt::{
    self, is_prompt_click, notice_for, notice_from_config, PromptNotice, PROMPT_NOTIFICATION_ID,
};
use tinkerdeck_lib::features::notifications::{self, install_notifier, Notification, Notifier};
use tinkerdeck_lib::features::stdin_prompt::{PromptEvent, PromptInputType, PromptRequest};
use tinkerdeck_lib::model::{Config, TerminalDef, WorkspaceDef};
use tinkerdeck_lib::runtime::{Runtime, Terminal};
use tinkerdeck_lib::shells;
use tinkerdeck_lib::state::TermState;

struct Blocked;

impl Notifier for Blocked {
    fn show(&self, _notification: &Notification) -> Result<(), String> {
        Err("notifications are blocked".into())
    }
}

struct Recorder {
    calls: AtomicUsize,
    last: Mutex<Option<Notification>>,
}

impl Recorder {
    fn new() -> Arc<Self> {
        Arc::new(Self {
            calls: AtomicUsize::new(0),
            last: Mutex::new(None),
        })
    }
}

impl Notifier for Recorder {
    fn show(&self, notification: &Notification) -> Result<(), String> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        *self.last.lock().expect("last") = Some(notification.clone());
        Ok(())
    }
}

#[test]
fn r2_async_delivery_returns_before_a_blocked_notifier_finishes() {
    let (_serial, notifier) = installed_test_notifier();
    let gate = Arc::new(BlockGate {
        started: AtomicBool::new(false),
        released: Mutex::new(false),
        wake: Condvar::new(),
    });
    notifier.set_block(Some(gate.clone()));
    let notice = notice_from_config(&sample_config(), "dev", "app-1");
    let (done_tx, done_rx) = std::sync::mpsc::channel::<()>();
    let started_wait = Instant::now();
    std::thread::spawn(move || {
        prompt::deliver_async(notice);
        let _ = done_tx.send(());
    });
    while !gate.started.load(Ordering::SeqCst) {
        assert!(
            started_wait.elapsed() < Duration::from_secs(5),
            "the background notifier never started"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
    let returned_while_blocked = done_rx.recv_timeout(Duration::from_secs(2)).is_ok();
    *gate.released.lock().expect("released") = true;
    gate.wake.notify_all();
    assert!(
        returned_while_blocked,
        "deliver_async must return while the notifier is still blocked"
    );
    let wait = Instant::now();
    while notifier.calls() == 0 {
        assert!(
            wait.elapsed() < Duration::from_secs(5),
            "delivery never finished"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(notifier.calls(), 1);
}

#[test]
fn r2_no_prompt_notification_is_raised_when_no_input_wait_is_pending() {
    let (_serial, notifier) = installed_test_notifier();
    let events = Arc::new(Mutex::new(Vec::new()));
    let rt = runtime_with_prompt_sink(events.clone());
    let dir = tempfile::tempdir().expect("temp dir");
    let root = dir.path().display().to_string();

    rt.start(
        "app-1",
        &root,
        &def(
            "dev",
            "Start-Sleep -Milliseconds 600; Write-Output 'finished'",
        ),
        shells::POWERSHELL,
    );
    let ps = rt.get("dev").expect("terminal exists");
    wait_state(&ps, |s| matches!(s, TermState::Running), 20);
    assert_eq!(
        wait_state(&ps, |s| matches!(s, TermState::Exited { .. }), 20),
        TermState::Exited { code: 0 }
    );

    if shells::resolve(shells::GITBASH).is_some() {
        rt.start(
            "app-1",
            &root,
            &def("bash-dev", "sleep 0.6; echo finished"),
            shells::GITBASH,
        );
        let bash = rt.get("bash-dev").expect("terminal exists");
        wait_state(&bash, |s| matches!(s, TermState::Running), 20);
        assert_eq!(
            wait_state(&bash, |s| matches!(s, TermState::Exited { .. }), 20),
            TermState::Exited { code: 0 }
        );
    }

    std::thread::sleep(Duration::from_millis(200));
    assert!(
        events.lock().expect("events").is_empty(),
        "a long-running script that is not reading stdin emits no prompt event"
    );
    assert_eq!(
        notifier.calls(),
        0,
        "no OS notification is raised when no input wait is pending"
    );
}

#[test]
fn r2_native_program_prompts_outside_the_osc_path_raise_no_prompt_event_or_notification() {
    let (_serial, notifier) = installed_test_notifier();
    let events = Arc::new(Mutex::new(Vec::new()));
    let rt = runtime_with_prompt_sink(events.clone());
    let dir = tempfile::tempdir().expect("temp dir");
    let root = dir.path().display().to_string();
    rt.start(
        "app-1",
        &root,
        &def(
            "dev",
            "Write-Output 'before-native'; [Console]::ReadLine(); Write-Output 'after-native'",
        ),
        shells::POWERSHELL,
    );
    let t = rt.get("dev").expect("terminal exists");
    wait_state(&t, |s| matches!(s, TermState::Running), 20);
    std::thread::sleep(Duration::from_millis(600));
    assert!(
        matches!(t.state(), TermState::Running | TermState::Starting),
        "the native [Console]::ReadLine() is still waiting for input"
    );
    assert!(
        events.lock().expect("events").is_empty(),
        "[Console]::ReadLine() is not hooked, so no prompt event is emitted"
    );
    assert_eq!(
        notifier.calls(),
        0,
        "an undetected native prompt raises no OS notification"
    );

    rt.write_input("dev", b"native-answer\r")
        .expect("answer native prompt");
    assert_eq!(
        wait_state(&t, |s| matches!(s, TermState::Exited { .. }), 20),
        TermState::Exited { code: 0 }
    );
    let (out, _, _) = t.output_since(0);
    let out = String::from_utf8_lossy(&out).to_string();
    assert!(out.contains("before-native"), "{out:?}");
    assert!(out.contains("after-native"), "{out:?}");
    assert!(
        events.lock().expect("events").is_empty(),
        "the terminal neither emits the waiting state nor corrupts output"
    );
    assert_eq!(
        notifier.calls(),
        0,
        "still no prompt notification for the native prompt"
    );
}

fn sample_config() -> Config {
    Config {
        workspaces: vec![WorkspaceDef {
            id: "app-1".into(),
            name: "Web App".into(),
            terminals: vec![TerminalDef {
                id: "dev".into(),
                name: "Dev Server".into(),
                ..Default::default()
            }],
            ..Default::default()
        }],
        ..Default::default()
    }
}

#[test]
fn a2_docs_describe_automatic_hooks_and_name_only_prompt_notifications() {
    let docs = include_str!("../../docs/stdin-prompts.md");
    let flat = docs.split_whitespace().collect::<Vec<_>>().join(" ");
    for expected in [
        "Automatic shell hooks",
        "Read-Host",
        "Pause",
        "[ -t 0 ]",
        "Script is waiting for input",
        "Native programs",
        "cleaned, bounded terminal name and workspace name",
        "never the prompt text",
    ] {
        assert!(
            flat.contains(expected),
            "docs/stdin-prompts.md is missing {expected}"
        );
    }
    assert!(
        !flat.contains("A program opts in explicitly"),
        "the docs no longer say scripts must opt in to get hooks"
    );
}

#[test]
fn r2_prompt_notice_carries_only_terminal_and_workspace_names() {
    let config = sample_config();
    let notice = notice_from_config(&config, "dev", "app-1");
    let note = prompt::message(&notice);
    assert_eq!(note.id, Some(PROMPT_NOTIFICATION_ID));
    assert_eq!(note.title, "Tinkerdeck requires user input");
    assert_eq!(note.body, "Dev Server in Web App");
    assert!(!note.body.contains("prompt?"));
    assert!(!note.body.contains("answer"));
}

#[test]
fn r2_prompt_notice_works_for_tab_and_fab_terminals_alike() {
    let mut config = sample_config();
    config.workspaces[0].terminals[0].placement = "fab".into();
    let fab = notice_from_config(&config, "dev", "app-1");
    config.workspaces[0].terminals[0].placement = "tab".into();
    let tab = notice_from_config(&config, "dev", "app-1");
    assert_eq!(fab, tab, "placement does not change the notification names");
    assert_eq!(prompt::message(&fab).body, "Dev Server in Web App");
}

#[test]
fn r2_prompt_notice_uses_ids_when_display_names_are_missing_or_blank() {
    let empty = Config::default();
    let note = prompt::message(&notice_from_config(&empty, "dev", "app-1"));
    assert_eq!(note.body, "dev in app-1");

    let mut config = sample_config();
    config.workspaces[0].name = "   ".into();
    config.workspaces[0].terminals[0].name = "\t".into();
    let note = prompt::message(&notice_from_config(&config, "dev", "app-1"));
    assert_eq!(note.body, "dev in app-1");

    let fallback = prompt::message(&notice_for("dev-2", "app-2"));
    assert_eq!(fallback.body, "dev-2 in app-2");
}

#[test]
fn r2_prompt_notice_cleans_bounds_and_strips_control_characters_from_names() {
    let long = "w".repeat(10_000);
    let mut config = sample_config();
    config.workspaces[0].name = long;
    config.workspaces[0].terminals[0].name = " Dev\u{7}\tServer ".into();
    let note = prompt::message(&notice_from_config(&config, "dev", "app-1"));
    assert!(
        note.body.starts_with("Dev Server in w"),
        "controls are dropped and whitespace collapsed: {:?}",
        note.body
    );
    assert!(!note.body.chars().any(|c| c.is_control()));
    let names = note.body.split(" in ").collect::<Vec<_>>();
    assert_eq!(names.len(), 2);
    for name in names {
        assert!(
            name.chars().count() <= notifications::NAME_LIMIT,
            "{name:?}"
        );
    }
    assert!(
        note.body.ends_with('…'),
        "a long workspace name is capped: {:?}",
        note.body
    );
}

#[test]
fn r2_prompt_text_options_and_answers_never_reach_the_notification() {
    let secret_prompt = "ENTER THE VAULT PASSWORD";
    let secret_option = "otp-987654";
    let event = PromptEvent::from_request(
        "dev",
        "app-1",
        PromptRequest {
            prompt: secret_prompt.into(),
            input_type: PromptInputType::Select,
            options: vec![secret_option.into()],
        },
    );
    let notice = notice_from_config(&sample_config(), &event.terminal_id, &event.workspace_id);
    let text = format!(
        "{} {} {:?}",
        prompt::message(&notice).title,
        prompt::message(&notice).body,
        notice
    );
    for secret in [secret_prompt, secret_option, "answer", "hunter2"] {
        assert!(!text.contains(secret), "{secret} leaked in {text:?}");
    }
    assert!(text.contains("Dev Server"));
    assert!(text.contains("Web App"));
}

#[test]
fn r2_several_waiting_terminals_each_get_a_notice_with_their_own_names() {
    let mut config = sample_config();
    config.workspaces[0].terminals.push(TerminalDef {
        id: "api".into(),
        name: "API Worker".into(),
        ..Default::default()
    });
    let os = Recorder::new();
    let first = notice_from_config(&config, "dev", "app-1");
    let second = notice_from_config(&config, "api", "app-1");
    assert!(prompt::emit(os.as_ref(), &first));
    assert!(prompt::emit(os.as_ref(), &second));
    assert_eq!(os.calls.load(Ordering::SeqCst), 2);
    let second_note = prompt::message(&second);
    assert_eq!(second_note.body, "API Worker in Web App");
    assert_ne!(prompt::message(&first).body, second_note.body);
}

#[test]
fn r2_a_failing_or_missing_notifier_is_best_effort_and_logs_only_the_terminal_id() {
    let dir = tempfile::tempdir().expect("temp dir");
    tinkerdeck_lib::logger::init(dir.path());
    let notice = PromptNotice {
        terminal_id: "dev-1".into(),
        workspace_id: "app-1".into(),
        terminal_name: Some("Secret Terminal Name".into()),
        workspace_name: Some("Secret Workspace Name".into()),
    };
    assert!(!prompt::emit(&Blocked, &notice));
    assert!(!prompt::deliver(None, &notice));

    let log = std::fs::read_to_string(dir.path().join("tinkerdeck.log")).unwrap_or_default();
    assert!(log.contains("dev-1"), "{log:?}");
    for leaked in [
        "Secret Terminal Name",
        "Secret Workspace Name",
        "ENTER THE VAULT PASSWORD",
        "hunter2",
    ] {
        assert!(!log.contains(leaked), "{leaked} leaked in {log:?}");
    }
}

struct BlockGate {
    started: AtomicBool,
    released: Mutex<bool>,
    wake: Condvar,
}

struct TestNotifier {
    calls: AtomicUsize,
    last: Mutex<Option<Notification>>,
    block: Mutex<Option<Arc<BlockGate>>>,
}

impl TestNotifier {
    fn new() -> Arc<Self> {
        Arc::new(Self {
            calls: AtomicUsize::new(0),
            last: Mutex::new(None),
            block: Mutex::new(None),
        })
    }

    fn reset(&self) {
        self.calls.store(0, Ordering::SeqCst);
        *self.last.lock().expect("last") = None;
        *self.block.lock().expect("block") = None;
    }

    fn set_block(&self, gate: Option<Arc<BlockGate>>) {
        *self.block.lock().expect("block") = gate;
    }

    fn calls(&self) -> usize {
        self.calls.load(Ordering::SeqCst)
    }
}

impl Notifier for TestNotifier {
    fn show(&self, notification: &Notification) -> Result<(), String> {
        let gate = self.block.lock().expect("block").clone();
        if let Some(gate) = gate {
            gate.started.store(true, Ordering::SeqCst);
            let mut released = gate.released.lock().expect("released");
            while !*released {
                released = gate.wake.wait(released).expect("wait");
            }
        }
        self.calls.fetch_add(1, Ordering::SeqCst);
        *self.last.lock().expect("last") = Some(notification.clone());
        Ok(())
    }
}

static INSTALL_LOCK: Mutex<()> = Mutex::new(());
static TEST_NOTIFIER: OnceLock<Arc<TestNotifier>> = OnceLock::new();

fn installed_test_notifier() -> (MutexGuard<'static, ()>, Arc<TestNotifier>) {
    let guard = INSTALL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let notifier = TEST_NOTIFIER
        .get_or_init(|| {
            let notifier = TestNotifier::new();
            install_notifier(notifier.clone());
            notifier
        })
        .clone();
    notifier.reset();
    (guard, notifier)
}

fn runtime_with_prompt_sink(events: Arc<Mutex<Vec<PromptEvent>>>) -> Arc<Runtime> {
    let rt = Runtime::new(Arc::new(|_| {}));
    let config = sample_config();
    rt.set_prompt_emitter(Arc::new(move |event| {
        let terminal_id = event.terminal_id.clone();
        let workspace_id = event.workspace_id.clone();
        let is_clear = event.is_clear();
        events.lock().expect("events").push(event);
        if is_clear {
            return;
        }
        let notice = notice_from_config(&config, &terminal_id, &workspace_id);
        prompt::deliver_async(notice);
    }));
    rt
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

struct DeliveryGate {
    delivered: Mutex<Vec<(String, String)>>,
    threads: Mutex<HashSet<ThreadId>>,
    released: Mutex<bool>,
    wake: Condvar,
}

impl DeliveryGate {
    fn new() -> Arc<Self> {
        Arc::new(Self {
            delivered: Mutex::new(Vec::new()),
            threads: Mutex::new(HashSet::new()),
            released: Mutex::new(false),
            wake: Condvar::new(),
        })
    }

    fn deliver(&self, notice: &PromptNotice) {
        self.threads
            .lock()
            .expect("threads")
            .insert(std::thread::current().id());
        let mut released = self.released.lock().expect("released");
        while !*released {
            released = self.wake.wait(released).expect("wait");
        }
        drop(released);
        self.delivered
            .lock()
            .expect("delivered")
            .push((notice.terminal_id.clone(), notice.workspace_id.clone()));
    }

    fn release(&self) {
        *self.released.lock().expect("released") = true;
        self.wake.notify_all();
    }

    fn delivered_count(&self) -> usize {
        self.delivered.lock().expect("delivered").len()
    }
}

#[test]
fn r2_prompt_notifications_share_one_worker_with_a_bounded_coalescing_queue() {
    let gate = DeliveryGate::new();
    let deliver_gate = Arc::clone(&gate);
    let queue = prompt::PromptQueue::new(move |notice| deliver_gate.deliver(notice))
        .expect("prompt queue starts");
    let first = notice_from_config(&sample_config(), "dev", "app-1");
    assert!(queue.enqueue(first.clone()));
    let start = Instant::now();
    while gate.threads.lock().expect("threads").is_empty() {
        assert!(
            start.elapsed() < Duration::from_secs(5),
            "the prompt worker never started"
        );
        std::thread::sleep(Duration::from_millis(10));
    }

    for _ in 0..1000 {
        assert!(
            !queue.enqueue(first.clone()),
            "a repeat while the terminal is in flight is merged"
        );
    }
    let mut accepted = 1;
    for i in 0..1000 {
        if queue.enqueue(notice_for(&format!("dev-{i}"), "app-1")) {
            accepted += 1;
        }
    }
    assert_eq!(
        accepted,
        prompt::PENDING_LIMIT + 1,
        "one delivery in flight plus a bounded pending queue; the rest are dropped"
    );
    assert_eq!(
        gate.threads.lock().expect("threads").len(),
        1,
        "no new thread is spawned per event while the worker is busy"
    );

    gate.release();
    let wait = Instant::now();
    while gate.delivered_count() < accepted {
        assert!(
            wait.elapsed() < Duration::from_secs(20),
            "the accepted notifications were not all delivered"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(
        gate.threads.lock().expect("threads").len(),
        1,
        "every notification is delivered by the one worker thread"
    );
}

#[test]
fn r1_clear_declaration_closes_the_wait_and_never_raises_a_prompt_notification() {
    let clear = PromptEvent::from_request(
        "dev",
        "app-1",
        PromptRequest {
            prompt: String::new(),
            input_type: PromptInputType::Clear,
            options: Vec::new(),
        },
    );
    assert!(clear.is_clear());
    let normal = PromptEvent::from_request(
        "dev",
        "app-1",
        PromptRequest {
            prompt: "Name?".into(),
            input_type: PromptInputType::Text,
            options: Vec::new(),
        },
    );
    assert!(!normal.is_clear());

    let lib = include_str!("../src/lib.rs");
    let start = lib
        .find("rt.set_prompt_emitter(")
        .expect("lib wires the prompt emitter");
    let rest = &lib[start..];
    let end = rest
        .find("let state = Arc::new(AppState {")
        .expect("prompt emitter sits before the managed state");
    let emitter = &rest[..end];
    let emit = emitter.find(".emit_to(").expect("event uses emit_to");
    let clear_guard = emitter
        .find("if is_clear {")
        .expect("clear events skip the notification path");
    let delivery = emitter
        .find("notifications::prompt::deliver_async(notice);")
        .expect("prompt events raise the OS toast");
    assert!(
        emit < clear_guard && clear_guard < delivery,
        "the clear event still reaches the window but never raises a notification"
    );
}

#[test]
fn r2_prompt_emitter_delivers_to_the_window_first_and_then_raises_the_name_only_toast() {
    let lib = include_str!("../src/lib.rs");
    let start = lib
        .find("let prompt_handle = app.handle().clone();")
        .expect("lib wires the prompt emitter");
    let rest = &lib[start..];
    let end = rest
        .find("let state = Arc::new(AppState {")
        .expect("prompt emitter sits before the managed state");
    let emitter = &rest[..end];
    let emit = emitter.find(".emit_to(").expect("event uses emit_to");
    let target = emitter[emit..]
        .find("tauri::EventTarget::webview(\"main\")")
        .expect("prompt event targets main webview only");
    let event = emitter[emit..]
        .find("\"stdin-prompt\"")
        .expect("the stdin-prompt event is emitted");
    assert!(target < event);
    let delivery = emitter
        .find("notifications::prompt::deliver_async(notice);")
        .expect("each prompt event raises the OS toast");
    assert!(
        emit < delivery,
        "the window prompt event is delivered before the toast is spawned"
    );
    assert!(
        emitter.contains("notifications::prompt::notice_from_config("),
        "the toast names come from the config lookup"
    );
    assert!(
        !emitter.contains("event.prompt") && !emitter.contains(".prompt"),
        "prompt text, options and answers must never enter the notification path"
    );
    for suppressed in [".is_focused(", ".is_visible(", ".is_minimized("] {
        assert!(
            !emitter.contains(suppressed),
            "a waiting prompt is never suppressed based on window focus ({suppressed})"
        );
    }
    assert!(
        !emitter.contains(".emit("),
        "the prompt emitter must not broadcast with emit()"
    );
}

#[test]
fn r2_click_on_the_prompt_toast_focuses_the_existing_main_window_only() {
    assert!(is_prompt_click("tap", Some(PROMPT_NOTIFICATION_ID)));
    assert!(is_prompt_click("default", Some(PROMPT_NOTIFICATION_ID)));
    assert!(!is_prompt_click("dismiss", Some(PROMPT_NOTIFICATION_ID)));
    assert!(!is_prompt_click("tap", Some(PROMPT_NOTIFICATION_ID + 1)));
    assert!(!is_prompt_click("tap", None));

    let lib = include_str!("../src/lib.rs");
    assert!(lib.contains("if notifications::prompt::is_prompt_click("));
    assert!(lib.contains("action.action_id(),"));
    assert!(lib.contains("action.notification().map(|shown| shown.id())"));
    assert!(lib.contains("bring_main_window_to_front(&focus_handle);"));

    let helper = lib
        .find("fn bring_main_window_to_front(app: &tauri::AppHandle)")
        .expect("the click helper exists");
    let helper = &lib[helper..];
    let helper_end = helper.find("\n}").expect("helper ends") + 2;
    let helper = &helper[..helper_end];
    for step in [
        "app.get_webview_window(\"main\")",
        "let _ = w.unminimize();",
        "let _ = w.show();",
        "let _ = w.set_focus();",
    ] {
        assert!(helper.contains(step), "missing focus step {step}");
    }

    let handler_start = lib
        .find("let focus_handle = app.handle().clone();")
        .expect("the toast click handler is registered");
    let handler = &lib[handler_start..];
    let handler_end = handler
        .find("app.manage(editor_cmds::new_state(")
        .expect("the click handler ends before editor state");
    let handler = &handler[..handler_end];
    assert!(handler.contains("bring_main_window_to_front(&focus_handle);"));
    for forbidden in ["write_input", "\"stdin-prompt\"", "submit", ".emit("] {
        assert!(
            !handler.contains(forbidden),
            "a toast click only focuses the window; it must not {forbidden}"
        );
    }
}

#[test]
fn r2_action_center_click_on_the_prompt_notification_brings_the_window_to_front() {
    assert!(balloon::is_balloon_click(
        0x8001,
        balloon::NIN_BALLOON_USER_CLICK
    ));
    assert!(balloon::is_balloon_click(0x8001, 0x0405_0001));
    assert!(!balloon::is_balloon_click(0x8001, 0x0404));
    assert!(!balloon::is_balloon_click(0x8001, 0));
    assert!(!balloon::is_balloon_click(
        0x8002,
        balloon::NIN_BALLOON_USER_CLICK
    ));

    let source = include_str!("../src/features/notifications/balloon.rs");
    for expected in [
        "Shell_NotifyIconW",
        "NIM_ADD",
        "NIM_MODIFY",
        "NIF_INFO",
        "RegisterClassExW",
        "CreateWindowExW",
        "DefWindowProcW",
        "LoadIconW",
        "NIN_BALLOON_USER_CLICK",
        "CLICK_HANDLER.get()",
        "fn install(",
        "fn show(",
    ] {
        assert!(
            source.contains(expected),
            "the Action Center activation path is missing {expected}"
        );
    }
    for forbidden in [
        "PromptRequest",
        "PromptNotice",
        "write_input",
        "stdin-prompt",
        ".emit(",
    ] {
        assert!(
            !source.contains(forbidden),
            "the balloon click path must not touch prompt content or input: {forbidden}"
        );
    }

    let lib = include_str!("../src/lib.rs");
    let show = lib
        .find("fn show(&self, notification: &notifications::Notification)")
        .expect("the Tauri notifier show method exists");
    let show = &lib[show..];
    let balloon_branch = show
        .find("if notification.id == Some(notifications::prompt::PROMPT_NOTIFICATION_ID)")
        .expect("waiting-terminal toasts take the Action Center click path");
    let balloon_call = show
        .find("notifications::balloon::show(notification)")
        .expect("the waiting-terminal toast uses the balloon adapter");
    let plugin_show = show
        .find("builder.show().map_err(|e| e.to_string())")
        .expect("the plugin toast remains available as a fallback");
    assert!(
        balloon_branch < balloon_call && balloon_call < plugin_show,
        "the prompt id is routed to the Action Center click path before the plugin fallback"
    );

    let install = lib
        .find("notifications::balloon::install(Arc::new(move || {")
        .expect("the balloon click handler is wired at startup");
    let install_end = lib[install..]
        .find("}));")
        .expect("the balloon click handler wiring ends")
        + install
        + 4;
    assert!(
        lib[install..install_end].contains("bring_main_window_to_front(&balloon_click);"),
        "a balloon click only brings the existing main window to the front"
    );
}

#[test]
fn r2_tauri_notifier_uses_the_prompt_id_only_for_prompt_toasts() {
    let prompt_note = prompt::message(&notice_from_config(&sample_config(), "dev", "app-1"));
    assert_eq!(prompt_note.id, Some(PROMPT_NOTIFICATION_ID));

    let finish = notifications::console_finished(
        "console-app:1",
        Some("Console 1"),
        Some("Web App"),
        Duration::from_secs(61),
        Some(0),
    )
    .expect("long console finish");
    assert_eq!(notifications::message(&finish).id, None);

    let lib = include_str!("../src/lib.rs");
    assert!(lib.contains("if let Some(id) = notification.id {"));
    assert!(lib.contains("builder = builder.id(id);"));
    assert!(lib.contains(".on_action("));
    assert!(
        lib.contains("use tauri_plugin_notification::NotificationExt;"),
        "the click handler reuses the existing notification plugin"
    );
    let capability_path =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities/notifications.json");
    assert!(
        !capability_path.exists(),
        "the window must not keep a capability granting notification:allow-notify; toasts are raised in Rust"
    );
    let default_capability = include_str!("../capabilities/default.json");
    assert!(!default_capability.contains("notification:"));
}
