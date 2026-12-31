//! Hakiri commit-message generation (R1-R5).
//!
//! The core resolves a separately installed `hakiri --stdio` sidecar, builds the diff for the
//! selected changed paths itself (including untracked files) within a bounded size, screens it for
//! likely secrets, composes a fixed prompt and speaks newline-delimited JSON-RPC 2.0 over the
//! child's stdin and stdout. Nothing here stages, commits or otherwise touches the git index.
//!
//! Everything is plain Rust and testable without a window; the thin `#[tauri::command]` shells are
//! added separately.

pub mod commands;
pub mod conflict;
pub mod diff;
pub mod generate;
pub mod models;
pub mod parts;
pub mod prompt;
pub mod readiness;
pub mod resolve;
pub mod secrets;
pub mod session;
pub mod settings;
pub mod sidecar;
pub mod summarise;
pub mod version;

pub use generate::{generate, Suggestion};

/// Truncate `text` so it holds at most `max` characters, on a character boundary.
///
/// Returns `true` when something was cut. Used by the bounded diff and the prompt composer so a
/// huge or multi-byte body can never push the prompt past Hakiri's limit or split a character.
pub(crate) fn take_chars(text: &mut String, max: usize) -> bool {
    if text.chars().count() <= max {
        return false;
    }
    let end = text
        .char_indices()
        .nth(max)
        .map(|(i, _)| i)
        .unwrap_or(text.len());
    text.truncate(end);
    true
}
