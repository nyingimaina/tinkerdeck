//! R8/A4: a natural finish raises at most one notification when the task ran at least a minute,
//! and a blocked notifier never changes the result. R10/A1/A2: the toast names the task and its
//! workspace, cleans the names and never carries output, environment values or secrets.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tinkerdeck_lib::features::notifications::{
    self, commands, commands::console_notice, emit, message, FinishedTask, Notification, Notifier,
    TaskEvent, TaskNotifications,
};

struct Recorder {
    calls: AtomicUsize,
}

impl Recorder {
    fn new() -> Arc<Self> {
        Arc::new(Self {
            calls: AtomicUsize::new(0),
        })
    }
}

impl Notifier for Recorder {
    fn show(&self, _notification: &Notification) -> Result<(), String> {
        self.calls.fetch_add(1, Ordering::SeqCst);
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
        workspace_id: Some("app-1".into()),
        task_name: Some("Dev server".into()),
        workspace_name: Some("Web App".into()),
        duration_ms: 125_000,
        exit_code,
    }
}

fn long_console() -> FinishedTask {
    notifications::console_finished(
        "console-app:1",
        Some("Console 1"),
        Some("Web App"),
        Duration::from_secs(61),
        Some(0),
    )
    .expect("a long Console command notifies")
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
fn r8_a_console_finish_under_a_minute_raises_nothing_and_a_long_one_carries_the_code() {
    assert_eq!(
        notifications::console_finished(
            "console-app:1",
            Some("Console 1"),
            Some("Web App"),
            Duration::from_secs(59),
            Some(0)
        ),
        None
    );
    let proposal = console_notice(
        "console-app:1",
        Some("Console 1"),
        Some("Web App"),
        61_000,
        Some(2),
    )
    .expect("long console notifies");
    assert!(proposal.body.contains("Console 1"), "{}", proposal.body);
    assert!(proposal.body.contains("failed"), "{}", proposal.body);
    assert!(proposal.body.contains('2'), "{}", proposal.body);

    let unknown = notifications::console_finished(
        "console-app:1",
        Some("Console 1"),
        Some("Web App"),
        Duration::from_secs(61),
        None,
    )
    .expect("long console notifies");
    assert_eq!(unknown.exit_code, None);
}

#[test]
fn r10_a_console_finish_names_the_task_and_workspace_from_the_window() {
    let task = long_console();
    assert_eq!(task.task_name.as_deref(), Some("Console 1"));
    assert_eq!(task.workspace_name.as_deref(), Some("Web App"));
    let note = message(&task);
    assert!(note.body.contains("Console 1"), "{}", note.body);
    assert!(note.body.contains("Web App"), "{}", note.body);
    assert!(note.body.contains("succeeded"), "{}", note.body);
}

#[test]
fn r10_an_app_started_finish_uses_its_ids_and_states_success_or_failure() {
    let notifications = TaskNotifications::new();
    let start = Instant::now();
    notifications.observe("app-1:dev", "app-1", TaskEvent::Running, start);
    let task = notifications
        .observe(
            "app-1:dev",
            "app-1",
            TaskEvent::Exited { code: 2 },
            start + Duration::from_secs(61),
        )
        .expect("long task notifies");
    assert_eq!(task.terminal_id, "app-1:dev");
    assert_eq!(task.workspace_id.as_deref(), Some("app-1"));
    assert_eq!(task.task_name, None, "the core holds no display name");
    let note = message(&task);
    assert!(note.body.contains("app-1:dev"), "{}", note.body);
    assert!(note.body.contains("app-1"), "{}", note.body);
    assert!(note.body.contains("failed"), "{}", note.body);
    assert!(note.body.contains('2'), "{}", note.body);
}

#[test]
fn r10_an_unknown_exit_code_says_finished_without_a_verdict() {
    let task = notifications::console_finished(
        "console-app:1",
        Some("Console 1"),
        Some("Web App"),
        Duration::from_secs(61),
        None,
    )
    .expect("long Console command notifies");
    let body = message(&task).body;
    assert!(body.contains("finished"), "{body}");
    assert!(!body.contains("succeeded"), "{body}");
    assert!(!body.contains("failed"), "{body}");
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
fn a1_a_console_finish_carries_the_names_the_window_holds() {
    let task = long_console();
    assert_eq!(task.task_name.as_deref(), Some("Console 1"));
    assert_eq!(task.workspace_name.as_deref(), Some("Web App"));
    assert_eq!(task.workspace_id.as_deref(), Some("app"));
}

#[test]
fn a1_an_app_started_finish_keeps_its_terminal_and_workspace_ids() {
    let notifications = TaskNotifications::new();
    let start = Instant::now();
    notifications.observe("app-1:dev", "app-1", TaskEvent::Running, start);
    let task = notifications
        .observe(
            "app-1:dev",
            "app-1",
            TaskEvent::Exited { code: 0 },
            start + Duration::from_secs(61),
        )
        .expect("long task notifies");
    assert_eq!(task.terminal_id, "app-1:dev");
    assert_eq!(task.workspace_id.as_deref(), Some("app-1"));
    assert_eq!(task.task_name, None);
    assert_eq!(task.workspace_name, None);
}

#[test]
fn a1_a_missing_display_name_falls_back_to_the_stable_id_and_still_finishes() {
    let task = notifications::console_finished(
        "console-app:1",
        Some("   "),
        Some(""),
        Duration::from_secs(61),
        Some(0),
    )
    .expect("a missing name never blocks the finish");
    let body = message(&task).body;
    assert!(body.contains("console-app:1"), "{body}");
    assert!(body.contains(" in app "), "{body}");
    assert!(body.contains("succeeded"), "{body}");
}

#[test]
fn a2_a_name_longer_than_the_limit_is_shortened_with_an_ellipsis() {
    let long = "x".repeat(80);
    let cleaned = notifications::clean_name(&long);
    assert_eq!(cleaned.chars().count(), notifications::NAME_LIMIT);
    assert!(cleaned.ends_with('…'), "{cleaned}");
    assert!(cleaned
        .chars()
        .take(notifications::NAME_LIMIT - 1)
        .all(|c| c == 'x'));
}

#[test]
fn a2_a_very_long_name_is_cleaned_to_the_display_cap_without_building_it_all() {
    let long = "y".repeat(100_000);
    let cleaned = notifications::clean_name(&long);
    assert_eq!(cleaned.chars().count(), notifications::NAME_LIMIT);
    assert!(cleaned.ends_with('…'), "the cap adds an ellipsis");
    assert!(cleaned
        .chars()
        .take(notifications::NAME_LIMIT - 1)
        .all(|c| c == 'y'));
}

#[test]
fn a2_a_name_exactly_at_the_display_cap_is_kept_whole() {
    let exact = "x".repeat(notifications::NAME_LIMIT);
    assert_eq!(notifications::clean_name(&exact), exact);
}

#[test]
fn sec1_the_finish_command_bounds_the_names_and_ids_it_accepts() {
    let huge = "z".repeat(50_000);
    let name = commands::bounded_name(Some(&huge)).expect("a supplied name is bounded");
    assert_eq!(name.chars().count(), commands::MAX_NAME_CHARS);
    assert_eq!(
        commands::bounded_id(&huge).chars().count(),
        commands::MAX_ID_CHARS
    );
    assert!(commands::bounded_name(None).is_none());
}

#[test]
fn a2_control_characters_and_repeated_whitespace_are_cleaned_before_display() {
    let task = notifications::console_finished(
        "console-app:1",
        Some("  My\u{7}   Task\t\n"),
        Some("\u{1}Web    App "),
        Duration::from_secs(61),
        Some(0),
    )
    .expect("long Console command notifies");
    assert_eq!(
        message(&task).body,
        "My Task in Web App succeeded after 1m 1s."
    );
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
        notifications::console_finished(
            "console-app:1",
            Some("Console 2"),
            Some("Web App"),
            Duration::from_secs(90),
            Some(1),
        )
        .expect("long Console command notifies"),
    ];
    for task in &tasks {
        assert!(emit(recorder.as_ref(), task));
    }
    assert_eq!(recorder.calls.load(Ordering::SeqCst), 2);
}

#[test]
fn r12_the_main_window_gets_only_the_narrow_notification_permission() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
    let text =
        std::fs::read_to_string(dir.join("notifications.json")).expect("the capability exists");
    let json: serde_json::Value =
        serde_json::from_str(&text).expect("the notification capability is valid JSON");
    assert_eq!(json["windows"], serde_json::json!(["main"]));
    assert_eq!(
        json["permissions"],
        serde_json::json!(["notification:allow-notify"]),
        "only the narrow notification permission may be granted"
    );
}

#[test]
fn sec1_the_window_is_not_granted_webview_notification_permissions() {
    // SEC-1: the toast is raised in Rust (TauriNotifier), which needs no webview capability, so the
    // default capability must not carry the whole notification plugin API.
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities/default.json");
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
}
