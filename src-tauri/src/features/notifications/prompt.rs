//! OS notification for a terminal waiting for input (R2).
//!
//! The notice is built from the cleaned terminal and workspace display names only: the input
//! type has no prompt, option or answer field, so nothing sensitive can reach the OS toast,
//! notification history or logs. Delivery is best-effort and never blocks the prompt event or
//! the window's side-pane form; failures are logged by terminal id only.

use super::{display_or, installed_notifier, Notification, Notifier};
use crate::logger;
use crate::model::Config;
use std::collections::{HashSet, VecDeque};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

/// The fixed toast identifier used to recognize a click on a waiting-terminal notification.
pub const PROMPT_NOTIFICATION_ID: i32 = 697;

/// The only inputs a waiting-terminal toast may carry: stable ids and display names.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PromptNotice {
    pub terminal_id: String,
    pub workspace_id: String,
    pub terminal_name: Option<String>,
    pub workspace_name: Option<String>,
}

/// A notice with no display names yet; the ids are used as the fallback labels.
pub fn notice_for(terminal_id: &str, workspace_id: &str) -> PromptNotice {
    PromptNotice {
        terminal_id: terminal_id.to_string(),
        workspace_id: workspace_id.to_string(),
        terminal_name: None,
        workspace_name: None,
    }
}

/// Resolve the configured terminal and workspace names for a prompt event (a rare, bounded read).
pub fn notice_from_config(config: &Config, terminal_id: &str, workspace_id: &str) -> PromptNotice {
    let workspace = config.workspaces.iter().find(|w| w.id == workspace_id);
    let terminal = workspace.and_then(|w| w.terminals.iter().find(|t| t.id == terminal_id));
    PromptNotice {
        terminal_id: terminal_id.to_string(),
        workspace_id: workspace_id.to_string(),
        terminal_name: terminal.map(|t| t.name.clone()),
        workspace_name: workspace.map(|w| w.name.clone()),
    }
}

/// The toast text: only cleaned, bounded terminal and workspace names; never prompt content.
pub fn message(notice: &PromptNotice) -> Notification {
    let terminal = display_or(notice.terminal_name.as_deref(), &notice.terminal_id);
    let workspace = display_or(notice.workspace_name.as_deref(), &notice.workspace_id);
    let body = if workspace.is_empty() {
        terminal
    } else {
        format!("{terminal} in {workspace}")
    };
    Notification {
        title: "Tinkerdeck requires user input".to_string(),
        body,
        id: Some(PROMPT_NOTIFICATION_ID),
    }
}

/// True only for a click on the waiting-terminal toast; finish toasts keep their own ids.
pub fn is_prompt_click(action_id: &str, notification_id: Option<i32>) -> bool {
    (action_id == "tap" || action_id == "default")
        && notification_id == Some(PROMPT_NOTIFICATION_ID)
}

/// Raise one waiting-terminal toast, best-effort. Returns whether it was shown; a failure logs
/// only the terminal id, never a display name or prompt content.
pub fn emit(notifier: &dyn Notifier, notice: &PromptNotice) -> bool {
    match notifier.show(&message(notice)) {
        Ok(()) => true,
        Err(_) => {
            logger::log(&format!(
                "prompt notification for '{}' was not shown",
                notice.terminal_id
            ));
            false
        }
    }
}

/// Deliver through the installed notifier when present; without one the side-pane still works.
pub fn deliver(notifier: Option<&dyn Notifier>, notice: &PromptNotice) -> bool {
    match notifier {
        Some(notifier) => emit(notifier, notice),
        None => {
            logger::log(&format!(
                "prompt notification for '{}' not available in this build",
                notice.terminal_id
            ));
            false
        }
    }
}

/// Deliver through the process-wide installed notifier.
pub fn deliver_installed(notice: &PromptNotice) -> bool {
    deliver(installed_notifier(), notice)
}

/// The most distinct waiting-terminal toasts kept pending behind the one being shown.
pub const PENDING_LIMIT: usize = 32;

/// Minimum spacing between two toast deliveries from the worker, so a script looping on a hooked
/// input call cannot flood the notification centre.
pub const MIN_SPACING: Duration = Duration::from_millis(100);

type Deliverer = Arc<dyn Fn(&PromptNotice) + Send + Sync>;

struct Inner {
    pending: VecDeque<PromptNotice>,
    active: HashSet<(String, String)>,
    closed: bool,
}

struct Shared {
    inner: Mutex<Inner>,
    wake: Condvar,
    deliver: Deliverer,
}

/// One lazily started background worker with a bounded, coalescing queue: at most one delivery
/// runs at a time, at most `PENDING_LIMIT` distinct terminals wait behind it, and a notice for a
/// terminal that is already queued or in flight is merged into the pending one.
pub struct PromptQueue {
    shared: Arc<Shared>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn notice_key(notice: &PromptNotice) -> (String, String) {
    (notice.terminal_id.clone(), notice.workspace_id.clone())
}

impl PromptQueue {
    /// Start the worker; returns `None` when the worker thread cannot be created.
    pub fn new<F>(deliver: F) -> Option<Self>
    where
        F: Fn(&PromptNotice) + Send + Sync + 'static,
    {
        let shared = Arc::new(Shared {
            inner: Mutex::new(Inner {
                pending: VecDeque::new(),
                active: HashSet::new(),
                closed: false,
            }),
            wake: Condvar::new(),
            deliver: Arc::new(deliver),
        });
        let worker_shared = Arc::clone(&shared);
        std::thread::Builder::new()
            .name("prompt-notify".to_string())
            .spawn(move || worker_loop(worker_shared))
            .ok()?;
        Some(Self { shared })
    }

    /// Queue one notice without blocking on the notifier. Returns whether it was queued; a repeat
    /// for a terminal already queued or in flight is merged, and a full queue drops the new notice.
    pub fn enqueue(&self, notice: PromptNotice) -> bool {
        let key = notice_key(&notice);
        let mut inner = lock(&self.shared.inner);
        if inner.closed || inner.active.contains(&key) || inner.pending.len() >= PENDING_LIMIT {
            return false;
        }
        inner.active.insert(key);
        inner.pending.push_back(notice);
        self.shared.wake.notify_one();
        true
    }
}

impl Drop for PromptQueue {
    fn drop(&mut self) {
        let mut inner = lock(&self.shared.inner);
        inner.closed = true;
        inner.pending.clear();
        inner.active.clear();
        self.shared.wake.notify_all();
    }
}

fn worker_loop(shared: Arc<Shared>) {
    let mut last: Option<Instant> = None;
    loop {
        let notice = {
            let mut inner = lock(&shared.inner);
            loop {
                if let Some(notice) = inner.pending.pop_front() {
                    break notice;
                }
                if inner.closed {
                    return;
                }
                inner = shared
                    .wake
                    .wait(inner)
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
            }
        };
        if let Some(at) = last {
            let elapsed = at.elapsed();
            if elapsed < MIN_SPACING {
                std::thread::sleep(MIN_SPACING - elapsed);
            }
        }
        let key = notice_key(&notice);
        (shared.deliver)(&notice);
        last = Some(Instant::now());
        lock(&shared.inner).active.remove(&key);
    }
}

static QUEUE: OnceLock<Option<PromptQueue>> = OnceLock::new();

fn global_queue() -> Option<&'static PromptQueue> {
    QUEUE
        .get_or_init(|| {
            PromptQueue::new(|notice| {
                deliver_installed(notice);
            })
        })
        .as_ref()
}

/// Queue the toast on the single background worker, so a slow, blocked or failing notifier never
/// delays the prompt event, the side-pane form or the terminal reader.
pub fn deliver_async(notice: PromptNotice) {
    match global_queue() {
        Some(queue) => {
            queue.enqueue(notice);
        }
        None => {
            logger::log(&format!(
                "prompt notification worker for '{}' could not start",
                notice.terminal_id
            ));
        }
    }
}
