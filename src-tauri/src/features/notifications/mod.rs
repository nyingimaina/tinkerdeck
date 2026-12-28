//! Long-task finish notifications (R8, A3, A4).
//!
//! The finish is the trigger: a task's start `Instant` is recorded when the state emitter reports
//! it Running, and at a natural finish (Exited, or exit-0 Detached) the elapsed time is compared
//! with one minute. A user stop raises nothing. The toast itself is best-effort: a missing or
//! blocked notifier is logged and never changes the terminal's state.

pub mod balloon;
pub mod commands;
pub mod osc;
pub mod prompt;
pub mod window;

use crate::logger;
use crate::model::{self, Config};
use parking_lot::{Condvar, Mutex};
use std::collections::{HashMap, VecDeque};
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
/// Display names are resolved in the core from the saved config (R3); they stay optional so a
/// missing name falls back to its stable id instead of blocking the finish.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FinishedTask {
    pub terminal_id: String,
    /// The workspace the task belongs to, when known. An app-started terminal always carries it;
    /// a Console derives it from its id.
    pub workspace_id: Option<String>,
    /// The display name resolved from the core config, or `None` to fall back to the id.
    pub task_name: Option<String>,
    /// The workspace display name resolved from the core config, or `None` to fall back to the id.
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

/// A Console command finished after `duration`; notify only when it was long enough (R2, R5).
/// The display names are resolved later from the core config, never supplied by the window.
pub fn console_finish(
    terminal_id: &str,
    duration: Duration,
    exit_code: Option<i32>,
) -> Option<FinishedTask> {
    finished(
        terminal_id,
        model::console_workspace_id(terminal_id),
        duration,
        exit_code,
    )
}

/// Compatibility shim for the existing prompt-notification characterization test: the old
/// window-supplied names are ignored and the core still resolves names from config (R3, R5).
/// New code calls [`console_finish`].
pub fn console_finished(
    terminal_id: &str,
    _task_name: Option<&str>,
    _workspace_name: Option<&str>,
    duration: Duration,
    exit_code: Option<i32>,
) -> Option<FinishedTask> {
    console_finish(terminal_id, duration, exit_code)
}

/// Resolve the task and workspace display names from the saved config (R3, A3).
///
/// An interactive Console has no saved terminal record: its task label is the console definition
/// name (`Console N`) and its workspace name is the saved workspace's. An app-started terminal
/// takes the saved terminal name and saved workspace name. Any missing or cleaned-empty name is
/// left as `None`, so [`message`] falls back to the raw id.
pub fn names_from_config(
    config: &Config,
    terminal_id: &str,
    workspace_id: Option<&str>,
) -> (Option<String>, Option<String>) {
    if let Some(workspace) = model::console_workspace_id(terminal_id) {
        let task_name = Some(model::console_def_with_id(terminal_id).name);
        let workspace_name = config
            .workspaces
            .iter()
            .find(|w| w.id == workspace)
            .map(|w| w.name.clone());
        return (task_name, workspace_name);
    }
    let workspace = workspace_id.and_then(|id| config.workspaces.iter().find(|w| w.id == id));
    let task_name = workspace
        .and_then(|w| w.terminals.iter().find(|t| t.id == terminal_id))
        .map(|t| t.name.clone());
    let workspace_name = workspace.map(|w| w.name.clone());
    (task_name, workspace_name)
}

/// Attach the core-config display names to a finished task (R3). A Console still gets its
/// `Console N` label when no config is available; other labels then fall back to their ids.
pub fn with_config_names(mut task: FinishedTask, config: Option<&Config>) -> FinishedTask {
    if let Some(workspace) = model::console_workspace_id(&task.terminal_id) {
        if task.workspace_id.is_none() {
            task.workspace_id = Some(workspace.to_string());
        }
        task.task_name = Some(model::console_def_with_id(&task.terminal_id).name);
        task.workspace_name = config
            .and_then(|config| config.workspaces.iter().find(|w| w.id == workspace))
            .map(|w| w.name.clone());
        return task;
    }
    match config {
        Some(config) => {
            let (task_name, workspace_name) =
                names_from_config(config, &task.terminal_id, task.workspace_id.as_deref());
            task.task_name = task_name;
            task.workspace_name = workspace_name;
        }
        None => {
            task.task_name = None;
            task.workspace_name = None;
        }
    }
    task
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
        // Interactive Consoles have exactly one delivery path: the Rust-parsed OSC marks (R2).
        // Their state transitions are ignored so a Console finish can never notify twice.
        if model::console_workspace_id(terminal_id).is_some() {
            return None;
        }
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

/// The most finished tasks waiting behind the one being delivered; a flood of finishes cannot grow
/// memory without limit (A2).
pub const FINISH_PENDING_LIMIT: usize = 64;

type FinishDeliverer = Arc<dyn Fn(&FinishedTask) + Send + Sync>;

struct WorkerInner {
    pending: VecDeque<FinishedTask>,
    closed: bool,
}

struct WorkerShared {
    inner: Mutex<WorkerInner>,
    wake: Condvar,
    deliver: FinishDeliverer,
}

/// One lazily started background worker with a bounded queue: toast delivery never runs on the
/// PTY reader or the state observer thread, and a slow or failing notifier cannot hold either up
/// (R4, A2).
pub struct FinishDeliveryWorker {
    shared: Arc<WorkerShared>,
}

impl FinishDeliveryWorker {
    /// Start the one worker thread; returns `None` when the thread cannot be created.
    pub fn new<F>(deliver: F) -> Option<Self>
    where
        F: Fn(&FinishedTask) + Send + Sync + 'static,
    {
        let shared = Arc::new(WorkerShared {
            inner: Mutex::new(WorkerInner {
                pending: VecDeque::new(),
                closed: false,
            }),
            wake: Condvar::new(),
            deliver: Arc::new(deliver),
        });
        let worker_shared = Arc::clone(&shared);
        std::thread::Builder::new()
            .name("finish-notify".to_string())
            .spawn(move || worker_loop(worker_shared))
            .ok()?;
        Some(Self { shared })
    }

    /// Queue one finish without blocking on the notifier. A full queue drops the new finish so
    /// memory stays bounded; the terminal itself is unaffected.
    pub fn enqueue(&self, task: FinishedTask) -> bool {
        let mut inner = self.shared.inner.lock();
        if inner.closed || inner.pending.len() >= FINISH_PENDING_LIMIT {
            return false;
        }
        inner.pending.push_back(task);
        self.shared.wake.notify_one();
        true
    }
}

impl Drop for FinishDeliveryWorker {
    fn drop(&mut self) {
        let mut inner = self.shared.inner.lock();
        inner.closed = true;
        inner.pending.clear();
        self.shared.wake.notify_all();
    }
}

fn worker_loop(shared: Arc<WorkerShared>) {
    loop {
        let task = {
            let mut inner = shared.inner.lock();
            loop {
                if let Some(task) = inner.pending.pop_front() {
                    break task;
                }
                if inner.closed {
                    return;
                }
                shared.wake.wait(&mut inner);
            }
        };
        let deliver = Arc::clone(&shared.deliver);
        let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| deliver(&task)));
        if outcome.is_err() {
            logger::log("finish notification delivery failed unexpectedly");
        }
    }
}

/// The single core authority for finish notifications (R1, R2, R3, R4, A2).
///
/// It owns the per-terminal clocks, resolves display names from the core config and hands every
/// accepted finish to the bounded [`FinishDeliveryWorker`]. For app-started terminals the state
/// transitions are the one path; for interactive Consoles the Rust-parsed OSC marks are the one
/// path.
pub struct NotificationCore {
    tasks: TaskNotifications,
    worker: Option<FinishDeliveryWorker>,
}

impl Default for NotificationCore {
    fn default() -> Self {
        Self::new()
    }
}

impl NotificationCore {
    /// The production core: every finish goes through the installed OS notifier first with the
    /// in-app fallback only on error or absence (R4).
    pub fn new() -> Self {
        Self::with_deliverer(|task| {
            deliver_installed(task);
        })
    }

    /// A core with a custom delivery sink, used to check ordering and background delivery.
    pub fn with_deliverer<F>(deliver: F) -> Self
    where
        F: Fn(&FinishedTask) + Send + Sync + 'static,
    {
        let worker = FinishDeliveryWorker::new(deliver);
        if worker.is_none() {
            logger::log("finish notification worker could not start");
        }
        NotificationCore {
            tasks: TaskNotifications::new(),
            worker,
        }
    }

    /// Record one state transition without resolving names yet, so a caller can forward the
    /// window update before doing any config read or toast work (R4, A2).
    pub fn observe_event(
        &self,
        terminal_id: &str,
        workspace_id: &str,
        event: TaskEvent,
        at: Instant,
    ) -> Option<FinishedTask> {
        self.tasks.observe(terminal_id, workspace_id, event, at)
    }

    /// Record one state transition and resolve its display names from the config (R2, R3).
    pub fn observe_state(
        &self,
        config: Option<&Config>,
        terminal_id: &str,
        workspace_id: &str,
        event: TaskEvent,
        at: Instant,
    ) -> Option<FinishedTask> {
        self.observe_event(terminal_id, workspace_id, event, at)
            .map(|task| with_config_names(task, config))
    }

    /// Build a finish for a long Console command detected from its OSC marks (R2, R3, R5).
    pub fn console_finish(
        &self,
        config: Option<&Config>,
        terminal_id: &str,
        duration: Duration,
        exit_code: Option<i32>,
    ) -> Option<FinishedTask> {
        console_finish(terminal_id, duration, exit_code).map(|task| with_config_names(task, config))
    }

    /// Queue one finished task on the background worker (R4, A2).
    pub fn enqueue(&self, task: FinishedTask) -> bool {
        match &self.worker {
            Some(worker) => worker.enqueue(task),
            None => {
                logger::log("finish notification worker unavailable");
                false
            }
        }
    }

    /// Forward a state change to the window, then queue the toast (R4, A2). The window update
    /// always runs first; a missing finish still forwards the state with no toast attempted.
    pub fn forward_then_deliver<F: FnOnce()>(
        &self,
        task: Option<FinishedTask>,
        forward: F,
    ) -> bool {
        forward();
        match task {
            Some(task) => self.enqueue(task),
            None => false,
        }
    }
}
