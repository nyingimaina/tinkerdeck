//! The whole-project baseline: every tracked text file a person wrote, read a file at a time and
//! never past a bound.

use super::range::{self, Range, Resolved, MAX_RANGE_FILES};
use crate::features::hakiri::diff::read_head_inside;
use crate::features::hakiri::parts::Part;
use crate::features::hakiri::take_chars;
use std::fmt::Write as _;
use std::path::Path;

/// Folders that hold dependencies or generated output.
const SKIPPED_FOLDERS: [&str; 14] = [
    "node_modules",
    "vendor",
    "third_party",
    "dist",
    "build",
    "out",
    "target",
    "bin",
    "obj",
    ".next",
    "coverage",
    "generated",
    "__generated__",
    ".dart_tool",
];
const LOCKFILES: [&str; 4] = [
    "package-lock.json",
    "pnpm-lock.yaml",
    "packages.lock.json",
    "go.sum",
];
const GENERATED_SUFFIXES: [&str; 8] = [
    ".min.js",
    ".min.css",
    ".map",
    ".g.dart",
    ".freezed.dart",
    ".designer.cs",
    ".pb.go",
    ".lock",
];

/// Whether `path` (repository-relative) is a lockfile, generated or third-party.
pub fn skipped(path: &str) -> bool {
    let lower = path.to_ascii_lowercase().replace('\\', "/");
    let (folders, file) = lower.rsplit_once('/').unwrap_or(("", &lower));
    folders
        .split('/')
        .any(|folder| SKIPPED_FOLDERS.contains(&folder))
        || LOCKFILES.contains(&file)
        || file.contains(".generated.")
        || GENERATED_SUFFIXES
            .iter()
            .any(|suffix| file.ends_with(suffix))
}

/// The files a baseline judges, at most [`MAX_RANGE_FILES`] of them.
pub fn list(top: &Path) -> Result<Resolved, String> {
    let mut range = Range::default();
    for path in range::tracked_files(top)? {
        // Only regular files: a submodule is a tracked folder, and links are never followed.
        if skipped(&path)
            || !std::fs::symlink_metadata(top.join(&path)).is_ok_and(|meta| meta.is_file())
        {
            continue;
        }
        if range::looks_binary(top, &path) {
            range.skipped_binary.push(path);
        } else if range.files.len() >= MAX_RANGE_FILES {
            range.capped = true;
            break;
        } else {
            range.files.push(path);
        }
    }
    Ok(if range.files.is_empty() {
        Resolved::Nothing
    } else {
        Resolved::Files(range)
    })
}

/// One whole file with numbered lines, cut to `budget` characters. `None` when there is nothing to
/// send: an empty file, or a link that leads out of the repository. The `diff --git` header is what
/// the secret screen names a hit by.
pub fn part(canonical_top: &Path, top: &Path, rel: &str, budget: usize) -> Option<Part> {
    // A character is at most four bytes, so this is always enough to fill the budget.
    let limit = budget.saturating_mul(4);
    let part = |text, cut| Part {
        paths: vec![rel.to_string()],
        text,
        cut,
    };
    let bytes = match read_head_inside(canonical_top, &top.join(rel), limit as u64 + 1) {
        Ok(Some(bytes)) => bytes,
        Ok(None) => return None,
        // A locked file must not end the whole check; it is named as not fully checked.
        Err(_) => return Some(part(String::new(), true)),
    };
    if bytes.is_empty() {
        return None;
    }
    let mut cut = bytes.len() > limit;
    let mut text = format!("diff --git a/{rel} b/{rel}\n");
    for (index, line) in String::from_utf8_lossy(&bytes).lines().enumerate() {
        let _ = writeln!(text, "{}: {line}", index + 1);
        if text.len() > limit {
            cut = true;
            break;
        }
    }
    cut |= take_chars(&mut text, budget);
    Some(part(text, cut))
}
