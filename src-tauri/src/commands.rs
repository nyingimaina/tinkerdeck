//! Functions the UI may call (BRS 8.2). No `unwrap`/`expect` here: every
//! problem is returned as a readable error string.

use crate::config::{ConfigStatus, ConfigStore};
use crate::model::{console_def_with_id, console_workspace_id, Config, TerminalDef, WorkspaceDef};
use crate::runtime::{Runtime, StatePayload};
use parking_lot::Mutex;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, State};

pub struct AppState {
    pub config: Mutex<ConfigStore>,
    pub rt: Arc<Runtime>,
    pub config_dir: PathBuf,
    pub job_warning: Option<String>,
}

type S<'a> = State<'a, Arc<AppState>>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigView {
    pub config: Config,
    pub status: ConfigStatus,
    pub job_warning: Option<String>,
}

fn find(
    state: &AppState,
    workspace_id: &str,
    terminal_id: &str,
) -> Result<(String, TerminalDef, String), String> {
    let cfg = state.config.lock();
    let c = cfg.config();
    let workspace = c
        .workspaces
        .iter()
        .find(|w| w.id == workspace_id)
        .ok_or_else(|| "That workspace no longer exists.".to_string())?;
    let t = workspace
        .terminals
        .iter()
        .find(|t| t.id == terminal_id)
        .ok_or_else(|| "That terminal no longer exists.".to_string())?;
    Ok((workspace.root.clone(), t.clone(), c.shell.clone()))
}

fn find_workspace(state: &AppState, workspace_id: &str) -> Result<(WorkspaceDef, String), String> {
    let cfg = state.config.lock();
    let c = cfg.config();
    let workspace = c
        .workspaces
        .iter()
        .find(|w| w.id == workspace_id)
        .ok_or_else(|| "That workspace no longer exists.".to_string())?;
    Ok((workspace.clone(), c.shell.clone()))
}

/// Like `find`, but also resolves the built-in Console of an existing workspace. A console id's
/// optional fourth segment is the start folder; it is validated against the workspace root before
/// any shell is started (A2).
fn find_terminal(
    state: &AppState,
    workspace_id: &str,
    terminal_id: &str,
) -> Result<(String, TerminalDef, String), String> {
    if console_workspace_id(terminal_id) == Some(workspace_id) {
        let (workspace, shell) = find_workspace(state, workspace_id)?;
        let mut def = console_def_with_id(terminal_id);
        def.cwd = crate::features::console::relative_start_folder(&workspace.root, terminal_id)?;
        return Ok((workspace.root, def, shell));
    }
    find(state, workspace_id, terminal_id)
}

#[tauri::command]
pub fn get_config(state: S) -> ConfigView {
    let cfg = state.config.lock();
    ConfigView {
        config: cfg.config().clone(),
        status: cfg.status(),
        job_warning: state.job_warning.clone(),
    }
}

#[tauri::command]
pub fn save_workspaces(state: S, workspaces: Vec<WorkspaceDef>) -> Result<(), String> {
    let ids: Vec<String> = workspaces
        .iter()
        .flat_map(|w| w.terminals.iter().map(|t| t.id.clone()))
        .collect();
    state.config.lock().set_workspaces(workspaces)?;
    state.rt.prune(&ids);
    Ok(())
}

#[tauri::command]
pub fn set_theme(state: S, theme: String) -> Result<(), String> {
    state.config.lock().set_theme(&theme)
}

#[tauri::command]
pub fn set_shell(state: S, shell: String) -> Result<(), String> {
    state.config.lock().set_shell(&shell)
}

#[tauri::command]
pub fn set_last_running(state: S, ids: Vec<String>) -> Result<(), String> {
    state.config.lock().set_last_running(ids)
}

#[tauri::command]
pub fn ack_config(state: S) -> Result<(), String> {
    state.config.lock().acknowledge()
}

#[tauri::command]
pub fn terminal_states(state: S) -> Vec<StatePayload> {
    state.rt.states()
}

#[tauri::command]
pub fn start_terminal(state: S, workspace_id: String, terminal_id: String) -> Result<(), String> {
    let (root, def, shell) = find_terminal(&state, &workspace_id, &terminal_id)?;
    // Only starting needs the folder to still exist; stopping a shell whose folder vanished must
    // keep working.
    crate::features::console::start_folder(&root, &terminal_id)?;
    let rt = state.rt.clone();
    std::thread::spawn(move || rt.start(&workspace_id, &root, &def, &shell));
    Ok(())
}

#[tauri::command]
pub fn stop_terminal(state: S, workspace_id: String, terminal_id: String) -> Result<(), String> {
    find_terminal(&state, &workspace_id, &terminal_id)?;
    if let Some(t) = state.rt.get(&terminal_id) {
        let rt = state.rt.clone();
        std::thread::spawn(move || rt.stop(&t));
    }
    Ok(())
}

#[tauri::command]
pub fn restart_terminal(state: S, workspace_id: String, terminal_id: String) -> Result<(), String> {
    let (root, def, shell) = find_terminal(&state, &workspace_id, &terminal_id)?;
    crate::features::console::start_folder(&root, &terminal_id)?;
    let rt = state.rt.clone();
    std::thread::spawn(move || {
        if let Some(t) = rt.get(&def.id) {
            rt.stop(&t);
        }
        rt.start(&workspace_id, &root, &def, &shell);
    });
    Ok(())
}

#[tauri::command]
pub fn start_all(state: S, workspace_id: String) -> Result<(), String> {
    start_all_in(state.inner(), &workspace_id)
}

/// The bulk start the command runs. Kept separate from the `State` wrapper so the behaviour can be
/// exercised without Tauri's state (the executable filter is the point of R11).
pub fn start_all_in(state: &Arc<AppState>, workspace_id: &str) -> Result<(), String> {
    let (workspace, shell) = find_workspace(state, workspace_id)?;
    let rt = state.rt.clone();
    // In listed order, back to back, no waiting for output (BRS 15.1). Terminals marked
    // non-executable are skipped; they can still be started on their own (R11).
    std::thread::spawn(move || {
        for t in workspace.executable_terminals() {
            rt.start(&workspace.id, &workspace.root, t, &shell);
        }
    });
    Ok(())
}

fn stop_many(rt: &Arc<Runtime>, ids: Vec<String>) -> Vec<std::thread::JoinHandle<()>> {
    ids.into_iter()
        .filter_map(|id| rt.get(&id))
        .filter(|t| t.state().can_stop())
        .map(|t| {
            let rt = rt.clone();
            std::thread::spawn(move || rt.stop(&t))
        })
        .collect()
}

#[tauri::command]
pub fn stop_all(state: S, workspace_id: String) -> Result<(), String> {
    stop_all_in(state.inner(), &workspace_id)
}

/// The bulk stop the command runs; only executable terminals are stopped (R11).
pub fn stop_all_in(state: &Arc<AppState>, workspace_id: &str) -> Result<(), String> {
    let (workspace, _) = find_workspace(state, workspace_id)?;
    let rt = state.rt.clone();
    // Only executable terminals are stopped; one marked non-executable stays running even if the
    // user started it by hand (R11).
    let ids: Vec<String> = workspace
        .executable_terminals()
        .map(|t| t.id.clone())
        .collect();
    std::thread::spawn(move || {
        for h in stop_many(&rt, ids) {
            let _ = h.join();
        }
    });
    Ok(())
}

#[tauri::command]
pub fn write_input(state: S, terminal_id: String, data: Vec<u8>) -> Result<(), String> {
    state.rt.write_input(&terminal_id, &data)
}

#[tauri::command]
pub fn resize(state: S, terminal_id: String, cols: u16, rows: u16) -> Result<(), String> {
    state.rt.resize(&terminal_id, cols, rows)
}

#[tauri::command]
pub fn attach(
    state: S,
    workspace_id: String,
    terminal_id: String,
    on_output: Channel<InvokeResponseBody>,
) -> Result<(), String> {
    find_terminal(&state, &workspace_id, &terminal_id)?;
    state.rt.attach(
        &workspace_id,
        &terminal_id,
        Box::new(move |bytes| on_output.send(InvokeResponseBody::Raw(bytes)).is_ok()),
    );
    Ok(())
}

#[tauri::command]
pub fn open_config_folder(state: S) -> Result<(), String> {
    std::process::Command::new("explorer.exe")
        .arg(&state.config_dir)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not open the folder: {e}"))
}

/// Stop everything (optionally) and exit. Runs on its own thread so the UI stays alive.
#[tauri::command]
pub fn quit_app(app: AppHandle, state: S, stop: bool) -> Result<(), String> {
    let rt = state.rt.clone();
    let st = state.inner().clone();
    std::thread::spawn(move || {
        if stop {
            let up = rt.up_workspace_ids();
            let _ = st.config.lock().set_last_running(up);
            let ids: Vec<String> = rt.all().iter().map(|t| t.id.clone()).collect();
            let handles = stop_many(&rt, ids);
            let (tx, rx) = std::sync::mpsc::channel::<()>();
            std::thread::spawn(move || {
                for h in handles {
                    let _ = h.join();
                }
                let _ = tx.send(());
            });
            let _ = rx.recv_timeout(Duration::from_secs(10));
        } else {
            let _ = st.config.lock().set_last_running(vec![]);
        }
        app.exit(0);
    });
    Ok(())
}

// ---- helpers for the add-workspace flow (pickers and autocomplete). Async so a slow
// disk or Docker never freezes the window.

#[tauri::command]
pub async fn detect_workspace(root: String) -> Vec<crate::detect::Suggestion> {
    let root = crate::paths::normalize_slashes(&root);
    tauri::async_runtime::spawn_blocking(move || {
        crate::detect::detect_workspace(std::path::Path::new(&root))
    })
    .await
    .unwrap_or_default()
}

/// Every suggestion for one folder (all npm scripts, dotnet, compose, ...).
#[tauri::command]
pub async fn suggest_commands(folder: String) -> Vec<crate::detect::Suggestion> {
    let folder = crate::paths::normalize_slashes(&folder);
    tauri::async_runtime::spawn_blocking(move || {
        crate::detect::folder_suggestions(std::path::Path::new(&folder), ".")
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub async fn list_subfolders(root: String) -> Vec<String> {
    let root = crate::paths::normalize_slashes(&root);
    tauri::async_runtime::spawn_blocking(move || {
        crate::detect::list_subfolders(std::path::Path::new(&root))
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub async fn docker_containers() -> Vec<String> {
    tauri::async_runtime::spawn_blocking(crate::detect::docker_containers)
        .await
        .unwrap_or_default()
}

// ---- home screen helpers

#[tauri::command]
pub fn set_favourite(state: S, workspace_id: String, favourite: bool) -> Result<(), String> {
    state.config.lock().set_favourite(&workspace_id, favourite)
}

/// Record that a workspace was opened or started (Recent list on the Home screen).
#[tauri::command]
pub fn touch_workspace(state: S, workspace_id: String) -> Result<(), String> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    state.config.lock().touch_workspace(&workspace_id, now)
}

/// Which of these folders exist (for greying out recents whose folder is gone).
#[tauri::command]
pub async fn paths_exist(paths: Vec<String>) -> Vec<bool> {
    tauri::async_runtime::spawn_blocking(move || {
        paths
            .iter()
            .map(|p| std::path::Path::new(&crate::paths::normalize_slashes(p)).is_dir())
            .collect()
    })
    .await
    .unwrap_or_default()
}

// ---- git (BRS 7.7). Every call runs on a worker thread; the folder is the workspace's root.

fn workspace_root(state: &AppState, workspace_id: &str) -> Result<PathBuf, String> {
    let (workspace, _) = find_workspace(state, workspace_id)?;
    let root = PathBuf::from(crate::paths::normalize_slashes(&workspace.root));
    if !root.is_dir() {
        return Err(crate::paths::missing_folder_message(&root));
    }
    Ok(root)
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| format!("Git task failed: {e}"))?
}

#[tauri::command]
pub async fn git_info(
    state: S<'_>,
    workspace_id: String,
) -> Result<Option<crate::git::RepoInfo>, String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::repo_info(&root)).await
}

#[tauri::command]
pub async fn git_changes(
    state: S<'_>,
    workspace_id: String,
) -> Result<Vec<crate::git::FileChange>, String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::changes(&root)).await
}

#[tauri::command]
pub async fn git_branches(
    state: S<'_>,
    workspace_id: String,
) -> Result<crate::git::Branches, String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::branches(&root)).await
}

#[tauri::command]
pub async fn git_switch(state: S<'_>, workspace_id: String, branch: String) -> Result<(), String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::switch_branch(&root, &branch)).await
}

#[tauri::command]
pub async fn git_commit(
    state: S<'_>,
    workspace_id: String,
    paths: Vec<String>,
    message: String,
) -> Result<String, String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::commit(&root, &paths, &message)).await
}

#[tauri::command]
pub async fn git_log(
    state: S<'_>,
    workspace_id: String,
    limit: usize,
) -> Result<Vec<crate::git::CommitInfo>, String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::log(&root, limit)).await
}

#[tauri::command]
pub async fn git_commit_files(
    state: S<'_>,
    workspace_id: String,
    hash: String,
) -> Result<Vec<crate::git::CommitFile>, String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::commit_files(&root, &hash)).await
}

#[tauri::command]
pub async fn git_fetch(state: S<'_>, workspace_id: String) -> Result<String, String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::fetch(&root)).await
}

#[tauri::command]
pub async fn git_pull(state: S<'_>, workspace_id: String) -> Result<String, String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::pull(&root)).await
}

#[tauri::command]
pub async fn git_push(state: S<'_>, workspace_id: String) -> Result<String, String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::push(&root)).await
}

#[tauri::command]
pub async fn git_sync(state: S<'_>, workspace_id: String) -> Result<String, String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::sync(&root)).await
}

#[tauri::command]
pub async fn git_create_branch(
    state: S<'_>,
    workspace_id: String,
    name: String,
    start_point: String,
    switch_to: bool,
) -> Result<(), String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::create_branch(&root, &name, &start_point, switch_to)).await
}

#[tauri::command]
pub async fn git_rename_branch(
    state: S<'_>,
    workspace_id: String,
    old_name: String,
    new_name: String,
) -> Result<(), String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::rename_branch(&root, &old_name, &new_name)).await
}

#[tauri::command]
pub async fn git_delete_branch(
    state: S<'_>,
    workspace_id: String,
    name: String,
    force: bool,
) -> Result<crate::git::BranchDelete, String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::delete_branch(&root, &name, force)).await
}

#[tauri::command]
pub async fn git_create_tag(
    state: S<'_>,
    workspace_id: String,
    name: String,
    commit: String,
    message: Option<String>,
) -> Result<(), String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::create_tag(&root, &name, &commit, message.as_deref())).await
}

#[tauri::command]
pub async fn git_delete_tag(
    state: S<'_>,
    workspace_id: String,
    name: String,
) -> Result<(), String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::delete_tag(&root, &name)).await
}

#[tauri::command]
pub async fn git_push_tag(
    state: S<'_>,
    workspace_id: String,
    name: String,
) -> Result<String, String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::push_tag(&root, &name)).await
}

#[tauri::command]
pub async fn git_delete_remote_tag(
    state: S<'_>,
    workspace_id: String,
    name: String,
) -> Result<String, String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::delete_remote_tag(&root, &name)).await
}

#[tauri::command]
pub async fn git_merge(
    state: S<'_>,
    workspace_id: String,
    target: String,
) -> Result<crate::git::MergeOutcome, String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::merge(&root, &target)).await
}

#[tauri::command]
pub async fn git_checkout_commit(
    state: S<'_>,
    workspace_id: String,
    commit: String,
) -> Result<(), String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::checkout_commit(&root, &commit)).await
}

#[tauri::command]
pub async fn git_stage(state: S<'_>, workspace_id: String, path: String) -> Result<(), String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::stage_file(&root, &path)).await
}

#[tauri::command]
pub async fn git_unstage(state: S<'_>, workspace_id: String, path: String) -> Result<(), String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::unstage_file(&root, &path)).await
}

#[tauri::command]
pub async fn git_discard(state: S<'_>, workspace_id: String, path: String) -> Result<(), String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::discard_file(&root, &path)).await
}

/// Read one conflicted file with its markers so the window can ask Hakiri about it (R7).
#[tauri::command]
pub async fn git_read_conflict_file(
    state: S<'_>,
    workspace_id: String,
    path: String,
) -> Result<crate::git::ConflictedFile, String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || crate::git::read_conflicted_file(&root, &path)).await
}

/// Write and stage a developer-accepted resolution for one conflicted file; never commits (R7).
#[tauri::command]
pub async fn git_accept_resolution(
    state: S<'_>,
    workspace_id: String,
    path: String,
    content: String,
    expected_digest: Option<String>,
    force: bool,
) -> Result<crate::git::AcceptOutcome, String> {
    let root = workspace_root(&state, &workspace_id)?;
    blocking(move || {
        crate::git::accept_resolution(&root, &path, &content, expected_digest.as_deref(), force)
    })
    .await
}

/// The shells installed on this machine (for the pickers).
#[tauri::command]
pub async fn list_shells() -> Vec<crate::shells::ShellInfo> {
    tauri::async_runtime::spawn_blocking(crate::shells::detect)
        .await
        .unwrap_or_default()
}

/// Stop every running terminal (parallel, up to 10 s) after remembering which workspaces were up.
pub fn stop_everything(state: &Arc<AppState>) {
    let rt = state.rt.clone();
    let up = rt.up_workspace_ids();
    let _ = state.config.lock().set_last_running(up);
    let ids: Vec<String> = rt.all().iter().map(|t| t.id.clone()).collect();
    let handles = stop_many(&rt, ids);
    let (tx, rx) = std::sync::mpsc::channel::<()>();
    std::thread::spawn(move || {
        for h in handles {
            let _ = h.join();
        }
        let _ = tx.send(());
    });
    let _ = rx.recv_timeout(Duration::from_secs(10));
}

// ---- self-update (BRS 7.13)

fn unix_now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

#[tauri::command]
pub fn set_update_settings(
    state: S,
    auto_check: Option<bool>,
    skipped_version: Option<String>,
    clear_skipped: Option<bool>,
) -> Result<(), String> {
    state.config.lock().set_update(|u| {
        if let Some(a) = auto_check {
            u.auto_check = a;
        }
        if clear_skipped == Some(true) {
            u.skipped_version = None;
        }
        if let Some(v) = skipped_version {
            u.skipped_version = Some(v);
        }
    })
}

#[tauri::command]
pub fn set_switch_animations(
    state: S,
    workspace_switch_animation: Option<bool>,
    tab_switch_animation: Option<bool>,
) -> Result<(), String> {
    state
        .config
        .lock()
        .set_switch_animations(workspace_switch_animation, tab_switch_animation)
}

/// Look for a newer signed release. Automatic checks (`force = false`) are limited to one an hour and
/// fail silently; a manual check always asks and reports errors.
#[tauri::command]
pub async fn check_update(
    state: S<'_>,
    force: bool,
) -> Result<Option<crate::update::UpdateInfo>, String> {
    let (auto, last) = {
        let c = state.config.lock();
        (c.config().update.auto_check, c.config().update.last_checked)
    };
    if !force && !crate::update::should_auto_check(auto, last, unix_now()) {
        return Ok(crate::update::cached());
    }
    let found = tauri::async_runtime::spawn_blocking(|| {
        crate::update::check(
            env!("CARGO_PKG_VERSION"),
            &crate::update::base_url(),
            crate::update::PUBLIC_KEY_B64,
            &crate::update::allowed_prefixes(),
        )
    })
    .await
    .map_err(|e| e.to_string())?;
    let _ = state
        .config
        .lock()
        .set_update(|u| u.last_checked = unix_now());
    match found {
        Ok(info) => {
            crate::update::set_cached(info.clone());
            Ok(info)
        }
        Err(e) if force => Err(e),
        Err(e) => {
            crate::logger::log(&format!("automatic update check failed: {e}"));
            Ok(crate::update::cached())
        }
    }
}

/// Download and verify the update found by the last check; emits `update-progress`.
#[tauri::command]
pub async fn download_update(app: AppHandle, state: S<'_>) -> Result<String, String> {
    use tauri::Emitter;
    let info = crate::update::cached()
        .ok_or("There is no update to download. Check for updates first.")?;
    let dir = state.config_dir.join("updates");
    tauri::async_runtime::spawn_blocking(move || {
        let mut last = std::time::Instant::now() - Duration::from_secs(1);
        let path = crate::update::download(
            &info,
            &dir,
            &crate::update::allowed_prefixes(),
            |done, total| {
                if done == total || last.elapsed() >= Duration::from_millis(120) {
                    last = std::time::Instant::now();
                    let _ = app.emit(
                        "update-progress",
                        serde_json::json!({ "done": done, "total": total }),
                    );
                }
            },
        )?;
        Ok(path.display().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Stop everything, start the verified installer, and exit so it can replace the files.
pub fn apply_and_exit(state: &Arc<AppState>, app: &AppHandle, installer: &std::path::Path) {
    stop_everything(state);
    if let Err(e) = crate::update::launch_installer(installer) {
        crate::logger::log(&format!("could not start the installer: {e}"));
        return; // stay running rather than leaving the user with nothing
    }
    crate::ipc::cleanup(&state.config_dir);
    app.exit(0);
}

#[tauri::command]
pub fn apply_update(app: AppHandle, state: S) -> Result<(), String> {
    let info = crate::update::cached().ok_or("There is no update to install.")?;
    let path = crate::update::installer_path(&state.config_dir.join("updates"), &info.version);
    crate::update::verify_file(&path, &info)?; // re-checked right before it runs
    let st = state.inner().clone();
    std::thread::spawn(move || apply_and_exit(&st, &app, &path));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn r9_the_window_receives_the_workspace_list_under_the_workspaces_key() {
        let mut config = Config::default();
        config.workspaces.push(WorkspaceDef {
            id: "w".into(),
            name: "Shop".into(),
            ..Default::default()
        });
        let wire = serde_json::to_value(ConfigView {
            config,
            status: ConfigStatus {
                locked: false,
                permanent: false,
                message: None,
                path: "C:\\tinkerdeck.json".into(),
            },
            job_warning: None,
        })
        .unwrap();
        assert_eq!(wire["config"]["version"], 2);
        assert_eq!(wire["config"]["workspaces"][0]["name"], "Shop");
        assert!(wire["config"].get("apps").is_none(), "{wire}");
    }
}
