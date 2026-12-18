#![cfg(windows)]

//! Branch and tag safety, the typed answer a safe branch delete gives (R2), and tag creation,
//! deletion and remote push/delete (R6), exercised against real repositories in a temporary
//! directory with the user's own git executable.

use std::path::Path;
use std::process::{Command, Output};
use std::sync::{Mutex, MutexGuard, PoisonError};
use tempfile::{tempdir, TempDir};
use tinkerdeck_lib::git::{
    branches, create_branch, create_tag, delete_branch, delete_remote_tag, delete_tag, log, push,
    push_tag, rename_branch, repo_info, switch_branch, BranchDelete,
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

fn local(dir: &Path) -> Vec<String> {
    branches(dir).expect("branch list").local
}

fn unmerged_branch(d: &TempDir, name: &str) {
    git(d.path(), &["checkout", "-q", "-b", name]);
    write(d.path(), &format!("{name}.txt"), "work\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", &format!("{name} work")]);
    git(d.path(), &["checkout", "-q", "main"]);
}

#[test]
fn a1_create_and_rename_refuse_dangerous_or_blank_names_before_git_runs() {
    let _serial = serial();
    let d = repo();
    let before_head = head(d.path());
    let before_branches = local(d.path());

    for bad in ["--orphan", "a..b", "", "   ", "-f"] {
        assert!(
            create_branch(d.path(), bad, "HEAD", false).is_err(),
            "create {bad:?} must be refused"
        );
        assert!(
            rename_branch(d.path(), "main", bad).is_err(),
            "rename to {bad:?} must be refused"
        );
        assert!(
            rename_branch(d.path(), bad, "other").is_err(),
            "rename from {bad:?} must be refused"
        );
    }

    assert_eq!(head(d.path()), before_head, "HEAD must not move");
    assert_eq!(local(d.path()), before_branches, "no branch may appear");
    assert_eq!(
        repo_info(d.path())
            .expect("info")
            .expect("repo")
            .branch
            .as_deref(),
        Some("main")
    );
    assert_eq!(
        std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt"),
        "one\n"
    );
    assert!(
        !repo_info(d.path()).expect("info").expect("repo").dirty,
        "the working tree is untouched"
    );
}

#[test]
fn a1_tag_and_delete_refuse_dangerous_or_blank_names_before_git_runs() {
    let _serial = serial();
    let d = repo();
    git(d.path(), &["branch", "keep"]);
    let before_head = head(d.path());
    let before_branches = local(d.path());

    for bad in ["--orphan", "a..b", "", "   ", "-f"] {
        assert!(
            create_tag(d.path(), bad, "HEAD", None).is_err(),
            "tag {bad:?} must be refused"
        );
        assert!(
            create_tag(d.path(), bad, "HEAD", Some("release")).is_err(),
            "annotated tag {bad:?} must be refused"
        );
        assert!(
            delete_branch(d.path(), bad, false).is_err(),
            "safe delete {bad:?} must be refused"
        );
        assert!(
            delete_branch(d.path(), bad, true).is_err(),
            "force delete {bad:?} must be refused"
        );
    }

    assert_eq!(head(d.path()), before_head, "HEAD must not move");
    assert_eq!(
        local(d.path()),
        before_branches,
        "no branch may appear or vanish"
    );
    assert_eq!(
        git_out(d.path(), &["tag", "--list"]),
        "",
        "no tag may appear"
    );
}

#[test]
fn a1_bad_start_points_and_commits_never_reach_git() {
    let _serial = serial();
    let d = repo();
    let before_head = head(d.path());
    let before_branches = local(d.path());

    for bad in ["--orphan", "a..b", "not a ref", "a:b", ""] {
        assert!(
            create_branch(d.path(), "feature", bad, false).is_err(),
            "start point {bad:?} must be refused"
        );
        assert!(
            create_tag(d.path(), "v1", bad, None).is_err(),
            "commit {bad:?} must be refused"
        );
    }

    assert_eq!(head(d.path()), before_head, "HEAD must not move");
    assert_eq!(local(d.path()), before_branches, "no branch may appear");
    assert_eq!(
        git_out(d.path(), &["tag", "--list"]),
        "",
        "no tag may appear"
    );
    assert_eq!(
        repo_info(d.path())
            .expect("info")
            .expect("repo")
            .branch
            .as_deref(),
        Some("main")
    );
}

#[test]
fn a2_a_safe_delete_of_an_unmerged_branch_answers_unmerged_and_keeps_it() {
    let _serial = serial();
    let d = repo();
    unmerged_branch(&d, "feature");
    let before_head = head(d.path());

    let answer = delete_branch(d.path(), "feature", false).expect("a refusal is a typed answer");
    let BranchDelete::Unmerged { message } = answer else {
        panic!("expected the unmerged answer, got {answer:?}");
    };

    assert!(
        message.to_lowercase().contains("merged"),
        "git's own message is kept: {message}"
    );
    assert_eq!(head(d.path()), before_head);
    assert!(
        local(d.path()).contains(&"feature".to_string()),
        "the branch stays"
    );
    assert!(
        log(d.path(), 50)
            .expect("log")
            .iter()
            .any(|c| c.subject == "feature work"),
        "the unmerged commit stays reachable"
    );
}

#[test]
fn a2_a_safe_delete_of_a_merged_branch_answers_deleted_and_removes_it() {
    let _serial = serial();
    let d = repo();
    git(d.path(), &["branch", "merged"]);

    assert_eq!(
        delete_branch(d.path(), "merged", false).expect("delete"),
        BranchDelete::Deleted
    );
    assert!(
        !local(d.path()).contains(&"merged".to_string()),
        "the merged branch is gone"
    );
}

#[test]
fn a2_other_delete_failures_are_ordinary_errors_and_the_branch_stays() {
    let _serial = serial();
    let d = repo();

    let current =
        delete_branch(d.path(), "main", false).expect_err("the checked-out branch is refused");
    assert!(current.to_lowercase().contains("checked out"), "{current}");

    let missing =
        delete_branch(d.path(), "ghost", false).expect_err("a missing branch is an error");
    assert!(
        missing.to_lowercase().contains("ghost") || missing.to_lowercase().contains("not found"),
        "{missing}"
    );

    assert_eq!(
        repo_info(d.path())
            .expect("info")
            .expect("repo")
            .branch
            .as_deref(),
        Some("main")
    );
    assert_eq!(local(d.path()), vec!["main".to_string()]);
}

#[test]
fn a2_a_confirmed_force_delete_removes_an_unmerged_branch() {
    let _serial = serial();
    let d = repo();
    unmerged_branch(&d, "feature");

    assert_eq!(
        delete_branch(d.path(), "feature", true).expect("force delete"),
        BranchDelete::Deleted
    );
    assert!(!local(d.path()).contains(&"feature".to_string()));
}

#[test]
fn r2_create_at_the_current_branch_with_switch_creates_and_checks_it_out() {
    let _serial = serial();
    let d = repo();
    let before = head(d.path());

    create_branch(d.path(), "feature", "HEAD", true).expect("create and switch");

    let info = repo_info(d.path()).expect("info").expect("repo");
    assert_eq!(info.branch.as_deref(), Some("feature"));
    assert!(local(d.path()).contains(&"feature".to_string()));
    assert_eq!(
        git_out(d.path(), &["rev-parse", "feature"]),
        before,
        "the new branch starts at the current tip"
    );
    assert_eq!(head(d.path()), before, "HEAD stays on the same commit");
    assert_eq!(
        std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt"),
        "one\n"
    );
}

#[test]
fn r2_create_at_the_current_branch_without_switch_keeps_the_checkout() {
    let _serial = serial();
    let d = repo();
    let before = head(d.path());

    create_branch(d.path(), "feature", "HEAD", false).expect("create only");

    let info = repo_info(d.path()).expect("info").expect("repo");
    assert_eq!(
        info.branch.as_deref(),
        Some("main"),
        "the checkout does not move"
    );
    assert!(local(d.path()).contains(&"feature".to_string()));
    assert_eq!(git_out(d.path(), &["rev-parse", "feature"]), before);
    assert_eq!(
        head(d.path()),
        before,
        "HEAD stays on the current branch tip"
    );
}

#[test]
fn r2_create_at_a_past_commit_with_switch_starts_there_and_checks_it_out() {
    let _serial = serial();
    let d = repo();
    let first = head(d.path());
    write(d.path(), "b.txt", "two\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "second"]);
    assert_ne!(head(d.path()), first);

    create_branch(d.path(), "feature", &first, true).expect("create at the past commit and switch");

    let info = repo_info(d.path()).expect("info").expect("repo");
    assert_eq!(info.branch.as_deref(), Some("feature"));
    assert_eq!(
        head(d.path()),
        first,
        "checked out at the chosen past commit"
    );
    assert_eq!(git_out(d.path(), &["rev-parse", "feature"]), first);
}

#[test]
fn r2_create_at_a_past_commit_without_switch_keeps_main_at_the_tip() {
    let _serial = serial();
    let d = repo();
    let first = head(d.path());
    write(d.path(), "b.txt", "two\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "second"]);
    let second = head(d.path());

    create_branch(d.path(), "feature", &first, false).expect("create at the past commit");

    let info = repo_info(d.path()).expect("info").expect("repo");
    assert_eq!(info.branch.as_deref(), Some("main"));
    assert_eq!(
        head(d.path()),
        second,
        "the current branch stays on its tip"
    );
    assert_eq!(git_out(d.path(), &["rev-parse", "feature"]), first);
    assert_eq!(git_out(d.path(), &["rev-parse", "main"]), second);
}

#[test]
fn r2_create_in_detached_head_without_switch_stays_detached_at_that_commit() {
    let _serial = serial();
    let d = repo();
    git(d.path(), &["checkout", "-q", "--detach", "HEAD"]);
    let commit = head(d.path());
    assert!(repo_info(d.path()).expect("info").expect("repo").detached);

    create_branch(d.path(), "feature", "HEAD", false).expect("create from detached HEAD");

    let info = repo_info(d.path()).expect("info").expect("repo");
    assert!(
        info.detached,
        "declining to switch leaves the repository detached"
    );
    assert_eq!(info.branch, None);
    assert_eq!(head(d.path()), commit, "HEAD stays on the same commit");
    assert!(local(d.path()).contains(&"feature".to_string()));
    assert_eq!(git_out(d.path(), &["rev-parse", "feature"]), commit);
}

#[test]
fn r2_renaming_the_current_branch_keeps_its_commits_and_the_checkout() {
    let _serial = serial();
    let d = repo();
    let first = head(d.path());
    git(d.path(), &["checkout", "-q", "-b", "old"]);
    write(d.path(), "b.txt", "two\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "old work"]);
    let tip = head(d.path());
    assert_ne!(tip, first);

    rename_branch(d.path(), "old", "new").expect("rename the current branch");

    let info = repo_info(d.path()).expect("info").expect("repo");
    assert_eq!(
        info.branch.as_deref(),
        Some("new"),
        "the checkout follows the rename"
    );
    assert!(!info.detached, "renaming does not detach HEAD");
    assert_eq!(head(d.path()), tip, "HEAD keeps the same commit");
    assert_eq!(git_out(d.path(), &["rev-parse", "new"]), tip);
    assert!(local(d.path()).contains(&"new".to_string()));
    assert!(!local(d.path()).contains(&"old".to_string()));
    assert_eq!(
        std::fs::read_to_string(d.path().join("b.txt")).expect("b.txt"),
        "two\n"
    );
}

#[test]
fn r2_renaming_another_branch_keeps_its_commits_and_does_not_move_head() {
    let _serial = serial();
    let d = repo();
    let first = head(d.path());
    git(d.path(), &["branch", "old", &first]);

    rename_branch(d.path(), "old", "new").expect("rename another branch");

    let info = repo_info(d.path()).expect("info").expect("repo");
    assert_eq!(
        info.branch.as_deref(),
        Some("main"),
        "the checkout does not move"
    );
    assert_eq!(head(d.path()), first);
    assert_eq!(git_out(d.path(), &["rev-parse", "new"]), first);
    assert!(!local(d.path()).contains(&"old".to_string()));
}

#[test]
fn a3_an_annotated_tag_refuses_a_blank_message_and_creates_nothing() {
    let _serial = serial();
    let d = repo();

    for blank in ["", "   ", "\n\t"] {
        assert!(
            create_tag(d.path(), "v1", "HEAD", Some(blank)).is_err(),
            "blank message {blank:?}"
        );
    }

    assert_eq!(
        git_out(d.path(), &["tag", "--list"]),
        "",
        "no tag may be created"
    );
    assert!(!log(d.path(), 10).expect("log")[0]
        .refs
        .iter()
        .any(|r| r.starts_with("tag: ")));
}

#[test]
fn a3_a_lightweight_tag_needs_no_message_and_appears_on_its_commit() {
    let _serial = serial();
    let d = repo();

    create_tag(d.path(), "v1", "HEAD", None).expect("lightweight tag");

    assert_eq!(git_out(d.path(), &["tag", "--list"]), "v1");
    let top = &log(d.path(), 10).expect("log")[0];
    assert!(top.refs.contains(&"tag: v1".to_string()), "{:?}", top.refs);
}

#[test]
fn a3_an_annotated_tag_stores_its_message_on_the_commit() {
    let _serial = serial();
    let d = repo();
    let commit = head(d.path());

    create_tag(d.path(), "v2", &commit, Some("release 2")).expect("annotated tag");

    assert_eq!(
        git_out(d.path(), &["cat-file", "-t", "v2"]),
        "tag",
        "an annotated tag object"
    );
    assert!(git_out(d.path(), &["tag", "-l", "-n1", "v2"]).contains("release 2"));
    assert!(log(d.path(), 10).expect("log")[0]
        .refs
        .contains(&"tag: v2".to_string()));
}

#[test]
fn r1_switching_to_a_local_branch_checks_it_out_and_keeps_the_worktree() {
    let _serial = serial();
    let d = repo();
    git(d.path(), &["branch", "feature"]);
    let before = head(d.path());

    switch_branch(d.path(), "feature").expect("switch to the local branch");

    let info = repo_info(d.path()).expect("info").expect("repo");
    assert_eq!(info.branch.as_deref(), Some("feature"));
    assert_eq!(head(d.path()), before, "HEAD stays on the same commit");
    assert_eq!(
        std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt"),
        "one\n"
    );
}

#[test]
fn r1_a_remote_only_branch_creates_its_local_branch_and_switches_to_it() {
    let _serial = serial();
    let remote = tempdir().expect("temp dir");
    git(remote.path(), &["init", "-q", "--bare", "-b", "main"]);
    let d = repo();
    let url = remote.path().display().to_string();
    git(d.path(), &["remote", "add", "origin", &url]);
    git(d.path(), &["push", "-q", "-u", "origin", "main"]);
    git(d.path(), &["push", "-q", "origin", "main:release"]);
    git(d.path(), &["fetch", "-q"]);
    assert!(!local(d.path()).iter().any(|b| b == "release"));

    switch_branch(d.path(), "release").expect("switch to the remote-only branch");

    let info = repo_info(d.path()).expect("info").expect("repo");
    assert_eq!(info.branch.as_deref(), Some("release"));
    assert!(local(d.path()).iter().any(|b| b == "release"));
    assert!(info.has_upstream);
}

// ------------------------------------------------------------------------- tags (R6)

/// A repository with a bare `origin` remote, a pushed `main`, and `d` on the working copy.
fn repo_with_remote() -> (TempDir, TempDir) {
    let remote = tempdir().expect("temp dir");
    git(remote.path(), &["init", "-q", "--bare", "-b", "main"]);
    let d = repo();
    let url = remote.path().display().to_string();
    git(d.path(), &["remote", "add", "origin", &url]);
    git(d.path(), &["push", "-q", "-u", "origin", "main"]);
    (d, remote)
}

fn remote_tags(remote: &Path) -> Vec<String> {
    git_out(remote, &["tag", "--list"])
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| l.trim().to_string())
        .collect()
}

#[test]
fn r6_a_tag_is_created_on_the_chosen_commit_not_the_branch_tip() {
    let _serial = serial();
    let d = repo();
    let first = head(d.path());
    write(d.path(), "b.txt", "two\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "second"]);
    assert_ne!(head(d.path()), first);

    create_tag(d.path(), "v1", &first, None).expect("tag on the past commit");

    assert_eq!(
        git_out(d.path(), &["rev-list", "-n", "1", "v1"]),
        first,
        "the tag points at the chosen commit, not the branch tip"
    );
}

#[test]
fn r6_deleting_a_tag_removes_its_label_and_never_touches_the_commit() {
    let _serial = serial();
    let d = repo();
    git(d.path(), &["tag", "v1"]);
    let before = head(d.path());

    delete_tag(d.path(), "v1").expect("delete the tag");

    assert_eq!(git_out(d.path(), &["tag", "--list"]), "", "the tag is gone");
    assert_eq!(head(d.path()), before, "HEAD never moves");
    assert!(
        log(d.path(), 10)
            .expect("log")
            .iter()
            .all(|c| !c.refs.iter().any(|r| r.starts_with("tag: "))),
        "no tag label is left in History"
    );
    assert_eq!(
        repo_info(d.path())
            .expect("info")
            .expect("repo")
            .head
            .as_deref(),
        Some(&before[..7]),
        "the commit it pointed to is still there"
    );
}

#[test]
fn r6_deleting_a_missing_tag_errors_and_leaves_the_other_tags() {
    let _serial = serial();
    let d = repo();
    git(d.path(), &["tag", "keep"]);

    let err = delete_tag(d.path(), "ghost").expect_err("a missing tag is an error");
    assert!(
        err.to_lowercase().contains("ghost") || err.to_lowercase().contains("not found"),
        "{err}"
    );
    assert_eq!(git_out(d.path(), &["tag", "--list"]), "keep");
}

#[test]
fn r6_a_tag_push_sends_exactly_that_tag_and_never_forces() {
    let _serial = serial();
    let (d, remote) = repo_with_remote();
    let first = head(d.path());
    git(d.path(), &["tag", "v1"]);
    git(d.path(), &["tag", "v2"]);
    push_tag(d.path(), "v1").expect("push one tag");
    assert_eq!(
        remote_tags(remote.path()),
        vec!["v1"],
        "exactly one tag is sent"
    );

    write(d.path(), "b.txt", "two\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "second"]);
    // Move the local tag; a push would have to force to change the remote one.
    git(d.path(), &["tag", "-f", "v1", "HEAD"]);

    push_tag(d.path(), "v1").expect_err("a same-name tag on another commit is refused");
    assert_eq!(
        git_out(remote.path(), &["rev-list", "-n", "1", "v1"]),
        first,
        "the remote tag keeps its old commit; the push never forced"
    );
    assert_eq!(remote_tags(remote.path()), vec!["v1"]);
}

#[test]
fn r6_pushing_a_tag_the_remote_already_has_reports_there_is_nothing_to_do() {
    let _serial = serial();
    let (d, remote) = repo_with_remote();
    git(d.path(), &["tag", "v1"]);
    push_tag(d.path(), "v1").expect("first push");

    let message = push_tag(d.path(), "v1").expect("an up-to-date tag is not an error");
    assert!(message.to_lowercase().contains("already has"), "{message}");
    assert_eq!(remote_tags(remote.path()), vec!["v1"]);
    assert_eq!(git_out(d.path(), &["tag", "--list"]), "v1");
}

#[test]
fn r6_a_remote_tag_delete_leaves_the_local_tag_in_place() {
    let _serial = serial();
    let (d, remote) = repo_with_remote();
    git(d.path(), &["tag", "v1"]);
    push_tag(d.path(), "v1").expect("push");
    assert_eq!(remote_tags(remote.path()), vec!["v1"]);

    delete_remote_tag(d.path(), "v1").expect("delete on the remote");

    assert!(
        remote_tags(remote.path()).is_empty(),
        "gone from the remote"
    );
    assert_eq!(
        git_out(d.path(), &["tag", "--list"]),
        "v1",
        "the local tag stays"
    );
    assert!(log(d.path(), 10).expect("log")[0]
        .refs
        .contains(&"tag: v1".to_string()));
}

#[test]
fn r6_deleting_a_remote_tag_that_is_gone_errors_and_leaves_the_others() {
    let _serial = serial();
    let (d, remote) = repo_with_remote();
    git(d.path(), &["tag", "keep"]);
    push_tag(d.path(), "keep").expect("push");

    delete_remote_tag(d.path(), "ghost").expect_err("a remote tag that is gone is an error");

    assert_eq!(remote_tags(remote.path()), vec!["keep"]);
    assert_eq!(git_out(d.path(), &["tag", "--list"]), "keep");
}

#[test]
fn r6_with_no_remote_the_existing_message_is_shown_and_the_local_tag_stays() {
    let _serial = serial();
    let d = repo();
    git(d.path(), &["tag", "v1"]);

    let pushed = push_tag(d.path(), "v1").expect_err("no remote to push to");
    assert!(pushed.to_lowercase().contains("no remote"), "{pushed}");
    let deleted = delete_remote_tag(d.path(), "v1").expect_err("no remote to delete on");
    assert!(deleted.to_lowercase().contains("no remote"), "{deleted}");
    assert_eq!(git_out(d.path(), &["tag", "--list"]), "v1");
}

#[test]
fn r6_an_option_shaped_remote_name_never_reaches_git() {
    let _serial = serial();
    let d = repo();
    let remote = tempdir().expect("temp dir");
    git(remote.path(), &["init", "-q", "--bare", "-b", "main"]);
    let url = remote.path().display().to_string();
    // A hostile repository config can name a remote so that git reads it as an option.
    git(d.path(), &["config", "remote.--mirror.url", &url]);
    assert_eq!(
        git_out(d.path(), &["remote"]),
        "--mirror",
        "the fixture really has an option-shaped remote"
    );

    git(d.path(), &["tag", "v1"]);
    let pushed = push_tag(d.path(), "v1").expect_err("an option-shaped remote must never be used");
    assert!(pushed.to_lowercase().contains("no remote"), "{pushed}");
    let deleted =
        delete_remote_tag(d.path(), "v1").expect_err("an option-shaped remote must never be used");
    assert!(deleted.to_lowercase().contains("no remote"), "{deleted}");

    assert!(
        remote_tags(remote.path()).is_empty(),
        "nothing reached the remote"
    );
    assert_eq!(
        git_out(d.path(), &["tag", "--list"]),
        "v1",
        "the local tag is untouched"
    );
}

#[test]
fn r6_an_option_shaped_head_branch_never_reaches_git_push() {
    let _serial = serial();
    let (d, remote) = repo_with_remote();
    // A second remote branch that a mirror push would delete.
    git(d.path(), &["checkout", "-q", "-b", "extra"]);
    write(d.path(), "extra.txt", "extra\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "extra"]);
    git(d.path(), &["push", "-q", "origin", "extra"]);
    git(d.path(), &["checkout", "-q", "main"]);
    let main = head(d.path());

    // .git/HEAD is plain text the repository controls: writing an option-shaped ref name makes
    // `git status` report `# branch.head --mirror`, which would become `git push -u origin --mirror`.
    write(d.path(), ".git/refs/heads/--mirror", &format!("{main}\n"));
    write(d.path(), ".git/HEAD", "ref: refs/heads/--mirror\n");

    let e = push(d.path()).expect_err("an option-shaped branch must never reach git");
    assert!(e.contains("--mirror"), "{e}");

    assert_eq!(
        git_out(remote.path(), &["branch", "--list", "extra"]),
        "extra",
        "the remote branch a mirror push would have deleted survives"
    );
    assert_eq!(
        git_out(remote.path(), &["rev-parse", "main"]),
        main,
        "the remote main is not force-updated"
    );
}

#[test]
fn r6_tag_delete_push_and_remote_delete_refuse_bad_names_before_git_runs() {
    let _serial = serial();
    let (d, remote) = repo_with_remote();
    git(d.path(), &["tag", "keep"]);
    push_tag(d.path(), "keep").expect("push the one good tag");

    for bad in ["--force", "a..b", "", "   ", "-f"] {
        assert!(
            delete_tag(d.path(), bad).is_err(),
            "delete tag {bad:?} must be refused"
        );
        assert!(
            push_tag(d.path(), bad).is_err(),
            "push tag {bad:?} must be refused"
        );
        assert!(
            delete_remote_tag(d.path(), bad).is_err(),
            "remote delete {bad:?} must be refused"
        );
    }

    assert_eq!(git_out(d.path(), &["tag", "--list"]), "keep");
    assert_eq!(remote_tags(remote.path()), vec!["keep"]);
}
