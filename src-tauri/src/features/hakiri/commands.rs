//! Thin command shells for Hakiri commit-message generation (R1, R3, R4, A4).
//!
//! No logic lives here: the blocking generation (resolve, bounded diff, secret screen, JSON-RPC
//! dialogue) runs on a worker so the window never waits on it, and cancellation only flips the
//! registered session's flag so the sidecar's whole process tree is ended.

use super::conflict::{self, Proposal};
use super::diff::{probe_toplevel, Snapshot};
use super::generate::{generate_captured_with_progress, in_progress, no_hakiri, Suggestion};
use super::models::{self, ModelListing};
use super::settings::HakiriLocationStore;
use super::sidecar::Spawner;
use super::version::{self, HakiriVersion};
use super::{resolve, session};
use crate::commands::AppState;
use crate::config::ConfigStore;
use crate::shared::progress::emit_progress;
use parking_lot::Mutex;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, State};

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

/// The saved executable location, if any (R7).
fn saved_executable(state: &AppState) -> Option<PathBuf> {
    HakiriLocationStore::load(&state.config_dir)
        .executable()
        .map(Path::to_path_buf)
}

/// Resolve Hakiri through the saved location first, then automatic discovery (R7).
fn resolve_executable(state: &AppState) -> Option<PathBuf> {
    let saved = saved_executable(state);
    resolve::resolve_configured(saved.as_deref())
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
/// list inside [`super::diff::collect_diff`]. A large change emits `task-progress` per batch (A2).
#[tauri::command]
pub async fn hakiri_generate_commit_message(
    app: AppHandle,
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
    // Only one generation at a time; an extra activation is refused before it resolves or spawns.
    let Some(permit) = session::generation_gate().try_enter() else {
        return Ok(in_progress());
    };
    let state = Arc::clone(state.inner());

    let result = tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let Some(executable) = resolve_executable(&state) else {
            return no_hakiri();
        };
        let spawner = Spawner::hakiri(&executable);
        // The saved commit-message model is read from the core, not taken from the window, so the
        // window cannot smuggle a different model than the one the developer chose (R10, A2).
        generate_with_saved_model_and_progress(
            &state.config,
            &request_id,
            &snapshot,
            &paths,
            accept_secrets,
            &spawner,
            &|done, total| emit_progress(&app, &request_id, done, total),
        )
    })
    .await;
    match result {
        Ok(outcome) => Ok(outcome),
        Err(e) => Err(format!("The commit message could not be generated: {e}")),
    }
}

/// Ask Hakiri for a commit message over an already-captured snapshot, using the model saved in the
/// core (R10, A2).
///
/// The window never supplies a model: the only value that can reach the `ask` request is the one
/// stored under `hakiri.commit_message.model`, read here from the same [`ConfigStore`] the rest of
/// the app saves to. Plain Rust so this read-then-generate step is proven without a window by
/// saving a model and asserting the stub sidecar receives exactly it. The caller holds the
/// generation gate, so this never spawns a second sidecar (R6).
pub fn generate_with_saved_model(
    config: &Mutex<ConfigStore>,
    request_id: &str,
    snapshot: &Snapshot,
    selected: &[String],
    accept_secrets: bool,
    spawner: &Spawner,
) -> Suggestion {
    generate_with_saved_model_and_progress(
        config,
        request_id,
        snapshot,
        selected,
        accept_secrets,
        spawner,
        &|_, _| {},
    )
}

/// [`generate_with_saved_model`] that also reports the batches of a large change (A2).
pub fn generate_with_saved_model_and_progress(
    config: &Mutex<ConfigStore>,
    request_id: &str,
    snapshot: &Snapshot,
    selected: &[String],
    accept_secrets: bool,
    spawner: &Spawner,
    progress: &dyn Fn(usize, usize),
) -> Suggestion {
    // The chosen tool and model are read together from the core, not taken from the window, so
    // selecting an opencode model keeps opencode for the request (R5, R10, A2).
    let (tool, model) = {
        let config = config.lock();
        let choice = &config.config().hakiri.commit_message;
        (choice.tool.clone(), choice.model.clone())
    };
    generate_captured_with_progress(
        request_id,
        snapshot,
        selected,
        accept_secrets,
        tool.as_deref(),
        model.as_deref(),
        spawner,
        progress,
    )
}

/// Whether the commit screen may show Generate, plus the saved commit-message choice and the
/// resolved Hakiri executable and version (R5, R6, R9, R10, A2).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HakiriStatus {
    pub available: bool,
    /// The saved commit-message tool, or `None` when the choice has no known tool (R5).
    pub commit_message_tool: Option<String>,
    pub commit_message_model: Option<String>,
    /// The saved executable location, or `None` when automatic discovery is in use (R7).
    pub executable_path: Option<String>,
    /// The executable the app resolved, saved or discovered (R6, A2).
    pub resolved_path: Option<String>,
    /// The version the resolved executable reported, or `None` when it could not be read (R6, A2).
    pub version: Option<String>,
    /// True only when the reported version is older than 0.3.2 (A2).
    pub version_outdated: bool,
    /// A plain-language note when the version is older or could not be read (A2).
    pub version_note: Option<String>,
}

/// Compose the status from the saved choice, the resolved executable and one version probe.
///
/// Plain Rust so the saved tool and model and the version fields can be proven without a window.
/// The probe runs only when an executable was resolved, and only once per resolved executable in
/// production via [`version::probe_cached`] (A2).
pub fn status_with_probe(
    commit_message_tool: Option<String>,
    commit_message_model: Option<String>,
    saved: Option<PathBuf>,
    resolved: Option<PathBuf>,
    probe: impl FnOnce(&Path) -> HakiriVersion,
) -> HakiriStatus {
    let (version, version_outdated, version_note) = match resolved.as_deref() {
        Some(path) => {
            let probed = probe(path);
            (probed.version, probed.outdated, probed.message)
        }
        None => (None, false, None),
    };
    HakiriStatus {
        available: resolved.is_some(),
        commit_message_tool,
        commit_message_model,
        executable_path: saved.map(|path| path.to_string_lossy().into_owned()),
        resolved_path: resolved.map(|path| path.to_string_lossy().into_owned()),
        version,
        version_outdated,
        version_note,
    }
}

/// Report whether a Hakiri executable can be found, the saved commit-message choice and the
/// resolved executable's version.
///
/// The version probe is a short sidecar dialogue, so it runs on a worker and its result is cached
/// per resolved executable; the window never waits on every render or poll (R9, A2).
#[tauri::command]
pub async fn hakiri_status(state: State<'_, Arc<AppState>>) -> Result<HakiriStatus, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let (tool, model) = {
            let config = state.config.lock();
            let choice = &config.config().hakiri.commit_message;
            (choice.tool.clone(), choice.model.clone())
        };
        let saved = saved_executable(&state);
        let resolved = resolve::resolve_configured(saved.as_deref());
        status_with_probe(tool, model, saved, resolved, version::probe_cached)
    })
    .await
    .map_err(|e| format!("The Hakiri status could not be read: {e}"))
}

/// Ask Hakiri for a proposed resolution of exactly one conflicted file (R7).
///
/// The repository is authorized before the file is read, only one Hakiri request may run at a time,
/// and the saved tool and model are taken from the core so the proposal uses the same sending path
/// as a commit message (R5, R7). A likely-secret file is returned as `needsConfirmation` and not
/// sent unless `accept_secrets` is set (SEC-1). Plain Rust so the authorization and proposal flow is
/// proven without a window.
// The arguments mirror the one sending path (authorization, session, the one file, the
// secret confirmation and the saved tool/model); splitting them into a struct would hide that.
#[allow(clippy::too_many_arguments)]
pub fn propose_conflict_with(
    workspace_roots: &[PathBuf],
    repo_path: &str,
    request_id: &str,
    path: &str,
    accept_secrets: bool,
    tool: Option<&str>,
    model: Option<&str>,
    spawner: &Spawner,
) -> Proposal {
    let root = match authorize_workspace_repo(workspace_roots, repo_path) {
        Ok(root) => root,
        Err(e) => return Proposal::failed(path, e),
    };
    let Some(_permit) = session::generation_gate().try_enter() else {
        return Proposal::failed(
            path,
            "A Hakiri request is already in progress. Wait for it to finish and try again.",
        );
    };
    conflict::propose_captured(
        request_id,
        &root,
        path,
        accept_secrets,
        tool,
        model,
        spawner,
    )
}

/// Ask Hakiri for a proposed resolution of one conflicted file, on the developer's request (R7).
///
/// The window names the repository and the one path; nothing is read before the repository is
/// authorized, no other conflicted file is sent, and the proposal is returned without writing or
/// committing anything. A file that looks like it holds a secret is warned about first and only
/// sent again with `accept_secrets`, exactly like a commit message (SEC-1). The developer must
/// accept it before it reaches the working tree.
#[tauri::command]
pub async fn hakiri_propose_conflict_resolution(
    state: State<'_, Arc<AppState>>,
    repo_path: String,
    request_id: String,
    path: String,
    accept_secrets: bool,
) -> Result<Proposal, String> {
    let workspace_roots: Vec<PathBuf> = {
        let config = state.config.lock();
        config
            .config()
            .workspaces
            .iter()
            .map(|workspace| PathBuf::from(crate::paths::normalize_slashes(&workspace.root)))
            .collect()
    };
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let Some(executable) = resolve_executable(&state) else {
            return Proposal::failed(
                &path,
                "Hakiri was not found. Install it or set HAKIRI_BIN to its executable.",
            );
        };
        let spawner = Spawner::hakiri(&executable);
        let (tool, model) = {
            let config = state.config.lock();
            let choice = &config.config().hakiri.commit_message;
            (choice.tool.clone(), choice.model.clone())
        };
        propose_conflict_with(
            &workspace_roots,
            &repo_path,
            &request_id,
            &path,
            accept_secrets,
            tool.as_deref(),
            model.as_deref(),
            &spawner,
        )
    })
    .await
    .map_err(|e| format!("The conflict proposal could not be generated: {e}"))
}

/// List the models Hakiri reports, once, for the commit-message picker (R10).
///
/// The blocking one-shot child runs on a worker so the window never waits on it. When no executable
/// is found, or the listing fails, this is `listed:false` and the window offers a typed identifier.
/// A single-permit gate is taken before anything is resolved or spawned, so concurrent calls share
/// one listing at a time and an extra call returns `listed:false` instead of starting another child
/// (SEC-2, USR-003). The permit is released when the listing returns, including on a panic.
#[tauri::command]
pub async fn hakiri_models(state: State<'_, Arc<AppState>>) -> Result<ModelListing, String> {
    let Some(_permit) = models::listing_gate().try_enter() else {
        return Ok(ModelListing::unlisted());
    };
    let Some(executable) = resolve_executable(&state) else {
        return Ok(ModelListing::unlisted());
    };
    Ok(
        tauri::async_runtime::spawn_blocking(move || models::list(&executable))
            .await
            .unwrap_or_default(),
    )
}

/// Save (or clear, when blank) the commit-message model choice in the core (R10, A2).
#[tauri::command]
pub fn set_hakiri_commit_message_model(
    state: State<'_, Arc<AppState>>,
    model: Option<String>,
) -> Result<(), String> {
    state.config.lock().set_hakiri_commit_message_model(model)
}

/// Save (or clear, when blank) the commit-message tool and model choice in the core (R5).
#[tauri::command]
pub fn set_hakiri_commit_message_selection(
    state: State<'_, Arc<AppState>>,
    tool: Option<String>,
    model: Option<String>,
) -> Result<(), String> {
    state
        .config
        .lock()
        .set_hakiri_commit_message_selection(tool, model)
}

/// Save (or clear, when blank) the Hakiri executable location in the per-user config folder (R7).
#[tauri::command]
pub fn set_hakiri_executable(
    state: State<'_, Arc<AppState>>,
    path: Option<String>,
) -> Result<(), String> {
    let mut store = HakiriLocationStore::load(&state.config_dir);
    store.set(path)
}

/// Cancel a generation by request id. A cancel that arrives before the request registered is
/// remembered, so the late request still aborts before it spawns a sidecar (A4).
#[tauri::command]
pub fn hakiri_cancel_generate(request_id: String) -> Result<(), String> {
    session::global().cancel(&request_id);
    Ok(())
}
