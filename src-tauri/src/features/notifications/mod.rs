//! Long-task finish notifications (R8, A3, A4).
//!
//! The finish is the trigger: a task's start `Instant` is recorded when the state emitter reports
//! it Running, and at a natural finish (Exited, or exit-0 Detached) the elapsed time is compared
//! with one minute. A user stop raises nothing. The toast itself is best-effort: a missing or
//! blocked notifier is logged and never changes the terminal's state.

pub mod commands;

use crate::logger;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

/// A task must have run at least this long for its finish to raise a notification.
pub const LONG_TASK: Duration = Duration::from_secs(60);

/// What the state observer tells this feature about a terminal.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TaskEvent {
    /// The process reached Running; this is when its clock starts.
    Running,
    /// A natural, non-zero-free end with the real exit code.
    Exited { code: i32 },
    /// A natural exit 0 with a stop command configured (the process ended, the task is dormant).
    Detached,
    /// The developer stopped it, or it is being started/restarted; never a natural finish.
    NotRunning,
}

/// A task that finished after running long enough to be worth a notification.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FinishedTask {
    pub terminal_id: String,
    pub duration_ms: u64,
    pub exit_code: Option<i32>,
}

/// A platform notification, kept plain so it can be checked without a window.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Notification {
    pub title: String,
    pub body: String,
}

/// What actually raises the OS toast. The window wires a Tauri plugin behind this; tests use a
/// recorder or a failing notifier.
pub trait Notifier: Send + Sync {
    fn show(&self, notification: &Notification) -> Result<(), String>;
}

static NOTIFIER: OnceLock<Arc<dyn Notifier>> = OnceLock::new();

/// Install the process-wide notifier once (called by the window wiring). Later calls are ignored.
pub fn install_notifier(notifier: Arc<dyn Notifier>) {
    let _ = NOTIFIER.set(notifier);
}

fn installed() -> Option<&'static Arc<dyn Notifier>> {
    NOTIFIER.get()
}

/// True when the task should be reported: it must have actually run for at least one minute.
pub fn is_long(duration: Duration) -> bool {
    duration >= LONG_TASK
}

fn finished(terminal_id: &str, duration: Duration, exit_code: Option<i32>) -> Option<FinishedTask> {
    if !is_long(duration) {
        return None;
    }
    Some(FinishedTask {
        terminal_id: terminal_id.to_string(),
        duration_ms: duration.as_millis().min(u64::MAX as u128) as u64,
        exit_code,
    })
}

/// A Console command finished after `duration`; notify only when it was long enough (A5).
pub fn console_finished(
    terminal_id: &str,
    duration: Duration,
    exit_code: Option<i32>,
) -> Option<FinishedTask> {
    finished(terminal_id, duration, exit_code)
}

fn human_duration(duration_ms: u64) -> String {
    let total = duration_ms / 1000;
    let minutes = total / 60;
    let seconds = total % 60;
    if minutes == 0 {
        format!("{seconds}s")
    } else {
        format!("{minutes}m {seconds}s")
    }
}

/// The toast text: success or failure when the exit code is known, otherwise only "finished".
pub fn message(task: &FinishedTask) -> Notification {
    let outcome = match task.exit_code {
        Some(0) => "succeeded".to_string(),
        Some(code) => format!("failed with exit code {code}"),
        None => "finished".to_string(),
    };
    Notification {
        title: "Tinkerdeck task finished".to_string(),
        body: format!(
            "{} {} after {}.",
            task.terminal_id,
            outcome,
            human_duration(task.duration_ms)
        ),
    }
}

/// Raise one toast, best-effort. Returns whether it was shown; never panics or delays the caller.
pub fn emit(notifier: &dyn Notifier, task: &FinishedTask) -> bool {
    match notifier.show(&message(task)) {
        Ok(()) => true,
        Err(e) => {
            logger::log(&format!(
                "notification for '{}' was not shown: {e}",
                task.terminal_id
            ));
            false
        }
    }
}

/// Raise through the installed notifier, if any. A task still finishes when this is unavailable.
pub fn emit_installed(task: &FinishedTask) -> bool {
    match installed() {
        Some(notifier) => emit(notifier.as_ref(), task),
        None => {
            logger::log("notification not available in this build; the task still finished");
            false
        }
    }
}

/// Per-terminal start times, held only in memory and only while a task runs (A4).
#[derive(Default)]
pub struct TaskNotifications {
    starts: Mutex<HashMap<String, Instant>>,
}

impl TaskNotifications {
    pub fn new() -> Self {
        Self::default()
    }

    /// Feed one state change; returns the finished task when this transition is the natural finish
    /// of a long-running task. The start is forgotten either way, so a finish notifies at most once.
    pub fn observe(
        &self,
        terminal_id: &str,
        event: TaskEvent,
        at: Instant,
    ) -> Option<FinishedTask> {
        match event {
            TaskEvent::Running => {
                self.starts.lock().insert(terminal_id.to_string(), at);
                None
            }
            TaskEvent::Exited { code } => {
                let start = self.starts.lock().remove(terminal_id)?;
                finished(terminal_id, at.saturating_duration_since(start), Some(code))
            }
            TaskEvent::Detached => {
                let start = self.starts.lock().remove(terminal_id)?;
                finished(terminal_id, at.saturating_duration_since(start), Some(0))
            }
            TaskEvent::NotRunning => {
                self.starts.lock().remove(terminal_id);
                None
            }
        }
    }
}
