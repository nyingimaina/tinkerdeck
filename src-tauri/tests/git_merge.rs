#![cfg(windows)]

//! Merge, checkout and stage/unstage/discard (R1, R4) against real repositories in a temporary
//! directory with the user's own git executable, plus the before-git target checks that keep an
//! untrusted window from handing git an option (A3) or a path outside the repository (A4), and
//! the merge-in-progress notice read from the repository info (A1).

use std::path::Path;
use std::process::{Command, Output};
use std::sync::{Mutex, MutexGuard, PoisonError};
use tempfile::{tempdir, TempDir};
use tinkerdeck_lib::git::{
    accept_resolution, changes, checkout_commit, commit, create_branch, discard_file, merge,
    read_conflicted_file, repo_info, stage_file, unstage_file, AcceptOutcome, MergeOutcome,
};

/// Every test in this file drives real git. Run together they starve the machine and git's own
/// 15 s timeout fires, so they take one lock and run one at a time (each still uses its own repo).
static SERIAL: Mutex<()> = Mutex::new(());

fn serial() -> MutexGuard<'static, ()> {
    SERIAL.lock().unwrap_or_else(PoisonError::into_inner)
}

fn git(dir: &Path, args: &[&str]) -> Output {
    let o = Command::new("git")
        .args([
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.com",
            "-c",
            "commit.gpgsign=false",
        ])
        .args(args)
        .current_dir(dir)
        .output()
        .expect("git runs");
    assert!(
        o.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&o.stderr)
    );
    o
}

fn git_out(dir: &Path, args: &[&str]) -> String {
    String::from_utf8_lossy(&git(dir, args).stdout)
        .trim()
        .to_string()
}

fn write(dir: &Path, rel: &str, text: &str) {
    let path = dir.join(rel);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).expect("fixture folder");
    }
    std::fs::write(path, text).expect("fixture file");
}

fn repo() -> TempDir {
    let d = tempdir().expect("temp dir");
    git(d.path(), &["init", "-q", "-b", "main"]);
    git(d.path(), &["config", "user.name", "Test"]);
    git(d.path(), &["config", "user.email", "test@example.com"]);
    git(d.path(), &["config", "commit.gpgsign", "false"]);
    write(d.path(), "a.txt", "one\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "first"]);
    d
}

fn head(dir: &Path) -> String {
    git_out(dir, &["rev-parse", "HEAD"])
}

/// A `feature` branch and `main` both change `a.txt`, so merging `feature` conflicts.
fn make_conflict(d: &TempDir) {
    git(d.path(), &["checkout", "-q", "-b", "feature"]);
    write(d.path(), "a.txt", "feature version\n");
    git(d.path(), &["commit", "-q", "-am", "feature change"]);
    git(d.path(), &["checkout", "-q", "main"]);
    write(d.path(), "a.txt", "main version\n");
    git(d.path(), &["commit", "-q", "-am", "main change"]);
}

fn change<'a>(
    list: &'a [tinkerdeck_lib::git::FileChange],
    path: &str,
) -> &'a tinkerdeck_lib::git::FileChange {
    list.iter()
        .find(|f| f.path == path)
        .unwrap_or_else(|| panic!("{path} missing in {list:?}"))
}

#[test]
fn r1_merge_fast_forwards_a_branch_that_is_simply_behind() {
    let _serial = serial();
    let d = repo();
    git(d.path(), &["checkout", "-q", "-b", "feature"]);
    write(d.path(), "f.txt", "feature\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "feature work"]);
    let feature_tip = head(d.path());
    git(d.path(), &["checkout", "-q", "main"]);

    let outcome = merge(d.path(), "feature").expect("merge");

    assert!(
        matches!(outcome, MergeOutcome::FastForward { .. }),
        "{outcome:?}"
    );
    assert_eq!(head(d.path()), feature_tip, "main moves to the feature tip");
    assert!(d.path().join("f.txt").exists());
    let info = repo_info(d.path()).expect("info").expect("repo");
    assert_eq!(info.branch.as_deref(), Some("main"));
    assert!(!info.merge_in_progress && !info.dirty);
}

#[test]
fn r1_merge_makes_one_merge_commit_when_histories_diverged() {
    let _serial = serial();
    let d = repo();
    git(d.path(), &["checkout", "-q", "-b", "feature"]);
    write(d.path(), "f.txt", "f\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "feature work"]);
    git(d.path(), &["checkout", "-q", "main"]);
    write(d.path(), "m.txt", "m\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "main work"]);

    let outcome = merge(d.path(), "feature").expect("merge");

    assert!(
        matches!(outcome, MergeOutcome::Merged { .. }),
        "{outcome:?}"
    );
    let parents = git_out(d.path(), &["rev-list", "--parents", "-n", "1", "HEAD"]);
    assert_eq!(parents.split_whitespace().count(), 3, "{parents}");
    assert!(d.path().join("f.txt").exists() && d.path().join("m.txt").exists());
    assert!(!repo_info(d.path()).expect("info").expect("repo").dirty);
}

#[test]
fn r1_merging_a_branch_already_contained_reports_up_to_date_and_changes_nothing() {
    let _serial = serial();
    let d = repo();
    git(d.path(), &["branch", "same"]);
    let before = head(d.path());

    let outcome = merge(d.path(), "same").expect("merge");

    assert!(
        matches!(outcome, MergeOutcome::AlreadyUpToDate { .. }),
        "{outcome:?}"
    );
    assert_eq!(head(d.path()), before, "HEAD must not move");
    assert!(!repo_info(d.path()).expect("info").expect("repo").dirty);
}

#[test]
fn r1_merge_conflict_is_reported_and_left_in_progress() {
    let _serial = serial();
    let d = repo();
    make_conflict(&d);
    let before = head(d.path());

    let outcome = merge(d.path(), "feature").expect("merge");

    match &outcome {
        MergeOutcome::Conflicted { message } => {
            assert!(message.to_lowercase().contains("conflict"), "{message}")
        }
        other => panic!("expected a conflicted merge, got {other:?}"),
    }
    assert_eq!(head(d.path()), before, "HEAD must not move on a conflict");
    let info = repo_info(d.path()).expect("info").expect("repo");
    assert!(info.merge_in_progress, "MERGE_HEAD must be left in place");
    assert!(changes(d.path())
        .expect("changes")
        .iter()
        .any(|f| f.path == "a.txt" && f.conflict));
}

#[test]
fn r1_checkout_commit_detaches_head_at_that_commit() {
    let _serial = serial();
    let d = repo();
    let first = head(d.path());
    write(d.path(), "b.txt", "b\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "second"]);

    checkout_commit(d.path(), &first[..7]).expect("checkout");

    let info = repo_info(d.path()).expect("info").expect("repo");
    assert!(info.detached, "checking out a commit detaches HEAD");
    assert_eq!(info.branch, None);
    assert_eq!(info.head.as_deref(), Some(&first[..7]));
    assert!(d.path().join("a.txt").exists());
    assert!(
        !d.path().join("b.txt").exists(),
        "the newer commit's file is not in the checked-out commit"
    );
}

#[test]
fn r1_a_failed_merge_shows_gits_message_and_leaves_the_repository_unchanged() {
    let _serial = serial();
    let d = repo();
    let before = head(d.path());

    let e = merge(d.path(), "does-not-exist").expect_err("merge must fail");

    assert!(
        e.contains("does-not-exist"),
        "git's own message should name the target: {e}"
    );
    assert_eq!(head(d.path()), before);
    assert!(
        !repo_info(d.path())
            .expect("info")
            .expect("repo")
            .merge_in_progress
    );
}

#[test]
fn r1_a_failed_checkout_shows_gits_message_and_leaves_the_branch_and_tree_as_they_were() {
    let _serial = serial();
    let d = repo();
    write(d.path(), "a.txt", "two\n");
    git(d.path(), &["commit", "-q", "-am", "second"]);
    let older = git_out(d.path(), &["rev-parse", "HEAD~1"]);
    write(d.path(), "a.txt", "uncommitted work\n");

    let e = checkout_commit(d.path(), &older[..7]).expect_err("git must refuse a dirty checkout");

    assert!(
        e.contains("a.txt"),
        "git's own message should name the file: {e}"
    );
    assert_eq!(
        std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt"),
        "uncommitted work\n"
    );
    let info = repo_info(d.path()).expect("info").expect("repo");
    assert_eq!(info.branch.as_deref(), Some("main"));
    assert!(!info.detached, "the branch must stay checked out");
}

#[test]
fn a3_merge_and_checkout_refuse_unsafe_targets_before_git_runs() {
    let _serial = serial();
    let d = repo();
    let before = head(d.path());

    for bad in ["", "--no-edit", "a..b", "feature/", "a:b", "a b"] {
        assert!(
            merge(d.path(), bad).is_err(),
            "merge {bad:?} must be refused"
        );
    }
    for bad in [
        "",
        "--detach",
        "xyz",
        "abc",
        "1234567890123456789012345678901234567890123",
    ] {
        assert!(
            checkout_commit(d.path(), bad).is_err(),
            "checkout {bad:?} must be refused"
        );
    }

    assert_eq!(head(d.path()), before, "HEAD must not move");
    let info = repo_info(d.path()).expect("info").expect("repo");
    assert_eq!(info.branch.as_deref(), Some("main"));
    assert!(!info.detached);
}

#[test]
fn a3_merging_the_checked_out_branch_is_refused() {
    let _serial = serial();
    let d = repo();
    let before = head(d.path());

    let e = merge(d.path(), "main").expect_err("merging the current branch must be refused");

    assert!(e.contains("itself"), "{e}");
    assert_eq!(head(d.path()), before);
}

#[test]
fn a3_merging_on_a_detached_head_is_refused() {
    let _serial = serial();
    let d = repo();
    git(d.path(), &["branch", "feature"]);
    git(d.path(), &["checkout", "-q", "--detach"]);

    let e = merge(d.path(), "feature").expect_err("a detached HEAD has no branch to merge into");

    assert!(e.contains("not on a branch"), "{e}");
}

#[test]
fn a3_merging_while_a_merge_is_in_progress_is_refused() {
    let _serial = serial();
    let d = repo();
    make_conflict(&d);
    let started = merge(d.path(), "feature").expect("merge starts");
    assert!(matches!(started, MergeOutcome::Conflicted { .. }));

    let e = merge(d.path(), "feature").expect_err("a second merge must be refused");

    assert!(e.contains("already in progress"), "{e}");
}

#[test]
fn r4_stage_and_unstage_change_only_the_one_file() {
    let _serial = serial();
    let d = repo();
    write(d.path(), "a.txt", "changed\n");
    write(d.path(), "b.txt", "new\n");

    stage_file(d.path(), "a.txt").expect("stage");

    let list = changes(d.path()).expect("changes");
    assert!(change(&list, "a.txt").staged, "a.txt must be staged");
    assert!(!change(&list, "b.txt").staged, "b.txt must be left alone");

    unstage_file(d.path(), "a.txt").expect("unstage");

    let list = changes(d.path()).expect("changes");
    assert!(
        !change(&list, "a.txt").staged,
        "a.txt must be unstaged again"
    );
    assert!(
        !change(&list, "b.txt").staged,
        "b.txt must still be untouched"
    );
    assert_eq!(
        std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt"),
        "changed\n",
        "unstage must keep the working-tree content"
    );
}

#[test]
fn r4_a_deleted_file_in_a_removed_folder_can_still_be_staged_and_unstaged() {
    let _serial = serial();
    let d = repo();
    write(d.path(), "gone/a.txt", "bye\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "add gone"]);
    std::fs::remove_dir_all(d.path().join("gone")).expect("remove");

    stage_file(d.path(), "gone/a.txt").expect("stage the deletion");
    assert!(git_out(d.path(), &["diff", "--cached", "--name-only"]).contains("gone/a.txt"));

    unstage_file(d.path(), "gone/a.txt").expect("unstage the deletion");
    assert!(!git_out(d.path(), &["diff", "--cached", "--name-only"]).contains("gone/a.txt"));
}

#[test]
fn r4_discard_a_tracked_file_restores_its_committed_content() {
    let _serial = serial();
    let d = repo();
    write(d.path(), "a.txt", "my work\n");
    write(d.path(), "b.txt", "untouched\n");

    discard_file(d.path(), "a.txt").expect("discard");

    let restored = std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt");
    assert_eq!(
        restored.replace("\r\n", "\n"),
        "one\n",
        "the committed content is restored"
    );
    assert_eq!(
        std::fs::read_to_string(d.path().join("b.txt")).expect("b.txt"),
        "untouched\n",
        "another changed file must be left alone"
    );
    let list = changes(d.path()).expect("changes");
    assert!(!list.iter().any(|f| f.path == "a.txt"), "{list:?}");
    assert!(list.iter().any(|f| f.path == "b.txt"), "{list:?}");
}

#[test]
fn r4_discard_a_new_untracked_file_removes_it_from_disk() {
    let _serial = serial();
    let d = repo();
    write(d.path(), "new.txt", "temp\n");

    discard_file(d.path(), "new.txt").expect("discard");

    assert!(
        !d.path().join("new.txt").exists(),
        "an untracked new file is removed from disk"
    );
    assert!(changes(d.path()).expect("changes").is_empty());
}

#[test]
fn r4_discard_a_staged_new_file_removes_it_from_disk_and_the_index() {
    let _serial = serial();
    let d = repo();
    write(d.path(), "added.txt", "new\n");
    git(d.path(), &["add", "added.txt"]);

    discard_file(d.path(), "added.txt").expect("discard");

    assert!(!d.path().join("added.txt").exists());
    assert!(changes(d.path()).expect("changes").is_empty());
}

#[test]
fn r14_discard_of_a_glob_named_file_leaves_a_matching_sibling_alone() {
    let _serial = serial();
    let d = repo();
    write(d.path(), "a[1].txt", "base glob\n");
    write(d.path(), "a1.txt", "base sibling\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "add glob-named files"]);

    write(d.path(), "a[1].txt", "changed glob\n");
    write(d.path(), "a1.txt", "changed sibling\n");
    write(d.path(), "c[1].txt", "new staged glob\n");
    write(d.path(), "c1.txt", "new staged sibling\n");
    git(
        d.path(),
        &["--literal-pathspecs", "add", "c[1].txt", "c1.txt"],
    );

    discard_file(d.path(), "a[1].txt").expect("discard tracked glob-named file");

    assert_eq!(
        std::fs::read_to_string(d.path().join("a[1].txt"))
            .expect("a[1].txt")
            .replace("\r\n", "\n"),
        "base glob\n",
        "the confirmed file is restored from HEAD"
    );
    assert_eq!(
        std::fs::read_to_string(d.path().join("a1.txt")).expect("a1.txt"),
        "changed sibling\n",
        "a sibling matched by the glob stays modified"
    );

    discard_file(d.path(), "c[1].txt").expect("discard staged new glob-named file");

    assert!(
        !d.path().join("c[1].txt").exists(),
        "the confirmed staged new file is removed from disk"
    );
    assert!(
        d.path().join("c1.txt").exists(),
        "a sibling matched by the glob is not removed"
    );
    let staged = git_out(d.path(), &["diff", "--cached", "--name-only"]);
    assert!(
        staged.contains("c1.txt"),
        "the sibling stays staged: {staged}"
    );
}

#[test]
fn r14_discard_refuses_git_pathspec_magic() {
    let _serial = serial();
    let d = repo();
    write(d.path(), "a.txt", "work\n");

    let error = discard_file(d.path(), ":(glob)a.txt").expect_err("pathspec magic is refused");

    assert!(error.contains("refused"), "{error}");
    assert_eq!(
        std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt"),
        "work\n",
        "the changed file is untouched"
    );
}

#[test]
fn r4_discard_refuses_a_file_with_no_change() {
    let _serial = serial();
    let d = repo();

    let e = discard_file(d.path(), "a.txt").expect_err("nothing to discard");

    assert!(e.contains("no changes"), "{e}");
    assert_eq!(
        std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt"),
        "one\n"
    );
}

#[test]
fn r4_a_conflicted_file_offers_no_stage_unstage_or_discard_and_stays_conflicted() {
    let _serial = serial();
    let d = repo();
    make_conflict(&d);
    assert!(matches!(
        merge(d.path(), "feature").expect("merge"),
        MergeOutcome::Conflicted { .. }
    ));

    let e = discard_file(d.path(), "a.txt").expect_err("a conflict must not be discarded");

    assert!(e.contains("conflict"), "{e}");
    let info = repo_info(d.path()).expect("info").expect("repo");
    assert!(info.merge_in_progress, "the merge stays in progress");
    let list = changes(d.path()).expect("changes");
    assert!(change(&list, "a.txt").conflict, "{list:?}");
    let content = std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt");
    assert!(
        content.contains("<<<<<<<") && content.contains(">>>>>>>"),
        "the conflict markers are untouched: {content}"
    );
}

#[test]
fn a4_change_paths_outside_the_repository_are_refused_before_git_runs() {
    let _serial = serial();
    let d = repo();
    write(d.path(), "a.txt", "work\n");
    let before_head = head(d.path());
    let outside = tempdir().expect("outside");
    write(outside.path(), "secret.txt", "keep\n");
    let absolute = outside
        .path()
        .join("secret.txt")
        .to_string_lossy()
        .to_string();
    let bad = [
        "-f",
        "../secret.txt",
        "..\\secret.txt",
        "/etc/passwd",
        absolute.as_str(),
        "sub/../../secret.txt",
        "C:relative.txt",
    ];

    for p in bad {
        assert!(
            stage_file(d.path(), p).is_err(),
            "stage {p:?} must be refused"
        );
        assert!(
            unstage_file(d.path(), p).is_err(),
            "unstage {p:?} must be refused"
        );
        assert!(
            discard_file(d.path(), p).is_err(),
            "discard {p:?} must be refused"
        );
    }

    assert_eq!(
        std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt"),
        "work\n",
        "no working-tree change was made"
    );
    assert!(
        outside.path().join("secret.txt").exists(),
        "a file outside the repository must never be touched"
    );
    let info = repo_info(d.path()).expect("info").expect("repo");
    assert_eq!(info.branch.as_deref(), Some("main"));
    assert_eq!(head(d.path()), before_head, "HEAD is unchanged");
}

#[test]
fn r4_a_path_through_a_junction_outside_the_repository_is_refused_for_stage_and_unstage() {
    let _serial = serial();
    let d = repo();
    let outside = tempdir().expect("outside");
    write(outside.path(), "secret.txt", "TOPSECRET-OUTSIDE\n");
    let link = d.path().join("link");
    let made = Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(&link)
        .arg(outside.path())
        .output();
    let Ok(output) = made else { return };
    if !output.status.success() {
        return;
    }

    let path = "link/secret.txt";
    assert!(
        d.path().join(path).exists(),
        "the junction must reach the outside file for this test to mean anything"
    );
    let before = git_out(d.path(), &["status", "--porcelain"]);

    let stage = stage_file(d.path(), path).expect_err("a junction escape must be refused");
    let unstage = unstage_file(d.path(), path).expect_err("a junction escape must be refused");

    assert!(stage.contains("outside the repository"), "{stage}");
    assert!(unstage.contains("outside the repository"), "{unstage}");
    assert_eq!(
        git_out(d.path(), &["status", "--porcelain"]),
        before,
        "the index and working tree are unchanged"
    );
    assert!(
        !git_out(d.path(), &["diff", "--cached", "--name-only"]).contains("secret.txt"),
        "nothing outside the repository was staged"
    );

    let _ = std::fs::remove_dir(&link);
}

#[test]
fn r9_a_commit_refuses_a_path_through_a_junction_outside_the_repository() {
    let _serial = serial();
    let d = repo();
    write(d.path(), "a.txt", "work\n");
    let outside = tempdir().expect("outside");
    write(outside.path(), "secret.txt", "TOPSECRET-OUTSIDE\n");
    let link = d.path().join("link");
    let made = Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(&link)
        .arg(outside.path())
        .output();
    let Ok(output) = made else { return };
    if !output.status.success() {
        return;
    }

    let path = "link/secret.txt";
    assert!(
        d.path().join(path).exists(),
        "the junction must reach the outside file for this test to mean anything"
    );
    let before_head = head(d.path());
    let before = git_out(d.path(), &["status", "--porcelain"]);

    let refused = commit(d.path(), &[path.to_string()], "Sneak outside\n")
        .expect_err("a junction escape must be refused");

    assert!(refused.contains("outside the repository"), "{refused}");
    assert_eq!(
        git_out(d.path(), &["status", "--porcelain"]),
        before,
        "the index and working tree are unchanged"
    );
    assert_eq!(head(d.path()), before_head, "nothing was committed");
    assert!(
        outside.path().join("secret.txt").exists(),
        "a file outside the repository must never be committed or touched"
    );

    let _ = std::fs::remove_dir(&link);
}

#[test]
fn r9_a_commit_refuses_git_pathspec_magic_instead_of_committing_every_file() {
    let _serial = serial();
    let d = repo();
    write(d.path(), "secret.env", "TOKEN=abc\n");
    write(d.path(), "other.txt", "other\n");
    let before_head = head(d.path());

    let refused = commit(d.path(), &[":(glob)*".to_string()], "Commit everything\n")
        .expect_err("a pathspec magic path must be refused");

    assert!(refused.contains("refused"), "{refused}");
    assert_eq!(head(d.path()), before_head, "nothing was committed");
    assert_eq!(
        git_out(d.path(), &["status", "--porcelain"]),
        "?? other.txt\n?? secret.env",
        "both files are still untracked and nothing reached the index"
    );
    assert!(
        git_out(d.path(), &["diff", "--cached", "--name-only"]).is_empty(),
        "the index is empty"
    );
}

#[test]
fn r9_a_commit_refuses_a_plain_glob_path_instead_of_committing_every_file() {
    let _serial = serial();
    let d = repo();
    write(d.path(), "secret.env", "TOKEN=abc\n");
    write(d.path(), "other.txt", "other\n");
    let before_head = head(d.path());

    // `*` is not pathspec magic (no leading `:`), so the guard alone lets it through; git must be
    // told to read it literally or it expands to every file in the tree.
    commit(d.path(), &["*".to_string()], "Commit everything\n")
        .expect_err("a plain glob path must not commit every file");

    assert_eq!(head(d.path()), before_head, "nothing was committed");
    assert_eq!(
        git_out(d.path(), &["status", "--porcelain"]),
        "?? other.txt\n?? secret.env",
        "both files are still untracked and nothing reached the index"
    );
    assert!(
        git_out(d.path(), &["diff", "--cached", "--name-only"]).is_empty(),
        "the index is empty"
    );
}

#[test]
fn r9_a_stage_and_unstage_refuse_a_plain_glob_path_instead_of_the_whole_tree() {
    let _serial = serial();
    let d = repo();
    write(d.path(), "secret.env", "TOKEN=abc\n");
    write(d.path(), "other.txt", "other\n");
    let before = git_out(d.path(), &["status", "--porcelain"]);

    // `*` is a valid change path (no leading `:`, no option, no `..`), so only git's literal
    // pathspecs stop it from expanding to every untracked file and staging secrets the developer
    // never picked.
    stage_file(d.path(), "*").expect_err("a plain glob path must not stage every file");
    assert_eq!(
        git_out(d.path(), &["status", "--porcelain"]),
        before,
        "nothing reached the index"
    );

    stage_file(d.path(), "other.txt").expect("stage one real file");
    assert!(
        git_out(d.path(), &["diff", "--cached", "--name-only"]).contains("other.txt"),
        "the one real file is staged"
    );
    unstage_file(d.path(), "*").expect_err("a plain glob path must not unstage every file");
    assert!(
        git_out(d.path(), &["diff", "--cached", "--name-only"]).contains("other.txt"),
        "the staged file is untouched"
    );
}

#[test]
fn a1_a_merge_in_progress_is_reported_and_cleared_once_it_is_finished() {
    let _serial = serial();
    let d = repo();
    make_conflict(&d);
    assert!(matches!(
        merge(d.path(), "feature").expect("merge"),
        MergeOutcome::Conflicted { .. }
    ));
    assert!(
        repo_info(d.path())
            .expect("info")
            .expect("repo")
            .merge_in_progress,
        "the conflict leaves a merge in progress"
    );

    write(d.path(), "a.txt", "resolved\n");
    git(d.path(), &["add", "a.txt"]);
    git(d.path(), &["commit", "-q", "-m", "merge feature"]);

    let info = repo_info(d.path()).expect("info").expect("repo");
    assert!(
        !info.merge_in_progress,
        "the notice clears once the merge is committed"
    );
    assert!(!info.dirty);
}

#[test]
fn a1_merge_in_progress_is_found_in_a_linked_worktree() {
    let _serial = serial();
    let d = repo();
    git(d.path(), &["branch", "wt"]);
    let holder = tempdir().expect("worktree holder");
    let wt = holder.path().join("wt");
    git(
        d.path(),
        &[
            "worktree",
            "add",
            "-q",
            wt.to_str().expect("utf8 path"),
            "wt",
        ],
    );
    let git_dir = git_out(&wt, &["rev-parse", "--absolute-git-dir"]);
    std::fs::write(Path::new(&git_dir).join("MERGE_HEAD"), "0123456789\n").expect("merge head");

    let info = repo_info(&wt).expect("info").expect("repo");

    assert!(
        info.merge_in_progress,
        "a linked worktree's .git file is resolved"
    );
}

// ------------------------------------------------------- R7: conflict proposals

#[test]
fn r7_a_conflicted_file_is_read_with_its_markers_and_a_stable_fingerprint() {
    let _serial = serial();
    let d = repo();
    make_conflict(&d);
    let outcome = merge(d.path(), "feature").expect("merge");
    assert!(matches!(outcome, MergeOutcome::Conflicted { .. }));

    let file = read_conflicted_file(d.path(), "a.txt").expect("the conflicted file is read");

    assert!(file.content.contains("<<<<<<<"), "{}", file.content);
    assert!(file.content.contains("feature version"), "{}", file.content);
    assert!(file.content.contains("main version"), "{}", file.content);
    assert_eq!(file.digest.len(), 16, "a stable fingerprint is returned");
    let again = read_conflicted_file(d.path(), "a.txt").expect("read again");
    assert_eq!(
        again.digest, file.digest,
        "the same text has the same fingerprint"
    );
}

#[test]
fn r7_a_merge_without_conflicts_has_no_conflicted_file_to_propose() {
    let _serial = serial();
    let d = repo();
    write(d.path(), "a.txt", "ordinary edit\n");
    git(d.path(), &["commit", "-q", "-am", "ordinary edit"]);

    let error = read_conflicted_file(d.path(), "a.txt").expect_err("there is no conflict");
    assert!(
        error.contains("not a conflicted file")
            || error.contains("nothing to resolve")
            || error.contains("no changes to resolve"),
        "{error}"
    );
}

#[test]
fn r7_accepting_a_resolution_writes_and_stages_only_that_file_and_never_commits() {
    let _serial = serial();
    let d = repo();
    make_conflict(&d);
    assert!(matches!(
        merge(d.path(), "feature").expect("merge"),
        MergeOutcome::Conflicted { .. }
    ));
    let file = read_conflicted_file(d.path(), "a.txt").expect("read");
    let before = head(d.path());

    let outcome = accept_resolution(
        d.path(),
        "a.txt",
        "resolved both sides\n",
        Some(&file.digest),
        false,
    )
    .expect("accept");

    assert!(
        matches!(outcome, AcceptOutcome::Applied { .. }),
        "{outcome:?}"
    );
    assert_eq!(
        std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt"),
        "resolved both sides\n"
    );
    assert_eq!(head(d.path()), before, "accepting must not commit anything");
    let after = changes(d.path()).expect("changes");
    assert!(
        after
            .iter()
            .any(|c| c.path == "a.txt" && !c.conflict && c.staged),
        "the accepted file is staged, not conflicted: {after:?}"
    );
    assert!(
        repo_info(d.path())
            .expect("info")
            .expect("repo")
            .merge_in_progress,
        "the merge is still in progress until the developer commits"
    );
}

#[test]
fn r7_a_resolution_is_not_applied_when_the_file_changed_since_the_proposal() {
    let _serial = serial();
    let d = repo();
    make_conflict(&d);
    assert!(matches!(
        merge(d.path(), "feature").expect("merge"),
        MergeOutcome::Conflicted { .. }
    ));
    let file = read_conflicted_file(d.path(), "a.txt").expect("read");
    write(d.path(), "a.txt", "developer edit after the proposal\n");

    let outcome = accept_resolution(
        d.path(),
        "a.txt",
        "hakiri resolution\n",
        Some(&file.digest),
        false,
    )
    .expect("accept");

    assert!(
        matches!(outcome, AcceptOutcome::Changed { .. }),
        "{outcome:?}"
    );
    assert_eq!(
        std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt"),
        "developer edit after the proposal\n",
        "nothing is written without confirming again"
    );

    let outcome = accept_resolution(
        d.path(),
        "a.txt",
        "hakiri resolution\n",
        Some(&file.digest),
        true,
    )
    .expect("confirmed accept");
    assert!(
        matches!(outcome, AcceptOutcome::Applied { .. }),
        "{outcome:?}"
    );
    assert_eq!(
        std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt"),
        "hakiri resolution\n"
    );
}

#[test]
fn r13_a_failed_stage_restores_the_conflicted_file_and_returns_an_error() {
    let _serial = serial();
    let d = repo();
    make_conflict(&d);
    assert!(matches!(
        merge(d.path(), "feature").expect("merge"),
        MergeOutcome::Conflicted { .. }
    ));
    let file = read_conflicted_file(d.path(), "a.txt").expect("read");
    let before = head(d.path());
    // A lock held by another git process makes `git add` fail after the proposal has been
    // written, the way a crashed editor or a parallel git command does in real life.
    let lock = d.path().join(".git").join("index.lock");
    std::fs::write(&lock, "").expect("index lock");

    let error = accept_resolution(
        d.path(),
        "a.txt",
        "hakiri resolution\n",
        Some(&file.digest),
        false,
    )
    .expect_err("the failed stage is reported");

    std::fs::remove_file(&lock).expect("remove lock");
    assert!(!error.is_empty(), "the developer is told what went wrong");
    assert_eq!(
        std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt"),
        file.content,
        "a failed stage leaves the previous, conflict-marked content in place"
    );
    assert_eq!(head(d.path()), before, "nothing is committed");
    let after = changes(d.path()).expect("changes");
    let a = change(&after, "a.txt");
    assert!(
        a.conflict && !a.staged,
        "the conflict is still there for hand resolution: {a:?}"
    );
    assert!(
        repo_info(d.path())
            .expect("info")
            .expect("repo")
            .merge_in_progress,
        "the merge stays in progress"
    );
}

#[test]
fn r13_accepting_a_resolution_stages_only_the_literal_path_with_glob_characters() {
    let _serial = serial();
    let d = repo();
    write(d.path(), "a[1].txt", "base glob\n");
    write(d.path(), "a1.txt", "base sibling\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "add glob-named files"]);
    git(d.path(), &["checkout", "-q", "-b", "feature"]);
    write(d.path(), "a[1].txt", "feature glob\n");
    write(d.path(), "a1.txt", "feature sibling\n");
    git(d.path(), &["commit", "-q", "-am", "feature changes"]);
    git(d.path(), &["checkout", "-q", "main"]);
    write(d.path(), "a[1].txt", "main glob\n");
    write(d.path(), "a1.txt", "main sibling\n");
    git(d.path(), &["commit", "-q", "-am", "main changes"]);
    assert!(matches!(
        merge(d.path(), "feature").expect("merge"),
        MergeOutcome::Conflicted { .. }
    ));

    let file = read_conflicted_file(d.path(), "a[1].txt").expect("read");
    let outcome = accept_resolution(
        d.path(),
        "a[1].txt",
        "resolved glob\n",
        Some(&file.digest),
        false,
    )
    .expect("accept");

    assert!(
        matches!(outcome, AcceptOutcome::Applied { .. }),
        "{outcome:?}"
    );
    assert_eq!(
        std::fs::read_to_string(d.path().join("a[1].txt")).expect("a[1].txt"),
        "resolved glob\n"
    );
    let after = changes(d.path()).expect("changes");
    let glob = change(&after, "a[1].txt");
    assert!(
        !glob.conflict && glob.staged,
        "the resolved file itself is staged: {glob:?}"
    );
    let sibling = change(&after, "a1.txt");
    assert!(
        sibling.conflict && !sibling.staged,
        "the sibling a glob would match stays conflicted and unstaged: {sibling:?}"
    );
}

#[test]
fn r13_accepting_a_resolution_refuses_git_pathspec_magic() {
    let _serial = serial();
    let d = repo();
    make_conflict(&d);
    assert!(matches!(
        merge(d.path(), "feature").expect("merge"),
        MergeOutcome::Conflicted { .. }
    ));
    let file = read_conflicted_file(d.path(), "a.txt").expect("read");

    let error = accept_resolution(d.path(), ":(glob)a.txt", "x\n", None, true)
        .expect_err("pathspec magic is refused");

    assert!(error.contains("refused"), "{error}");
    assert_eq!(
        std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt"),
        file.content,
        "nothing is written"
    );
    let after = changes(d.path()).expect("changes");
    let a = change(&after, "a.txt");
    assert!(a.conflict && !a.staged, "the conflict is untouched: {a:?}");
}

#[test]
fn r7_a_conflict_path_outside_the_repository_is_refused_before_it_is_read_or_written() {
    let _serial = serial();
    let d = repo();
    make_conflict(&d);
    assert!(matches!(
        merge(d.path(), "feature").expect("merge"),
        MergeOutcome::Conflicted { .. }
    ));

    let read = read_conflicted_file(d.path(), "../outside.txt").expect_err("outside is refused");
    assert!(read.contains("inside the repository"), "{read}");
    let accept = accept_resolution(d.path(), "../outside.txt", "x\n", None, true)
        .expect_err("outside is refused");
    assert!(accept.contains("inside the repository"), "{accept}");
}

// ------------------------------------------------ R8: fast-forward or one merge

#[test]
fn r8_merge_fast_forwards_when_the_current_branch_is_simply_behind() {
    let _serial = serial();
    let d = repo();
    git(d.path(), &["checkout", "-q", "-b", "feature"]);
    write(d.path(), "f.txt", "feature\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "feature work"]);
    let tip = head(d.path());
    git(d.path(), &["checkout", "-q", "main"]);

    let outcome = merge(d.path(), "feature").expect("merge");

    assert!(
        matches!(outcome, MergeOutcome::FastForward { .. }),
        "{outcome:?}"
    );
    assert_eq!(
        head(d.path()),
        tip,
        "the branch moves forward without a merge commit"
    );
    let parents = git_out(d.path(), &["rev-list", "--parents", "-n", "1", "HEAD"]);
    assert_eq!(parents.split_whitespace().count(), 2, "{parents}");
}

#[test]
fn r8_a_diverged_merge_creates_exactly_one_merge_commit_and_never_rebases() {
    let _serial = serial();
    let d = repo();
    git(d.path(), &["checkout", "-q", "-b", "feature"]);
    write(d.path(), "f.txt", "f\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "feature work"]);
    let feature_tip = head(d.path());
    git(d.path(), &["checkout", "-q", "main"]);
    write(d.path(), "m.txt", "m\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "main work"]);
    let main_tip = head(d.path());

    let outcome = merge(d.path(), "feature").expect("merge");

    assert!(
        matches!(outcome, MergeOutcome::Merged { .. }),
        "{outcome:?}"
    );
    let parents = git_out(d.path(), &["rev-list", "--parents", "-n", "1", "HEAD"]);
    assert_eq!(
        parents.split_whitespace().count(),
        3,
        "one merge commit keeps both histories: {parents}"
    );
    assert_eq!(
        git_out(d.path(), &["rev-parse", "HEAD^2"]),
        feature_tip,
        "the second parent is the merged branch's tip, not a copy"
    );
    assert_eq!(
        git_out(d.path(), &["rev-parse", "HEAD^1"]),
        main_tip,
        "the first parent is the branch that was checked out"
    );
}

#[test]
fn r8_merging_an_ancestor_changes_nothing_and_reports_it() {
    let _serial = serial();
    let d = repo();
    let ancestor = head(d.path());
    write(d.path(), "b.txt", "b\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "second"]);
    let before = head(d.path());

    let outcome = merge(d.path(), &ancestor).expect("merge");

    assert!(
        matches!(outcome, MergeOutcome::AlreadyUpToDate { .. }),
        "{outcome:?}"
    );
    assert_eq!(head(d.path()), before, "HEAD must not move");
}

#[test]
fn r8_merging_a_branch_with_no_new_commits_creates_no_empty_merge_commit() {
    let _serial = serial();
    let d = repo();
    write(d.path(), "b.txt", "b\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "second"]);
    git(d.path(), &["branch", "nothing-new"]);
    let before = head(d.path());

    let outcome = merge(d.path(), "nothing-new").expect("merge");

    assert!(
        matches!(outcome, MergeOutcome::AlreadyUpToDate { .. }),
        "{outcome:?}"
    );
    assert_eq!(head(d.path()), before);
    let parents = git_out(d.path(), &["rev-list", "--parents", "-n", "1", "HEAD"]);
    assert_eq!(
        parents.split_whitespace().count(),
        2,
        "no empty merge commit is made"
    );
}

// ------------------------------------------ R9-R12: conflict state, visibility, refusal

#[test]
fn r9_a_conflicting_merge_leaves_the_merge_in_progress_without_committing() {
    let _serial = serial();
    let d = repo();
    make_conflict(&d);
    let before = head(d.path());
    let commits_before = git_out(d.path(), &["rev-list", "--count", "HEAD"]);

    let outcome = merge(d.path(), "feature").expect("merge runs");

    assert!(
        matches!(outcome, MergeOutcome::Conflicted { .. }),
        "{outcome:?}"
    );
    let info = repo_info(d.path()).expect("info").expect("repo");
    assert!(
        info.merge_in_progress,
        "the merge is left in progress, never aborted"
    );
    assert_eq!(head(d.path()), before, "the merge must not move HEAD");
    assert_eq!(
        git_out(d.path(), &["rev-list", "--count", "HEAD"]),
        commits_before,
        "the merge must not auto-commit a result"
    );
    let list = changes(d.path()).expect("changes");
    assert!(change(&list, "a.txt").conflict, "{list:?}");
}

#[test]
fn r9_a_resolved_conflict_can_be_committed_explicitly_to_finish_the_merge() {
    let _serial = serial();
    let d = repo();
    make_conflict(&d);
    assert!(matches!(
        merge(d.path(), "feature").expect("merge runs"),
        MergeOutcome::Conflicted { .. }
    ));
    // Resolve the conflict on disk and stage it, exactly as the panel does.
    write(d.path(), "a.txt", "resolved version\n");
    git(d.path(), &["add", "a.txt"]);

    let short = commit(d.path(), &["a.txt".to_string()], "Merge feature\n")
        .expect("a resolved merge can be committed explicitly");

    assert!(!short.is_empty(), "the new commit id is returned");
    let info = repo_info(d.path()).expect("info").expect("repo");
    assert!(!info.merge_in_progress, "committing finishes the merge");
    let parents = git_out(d.path(), &["rev-list", "--parents", "-n", "1", "HEAD"]);
    assert_eq!(
        parents.split_whitespace().count(),
        3,
        "the result is one merge commit, not a partial commit: {parents}"
    );
    assert_eq!(
        std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt"),
        "resolved version\n"
    );
}

#[test]
fn r9_a_merge_refused_before_it_starts_leaves_nothing_in_progress() {
    let _serial = serial();
    let d = repo();
    git(d.path(), &["checkout", "-q", "-b", "feature"]);
    write(d.path(), "a.txt", "feature version\n");
    git(d.path(), &["commit", "-q", "-am", "feature change"]);
    git(d.path(), &["checkout", "-q", "main"]);
    // An uncommitted change to the same file makes git refuse the merge outright.
    write(d.path(), "a.txt", "local work\n");
    let before = head(d.path());

    let refused = merge(d.path(), "feature").expect_err("git must refuse a dirty merge");

    assert!(!refused.is_empty(), "git's own refusal is surfaced");
    assert_eq!(head(d.path()), before);
    let info = repo_info(d.path()).expect("info").expect("repo");
    assert!(
        !info.merge_in_progress,
        "nothing must be left in progress after a refusal"
    );
    assert_eq!(
        std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt"),
        "local work\n"
    );
}

#[test]
fn r9_a_merge_with_several_conflicts_lists_every_conflicted_file() {
    let _serial = serial();
    let d = repo();
    write(d.path(), "b.txt", "b one\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "add b"]);
    git(d.path(), &["checkout", "-q", "-b", "feature"]);
    write(d.path(), "a.txt", "feature a\n");
    write(d.path(), "b.txt", "feature b\n");
    git(d.path(), &["commit", "-q", "-am", "feature both"]);
    git(d.path(), &["checkout", "-q", "main"]);
    write(d.path(), "a.txt", "main a\n");
    write(d.path(), "b.txt", "main b\n");
    git(d.path(), &["commit", "-q", "-am", "main both"]);

    let outcome = merge(d.path(), "feature").expect("merge runs");

    assert!(
        matches!(outcome, MergeOutcome::Conflicted { .. }),
        "{outcome:?}"
    );
    let list = changes(d.path()).expect("changes");
    let conflicted: Vec<&str> = list
        .iter()
        .filter(|f| f.conflict)
        .map(|f| f.path.as_str())
        .collect();
    assert_eq!(
        conflicted.len(),
        2,
        "every conflicted file is listed: {list:?}"
    );
    assert!(
        conflicted.contains(&"a.txt") && conflicted.contains(&"b.txt"),
        "{list:?}"
    );
}

#[test]
fn r10_a_merge_started_outside_the_app_is_detected_with_its_conflicted_files() {
    let _serial = serial();
    let d = repo();
    make_conflict(&d);
    // Start the merge with git itself, exactly as a developer might in a console.
    let started = Command::new("git")
        .args(["merge", "feature"])
        .current_dir(d.path())
        .output()
        .expect("git runs");
    assert!(
        !started.status.success(),
        "the fixture must conflict for this test to mean anything"
    );

    let info = repo_info(d.path()).expect("info").expect("repo");

    assert!(info.merge_in_progress, "an outside merge is detected");
    let list = changes(d.path()).expect("changes");
    assert!(change(&list, "a.txt").conflict, "{list:?}");
}

#[test]
fn r10_a_conflict_resolved_on_disk_still_shows_the_merge_in_progress() {
    let _serial = serial();
    let d = repo();
    make_conflict(&d);
    assert!(matches!(
        merge(d.path(), "feature").expect("merge"),
        MergeOutcome::Conflicted { .. }
    ));
    write(d.path(), "a.txt", "resolved by hand\n");
    git(d.path(), &["add", "a.txt"]);

    let info = repo_info(d.path()).expect("info").expect("repo");

    assert!(
        info.merge_in_progress,
        "a resolved but uncommitted merge is still in progress"
    );
    let list = changes(d.path()).expect("changes");
    assert!(!change(&list, "a.txt").conflict, "the file is resolved");
}

#[test]
fn r10_a_folder_that_is_not_a_repository_reports_no_merge_and_no_changes() {
    let outside = tempdir().expect("folder");

    assert!(repo_info(outside.path()).expect("info").is_none());
    assert!(changes(outside.path()).expect("changes").is_empty());
}

#[test]
fn r10_a_repository_with_no_commits_reports_an_empty_state_not_a_merge() {
    let d = tempdir().expect("temp dir");
    git(d.path(), &["init", "-q", "-b", "main"]);

    let info = repo_info(d.path()).expect("info").expect("a repository");

    assert!(!info.merge_in_progress);
    assert_eq!(info.head, None);
    assert!(changes(d.path()).expect("changes").is_empty());
}

#[test]
fn r11_a_refused_merge_leaves_the_dirty_working_tree_untouched() {
    let _serial = serial();
    let d = repo();
    git(d.path(), &["checkout", "-q", "-b", "feature"]);
    write(d.path(), "a.txt", "feature version\n");
    git(d.path(), &["commit", "-q", "-am", "feature change"]);
    git(d.path(), &["checkout", "-q", "main"]);
    write(d.path(), "a.txt", "local work\n");
    write(d.path(), "untouched.txt", "keep\n");
    let before = head(d.path());

    let refused = merge(d.path(), "feature").expect_err("git refuses because the tree is dirty");

    assert!(!refused.is_empty());
    assert_eq!(head(d.path()), before);
    assert_eq!(
        std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt"),
        "local work\n",
        "git's refusal must not partly modify the file"
    );
    assert_eq!(
        std::fs::read_to_string(d.path().join("untouched.txt")).expect("untouched.txt"),
        "keep\n"
    );
    assert!(
        !repo_info(d.path())
            .expect("info")
            .expect("repo")
            .merge_in_progress
    );
}

#[test]
fn r11_merging_an_unknown_branch_shows_a_clear_error_and_changes_nothing() {
    let _serial = serial();
    let d = repo();
    let before = head(d.path());

    let refused = merge(d.path(), "ghost").expect_err("an unknown branch cannot be merged");

    assert!(
        refused.contains("ghost"),
        "git's own message names the target: {refused}"
    );
    assert_eq!(head(d.path()), before);
    assert!(
        !repo_info(d.path())
            .expect("info")
            .expect("repo")
            .merge_in_progress
    );
}

#[test]
fn r11_the_checked_out_branch_cannot_be_merged_into_itself() {
    let _serial = serial();
    let d = repo();
    let before = head(d.path());

    let refused = merge(d.path(), "main").expect_err("self-merge is refused before git runs");

    assert!(refused.contains("itself"), "{refused}");
    assert_eq!(head(d.path()), before);
    assert!(
        !repo_info(d.path())
            .expect("info")
            .expect("repo")
            .merge_in_progress
    );
}

#[test]
fn r12_checking_out_a_commit_while_already_detached_works() {
    let _serial = serial();
    let d = repo();
    let first = head(d.path());
    write(d.path(), "b.txt", "b\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "second"]);
    let second = head(d.path());

    checkout_commit(d.path(), &first[..7]).expect("first checkout");
    assert!(repo_info(d.path()).expect("info").expect("repo").detached);

    checkout_commit(d.path(), &second[..7]).expect("checkout while detached");

    let info = repo_info(d.path()).expect("info").expect("repo");
    assert!(info.detached, "a second checkout stays detached");
    assert_eq!(info.head.as_deref(), Some(&second[..7]));
}

#[test]
fn r12_a_refused_checkout_leaves_the_branch_and_working_tree_unchanged() {
    let _serial = serial();
    let d = repo();
    write(d.path(), "a.txt", "two\n");
    git(d.path(), &["commit", "-q", "-am", "second"]);
    let older = git_out(d.path(), &["rev-parse", "HEAD~1"]);
    write(d.path(), "a.txt", "uncommitted work\n");
    let before = head(d.path());

    let refused = checkout_commit(d.path(), &older[..7]).expect_err("git refuses a dirty checkout");

    assert!(refused.contains("a.txt"), "{refused}");
    assert_eq!(
        std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt"),
        "uncommitted work\n",
        "the working tree is not half-changed"
    );
    let info = repo_info(d.path()).expect("info").expect("repo");
    assert_eq!(info.branch.as_deref(), Some("main"));
    assert!(!info.detached, "the branch stays checked out");
    assert_eq!(head(d.path()), before);
}

#[test]
fn r12_after_a_detached_checkout_a_branch_can_be_created_here() {
    let _serial = serial();
    let d = repo();
    let first = head(d.path());
    write(d.path(), "b.txt", "b\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "second"]);
    checkout_commit(d.path(), &first[..7]).expect("checkout");
    let info = repo_info(d.path()).expect("info").expect("repo");
    assert!(info.detached);
    let detached_at = info.head.expect("detached head");

    create_branch(d.path(), "recover", &detached_at, true).expect("new branch here");

    let info = repo_info(d.path()).expect("info").expect("repo");
    assert_eq!(info.branch.as_deref(), Some("recover"));
    assert!(!info.detached);
    assert_eq!(info.head.as_deref(), Some(detached_at.as_str()));
}
