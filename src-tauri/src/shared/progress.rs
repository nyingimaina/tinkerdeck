//! The progress message a long task sends the window, so it can show "batch N of M".

use serde::Serialize;
use tauri::{AppHandle, Emitter};

/// The one event every task reports its progress on.
pub const TASK_PROGRESS_EVENT: &str = "task-progress";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskProgress {
    /// The id the window gave the request, so it listens to its own task only.
    pub request_id: String,
    /// Batches finished so far.
    pub done: usize,
    pub total: usize,
}

/// Tell the window how far the request `request_id` has got.
pub fn emit_progress(app: &AppHandle, request_id: &str, done: usize, total: usize) {
    // A window that stopped listening is no reason to stop the task.
    let _ = app.emit(
        TASK_PROGRESS_EVENT,
        TaskProgress {
            request_id: request_id.to_string(),
            done,
            total,
        },
    );
}
