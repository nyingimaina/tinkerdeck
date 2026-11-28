#![cfg(windows)]

//! "Open terminal here" start folders (R10, A2). The folder arrives in the console id, so it is
//! untrusted: only a relative path that stays inside the owning workspace root is accepted, and a
//! folder that no longer exists is refused before a shell could start.

use std::fs;
use tempfile::tempdir;
use tinkerdeck_lib::features::console::{folder_segment, resolves_inside, start_folder};

fn console_id(folder: &str) -> String {
    format!("console-w1:2:gitbash:{folder}")
}

#[test]
fn a2_an_absolute_drive_or_parent_start_folder_is_refused() {
    let dir = tempdir().expect("temp dir");
    let root = dir.path().to_string_lossy().to_string();

    for bad in [
        "C:\\Windows",
        "D:\\work",
        "\\\\server\\share",
        "..",
        "sub\\..\\..\\escape",
        "\\absolute",
        "/absolute",
        "C:drive-relative",
    ] {
        let refused = start_folder(&root, &console_id(bad));
        let message = refused.expect_err(&format!("\"{bad}\" must be refused"));
        assert!(message.contains("inside the workspace"), "{bad}: {message}");
    }
}

#[test]
fn a2_a_relative_folder_under_the_root_resolves_inside_it() {
    let dir = tempdir().expect("temp dir");
    let root = dir.path().to_string_lossy().to_string();
    fs::create_dir_all(dir.path().join("src").join("api")).expect("create fixture folder");

    let folder = start_folder(&root, &console_id("src\\api")).expect("a normal folder is accepted");

    assert_eq!(folder, "src\\api");
    assert!(resolves_inside(&root, &folder));
}

#[test]
fn r10_a_folder_with_spaces_and_non_ascii_characters_still_opens_there() {
    let dir = tempdir().expect("temp dir");
    let root = dir.path().to_string_lossy().to_string();
    let name = "my folder\\café";
    fs::create_dir_all(dir.path().join("my folder").join("café")).expect("create fixture folder");

    let folder = start_folder(&root, &console_id(name)).expect("the folder is accepted");

    assert_eq!(folder, name);
    assert!(resolves_inside(&root, &folder));
}

#[test]
fn a2_existing_three_segment_console_ids_still_start_in_the_workspace_root() {
    let dir = tempdir().expect("temp dir");
    let root = dir.path().to_string_lossy().to_string();
    fs::create_dir(dir.path().join("sub")).expect("create fixture folder");

    assert_eq!(
        start_folder(&root, "console-w1:2").expect("two segments"),
        "."
    );
    assert_eq!(
        start_folder(&root, "console-w1:2:gitbash").expect("three segments"),
        "."
    );
    assert_eq!(folder_segment("console-w1:2:gitbash"), None);
    assert_eq!(
        start_folder(&root, "console-w1:1::sub").expect("empty shell"),
        "sub"
    );
}

#[test]
fn r10_a_folder_that_has_just_been_deleted_is_refused_before_a_shell_starts() {
    let dir = tempdir().expect("temp dir");
    let root = dir.path().to_string_lossy().to_string();

    let refused = start_folder(&root, &console_id("vanished"));

    let message = refused.expect_err("a missing folder is refused");
    assert!(message.contains("does not exist"), "{message}");
}
