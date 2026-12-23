//! Long-task finish notifications (R8, A3, A4).
//!
//! The finish is the trigger: a task's start `Instant` is recorded when the state emitter reports
//! it Running, and at a natural finish (Exited, or exit-0 Detached) the elapsed time is compared
//! with one minute. A user stop raises nothing. The toast itself is best-effort: a missing or
//! blocked notifier is logged and never changes the terminal's state.

pub mod balloon;
pub mod commands;
pub mod prompt;
pub mod window;

use crate::logger;
use crate::model;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

/// A task must have run at least this long for its finish to raise a notification.
pub const LONG_TASK: Duration = Duration::from_secs(60);

/// The most characters of a task or workspace name kept on a toast; longer names get an ellipsis.
pub const NAME_LIMIT: usize = 48;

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
///
/// A Console's display names come from the window that ran the command; an app-started terminal
/// only has the ids the core already holds. Either name is optional so a missing one falls back to
/// its stable id instead of blocking the finish (R10, A1).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FinishedTask {
    pub terminal_id: String,
    /// The workspace the task belongs to, when known. An app-started terminal always carries it;
    /// a Console finish may not (the window supplies its workspace display name instead).
    pub workspace_id: Option<String>,
    /// The human-readable task name the window supplied (Console); absent for app-started tasks.
    pub task_name: Option<String>,
    /// The human-readable workspace name the window supplied (Console); absent for app-started.
    pub workspace_name: Option<String>,
    pub duration_ms: u64,
    pub exit_code: Option<i32>,
}

/// A platform notification, kept plain so it can be checked without a window.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Notification {
    pub title: String,
    pub body: String,
    /// A fixed platform identifier for a toast whose click must be recognized; `None` lets the
    /// plugin pick one (the existing finish toasts).
    pub id: Option<i32>,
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

/// The notifier the window wiring installed, if any, for callers that order the window's state
/// update before the toast (R12).
pub fn installed_notifier() -> Option<&'static dyn Notifier> {
    NOTIFIER.get().map(|notifier| notifier.as_ref())
}

/// What draws an in-app (web) fallback notice inside the window. The window wires a Tauri event
/// emitter behind this; tests use a recorder (R5, R6).
pub trait InAppNotifier: Send + Sync {
    fn show(&self, notification: &Notification) -> Result<(), String>;
}

static IN_APP_NOTIFIER: OnceLock<Arc<dyn InAppNotifier>> = OnceLock::new();

/// Install the process-wide in-app provider once (called by the window wiring). Later calls are
/// ignored (R5, R6).
pub fn install_in_app_notifier(notifier: Arc<dyn InAppNotifier>) {
    let _ = IN_APP_NOTIFIER.set(notifier);
}

fn installed_in_app() -> Option<&'static dyn InAppNotifier> {
    IN_APP_NOTIFIER.get().map(|notifier| notifier.as_ref())
}

/// True when the task should be reported: it must have actually run for at least one minute.
pub fn is_long(duration: Duration) -> bool {
    duration >= LONG_TASK
}

fn finished(
    terminal_id: &str,
    workspace_id: Option<&str>,
    duration: Duration,
    exit_code: Option<i32>,
) -> Option<FinishedTask> {
    if !is_long(duration) {
        return None;
    }
    Some(FinishedTask {
        terminal_id: terminal_id.to_string(),
        workspace_id: workspace_id.map(str::to_string),
        task_name: None,
        workspace_name: None,
        duration_ms: duration.as_millis().min(u64::MAX as u128) as u64,
        exit_code,
    })
}

/// A Console command finished after `duration`; notify only when it was long enough (A5). The
/// window supplies the display names it already holds (R10, A1).
pub fn console_finished(
    terminal_id: &str,
    task_name: Option<&str>,
    workspace_name: Option<&str>,
    duration: Duration,
    exit_code: Option<i32>,
) -> Option<FinishedTask> {
    finished(
        terminal_id,
        model::console_workspace_id(terminal_id),
        duration,
        exit_code,
    )
    .map(|mut task| {
        task.task_name = task_name.map(str::to_string);
        task.workspace_name = workspace_name.map(str::to_string);
        task
    })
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

/// Clean a user-supplied display name for a toast: trim, drop control characters, collapse runs of
/// whitespace into one space and cap the result with an ellipsis (A2). The built string never grows
/// past `NAME_LIMIT`: once the next visible character would exceed it, the remaining input is only
/// checked for truncation and the ellipsis is appended.
pub fn clean_name(raw: &str) -> String {
    let mut out = String::with_capacity(NAME_LIMIT);
    let mut used = 0usize;
    let mut pending_space = false;
    let mut truncated = false;
    for ch in raw.chars() {
        if ch.is_whitespace() {
            pending_space = used != 0;
            continue;
        }
        if ch.is_control() {
            continue;
        }
        let extra = if pending_space { 2 } else { 1 };
        if used + extra > NAME_LIMIT {
            truncated = true;
            break;
        }
        if pending_space {
            out.push(' ');
            used += 1;
            pending_space = false;
        }
        out.push(ch);
        used += 1;
    }
    if truncated {
        let mut capped: String = out.chars().take(NAME_LIMIT - 1).collect();
        capped.push('…');
        capped
    } else {
        out
    }
}

fn display_or(name: Option<&str>, fallback: &str) -> String {
    match name.map(clean_name) {
        Some(cleaned) if !cleaned.is_empty() => cleaned,
        _ => clean_name(fallback),
    }
}

/// The toast text: only the task name, workspace name, outcome and duration. Success or failure is
/// stated when the exit code is known, otherwise the task only "finished" (R10, A2).
pub fn message(task: &FinishedTask) -> Notification {
    let outcome = match task.exit_code {
        Some(0) => "succeeded".to_string(),
        Some(code) => format!("failed with exit code {code}"),
        None => "finished".to_string(),
    };
    let task_name = display_or(task.task_name.as_deref(), &task.terminal_id);
    let workspace_name = display_or(
        task.workspace_name.as_deref(),
        task.workspace_id.as_deref().unwrap_or(""),
    );
    let body = if workspace_name.is_empty() {
        format!(
            "{task_name} {outcome} after {}.",
            human_duration(task.duration_ms)
        )
    } else {
        format!(
            "{task_name} in {workspace_name} {outcome} after {}.",
            human_duration(task.duration_ms)
        )
    };
    Notification {
        title: "Tinkerdeck task finished".to_string(),
        body,
        id: None,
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

/// Deliver one finish through the shared providers (R5, R6). The OS provider is the default: it is
/// tried once, and only when it reports the alert was not shown (an error, or no OS notifier
/// installed at all) is the same title and body handed to the in-app (web) provider. Returns
/// whether the OS provider showed the alert.
pub fn deliver(
    os: Option<&dyn Notifier>,
    web: Option<&dyn InAppNotifier>,
    task: &FinishedTask,
) -> bool {
    let notification = message(task);
    let shown = match os {
        Some(notifier) => match notifier.show(&notification) {
            Ok(()) => true,
            Err(e) => {
                logger::log(&format!(
                    "notification for '{}' was not shown: {e}",
                    task.terminal_id
                ));
                false
            }
        },
        None => {
            logger::log("notification not available in this build; trying the in-app fallback");
            false
        }
    };
    if !shown {
        match web {
            Some(notifier) => {
                if let Err(e) = notifier.show(&notification) {
                    logger::log(&format!(
                        "in-app notification for '{}' was not shown: {e}",
                        task.terminal_id
                    ));
                }
            }
            None => logger::log("in-app notification not available in this build"),
        }
    }
    shown
}

/// Deliver through the installed providers, if any. A task still finishes when they are missing
/// (R5, R6).
pub fn deliver_installed(task: &FinishedTask) -> bool {
    deliver(installed_notifier(), installed_in_app(), task)
}

/// Forward a state change to the window, then deliver the finish through the shared providers
/// (R5, R6, R12). The forward always runs first, so a slow, blocked or missing provider can never
/// hold up the window's state update.
pub fn forward_then_deliver<F: FnOnce()>(
    task: Option<FinishedTask>,
    os: Option<&dyn Notifier>,
    web: Option<&dyn InAppNotifier>,
    forward: F,
) -> bool {
    forward();
    let Some(task) = task else { return false };
    deliver(os, web, &task)
}

/// Forward a finish to the window, then deliver it through the installed providers (R5, R6, R12).
pub fn forward_then_deliver_installed<F: FnOnce()>(task: Option<FinishedTask>, forward: F) -> bool {
    forward_then_deliver(task, installed_notifier(), installed_in_app(), forward)
}

/// Forward a state change to the window, then raise the finish toast (R12). The forward always runs
/// first, so a slow, blocked or missing notifier can never hold up the window's state update; a
/// toast failure is only logged. When there is no finish (a short task or a user stop) the state is
/// still forwarded and no toast is attempted. Returns whether a toast was shown.
pub fn forward_then_notify<F: FnOnce()>(
    task: Option<FinishedTask>,
    notifier: Option<&dyn Notifier>,
    forward: F,
) -> bool {
    forward();
    let Some(task) = task else { return false };
    match notifier {
        Some(notifier) => emit(notifier, &task),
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

    /// Feed one state change from the core's single observer, which already carries the workspace
    /// id. Returns the finished task when this transition is the natural finish of a long-running
    /// task. The start is forgotten either way, so a finish notifies at most once (R10, A1).
    pub fn observe(
        &self,
        terminal_id: &str,
        workspace_id: &str,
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
                finished(
                    terminal_id,
                    Some(workspace_id),
                    at.saturating_duration_since(start),
                    Some(code),
                )
            }
            TaskEvent::Detached => {
                let start = self.starts.lock().remove(terminal_id)?;
                finished(
                    terminal_id,
                    Some(workspace_id),
                    at.saturating_duration_since(start),
                    Some(0),
                )
            }
            TaskEvent::NotRunning => {
                self.starts.lock().remove(terminal_id);
                None
            }
        }
    }
}
