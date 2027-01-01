//! Thin shells over [`history`] (R1-R4). The files are read off the window's thread.

use super::commands::known_ids;
use super::history::{self, HistoryPage, Overview, SavedReport, TrendPoint};
use crate::commands::AppState;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::ipc::Invoke;
use tauri::{Manager, Runtime, State};

async fn read<T: Send + 'static>(
    state: &AppState,
    work: impl FnOnce(PathBuf, Vec<String>) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let dir = state.config_dir.clone();
    let known = known_ids(state);
    tauri::async_runtime::spawn_blocking(move || work(dir, known))
        .await
        .map_err(|e| format!("The saved history could not be read: {e}"))?
}

/// Wrap the app's command handler so that the window's `save_workspaces`, itself unchanged, also
/// deletes the history of each workspace it removed (R2). That command is not `async`, so the new
/// list is saved by the time the handler returns.
pub(crate) fn forget_removed<R: Runtime>(
    handler: impl Fn(Invoke<R>) -> bool + Send + Sync + 'static,
) -> impl Fn(Invoke<R>) -> bool + Send + Sync + 'static {
    move |invoke| {
        let state = (invoke.message.command() == "save_workspaces")
            .then(|| invoke.message.webview_ref().try_state::<Arc<AppState>>())
            .flatten()
            .map(|state| Arc::clone(state.inner()));
        let Some(state) = state else {
            return handler(invoke);
        };
        history::save_forgetting_removed(
            &state.config_dir,
            || known_ids(&state),
            || handler(invoke),
        )
    }
}

#[tauri::command]
pub async fn quality_history_page(
    state: State<'_, Arc<AppState>>,
    workspace_id: String,
    page: usize,
) -> Result<HistoryPage, String> {
    read(&state, move |dir, known| {
        history::page(&dir, &known, &workspace_id, page)
    })
    .await
}

#[tauri::command]
pub async fn quality_history_report(
    state: State<'_, Arc<AppState>>,
    workspace_id: String,
    entry_id: String,
) -> Result<SavedReport, String> {
    read(&state, move |dir, known| {
        history::report(&dir, &known, &workspace_id, &entry_id)
    })
    .await
}

#[tauri::command]
pub async fn quality_history_trends(
    state: State<'_, Arc<AppState>>,
    workspace_id: String,
) -> Result<Vec<TrendPoint>, String> {
    read(&state, move |dir, known| {
        history::trends(&dir, &known, &workspace_id)
    })
    .await
}

#[tauri::command]
pub async fn quality_history_overview(
    state: State<'_, Arc<AppState>>,
    workspace_id: String,
) -> Result<Overview, String> {
    read(&state, move |dir, known| {
        history::overview(&dir, &known, &workspace_id)
    })
    .await
}
