//! The window's finish-notification trigger has been retired (R5, A3).
//!
//! The window no longer sends a finished Console command, its display names or its measured
//! duration to the core: the Rust PTY reader detects OSC 133/633 finishes itself and the
//! [`NotificationCore`](super::NotificationCore) owns the single 60-second rule and delivery.
//! This module stays in place with no Tauri command attribute and no delivery path, so nothing
//! can call the retired `notify_console_finished` command.
