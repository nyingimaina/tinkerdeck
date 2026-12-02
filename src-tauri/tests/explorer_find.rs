#![cfg(windows)]

//! The finder walk, exercised against real folders in a temporary directory (R1, R2, A1, A2, A4):
//! it is recursive, reuses the hidden-folder rule at every depth, skips links, ignores an
//! unreadable file or workspace, bounds its work and shortens snippets in the core.

use std::alloc::{GlobalAlloc, Layout, System};
use std::fs;
use std::path::Path;
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tempfile::tempdir;
use tinkerdeck_lib::features::explorer::walk::{
    find_in_roots, find_in_roots_with, find_in_roots_with_limits, index_roots, index_roots_with,
    index_roots_with_limits, validate_roots, WalkLimits, SNIPPET_CHARS,
};

fn file(path: &Path, text: &str) {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("create fixture parent");
    }
    fs::write(path, text).expect("create fixture file");
}

fn root_text(path: &Path) -> String {
    path.to_string_lossy().to_string()
}

fn cancelled() -> AtomicBool {
    AtomicBool::new(false)
}

#[test]
fn r1_r2_only_registered_workspace_roots_may_be_walked() {
    let dir = tempdir().expect("temp dir");
    let allowed = vec![root_text(dir.path())];

    // The registered root itself is accepted, even when the case differs.
    assert!(validate_roots(&allowed, &allowed).is_ok());
    assert!(validate_roots(&[root_text(dir.path()).to_uppercase()], &allowed).is_ok());

    // A missing but registered root stays allowed, so the walk can report it unreadable.
    let missing = root_text(&dir.path().join("gone"));
    assert!(validate_roots(
        std::slice::from_ref(&missing),
        std::slice::from_ref(&missing)
    )
    .is_ok());

    // A folder outside the registered roots is refused, as is a subfolder of one.
    let other = tempdir().expect("other temp dir");
    assert!(validate_roots(&[root_text(other.path())], &allowed).is_err());
    assert!(validate_roots(&[root_text(&dir.path().join("sub"))], &allowed).is_err());

    // Relative, parent-traversal and filesystem-root paths are refused.
    assert!(validate_roots(&["relative\\dir".to_string()], &allowed).is_err());
    let traversal = format!("{}\\..\\..\\Windows", root_text(dir.path()));
    assert!(validate_roots(&[traversal], &allowed).is_err());
    let drive_root = Path::new(&root_text(dir.path()))
        .ancestors()
        .last()
        .map(root_text)
        .expect("drive root");
    assert!(validate_roots(
        std::slice::from_ref(&drive_root),
        std::slice::from_ref(&drive_root)
    )
    .is_err());
}

#[test]
fn r1_the_index_is_recursive_not_one_level() {
    let dir = tempdir().expect("temp dir");
    let deep = dir
        .path()
        .join("a")
        .join("b")
        .join("c")
        .join("d")
        .join("deep.txt");
    file(&deep, "x");

    let reply = index_roots(&[root_text(dir.path())], &cancelled());

    assert!(!reply.truncated);
    assert_eq!(reply.files.len(), 1);
    assert_eq!(reply.files[0].root, root_text(dir.path()));
    assert!(reply.files[0].path.ends_with("deep.txt"));
}

#[test]
fn r1_the_index_prunes_the_hidden_names_at_any_depth() {
    let dir = tempdir().expect("temp dir");
    for name in ["node_modules", ".git", "target", "dist"] {
        file(&dir.path().join(name).join("noise.txt"), "x");
        file(&dir.path().join("src").join(name).join("noise.txt"), "x");
    }
    file(&dir.path().join("src").join("keep.txt"), "x");

    let reply = index_roots(&[root_text(dir.path())], &cancelled());

    let names: Vec<String> = reply
        .files
        .iter()
        .map(|f| {
            Path::new(&f.path)
                .file_name()
                .unwrap()
                .to_string_lossy()
                .to_string()
        })
        .collect();
    assert_eq!(names, vec!["keep.txt"]);
}

#[test]
fn r1_a_missing_workspace_is_reported_while_the_rest_is_walked() {
    let dir = tempdir().expect("temp dir");
    file(&dir.path().join("keep.txt"), "x");
    let missing = dir.path().join("does-not-exist");

    let reply = index_roots(&[root_text(&missing), root_text(dir.path())], &cancelled());

    assert_eq!(reply.unreadable, vec![root_text(&missing)]);
    assert_eq!(reply.files.len(), 1);
    assert!(reply.files[0].path.ends_with("keep.txt"));
}

#[test]
fn a1_the_index_stops_at_its_cap_and_says_it_was_truncated() {
    let dir = tempdir().expect("temp dir");
    for i in 0..3 {
        file(&dir.path().join(format!("{i}.txt")), "x");
    }

    let reply = index_roots_with(&[root_text(dir.path())], &cancelled(), 2);

    assert!(reply.truncated);
    assert_eq!(reply.files.len(), 2);
}

#[test]
fn a4_a_cancelled_index_returns_no_files_promptly() {
    let dir = tempdir().expect("temp dir");
    file(&dir.path().join("keep.txt"), "x");
    let flag = AtomicBool::new(true);

    let reply = index_roots(&[root_text(dir.path())], &flag);

    assert!(reply.cancelled);
    assert!(reply.files.is_empty());
}

#[test]
fn a1_a_junction_is_not_followed() {
    let dir = tempdir().expect("temp dir");
    let real = dir.path().join("real");
    file(&real.join("once.txt"), "needle");
    let link = dir.path().join("link");
    let made = Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(&link)
        .arg(&real)
        .output();
    let Ok(output) = made else { return };
    if !output.status.success() {
        return;
    }

    let reply = index_roots(&[root_text(dir.path())], &cancelled());

    let names: Vec<String> = reply
        .files
        .iter()
        .map(|f| {
            Path::new(&f.path)
                .file_name()
                .unwrap()
                .to_string_lossy()
                .to_string()
        })
        .collect();
    assert_eq!(names, vec!["once.txt"]);
}

#[test]
fn r2_the_search_is_recursive_case_insensitive_and_literal() {
    let dir = tempdir().expect("temp dir");
    file(
        &dir.path().join("a").join("b").join("one.txt"),
        "first\nAlpha a.c\nabc\n",
    );

    let literal = find_in_roots(&[root_text(dir.path())], "A.C", &cancelled());
    let lines: Vec<usize> = literal.hits.iter().map(|h| h.line).collect();
    assert_eq!(lines, vec![2]);
    assert!(literal.hits[0].snippet.to_lowercase().contains("a.c"));

    let insensitive = find_in_roots(&[root_text(dir.path())], "ALPHA", &cancelled());
    assert_eq!(insensitive.hits.len(), 1);
    assert_eq!(insensitive.hits[0].line, 2);
}

#[test]
fn r2_a_binary_file_is_skipped_without_failing_the_search() {
    let dir = tempdir().expect("temp dir");
    fs::write(dir.path().join("binary.bin"), b"needle before\0binary").expect("write binary");
    file(&dir.path().join("plain.txt"), "needle here\n");

    let reply = find_in_roots(&[root_text(dir.path())], "needle", &cancelled());

    assert_eq!(reply.hits.len(), 1);
    assert!(reply.hits[0].path.ends_with("plain.txt"));
}

#[test]
fn r5_an_unreadable_subfolder_is_skipped_while_the_rest_is_walked() {
    let dir = tempdir().expect("temp dir");
    file(&dir.path().join("keep.txt"), "needle\n");
    let secret = dir.path().join("secret");
    file(&secret.join("hidden.txt"), "needle\n");

    // Deny everyone read access to the child folder, so descending into it would fail. The SID form
    // keeps this independent of the Windows display language.
    let denied = Command::new("icacls")
        .arg(&secret)
        .arg("/deny")
        .arg("*S-1-1-0:(RX)")
        .output()
        .expect("run icacls to deny access");
    assert!(
        denied.status.success(),
        "icacls could not deny access to the fixture"
    );

    // Walk both surfaces while the child is unreadable, then lift the deny before asserting.
    let index = index_roots(&[root_text(dir.path())], &cancelled());
    let found = find_in_roots(&[root_text(dir.path())], "needle", &cancelled());
    let _ = Command::new("icacls")
        .arg(&secret)
        .arg("/remove:d")
        .arg("*S-1-1-0")
        .output();

    assert!(
        index.files.iter().any(|f| f.path.ends_with("keep.txt")),
        "the readable sibling is still indexed"
    );
    assert!(
        !index.files.iter().any(|f| f.path.ends_with("hidden.txt")),
        "the unreadable subfolder is not descended into"
    );
    assert!(
        !index.cancelled,
        "an unreadable folder does not abort the walk"
    );
    assert!(
        index.unreadable.is_empty(),
        "an unreadable subfolder is skipped, not reported as an unreadable root"
    );

    assert_eq!(
        found.hits.len(),
        1,
        "the readable sibling is still searched"
    );
    assert!(found.hits[0].path.ends_with("keep.txt"));
    assert!(
        !found.cancelled,
        "an unreadable folder does not abort the content search"
    );
}

#[test]
fn r5_an_unreadable_file_is_skipped_without_aborting_the_search() {
    let dir = tempdir().expect("temp dir");
    let locked = dir.path().join("locked.txt");
    file(&locked, "needle\n");
    file(&dir.path().join("keep.txt"), "needle\n");

    // Deny everyone read access to the file, so opening it fails while listing still sees it.
    let denied = Command::new("icacls")
        .arg(&locked)
        .arg("/deny")
        .arg("*S-1-1-0:(R)")
        .output()
        .expect("run icacls to deny access");
    assert!(
        denied.status.success(),
        "icacls could not deny access to the fixture"
    );

    let found = find_in_roots(&[root_text(dir.path())], "needle", &cancelled());
    let _ = Command::new("icacls")
        .arg(&locked)
        .arg("/remove:d")
        .arg("*S-1-1-0")
        .output();

    assert_eq!(
        found.hits.len(),
        1,
        "the readable file is searched despite the unreadable one"
    );
    assert!(found.hits[0].path.ends_with("keep.txt"));
    assert!(
        !found.cancelled,
        "an unreadable file does not abort the search"
    );
}

#[test]
fn r2_a_binary_file_is_skipped_before_it_spends_the_text_budget() {
    // A binary workspace visited before a text workspace: if the binary file were read in full and
    // charged against the total text budget, the text file below would never be searched.
    let bins = tempdir().expect("binary root");
    let text = tempdir().expect("text root");
    let mut bytes = vec![0u8; 64 * 1024];
    bytes[..6].copy_from_slice(b"needle");
    fs::write(bins.path().join("image.bin"), &bytes).expect("write binary");
    file(&text.path().join("plain.txt"), "needle here\n");

    let reply = find_in_roots_with(
        &[root_text(bins.path()), root_text(text.path())],
        "needle",
        &cancelled(),
        200,
        2 * 1024 * 1024,
        4096,
    );

    assert!(
        reply.hits.iter().any(|h| h.path.ends_with("plain.txt")),
        "the binary file must not spend the text budget before the text file is searched"
    );
    assert!(!reply.truncated);
}

#[test]
fn r2_a_long_matching_line_is_shortened_to_the_cap() {
    let dir = tempdir().expect("temp dir");
    let line = format!("{}needle{}", "a".repeat(200), "b".repeat(200));
    file(&dir.path().join("long.txt"), &line);

    let reply = find_in_roots(&[root_text(dir.path())], "needle", &cancelled());

    assert_eq!(reply.hits.len(), 1);
    let snippet = &reply.hits[0].snippet;
    assert!(snippet.chars().count() <= SNIPPET_CHARS);
    assert!(snippet.contains("needle"));
    assert!(snippet.contains('…'));
    assert_ne!(snippet, &line);
    assert!(!snippet.contains(&"a".repeat(200)));
}

#[test]
fn r2_a_blank_term_runs_no_search() {
    let dir = tempdir().expect("temp dir");
    file(&dir.path().join("a.txt"), "needle\n");

    for term in ["", "   ", "\t\n"] {
        let reply = find_in_roots(&[root_text(dir.path())], term, &cancelled());
        assert!(reply.hits.is_empty());
        assert!(!reply.truncated);
        assert!(!reply.cancelled);
    }
}

#[test]
fn r2_a_hit_is_attributed_to_the_workspace_it_came_from() {
    let one = tempdir().expect("temp one");
    let two = tempdir().expect("temp two");
    file(&one.path().join("same.txt"), "needle\n");
    file(&two.path().join("same.txt"), "needle\n");

    let reply = find_in_roots(
        &[root_text(one.path()), root_text(two.path())],
        "needle",
        &cancelled(),
    );

    assert_eq!(reply.hits.len(), 2);
    let roots: Vec<&str> = reply.hits.iter().map(|h| h.root.as_str()).collect();
    assert!(roots.contains(&root_text(one.path()).as_str()));
    assert!(roots.contains(&root_text(two.path()).as_str()));
}

#[test]
fn a2_the_search_stops_at_the_match_cap_and_says_it_was_truncated() {
    let dir = tempdir().expect("temp dir");
    file(
        &dir.path().join("many.txt"),
        "needle\nneedle\nneedle\nneedle\n",
    );

    let reply = find_in_roots_with(
        &[root_text(dir.path())],
        "needle",
        &cancelled(),
        2,
        1024,
        4096,
    );

    assert!(reply.truncated);
    assert_eq!(reply.hits.len(), 2);
}

#[test]
fn a2_a_missing_workspace_is_reported_while_the_rest_is_searched() {
    let dir = tempdir().expect("temp dir");
    file(&dir.path().join("keep.txt"), "needle\n");
    let missing = dir.path().join("does-not-exist");

    let reply = find_in_roots(
        &[root_text(&missing), root_text(dir.path())],
        "needle",
        &cancelled(),
    );

    assert_eq!(reply.unreadable, vec![root_text(&missing)]);
    assert_eq!(reply.hits.len(), 1);
    assert!(reply.hits[0].path.ends_with("keep.txt"));
}

#[test]
fn a2_a_file_above_the_size_cap_is_skipped() {
    let dir = tempdir().expect("temp dir");
    file(&dir.path().join("big.txt"), "needle and a lot more text\n");

    let reply = find_in_roots_with(
        &[root_text(dir.path())],
        "needle",
        &cancelled(),
        200,
        4,
        4096,
    );

    assert!(reply.hits.is_empty());
    assert!(!reply.cancelled);
}

#[test]
fn sec3_a_directory_cap_bounds_both_walks_and_sets_truncated() {
    let dir = tempdir().expect("temp dir");
    file(&dir.path().join("keep.txt"), "needle\n");
    file(&dir.path().join("sub").join("other.txt"), "needle\n");
    let limits = WalkLimits {
        max_dirs: 1,
        max_entries_per_dir: 100,
        max_entries: 1_000,
    };

    let index = index_roots_with_limits(&[root_text(dir.path())], &cancelled(), 100, limits);
    assert!(index.truncated);
    assert!(index.files.iter().any(|f| f.path.ends_with("keep.txt")));

    let found = find_in_roots_with_limits(
        &[root_text(dir.path())],
        "needle",
        &cancelled(),
        200,
        1024,
        4096,
        limits,
    );
    assert!(found.truncated);
    assert!(found.hits.iter().any(|h| h.path.ends_with("keep.txt")));
}

#[test]
fn sec3_a_per_directory_entry_cap_bounds_both_walks_and_sets_truncated() {
    let dir = tempdir().expect("temp dir");
    for i in 0..5 {
        file(&dir.path().join(format!("{i}.txt")), "needle\n");
    }
    let limits = WalkLimits {
        max_dirs: 100,
        max_entries_per_dir: 2,
        max_entries: 1_000,
    };

    let index = index_roots_with_limits(&[root_text(dir.path())], &cancelled(), 100, limits);
    assert!(index.truncated);
    assert!(index.files.len() <= 2);

    let found = find_in_roots_with_limits(
        &[root_text(dir.path())],
        "needle",
        &cancelled(),
        200,
        1024,
        4096,
        limits,
    );
    assert!(found.truncated);
    assert!(found.hits.len() <= 2);
}

#[test]
fn r1_r2_a_directory_heavy_tree_is_bounded_by_the_total_entry_cap() {
    let dir = tempdir().expect("temp dir");
    // A wide tree with no single folder near the per-directory cap and more directories than the
    // directory budget, so only a total entry cap can keep the walk bounded (REV-4).
    for d in 0..20 {
        for f in 0..10 {
            file(
                &dir.path()
                    .join(format!("d{d:02}"))
                    .join(format!("f{f:02}.txt")),
                "needle\n",
            );
        }
    }
    let limits = WalkLimits {
        max_dirs: 1_000,
        max_entries_per_dir: 1_000,
        max_entries: 25,
    };

    let index = index_roots_with_limits(&[root_text(dir.path())], &cancelled(), 100, limits);
    assert!(
        index.truncated,
        "the total entry cap stops the walk and reports truncation"
    );
    assert!(
        index.files.len() <= 25,
        "no more than the total entry budget is read"
    );

    let found = find_in_roots_with_limits(
        &[root_text(dir.path())],
        "needle",
        &cancelled(),
        200,
        1024,
        4096,
        limits,
    );
    assert!(
        found.truncated,
        "the content search honours the same entry cap"
    );
}

#[test]
fn a4_a_cancelled_search_returns_nothing_and_reports_cancelled() {
    let dir = tempdir().expect("temp dir");
    file(&dir.path().join("a.txt"), "needle\n");
    let flag = AtomicBool::new(true);

    let reply = find_in_roots(&[root_text(dir.path())], "needle", &flag);

    assert!(reply.cancelled);
    assert!(reply.hits.is_empty());
}

/// Counts the bytes currently live on the heap so a test can prove that repeated searches release
/// what they allocate instead of growing without bound. Only allocations are counted; the default
/// `realloc`/`alloc_zeroed` route through them, so every heap byte is balanced.
struct CountingAllocator;

static LIVE_BYTES: AtomicIsize = AtomicIsize::new(0);

unsafe impl GlobalAlloc for CountingAllocator {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let ptr = System.alloc(layout);
        if !ptr.is_null() {
            LIVE_BYTES.fetch_add(layout.size() as isize, Ordering::Relaxed);
        }
        ptr
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        System.dealloc(ptr, layout);
        LIVE_BYTES.fetch_sub(layout.size() as isize, Ordering::Relaxed);
    }
}

#[global_allocator]
static GLOBAL: CountingAllocator = CountingAllocator;

fn live_bytes() -> isize {
    LIVE_BYTES.load(Ordering::Relaxed)
}

/// Build a workspace of `files` tiny text files, spread over `dirs` folders so no single folder hits
/// the walk's per-directory entry cap, plus a few large files that the content search must read.
fn large_workspace(root: &Path, files: usize, dirs: usize) {
    let per_dir = files / dirs;
    for d in 0..dirs {
        let dir = root.join(format!("d{d:03}"));
        fs::create_dir_all(&dir).expect("create fixture dir");
        for f in 0..per_dir {
            file(
                &dir.join(format!("f{f:05}.txt")),
                "needle alpha beta gamma\n",
            );
        }
    }
    let big_line = "needle alpha beta gamma\n";
    let big_text = big_line.repeat(1024 * 1024 / big_line.len());
    for name in ["big0.txt", "big1.txt", "big2.txt"] {
        file(&root.join(name), &big_text);
    }
}

#[test]
fn r1_r2_a_large_workspace_stays_responsive_and_releases_its_work() {
    let dir = tempdir().expect("temp dir");
    let roots = vec![root_text(dir.path())];
    let files = 50_000;
    large_workspace(dir.path(), files, 50);
    let now = Instant::now();
    let index = index_roots(&roots, &cancelled());
    let index_elapsed = now.elapsed();
    assert_eq!(
        index.files.len(),
        files + 3,
        "every fixture file is indexed"
    );
    assert!(
        index_elapsed < Duration::from_secs(3),
        "indexing {files} files must show results within 3s, took {index_elapsed:?}"
    );
    drop(index);

    let now = Instant::now();
    let found = find_in_roots(&roots, "needle", &cancelled());
    let find_elapsed = now.elapsed();
    assert_eq!(found.hits.len(), 200, "the first 200 matches are shown");
    assert!(found.truncated, "the match cap stops the search");
    assert!(
        find_elapsed < Duration::from_secs(3),
        "the first 200 matches must show within 3s, took {find_elapsed:?}"
    );
    drop(found);

    // Escape must be honoured within 200 ms while a search is still running. A term no file
    // contains makes the search read the whole tree, so it is reliably in flight when cancelled.
    let flag = Arc::new(AtomicBool::new(false));
    let worker_flag = Arc::clone(&flag);
    let worker_roots = roots.clone();
    let handle = std::thread::spawn(move || {
        find_in_roots(&worker_roots, "no-such-term-anywhere", worker_flag.as_ref())
    });
    std::thread::sleep(Duration::from_millis(50));
    let escape = Instant::now();
    flag.store(true, Ordering::Relaxed);
    let reply = handle.join().expect("search thread joins");
    let escape_elapsed = escape.elapsed();
    assert!(
        reply.cancelled,
        "the search was still running when cancelled"
    );
    assert!(
        escape_elapsed < Duration::from_millis(200),
        "Escape must be handled within 200ms, took {escape_elapsed:?}"
    );

    // Ten searches must not grow the heap without bound: warm up once, take the baseline, run ten,
    // drop every reply, and compare. Two MiB of slack absorbs unrelated test noise.
    drop(find_in_roots(&roots, "needle", &cancelled()));
    let before = live_bytes();
    for _ in 0..10 {
        drop(find_in_roots(&roots, "needle", &cancelled()));
    }
    let after = live_bytes();
    let growth = after - before;
    assert!(
        growth < 2 * 1024 * 1024,
        "live heap grew by {growth} bytes after ten searches"
    );
}

#[test]
fn r5_the_content_search_descends_every_subfolder_and_reuses_the_hidden_names() {
    let dir = tempdir().expect("temp dir");
    file(&dir.path().join("a").join("b").join("deep.txt"), "needle\n");
    // The hidden-folder names are skipped at every depth, case-insensitively as Windows is.
    for name in ["node_modules", ".GIT", "Target", "dist"] {
        file(
            &dir.path().join("a").join(name).join("noise.txt"),
            "needle\n",
        );
    }

    let reply = find_in_roots(&[root_text(dir.path())], "needle", &cancelled());

    assert_eq!(reply.hits.len(), 1, "only the deep text file is searched");
    assert!(reply.hits[0].path.ends_with("deep.txt"));
}

#[test]
fn r5_a_dot_file_that_is_not_a_hidden_name_is_kept() {
    let dir = tempdir().expect("temp dir");
    file(&dir.path().join(".env"), "needle\n");

    let index = index_roots(&[root_text(dir.path())], &cancelled());
    assert_eq!(
        index.files.len(),
        1,
        "a dot file is not one of HIDDEN_NAMES"
    );
    assert!(index.files[0].path.ends_with(".env"));

    let found = find_in_roots(&[root_text(dir.path())], "needle", &cancelled());
    assert_eq!(found.hits.len(), 1);
    assert!(found.hits[0].path.ends_with(".env"));
}

#[test]
fn r6_a_content_search_with_exactly_the_limit_is_not_truncated() {
    let dir = tempdir().expect("temp dir");
    file(&dir.path().join("many.txt"), "needle\nneedle\n");

    let reply = find_in_roots_with(
        &[root_text(dir.path())],
        "needle",
        &cancelled(),
        2,
        1024,
        4096,
    );

    assert_eq!(reply.hits.len(), 2);
    assert!(
        !reply.truncated,
        "exactly the match cap is a complete search and must show no note"
    );
}

#[test]
fn r6_a_content_search_with_one_more_than_the_limit_is_truncated_and_hides_the_extra() {
    let dir = tempdir().expect("temp dir");
    file(&dir.path().join("many.txt"), "needle\nneedle\nneedle\n");

    let reply = find_in_roots_with(
        &[root_text(dir.path())],
        "needle",
        &cancelled(),
        2,
        1024,
        4096,
    );

    assert_eq!(reply.hits.len(), 2, "the extra match is not listed");
    assert!(
        reply.truncated,
        "the extra match proves the list was cut short"
    );
}

#[test]
fn r6_a_content_search_stopped_by_the_byte_budget_is_truncated_with_fewer_matches() {
    let dir = tempdir().expect("temp dir");
    let text = format!("needle\n{}", "x".repeat(400));
    file(&dir.path().join("long.txt"), &text);

    let reply = find_in_roots_with(
        &[root_text(dir.path())],
        "needle",
        &cancelled(),
        200,
        4096,
        64,
    );

    assert_eq!(
        reply.hits.len(),
        1,
        "the match found before the budget stop is kept"
    );
    assert!(
        reply.truncated,
        "a byte budget that cuts the last file short still limits the results"
    );
}

#[test]
fn r6_a_quick_open_index_at_exactly_its_cap_is_not_truncated() {
    let dir = tempdir().expect("temp dir");
    for i in 0..2 {
        file(&dir.path().join(format!("{i}.txt")), "x");
    }

    let reply = index_roots_with(&[root_text(dir.path())], &cancelled(), 2);

    assert_eq!(reply.files.len(), 2);
    assert!(!reply.truncated, "exactly the cap is complete");
}

#[test]
fn r6_a_quick_open_index_one_past_its_cap_is_truncated() {
    let dir = tempdir().expect("temp dir");
    for i in 0..3 {
        file(&dir.path().join(format!("{i}.txt")), "x");
    }

    let reply = index_roots_with(&[root_text(dir.path())], &cancelled(), 2);

    assert_eq!(reply.files.len(), 2, "the extra file is not listed");
    assert!(
        reply.truncated,
        "the extra file proves the index was cut short"
    );
}

#[test]
fn a2_the_content_term_is_trimmed_before_matching() {
    let dir = tempdir().expect("temp dir");
    file(&dir.path().join("a.txt"), "needle\n");

    let padded = find_in_roots(&[root_text(dir.path())], "  needle  ", &cancelled());
    let plain = find_in_roots(&[root_text(dir.path())], "needle", &cancelled());

    assert_eq!(padded.hits, plain.hits);
    assert_eq!(padded.hits.len(), 1);
}

#[test]
fn a2_a_whitespace_only_term_starts_no_walk() {
    let dir = tempdir().expect("temp dir");
    file(&dir.path().join("a.txt"), "needle\n");

    for term in [" ", "\t", "\n", " \t\n "] {
        let reply = find_in_roots(&[root_text(dir.path())], term, &cancelled());
        assert!(reply.hits.is_empty());
        assert!(!reply.truncated);
        assert!(!reply.cancelled);
    }
}

#[test]
fn r7_the_content_match_is_literal_not_a_regular_expression() {
    let dir = tempdir().expect("temp dir");
    file(&dir.path().join("a.txt"), "a.c\nabc\n(a)*\n");

    // A dot matches one literal dot, not any character.
    let dot = find_in_roots(&[root_text(dir.path())], ".", &cancelled());
    assert_eq!(dot.hits.iter().map(|h| h.line).collect::<Vec<_>>(), vec![1]);

    // Parentheses and a star are plain text too.
    let parens = find_in_roots(&[root_text(dir.path())], "(a)*", &cancelled());
    assert_eq!(
        parens.hits.iter().map(|h| h.line).collect::<Vec<_>>(),
        vec![3]
    );
}

#[test]
fn r7_a_very_long_query_is_treated_as_plain_text() {
    let dir = tempdir().expect("temp dir");
    file(&dir.path().join("a.txt"), "needle\n");

    let query = "z".repeat(100_000);
    let reply = find_in_roots(&[root_text(dir.path())], &query, &cancelled());

    assert!(reply.hits.is_empty());
    assert!(!reply.truncated);
}

#[test]
fn r7_a_very_long_term_is_bounded_and_does_not_scan_every_line() {
    let dir = tempdir().expect("temp dir");
    // A multi-line fixture: an uncapped term would be lowercased and re-matched against every one
    // of these lines, so an unbounded implementation shows up as slow work here.
    let mut body = String::new();
    for i in 0..50_000 {
        body.push_str("needle ");
        body.push_str(&i.to_string());
        body.push('\n');
    }
    file(&dir.path().join("a.txt"), &body);

    // A megabyte term is over the core's fixed cap, so it is refused before any lowercasing or
    // per-line comparison instead of being multiplied across the whole file (SEC-1, R7).
    let query = "z".repeat(1_000_000);
    let start = Instant::now();
    let reply = find_in_roots(&[root_text(dir.path())], &query, &cancelled());
    let elapsed = start.elapsed();

    assert!(reply.hits.is_empty());
    assert!(!reply.truncated);
    assert!(!reply.cancelled);
    assert!(
        elapsed < Duration::from_secs(2),
        "bounded term took {elapsed:?}"
    );
}
