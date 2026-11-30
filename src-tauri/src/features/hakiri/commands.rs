//! Thin command shells for Hakiri commit-message generation (R1, R3, R4, A4).
//!
//! No logic lives here: the blocking generation (resolve, bounded diff, secret screen, JSON-RPC
//! dialogue) runs on a worker so the window never waits on it, and cancellation only flips the
//! registered session's flag so the sidecar's whole process tree is ended.

use super::diff::{probe_toplevel, Snapshot};
use super::generate::{generate as run_generate, Suggestion};
use super::session;
use crate::commands::AppState;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::State;

/// Accept `repo_path` only when it is the git top level of one of the developer's configured
/// workspaces (SEC-5).
///
/// `workspace_roots` are the configured workspace folders; the window's `repo_path` is compared to
/// each one's own git top level, so a workspace that lives in a subfolder of a repository still
/// matches. Any other repository on disk is refused before a diff is built or a sidecar started.
/// The repository root is resolved with a cheap `rev-parse` probe, never a worktree scan, so this
/// runs *before* the snapshot is captured and the worktree is only read once it is authorized
/// (SEC-5, USR-003). Plain Rust so the check can be tested without a window.
pub fn authorize_workspace_repo(
    workspace_roots: &[PathBuf],
    repo_path: &str,
) -> Result<PathBuf, String> {
    let root = PathBuf::from(crate::paths::normalize_slashes(repo_path));
    let Some(toplevel) = probe_toplevel(&root)? else {
        return Err("This folder is not a git repository.".into());
    };
    authorize_workspace_snapshot(workspace_roots, repo_path, &toplevel)?;
    Ok(root)
}

/// The same check as [`authorize_workspace_repo`] but reusing the top level the caller already
/// derived, so the repository folder is not probed again (USR-003). The nested workspace's own top
/// level is resolved with the same cheap probe, never a worktree scan.
pub fn authorize_workspace_snapshot(
    workspace_roots: &[PathBuf],
    repo_path: &str,
    toplevel: &str,
) -> Result<(), String> {
    let repo = canonical_key(Path::new(&crate::paths::normalize_slashes(repo_path)))
        .ok_or_else(|| "That folder no longer exists.".to_string())?;
    let top = canonical_key(Path::new(&crate::paths::normalize_slashes(toplevel)))
        .ok_or_else(|| "That folder no longer exists.".to_string())?;
    // The window must name the repository top level itself, not a folder inside it.
    if top != repo {
        return Err("That folder is not one of your workspaces.".into());
    }
    for root in workspace_roots {
        let Some(root_key) = canonical_key(root) else {
            continue;
        };
        // Only a workspace at or below the named repository can resolve to it.
        if !is_same_or_below(&root_key, &repo) {
            continue;
        }
        if root_key == repo {
            // The workspace is the repository folder itself; its top level is the one we hold.
            return Ok(());
        }
        if let Ok(Some(root_top)) = probe_toplevel(root) {
            let root_top = PathBuf::from(crate::paths::normalize_slashes(&root_top));
            if canonical_key(&root_top).as_deref() == Some(repo.as_str()) {
                return Ok(());
            }
        }
    }
    Err("That folder is not one of your workspaces.".into())
}

/// A canonical, case-folded key so the same folder compares equal however git or the window spell
/// it (drive letter, slashes, existing symlinks).
fn canonical_key(path: &Path) -> Option<String> {
    std::fs::canonicalize(path)
        .ok()
        .map(|p| p.to_string_lossy().to_lowercase())
}

fn is_same_or_below(path: &str, ancestor: &str) -> bool {
    path == ancestor
        || path
            .strip_prefix(ancestor)
            .map(|rest| rest.starts_with('\\'))
            .unwrap_or(false)
}

/// Authorize the window's `repo_path` against the configured workspaces *before* reading its
/// worktree, then capture the repository once.
///
/// The order matters for security: an arbitrary repository on disk is refused without its changed
/// or untracked files ever being scanned or read (SEC-5). On the authorized path the worktree is
/// still read exactly once, so a Generate click stays a single status read (USR-003, PERF-001).
pub fn authorize_then_capture(
    workspace_roots: &[PathBuf],
    repo_path: &str,
) -> Result<Snapshot, String> {
    authorize_workspace_repo(workspace_roots, repo_path)?;
    let root = PathBuf::from(crate::paths::normalize_slashes(repo_path));
    match Snapshot::capture(&root) {
        Ok(Some(snapshot)) => Ok(snapshot),
        Ok(None) => Err("This folder is not a git repository.".into()),
        Err(e) => Err(e),
    }
}

/// Ask Hakiri for a commit message for the selected changes under `repo_path`.
///
/// The window may name only a folder that resolves to one of its configured workspaces
/// ([`authorize_workspace_repo`]); each selected path is then re-checked against the current change
/// list inside [`super::diff::collect_diff`].
#[tauri::command]
pub async fn hakiri_generate_commit_message(
    state: State<'_, Arc<AppState>>,
    repo_path: String,
    request_id: String,
    paths: Vec<String>,
    accept_secrets: bool,
) -> Result<Suggestion, String> {
    let workspace_roots: Vec<PathBuf> = {
        let config = state.config.lock();
        config
            .config()
            .workspaces
            .iter()
            .map(|workspace| PathBuf::from(crate::paths::normalize_slashes(&workspace.root)))
            .collect()
    };
    // Authorize the folder first, then capture the repository once; the worktree is never read
    // before the folder is confirmed to be one of the developer's workspaces (SEC-5, USR-003).
    let snapshot = authorize_then_capture(&workspace_roots, &repo_path)?;

    let result = tauri::async_runtime::spawn_blocking(move || {
        run_generate(&request_id, &snapshot, &paths, accept_secrets)
    })
    .await;
    match result {
        Ok(outcome) => Ok(outcome),
        Err(e) => Err(format!("The commit message could not be generated: {e}")),
    }
}

/// Cancel a generation by request id. A cancel that arrives before the request registered is
/// remembered, so the late request still aborts before it spawns a sidecar (A4).
#[tauri::command]
pub fn hakiri_cancel_generate(request_id: String) -> Result<(), String> {
    session::global().cancel(&request_id);
    Ok(())
}
