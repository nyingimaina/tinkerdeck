#![cfg(windows)]

mod ansi;
mod brief;
pub mod commands;
pub mod config;
mod detect;
pub mod editor;
mod editor_cmds;
mod engine;
pub mod features;
mod gallery;
pub mod git;
mod ipc;
mod job;
mod legacy;
pub mod logger;
pub mod model;
mod paths;
mod ready;
mod ring;
pub mod runtime;
pub mod shared;
pub mod shells;
pub mod state;
mod themes;
mod themes_cmds;
mod update;

use commands::AppState;
use features::notifications::{self, NotificationCore, TaskEvent};
use parking_lot::Mutex;
use runtime::Runtime;
use state::TermState;
use std::sync::Arc;
use std::time::Instant;
use tauri::{Emitter, Manager, WindowEvent};
use tauri_plugin_notification::NotificationExt;

/// Raises the long-task finish toast through the Tauri notification plugin (R8, A3). A blocked or
/// missing permission returns an error that the feature logs; the task has already finished.
struct TauriNotifier {
    app: tauri::AppHandle,
}

impl notifications::Notifier for TauriNotifier {
    fn show(&self, notification: &notifications::Notification) -> Result<(), String> {
        // Waiting-terminal toasts use a click callback that also fires from the Windows Action
        // Center, where the plugin reports no click once the toast has left the screen (R2).
        if notification.id == Some(notifications::prompt::PROMPT_NOTIFICATION_ID) {
            if let Ok(()) = notifications::balloon::show(notification) {
                return Ok(());
            }
        }
        let mut builder = self
            .app
            .notification()
            .builder()
            .title(&notification.title)
            .body(&notification.body);
        if let Some(id) = notification.id {
            builder = builder.id(id);
        }
        builder.show().map_err(|e| e.to_string())
    }
}

/// Bring the already-running main window to the front: unhide it after `--background`,
/// unminimize it and focus it (R2).
fn bring_main_window_to_front(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Map a terminal transition to the notification feature's event (R8, A4). Recording starts at
/// Running and only a natural finish (Exited, or exit-0 Detached) can raise a toast.
fn task_event(state: &TermState) -> TaskEvent {
    match state {
        TermState::Running => TaskEvent::Running,
        TermState::Exited { code } => TaskEvent::Exited { code: *code },
        TermState::Detached => TaskEvent::Detached,
        TermState::Stopped
        | TermState::Starting
        | TermState::Stopping
        | TermState::FailedToStart { .. } => TaskEvent::NotRunning,
    }
}

/// Refuse every app command that arrives from one of the untrusted browser child webviews (A3).
///
/// The browser page gets no capability entry (both capability files target `webviews: ["main"]`),
/// and this is the second lock: even a page that reaches the IPC bridge cannot run a single app
/// command, because its `browser-<n>` label is refused here before the app's own handlers run.
fn gate_app_commands<R, F>(
    inner: F,
) -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static
where
    R: tauri::Runtime + 'static,
    F: Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static,
{
    move |invoke| {
        if features::browser::controller::is_browser_webview_label(
            invoke.message.webview_ref().label(),
        ) {
            return false;
        }
        inner(invoke)
    }
}

pub fn run() {
    tauri::Builder::default()
        // Single instance first: a second launch focuses the first window (BRS 6.8).
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            // `tdk` starting the engine again with --background must not pop the window up
            if args.iter().any(|a| a == "--background") {
                return;
            }
            // "Edit with Tinkerdeck" from Explorer while the app is already running
            for f in editor::files_from_args(&args) {
                let _ = app.emit("editor-open", f);
            }
            bring_main_window_to_front(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let dir = app.path().app_config_dir()?;
            logger::init(&dir);
            // an installation from before the rename: carry its saved workspaces and editor files over (copy only)
            if let Some(old) = legacy::old_dir_beside(&dir) {
                match legacy::migrate(&dir, &old) {
                    Ok(true) => logger::log("carried over saved workspaces and editor files from the previous version's folder"),
                    Ok(false) => {}
                    Err(e) => logger::log(&format!("could not carry over the previous version's data: {e}")),
                }
            }
            let job_result = if std::env::var_os("TINKERDECK_NO_JOB").is_some() {
                Err("disabled by TINKERDECK_NO_JOB".to_string())
            } else {
                job::init_launcher_job()
            };
            let job_warning = match job_result {
                Ok(()) => None,
                Err(e) => {
                    logger::log(&format!("launcher job unavailable: {e}"));
                    Some("Crash cleanup is unavailable in this environment: if the launcher crashes, terminals may keep running.".to_string())
                }
            };
            let config = config::ConfigStore::load(&dir);
            // The one process-wide notifier, installed once; without it a finish is still recorded
            // and the task still runs (R8, A3).
            notifications::install_notifier(Arc::new(TauriNotifier { app: app.handle().clone() }));
            // The in-app (web) provider is the second provider: it only fires when the OS alert was
            // not shown (R5, R6).
            notifications::install_in_app_notifier(Arc::new(
                notifications::window::WindowNotifier::new(app.handle().clone()),
            ));
            // Waiting-terminal notifications need a click callback that also works from the
            // Windows Action Center; the hidden window lives on the main thread (R2).
            let balloon_click = app.handle().clone();
            notifications::balloon::install(Arc::new(move || {
                bring_main_window_to_front(&balloon_click);
            }));
            let long_tasks = Arc::new(NotificationCore::new());
            let handle = app.handle().clone();
            let state_notifications = Arc::clone(&long_tasks);
            let rt = Runtime::new(Arc::new(move |payload| {
                // Record the task clock first, without reading config or touching the toast path.
                let task = state_notifications.observe_event(
                    &payload.terminal_id,
                    &payload.workspace_id,
                    task_event(&payload.state),
                    Instant::now(),
                );
                // Forward the state change first so a slow, blocked or missing notifier never holds
                // up the window's update (R4).
                let _ = handle.emit("terminal-state", payload);
                let Some(task) = task else { return; };
                let named = match handle.try_state::<Arc<AppState>>() {
                    Some(state) => {
                        let store = state.config.lock();
                        notifications::with_config_names(task, Some(store.config()))
                    }
                    None => notifications::with_config_names(task, None),
                };
                // Toast delivery runs on the core's bounded worker, never on the terminal thread.
                state_notifications.enqueue(named);
            }));
            rt.spawn_flusher();
            // Opt-in stdin prompts go to the main webview only, like browser-state and
            // explorer-fs-changed, so a browser child never receives prompt text (A6, R10, R12).
            let prompt_handle = app.handle().clone();
            rt.set_prompt_emitter(Arc::new(move |event| {
                let terminal_id = event.terminal_id.clone();
                let workspace_id = event.workspace_id.clone();
                let is_clear = event.is_clear();
                let _ = prompt_handle.emit_to(
                    tauri::EventTarget::webview("main"),
                    "stdin-prompt",
                    event,
                );
                if is_clear {
                    return;
                }
                let notice = match prompt_handle.try_state::<Arc<AppState>>() {
                    Some(state) => {
                        let store = state.config.lock();
                        notifications::prompt::notice_from_config(
                            store.config(),
                            &terminal_id,
                            &workspace_id,
                        )
                    }
                    None => notifications::prompt::notice_for(&terminal_id, &workspace_id),
                };
                notifications::prompt::deliver_async(notice);
            }));
            // Long Console finishes are detected from OSC 133/633 marks in the PTY reader and
            // handed to the same core authority; the window never delivers its own toast
            // (R1, R2, R5, A1).
            let finish_handle = app.handle().clone();
            let finish_notifications = Arc::clone(&long_tasks);
            rt.set_finish_emitter(Arc::new(move |task| {
                let named = match finish_handle.try_state::<Arc<AppState>>() {
                    Some(state) => {
                        let store = state.config.lock();
                        notifications::with_config_names(task, Some(store.config()))
                    }
                    None => notifications::with_config_names(task, None),
                };
                finish_notifications.enqueue(named);
            }));
            let state = Arc::new(AppState { config: Mutex::new(config), rt, config_dir: dir.clone(), job_warning });
            app.manage(state.clone());
            // The resource monitor (R6, R7, A2): one process-lifetime thread samples the whole
            // process tree and sends its typed reading to the main webview only, like
            // browser-state. The preference starts it on or off as saved.
            let usage_events = app.handle().clone();
            let usage_emit: features::resources::UsageEmitter = Arc::new(move |usage| {
                let _ = usage_events.emit_to(
                    tauri::EventTarget::webview("main"),
                    "resource-usage",
                    usage,
                );
            });
            let live_terminals = Arc::clone(&state.rt);
            let monitor = Arc::new(features::resources::ResourceMonitor::new(
                Arc::new(features::resources::sample::WindowsProcessSource),
                std::process::id(),
                Arc::new(move || live_terminals.live_pids()),
                usage_emit,
                features::resources::SAMPLE_INTERVAL,
            ));
            monitor.set_enabled(state.config.lock().config().resource_readout);
            app.manage(monitor.clone());
            if let Err(e) = monitor.start() {
                logger::log(&format!("resource monitor unavailable: {e}"));
            }
            // A click on the waiting-terminal toast only brings the window forward; the form is
            // already open at the app root and no input is ever sent from a notification.
            let focus_handle = app.handle().clone();
            let _ = app.notification().on_action(move |action| {
                if notifications::prompt::is_prompt_click(
                    action.action_id(),
                    action.notification().map(|shown| shown.id()),
                ) {
                    bring_main_window_to_front(&focus_handle);
                }
            });
            app.manage(editor_cmds::new_state(&dir, &std::env::args().collect::<Vec<_>>()));
            // The per-workspace browser (A3): one managed controller over the native
            // child-webview surface. Every state change is a typed event to the main webview
            // only, so a browser child never receives the app's own events.
            let browser_events = app.handle().clone();
            let browser_emit: features::browser::controller::StateEmitter =
                Arc::new(move |browser_state| {
                    let _ = browser_events.emit_to(
                        tauri::EventTarget::webview("main"),
                        "browser-state",
                        browser_state,
                    );
                });
            let browser_surface = Arc::new(
                features::browser::tauri_surface::TauriBrowserSurface::new(app.handle().clone()),
            );
            let browser = Arc::new(features::browser::controller::BrowserController::new(
                browser_surface,
                browser_emit,
            ));
            app.manage(browser);
            // The Files explorer watcher (R1, R2, R3): new code in features::explorer drives the
            // shown folders; notices go to the main webview only, like browser-state.
            let explorer_events = app.handle().clone();
            let explorer_emit: features::explorer::watch::ChangeEmitter =
                Arc::new(move |changed| {
                    let _ = explorer_events.emit_to(
                        tauri::EventTarget::webview("main"),
                        "explorer-fs-changed",
                        changed,
                    );
                });
            app.manage(Arc::new(features::explorer::watch::FolderWatcher::new(
                explorer_emit,
            )));
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.set_title(&model::window_title(env!("CARGO_PKG_VERSION")));
                // `tdk` starts the app hidden when nothing is running yet (BRS 7.12)
                if std::env::args().any(|a| a == "--background") {
                    let _ = w.hide();
                }
            }
            // control channel for tdk and the MCP server
            let exit_handle = app.handle().clone();
            let exit_state = state.clone();
            let quit: Arc<dyn Fn() + Send + Sync> = Arc::new(move || {
                commands::stop_everything(&exit_state);
                ipc::cleanup(&exit_state.config_dir);
                exit_handle.exit(0);
            });
            let engine = Arc::new(engine::Engine::new(state.clone(), quit));
            let (hook_state, hook_app) = (state, app.handle().clone());
            engine.set_update_hook(Arc::new(move |installer| commands::apply_and_exit(&hook_state, &hook_app, &installer)));
            match ipc::start(engine, &dir) {
                Ok(h) => logger::log(&format!("control channel on 127.0.0.1:{}", h.port)),
                Err(e) => logger::log(&format!("control channel unavailable: {e}")),
            }
            logger::log(&format!("launcher started, version {}", env!("CARGO_PKG_VERSION")));
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::Destroyed = event {
                if window.label() == "main" {
                    if let Some(watcher) = window
                        .app_handle()
                        .try_state::<Arc<features::explorer::watch::FolderWatcher>>()
                    {
                        let _ = watcher.reconfigure(&[]);
                    }
                }
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                let Some(state) = window.app_handle().try_state::<Arc<AppState>>() else { return };
                let running = state.rt.any_up();
                let unsaved = window
                    .app_handle()
                    .try_state::<Arc<editor_cmds::EditorState>>()
                    .map(|editor| {
                        let store = editor.store.lock();
                        features::editor::unsaved_open(&store)
                    })
                    .unwrap_or(0);
                // Always ask the window: its live dirty editor tabs can be ahead of the store
                // snapshot, so the core cannot let the close through on these counts alone (REV-1).
                let payload = features::window_close::close_requested(running, unsaved);
                api.prevent_close();
                let _ = window.emit("close-requested", payload);
            }
        })
        .invoke_handler(features::quality::history_commands::forget_removed(gate_app_commands(tauri::generate_handler![
            commands::get_config,
            commands::save_workspaces,
            commands::set_theme,
            commands::set_shell,
            commands::set_last_running,
            commands::ack_config,
            commands::terminal_states,
            commands::start_terminal,
            commands::stop_terminal,
            commands::restart_terminal,
            commands::start_all,
            commands::stop_all,
            commands::write_input,
            commands::resize,
            commands::attach,
            commands::open_config_folder,
            commands::quit_app,
            commands::detect_workspace,
            commands::suggest_commands,
            commands::list_subfolders,
            commands::docker_containers,
            commands::set_favourite,
            commands::touch_workspace,
            commands::paths_exist,
            commands::git_info,
            commands::git_changes,
            commands::git_branches,
            commands::git_switch,
            commands::git_commit,
            commands::git_log,
            commands::git_commit_files,
            commands::git_fetch,
            commands::git_pull,
            commands::git_push,
            commands::git_sync,
            commands::git_create_branch,
            commands::git_rename_branch,
            commands::git_delete_branch,
            commands::git_create_tag,
            commands::git_delete_tag,
            commands::git_push_tag,
            commands::git_delete_remote_tag,
            commands::git_merge,
            commands::git_checkout_commit,
            commands::git_stage,
            commands::git_unstage,
            commands::git_discard,
            commands::git_read_conflict_file,
            commands::git_accept_resolution,
            commands::list_shells,
            commands::set_update_settings,
            commands::set_switch_animations,
            commands::check_update,
            commands::download_update,
            commands::apply_update,
            editor_cmds::editor_list,
            editor_cmds::editor_open,
            editor_cmds::editor_new,
            editor_cmds::editor_new_in,
            editor_cmds::editor_load,
            editor_cmds::editor_snapshot,
            editor_cmds::editor_save,
            editor_cmds::editor_close,
            editor_cmds::editor_restore,
            editor_cmds::editor_discard,
            editor_cmds::editor_take_pending,
            editor_cmds::editor_touch,
            editor_cmds::editor_open_any,
            editor_cmds::editor_load_any,
            editor_cmds::editor_save_any,
            editor_cmds::editor_read_bytes,
            themes_cmds::themes_load,
            themes_cmds::themes_save,
            themes_cmds::themes_search_online,
            themes_cmds::themes_fetch_online,
            themes_cmds::themes_scan_local,
            themes_cmds::themes_read_local,
            features::explorer::commands::explorer_list,
            features::explorer::commands::explorer_drives,
            features::explorer::commands::explorer_home,
            features::explorer::commands::explorer_create,
            features::explorer::commands::explorer_rename,
            features::explorer::commands::explorer_move,
            features::explorer::commands::explorer_delete,
            features::explorer::commands::explorer_reveal,
            features::explorer::walk_commands::explorer_files,
            features::explorer::walk_commands::explorer_find,
            features::explorer::walk_commands::explorer_cancel,
            features::explorer::watch_commands::explorer_watch,
            features::hakiri::commands::hakiri_generate_commit_message,
            features::hakiri::commands::hakiri_cancel_generate,
            features::hakiri::commands::hakiri_status,
            features::hakiri::commands::hakiri_models,
            features::hakiri::commands::hakiri_propose_conflict_resolution,
            features::hakiri::commands::set_hakiri_commit_message_model,
            features::hakiri::commands::set_hakiri_commit_message_selection,
            features::hakiri::commands::set_hakiri_executable,
            features::quality::commands::quality_availability,
            features::quality::commands::quality_rules,
            features::quality::commands::quality_save_rule,
            features::quality::commands::quality_delete_rule,
            features::quality::commands::quality_set_default_enabled,
            features::quality::commands::quality_run_check,
            features::quality::commands::quality_starter_rules,
            features::quality::commands::quality_sort_rules,
            features::quality::history_commands::quality_history_page,
            features::quality::history_commands::quality_history_report,
            features::quality::history_commands::quality_history_trends,
            features::quality::history_commands::quality_history_overview,
            features::diagnostics::commands::editor_analyze,
            features::browser::commands::browser_open,
            features::browser::commands::browser_navigate,
            features::browser::commands::browser_back,
            features::browser::commands::browser_forward,
            features::browser::commands::browser_reload,
            features::browser::commands::browser_set_bounds,
            features::browser::commands::browser_set_visible,
            features::browser::commands::browser_offload,
            features::browser::commands::browser_forget,
            features::browser::commands::browser_state,
            features::resources::commands::resource_usage,
            features::resources::commands::set_resource_readout,
        ])))
        .run(tauri::generate_context!())
        .unwrap_or_else(|e| {
            logger::log(&format!("fatal: {e}"));
        });
}
