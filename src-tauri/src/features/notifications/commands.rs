//! The thin command over the long-task notification rules (R8, A5).
//!
//! The window sends a finished Console command once, with its measured duration and the exit code
//! the shell supplied. The one-minute filter and the best-effort toast live in the feature module,
//! so this command only converts the payload and reports whether a toast was attempted.

use super::{console_finished, emit_installed};
use std::time::Duration;

/// The notification a Console finish would raise, or `None` when it ran under a minute. Pure, so
/// the rule can be checked without installing a notifier.
pub fn console_notice(
    terminal_id: &str,
    duration_ms: u64,
    exit_code: Option<i32>,
) -> Option<super::Notification> {
    console_finished(terminal_id, Duration::from_millis(duration_ms), exit_code)
        .map(|task| super::message(&task))
}

/// A Console command finished; raise one toast when it ran at least a minute. Returns whether a
/// toast was attempted. Not having a notifier never fails the command.
#[tauri::command]
pub fn notify_console_finished(
    terminal_id: String,
    duration_ms: u64,
    exit_code: Option<i32>,
) -> Result<bool, String> {
    Ok(
        match console_finished(&terminal_id, Duration::from_millis(duration_ms), exit_code) {
            Some(task) => emit_installed(&task),
            None => false,
        },
    )
}
