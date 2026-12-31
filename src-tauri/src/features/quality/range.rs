//! Resolve "uncommitted changes" or "changed since a commit" to the list of files to check (R1, A4).
//!
//! Only text files that exist in the working tree are listed. Binary files are skipped and named.
//! New untracked files are included, exactly as the commit-message diff builder includes them.

use crate::features::hakiri::diff::{probe, Snapshot};
use crate::git::FileChange;
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::Path;

/// What the tab tells the user is included in a check.
pub const INCLUDED: &str =
    "Staged, unstaged and new (untracked) text files. Deleted and binary files are skipped.";
/// Most files listed for one check, so a huge change stays bounded.
pub const MAX_RANGE_FILES: usize = 5_000;
const MAX_TRACKED_SCAN: usize = 200_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Mode {
    Uncommitted,
    Since(String),
    /// Every tracked text file, whole (see [`super::baseline`]).
    Baseline,
}

impl Mode {
    /// Read the window's mode words: `uncommitted`, `baseline`, or `since` with a commit.
    pub fn parse(mode: &str, commit: Option<&str>) -> Result<Mode, String> {
        match mode {
            "uncommitted" => Ok(Mode::Uncommitted),
            "baseline" => Ok(Mode::Baseline),
            "since" => {
                let commit = commit.map(str::trim).unwrap_or("");
                if commit.is_empty() {
                    return Err("Pick the commit to check since.".into());
                }
                let valid = commit.len() <= 100
                    && !commit.starts_with('-')
                    && commit
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '/' | '-'));
                if !valid {
                    return Err("That is not a commit id or branch name.".into());
                }
                Ok(Mode::Since(commit.to_string()))
            }
            _ => Err("Choose uncommitted changes or changes since a commit.".into()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Range {
    pub files: Vec<String>,
    pub skipped_binary: Vec<String>,
    /// Old path of each renamed file, by its new path, so only its changed lines are diffed.
    pub renamed_from: HashMap<String, String>,
    /// More files changed than [`MAX_RANGE_FILES`]; the rest were left out.
    pub capped: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Resolved {
    NotGit,
    NoCode,
    Nothing,
    BadCommit(String),
    Files(Range),
}

const MANIFESTS: [&str; 14] = [
    "package.json",
    "cargo.toml",
    "pyproject.toml",
    "requirements.txt",
    "go.mod",
    "pom.xml",
    "build.gradle",
    "composer.json",
    "gemfile",
    "pubspec.yaml",
    "mix.exs",
    "cmakelists.txt",
    "deno.json",
    "setup.py",
];
const SOURCE_EXTENSIONS: [&str; 30] = [
    "rs", "ts", "tsx", "js", "jsx", "mjs", "py", "go", "java", "kt", "cs", "cpp", "cc", "c", "h",
    "hpp", "rb", "php", "swift", "vue", "svelte", "scala", "dart", "lua", "ps1", "sh", "sql", "ex",
    "zig", "csproj",
];

/// Whether `file` (a bare file name) is a known manifest, in any case.
pub fn is_manifest(file: &str) -> bool {
    MANIFESTS.contains(&file.to_ascii_lowercase().as_str())
}

/// Whether `name` (a repository-relative path) is a manifest or a source file.
pub fn is_code_name(name: &str) -> bool {
    let file = name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(name)
        .to_ascii_lowercase();
    if is_manifest(&file) || file.ends_with(".sln") {
        return true;
    }
    file.rsplit_once('.')
        .is_some_and(|(_, ext)| SOURCE_EXTENSIONS.contains(&ext))
}

/// The tracked file names of the repository at `top`, bounded.
pub fn tracked_files(top: &Path) -> Result<Vec<String>, String> {
    let Some(text) = probe(top, &["ls-files", "-z"])? else {
        return Ok(Vec::new());
    };
    Ok(text
        .split('\0')
        .filter(|name| !name.is_empty())
        .take(MAX_TRACKED_SCAN)
        .map(str::to_string)
        .collect())
}

/// A workspace holds code when a known manifest or source extension is among its tracked or new
/// files (A4).
pub fn holds_code(top: &Path, changes: &[FileChange]) -> Result<bool, String> {
    if changes.iter().any(|change| is_code_name(&change.path)) {
        return Ok(true);
    }
    Ok(tracked_files(top)?.iter().any(|name| is_code_name(name)))
}

/// What `git diff --numstat` reports against a base.
#[derive(Default)]
struct Tracked {
    binary: HashSet<String>,
    paths: Vec<String>,
    renamed_from: HashMap<String, String>,
}

/// The changed tracked paths, which of them are binary, and which were renamed.
fn tracked_changes(top: &Path, base_args: &[&str]) -> Result<Tracked, String> {
    let mut args: Vec<&str> = vec!["diff", "--numstat", "-z", "--find-renames"];
    args.extend_from_slice(base_args);
    let Some(text) = probe(top, &args)? else {
        return Err("git could not list the changed files.".into());
    };
    let mut tracked = Tracked::default();
    let mut records = text.split('\0');
    while let Some(record) = records.next() {
        let mut parts = record.splitn(3, '\t');
        let (Some(added), Some(_), Some(path)) = (parts.next(), parts.next(), parts.next()) else {
            continue;
        };
        // A rename leaves the path empty and puts the old and new paths in the next two records.
        let path = if path.is_empty() {
            let (Some(old), Some(new)) = (records.next(), records.next()) else {
                break;
            };
            tracked
                .renamed_from
                .insert(new.to_string(), old.to_string());
            new
        } else {
            path
        };
        if added == "-" {
            tracked.binary.insert(path.to_string());
        }
        tracked.paths.push(path.to_string());
    }
    Ok(tracked)
}

pub(super) fn looks_binary(top: &Path, rel: &str) -> bool {
    let full = top.join(rel);
    let Ok(meta) = std::fs::symlink_metadata(&full) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    let Ok(file) = std::fs::File::open(&full) else {
        return false;
    };
    let mut head = Vec::new();
    let _ = file.take(8000).read_to_end(&mut head);
    head.contains(&0)
}

/// Resolve the changed files for `mode` in the repository containing `root`.
pub fn resolve(root: &Path, mode: &Mode) -> Result<Resolved, String> {
    let Some(snapshot) = Snapshot::capture(root)? else {
        return Ok(Resolved::NotGit);
    };
    resolve_snapshot(&snapshot, mode)
}

pub fn resolve_snapshot(snapshot: &Snapshot, mode: &Mode) -> Result<Resolved, String> {
    let top = Path::new(&snapshot.info.toplevel);
    if !holds_code(top, &snapshot.changes)? {
        return Ok(Resolved::NoCode);
    }
    let mut candidates: Vec<String> = Vec::new();
    let tracked: Tracked;
    let untracked: Vec<&FileChange> = snapshot
        .changes
        .iter()
        .filter(|change| change.status == "?")
        .collect();
    match mode {
        Mode::Baseline => return super::baseline::list(top),
        Mode::Uncommitted => {
            let base: &[&str] = if snapshot.info.head.is_some() {
                &["HEAD"]
            } else {
                &["--cached"]
            };
            tracked = tracked_changes(top, base)?;
            candidates.extend(
                snapshot
                    .changes
                    .iter()
                    .filter(|change| change.status != "?" && change.status != "D")
                    .map(|change| change.path.clone()),
            );
        }
        Mode::Since(commit) => {
            let spec = format!("{commit}^{{commit}}");
            if probe(top, &["rev-parse", "--verify", "--quiet", &spec])?.is_none() {
                return Ok(Resolved::BadCommit(format!(
                    "The commit \"{commit}\" was not found in this repository."
                )));
            }
            tracked = tracked_changes(top, &[commit.as_str()])?;
            candidates.extend(tracked.paths.iter().cloned());
        }
    }
    candidates.extend(untracked.iter().map(|change| change.path.clone()));

    let new_files: HashSet<String> = untracked.iter().map(|change| change.path.clone()).collect();
    let mut seen: HashSet<String> = HashSet::new();
    let mut range = Range {
        renamed_from: tracked.renamed_from,
        ..Range::default()
    };
    for path in candidates {
        if !seen.insert(path.replace('\\', "/").to_ascii_lowercase()) {
            continue;
        }
        let full = top.join(&path);
        if std::fs::symlink_metadata(&full).is_err() {
            continue; // deleted in the working tree: nothing to judge
        }
        let is_new = new_files.contains(&path);
        if tracked.binary.contains(&path) || (is_new && looks_binary(top, &path)) {
            range.skipped_binary.push(path);
            continue;
        }
        if range.files.len() >= MAX_RANGE_FILES {
            range.capped = true;
            break;
        }
        range.files.push(path);
    }
    if range.files.is_empty() {
        return Ok(Resolved::Nothing);
    }
    Ok(Resolved::Files(range))
}
