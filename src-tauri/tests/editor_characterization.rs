#![cfg(windows)]

//! Characterization of the existing editor store before the unsaved-editor close count
//! relies on its snapshot (USR-004, R10, A2).

use std::fs;
use tempfile::TempDir;
use tinkerdeck_lib::editor::Store;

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
fn r10_snapshot_entries_reports_an_open_dirty_editor_without_touching_the_store_or_file() {
    let (dir, mut store) = store();
    let path = file(&dir, "a.txt", b"disk text");
    let doc = store.open_path(&path, T0).expect("open the file");
    store
        .snapshot(&doc.id, "typed but not saved", T0 + 1)
        .expect("snapshot typing");

    let first = store.snapshot_entries();
    let second = store.snapshot_entries();

    assert_eq!(first, second, "reading the snapshot changes nothing");
    assert_eq!(first.len(), 1);
    assert_eq!(first[0].id, doc.id);
    assert!(first[0].dirty, "the open entry keeps its dirty mark");
    assert_eq!(first[0].binned_at, None);
    assert_eq!(
        fs::read_to_string(&path).expect("read the disk file"),
        "disk text",
        "the file on disk is untouched until Save"
    );
    let listing = store.list(T0 + 2);
    assert_eq!(listing.open.len(), 1);
    assert_eq!(
        store
            .load_doc(&doc.id, T0 + 3)
            .expect("load the dirty draft")
            .content,
        "typed but not saved"
    );
}

#[test]
fn r10_snapshot_entries_shows_clean_open_and_binned_dirty_entries_as_they_are() {
    let (dir, mut store) = store();
    let clean = store
        .open_path(&file(&dir, "clean.txt", b"clean"), T0)
        .expect("open the clean file");
    let dirty = store
        .open_path(&file(&dir, "dirty.txt", b"dirty"), T0)
        .expect("open the dirty file");
    store
        .snapshot(&dirty.id, "draft", T0 + 1)
        .expect("snapshot typing");
    store.close(&dirty.id, T0 + 2).expect("close to the bin");

    let entries = store.snapshot_entries();
    let clean_entry = entries
        .iter()
        .find(|entry| entry.id == clean.id)
        .expect("the clean open entry");
    let binned = entries
        .iter()
        .find(|entry| entry.id == dirty.id)
        .expect("the binned entry");

    assert!(!clean_entry.dirty, "an untouched open editor is clean");
    assert_eq!(clean_entry.binned_at, None);
    assert!(binned.dirty, "a binned draft keeps its dirty mark");
    assert!(
        binned.binned_at.is_some(),
        "a closed dirty editor is marked as binned"
    );
}
