//! Finish notification rules owned by the Rust core (R1-R5, A1-A3).
//!
//! A natural finish raises at most one notification when the task ran at least a minute, and a
//! blocked notifier never changes the result. Display names are resolved from the core config,
//! never supplied by the window, and interactive Consoles are detected from OSC 133/633 marks
//! parsed in the Rust reader loop with one delivery path per terminal kind.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};
use tinkerdeck_lib::features::notifications::osc::{
    ConsoleFinishTracker, OscMark, OscMarkScanner, MAX_OSC_PAYLOAD_BYTES,
};
use tinkerdeck_lib::features::notifications::{
    self, deliver, emit, forward_then_deliver, message, with_config_names, FinishDeliveryWorker,
    FinishedTask, InAppNotifier, Notification, NotificationCore, Notifier, TaskEvent,
    TaskNotifications, FINISH_PENDING_LIMIT,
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

/// The in-app (web) provider double: records what the window would have been told (R5, R6).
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

/// Records the order in which the state forward and the toast attempt happen (R12).
struct OrderedNotifier {
    log: Arc<Mutex<Vec<&'static str>>>,
    fails: bool,
}

impl Notifier for OrderedNotifier {
    fn show(&self, _notification: &Notification) -> Result<(), String> {
        self.log.lock().expect("log").push("toast");
        if self.fails {
            Err("notifications are blocked".into())
        } else {
            Ok(())
        }
    }
}

fn finished(exit_code: Option<i32>) -> FinishedTask {
    FinishedTask {
        terminal_id: "app-1:dev".into(),
        workspace_id: Some("app".into()),
        task_name: Some("Dev server".into()),
        workspace_name: Some("Web App".into()),
        duration_ms: 125_000,
        exit_code,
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

fn long_console() -> FinishedTask {
    let task = notifications::console_finish("console-app:1", Duration::from_secs(61), Some(0))
        .expect("a long Console command notifies");
    with_config_names(task, Some(&sample_config()))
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

#[test]
fn r8_a_task_at_exactly_one_minute_is_long_running() {
    let notifications = TaskNotifications::new();
    let start = Instant::now();
    assert_eq!(
        notifications.observe("t", "app", TaskEvent::Running, start),
        None,
        "nothing is raised while running"
    );
    let result = notifications.observe(
        "t",
        "app",
        TaskEvent::Exited { code: 0 },
        start + Duration::from_secs(60),
    );
    assert_eq!(
        result,
        Some(FinishedTask {
            terminal_id: "t".into(),
            workspace_id: Some("app".into()),
            task_name: None,
            workspace_name: None,
            duration_ms: 60_000,
            exit_code: Some(0),
        })
    );
}

#[test]
fn r8_a_task_under_one_minute_raises_nothing() {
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
        None
    );
}

#[test]
fn r8_a_task_running_several_minutes_raises_nothing_until_it_finishes() {
    let notifications = TaskNotifications::new();
    let start = Instant::now();
    notifications.observe("t", "app", TaskEvent::Running, start);
    // Still running minutes later: the app is only told at the finish.
    assert_eq!(
        notifications.observe(
            "t",
            "app",
            TaskEvent::Exited { code: 1 },
            start + Duration::from_secs(300)
        ),
        Some(FinishedTask {
            terminal_id: "t".into(),
            workspace_id: Some("app".into()),
            task_name: None,
            workspace_name: None,
            duration_ms: 300_000,
            exit_code: Some(1),
        })
    );
    // The start was consumed: a repeated finish event raises nothing.
    assert_eq!(
        notifications.observe(
            "t",
            "app",
            TaskEvent::Exited { code: 1 },
            start + Duration::from_secs(301)
        ),
        None
    );
}

#[test]
fn r8_a_user_stop_raises_no_notification() {
    let notifications = TaskNotifications::new();
    let start = Instant::now();
    notifications.observe("t", "app", TaskEvent::Running, start);
    assert_eq!(
        notifications.observe(
            "t",
            "app",
            TaskEvent::NotRunning,
            start + Duration::from_secs(120)
        ),
        None
    );
    assert_eq!(
        notifications.observe(
            "t",
            "app",
            TaskEvent::Exited { code: 0 },
            start + Duration::from_secs(121)
        ),
        None,
        "a stopped task must not turn into a natural finish"
    );
}

#[test]
fn r2_a_stopped_task_starts_the_next_run_from_a_fresh_clock() {
    let notifications = TaskNotifications::new();
    let start = Instant::now();
    notifications.observe("t", "app", TaskEvent::Running, start);
    // A user stop clears the recorded start.
    assert_eq!(
        notifications.observe(
            "t",
            "app",
            TaskEvent::NotRunning,
            start + Duration::from_secs(100)
        ),
        None
    );
    // The next run starts its own clock, never from the old start.
    notifications.observe(
        "t",
        "app",
        TaskEvent::Running,
        start + Duration::from_secs(200),
    );
    assert_eq!(
        notifications.observe(
            "t",
            "app",
            TaskEvent::Exited { code: 0 },
            start + Duration::from_secs(259)
        ),
        None,
        "only 59 seconds have passed since the new start"
    );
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
fn r8_exit_zero_detached_after_a_minute_counts_as_finished() {
    let notifications = TaskNotifications::new();
    let start = Instant::now();
    notifications.observe("t", "app", TaskEvent::Running, start);
    assert_eq!(
        notifications.observe(
            "t",
            "app",
            TaskEvent::Detached,
            start + Duration::from_secs(61)
        ),
        Some(FinishedTask {
            terminal_id: "t".into(),
            workspace_id: Some("app".into()),
            task_name: None,
            workspace_name: None,
            duration_ms: 61_000,
            exit_code: Some(0),
        })
    );
}

#[test]
fn r8_several_long_tasks_finish_with_one_notification_each() {
    let notifications = TaskNotifications::new();
    let recorder = Recorder::new();
    let start = Instant::now();
    for id in ["a", "b"] {
        notifications.observe(id, "app", TaskEvent::Running, start);
    }
    for id in ["a", "b"] {
        let task = notifications
            .observe(
                id,
                "app",
                TaskEvent::Exited { code: 0 },
                start + Duration::from_secs(90),
            )
            .expect("long task notifies");
        assert!(emit(recorder.as_ref(), &task));
    }
    assert_eq!(recorder.calls.load(Ordering::SeqCst), 2);
}

#[test]
fn r8_the_message_states_success_failure_or_only_finished() {
    let ok = message(&finished(Some(0)));
    assert!(ok.body.contains("succeeded"), "{}", ok.body);
    let bad = message(&finished(Some(3)));
    assert!(bad.body.contains("failed"), "{}", bad.body);
    assert!(bad.body.contains('3'), "{}", bad.body);
    let unknown = message(&finished(None));
    assert!(unknown.body.contains("finished"), "{}", unknown.body);
    assert!(!unknown.body.contains("succeeded"), "{}", unknown.body);
    assert!(!unknown.body.contains("failed"), "{}", unknown.body);
}

#[test]
fn r3_an_unknown_exit_code_says_finished_with_no_code_number() {
    let task = with_config_names(
        notifications::console_finish("console-app:1", Duration::from_secs(61), None)
            .expect("long Console command notifies"),
        Some(&sample_config()),
    );
    assert_eq!(
        message(&task).body,
        "Console 1 in Web App finished after 1m 1s."
    );
}

#[test]
fn r3_saved_config_names_are_used_for_an_app_started_finish() {
    let core = NotificationCore::with_deliverer(|_| {});
    let config = sample_config();
    let start = Instant::now();
    assert_eq!(
        core.observe_state(Some(&config), "app-1:dev", "app", TaskEvent::Running, start),
        None
    );
    let task = core
        .observe_state(
            Some(&config),
            "app-1:dev",
            "app",
            TaskEvent::Exited { code: 2 },
            start + Duration::from_secs(65),
        )
        .expect("long task notifies");
    assert_eq!(task.task_name.as_deref(), Some("Dev server"));
    assert_eq!(task.workspace_name.as_deref(), Some("Web App"));
    let note = message(&task);
    assert_eq!(note.title, "Tinkerdeck task finished");
    assert_eq!(
        note.body,
        "Dev server in Web App failed with exit code 2 after 1m 5s."
    );
}

#[test]
fn r3_a_name_of_only_whitespace_or_control_characters_falls_back_to_its_id() {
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
    let task = with_config_names(task, Some(&config));
    assert_eq!(
        message(&task).body,
        "app-1:dev in app succeeded after 1m 1s."
    );
}

#[test]
fn r3_an_interactive_console_is_labelled_console_n_from_the_console_definition() {
    let core = NotificationCore::with_deliverer(|_| {});
    let task = core
        .console_finish(
            Some(&sample_config()),
            "console-app:2:gitbash",
            Duration::from_secs(61),
            Some(0),
        )
        .expect("long Console command notifies");
    assert_eq!(task.task_name.as_deref(), Some("Console 2"));
    assert_eq!(task.workspace_name.as_deref(), Some("Web App"));
    let note = message(&task);
    assert_eq!(note.title, "Tinkerdeck task finished");
    assert_eq!(note.body, "Console 2 in Web App succeeded after 1m 1s.");
}

#[test]
fn r3_multiline_and_tabbed_names_are_cleaned_before_the_48_character_cap() {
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
        .expect("long task notifies");
    let task = with_config_names(task, Some(&config));
    let body = message(&task).body;
    let label = body.split(" in ").next().expect("task label");
    assert!(label.starts_with("Line1 Line2 xxxxx"), "{body}");
    assert!(
        !label.contains('\n') && !label.contains('\t') && !label.contains('\u{7}'),
        "{body}"
    );
    assert_eq!(label.chars().count(), notifications::NAME_LIMIT);
    assert!(label.ends_with('…'), "{body}");
    assert!(body.contains(" in Web App succeeded after "), "{body}");
}

#[test]
fn r8_a_blocked_notification_is_swallowed_and_never_changes_the_finish() {
    let task = finished(Some(0));
    assert!(
        !emit(&Blocked, &task),
        "a blocked toast reports it was not shown"
    );
    // The finish itself is unchanged and still available to the caller.
    assert_eq!(task.exit_code, Some(0));
}

#[test]
fn r2_a_console_finish_under_a_minute_raises_nothing_and_a_long_one_carries_the_code() {
    assert_eq!(
        notifications::console_finish("console-app:1", Duration::from_secs(59), Some(0)),
        None
    );
    // Exactly 60 seconds counts as long enough and notifies.
    assert!(
        notifications::console_finish("console-app:1", Duration::from_secs(60), Some(0)).is_some()
    );
    let proposal = message(&with_config_names(
        notifications::console_finish("console-app:1", Duration::from_secs(61), Some(2))
            .expect("long console notifies"),
        Some(&sample_config()),
    ));
    assert_eq!(
        proposal.body,
        "Console 1 in Web App failed with exit code 2 after 1m 1s."
    );

    let unknown = notifications::console_finish("console-app:1", Duration::from_secs(61), None)
        .expect("long console notifies");
    assert_eq!(unknown.exit_code, None);
}

#[test]
fn r3_a_console_finish_names_the_task_and_workspace_from_the_core_config() {
    let task = long_console();
    assert_eq!(task.task_name.as_deref(), Some("Console 1"));
    assert_eq!(task.workspace_name.as_deref(), Some("Web App"));
    let note = message(&task);
    assert_eq!(note.title, "Tinkerdeck task finished");
    assert!(note.body.contains("Console 1"), "{}", note.body);
    assert!(note.body.contains("Web App"), "{}", note.body);
    assert!(note.body.contains("succeeded"), "{}", note.body);
}

#[test]
fn r3_an_app_started_finish_uses_its_config_names_and_states_success_or_failure() {
    let config = sample_config();
    let notifications = TaskNotifications::new();
    let start = Instant::now();
    notifications.observe("app-1:dev", "app", TaskEvent::Running, start);
    let task = notifications
        .observe(
            "app-1:dev",
            "app",
            TaskEvent::Exited { code: 2 },
            start + Duration::from_secs(61),
        )
        .expect("long task notifies");
    let task = with_config_names(task, Some(&config));
    assert_eq!(task.terminal_id, "app-1:dev");
    assert_eq!(task.workspace_id.as_deref(), Some("app"));
    assert_eq!(task.task_name.as_deref(), Some("Dev server"));
    let note = message(&task);
    assert_eq!(
        note.body,
        "Dev server in Web App failed with exit code 2 after 1m 1s."
    );
}

#[test]
fn r10_a_notification_never_carries_command_output_environment_values_or_secrets() {
    let note = message(&long_console());
    let text = format!("{} {}", note.title, note.body);
    for leaked in ["SECRET_TOKEN", "DB_PASSWORD=", "echo output", "hunter2"] {
        assert!(!text.contains(leaked), "{leaked} leaked in {text:?}");
    }
    // Only names, outcome and duration may appear.
    assert_eq!(note.body, "Console 1 in Web App succeeded after 1m 1s.");
}

#[test]
fn a1_a_finish_mark_split_across_two_chunks_is_recognised_once_with_its_exit_code() {
    let mut scanner = OscMarkScanner::new();
    assert!(scanner.feed(b"\x1b]133;D;").is_empty());
    assert_eq!(
        scanner.feed(b"7\x07"),
        vec![OscMark::CommandFinished { exit_code: Some(7) }]
    );

    // The 633 form with an OSC ST terminator split across chunks is also one mark.
    let mut scanner = OscMarkScanner::new();
    assert!(scanner.feed(b"\x1b]633;D;0\x1b").is_empty());
    assert_eq!(
        scanner.feed(b"\\"),
        vec![OscMark::CommandFinished { exit_code: Some(0) }]
    );

    // B and C both start a command; A (a prompt) is not a start.
    let mut scanner = OscMarkScanner::new();
    assert_eq!(
        scanner.feed(b"\x1b]133;A\x07\x1b]133;B\x07\x1b]633;C\x07"),
        vec![OscMark::CommandStart, OscMark::CommandStart]
    );
}

#[test]
fn a1_a_start_mark_starts_the_clock_and_a_finish_without_start_is_ignored() {
    let mut tracker = ConsoleFinishTracker::new();
    let start = Instant::now();
    assert_eq!(
        tracker.observe(OscMark::CommandFinished { exit_code: Some(0) }, start),
        None,
        "a finish mark with no start is ignored"
    );
    assert_eq!(tracker.observe(OscMark::CommandStart, start), None);
    let finish = tracker
        .observe(
            OscMark::CommandFinished { exit_code: Some(4) },
            start + Duration::from_secs(60),
        )
        .expect("exactly 60 seconds notifies");
    assert_eq!(finish.duration, Duration::from_secs(60));
    assert_eq!(finish.exit_code, Some(4));
    // The start was consumed: the same run cannot notify twice.
    assert_eq!(
        tracker.observe(
            OscMark::CommandFinished { exit_code: Some(4) },
            start + Duration::from_secs(61)
        ),
        None
    );
}

#[test]
fn a1_an_oversized_or_unterminated_osc_payload_is_dropped_within_a_fixed_cap() {
    let mut scanner = OscMarkScanner::new();
    let mut chunk = b"\x1b]133;D;".to_vec();
    chunk.extend(std::iter::repeat_n(b'9', MAX_OSC_PAYLOAD_BYTES * 8));
    chunk.push(0x07);
    let before = chunk.clone();
    assert!(scanner.feed(&chunk).is_empty());
    assert_eq!(
        chunk, before,
        "the scanner never changes the output bytes the window receives"
    );
    assert_eq!(
        scanner.feed(b"\x1b]633;D;3\x07"),
        vec![OscMark::CommandFinished { exit_code: Some(3) }]
    );

    // An unterminated payload is dropped when a new OSC begins, not buffered forever.
    let mut scanner = OscMarkScanner::new();
    assert!(scanner.feed(b"\x1b]133;D;0").is_empty());
    assert_eq!(
        scanner.feed(b"\x1b]633;D;2\x07"),
        vec![OscMark::CommandFinished { exit_code: Some(2) }]
    );
}

#[test]
fn a1_a_short_finish_or_a_stopped_console_clears_the_start_and_never_notifies() {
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

    tracker.observe(OscMark::CommandStart, start + Duration::from_secs(200));
    let finish = tracker
        .observe(
            OscMark::CommandFinished { exit_code: Some(0) },
            start + Duration::from_secs(260),
        )
        .expect("timed from the new start");
    assert_eq!(finish.duration, Duration::from_secs(60));
}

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
    let start = Instant::now();
    let mut tracker = ConsoleFinishTracker::new();
    tracker.observe(OscMark::CommandStart, start);
    let finish = tracker
        .observe(
            OscMark::CommandFinished { exit_code: Some(0) },
            start + Duration::from_secs(70),
        )
        .expect("long finish");
    let task = core
        .console_finish(
            Some(&config),
            "console-app:1",
            finish.duration,
            finish.exit_code,
        )
        .expect("configured finish");
    assert!(core.enqueue(task));
    done_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("the worker delivered the toast");
    assert_eq!(os.calls(), 1);
    assert_eq!(web.calls(), 0);
    let note = os.last().expect("toast");
    assert_eq!(note.title, "Tinkerdeck task finished");
    assert_eq!(note.body, "Console 1 in Web App succeeded after 1m 10s.");
}

#[test]
fn r2_a_console_state_transition_is_ignored_so_a_console_finish_notifies_once() {
    let config = sample_config();
    let delivered = Arc::new(Mutex::new(Vec::<String>::new()));
    let log = Arc::clone(&delivered);
    let core = NotificationCore::with_deliverer(move |task| {
        log.lock().expect("log").push(task.terminal_id.clone());
    });
    let start = Instant::now();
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
        None,
        "a Console's state transition is ignored; its OSC mark is the one path"
    );

    let mut tracker = ConsoleFinishTracker::new();
    tracker.observe(OscMark::CommandStart, start);
    let finish = tracker
        .observe(
            OscMark::CommandFinished { exit_code: Some(0) },
            start + Duration::from_secs(90),
        )
        .expect("long Console finish");
    let task = core
        .console_finish(
            Some(&config),
            "console-app:1",
            finish.duration,
            finish.exit_code,
        )
        .expect("configured finish");
    assert!(core.enqueue(task));
    wait_for(
        || delivered.lock().expect("log").len() == 1,
        "one Console toast delivered",
    );
    assert_eq!(
        tracker.observe(
            OscMark::CommandFinished { exit_code: Some(0) },
            start + Duration::from_secs(91)
        ),
        None
    );
    assert_eq!(delivered.lock().expect("log").len(), 1);
}

#[test]
fn r4_os_error_or_absence_falls_back_but_os_success_never_shows_a_fallback() {
    let web = WebRecorder::new();
    let task = long_console();
    // OS error -> in-app fallback.
    assert!(!deliver(Some(&Blocked), Some(web.as_ref()), &task));
    assert_eq!(web.calls(), 1);
    // No OS notifier installed -> in-app fallback.
    deliver(None, Some(web.as_ref()), &task);
    assert_eq!(web.calls(), 2);
    // OS success (even if Focus Assist suppresses it) is treated as shown: no fallback.
    let os = Recorder::new();
    assert!(deliver(Some(os.as_ref()), Some(web.as_ref()), &task));
    assert_eq!(web.calls(), 2, "no second toast when the OS call succeeded");
}

#[test]
fn r5_a_window_supplied_name_never_overrides_the_core_config() {
    let mut task = notifications::console_finish("console-app:1", Duration::from_secs(61), Some(0))
        .expect("long Console command notifies");
    task.task_name = Some("Spoofed".into());
    task.workspace_name = Some("Spoofed".into());
    let task = with_config_names(task, Some(&sample_config()));
    assert_eq!(task.task_name.as_deref(), Some("Console 1"));
    assert_eq!(task.workspace_name.as_deref(), Some("Web App"));
}

#[test]
fn a1_the_runtime_reader_passes_osc_marks_unchanged_and_ignores_short_console_finishes() {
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
        "the OSC mark reaches the output unchanged: {:?}",
        String::from_utf8_lossy(&raw)
    );
    assert!(
        finishes.lock().expect("finishes").is_empty(),
        "a short Console finish notifies nothing"
    );
}

#[test]
fn a2_finish_delivery_runs_on_the_worker_thread_never_the_caller() {
    let caller = std::thread::current().id();
    let (tx, rx) = mpsc::channel();
    let worker = FinishDeliveryWorker::new(move |task| {
        let _ = tx.send((std::thread::current().id(), task.clone()));
    })
    .expect("worker starts");
    let started = Instant::now();
    assert!(worker.enqueue(finished(Some(0))));
    assert!(
        started.elapsed() < Duration::from_millis(500),
        "enqueue returns without waiting for the OS notifier"
    );
    let (thread, task) = rx
        .recv_timeout(Duration::from_secs(5))
        .expect("worker delivered");
    assert_ne!(
        thread, caller,
        "the toast never runs on the caller/reader thread"
    );
    assert_eq!(task, finished(Some(0)));
}

#[test]
fn a2_a_blocked_notifier_never_blocks_the_reader_and_the_queue_is_bounded() {
    let (started_tx, started_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let release_rx = Arc::new(Mutex::new(release_rx));
    let worker = FinishDeliveryWorker::new(move |_| {
        let _ = started_tx.send(());
        let _ = release_rx
            .lock()
            .expect("release")
            .recv_timeout(Duration::from_secs(2));
    })
    .expect("worker starts");
    assert!(worker.enqueue(finished(Some(0))));
    started_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("first delivery started");
    let mut accepted = 0;
    for _ in 0..(FINISH_PENDING_LIMIT + 10) {
        if worker.enqueue(finished(Some(0))) {
            accepted += 1;
        }
    }
    assert_eq!(
        accepted, FINISH_PENDING_LIMIT,
        "the pending queue is bounded"
    );
    let _ = release_tx.send(());
    drop(worker);
}

#[test]
fn a2_a_failed_toast_is_logged_and_the_worker_still_delivers_the_next_finish() {
    let (tx, rx) = mpsc::channel();
    let worker = FinishDeliveryWorker::new(move |task| {
        if task.terminal_id == "app-1:dev" {
            assert!(!deliver(Some(&Blocked), None, task));
        }
        let _ = tx.send(task.terminal_id.clone());
    })
    .expect("worker starts");
    assert!(worker.enqueue(finished(Some(0))));
    let mut second = finished(Some(0));
    second.terminal_id = "app-1:worker".into();
    assert!(worker.enqueue(second));
    let first = rx.recv_timeout(Duration::from_secs(5)).expect("first");
    let next = rx.recv_timeout(Duration::from_secs(5)).expect("second");
    assert_eq!(first, "app-1:dev");
    assert_eq!(next, "app-1:worker");
}

#[test]
fn a2_the_state_event_is_forwarded_before_the_worker_attempts_the_toast() {
    let log = Arc::new(Mutex::new(Vec::<&'static str>::new()));
    let worker_log = Arc::clone(&log);
    let core = NotificationCore::with_deliverer(move |_| {
        worker_log.lock().expect("log").push("toast");
    });
    assert!(core.forward_then_deliver(Some(finished(Some(0))), || {
        log.lock().expect("log").push("state");
    }));
    wait_for(
        || log.lock().expect("log").contains(&"toast"),
        "the worker attempted the toast",
    );
    assert_eq!(*log.lock().expect("log"), vec!["state", "toast"]);
}

#[test]
fn r12_a_notification_is_not_attempted_before_the_task_finishes() {
    let notifications = TaskNotifications::new();
    let start = Instant::now();
    assert_eq!(
        notifications.observe("t", "app", TaskEvent::Running, start),
        None,
        "starting a task must not notify"
    );
    assert_eq!(
        notifications.observe(
            "t",
            "app",
            TaskEvent::Exited { code: 0 },
            start + Duration::from_secs(59)
        ),
        None,
        "a short task must not notify"
    );
}

#[test]
fn r12_a_blocked_notifier_never_stops_or_changes_the_finish() {
    let task = long_console();
    let before = task.clone();
    assert!(!emit(&Blocked, &task));
    assert_eq!(task, before, "the task's result is untouched");
}

#[test]
fn r12_a_finish_forwards_state_before_a_slow_or_blocked_toast() {
    // The window is backgrounded: the core still forwards the finish first, so a toast that blocks
    // or is denied can never hold up the window's state update.
    let log = Arc::new(Mutex::new(Vec::new()));
    let notifier = OrderedNotifier {
        log: log.clone(),
        fails: true,
    };
    let shown =
        notifications::forward_then_notify(Some(finished(Some(0))), Some(&notifier), || {
            log.lock().expect("log").push("state")
        });
    assert!(!shown, "a blocked toast is only logged");
    assert_eq!(
        *log.lock().expect("log"),
        vec!["state", "toast"],
        "the window's state update is forwarded before the toast is attempted"
    );
}

#[test]
fn r12_a_missing_notifier_still_forwards_the_state_change() {
    let mut forwarded = false;
    let shown = notifications::forward_then_notify(Some(finished(Some(0))), None, || {
        forwarded = true;
    });
    assert!(!shown, "no toast is shown without a notifier");
    assert!(
        forwarded,
        "the window still receives the finish when no notifier is installed"
    );
}

#[test]
fn r12_a_short_finish_forwards_state_without_attempting_a_toast() {
    let log = Arc::new(Mutex::new(Vec::new()));
    let notifier = OrderedNotifier {
        log: log.clone(),
        fails: false,
    };
    let shown = notifications::forward_then_notify(None, Some(&notifier), || {
        log.lock().expect("log").push("state");
    });
    assert!(!shown, "a short task never raises a toast");
    assert_eq!(
        *log.lock().expect("log"),
        vec!["state"],
        "the state change is still forwarded without a toast attempt"
    );
}

#[test]
fn r12_several_long_finishes_each_raise_their_own_notification() {
    let recorder = Recorder::new();
    let tasks = [
        long_console(),
        notifications::console_finish("console-app:1", Duration::from_secs(90), Some(1))
            .expect("long Console command notifies"),
    ];
    for task in &tasks {
        assert!(emit(recorder.as_ref(), task));
    }
    assert_eq!(recorder.calls.load(Ordering::SeqCst), 2);
}

#[test]
fn r12_the_main_window_is_granted_no_notification_permission_by_capabilities() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
    assert!(
        !dir.join("notifications.json").exists(),
        "the retired notifications capability must not grant the window OS notifications"
    );
    let text = std::fs::read_to_string(dir.join("default.json")).expect("the capability exists");
    let json: serde_json::Value =
        serde_json::from_str(&text).expect("the default capability is valid JSON");
    assert_eq!(json["webviews"], serde_json::json!(["main"]));
    let permissions = json["permissions"]
        .as_array()
        .expect("the capability lists permissions");
    for permission in permissions {
        assert!(
            !permission
                .as_str()
                .expect("permissions are strings")
                .starts_with("notification:"),
            "no capability may grant the window a notification permission"
        );
    }
}

#[test]
fn a3_both_capabilities_target_the_main_webview_not_the_window() {
    // A3: the dynamic browser-<n> child webviews must match no capability, so the browser page
    // gets none of the app's IPC permissions. Scoping the remaining capability to the main webview
    // (never the window) leaves the main webview's permissions untouched while every child label
    // falls through; the CSP and every permission are unchanged.
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
    let mut files = 0;
    for entry in std::fs::read_dir(&dir).expect("the capabilities directory exists") {
        let path = entry.expect("a capability entry is readable").path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
            continue;
        }
        files += 1;
        let name = path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default();
        let text = std::fs::read_to_string(&path).expect("the capability exists");
        let json: serde_json::Value =
            serde_json::from_str(&text).expect("the capability is valid JSON");
        assert_eq!(
            json["webviews"],
            serde_json::json!(["main"]),
            "{name} must target the main webview"
        );
        assert!(
            json.get("windows").is_none(),
            "{name} must not target the window, or a browser-<n> child webview would inherit its permissions"
        );
    }
    assert_eq!(
        files, 1,
        "only default.json remains after the notification capability is retired"
    );
}

#[test]
fn r7_a2_both_capabilities_scope_out_the_browser_child_webview_and_grant_main_only() {
    // R7/A2: the capability files target webviews ["main"] only, never the window, so a dynamic
    // browser-<n> child webview matches no capability and inherits none of the app's IPC
    // permissions, while the main webview keeps exactly its narrow original permissions.
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
    let read = |name: &str| -> serde_json::Value {
        let text = std::fs::read_to_string(dir.join(name)).expect("the capability exists");
        serde_json::from_str(&text).expect("the capability is valid JSON")
    };

    let default = read("default.json");
    assert_eq!(
        default["webviews"],
        serde_json::json!(["main"]),
        "default.json targets the main webview only, so browser-<n> matches nothing"
    );
    assert!(
        default.get("windows").is_none(),
        "default.json must not target the window, or a browser-<n> child would inherit its permissions"
    );
    assert_eq!(
        default["permissions"],
        serde_json::json!(["core:default", "dialog:allow-open"]),
        "the main webview keeps exactly its narrow permissions"
    );
    assert!(
        !dir.join("notifications.json").exists(),
        "the main webview keeps no notification permission"
    );
}

#[test]
fn sec1_the_window_is_not_granted_webview_notification_permissions() {
    // SEC-1: the toast is raised in Rust (TauriNotifier), which needs no webview capability, so no
    // capability may carry the notification plugin API or grant notification:allow-notify.
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
    assert!(
        !dir.join("notifications.json").exists(),
        "the notifications capability granting notification:allow-notify is retired"
    );
    let path = dir.join("default.json");
    let text = std::fs::read_to_string(&path).expect("the default capability is readable");
    let json: serde_json::Value =
        serde_json::from_str(&text).expect("the default capability is valid JSON");
    let permissions = json["permissions"]
        .as_array()
        .expect("the default capability lists permissions");
    for permission in permissions {
        let permission = permission.as_str().expect("permissions are strings");
        assert!(
            !permission.starts_with("notification:"),
            "the window must not be granted {permission}; the toast is raised in Rust"
        );
    }
    for entry in std::fs::read_dir(&dir).expect("the capabilities directory exists") {
        let path = entry.expect("a capability entry is readable").path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
            continue;
        }
        let text = std::fs::read_to_string(&path).expect("the capability is readable");
        assert!(
            !text.contains("notification:allow-notify"),
            "no capability may grant notification:allow-notify; the toast is raised in Rust"
        );
    }
}

#[test]
fn r5_a_finish_is_delivered_by_the_os_provider_and_the_in_app_provider_stays_quiet() {
    let os = Recorder::new();
    let web = WebRecorder::new();
    let task = finished(Some(0));
    assert!(
        deliver(Some(os.as_ref()), Some(web.as_ref()), &task),
        "the OS provider is the default and reports the alert was shown"
    );
    assert_eq!(os.calls(), 1);
    assert_eq!(web.calls(), 0, "the fallback is not a second parallel path");
    assert_eq!(os.last(), Some(message(&task)));
    assert_eq!(web.last(), None);
}

#[test]
fn r5_several_finishes_each_go_through_the_same_providers() {
    let os = Recorder::new();
    let web = WebRecorder::new();
    let tasks = [long_console(), finished(Some(1))];
    for task in &tasks {
        assert!(deliver(Some(os.as_ref()), Some(web.as_ref()), task));
    }
    assert_eq!(
        os.calls(),
        2,
        "each finish is delivered through the one provider path"
    );
    assert_eq!(web.calls(), 0, "no second parallel path appears");
}

#[test]
fn r5_an_app_started_finish_forwarded_to_the_window_reaches_the_shared_provider() {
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
        .expect("a long app-started task notifies");
    let os = Recorder::new();
    let web = WebRecorder::new();
    let mut forwarded = false;
    let shown = forward_then_deliver(Some(task), Some(os.as_ref()), Some(web.as_ref()), || {
        forwarded = true;
    });
    assert!(forwarded, "the window still receives the finish");
    assert!(shown, "the OS provider showed the app-started finish");
    assert_eq!(os.calls(), 1);
    assert_eq!(web.calls(), 0);
}

#[test]
fn r5_a_forwarded_finish_orders_the_window_update_before_any_provider_attempt() {
    // A long finish reaches the shared delivery path, and the window state update always runs
    // before the OS show (and therefore before any fallback) so a blocked OS alert never delays it.
    let log = Arc::new(Mutex::new(Vec::new()));
    let sent = log.clone();
    let os = OrderedNotifier {
        log: log.clone(),
        fails: true,
    };
    struct WebLog(Arc<Mutex<Vec<&'static str>>>);
    impl InAppNotifier for WebLog {
        fn show(&self, _notification: &Notification) -> Result<(), String> {
            self.0.lock().expect("log").push("web");
            Ok(())
        }
    }
    let web = WebLog(log.clone());
    let shown = forward_then_deliver(Some(finished(Some(0))), Some(&os), Some(&web), || {
        sent.lock().expect("log").push("state");
    });
    assert!(!shown, "the OS alert was blocked");
    assert_eq!(*log.lock().expect("log"), vec!["state", "toast", "web"]);
}

#[test]
fn a1_a_refused_finish_sends_exactly_one_fallback_with_the_same_title_and_body() {
    assert_eq!(
        notifications::window::FALLBACK_EVENT,
        "notification-fallback",
        "the typed event the window listens for is pinned"
    );
    let web = WebRecorder::new();
    let task = finished(Some(2));
    assert!(!deliver(Some(&Blocked), Some(web.as_ref()), &task));
    assert_eq!(web.calls(), 1, "exactly one fallback, not one per provider");
    assert_eq!(
        web.last(),
        Some(message(&task)),
        "the fallback carries the same title and body the OS provider was given"
    );
}

#[test]
fn a1_a_shown_finish_sends_no_fallback_event() {
    let os = Recorder::new();
    let web = WebRecorder::new();
    assert!(deliver(
        Some(os.as_ref()),
        Some(web.as_ref()),
        &finished(Some(0))
    ));
    assert_eq!(web.calls(), 0, "no fallback when the OS showed the alert");
    assert_eq!(web.last(), None);
}

#[test]
fn a2_the_delivery_keeps_the_os_wording_the_one_minute_rule_and_the_web_contract() {
    // The one-minute rule and wording are unchanged by the core-owned path.
    assert!(
        notifications::console_finish("console-app:1", Duration::from_millis(59_999), Some(0))
            .is_none()
    );
    let task = with_config_names(
        notifications::console_finish("console-app:1", Duration::from_millis(60_000), Some(0))
            .expect("a minute is enough"),
        Some(&sample_config()),
    );
    let notice = message(&task);
    assert_eq!(notice.title, "Tinkerdeck task finished");
    assert_eq!(notice.body, "Console 1 in Web App succeeded after 1m 0s.");

    // Skipped when the OS show succeeds.
    let web = WebRecorder::new();
    deliver(
        Some(Recorder::new().as_ref()),
        Some(web.as_ref()),
        &long_console(),
    );
    assert_eq!(web.calls(), 0);

    // Fires when the OS show fails, with the same text.
    deliver(Some(&Blocked), Some(web.as_ref()), &long_console());
    assert_eq!(web.calls(), 1);
    assert_eq!(web.last(), Some(message(&long_console())));

    // Fires when no OS notifier is installed at all.
    deliver(None, Some(web.as_ref()), &long_console());
    assert_eq!(web.calls(), 2);
}

#[test]
fn a2_no_capability_grants_the_window_a_notification_permission() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
    assert!(
        !dir.join("notifications.json").exists(),
        "the notification capability is retired; the window has no direct OS toast path"
    );
    let text = std::fs::read_to_string(dir.join("default.json")).expect("the capability exists");
    let json: serde_json::Value =
        serde_json::from_str(&text).expect("the default capability is valid JSON");
    assert_eq!(json["webviews"], serde_json::json!(["main"]));
    let permissions = json["permissions"]
        .as_array()
        .expect("the capability lists permissions");
    for permission in permissions {
        assert!(
            !permission
                .as_str()
                .expect("permissions are strings")
                .starts_with("notification:"),
            "the shared delivery does not grant the window a notification permission"
        );
    }
}

#[test]
fn r6_a_refused_os_alert_still_reaches_the_user_in_the_window() {
    let web = WebRecorder::new();
    let task = long_console();
    assert!(!deliver(Some(&Blocked), Some(web.as_ref()), &task));
    assert_eq!(web.calls(), 1);
    assert_eq!(web.last(), Some(message(&task)));
}

#[test]
fn r6_a_successful_os_show_never_reaches_the_fallback() {
    // Focus Assist can suppress a Windows toast while the OS still reports success; with no
    // failed-show signal the in-app fallback must stay quiet, so the user is never shown twice.
    let os = Recorder::new();
    let web = WebRecorder::new();
    assert!(deliver(
        Some(os.as_ref()),
        Some(web.as_ref()),
        &finished(Some(0))
    ));
    assert_eq!(web.calls(), 0);
}

/// Every file below `dir`, skipping build output directories, so source guards stay bounded.
fn source_files(dir: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if path.is_dir() {
            if name == "node_modules" || name == "target" || name == "dist" {
                continue;
            }
            source_files(&path, out);
        } else {
            out.push(path);
        }
    }
}

#[test]
fn r1_no_window_code_calls_the_os_notification_facility_directly() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("the window sits beside src-tauri")
        .join("src");
    let mut files = Vec::new();
    source_files(&root, &mut files);
    assert!(!files.is_empty(), "the window source tree exists");
    let needles = [
        "@tauri-apps/plugin-notification",
        "plugin-notification",
        "sendNotification",
        "isPermissionGranted",
        "requestPermission",
        "NotificationExt",
        ".notification()",
    ];
    let mut scanned = 0;
    for path in &files {
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
        if !matches!(ext, "ts" | "tsx" | "js" | "jsx" | "json" | "html" | "css") {
            continue;
        }
        scanned += 1;
        let text = std::fs::read_to_string(path).expect("window source is readable");
        for needle in needles {
            assert!(
                !text.contains(needle),
                "{} must not call the OS notification facility directly: found `{needle}` (R1)",
                path.display()
            );
        }
    }
    assert!(scanned > 0, "window source files were scanned");
}

#[test]
fn r1_only_lib_rs_tauri_notifier_calls_the_os_notification_facility() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut files = Vec::new();
    source_files(&root, &mut files);
    let lib_path = root.join("lib.rs");
    let needles = [
        ".notification()",
        "tauri_plugin_notification",
        "NotificationExt",
    ];
    let mut scanned = 0;
    for path in &files {
        if path.extension().and_then(|e| e.to_str()) != Some("rs") || path == &lib_path {
            continue;
        }
        scanned += 1;
        let text = std::fs::read_to_string(path).expect("core source is readable");
        for needle in needles {
            assert!(
                !text.contains(needle),
                "{} must not call the OS notification facility directly; only lib.rs's TauriNotifier may: found `{needle}` (R1)",
                path.display()
            );
        }
    }
    assert!(scanned > 0, "core source files were scanned");

    let lib = std::fs::read_to_string(&lib_path).expect("lib.rs is readable");
    let impl_start = lib
        .find("impl notifications::Notifier for TauriNotifier {")
        .expect("lib.rs wires the one TauriNotifier");
    let impl_end = impl_start
        + lib[impl_start..]
            .find("\n}")
            .expect("the TauriNotifier impl closes");
    let mut show_calls = 0;
    for (pos, _) in lib.match_indices(".notification()") {
        let line_start = lib[..pos].rfind('\n').map(|i| i + 1).unwrap_or(0);
        let line_end = lib[pos..].find('\n').map(|i| pos + i).unwrap_or(lib.len());
        let line = &lib[line_start..line_end];
        if line.contains(".on_action") || line.contains("action.notification()") {
            continue;
        }
        show_calls += 1;
        assert!(
            pos > impl_start && pos < impl_end,
            "lib.rs line `{}` calls the OS notification facility outside TauriNotifier (R1)",
            line.trim()
        );
    }
    assert_eq!(
        show_calls, 1,
        "only TauriNotifier makes one OS toast call through .notification() in the core (R1)"
    );
    let notifier = &lib[impl_start..impl_end];
    assert!(
        notifier.contains(".show()"),
        "TauriNotifier shows the toast through the one OS notifier (R1)"
    );
}
