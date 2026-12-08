//! Thin `#[tauri::command]` shells over [`BrowserController`].
//!
//! Every command only forwards to the core; the create/navigate commands are `async` because
//! Tauri's child-webview creation must not run on the main thread (it would deadlock on Windows).
//! The window never calls Tauri anywhere else: `src/api/browser.ts` mirrors these one for one.

use super::controller::BrowserController;
use super::records::BrowserState;
use super::surface::SurfaceBounds;
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn browser_open(
    controller: State<'_, Arc<BrowserController>>,
    workspace_id: String,
    bounds: SurfaceBounds,
) -> Result<BrowserState, String> {
    controller.inner().open(&workspace_id, bounds)
}

#[tauri::command]
pub async fn browser_navigate(
    controller: State<'_, Arc<BrowserController>>,
    workspace_id: String,
    url: String,
    bounds: SurfaceBounds,
) -> Result<BrowserState, String> {
    controller.inner().navigate(&workspace_id, &url, bounds)
}

#[tauri::command]
pub async fn browser_back(
    controller: State<'_, Arc<BrowserController>>,
    workspace_id: String,
) -> Result<BrowserState, String> {
    controller.inner().back(&workspace_id)
}

#[tauri::command]
pub async fn browser_forward(
    controller: State<'_, Arc<BrowserController>>,
    workspace_id: String,
) -> Result<BrowserState, String> {
    controller.inner().forward(&workspace_id)
}

#[tauri::command]
pub async fn browser_reload(
    controller: State<'_, Arc<BrowserController>>,
    workspace_id: String,
) -> Result<BrowserState, String> {
    controller.inner().reload(&workspace_id)
}

#[tauri::command]
pub async fn browser_set_bounds(
    controller: State<'_, Arc<BrowserController>>,
    workspace_id: String,
    bounds: SurfaceBounds,
) -> Result<(), String> {
    controller.inner().set_bounds(&workspace_id, bounds)
}

#[tauri::command]
pub async fn browser_set_visible(
    controller: State<'_, Arc<BrowserController>>,
    workspace_id: String,
    visible: bool,
) -> Result<(), String> {
    controller.inner().set_visible(&workspace_id, visible)
}

#[tauri::command]
pub async fn browser_offload(
    controller: State<'_, Arc<BrowserController>>,
    workspace_id: String,
) -> Result<BrowserState, String> {
    Ok(controller.inner().offload(&workspace_id))
}

#[tauri::command]
pub async fn browser_forget(
    controller: State<'_, Arc<BrowserController>>,
    workspace_id: String,
) -> Result<BrowserState, String> {
    Ok(controller.inner().forget(&workspace_id))
}

#[tauri::command]
pub async fn browser_state(
    controller: State<'_, Arc<BrowserController>>,
    workspace_id: String,
) -> Result<BrowserState, String> {
    Ok(controller.inner().state(&workspace_id))
}
