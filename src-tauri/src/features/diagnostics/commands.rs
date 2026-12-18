//! Thin `#[tauri::command]` shell over the analyzer runner (R2, R3, R4).
//!
//! The analyzer spawns a process and can take seconds, so it runs on a blocking worker instead of
//! the window thread. The runner never returns an error: a missing SDK or unusable output is an
//! empty list.

use super::analyze::analyze_superseding;
use super::AnalyzerDiagnostic;
use std::path::PathBuf;

#[tauri::command]
pub async fn editor_analyze(path: String) -> Result<Vec<AnalyzerDiagnostic>, String> {
    let path = PathBuf::from(path);
    tauri::async_runtime::spawn_blocking(move || analyze_superseding(&path))
        .await
        .map_err(|e| format!("The file could not be checked: {e}"))
}
