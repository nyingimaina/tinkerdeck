//! Thin command shells for the finder walk (R1, R2, A4).
//!
//! Every request carries a monotonic id and a cancellation flag kept here, so a newer query, a
//! scope change, Cancel or closing a surface can stop the old walk and its reply can be discarded.

use super::walk::{find_in_roots, index_roots, validate_roots, FilesReply, FindReply};
use crate::commands::AppState;
use parking_lot::Mutex;
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use tauri::State;

type Flags = Mutex<HashMap<u64, Arc<AtomicBool>>>;

fn flags() -> &'static Flags {
    static FLAGS: OnceLock<Flags> = OnceLock::new();
    FLAGS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// How many pre-begin cancels are remembered. The window only ever cancels its newest request, so
/// this is plenty, and capping it stops a script flooding `explorer_cancel` with fresh ids from
/// growing memory without bound (SEC-2).
const MAX_EARLY_CANCELS: usize = 256;

/// Ids cancelled before their command reached this module, so the cancel is never lost. The set is
/// bounded: once it is full the oldest id is forgotten, since it can no longer be pending.
fn early() -> &'static Mutex<VecDeque<u64>> {
    static EARLY: OnceLock<Mutex<VecDeque<u64>>> = OnceLock::new();
    EARLY.get_or_init(|| Mutex::new(VecDeque::new()))
}

fn begin(request_id: u64) -> Arc<AtomicBool> {
    let flag = Arc::new(AtomicBool::new(false));
    {
        let mut early = early().lock();
        if let Some(position) = early.iter().position(|&id| id == request_id) {
            early.remove(position);
            flag.store(true, Ordering::Relaxed);
        }
    }
    flags().lock().insert(request_id, Arc::clone(&flag));
    flag
}

fn end(request_id: u64) {
    flags().lock().remove(&request_id);
    early().lock().retain(|&id| id != request_id);
}

/// Stop the walk with this request id, if it is still running.
fn cancel(request_id: u64) {
    let running = flags().lock().get(&request_id).cloned();
    match running {
        Some(flag) => flag.store(true, Ordering::Relaxed),
        None => {
            let mut early = early().lock();
            if !early.contains(&request_id) {
                if early.len() >= MAX_EARLY_CANCELS {
                    early.pop_front();
                }
                early.push_back(request_id);
            }
        }
    }
}

/// The registered workspace roots, used to keep every walk inside the user's own workspaces.
fn workspace_roots(state: &AppState) -> Vec<String> {
    let cfg = state.config.lock();
    cfg.config()
        .workspaces
        .iter()
        .map(|workspace| workspace.root.clone())
        .collect()
}

/// Index every file under the given workspace roots, current first.
#[tauri::command]
pub async fn explorer_files(
    state: State<'_, Arc<AppState>>,
    roots: Vec<String>,
    request_id: u64,
) -> Result<FilesReply, String> {
    validate_roots(&roots, &workspace_roots(&state))?;
    let flag = begin(request_id);
    let result = tauri::async_runtime::spawn_blocking(move || index_roots(&roots, &flag)).await;
    end(request_id);
    result.map_err(|e| format!("The files could not be listed: {e}"))
}

/// Search the text of every file under the given workspace roots.
#[tauri::command]
pub async fn explorer_find(
    state: State<'_, Arc<AppState>>,
    roots: Vec<String>,
    term: String,
    request_id: u64,
) -> Result<FindReply, String> {
    validate_roots(&roots, &workspace_roots(&state))?;
    let flag = begin(request_id);
    let result =
        tauri::async_runtime::spawn_blocking(move || find_in_roots(&roots, &term, &flag)).await;
    end(request_id);
    result.map_err(|e| format!("The workspace could not be searched: {e}"))
}

/// Cancel a running file index or content search. A request that already finished is ignored.
#[tauri::command]
pub fn explorer_cancel(request_id: u64) {
    cancel(request_id);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sec2_cancels_stay_bounded_and_are_honoured_before_begin() {
        // The early set keeps its real purpose: a cancel that arrives before the walk starts makes
        // that walk see its flag already set.
        cancel(42);
        let flag = begin(42);
        assert!(flag.load(Ordering::Relaxed));
        end(42);

        // Ten searches that finished before their cleanup cancelled them (the hook's normal
        // pattern) must not keep one entry each forever.
        for id in 1..=10 {
            let flag = begin(id);
            assert!(!flag.load(Ordering::Relaxed));
            end(id);
            cancel(id);
        }
        assert!(early().lock().len() <= MAX_EARLY_CANCELS);

        // A script can call explorer_cancel with endless fresh ids; the registry is still capped.
        for id in 1_000..=(1_000 + MAX_EARLY_CANCELS as u64 * 4) {
            cancel(id);
        }
        assert!(early().lock().len() <= MAX_EARLY_CANCELS);
    }
}
