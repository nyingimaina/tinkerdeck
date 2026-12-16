#![cfg(windows)]

//! Characterization of the close path inputs before the close decision counts unsaved editors
//! as well as running terminals (USR-004, R10, A2).

use std::sync::Arc;
use tempfile::TempDir;
use tinkerdeck_lib::config::ConfigStore;
use tinkerdeck_lib::runtime::{Runtime, StatePayload};

fn runtime() -> Arc<Runtime> {
    Runtime::new(Arc::new(|_payload: StatePayload| {}))
}

#[test]
fn r10_an_unused_runtime_has_no_running_terminals() {
    let rt = runtime();
    assert_eq!(rt.any_up(), 0);
    assert!(rt.up_workspace_ids().is_empty());
}

#[test]
fn r10_clearing_last_running_saves_an_empty_list_for_the_next_start() {
    let dir = TempDir::new().expect("temp dir");
    let mut store = ConfigStore::load(dir.path());
    store
        .set_last_running(vec!["w1".to_string(), "w2".to_string()])
        .expect("save last running");

    store.set_last_running(vec![]).expect("clear last running");

    assert!(
        store.config().last_running.is_empty(),
        "the close handler's clear leaves nothing to restore"
    );
    let reloaded = ConfigStore::load(dir.path());
    assert!(reloaded.config().last_running.is_empty());
}
