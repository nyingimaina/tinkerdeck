//! A bounded recursive workspace walk (R1, R2, A1, A2, A4).
//!
//! One iterative walk feeds both the quick-file index and the content search. It always skips the
//! existing [`super::hidden`] names at every depth, never follows a link or junction, ignores an
//! unreadable folder or file, and checks a cancellation flag between every directory entry, every
//! file and every line so a closed surface leaves no work running.
//!
//! Both replies are bounded: the file index stops at [`MAX_INDEX_FILES`] and the content search
//! stops at [`MAX_MATCHES`], [`MAX_TOTAL_BYTES`] or the per-file cap. Every walk is also bounded by
//! [`WalkLimits`]: its directory, per-directory and total-entry budgets stop a wide, deep or
//! directory-heavy tree before it can buffer an unbounded stack. Snippets are shortened here,
//! so the window never receives the whole matching line.

use super::{hidden, MAX_SCANNED};
use serde::Serialize;
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

/// How many files the quick-file index keeps before it stops and says it was truncated.
pub const MAX_INDEX_FILES: usize = 100_000;
/// How many matching lines a content search returns before it stops.
pub const MAX_MATCHES: usize = 200;
/// The largest file a content search reads; bigger files are skipped without failing the search.
pub const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
/// The most file text a single content search reads across every file.
pub const MAX_TOTAL_BYTES: u64 = 64 * 1024 * 1024;
/// The longest snippet returned, including any ellipses.
pub const SNIPPET_CHARS: usize = 160;
/// How much of a file is sniffed for a NUL byte before it is treated as binary.
pub const BINARY_SNIFF_BYTES: usize = 8 * 1024;
/// The longest content-search term the core will scan. A longer term is refused before it is
/// lowercased or compared, so an arbitrarily large query cannot force work that grows with the term
/// length times the text budget, nor allocate its whole lowercased copy (SEC-1, R7).
pub const MAX_TERM_BYTES: usize = 512;

/// One indexed file, attributed to the workspace root the walk started from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileHit {
    pub root: String,
    pub path: String,
}

/// The quick-file index for one request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FilesReply {
    pub files: Vec<FileHit>,
    /// True when the index cap stopped the walk before it saw every file.
    pub truncated: bool,
    /// Roots that could not be read at all.
    pub unreadable: Vec<String>,
    /// True when the request was cancelled while it ran.
    pub cancelled: bool,
}

/// One matching line, with the source workspace and a shortened snippet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FindHit {
    pub root: String,
    pub path: String,
    /// One-based line number.
    pub line: usize,
    pub snippet: String,
}

/// The content-search reply for one request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FindReply {
    pub hits: Vec<FindHit>,
    /// True when a match or byte cap stopped the search before it had seen every file.
    pub truncated: bool,
    /// Roots that could not be read at all.
    pub unreadable: Vec<String>,
    /// True when the request was cancelled while it ran.
    pub cancelled: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum WalkStop {
    Done,
    Limit,
    Cancelled,
}

/// The walk's own bounds, so a very wide or mostly-directory tree cannot run unbounded (SEC-3).
///
/// `max_dirs` bounds how many directories one reply may enter and how many may sit on the pending
/// stack at once, `max_entries_per_dir` bounds how many entries are read from any single directory
/// (mirroring the one-level lister's [`MAX_SCANNED`]), and `max_entries` bounds how many entries the
/// whole reply may read across every directory. The defaults are the production bounds; tests use
/// smaller values.
#[derive(Debug, Clone, Copy)]
pub struct WalkLimits {
    pub max_dirs: usize,
    pub max_entries_per_dir: usize,
    pub max_entries: usize,
}

impl Default for WalkLimits {
    fn default() -> Self {
        Self {
            max_dirs: 100_000,
            max_entries_per_dir: MAX_SCANNED,
            max_entries: 1_000_000,
        }
    }
}

/// A directory entry that is a link or junction/reparse point is never followed, so a looping link
/// cannot make the walk recurse forever (A1). File type already rules out ordinary links; this
/// catches a Windows junction, which is a directory reparse point.
#[cfg(windows)]
fn is_junction(path: &Path) -> bool {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    fs::symlink_metadata(path)
        .map(|m| m.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0)
        .unwrap_or(true)
}

#[cfg(not(windows))]
fn is_junction(_path: &Path) -> bool {
    false
}

/// Walk one root iteratively. `visit` is called for every file; returning `false` stops the whole
/// walk. An unreadable root is recorded once in `unreadable` instead of failing the request.
///
/// `dirs_left` is the remaining directory budget for the whole reply (shared across roots), and
/// the per-directory entry cap stops a single huge folder the way the one-level lister does.
/// `entries_left` is the remaining entry budget for the whole reply (also shared across roots), so
/// a directory-heavy tree cannot read or buffer an unbounded number of entries either.
fn walk_root(
    root: &Path,
    cancelled: &AtomicBool,
    unreadable: &mut Vec<String>,
    limits: WalkLimits,
    dirs_left: &mut usize,
    entries_left: &mut usize,
    mut visit: impl FnMut(&Path) -> bool,
) -> WalkStop {
    let mut stack: Vec<PathBuf> = vec![root.to_path_buf()];
    let mut first = true;
    while let Some(dir) = stack.pop() {
        if cancelled.load(Ordering::Relaxed) {
            return WalkStop::Cancelled;
        }
        if *dirs_left == 0 {
            return WalkStop::Limit;
        }
        *dirs_left -= 1;
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(_) => {
                if first {
                    unreadable.push(root.to_string_lossy().to_string());
                    first = false;
                }
                continue;
            }
        };
        first = false;
        for (scanned, entry) in entries.enumerate() {
            if cancelled.load(Ordering::Relaxed) {
                return WalkStop::Cancelled;
            }
            if scanned >= limits.max_entries_per_dir {
                return WalkStop::Limit;
            }
            if *entries_left == 0 {
                return WalkStop::Limit;
            }
            *entries_left -= 1;
            let Ok(entry) = entry else { continue };
            let name = entry.file_name().to_string_lossy().to_string();
            if hidden(&name) {
                continue;
            }
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            if file_type.is_symlink() {
                continue;
            }
            if file_type.is_dir() {
                if is_junction(&entry.path()) {
                    continue;
                }
                // Never let the pending stack exceed the directory budget, so a deep, wide tree
                // cannot grow it without bound before any directory cap is reached (REV-4).
                if stack.len() >= limits.max_dirs {
                    return WalkStop::Limit;
                }
                stack.push(entry.path());
            } else if file_type.is_file() && !visit(&entry.path()) {
                return WalkStop::Limit;
            }
        }
    }
    WalkStop::Done
}

/// A case-folded, `.`-free key for comparing two absolute paths.
fn path_key(path: &Path) -> String {
    let mut key = PathBuf::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                key.pop();
            }
            other => key.push(other.as_os_str()),
        }
    }
    key.to_string_lossy().to_lowercase()
}

/// A filesystem root such as `C:\` or `\\server\share`, which is never a workspace.
fn is_filesystem_root(path: &Path) -> bool {
    !path
        .components()
        .any(|component| matches!(component, Component::Normal(_)))
}

/// Check that every requested root is exactly one of the registered workspace roots (SEC-1).
///
/// The window may only ask the walk to read the user's registered workspaces. Relative paths,
/// `..` traversal and filesystem roots are rejected outright, and an absolute path must match a
/// configured root either literally (so a missing workspace is still reported as unreadable
/// instead of refused) or after canonicalisation (so case, `.` segments and links still match).
pub fn validate_roots(requested: &[String], allowed: &[String]) -> Result<(), String> {
    let denied = || "That folder is not one of your workspaces.".to_string();
    let allowed_keys: Vec<String> = allowed
        .iter()
        .map(|root| path_key(Path::new(root)))
        .collect();
    let allowed_canonical: Vec<String> = allowed
        .iter()
        .filter_map(|root| fs::canonicalize(root).ok())
        .map(|path| path_key(&path))
        .collect();
    for root in requested {
        let path = Path::new(root);
        if root.trim().is_empty()
            || !path.is_absolute()
            || is_filesystem_root(path)
            || path
                .components()
                .any(|component| matches!(component, Component::ParentDir))
        {
            return Err(denied());
        }
        let key = path_key(path);
        if allowed_keys.contains(&key) {
            continue;
        }
        let canonical = fs::canonicalize(path).map(|path| path_key(&path));
        if canonical
            .as_ref()
            .is_ok_and(|canonical| allowed_canonical.contains(canonical))
        {
            continue;
        }
        return Err(denied());
    }
    Ok(())
}

fn to_paths(roots: &[String]) -> Vec<PathBuf> {
    roots.iter().map(PathBuf::from).collect()
}

/// Build the bounded quick-file index for every root, current first.
pub fn index_roots(roots: &[String], cancelled: &AtomicBool) -> FilesReply {
    index_roots_with(roots, cancelled, MAX_INDEX_FILES)
}

/// The same index with an explicit cap, so the bound can be tested without a 100,000-file fixture.
pub fn index_roots_with(roots: &[String], cancelled: &AtomicBool, limit: usize) -> FilesReply {
    index_roots_with_limits(roots, cancelled, limit, WalkLimits::default())
}

/// The same index with explicit file and walk limits, so the directory bounds can be tested
/// without a huge fixture (SEC-3).
pub fn index_roots_with_limits(
    roots: &[String],
    cancelled: &AtomicBool,
    limit: usize,
    limits: WalkLimits,
) -> FilesReply {
    let paths = to_paths(roots);
    // Collect one file past the cap so exactly `limit` files can be proven complete (A1); the
    // extra file is dropped before the reply leaves, so the window never sees a 201st row.
    let target = limit.saturating_add(1);
    let mut files: Vec<FileHit> = Vec::new();
    let mut unreadable: Vec<String> = Vec::new();
    let mut truncated = false;
    let mut dirs_left = limits.max_dirs;
    let mut entries_left = limits.max_entries;
    for root in &paths {
        let shown = root.to_string_lossy().to_string();
        let stop = walk_root(
            root,
            cancelled,
            &mut unreadable,
            limits,
            &mut dirs_left,
            &mut entries_left,
            |path| {
                files.push(FileHit {
                    root: shown.clone(),
                    path: path.to_string_lossy().to_string(),
                });
                files.len() < target
            },
        );
        match stop {
            WalkStop::Cancelled => {
                if files.len() > limit {
                    files.truncate(limit);
                }
                return FilesReply {
                    files,
                    truncated,
                    unreadable,
                    cancelled: true,
                };
            }
            WalkStop::Limit => {
                truncated = true;
                break;
            }
            WalkStop::Done => {}
        }
    }
    if files.len() > limit {
        truncated = true;
        files.truncate(limit);
    }
    FilesReply {
        files,
        truncated,
        unreadable,
        cancelled: false,
    }
}

/// The shortened snippet for a matching line: at most [`SNIPPET_CHARS`] characters centred on the
/// match, with ellipses when the line was cut. Returns `None` when the line does not match.
fn snippet_for(line: &str, needle_lower: &str) -> Option<String> {
    let lower = line.to_lowercase();
    let byte_index = lower.find(needle_lower)?;
    let match_char = lower[..byte_index].chars().count();
    let chars: Vec<char> = line.chars().collect();
    if chars.len() <= SNIPPET_CHARS {
        return Some(line.trim().to_string());
    }
    let window = SNIPPET_CHARS.saturating_sub(2);
    let mut start = match_char.saturating_sub(window / 2);
    let end = (start + window).min(chars.len());
    start = end.saturating_sub(window);
    let mut out = String::new();
    if start > 0 {
        out.push('…');
    }
    out.extend(chars[start..end].iter());
    if end < chars.len() {
        out.push('…');
    }
    Some(out)
}

enum FileStop {
    Done,
    Limit,
    Cancelled,
}

/// The bounds one content search runs under.
#[derive(Clone, Copy)]
struct Caps {
    matches: usize,
    file_bytes: u64,
    total_bytes: u64,
}

/// Read and search one file. A file that is too big, unreadable or binary is skipped without
/// failing the rest of the search (A2).
fn search_file(
    path: &Path,
    needle_lower: &str,
    root: &str,
    hits: &mut Vec<FindHit>,
    cancelled: &AtomicBool,
    total_bytes: &mut u64,
    caps: Caps,
) -> FileStop {
    if *total_bytes >= caps.total_bytes {
        return FileStop::Limit;
    }
    let Ok(meta) = fs::metadata(path) else {
        return FileStop::Done;
    };
    if !meta.is_file() || meta.len() > caps.file_bytes {
        return FileStop::Done;
    }
    let Ok(mut file) = fs::File::open(path) else {
        return FileStop::Done;
    };
    let remaining = (caps.total_bytes - *total_bytes).min(caps.file_bytes);
    // Sniff only the first window for a NUL byte, so a binary file is skipped without reading or
    // charging its whole contents against the text-search budget (A2, USR-003).
    let sniff_cap = remaining.min(BINARY_SNIFF_BYTES as u64);
    let mut buf = Vec::new();
    {
        let mut sniff = file.by_ref().take(sniff_cap);
        if sniff.read_to_end(&mut buf).is_err() {
            return FileStop::Done;
        }
    }
    if buf.contains(&0u8) {
        return FileStop::Done;
    }
    // It is text: read the rest under the same per-file and total caps.
    let rest = remaining - buf.len() as u64;
    if rest > 0 && file.take(rest).read_to_end(&mut buf).is_err() {
        return FileStop::Done;
    }
    *total_bytes += buf.len() as u64;
    // A file that reached reading is no larger than the per-file cap, so fewer bytes than its real
    // size means the total text budget cut it short: the search must say it was limited even when
    // this was the last file and fewer than the match cap were found (A1).
    let cut_short = (buf.len() as u64) < meta.len();
    let text = String::from_utf8_lossy(&buf);
    for (index, raw) in text.split('\n').enumerate() {
        if cancelled.load(Ordering::Relaxed) {
            return FileStop::Cancelled;
        }
        let line = raw.strip_suffix('\r').unwrap_or(raw);
        if let Some(snippet) = snippet_for(line, needle_lower) {
            hits.push(FindHit {
                root: root.to_string(),
                path: path.to_string_lossy().to_string(),
                line: index + 1,
                snippet,
            });
            if hits.len() >= caps.matches {
                return FileStop::Limit;
            }
        }
    }
    if cut_short {
        return FileStop::Limit;
    }
    FileStop::Done
}

/// Search the text of every file under every root. A blank or whitespace-only term starts no walk.
pub fn find_in_roots(roots: &[String], term: &str, cancelled: &AtomicBool) -> FindReply {
    find_in_roots_with(
        roots,
        term,
        cancelled,
        MAX_MATCHES,
        MAX_FILE_BYTES,
        MAX_TOTAL_BYTES,
    )
}

/// The same search with explicit caps, so the bounds can be tested with small fixtures.
pub fn find_in_roots_with(
    roots: &[String],
    term: &str,
    cancelled: &AtomicBool,
    max_matches: usize,
    max_file_bytes: u64,
    max_total_bytes: u64,
) -> FindReply {
    find_in_roots_with_limits(
        roots,
        term,
        cancelled,
        max_matches,
        max_file_bytes,
        max_total_bytes,
        WalkLimits::default(),
    )
}

/// The same search with explicit walk limits too, so the directory bounds can be tested without a
/// huge fixture (SEC-3).
pub fn find_in_roots_with_limits(
    roots: &[String],
    term: &str,
    cancelled: &AtomicBool,
    max_matches: usize,
    max_file_bytes: u64,
    max_total_bytes: u64,
    limits: WalkLimits,
) -> FindReply {
    let trimmed = term.trim();
    if trimmed.is_empty() {
        return FindReply {
            hits: Vec::new(),
            truncated: false,
            unreadable: Vec::new(),
            cancelled: false,
        };
    }
    // Refuse an oversized term before lowercasing or scanning. Without this the per-line comparison
    // cost and the lowercased allocation would grow with an arbitrary query length (SEC-1, R7).
    if trimmed.len() > MAX_TERM_BYTES {
        return FindReply {
            hits: Vec::new(),
            truncated: false,
            unreadable: Vec::new(),
            cancelled: false,
        };
    }
    // Trim the term in the core too, so leading or trailing spaces never change a match (A2).
    let needle_lower = trimmed.to_lowercase();
    let paths = to_paths(roots);
    let mut hits: Vec<FindHit> = Vec::new();
    let mut unreadable: Vec<String> = Vec::new();
    let mut truncated = false;
    let mut total_bytes: u64 = 0;
    let mut dirs_left = limits.max_dirs;
    let mut entries_left = limits.max_entries;
    // Collect one matching line past the cap so exactly `max_matches` can be proven complete (A1);
    // the extra line is dropped before the reply leaves, so the window never sees a 201st hit.
    let target_matches = max_matches.saturating_add(1);
    let caps = Caps {
        matches: target_matches,
        file_bytes: max_file_bytes,
        total_bytes: max_total_bytes,
    };
    for root in &paths {
        let shown = root.to_string_lossy().to_string();
        let mut stop: Option<WalkStop> = None;
        let walk = walk_root(
            root,
            cancelled,
            &mut unreadable,
            limits,
            &mut dirs_left,
            &mut entries_left,
            |path| match search_file(
                path,
                &needle_lower,
                &shown,
                &mut hits,
                cancelled,
                &mut total_bytes,
                caps,
            ) {
                FileStop::Done => true,
                FileStop::Limit => {
                    stop = Some(WalkStop::Limit);
                    false
                }
                FileStop::Cancelled => {
                    stop = Some(WalkStop::Cancelled);
                    false
                }
            },
        );
        match stop.unwrap_or(walk) {
            WalkStop::Cancelled => {
                if hits.len() > max_matches {
                    hits.truncate(max_matches);
                }
                return FindReply {
                    hits,
                    truncated,
                    unreadable,
                    cancelled: true,
                };
            }
            WalkStop::Limit => {
                truncated = true;
                break;
            }
            WalkStop::Done => {}
        }
    }
    if hits.len() > max_matches {
        truncated = true;
        hits.truncate(max_matches);
    }
    FindReply {
        hits,
        truncated,
        unreadable,
        cancelled: false,
    }
}
