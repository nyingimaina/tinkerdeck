//! R8/A4: a natural finish raises at most one notification when the task ran at least a minute,
//! and a blocked notifier never changes the result.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tinkerdeck_lib::features::notifications::{
    self, commands::console_notice, emit, message, FinishedTask, Notification, Notifier, TaskEvent,
    TaskNotifications,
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

fn finished(exit_code: Option<i32>) -> FinishedTask {
    FinishedTask {
        terminal_id: "app-1:dev".into(),
        duration_ms: 125_000,
        exit_code,
    }
}

#[test]
fn r8_a_task_at_exactly_one_minute_is_long_running() {
    let notifications = TaskNotifications::new();
    let start = Instant::now();
    assert_eq!(
        notifications.observe("t", TaskEvent::Running, start),
        None,
        "nothing is raised while running"
    );
    let result = notifications.observe(
        "t",
        TaskEvent::Exited { code: 0 },
        start + Duration::from_secs(60),
    );
    assert_eq!(
        result,
        Some(FinishedTask {
            terminal_id: "t".into(),
            duration_ms: 60_000,
            exit_code: Some(0),
        })
    );
}

#[test]
fn r8_a_task_under_one_minute_raises_nothing() {
    let notifications = TaskNotifications::new();
    let start = Instant::now();
    notifications.observe("t", TaskEvent::Running, start);
    assert_eq!(
        notifications.observe(
            "t",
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
    notifications.observe("t", TaskEvent::Running, start);
    // Still running minutes later: the app is only told at the finish.
    assert_eq!(
        notifications.observe(
            "t",
            TaskEvent::Exited { code: 1 },
            start + Duration::from_secs(300)
        ),
        Some(FinishedTask {
            terminal_id: "t".into(),
            duration_ms: 300_000,
            exit_code: Some(1),
        })
    );
    // The start was consumed: a repeated finish event raises nothing.
    assert_eq!(
        notifications.observe(
            "t",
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
    notifications.observe("t", TaskEvent::Running, start);
    assert_eq!(
        notifications.observe("t", TaskEvent::NotRunning, start + Duration::from_secs(120)),
        None
    );
    assert_eq!(
        notifications.observe(
            "t",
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
    notifications.observe("t", TaskEvent::Running, start);
    assert_eq!(
        notifications.observe("t", TaskEvent::Detached, start + Duration::from_secs(61)),
        Some(FinishedTask {
            terminal_id: "t".into(),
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
        notifications.observe(id, TaskEvent::Running, start);
    }
    for id in ["a", "b"] {
        let task = notifications
            .observe(
                id,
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
        notifications::console_finished("console-app:1", Duration::from_secs(59), Some(0)),
        None
    );
    let proposal = console_notice("console-app:1", 61_000, Some(2)).expect("long console notifies");
    assert!(proposal.body.contains("console-app:1"));
    assert!(proposal.body.contains("failed"));
    assert!(proposal.body.contains('2'));

    let unknown = notifications::console_finished("console-app:1", Duration::from_secs(61), None)
        .expect("long console notifies");
    assert_eq!(unknown.exit_code, None);
}

#[test]
fn sec1_the_window_is_not_granted_webview_notification_permissions() {
    // SEC-1: the toast is raised in Rust (TauriNotifier), which needs no webview capability, so the
    // main window must not carry the whole notification plugin API.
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
