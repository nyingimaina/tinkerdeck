#![cfg(windows)]

//! The unsaved-editor count read by the window close decision (R10, A2).

use std::fs;
use tempfile::TempDir;
use tinkerdeck_lib::editor::Store;
use tinkerdeck_lib::features::editor::{unsaved_open, unsaved_open_entries};
use tinkerdeck_lib::features::window_close::{close_requested, CloseRequested};

const T0: i64 = 1_800_000_000;

fn store() -> (TempDir, Store) {
    let dir = TempDir::new().expect("temp dir");
    let store = Store::load(&dir.path().join("editor"));
    (dir, store)
}

fn file(dir: &TempDir, name: &str, bytes: &[u8]) -> String {
    let path = dir.path().join(name);
    fs::write(&path, bytes).expect("create fixture file");
    path.to_string_lossy().to_string()
}

#[test]
fn r10_a2_an_empty_or_clean_editor_store_has_no_unsaved_editors() {
    let (dir, mut store) = store();
    assert_eq!(unsaved_open(&store), 0);

    store
        .open_path(&file(&dir, "a.txt", b"disk"), T0)
        .expect("open a clean file");
    assert_eq!(
        unsaved_open(&store),
        0,
        "an open editor with no typed changes is not unsaved"
    );
}

#[test]
fn r10_a2_counts_only_open_dirty_editors_and_ignores_the_bin() {
    let (dir, mut store) = store();
    store
        .open_path(&file(&dir, "clean.txt", b"disk"), T0)
        .expect("open a clean file");
    let one = store
        .new_untitled_in(T0, Some("shop"))
        .expect("new 1 in the workspace");
    let two = store
        .new_untitled_in(T0, Some("shop"))
        .expect("new 2 in the workspace");
    let closed = store
        .new_untitled_in(T0, Some("shop"))
        .expect("new 3 in the workspace");
    assert_eq!(
        (
            one.title.as_str(),
            two.title.as_str(),
            closed.title.as_str()
        ),
        ("new 1", "new 2", "new 3"),
        "two new documents in a row get distinct names"
    );

    store
        .snapshot(&one.id, "first draft", T0 + 1)
        .expect("snapshot new 1");
    store
        .snapshot(&two.id, "second draft", T0 + 1)
        .expect("snapshot new 2");
    store
        .snapshot(&closed.id, "closed draft", T0 + 1)
        .expect("snapshot new 3");
    store
        .close(&closed.id, T0 + 2)
        .expect("close new 3 to the bin");

    let before = store.snapshot_entries();
    let count = unsaved_open(&store);
    let after = store.snapshot_entries();

    assert_eq!(count, 2, "only the two open dirty documents count");
    assert_eq!(count, unsaved_open_entries(&before));
    assert_eq!(before, after, "counting does not change the store snapshot");
    assert_eq!(
        store.list(T0 + 3).open.len(),
        3,
        "the clean open file and two dirty documents are still open"
    );
    assert!(
        store.list(T0 + 3).bin.iter().any(|e| e.id == closed.id),
        "the closed dirty document stayed in the bin"
    );
}

#[test]
fn r10_a2_an_untitled_dirty_document_is_counted_with_no_terminal_running() {
    let (_dir, mut store) = store();
    let doc = store
        .new_untitled_in(T0, Some("shop"))
        .expect("new document with a home");
    assert_eq!(
        unsaved_open(&store),
        0,
        "an untouched new document is clean"
    );
    store
        .snapshot(&doc.id, "typed notes", T0 + 1)
        .expect("snapshot typing");
    assert_eq!(
        unsaved_open(&store),
        1,
        "an unsaved untitled document counts even with no terminals"
    );
}

#[test]
fn r10_leaving_a_draft_unsaved_keeps_its_text_for_the_next_launch() {
    let (dir, mut store) = store();
    let doc = store
        .new_untitled_in(T0, Some("shop"))
        .expect("new document");
    store
        .snapshot(&doc.id, "still here after relaunch", T0 + 1)
        .expect("snapshot typing");

    // Closing the app leaves the store and its snapshot untouched.
    let count_before_exit = unsaved_open(&store);
    drop(store);

    let mut again = Store::load(&dir.path().join("editor"));
    assert_eq!(count_before_exit, 1);
    assert_eq!(
        unsaved_open(&again),
        1,
        "the draft is still counted after relaunch"
    );
    let back = again
        .load_doc(&doc.id, T0 + 2)
        .expect("load the draft after relaunch");
    assert_eq!(back.content, "still here after relaunch");
    assert_eq!(back.title, "new 1");
    assert_eq!(back.home_workspace_id.as_deref(), Some("shop"));
}

#[test]
fn r10_a_closed_untitled_document_restores_its_text_and_home_after_relaunch() {
    let (dir, mut store) = store();
    let doc = store
        .new_untitled_in(T0, Some("shop"))
        .expect("new document with a home");
    assert_eq!(doc.title, "new 1");
    store
        .snapshot(&doc.id, "typed before closing", T0 + 1)
        .expect("snapshot typing");
    store.close(&doc.id, T0 + 2).expect("close to the bin");

    let listing = store.list(T0 + 3);
    assert!(
        listing.open.iter().all(|e| e.id != doc.id),
        "the closed new document is no longer open"
    );
    assert!(
        listing
            .bin
            .iter()
            .any(|e| e.id == doc.id && e.path.is_none()),
        "the closed untitled document stays in the bin"
    );
    drop(store);

    let mut again = Store::load(&dir.path().join("editor"));
    let back = again
        .restore(&doc.id, T0 + 4)
        .expect("restore the closed draft after relaunch");
    assert_eq!(back.content, "typed before closing");
    assert_eq!(back.title, "new 1");
    assert_eq!(back.path, None);
    assert!(back.dirty, "a restored draft stays unsaved");
    assert_eq!(
        back.home_workspace_id.as_deref(),
        Some("shop"),
        "the restored draft remembers its workspace"
    );
}

#[test]
fn r10_a2_the_close_handler_always_asks_the_window_so_live_dirty_tabs_are_not_missed() {
    assert_eq!(
        close_requested(0, 0),
        CloseRequested {
            running: 0,
            unsaved: 0
        },
        "a clean persisted store must still reach the window: its live dirty tabs can be ahead of the snapshot"
    );
}

#[test]
fn r10_a2_running_terminals_or_unsaved_editors_send_both_counts_to_the_window() {
    for (running, unsaved) in [(2, 0), (0, 1), (2, 3)] {
        assert_eq!(
            close_requested(running, unsaved),
            CloseRequested { running, unsaved },
            "counts {running} running and {unsaved} unsaved must ask the window"
        );
    }
}

#[test]
fn r10_a2_the_payload_serializes_running_and_unsaved_counts_for_the_window() {
    let payload = CloseRequested {
        running: 2,
        unsaved: 1,
    };
    assert_eq!(
        serde_json::to_value(&payload).expect("serialize the payload"),
        serde_json::json!({ "running": 2, "unsaved": 1 })
    );
}
