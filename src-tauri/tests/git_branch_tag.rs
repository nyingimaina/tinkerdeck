#![cfg(windows)]

//! Branch and tag safety, and the typed answer a safe branch delete gives (A1, A2, A3), exercised
//! against real repositories in a temporary directory with the user's own git executable.

use std::path::Path;
use std::process::{Command, Output};
use tempfile::{tempdir, TempDir};
use tinkerdeck_lib::git::{
    branches, create_branch, create_tag, delete_branch, log, rename_branch, repo_info, BranchDelete,
};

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
    let d = repo();
    unmerged_branch(&d, "feature");

    assert_eq!(
        delete_branch(d.path(), "feature", true).expect("force delete"),
        BranchDelete::Deleted
    );
    assert!(!local(d.path()).contains(&"feature".to_string()));
}

#[test]
fn a3_an_annotated_tag_refuses_a_blank_message_and_creates_nothing() {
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
    let d = repo();

    create_tag(d.path(), "v1", "HEAD", None).expect("lightweight tag");

    assert_eq!(git_out(d.path(), &["tag", "--list"]), "v1");
    let top = &log(d.path(), 10).expect("log")[0];
    assert!(top.refs.contains(&"tag: v1".to_string()), "{:?}", top.refs);
}

#[test]
fn a3_an_annotated_tag_stores_its_message_on_the_commit() {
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
