//! New, standard-shaped feature modules. Each one is a plain, testable core with a thin
//! `#[tauri::command]` shell over it.

pub mod browser;
pub mod console;
pub mod diagnostics;
pub mod editor;
pub mod explorer;
pub mod hakiri;
pub mod notifications;
pub mod placement;
pub mod quality;
pub mod resources;
pub mod shell_integration;
pub mod stdin_prompt;
pub mod window_close;
