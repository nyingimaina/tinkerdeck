//! Thin command shell for the Files explorer watcher (R1, R2, A1).
//!
//! The window sends the folders currently shown; the core validates and deduplicates them and
//! replaces its watched set. The work runs on a blocking worker so a slow path list never holds up
//! the window.

use super::watch::FolderWatcher;
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn explorer_watch(
    watcher: State<'_, Arc<FolderWatcher>>,
    paths: Vec<String>,
) -> Result<(), String> {
    let watcher = Arc::clone(&watcher);
    tauri::async_runtime::spawn_blocking(move || watcher.reconfigure(&paths))
        .await
        .map_err(|e| format!("The folders could not be watched: {e}"))?
}
