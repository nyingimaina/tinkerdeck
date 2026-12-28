//! Thin `#[tauri::command]` shells over the resource monitor (R6, R7).
//!
//! The window calls these only through `src/api/resources.ts`; the policy lives in the monitor.

use super::{ResourceMonitor, ResourceUsage};
use crate::commands::AppState;
use crate::config::ConfigStore;
use std::sync::Arc;
use tauri::State;

/// Save the preference first and only then start or stop the monitor, so a failed save never
/// changes what is actually being sampled (R7).
pub fn save_resource_readout(
    store: &mut ConfigStore,
    monitor: &ResourceMonitor,
    enabled: bool,
) -> Result<(), String> {
    store.set_resource_readout(enabled)?;
    monitor.set_enabled(enabled);
    Ok(())
}

/// The current reading, including `Measuring` before the first sample and `Unavailable` after a
/// failed one, for the window's first mount (R6, R10).
#[tauri::command]
pub fn resource_usage(monitor: State<'_, Arc<ResourceMonitor>>) -> Result<ResourceUsage, String> {
    Ok(monitor.reading())
}

/// Save the resource-readout preference and switch sampling to match (R7).
#[tauri::command]
pub fn set_resource_readout(
    state: State<'_, Arc<AppState>>,
    monitor: State<'_, Arc<ResourceMonitor>>,
    enabled: bool,
) -> Result<(), String> {
    let mut store = state.config.lock();
    save_resource_readout(&mut store, monitor.inner(), enabled)
}
