//! Rust-owned Console finish detection and the single finish-notification authority
//! (R1, R2, R3, R4, A1, A2).
//!
//! Interactive Consoles are timed and parsed from OSC 133/633 marks in the Rust PTY reader; the
//! core resolves display names from the saved config, forwards the window state first, and hands
//! the toast to one bounded background worker that tries the OS notifier before the in-app
//! fallback.

use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};
use tinkerdeck_lib::features::notifications::osc::{
    ConsoleFinishTracker, OscMark, OscMarkScanner, MAX_OSC_PAYLOAD_BYTES,
};
use tinkerdeck_lib::features::notifications::{
    self, deliver, message, with_config_names, FinishDeliveryWorker, FinishedTask, InAppNotifier,
    Notification, NotificationCore, Notifier, TaskEvent, TaskNotifications, FINISH_PENDING_LIMIT,
    LONG_TASK, NAME_LIMIT,
};
use tinkerdeck_lib::model::{Config, TerminalDef, WorkspaceDef};
use tinkerdeck_lib::runtime::Runtime;
use tinkerdeck_lib::state::TermState;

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

    fn calls(&self) -> usize {
        self.calls.load(Ordering::SeqCst)
    }

    fn last(&self) -> Option<Notification> {
        self.last.lock().expect("last").clone()
    }
}

impl Notifier for Recorder {
    fn show(&self, notification: &Notification) -> Result<(), String> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        *self.last.lock().expect("last") = Some(notification.clone());
        Ok(())
    }
}

struct WebRecorder {
    calls: AtomicUsize,
    last: Mutex<Option<Notification>>,
}

impl WebRecorder {
    fn new() -> Arc<Self> {
        Arc::new(Self {
            calls: AtomicUsize::new(0),
            last: Mutex::new(None),
        })
    }

    fn calls(&self) -> usize {
        self.calls.load(Ordering::SeqCst)
    }

    fn last(&self) -> Option<Notification> {
        self.last.lock().expect("last").clone()
    }
}

impl InAppNotifier for WebRecorder {
    fn show(&self, notification: &Notification) -> Result<(), String> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        *self.last.lock().expect("last") = Some(notification.clone());
        Ok(())
    }
}

struct Blocked;

impl Notifier for Blocked {
    fn show(&self, _notification: &Notification) -> Result<(), String> {
        Err("notifications are blocked".into())
    }
}

fn sample_config() -> Config {
    Config {
        workspaces: vec![WorkspaceDef {
            id: "app".into(),
            name: "Web App".into(),
            terminals: vec![TerminalDef {
                id: "app-1:dev".into(),
                name: "Dev server".into(),
                ..TerminalDef::default()
            }],
            ..WorkspaceDef::default()
        }],
        ..Config::default()
    }
}

fn wait_for(mut condition: impl FnMut() -> bool, what: &str) {
    let start = Instant::now();
    while !condition() {
        assert!(
            start.elapsed() < Duration::from_secs(5),
            "timed out: {what}"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// Feed one start mark and one finish mark through the scanner + tracker, the way the reader does.
fn console_finish_duration(duration: Duration, exit_code: Option<i32>) -> (Duration, Option<i32>) {
    let mut scanner = OscMarkScanner::new();
    let mut tracker = ConsoleFinishTracker::new();
    let start = Instant::now();
    for mark in scanner.feed(b"\x1b]133;B\x07") {
        tracker.observe(mark, start);
    }
    let stop = start + duration;
    let marks = scanner.feed(format!("\x1b]133;D;{}\x07", exit_code.unwrap_or(0)).as_bytes());
    let finish = marks
        .into_iter()
        .filter_map(|mark| tracker.observe(mark, stop))
        .next()
        .expect("long Console command finishes");
    (finish.duration, finish.exit_code)
}

// ------------------------------------------------------------------ R1

#[test]
fn r1_a_console_finish_reaches_the_os_notifier_through_the_single_core_authority() {
    let os = Recorder::new();
    let web = WebRecorder::new();
    let config = sample_config();
    let (done_tx, done_rx) = mpsc::channel();
    let worker_os = Arc::clone(&os);
    let worker_web = Arc::clone(&web);
    let core = NotificationCore::with_deliverer(move |task| {
        deliver(Some(worker_os.as_ref()), Some(worker_web.as_ref()), task);
        let _ = done_tx.send(());
    });

    let (duration, exit_code) = console_finish_duration(Duration::from_secs(70), Some(0));
    let task = core
        .console_finish(Some(&config), "console-app:1", duration, exit_code)
        .expect("configured finish");
    assert!(core.enqueue(task));
    done_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("the core worker delivered the toast");

    assert_eq!(os.calls(), 1, "the OS notifier is the one delivery path");
    assert_eq!(
        web.calls(),
        0,
        "the in-app fallback is not used on OS success"
    );
    let note = os.last().expect("toast");
    assert_eq!(note.title, "Tinkerdeck task finished");
    assert_eq!(note.body, "Console 1 in Web App succeeded after 1m 10s.");
}

#[test]
fn r1_a_finish_is_delivered_from_the_core_without_any_window_involvement() {
    // Delivery goes core -> OS notifier through the worker; nothing here needs a visible window
    // or the window's own notification path.
    let os = Recorder::new();
    let web = WebRecorder::new();
    let mut task = notifications::console_finish("console-app:1", Duration::from_secs(61), Some(0))
        .expect("long Console command notifies");
    task = with_config_names(task, Some(&sample_config()));

    let (done_tx, done_rx) = mpsc::channel();
    let worker_os = Arc::clone(&os);
    let worker_web = Arc::clone(&web);
    let worker = FinishDeliveryWorker::new(move |task| {
        deliver(Some(worker_os.as_ref()), Some(worker_web.as_ref()), task);
        let _ = done_tx.send(());
    })
    .expect("worker starts");
    assert!(worker.enqueue(task));
    done_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("toast delivered with no window involved");
    assert_eq!(os.calls(), 1);
    assert_eq!(web.calls(), 0);
}

// ------------------------------------------------------------------ R2

#[test]
fn r2_exactly_sixty_seconds_notifies_and_a_shorter_run_does_not() {
    let notifications = TaskNotifications::new();
    let start = Instant::now();
    notifications.observe("t", "app", TaskEvent::Running, start);
    assert_eq!(
        notifications.observe(
            "t",
            "app",
            TaskEvent::Exited { code: 0 },
            start + Duration::from_secs(59)
        ),
        None,
        "59 seconds is too short"
    );

    notifications.observe("t", "app", TaskEvent::Running, start);
    let long = notifications
        .observe("t", "app", TaskEvent::Exited { code: 0 }, start + LONG_TASK)
        .expect("exactly one minute counts as long enough");
    assert_eq!(long.duration_ms, 60_000);

    let mut tracker = ConsoleFinishTracker::new();
    tracker.observe(OscMark::CommandStart, start);
    assert_eq!(
        tracker.observe(
            OscMark::CommandFinished { exit_code: Some(0) },
            start + Duration::from_secs(59)
        ),
        None
    );
    tracker.observe(OscMark::CommandStart, start);
    assert!(tracker
        .observe(
            OscMark::CommandFinished { exit_code: Some(0) },
            start + LONG_TASK
        )
        .is_some());
}

#[test]
fn r2_exited_with_a_real_code_notifies_regardless_of_value_and_detached_exit_zero_too() {
    for code in [0, 1, 137] {
        let notifications = TaskNotifications::new();
        let start = Instant::now();
        notifications.observe("t", "app", TaskEvent::Running, start);
        let task = notifications
            .observe(
                "t",
                "app",
                TaskEvent::Exited { code },
                start + Duration::from_secs(61),
            )
            .unwrap_or_else(|| panic!("exit code {code} must still notify"));
        assert_eq!(task.exit_code, Some(code));
    }

    // Exit-0 Detached (meaning a stop command is configured) is a natural finish too, with code 0.
    let notifications = TaskNotifications::new();
    let start = Instant::now();
    notifications.observe("t", "app", TaskEvent::Running, start);
    let detached = notifications
        .observe(
            "t",
            "app",
            TaskEvent::Detached,
            start + Duration::from_secs(61),
        )
        .expect("Detached after a minute notifies");
    assert_eq!(detached.exit_code, Some(0));
}

#[test]
fn r2_a_user_stop_or_non_running_state_clears_the_start_and_never_notifies() {
    let notifications = TaskNotifications::new();
    let start = Instant::now();
    notifications.observe("t", "app", TaskEvent::Running, start);
    assert_eq!(
        notifications.observe(
            "t",
            "app",
            TaskEvent::NotRunning,
            start + Duration::from_secs(200)
        ),
        None,
        "Starting/Stopping/FailedToStart/user stop never notifies"
    );
    // A later natural finish with no new start is ignored, never timed from the cleared start.
    assert_eq!(
        notifications.observe(
            "t",
            "app",
            TaskEvent::Exited { code: 0 },
            start + Duration::from_secs(201)
        ),
        None
    );
    // The next run is timed from its own new start, never from the old clock.
    notifications.observe(
        "t",
        "app",
        TaskEvent::Running,
        start + Duration::from_secs(300),
    );
    let task = notifications
        .observe(
            "t",
            "app",
            TaskEvent::Exited { code: 0 },
            start + Duration::from_secs(360),
        )
        .expect("exactly 60 seconds since the new start notifies");
    assert_eq!(task.duration_ms, 60_000);
}

#[test]
fn r2_a_consumed_start_prevents_a_repeated_finish_event_from_notifying_again() {
    let notifications = TaskNotifications::new();
    let start = Instant::now();
    notifications.observe("t", "app", TaskEvent::Running, start);
    assert!(notifications
        .observe(
            "t",
            "app",
            TaskEvent::Exited { code: 0 },
            start + Duration::from_secs(90)
        )
        .is_some());
    assert_eq!(
        notifications.observe(
            "t",
            "app",
            TaskEvent::Exited { code: 0 },
            start + Duration::from_secs(91)
        ),
        None,
        "the start was consumed by the first finish"
    );
}

#[test]
fn r2_a_console_finish_visible_through_state_and_osc_mark_notifies_only_once() {
    let config = sample_config();
    let delivered = Arc::new(AtomicUsize::new(0));
    let count = Arc::clone(&delivered);
    let core = NotificationCore::with_deliverer(move |_| {
        count.fetch_add(1, Ordering::SeqCst);
    });
    let start = Instant::now();
    // State transitions for Console ids are ignored: the Rust OSC mark is the one path.
    core.observe_state(
        Some(&config),
        "console-app:1",
        "app",
        TaskEvent::Running,
        start,
    );
    assert_eq!(
        core.observe_state(
            Some(&config),
            "console-app:1",
            "app",
            TaskEvent::Exited { code: 0 },
            start + Duration::from_secs(90)
        ),
        None
    );
    let (duration, exit_code) = console_finish_duration(Duration::from_secs(90), Some(0));
    let task = core
        .console_finish(Some(&config), "console-app:1", duration, exit_code)
        .expect("long Console finish");
    assert!(core.enqueue(task));
    wait_for(
        || delivered.load(Ordering::SeqCst) == 1,
        "one Console notification delivered",
    );
    assert_eq!(delivered.load(Ordering::SeqCst), 1);
}

#[test]
fn r2_runtime_reader_emits_a_long_console_finish_with_exit_code_and_duration_without_a_window() {
    let rt = Runtime::new(Arc::new(|_| {}));
    let base = Instant::now();
    let ticks = Arc::new(AtomicU64::new(0));
    let clock_ticks = Arc::clone(&ticks);
    rt.set_clock(Arc::new(move || {
        base + Duration::from_secs(65 * clock_ticks.fetch_add(1, Ordering::SeqCst))
    }));
    let finishes = Arc::new(Mutex::new(Vec::<FinishedTask>::new()));
    let sink = Arc::clone(&finishes);
    rt.set_finish_emitter(Arc::new(move |task| {
        sink.lock().expect("finishes").push(task);
    }));
    let dir = tempfile::tempdir().expect("temp dir");
    let root = dir.path().display().to_string();
    let def = TerminalDef {
        id: "console-app:1".into(),
        name: "Console 1".into(),
        cwd: ".".into(),
        command: "$e=[char]27;$b=[char]7;[Console]::Out.Write(\"$e]133;B$b\");[Console]::Out.Write(\"$e]133;D;5$b\")".into(),
        ..TerminalDef::default()
    };
    rt.start("app", &root, &def, "powershell.exe");
    let term = rt.get("console-app:1").expect("terminal");
    let started = Instant::now();
    while !matches!(term.state(), TermState::Exited { .. }) {
        assert!(
            started.elapsed() < Duration::from_secs(30),
            "timed out in {:?}",
            term.state()
        );
        std::thread::sleep(Duration::from_millis(50));
    }
    let emitted = finishes.lock().expect("finishes");
    assert_eq!(
        emitted.len(),
        1,
        "one typed finish report from the PTY reader: {:?}",
        *emitted
    );
    let task = &emitted[0];
    assert_eq!(task.terminal_id, "console-app:1");
    assert_eq!(task.workspace_id.as_deref(), Some("app"));
    assert_eq!(task.exit_code, Some(5));
    assert_eq!(task.duration_ms, 65_000);
}

// ------------------------------------------------------------------ R3

#[test]
fn r3_title_and_body_follow_the_required_pattern() {
    let note = message(&finished_task(Some(0), 125_000));
    assert_eq!(note.title, "Tinkerdeck task finished");
    assert_eq!(note.body, "Dev server in Web App succeeded after 2m 5s.");

    let failed = message(&finished_task(Some(2), 60_000));
    assert_eq!(
        failed.body,
        "Dev server in Web App failed with exit code 2 after 1m 0s."
    );

    let unknown = message(&finished_task(None, 61_000));
    assert_eq!(unknown.body, "Dev server in Web App finished after 1m 1s.");
    assert!(!unknown.body.contains("exit code"));
}

fn finished_task(exit_code: Option<i32>, duration_ms: u64) -> FinishedTask {
    FinishedTask {
        terminal_id: "app-1:dev".into(),
        workspace_id: Some("app".into()),
        task_name: Some("Dev server".into()),
        workspace_name: Some("Web App".into()),
        duration_ms,
        exit_code,
    }
}

#[test]
fn r3_saved_names_are_used_and_an_interactive_console_is_labelled_console_n() {
    let config = sample_config();
    let core = NotificationCore::with_deliverer(|_| {});
    let start = Instant::now();
    assert_eq!(
        core.observe_state(Some(&config), "app-1:dev", "app", TaskEvent::Running, start),
        None
    );
    let app_task = core
        .observe_state(
            Some(&config),
            "app-1:dev",
            "app",
            TaskEvent::Exited { code: 2 },
            start + Duration::from_secs(65),
        )
        .expect("long app-started task notifies");
    assert_eq!(app_task.task_name.as_deref(), Some("Dev server"));
    assert_eq!(app_task.workspace_name.as_deref(), Some("Web App"));
    assert_eq!(
        message(&app_task).body,
        "Dev server in Web App failed with exit code 2 after 1m 5s."
    );

    let console_task = core
        .console_finish(
            Some(&config),
            "console-app:2:gitbash",
            Duration::from_secs(61),
            Some(0),
        )
        .expect("long Console command notifies");
    assert_eq!(console_task.task_name.as_deref(), Some("Console 2"));
    assert_eq!(console_task.workspace_name.as_deref(), Some("Web App"));
    let note = message(&console_task);
    assert_eq!(note.body, "Console 2 in Web App succeeded after 1m 1s.");
}

#[test]
fn r3_blank_or_control_only_names_fall_back_to_their_raw_id() {
    let mut config = sample_config();
    config.workspaces[0].name = " \t\n ".into();
    config.workspaces[0].terminals[0].name = "\u{7}\t\n".into();
    let notifications = TaskNotifications::new();
    let start = Instant::now();
    notifications.observe("app-1:dev", "app", TaskEvent::Running, start);
    let task = notifications
        .observe(
            "app-1:dev",
            "app",
            TaskEvent::Exited { code: 0 },
            start + Duration::from_secs(61),
        )
        .expect("long task notifies");
    assert_eq!(
        message(&with_config_names(task, Some(&config))).body,
        "app-1:dev in app succeeded after 1m 1s."
    );
}

#[test]
fn r3_multiline_and_tabbed_names_are_cleaned_then_capped_with_an_ellipsis_at_48() {
    let mut config = sample_config();
    config.workspaces[0].name = "  Web\n\tApp  ".into();
    config.workspaces[0].terminals[0].name = format!("Line1\n\tLine2 \u{7}{}", "x".repeat(80));
    let notifications = TaskNotifications::new();
    let start = Instant::now();
    notifications.observe("app-1:dev", "app", TaskEvent::Running, start);
    let task = notifications
        .observe(
            "app-1:dev",
            "app",
            TaskEvent::Exited { code: 0 },
            start + Duration::from_secs(61),
        )
        .unwrap_or_else(|| panic!("long task notifies"));
    let body = message(&with_config_names(task, Some(&config))).body;
    let label = body.split(" in ").next().expect("task label");
    assert!(label.starts_with("Line1 Line2 xxxxx"), "{body}");
    assert!(
        !label.contains('\n') && !label.contains('\t') && !label.contains('\u{7}'),
        "{body}"
    );
    assert_eq!(label.chars().count(), NAME_LIMIT);
    assert!(label.ends_with('…'), "{body}");
    assert!(body.contains(" in Web App succeeded after "), "{body}");
}

#[test]
fn r3_duration_is_measured_from_the_same_start_used_for_the_sixty_second_rule() {
    let mut tracker = ConsoleFinishTracker::new();
    let start = Instant::now();
    tracker.observe(OscMark::CommandStart, start);
    let finish = tracker
        .observe(
            OscMark::CommandFinished { exit_code: Some(0) },
            start + Duration::from_secs(125),
        )
        .expect("long finish");
    assert_eq!(finish.duration, Duration::from_secs(125));

    let base = notifications::console_finish("console-app:1", finish.duration, finish.exit_code)
        .expect("long finish notifies");
    let task = with_config_names(base, Some(&sample_config()));
    assert_eq!(
        message(&task).body,
        "Console 1 in Web App succeeded after 2m 5s."
    );
}

#[test]
fn r3_a_toast_never_contains_command_output_environment_values_or_secrets() {
    let note = message(&finished_task(Some(0), 61_000));
    let text = format!("{} {}", note.title, note.body);
    for leaked in [
        "SECRET_TOKEN",
        "DB_PASSWORD=",
        "echo output",
        "hunter2",
        "API_KEY",
    ] {
        assert!(!text.contains(leaked), "{leaked} leaked in {text:?}");
    }
    assert_eq!(note.body, "Dev server in Web App succeeded after 1m 1s.");
}

// ------------------------------------------------------------------ R4

#[test]
fn r4_os_error_falls_back_to_in_app_but_os_success_shows_no_fallback() {
    let web = WebRecorder::new();
    let task = finished_task(Some(0), 61_000);

    // The OS call returned an error: the in-app fallback is shown.
    assert!(!deliver(Some(&Blocked), Some(web.as_ref()), &task));
    assert_eq!(web.calls(), 1);
    assert_eq!(
        web.last().expect("fallback").body,
        "Dev server in Web App succeeded after 1m 1s."
    );

    // No OS notifier installed: the in-app fallback is shown.
    deliver(None, Some(web.as_ref()), &task);
    assert_eq!(web.calls(), 2);

    // OS success (even if the system suppresses the toast) is treated as shown: no fallback.
    let os = Recorder::new();
    assert!(deliver(Some(os.as_ref()), Some(web.as_ref()), &task));
    assert_eq!(os.calls(), 1);
    assert_eq!(web.calls(), 2, "no second toast when the OS call succeeded");
}

#[test]
fn r4_the_window_state_event_is_emitted_before_the_toast_is_attempted() {
    let log = Arc::new(Mutex::new(Vec::<&'static str>::new()));
    let worker_log = Arc::clone(&log);
    let core = NotificationCore::with_deliverer(move |_| {
        worker_log.lock().expect("log").push("toast");
    });
    assert!(
        core.forward_then_deliver(Some(finished_task(Some(0), 61_000)), || {
            log.lock().expect("log").push("state");
        })
    );
    wait_for(
        || log.lock().expect("log").contains(&"toast"),
        "the worker attempted the toast",
    );
    assert_eq!(*log.lock().expect("log"), vec!["state", "toast"]);
}

#[test]
fn r4_toast_delivery_runs_off_the_callers_thread() {
    let caller = std::thread::current().id();
    let (tx, rx) = mpsc::channel();
    let worker = FinishDeliveryWorker::new(move |task| {
        let _ = tx.send((std::thread::current().id(), task.clone()));
    })
    .expect("worker starts");
    let started = Instant::now();
    assert!(worker.enqueue(finished_task(Some(0), 61_000)));
    assert!(
        started.elapsed() < Duration::from_millis(500),
        "enqueue returns without waiting for the OS notifier"
    );
    let (thread, _) = rx
        .recv_timeout(Duration::from_secs(5))
        .expect("worker delivered");
    assert_ne!(
        thread, caller,
        "toast delivery never runs on the reader thread"
    );
}

// ------------------------------------------------------------------ A1

#[test]
fn a1_a_split_133_or_633_finish_mark_is_recognised_once_with_its_exit_code() {
    let mut scanner = OscMarkScanner::new();
    assert!(scanner.feed(b"\x1b]133;D;").is_empty());
    assert_eq!(
        scanner.feed(b"7\x07"),
        vec![OscMark::CommandFinished { exit_code: Some(7) }]
    );

    let mut scanner = OscMarkScanner::new();
    assert!(scanner.feed(b"\x1b]633;D;0\x1b").is_empty());
    assert_eq!(
        scanner.feed(b"\\"),
        vec![OscMark::CommandFinished { exit_code: Some(0) }]
    );
}

#[test]
fn a1_b_and_c_start_marks_start_the_clock_and_a_finish_without_start_is_ignored() {
    let mut scanner = OscMarkScanner::new();
    assert_eq!(
        scanner.feed(b"\x1b]133;A\x07\x1b]133;B\x07\x1b]633;C\x07"),
        vec![OscMark::CommandStart, OscMark::CommandStart]
    );

    let mut tracker = ConsoleFinishTracker::new();
    let start = Instant::now();
    assert_eq!(
        tracker.observe(OscMark::CommandFinished { exit_code: Some(0) }, start),
        None,
        "a finish mark with no start is ignored"
    );
    tracker.observe(OscMark::CommandStart, start);
    let finish = tracker
        .observe(
            OscMark::CommandFinished { exit_code: Some(4) },
            start + Duration::from_secs(60),
        )
        .expect("60 seconds notifies");
    assert_eq!(finish.duration, Duration::from_secs(60));
    assert_eq!(finish.exit_code, Some(4));
}

#[test]
fn a1_an_oversized_or_unterminated_osc_payload_is_dropped_within_a_fixed_cap_and_output_is_unchanged(
) {
    let mut scanner = OscMarkScanner::new();
    let mut chunk = b"\x1b]133;D;".to_vec();
    chunk.extend(std::iter::repeat_n(b'9', MAX_OSC_PAYLOAD_BYTES * 8));
    chunk.push(0x07);
    let before = chunk.clone();
    assert!(scanner.feed(&chunk).is_empty());
    assert_eq!(
        chunk, before,
        "the scanner never alters the output bytes passed to the window"
    );
    assert_eq!(
        scanner.feed(b"\x1b]633;D;3\x07"),
        vec![OscMark::CommandFinished { exit_code: Some(3) }]
    );

    let mut scanner = OscMarkScanner::new();
    assert!(scanner.feed(b"\x1b]133;D;0").is_empty());
    assert_eq!(
        scanner.feed(b"\x1b]633;D;2\x07"),
        vec![OscMark::CommandFinished { exit_code: Some(2) }]
    );
}

#[test]
fn a1_a_short_finish_or_stopped_console_clears_the_start_and_a_consumed_start_stays_consumed() {
    let mut tracker = ConsoleFinishTracker::new();
    let start = Instant::now();
    tracker.observe(OscMark::CommandStart, start);
    assert_eq!(
        tracker.observe(
            OscMark::CommandFinished { exit_code: Some(0) },
            start + Duration::from_secs(59)
        ),
        None
    );
    assert_eq!(
        tracker.observe(
            OscMark::CommandFinished { exit_code: Some(0) },
            start + Duration::from_secs(120)
        ),
        None,
        "the short finish consumed the start"
    );

    tracker.observe(OscMark::CommandStart, start);
    tracker.observe(OscMark::CommandStart, start + Duration::from_secs(300));
    let finish = tracker
        .observe(
            OscMark::CommandFinished { exit_code: Some(0) },
            start + Duration::from_secs(360),
        )
        .expect("timed from the original start");
    assert_eq!(finish.duration, Duration::from_secs(360));
    assert_eq!(
        tracker.observe(
            OscMark::CommandFinished { exit_code: Some(0) },
            start + Duration::from_secs(361)
        ),
        None,
        "the notified run is consumed"
    );

    tracker.observe(OscMark::CommandStart, start);
    tracker.clear();
    assert!(!tracker.is_running());
    assert_eq!(
        tracker.observe(
            OscMark::CommandFinished { exit_code: Some(0) },
            start + Duration::from_secs(120)
        ),
        None,
        "a user stop or Starting/Stopping/FailedToStart clears the start"
    );
}

#[test]
fn a1_the_runtime_reader_parses_console_marks_without_changing_output_and_ignores_short_finishes() {
    let rt = Runtime::new(Arc::new(|_| {}));
    let finishes = Arc::new(Mutex::new(Vec::<FinishedTask>::new()));
    let sink = Arc::clone(&finishes);
    rt.set_finish_emitter(Arc::new(move |task| {
        sink.lock().expect("finishes").push(task);
    }));
    let dir = tempfile::tempdir().expect("temp dir");
    let root = dir.path().display().to_string();
    let def = TerminalDef {
        id: "console-app:1".into(),
        name: "Console 1".into(),
        cwd: ".".into(),
        command: "$e=[char]27;$b=[char]7;[Console]::Out.Write(\"$e]133;B$b\");[Console]::Out.Write(\"$e]133;D;0$b\")".into(),
        ..TerminalDef::default()
    };
    rt.start("app", &root, &def, "powershell.exe");
    let term = rt.get("console-app:1").expect("terminal");
    let started = Instant::now();
    loop {
        if matches!(term.state(), TermState::Exited { .. }) {
            break;
        }
        assert!(
            started.elapsed() < Duration::from_secs(30),
            "timed out in {:?}",
            term.state()
        );
        std::thread::sleep(Duration::from_millis(50));
    }
    let raw = term.output_since(0).0;
    let mark = b"\x1b]133;D;0\x07";
    assert!(
        raw.windows(mark.len()).any(|window| window == mark),
        "the OSC mark reaches the window unchanged: {:?}",
        String::from_utf8_lossy(&raw)
    );
    assert!(
        finishes.lock().expect("finishes").is_empty(),
        "a sub-60-second Console finish notifies nothing"
    );
}

// ------------------------------------------------------------------ A2

#[test]
fn a2_reader_thread_enqueues_and_the_os_notifier_runs_on_the_worker_thread() {
    let reader = std::thread::current().id();
    let (tx, rx) = mpsc::channel();
    let worker = FinishDeliveryWorker::new(move |task| {
        let _ = tx.send((std::thread::current().id(), task.clone()));
    })
    .expect("worker starts");

    // A reader-style thread hands the finish to the core's queue and continues immediately.
    let enqueued = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&enqueued);
    let enqueuer = std::thread::spawn(move || {
        let ok = worker.enqueue(finished_task(Some(0), 61_000));
        counter.fetch_add(1, Ordering::SeqCst);
        (ok, worker)
    });
    let (ok, worker) = enqueuer.join().expect("reader thread");
    assert!(ok);
    assert_eq!(enqueued.load(Ordering::SeqCst), 1);
    let (thread, _) = rx
        .recv_timeout(Duration::from_secs(5))
        .expect("worker delivered");
    assert_ne!(
        thread, reader,
        "the notifier never runs on the reader thread"
    );
    drop(worker);
}

#[test]
fn a2_the_queue_is_bounded_and_a_failed_toast_never_stops_the_next_delivery() {
    let (started_tx, started_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let release_rx = Arc::new(Mutex::new(release_rx));
    let delivered = Arc::new(AtomicUsize::new(0));
    let count = Arc::clone(&delivered);
    let worker = FinishDeliveryWorker::new(move |task| {
        let _ = started_tx.send(());
        // The notifier fails (a blocked OS notifier); the failure is logged, not fatal.
        let _ = deliver(Some(&Blocked), None, task);
        count.fetch_add(1, Ordering::SeqCst);
        let _ = release_rx
            .lock()
            .expect("release")
            .recv_timeout(Duration::from_secs(2));
    })
    .expect("worker starts");
    assert!(worker.enqueue(finished_task(Some(0), 61_000)));
    started_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("first delivery started");

    let mut accepted = 0;
    for i in 0..(FINISH_PENDING_LIMIT + 10) {
        let mut task = finished_task(Some(0), 61_000);
        task.terminal_id = format!("console-app:{i}");
        if worker.enqueue(task) {
            accepted += 1;
        }
    }
    assert_eq!(
        accepted, FINISH_PENDING_LIMIT,
        "the pending queue is bounded"
    );
    let _ = release_tx.send(());
    wait_for(
        || delivered.load(Ordering::SeqCst) >= 2,
        "the worker delivered after the failed toast",
    );
    drop(worker);
}
