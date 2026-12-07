//! The thin command over the long-task notification rules (R8, A5).
//!
//! The window sends a finished Console command once, with the display names it already holds, the
//! measured duration and the exit code the shell supplied. The one-minute filter, name cleaning and
//! the best-effort toast live in the feature module, so this command only converts the payload and
//! reports whether a toast was attempted (R10, R12).

use super::{console_finished, deliver_installed};
use std::time::Duration;

/// The most characters of a display name accepted from the window; anything past this is dropped
/// before the feature copies or cleans it, so one call cannot cost more than this (SEC-1).
pub const MAX_NAME_CHARS: usize = 256;

/// The most characters of a terminal id accepted from the window; a real Console or app id is far
/// shorter, so anything longer is truncated before use (SEC-1).
pub const MAX_ID_CHARS: usize = 256;

fn take_chars(value: &str, max: usize) -> String {
    value.chars().take(max).collect()
}

/// Bound a window-supplied display name to a hard maximum so an oversized payload is never copied
/// or scanned in full (SEC-1).
pub fn bounded_name(name: Option<&str>) -> Option<String> {
    name.map(|value| take_chars(value, MAX_NAME_CHARS))
}

/// Bound a window-supplied terminal id to a hard maximum for the same reason (SEC-1).
pub fn bounded_id(id: &str) -> String {
    take_chars(id, MAX_ID_CHARS)
}

/// The notification a Console finish would raise, or `None` when it ran under a minute. Pure, so
/// the rule can be checked without installing a notifier.
pub fn console_notice(
    terminal_id: &str,
    task_name: Option<&str>,
    workspace_name: Option<&str>,
    duration_ms: u64,
    exit_code: Option<i32>,
) -> Option<super::Notification> {
    console_finished(
        terminal_id,
        task_name,
        workspace_name,
        Duration::from_millis(duration_ms),
        exit_code,
    )
    .map(|task| super::message(&task))
}

/// A Console command finished; raise one toast when it ran at least a minute. Returns whether a
/// toast was attempted. Not having a notifier never fails the command. The display names are
/// optional: a missing one falls back to the Console's stable id (R10, A1).
#[tauri::command]
pub fn notify_console_finished(
    terminal_id: String,
    task_name: Option<String>,
    workspace_name: Option<String>,
    duration_ms: u64,
    exit_code: Option<i32>,
) -> Result<bool, String> {
    let terminal_id = bounded_id(&terminal_id);
    let task_name = bounded_name(task_name.as_deref());
    let workspace_name = bounded_name(workspace_name.as_deref());
    Ok(
        match console_finished(
            &terminal_id,
            task_name.as_deref(),
            workspace_name.as_deref(),
            Duration::from_millis(duration_ms),
            exit_code,
        ) {
            Some(task) => deliver_installed(&task),
            None => false,
        },
    )
}
