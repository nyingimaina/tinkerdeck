//! The in-app (web) provider: the window draws an alert the OS could not show (R5, R6, A1).
//!
//! The OS decision is made in the core, but the in-app fallback can only be drawn by the window.
//! This adapter carries the not-shown result across the boundary as one typed, bounded event
//! carrying exactly the title and body the OS provider was given.

use super::{InAppNotifier, Notification};
use tauri::Emitter;

/// The event the window listens for to show the one in-app fallback alert.
pub const FALLBACK_EVENT: &str = "notification-fallback";

/// The typed payload of [`FALLBACK_EVENT`]; the text is already bounded by `message()`.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct FallbackAlert {
    pub title: String,
    pub body: String,
}

/// Emits the fallback event to the window. Installed once beside the OS notifier (R5, R6).
pub struct WindowNotifier {
    app: tauri::AppHandle,
}

impl WindowNotifier {
    pub fn new(app: tauri::AppHandle) -> Self {
        Self { app }
    }
}

impl InAppNotifier for WindowNotifier {
    fn show(&self, notification: &Notification) -> Result<(), String> {
        self.app
            .emit(
                FALLBACK_EVENT,
                FallbackAlert {
                    title: notification.title.clone(),
                    body: notification.body.clone(),
                },
            )
            .map_err(|e| e.to_string())
    }
}
