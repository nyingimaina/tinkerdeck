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
    accept_resolution, changes, checkout_commit, discard_file, merge, read_conflicted_file,
    repo_info, stage_file, unstage_file, AcceptOutcome, MergeOutcome,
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
