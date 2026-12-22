//! Terminal placement decode, normalization and legacy-safe save (R1, R4, A1).

use std::path::Path;
use tinkerdeck_lib::config::{ConfigStore, FILE_NAME};
use tinkerdeck_lib::features::placement::{self, FAB, TAB};
use tinkerdeck_lib::model::{Config, TerminalDef, WorkspaceDef};

fn write_config(dir: &Path, text: &str) {
    std::fs::write(dir.join(FILE_NAME), text).expect("write the config file");
}

fn names(config: &Config) -> Vec<(&str, &str)> {
    config.workspaces[0]
        .terminals
        .iter()
        .map(|t| (t.id.as_str(), t.placement.as_str()))
        .collect()
}

#[test]
fn a1_missing_null_non_string_and_unknown_placements_load_as_tab_without_locking_the_config() {
    let dir = tempfile::tempdir().expect("temp dir");
    write_config(
        dir.path(),
        r#"{
          "version": 2,
          "workspaces": [{
            "id": "a1",
            "name": "Shop",
            "root": "C:\\shop",
            "terminals": [
              {"id":"none","name":"None"},
              {"id":"null","name":"Null","placement":null},
              {"id":"number","name":"Number","placement":42},
              {"id":"bool","name":"Bool","placement":true},
              {"id":"object","name":"Object","placement":{"value":"fab"}},
              {"id":"unknown","name":"Unknown","placement":"sideways"},
              {"id":"fab","name":"Fab","placement":"fab"},
              {"id":"tab","name":"Tab","placement":"tab"}
            ]
          }]
        }"#,
    );

    let store = ConfigStore::load(dir.path());
    assert!(
        !store.status().locked,
        "legacy or unknown placements must not lock the config: {:?}",
        store.status().message
    );
    assert_eq!(
        names(store.config()),
        vec![
            ("none", TAB),
            ("null", TAB),
            ("number", TAB),
            ("bool", TAB),
            ("object", TAB),
            ("unknown", TAB),
            ("fab", FAB),
            ("tab", TAB),
        ]
    );
    assert_eq!(store.config().workspaces[0].name, "Shop");
}

#[test]
fn r1_r4_placement_saves_fab_and_omits_the_default_tab_so_older_files_keep_their_shape() {
    let mut terminal = TerminalDef {
        id: "t1".into(),
        name: "api".into(),
        ..Default::default()
    };
    assert_eq!(terminal.placement, TAB);
    assert_eq!(TerminalDef::default().placement, TAB);
    let tab_json = serde_json::to_string(&terminal).expect("serialize a tab terminal");
    assert!(
        !tab_json.contains("placement"),
        "Show In Tab omits the field: {tab_json}"
    );

    terminal.placement = FAB.into();
    let fab_json = serde_json::to_string(&terminal).expect("serialize a fab terminal");
    assert!(fab_json.contains(r#""placement":"fab""#), "{fab_json}");
    let read: TerminalDef = serde_json::from_str(&fab_json).expect("parse the fab terminal");
    assert_eq!(read.placement, FAB);
    let from_tab: TerminalDef = serde_json::from_str(&tab_json).expect("parse the tab terminal");
    assert_eq!(from_tab.placement, TAB);

    assert_eq!(placement::normalize(None), TAB);
    assert_eq!(placement::normalize(Some("tab")), TAB);
    assert_eq!(placement::normalize(Some("unknown")), TAB);
    assert_eq!(placement::normalize(Some("fab")), FAB);
    assert!(placement::is_tab(TAB));
    assert!(!placement::is_tab(FAB));
}

#[test]
fn a1_a_placement_save_changes_only_the_target_terminal_and_preserves_every_other_field_and_workspace(
) {
    let dir = tempfile::tempdir().expect("temp dir");
    write_config(
        dir.path(),
        r#"{
          "version": 2,
          "theme": "light",
          "shell": "gitbash",
          "workspaces": [
            {
              "id": "a1",
              "name": "Shop",
              "root": "C:\\shop",
              "favourite": true,
              "lastOpened": 1700000000,
              "terminals": [
                {
                  "id": "t1",
                  "name": "api",
                  "cwd": "src",
                  "command": "dotnet run",
                  "stopCommand": "taskkill api",
                  "env": {"ASPNETCORE_ENVIRONMENT": "Development"},
                  "shell": "gitbash",
                  "readyPattern": "Now listening",
                  "readyUrl": "http://localhost:5000/health",
                  "executable": false
                },
                {"id": "t2", "name": "web", "command": "npm run dev"}
              ]
            },
            {
              "id": "a2",
              "name": "Docs",
              "root": "C:\\docs",
              "terminals": [{"id": "t3", "name": "mkdocs", "placement": "fab"}]
            }
          ]
        }"#,
    );

    let mut store = ConfigStore::load(dir.path());
    let before = store.config().clone();
    let mut workspaces = before.workspaces.clone();
    let target = &mut workspaces[0].terminals[0];
    target.placement = FAB.into();
    store
        .set_workspaces(workspaces)
        .expect("placement save succeeds through the existing config path");

    let reloaded = ConfigStore::load(dir.path());
    assert!(!reloaded.status().locked);
    let after = reloaded.config();
    assert_eq!(after.theme, "light");
    assert_eq!(after.shell, "gitbash");

    let t1 = &after.workspaces[0].terminals[0];
    assert_eq!(t1.placement, FAB);
    assert_eq!(
        (
            t1.id.as_str(),
            t1.name.as_str(),
            t1.cwd.as_str(),
            t1.command.as_str(),
            t1.stop_command.as_deref(),
            t1.shell.as_deref(),
            t1.ready_pattern.as_deref(),
            t1.ready_url.as_deref(),
            t1.executable,
        ),
        (
            "t1",
            "api",
            "src",
            "dotnet run",
            Some("taskkill api"),
            Some("gitbash"),
            Some("Now listening"),
            Some("http://localhost:5000/health"),
            false,
        )
    );
    assert_eq!(
        t1.env.get("ASPNETCORE_ENVIRONMENT").map(String::as_str),
        Some("Development")
    );

    // The other terminal, its workspace and the other workspace keep everything else unchanged.
    assert_eq!(
        after.workspaces[0].terminals[1],
        before.workspaces[0].terminals[1]
    );
    assert_eq!(after.workspaces[0].terminals[1].placement, TAB);
    assert_eq!(after.workspaces[0].name, "Shop");
    assert!(after.workspaces[0].favourite);
    assert_eq!(after.workspaces[0].last_opened, Some(1_700_000_000));
    assert_eq!(after.workspaces[1], before.workspaces[1]);
    assert_eq!(after.workspaces[1].terminals[0].placement, FAB);

    let raw: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(dir.path().join(FILE_NAME)).expect("read saved config"),
    )
    .expect("saved config is json");
    let saved_terminals = &raw["workspaces"][0]["terminals"];
    assert_eq!(saved_terminals[0]["placement"], "fab");
    assert_eq!(saved_terminals[1]["id"], "t2");
    assert!(
        saved_terminals[1].get("placement").is_none(),
        "an unchanged Show In Tab terminal keeps the older file shape: {saved_terminals}"
    );
    assert_eq!(saved_terminals[0]["stopCommand"], "taskkill api");
    assert_eq!(saved_terminals[0]["readyPattern"], "Now listening");
    assert_eq!(saved_terminals[0]["executable"], false);
}

#[test]
fn a1_a_placement_save_does_not_overwrite_an_unparseable_config() {
    let dir = tempfile::tempdir().expect("temp dir");
    write_config(dir.path(), "{ not valid json");
    let mut store = ConfigStore::load(dir.path());
    assert!(store.status().locked);
    let result = store.set_workspaces(vec![WorkspaceDef {
        id: "a1".into(),
        name: "Shop".into(),
        root: "C:\\shop".into(),
        terminals: vec![TerminalDef {
            id: "t1".into(),
            name: "api".into(),
            placement: FAB.into(),
            ..Default::default()
        }],
        ..Default::default()
    }]);
    assert!(result.is_err(), "a corrupt config refuses placement saves");
    assert_eq!(
        std::fs::read_to_string(dir.path().join(FILE_NAME)).expect("read file"),
        "{ not valid json"
    );
}

#[test]
fn r14_a4_a_corrupt_config_with_a_good_backup_is_never_overwritten_by_a_placement_save() {
    let dir = tempfile::tempdir().expect("temp dir");
    let good = r#"{
      "version": 2,
      "theme": "light",
      "workspaces": [{
        "id": "a1",
        "name": "Shop",
        "root": "C:\\shop",
        "terminals": [
          {"id": "t1", "name": "api", "command": "dotnet run"},
          {"id": "t2", "name": "web", "command": "npm run dev"}
        ]
      }]
    }"#;
    let corrupt = "{ not valid json";
    write_config(dir.path(), good);
    std::fs::write(dir.path().join(format!("{FILE_NAME}.bak")), good).expect("write the backup");
    write_config(dir.path(), corrupt);

    let mut store = ConfigStore::load(dir.path());
    assert!(store.status().locked, "a corrupt main file locks saving");
    let before = store.config().clone();

    let mut workspaces = before.workspaces.clone();
    workspaces[0].terminals[0].placement = FAB.into();
    let result = store.set_workspaces(workspaces);
    let message = result.expect_err("a corrupt config refuses placement saves");
    assert!(
        message.contains("locked") && message.contains("Your saved workspaces"),
        "the failure is clear and readable: {message}"
    );

    assert_eq!(
        std::fs::read_to_string(dir.path().join(FILE_NAME)).expect("read main"),
        corrupt,
        "the unparseable main file stays byte-for-byte unchanged"
    );
    assert_eq!(
        std::fs::read_to_string(dir.path().join(format!("{FILE_NAME}.bak"))).expect("read bak"),
        good,
        "the good backup stays byte-for-byte unchanged"
    );
    assert_eq!(
        store.config().workspaces,
        before.workspaces,
        "no terminal's saved fields or placement change"
    );
    assert_eq!(names(store.config()), vec![("t1", TAB), ("t2", TAB)]);
    assert!(!dir.path().join(format!("{FILE_NAME}.tmp")).exists());
}

#[test]
fn r14_a4_a_failed_placement_write_keeps_the_previous_placement_and_other_terminal_fields() {
    let dir = tempfile::tempdir().expect("temp dir");
    write_config(
        dir.path(),
        r#"{
          "version": 2,
          "workspaces": [{
            "id": "a1",
            "name": "Shop",
            "root": "C:\\shop",
            "terminals": [
              {"id": "t1", "name": "api", "command": "dotnet run", "cwd": "src"},
              {"id": "t2", "name": "web", "command": "npm run dev", "stopCommand": "taskkill web"}
            ]
          }]
        }"#,
    );
    let mut store = ConfigStore::load(dir.path());
    let before = store.config().clone();
    let main_before = std::fs::read(dir.path().join(FILE_NAME)).expect("read main before");

    // A directory where the temp file should be makes the atomic write fail before the real file
    // is touched, like an unwritable config folder.
    let blocker = dir.path().join(format!("{FILE_NAME}.tmp"));
    std::fs::create_dir(&blocker).expect("create the tmp blocker");

    let mut workspaces = before.workspaces.clone();
    workspaces[0].terminals[0].placement = FAB.into();
    assert!(
        store.set_workspaces(workspaces).is_err(),
        "an unwritable config fails the placement save"
    );

    assert_eq!(
        std::fs::read(dir.path().join(FILE_NAME)).expect("read main after"),
        main_before,
        "the saved file keeps the previous placement and every other field"
    );
    assert_eq!(
        store.config(),
        &before,
        "the loaded config keeps every terminal's fields and placement"
    );
    assert_eq!(names(store.config()), vec![("t1", TAB), ("t2", TAB)]);

    let reloaded = ConfigStore::load(dir.path());
    assert_eq!(
        reloaded.config().workspaces,
        before.workspaces,
        "a reload shows the placement the terminal had before the failed save"
    );

    std::fs::remove_dir(&blocker).expect("remove the tmp blocker");
    let mut retry = reloaded.config().workspaces.clone();
    retry[0].terminals[1].placement = FAB.into();
    let mut reloaded = reloaded;
    reloaded
        .set_workspaces(retry)
        .expect("the same save succeeds once the config can be written");
    let after = ConfigStore::load(dir.path());
    assert_eq!(names(after.config()), vec![("t1", TAB), ("t2", FAB)]);
    assert_eq!(
        after.config().workspaces[0].terminals[0],
        before.workspaces[0].terminals[0]
    );
}
