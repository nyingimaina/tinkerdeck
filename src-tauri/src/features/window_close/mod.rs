//! The payload sent to the window when it asks to close (R10, A2).
//!
//! The window owns the live dirty editor tabs, whose dirty mark can be newer than the persisted
//! store snapshot (typing is snapshotted after a quiet moment). The core therefore never lets the
//! close through on its own counts: it always keeps the window open and hands the counts to the
//! window, which combines them with its live state and exits through `quit_app` when nothing needs
//! asking.

use serde::Serialize;

/// What the window needs to show the combined exit prompt: running terminals and unsaved
/// editor documents.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloseRequested {
    pub running: usize,
    pub unsaved: usize,
}

/// The payload the window close handler always sends to the window for its close decision.
pub fn close_requested(running: usize, unsaved: usize) -> CloseRequested {
    CloseRequested { running, unsaved }
}
