#![cfg(windows)]

//! The saved Hakiri executable location (R7, A1): validated, stored per-user, layered over the
//! automatic discovery order, readable after a restart, and never able to break the app.

use std::fs;
use std::path::{Path, PathBuf};
use tempfile::tempdir;
use tinkerdeck_lib::config::ConfigStore;
use tinkerdeck_lib::features::hakiri::models::{list_with, ModelListing};
use tinkerdeck_lib::features::hakiri::resolve::{resolve_configured_with, Sources};
use tinkerdeck_lib::features::hakiri::settings::HakiriLocationStore;

fn touch(path: &Path) {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("fixture folder");
    }
    fs::write(path, b"stub").expect("fixture file");
}

fn settings_file(dir: &Path) -> std::path::PathBuf {
    dir.join("hakiri-settings.json")
}

#[test]
fn r7_no_saved_location_uses_the_existing_automatic_search() {
    let d = tempdir().expect("dir");
    let on_path = d.path().join("onpath/hakiri.exe");
    touch(&on_path);
    let sources = Sources {
        hakiri_bin: None,
        app_dir: None,
        local_appdata: None,
        path: Some(std::env::join_paths([d.path().join("onpath")]).expect("path list")),
    };

    let store = HakiriLocationStore::load(d.path());
    assert_eq!(store.executable(), None);
    assert_eq!(
        resolve_configured_with(&sources, store.executable()),
        Some(on_path)
    );
}

#[test]
fn r7_a_saved_location_takes_precedence_over_automatic_discovery() {
    let d = tempdir().expect("dir");
    let chosen = d.path().join("chosen/hakiri.exe");
    touch(&chosen);
    let on_path = d.path().join("onpath/hakiri.exe");
    touch(&on_path);
    let sources = Sources {
        hakiri_bin: None,
        app_dir: None,
        local_appdata: None,
        path: Some(std::env::join_paths([d.path().join("onpath")]).expect("path list")),
    };

    let mut store = HakiriLocationStore::load(d.path());
    store
        .set(Some(chosen.to_string_lossy().into_owned()))
        .expect("save");
    assert_eq!(store.executable(), Some(chosen.as_path()));
    assert_eq!(
        resolve_configured_with(&sources, store.executable()),
        Some(chosen)
    );
}

#[test]
fn a1_saving_an_existing_absolute_file_writes_only_the_path_and_reloads() {
    let d = tempdir().expect("dir");
    let chosen = d.path().join("tools/hakiri.exe");
    touch(&chosen);

    let mut store = HakiriLocationStore::load(d.path());
    store
        .set(Some(chosen.to_string_lossy().into_owned()))
        .expect("save");

    let text = fs::read_to_string(settings_file(d.path())).expect("settings file");
    let value: serde_json::Value = serde_json::from_str(&text).expect("json");
    let object = value.as_object().expect("object");
    assert_eq!(
        object.len(),
        1,
        "only the executable location is stored: {text}"
    );
    assert_eq!(
        object.get("executable").and_then(|v| v.as_str()),
        Some(chosen.to_string_lossy().as_ref())
    );

    let reloaded = HakiriLocationStore::load(d.path());
    assert_eq!(reloaded.executable(), Some(chosen.as_path()));
}

#[test]
fn a1_clearing_the_location_returns_to_automatic_discovery() {
    let d = tempdir().expect("dir");
    let chosen = d.path().join("tools/hakiri.exe");
    touch(&chosen);

    let mut store = HakiriLocationStore::load(d.path());
    store
        .set(Some(chosen.to_string_lossy().into_owned()))
        .expect("save");
    store.set(Some("   ".into())).expect("blank clears");

    assert_eq!(store.executable(), None);
    assert_eq!(HakiriLocationStore::load(d.path()).executable(), None);
    let value: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(settings_file(d.path())).expect("file"))
            .expect("json");
    assert!(
        value.get("executable").is_none(),
        "the cleared location is gone: {value}"
    );
}

#[test]
fn a1_a_relative_or_missing_path_is_rejected_and_keeps_the_previous_location() {
    let d = tempdir().expect("dir");
    let chosen = d.path().join("tools/hakiri.exe");
    touch(&chosen);
    let mut store = HakiriLocationStore::load(d.path());
    store
        .set(Some(chosen.to_string_lossy().into_owned()))
        .expect("save");

    assert!(store
        .set(Some(
            d.path()
                .join("tools/missing.exe")
                .to_string_lossy()
                .into_owned()
        ))
        .is_err());
    assert!(store.set(Some("tools/hakiri.exe".into())).is_err());

    assert_eq!(store.executable(), Some(chosen.as_path()));
    assert_eq!(
        HakiriLocationStore::load(d.path()).executable(),
        Some(chosen.as_path())
    );
}

#[test]
fn a1_a_corrupt_settings_file_is_treated_as_no_saved_location() {
    let d = tempdir().expect("dir");
    fs::write(settings_file(d.path()), "{ not json").expect("corrupt file");

    let store = HakiriLocationStore::load(d.path());
    assert_eq!(store.executable(), None);

    let chosen = d.path().join("tools/hakiri.exe");
    touch(&chosen);
    let mut store = HakiriLocationStore::load(d.path());
    store
        .set(Some(chosen.to_string_lossy().into_owned()))
        .expect("save over corrupt");
    assert_eq!(
        HakiriLocationStore::load(d.path()).executable(),
        Some(chosen.as_path())
    );
}

#[test]
fn r7_a_path_with_spaces_and_non_english_characters_is_saved_and_used() {
    let d = tempdir().expect("dir");
    let chosen = d.path().join("Hakiri Tools/naïve café/hakiri.exe");
    touch(&chosen);
    let text = chosen.to_string_lossy().into_owned();

    let mut store = HakiriLocationStore::load(d.path());
    store.set(Some(text.clone())).expect("save");

    assert_eq!(
        HakiriLocationStore::load(d.path()).executable(),
        Some(chosen.as_path())
    );
    assert_eq!(
        resolve_configured_with(&Sources::default(), store.executable()),
        Some(chosen)
    );
}

#[test]
fn r7_a_stale_saved_location_does_not_fall_back_to_automatic_discovery() {
    let d = tempdir().expect("dir");
    let on_path = d.path().join("onpath/hakiri.exe");
    touch(&on_path);
    let sources = Sources {
        hakiri_bin: None,
        app_dir: None,
        local_appdata: None,
        path: Some(std::env::join_paths([d.path().join("onpath")]).expect("path list")),
    };
    let stale = d.path().join("gone/hakiri.exe");

    assert_eq!(resolve_configured_with(&sources, Some(&stale)), None);
}

#[test]
fn r7_an_existing_file_that_is_not_hakiri_is_accepted_and_only_test_reveals_it() {
    let d = tempdir().expect("dir");
    let not_hakiri = d.path().join("notes.txt");
    touch(&not_hakiri);

    let mut store = HakiriLocationStore::load(d.path());
    store
        .set(Some(not_hakiri.to_string_lossy().into_owned()))
        .expect("an existing file is accepted");
    assert_eq!(store.executable(), Some(not_hakiri.as_path()));
}

#[test]
fn a1_saving_a_location_does_not_change_the_saved_commit_message_model() {
    let d = tempdir().expect("dir");
    let mut config = ConfigStore::load(d.path());
    config
        .set_hakiri_commit_message_model(Some("claude-3-5-sonnet".into()))
        .expect("save model");

    let chosen = d.path().join("tools/hakiri.exe");
    touch(&chosen);
    let mut store = HakiriLocationStore::load(d.path());
    store
        .set(Some(chosen.to_string_lossy().into_owned()))
        .expect("save location");

    let reloaded = ConfigStore::load(d.path());
    assert_eq!(
        reloaded.config().hakiri.commit_message.model.as_deref(),
        Some("claude-3-5-sonnet")
    );
}

fn model_script(dir: &Path, body: &str) -> PathBuf {
    let script = dir.join("models.ps1");
    fs::write(&script, body).expect("models script");
    script
}

fn powershell_script_args<'a>(script: &'a str, extra: &[&'a str]) -> Vec<&'a str> {
    let mut args = vec![
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        script,
    ];
    args.extend_from_slice(extra);
    args
}

/// Run a listing that reads a JSON file, so each test can vary the reported body.
fn listing_for(dir: &Path, json: &str) -> ModelListing {
    let data = dir.join("models.json");
    fs::write(&data, json).expect("models json");
    let script = model_script(
        dir,
        r#"param([string]$Path)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::Out.Write((Get-Content -Raw -LiteralPath $Path))
[Console]::Out.Flush()
"#,
    );
    let script = script.to_string_lossy().to_string();
    let data = data.to_string_lossy().to_string();
    list_with(
        Path::new("powershell.exe"),
        &powershell_script_args(&script, &[data.as_str()]),
    )
}

#[test]
fn r6_a_tool_with_more_than_500_models_is_truncated_to_500() {
    let d = tempdir().expect("dir");
    let models = (0..600)
        .map(|i| format!("\"model-{i:04}\""))
        .collect::<Vec<_>>()
        .join(",");
    let listing = listing_for(
        d.path(),
        &format!(
            r#"{{"version":"0.3.1","tools":[{{"id":"claude-code","title":"Claude Code","found":true,"ready":true,"listsModels":true,"models":[{models}]}}]}}"#
        ),
    );
    assert!(listing.listed);
    assert_eq!(listing.tools.len(), 1);
    assert_eq!(
        listing.tools[0].models.len(),
        500,
        "a tool's reported models are capped so the picker stays bounded"
    );
    assert_eq!(
        listing.tools[0].models.first().map(String::as_str),
        Some("model-0000")
    );
    assert_eq!(
        listing.tools[0].models.last().map(String::as_str),
        Some("model-0499")
    );
}
