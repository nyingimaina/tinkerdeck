#![cfg(windows)]

//! A never-saved editor's home workspace (R13, A1, A2): the home is recorded where the open editor
//! already lives, survives a restart with the typed text, and index files written before this
//! revision (which have no home field) still load unchanged.

use std::fs;
use tempfile::TempDir;
use tinkerdeck_lib::editor::Store;

const T0: i64 = 1_800_000_000;
const INDEX: &str = "index.json";

fn store() -> (TempDir, Store) {
    let dir = TempDir::new().expect("temp dir");
    let store = Store::load(&dir.path().join("editor"));
    (dir, store)
}

fn reopen(dir: &TempDir) -> Store {
    Store::load(&dir.path().join("editor"))
}

#[test]
fn a1_an_index_without_a_home_field_still_loads_every_open_and_binned_editor() {
    let dir = TempDir::new().expect("temp dir");
    let editor_dir = dir.path().join("editor");
    fs::create_dir_all(&editor_dir).expect("create editor folder");
    fs::write(dir.path().join("a.txt"), b"disk").expect("create fixture file");
    let a = dir
        .path()
        .join("a.txt")
        .to_string_lossy()
        .replace('\\', "/");
    let index = format!(
        r#"[{{"id":"a","path":"{a}","title":"a.txt","dirty":false,"eol":"lf","encoding":"utf-8","lastUsed":{T0},"binnedAt":null}},
            {{"id":"b","path":null,"title":"new 1","dirty":true,"eol":"crlf","encoding":"utf-8","lastUsed":{T0},"binnedAt":{T0}}}]"#
    );
    fs::write(editor_dir.join(INDEX), index).expect("write an older index");

    let mut store = Store::load(&editor_dir);
    let listing = store.list(T0 + 1);

    assert_eq!(
        listing
            .open
            .iter()
            .map(|e| e.id.as_str())
            .collect::<Vec<_>>(),
        vec!["a"]
    );
    assert_eq!(
        listing.open[0].home_workspace_id, None,
        "no home field means no home"
    );
    assert_eq!(
        listing
            .bin
            .iter()
            .map(|e| e.id.as_str())
            .collect::<Vec<_>>(),
        vec!["b"]
    );
    assert_eq!(
        store
            .load_doc("a", T0 + 2)
            .expect("the old open editor still loads")
            .content,
        "disk"
    );
}

#[test]
fn r13_a_never_saved_document_returns_to_its_workspace_with_its_text_after_a_restart() {
    let (dir, mut store) = store();
    let doc = store
        .new_untitled_in(T0, Some("shop"))
        .expect("create a document in Shop");
    assert_eq!(doc.path, None, "a new document has no path");
    assert_eq!(doc.home_workspace_id.as_deref(), Some("shop"));
    store
        .snapshot(&doc.id, "typed but never saved", T0 + 1)
        .expect("snapshot typing");
    drop(store);

    let mut again = reopen(&dir);
    let open = again.list(T0 + 2).open;
    let entry = open
        .iter()
        .find(|e| e.id == doc.id)
        .expect("the document is still open");
    assert_eq!(
        entry.home_workspace_id.as_deref(),
        Some("shop"),
        "the home survives the restart"
    );
    let back = again
        .load_doc(&doc.id, T0 + 2)
        .expect("load the document again");
    assert_eq!(
        back.content, "typed but never saved",
        "the typed text survives too"
    );
    assert_eq!(back.home_workspace_id.as_deref(), Some("shop"));
}

#[test]
fn r13_several_never_saved_documents_each_return_to_their_own_workspace() {
    let (dir, mut store) = store();
    let shop = store
        .new_untitled_in(T0, Some("shop"))
        .expect("document in Shop");
    let kitchen = store
        .new_untitled_in(T0, Some("kitchen"))
        .expect("document in Kitchen");
    store
        .snapshot(&shop.id, "shop notes", T0 + 1)
        .expect("snapshot Shop notes");
    store
        .snapshot(&kitchen.id, "kitchen notes", T0 + 1)
        .expect("snapshot Kitchen notes");
    drop(store);

    let mut again = reopen(&dir);
    let open = again.list(T0 + 2).open;
    let home_of = |id: &str| {
        open.iter()
            .find(|e| e.id == id)
            .and_then(|e| e.home_workspace_id.clone())
    };
    assert_eq!(home_of(&shop.id).as_deref(), Some("shop"));
    assert_eq!(home_of(&kitchen.id).as_deref(), Some("kitchen"));
    assert_eq!(
        again
            .load_doc(&shop.id, T0 + 2)
            .expect("load Shop notes")
            .content,
        "shop notes"
    );
    assert_eq!(
        again
            .load_doc(&kitchen.id, T0 + 2)
            .expect("load Kitchen notes")
            .content,
        "kitchen notes"
    );
}

#[test]
fn a2_editor_new_in_with_no_home_is_the_same_as_the_existing_new_document() {
    let (_dir, mut store) = store();
    let plain = store.new_untitled(T0).expect("the existing command");
    let no_home = store
        .new_untitled_in(T0, None)
        .expect("the new command with no home");

    assert_eq!(plain.path, None);
    assert_eq!(plain.home_workspace_id, None);
    assert_eq!(no_home.path, None);
    assert_eq!(no_home.home_workspace_id, None);
    assert_eq!(
        (plain.title.as_str(), no_home.title.as_str()),
        ("new 1", "new 2")
    );
}

#[test]
fn r13_a_saved_document_keeps_its_path_and_the_recorded_home_is_not_used_to_move_it() {
    let (dir, mut store) = store();
    let doc = store
        .new_untitled_in(T0, Some("shop"))
        .expect("document in Shop");
    let target = dir
        .path()
        .join("elsewhere.txt")
        .to_string_lossy()
        .to_string();
    let saved = store
        .save(&doc.id, "saved text", Some(&target), T0 + 1)
        .expect("save the document to its first path");

    assert_eq!(saved.path.as_deref(), Some(target.as_str()));
    assert_eq!(saved.title, "elsewhere.txt");
    drop(store);

    let mut again = reopen(&dir);
    let entry = again
        .list(T0 + 2)
        .open
        .into_iter()
        .find(|e| e.id == doc.id)
        .expect("the saved document is still open");
    assert_eq!(
        entry.path.as_deref(),
        Some(target.as_str()),
        "the path is what decides the file's place"
    );
}

#[test]
fn a2_editor_new_in_records_the_home_workspace_it_is_given() {
    let (_dir, mut store) = store();
    let doc = store
        .new_untitled_in(T0, Some("shop"))
        .expect("create with a home");
    assert_eq!(doc.path, None);
    assert_eq!(doc.home_workspace_id.as_deref(), Some("shop"));
    assert_eq!(
        store.list(T0).open[0].home_workspace_id.as_deref(),
        Some("shop")
    );
}
