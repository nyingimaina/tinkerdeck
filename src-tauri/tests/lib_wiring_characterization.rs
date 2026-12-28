#![cfg(windows)]

//! Characterization of the legacy setup module before the minimal watcher adapter is added
//! (USR-004, R9). These pin the command registration, managed states, invoke gate, main-webview
//! event targeting and close-request handling that must stay unchanged.

const LIB: &str = include_str!("../src/lib.rs");

#[test]
fn r9_lib_command_registration_keeps_every_existing_command() {
    assert!(
        LIB.contains("gate_app_commands(tauri::generate_handler!["),
        "the invoke gate still wraps the whole app handler"
    );
    assert!(
        LIB.contains(".run(tauri::generate_context!())"),
        "the app is still started through the generated Tauri context"
    );
    let commands = [
        "commands::get_config",
        "commands::save_workspaces",
        "commands::set_theme",
        "commands::set_switch_animations",
        "commands::start_terminal",
        "commands::stop_terminal",
        "commands::git_info",
        "commands::check_update",
        "editor_cmds::editor_open",
        "editor_cmds::editor_save_any",
        "themes_cmds::themes_load",
        "features::explorer::commands::explorer_list",
        "features::explorer::commands::explorer_drives",
        "features::explorer::commands::explorer_home",
        "features::explorer::commands::explorer_create",
        "features::explorer::commands::explorer_rename",
        "features::explorer::commands::explorer_move",
        "features::explorer::commands::explorer_delete",
        "features::explorer::commands::explorer_reveal",
        "features::explorer::walk_commands::explorer_files",
        "features::explorer::walk_commands::explorer_find",
        "features::explorer::walk_commands::explorer_cancel",
        "features::hakiri::commands::hakiri_generate_commit_message",
        "features::diagnostics::commands::editor_analyze",
        "features::browser::commands::browser_open",
        "features::browser::commands::browser_state",
    ];
    for command in commands {
        assert!(
            LIB.contains(command),
            "the existing command registration is frozen: missing {command}"
        );
    }
}

#[test]
fn r5_the_window_console_finish_command_is_retired_from_the_handler_list() {
    assert!(
        !LIB.contains("notify_console_finished"),
        "the window's finish-notification trigger must not be registered (R5)"
    );
    const COMMANDS: &str = include_str!("../src/features/notifications/commands.rs");
    assert!(
        !COMMANDS.contains("tauri::command"),
        "the retired notification commands module exposes no Tauri command (A3)"
    );
}

#[test]
fn r9_lib_state_setup_and_main_webview_targeting_are_unchanged() {
    assert!(LIB.contains("app.manage(state.clone());"));
    assert!(LIB.contains("app.manage(editor_cmds::new_state("));
    assert!(LIB.contains("app.manage(browser);"));
    assert!(LIB.contains("notifications::install_notifier("));
    assert!(LIB.contains("features::browser::controller::is_browser_webview_label("));
    assert!(LIB.contains("invoke.message.webview_ref().label()"));
    assert!(LIB.contains("return false;"));
    assert!(
        LIB.contains("tauri::EventTarget::webview(\"main\")"),
        "events to the window keep targeting the main webview only"
    );
    assert!(LIB.contains("\"browser-state\""));
    assert!(LIB.contains("if args.iter().any(|a| a == \"--background\")"));
    assert!(LIB.contains("editor::files_from_args(&args)"));
}

#[test]
fn r9_lib_close_request_handling_is_unchanged() {
    assert!(LIB.contains(".on_window_event(|window, event| {"));
    assert!(LIB.contains("if let WindowEvent::CloseRequested { api, .. } = event {"));
    assert!(LIB.contains("let running = state.rt.any_up();"));
    assert!(LIB.contains("features::editor::unsaved_open(&store)"));
    assert!(LIB.contains("features::window_close::close_requested(running, unsaved)"));
    assert!(LIB.contains("api.prevent_close();"));
    assert!(LIB.contains("let _ = window.emit(\"close-requested\", payload);"));
}

#[test]
fn r7_r9_main_window_destroyed_stops_watchers_and_leaves_other_windows_alone() {
    let branch_start = LIB
        .find("if let WindowEvent::Destroyed = event {")
        .expect("the main-window Destroyed handler exists");
    let rest = &LIB[branch_start..];
    let branch_end = rest
        .find("if let WindowEvent::CloseRequested { api, .. } = event {")
        .expect("the existing close-request handler still follows the Destroyed branch");
    let destroyed = &rest[..branch_end];

    let guard = destroyed
        .find("if window.label() == \"main\"")
        .expect("only the main window's destroy clears explorer watchers");
    let lookup = destroyed
        .find("try_state::<Arc<features::explorer::watch::FolderWatcher>>()")
        .expect("the main window destroy locates the managed explorer watcher");
    let stop = destroyed
        .find("let _ = watcher.reconfigure(&[]);")
        .expect("the main window destroy stops every watcher");
    assert!(
        guard < lookup && lookup < stop,
        "the watcher reset only runs inside the main-window guard"
    );
    assert!(
        !destroyed.contains("prevent_close") && !destroyed.contains("close-requested"),
        "the Destroyed branch does not alter existing close-request handling"
    );
}

#[test]
fn r9_lib_stays_a_thin_adapter_without_watcher_logic() {
    assert!(!LIB.contains("RecommendedWatcher"));
    assert!(!LIB.contains("notify::"));
    assert!(!LIB.contains("DEBOUNCE"));
    assert!(!LIB.contains("list_level("));
    assert!(!LIB.contains("std::thread"));
    assert!(!LIB.contains("Condvar"));
}
