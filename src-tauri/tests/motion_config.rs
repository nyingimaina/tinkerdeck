#![cfg(windows)]

//! The persisted switch-animation preferences (R8, A1, A2): additive defaults, independent
//! updates, preserved config version and fields, and the usual locked-config protection.

use std::fs;
use std::path::Path;
use tempfile::tempdir;
use tinkerdeck_lib::config::{ConfigStore, FILE_NAME};
use tinkerdeck_lib::model::Config;

fn write(dir: &Path, text: &str) {
    fs::write(dir.join(FILE_NAME), text).expect("write config");
}

fn read(dir: &Path) -> String {
    fs::read_to_string(dir.join(FILE_NAME)).expect("read config")
}

#[test]
fn r8_config_without_motion_fields_loads_with_both_animations_on() {
    let d = tempdir().expect("dir");
    write(
        d.path(),
        r#"{"version":2,"theme":"dark","shell":"powershell.exe","workspaces":[]}"#,
    );
    let store = ConfigStore::load(d.path());
    let c = store.config();
    assert!(c.workspace_switch_animation);
    assert!(c.tab_switch_animation);

    let parsed: Config =
        serde_json::from_str(r#"{"version":2,"workspaces":[]}"#).expect("old config parses");
    assert!(parsed.workspace_switch_animation);
    assert!(parsed.tab_switch_animation);
    assert_eq!(parsed.version, 2);
}

#[test]
fn r8_false_round_trips_under_camel_case_and_saving_one_flag_keeps_the_other() {
    let d = tempdir().expect("dir");
    write(
        d.path(),
        r#"{"version":2,"theme":"light","shell":"pwsh.exe","lastRunning":["a1"],"workspaces":[{"id":"a1","name":"Shop","root":"C:\\shop"}],"update":{"autoCheck":false,"skippedVersion":"9.9.9","lastChecked":42},"hakiri":{"commitMessage":{"model":"opus","tool":"claude"}}}"#,
    );
    let mut store = ConfigStore::load(d.path());
    store
        .set_switch_animations(Some(false), None)
        .expect("save workspace flag");

    let value: serde_json::Value =
        serde_json::from_str(&read(d.path())).expect("saved config is JSON");
    assert_eq!(value["workspaceSwitchAnimation"], serde_json::json!(false));
    assert_eq!(value["tabSwitchAnimation"], serde_json::json!(true));
    assert_eq!(value["version"], serde_json::json!(2));
    assert_eq!(value["theme"], serde_json::json!("light"));
    assert_eq!(value["shell"], serde_json::json!("pwsh.exe"));
    assert_eq!(value["workspaces"][0]["id"], serde_json::json!("a1"));
    assert_eq!(value["update"]["autoCheck"], serde_json::json!(false));
    assert_eq!(
        value["update"]["skippedVersion"],
        serde_json::json!("9.9.9")
    );
    assert_eq!(
        value["hakiri"]["commitMessage"]["model"],
        serde_json::json!("opus")
    );

    store
        .set_switch_animations(None, Some(false))
        .expect("save tab flag");
    let reloaded = ConfigStore::load(d.path());
    assert!(!reloaded.config().workspace_switch_animation);
    assert!(!reloaded.config().tab_switch_animation);
    assert_eq!(reloaded.config().version, 2);
    assert_eq!(reloaded.config().theme, "light");
    assert_eq!(reloaded.config().shell, "pwsh.exe");
    assert_eq!(
        reloaded.config().update.skipped_version.as_deref(),
        Some("9.9.9")
    );
    assert_eq!(
        reloaded.config().hakiri.commit_message.model.as_deref(),
        Some("opus")
    );

    let mut back = ConfigStore::load(d.path());
    back.set_switch_animations(Some(true), Some(true))
        .expect("save both flags");
    let text = read(d.path());
    let value: serde_json::Value = serde_json::from_str(&text).expect("saved config is JSON");
    assert_eq!(value["workspaceSwitchAnimation"], serde_json::json!(true));
    assert_eq!(value["tabSwitchAnimation"], serde_json::json!(true));
}

#[test]
fn r8_a_locked_config_refuses_the_motion_save_and_leaves_the_file_untouched() {
    let d = tempdir().expect("dir");
    write(d.path(), "broken");
    let mut store = ConfigStore::load(d.path());
    assert!(store.status().locked);
    let result = store.set_switch_animations(Some(false), Some(false));
    assert!(result.is_err());
    assert_eq!(read(d.path()), "broken");
}
