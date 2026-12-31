//! Build the diff for the selected changed paths itself (R5, R1, A2).
//!
//! The sidecar is not expected to read the repository, so everything the model is to see is put in
//! the prompt here. Only paths the core itself confirms as changed are read; tracked paths are
//! diffed against `HEAD` and selected untracked (`?`) files are turned into synthetic new-file
//! diffs. The result is bounded well below Hakiri's 200,000-character prompt cap, and binary
//! content is noted rather than sent as raw bytes.

use crate::features::hakiri::take_chars;
use crate::git::{self, FileChange};
use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;
use std::io::Read;
use std::os::windows::fs::MetadataExt;
use std::os::windows::process::CommandExt;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const GIT_TIMEOUT: Duration = Duration::from_secs(30);
/// Characters of diff handed to the prompt composer. The composer still hard-caps at 200,000.
pub const MAX_DIFF_CHARS: usize = 190_000;
/// Bytes read from git before it is stopped, so a multi-byte diff cannot exceed the char budget.
const MAX_DIFF_BYTES: usize = 200_000;
/// Per untracked file read cap; a bigger file is cut and marked.
const MAX_UNTRACKED_FILE_BYTES: usize = 64 * 1024;
/// Upper bound on a single generation's selection, so a window-supplied list cannot make Generate
/// do work far beyond the number of changed files (USR-003).
const MAX_SELECTED_PATHS: usize = 10_000;

/// A built, bounded diff and the changed paths it actually covers.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Diff {
    pub text: String,
    pub truncated: bool,
    pub paths: Vec<String>,
}

/// The repository info and current change list, derived once and passed down.
///
/// A single Generate click used to re-run `git status` in the command, the generation orchestration
/// and the diff builder. Capturing this at the entry point and threading it through means the whole
/// action reads the whole worktree once, never a fresh scan per layer (USR-003, PERF-001).
pub struct Snapshot {
    pub info: git::RepoInfo,
    pub changes: Vec<FileChange>,
}

impl Snapshot {
    /// Read the repository info and change list once. `None` when `root` is not a repository.
    ///
    /// The change list comes from one `git status` over the worktree. The repository root and
    /// whether `HEAD` exists are cheap `rev-parse` probes rather than a second whole-worktree
    /// status scan (`git::repo_info` and `git::changes` each run their own status), so a Generate
    /// click does one O(working-tree) scan where it used to do one per layer (USR-003, PERF-001).
    pub fn capture(root: &Path) -> Result<Option<Snapshot>, String> {
        let Some(toplevel) = probe_toplevel(root)? else {
            return Ok(None); // not a repository
        };
        let changes = git::changes(Path::new(&toplevel))?;
        let info = git::RepoInfo {
            toplevel,
            head: probe_head(root)?,
            dirty: !changes.is_empty(),
            ..git::RepoInfo::default()
        };
        Ok(Some(Snapshot { info, changes }))
    }
}

/// The repository top level for `root`, normalized as the rest of the core spells it.
///
/// A cheap `rev-parse` probe with no worktree scan, so the authorization step can resolve a
/// folder's repository root without reading its changes (SEC-5, USR-003).
pub(crate) fn probe_toplevel(root: &Path) -> Result<Option<String>, String> {
    Ok(probe(root, &["rev-parse", "--show-toplevel"])?.map(|text| text.trim().replace('/', "\\")))
}

/// The short `HEAD` hash for `root`, or `None` in a repository without commits.
fn probe_head(root: &Path) -> Result<Option<String>, String> {
    Ok(probe(root, &["rev-parse", "--verify", "--quiet", "HEAD"])?
        .map(|text| text.trim().chars().take(7).collect()))
}

/// Run a tiny read-only `git` command and return its stdout when it succeeds. `None` means git
/// exited non-zero (for example a folder that is not a repository, or a missing `HEAD`). The
/// output is a single short line, so it is read whole; a hung git is stopped after the timeout.
pub(crate) fn probe(root: &Path, args: &[&str]) -> Result<Option<String>, String> {
    let mut command = Command::new("git");
    command
        .arg("--no-optional-locks")
        .args(["-c", "core.quotepath=false", "-c", "core.safecrlf=false"])
        .args(args)
        .current_dir(root)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_EDITOR", "true")
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut child = command.spawn().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            "Git is not installed or not on your PATH.".to_string()
        } else {
            format!("Could not run git to read the repository: {e}")
        }
    })?;
    let mut stdout = child
        .stdout
        .take()
        .ok_or_else(|| "git's output could not be read.".to_string())?;
    let reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout.read_to_end(&mut buf);
        buf
    });

    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if start.elapsed() > GIT_TIMEOUT => {
                crate::job::taskkill_tree(child.id());
                let _ = child.wait();
                let _ = reader.join();
                return Err("git took too long to read the repository and was stopped.".into());
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(15)),
            Err(e) => {
                let _ = reader.join();
                return Err(format!("git could not be read: {e}"));
            }
        }
    };
    let buf = reader.join().unwrap_or_default();
    Ok(if status.success() {
        Some(String::from_utf8_lossy(&buf).to_string())
    } else {
        None
    })
}

/// Build the diff for `selected` under the repository `root`.
///
/// A path that is not in the current git change list is refused before anything is read (A2), so
/// the window cannot make the core diff arbitrary files. An empty selection, or one whose diff is
/// empty, yields an empty, untruncated result the caller treats as nothing to describe.
pub fn collect_diff(root: &Path, selected: &[String]) -> Result<Diff, String> {
    reject_oversized(selected)?;
    let snapshot = Snapshot::capture(root)?
        .ok_or_else(|| "This folder is not a git repository.".to_string())?;
    collect_diff_from(&snapshot, selected)
}

/// Build the diff from an already-derived [`Snapshot`], so the change list is not read again.
pub fn collect_diff_from(snapshot: &Snapshot, selected: &[String]) -> Result<Diff, String> {
    collect_diff_renamed(snapshot, selected, &HashMap::new())
}

/// [`collect_diff_from`], with the old path of each renamed file (keyed by its new path) so git
/// pairs the two and shows only the changed lines, not the whole file as new (R1).
pub fn collect_diff_renamed(
    snapshot: &Snapshot,
    selected: &[String],
    renamed_from: &HashMap<String, String>,
) -> Result<Diff, String> {
    reject_oversized(selected)?;
    let top = PathBuf::from(&snapshot.info.toplevel);
    let changes = &snapshot.changes;

    // Normalize each current change once and index it, so matching a selected path is a single
    // lookup rather than a scan of the whole change list per path.
    let mut by_path: HashMap<String, &FileChange> = HashMap::with_capacity(changes.len());
    for change in changes {
        by_path
            .entry(normalized_path(&change.path))
            .or_insert(change);
    }

    let mut chosen: Vec<&FileChange> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for raw in selected {
        let path = raw.trim();
        if path.is_empty() {
            return Err("A selected path is empty.".into());
        }
        let found = by_path
            .get(&normalized_path(path))
            .copied()
            .ok_or_else(|| format!("\"{path}\" is not a changed file in this repository."))?;
        if seen.insert(found.path.to_lowercase()) {
            chosen.push(found);
        }
    }

    let paths: Vec<String> = chosen.iter().map(|change| change.path.clone()).collect();
    let (untracked, tracked): (Vec<&FileChange>, Vec<&FileChange>) =
        chosen.into_iter().partition(|change| change.status == "?");
    let names = |list: Vec<&FileChange>| list.iter().map(|c| c.path.clone()).collect::<Vec<_>>();
    let (text, truncated) = bounded_text(
        &top,
        &names(tracked),
        &names(untracked),
        renamed_from,
        snapshot.info.head.is_some(),
        None,
    )?;

    Ok(Diff {
        text,
        truncated,
        paths,
    })
}

/// Build the diff of `selected` paths against the commit `base` (the working tree compared with
/// that commit), plus new untracked files as synthetic new-file diffs, within the same bounds as
/// [`collect_diff`] (R1). `base` must already be a verified commit id; one that looks like an
/// option is refused. Paths are matched literally, so a selected path never pulls in a sibling.
pub fn collect_diff_since(
    snapshot: &Snapshot,
    base: &str,
    selected: &[String],
    renamed_from: &HashMap<String, String>,
) -> Result<Diff, String> {
    reject_oversized(selected)?;
    if base.is_empty() || base.starts_with('-') {
        return Err("That commit is not valid.".into());
    }
    let top = PathBuf::from(&snapshot.info.toplevel);
    let untracked_set: HashSet<String> = snapshot
        .changes
        .iter()
        .filter(|change| change.status == "?")
        .map(|change| normalized_path(&change.path))
        .collect();
    let mut tracked: Vec<String> = Vec::new();
    let mut untracked: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for raw in selected {
        let path = raw.trim();
        if path.is_empty() {
            return Err("A selected path is empty.".into());
        }
        safe_relative(path)?;
        if !seen.insert(normalized_path(path)) {
            continue;
        }
        if untracked_set.contains(&normalized_path(path)) {
            untracked.push(path.to_string());
        } else {
            tracked.push(path.to_string());
        }
    }
    let (text, truncated) =
        bounded_text(&top, &tracked, &untracked, renamed_from, true, Some(base))?;
    let mut paths = tracked;
    paths.extend(untracked);
    Ok(Diff {
        text,
        truncated,
        paths,
    })
}

/// The diff text both builders share: `git diff` of the `tracked` paths, then a synthetic new-file
/// block for each `untracked` one, within one bound. The flag says whether anything was cut.
fn bounded_text(
    top: &Path,
    tracked: &[String],
    untracked: &[String],
    renamed_from: &HashMap<String, String>,
    has_head: bool,
    base: Option<&str>,
) -> Result<(String, bool), String> {
    let mut text = String::new();
    let mut truncated = false;
    let mut used_bytes = 0usize;
    for (start, end) in chunk_ranges(&with_old_paths(tracked, renamed_from)) {
        let budget = MAX_DIFF_BYTES.saturating_sub(used_bytes);
        if budget == 0 {
            truncated = true;
            break;
        }
        let (part, cut) = run_diff(
            top,
            &tracked[start..end],
            renamed_from,
            has_head,
            base,
            budget,
        )?;
        used_bytes += part.len();
        text.push_str(&part);
        if take_chars(&mut text, MAX_DIFF_CHARS) || cut {
            truncated = true;
            break;
        }
    }
    if !untracked.is_empty() {
        let canonical_top = std::fs::canonicalize(top)
            .map_err(|e| format!("This folder could not be read: {e}"))?;
        let mut used = text.chars().count();
        for rel in untracked {
            if used >= MAX_DIFF_CHARS {
                truncated = true;
                break;
            }
            let (block, cut) = untracked_block(top, &canonical_top, rel, MAX_DIFF_CHARS - used)?;
            used += block.chars().count();
            text.push_str(&block);
            truncated |= cut;
        }
    }
    Ok((text, truncated))
}

/// Refuse a selection that asks for more work than the number of changed files can ever justify.
fn reject_oversized(selected: &[String]) -> Result<(), String> {
    if selected.len() > MAX_SELECTED_PATHS {
        return Err(format!(
            "Too many files are selected to describe at once ({}); select {} or fewer.",
            selected.len(),
            MAX_SELECTED_PATHS
        ));
    }
    Ok(())
}

/// Each path joined with its old one, so chunking counts both and never splits a rename.
fn with_old_paths(paths: &[String], renamed_from: &HashMap<String, String>) -> Vec<String> {
    paths
        .iter()
        .map(|path| match renamed_from.get(path) {
            Some(old) => format!("{path} {old}"),
            None => path.clone(),
        })
        .collect()
}

/// `git diff` takes its paths on the command line, and a Windows command line is bounded, so a big
/// selection is split into groups that each stay well inside the limit. The groups are then joined.
fn chunk_ranges(paths: &[String]) -> Vec<(usize, usize)> {
    const MAX_ARGS_CHARS: usize = 16_000;
    let mut ranges: Vec<(usize, usize)> = Vec::new();
    let mut start = 0usize;
    let mut size = 0usize;
    for (index, path) in paths.iter().enumerate() {
        let cost = path.chars().count() + 1;
        if index > start && size + cost > MAX_ARGS_CHARS {
            ranges.push((start, index));
            start = index;
            size = 0;
        }
        size += cost;
    }
    if start < paths.len() {
        ranges.push((start, paths.len()));
    }
    ranges
}

/// Forward-slash, ASCII-lowercased form used to match a selected path against a change, mirroring
/// the case-insensitive comparison Windows path handling relies on.
fn normalized_path(path: &str) -> String {
    path.replace('\\', "/").to_ascii_lowercase()
}

/// Guard against a window-supplied path escaping the repository even though it also matched the
/// change list: only plain, relative components are ever joined onto the root.
fn safe_relative(rel: &str) -> Result<PathBuf, String> {
    let path = Path::new(rel);
    if path.is_absolute()
        || path.components().any(|part| {
            matches!(
                part,
                Component::ParentDir | Component::RootDir | Component::Prefix(_)
            )
        })
    {
        return Err(format!("\"{rel}\" is not a repository-relative path."));
    }
    Ok(path.to_path_buf())
}

fn run_diff(
    root: &Path,
    paths: &[String],
    renamed_from: &HashMap<String, String>,
    has_head: bool,
    base: Option<&str>,
    byte_budget: usize,
) -> Result<(String, bool), String> {
    let mut command = Command::new("git");
    command
        .arg("--no-optional-locks")
        // Each selected path is a git pathspec, and a Windows file name may contain glob
        // characters such as `[`. Without this, selecting `a[1].txt` also pulls in an unselected
        // sibling like `a1.txt` and sends its content to Hakiri (SEC-1, R7).
        .arg("--literal-pathspecs")
        .args(["-c", "core.quotepath=false", "-c", "core.safecrlf=false"])
        .args(["diff", "--no-color", "--no-ext-diff"]);
    if let Some(base) = base {
        // A commit the caller already verified; never an option, so git cannot read it as a flag.
        command.arg(base);
    } else if has_head {
        command.arg("HEAD");
    } else {
        // A repository without commits: diff the index against the empty tree.
        command.arg("--cached");
    }
    let old_paths: Vec<&String> = paths
        .iter()
        .filter_map(|path| renamed_from.get(path))
        .collect();
    if !old_paths.is_empty() {
        command.arg("--find-renames");
    }
    command.arg("--").args(paths).args(old_paths);
    command
        .current_dir(root)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_EDITOR", "true")
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|e| format!("Could not run git to build the diff: {e}"))?;

    let mut stdout = child
        .stdout
        .take()
        .ok_or_else(|| "git's diff output could not be read.".to_string())?;
    let stderr = child.stderr.take();
    let stderr_thread = std::thread::spawn(move || {
        let Some(mut pipe) = stderr else {
            return String::new();
        };
        let mut buf = Vec::new();
        let _ = pipe.read_to_end(&mut buf);
        String::from_utf8_lossy(&buf).trim().to_string()
    });

    let mut buf: Vec<u8> = Vec::new();
    let mut chunk = [0u8; 16 * 1024];
    let mut truncated = false;
    let start = Instant::now();
    loop {
        if start.elapsed() > GIT_TIMEOUT {
            crate::job::taskkill_tree(child.id());
            let _ = child.wait();
            let _ = stderr_thread.join();
            return Err("git took too long to build the diff and was stopped.".into());
        }
        match stdout.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                let room = byte_budget.saturating_sub(buf.len());
                if n >= room {
                    buf.extend_from_slice(&chunk[..room]);
                    truncated = true;
                    break;
                }
                buf.extend_from_slice(&chunk[..n]);
            }
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => {
                crate::job::taskkill_tree(child.id());
                let _ = child.wait();
                let _ = stderr_thread.join();
                return Err(format!("git's diff could not be read: {e}"));
            }
        }
    }
    drop(stdout);

    if truncated {
        crate::job::taskkill_tree(child.id());
    }
    let status = child.wait();
    let stderr_text = stderr_thread.join().unwrap_or_default();
    if !truncated {
        match status {
            Ok(status) if status.success() => {}
            Ok(_) => {
                return Err(if stderr_text.is_empty() {
                    "git could not build the diff.".to_string()
                } else {
                    stderr_text
                })
            }
            Err(e) => return Err(format!("git could not build the diff: {e}")),
        }
    }

    Ok((String::from_utf8_lossy(&buf).to_string(), truncated))
}

/// Whether `path` resolves to `root` itself or somewhere beneath it, case-insensitively as Windows
/// paths are compared.
fn inside_root(root: &Path, path: &Path) -> bool {
    let root = root.to_string_lossy().replace('\\', "/");
    let root = root.trim_end_matches('/').to_lowercase();
    let path = path.to_string_lossy().replace('\\', "/").to_lowercase();
    path == root
        || path
            .strip_prefix(&root)
            .is_some_and(|rest| rest.starts_with('/'))
}

/// Read at most `limit` bytes of a repository file, never following it out of the repository.
///
/// A repository can list a symlink (or other reparse point) as an ordinary file whose target lives
/// anywhere on the machine, so `None` is returned for one, and for anything that does not
/// canonicalize to a place inside `canonical_root`.
pub(crate) fn read_head_inside(
    canonical_root: &Path,
    full: &Path,
    limit: u64,
) -> std::io::Result<Option<Vec<u8>>> {
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    let meta = std::fs::symlink_metadata(full)?;
    if meta.file_type().is_symlink() || meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Ok(None);
    }
    // Even a plain entry could be made to resolve elsewhere.
    let canonical = std::fs::canonicalize(full)?;
    if !inside_root(canonical_root, &canonical) {
        return Ok(None);
    }
    let mut bytes = Vec::new();
    std::fs::File::open(&canonical)?
        .take(limit)
        .read_to_end(&mut bytes)?;
    Ok(Some(bytes))
}

fn untracked_block(
    root: &Path,
    canonical_root: &Path,
    rel: &str,
    budget: usize,
) -> Result<(String, bool), String> {
    let full = root.join(safe_relative(rel)?);
    let limit = MAX_UNTRACKED_FILE_BYTES as u64 + 1;
    let Some(mut bytes) = read_head_inside(canonical_root, &full, limit)
        .map_err(|e| format!("The untracked file \"{rel}\" could not be read: {e}"))?
    else {
        return Ok((String::new(), false));
    };
    let cut = bytes.len() > MAX_UNTRACKED_FILE_BYTES;
    if cut {
        bytes.truncate(MAX_UNTRACKED_FILE_BYTES);
    }

    let mut out = String::new();
    let _ = writeln!(out, "diff --git a/{rel} b/{rel}");
    let _ = writeln!(out, "new file mode 100644");
    let _ = writeln!(out, "--- /dev/null");
    let _ = writeln!(out, "+++ b/{rel}");

    if bytes.contains(&0) {
        let _ = writeln!(out, "Binary file added (contents not sent).");
    } else {
        let content = String::from_utf8_lossy(&bytes);
        let lines = content.lines().count();
        let _ = writeln!(out, "@@ -0,0 +1,{lines} @@");
        for line in content.split_inclusive('\n') {
            let body = line.trim_end_matches('\n').trim_end_matches('\r');
            out.push('+');
            out.push_str(body);
            out.push('\n');
        }
        if !content.is_empty() && !content.ends_with('\n') {
            let _ = writeln!(out, "\\ No newline at end of file");
        }
        if cut {
            let _ = writeln!(out, "... (file cut to fit the size limit)");
        }
    }

    let mut cut_by_budget = false;
    if out.chars().count() > budget {
        let end = out
            .char_indices()
            .nth(budget)
            .map(|(i, _)| i)
            .unwrap_or(out.len());
        out.truncate(end);
        cut_by_budget = true;
    }
    Ok((out, cut || cut_by_budget))
}
