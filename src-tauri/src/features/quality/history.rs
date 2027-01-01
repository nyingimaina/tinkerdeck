//! Saved check results, one history per workspace (R1-R4, A2).
//!
//! `quality-history/<workspace>/index.json` holds up to [`MAX_SUMMARIES`] summaries, newest first,
//! and `reports/<entry>.json` the full report of the newest [`MAX_REPORTS`]. A page or a trend reads
//! only the index. An index that cannot be read is reported and never written over.

use super::areas::{area_of, Area};
use super::findings::Counts;
use super::range::Mode;
use super::report::{self, Verdict};
use super::rules::{Rule, Severity};
use super::{CheckResult, RunFacts};
use crate::logger;
use crate::shared::atomic;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const FOLDER: &str = "quality-history";
const INDEX: &str = "index.json";
const REPORTS: &str = "reports";
const VERSION: u32 = 1;

/// Most checks whose full report is kept for a workspace.
pub const MAX_REPORTS: usize = 100;
/// Most checks whose summary is kept for a workspace.
pub const MAX_SUMMARIES: usize = 1_000;
/// Checks listed on one page.
pub const PAGE_SIZE: usize = 20;
/// About the longest statement of what was not checked, in characters.
pub const MAX_MISSED_CHARS: usize = 500;

static HISTORY_LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CheckKind {
    Uncommitted,
    Since,
    Baseline,
}

/// Finding counts for each area; `unsorted` holds those of rules with no area.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct AreaCounts {
    pub security: Counts,
    pub health: Counts,
    pub efficiency: Counts,
    pub unsorted: Counts,
}

/// How many rules of each area were in force.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct AreaRules {
    pub security: u32,
    pub health: u32,
    pub efficiency: u32,
    pub unsorted: u32,
}

/// One rule as it was in force for a check.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RuleRef {
    pub id: String,
    pub area: Option<Area>,
    pub severity: Severity,
}

/// What is kept of every saved check, after its full report is gone too.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub id: String,
    /// Milliseconds since 1970.
    pub finished_at: u64,
    pub mode: CheckKind,
    /// The commit of a `since` check.
    pub commit: Option<String>,
    pub verdict: Verdict,
    pub counts: Counts,
    pub by_area: AreaCounts,
    pub partly: bool,
    pub stopped: bool,
    pub failed: bool,
    /// What was not checked, kept short.
    pub missed: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Stored {
    #[serde(flatten)]
    summary: Summary,
    /// Which of the index's rule sets was in force.
    rule_set: u32,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Index {
    version: u32,
    /// Each distinct set of rules once, so a thousand summaries do not repeat it.
    rule_sets: BTreeMap<u32, Vec<RuleRef>>,
    /// Newest first.
    entries: Vec<Stored>,
}

impl Default for Index {
    fn default() -> Index {
        Index {
            version: VERSION,
            rule_sets: BTreeMap::new(),
            entries: Vec::new(),
        }
    }
}

/// One row of the history.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    #[serde(flatten)]
    pub summary: Summary,
    pub rules_by_area: AreaRules,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct HistoryPage {
    /// At most [`PAGE_SIZE`], newest first.
    pub entries: Vec<HistoryEntry>,
    /// Counted from 1.
    pub page: usize,
    pub pages: usize,
    pub total: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ReportState {
    Full,
    SummaryOnly,
    Gone,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SavedReport {
    pub state: ReportState,
    pub entry: Option<HistoryEntry>,
    pub result: Option<CheckResult>,
}

/// One whole-project check on the graphs. An area is `None` when it had no rules, never zero.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrendPoint {
    pub id: String,
    pub finished_at: u64,
    pub partly: bool,
    pub missed: String,
    pub security: Option<Counts>,
    pub health: Option<Counts>,
    pub efficiency: Option<Counts>,
    pub unsorted: Counts,
}

/// A check that has ended, as it is to be saved.
pub struct Finished<'a> {
    pub mode: &'a Mode,
    pub result: &'a CheckResult,
    pub facts: &'a RunFacts,
    /// The rules that were in force.
    pub rules: &'a [Rule],
}

/// Save a check with a report and return its entry id. Nothing is saved, and `None` returned, for a
/// check that is not `done` or a workspace that is no longer configured. The configured ids are
/// asked for under the history lock, so a removal cannot slip in between that and the write.
pub fn record(
    dir: &Path,
    known_ids: impl FnOnce() -> Vec<String>,
    workspace_id: &str,
    finished: &Finished<'_>,
) -> Result<Option<String>, String> {
    if finished.result.status != "done" {
        return Ok(None);
    }
    let _guard = HISTORY_LOCK.lock();
    if !known_ids().iter().any(|id| id == workspace_id) {
        return Ok(None);
    }
    let folder = workspace_folder(dir, workspace_id);
    let mut index = read_index(&folder)?;
    let (summary, rules) = summarise(finished);
    let id = summary.id.clone();

    let report = serde_json::to_vec(finished.result)
        .map_err(|e| format!("Could not serialize the report: {e}"))?;
    atomic::replace(&report_path(&folder, &id), &report)?;

    let rule_set = match index.rule_sets.iter().find(|(_, set)| **set == rules) {
        Some((key, _)) => *key,
        None => {
            let key = index.rule_sets.keys().next_back().map_or(0, |k| k + 1);
            index.rule_sets.insert(key, rules);
            key
        }
    };
    index.entries.insert(0, Stored { summary, rule_set });
    index.entries.truncate(MAX_SUMMARIES);
    let used: HashSet<u32> = index.entries.iter().map(|e| e.rule_set).collect();
    index.rule_sets.retain(|key, _| used.contains(key));

    let bytes =
        serde_json::to_vec(&index).map_err(|e| format!("Could not serialize the history: {e}"))?;
    atomic::replace(&folder.join(INDEX), &bytes)?;
    drop_old_reports(&folder, &index);
    Ok(Some(id))
}

/// Run `save`, which stores a new workspace list, then delete the histories of the workspaces it
/// removed, and return what it returned. Only a removal that was saved deletes anything (a refused
/// save leaves the list as it was): a workspace that is merely missing from the loaded list (a
/// damaged config recovered from its backup) keeps its history.
pub fn save_forgetting_removed<T>(
    dir: &Path,
    known_ids: impl Fn() -> Vec<String>,
    save: impl FnOnce() -> T,
) -> T {
    let before = known_ids();
    let saved = save();
    let after: HashSet<String> = known_ids().into_iter().collect();
    for id in before.iter().filter(|id| !after.contains(*id)) {
        let _guard = HISTORY_LOCK.lock();
        match fs::remove_dir_all(workspace_folder(dir, id)) {
            Err(e) if e.kind() != ErrorKind::NotFound => logger::log(&format!(
                "quality history of a removed workspace not deleted: {e}"
            )),
            _ => {}
        }
    }
    saved
}

/// One page of the history, newest first. A page past the end gives the last one.
pub fn page(
    dir: &Path,
    known_ids: &[String],
    workspace_id: &str,
    page: usize,
) -> Result<HistoryPage, String> {
    let _guard = HISTORY_LOCK.lock();
    let index = open(dir, known_ids, workspace_id)?.1;
    let total = index.entries.len();
    let pages = total.div_ceil(PAGE_SIZE).max(1);
    let page = page.clamp(1, pages);
    let entries = index
        .entries
        .iter()
        .skip((page - 1) * PAGE_SIZE)
        .take(PAGE_SIZE)
        .map(|stored| entry_of(&index, stored))
        .collect();
    Ok(HistoryPage {
        entries,
        page,
        pages,
        total,
    })
}

/// One saved check, with its full report while that is kept.
pub fn report(
    dir: &Path,
    known_ids: &[String],
    workspace_id: &str,
    entry_id: &str,
) -> Result<SavedReport, String> {
    let _guard = HISTORY_LOCK.lock();
    let (folder, index) = open(dir, known_ids, workspace_id)?;
    // The window's id is only looked up; a path is made from the saved one.
    let Some((position, stored)) = index
        .entries
        .iter()
        .enumerate()
        .find(|(_, e)| e.summary.id == entry_id)
    else {
        return Ok(SavedReport {
            state: ReportState::Gone,
            entry: None,
            result: None,
        });
    };
    let result = if position < MAX_REPORTS {
        read_report(&report_path(&folder, &stored.summary.id))?
    } else {
        None
    };
    Ok(SavedReport {
        state: if result.is_some() {
            ReportState::Full
        } else {
            ReportState::SummaryOnly
        },
        entry: Some(entry_of(&index, stored)),
        result,
    })
}

/// The points of the graphs, oldest first: whole-project checks that were neither stopped nor had a
/// failed or unrun part.
pub fn trends(
    dir: &Path,
    known_ids: &[String],
    workspace_id: &str,
) -> Result<Vec<TrendPoint>, String> {
    let _guard = HISTORY_LOCK.lock();
    let index = open(dir, known_ids, workspace_id)?.1;
    Ok(index
        .entries
        .iter()
        .rev()
        .filter(|e| {
            let s = &e.summary;
            s.mode == CheckKind::Baseline && !s.stopped && !s.failed
        })
        .map(|stored| {
            let rules = rules_by_area(&index, stored.rule_set);
            let s = &stored.summary;
            let had = |count: u32, counts: Counts| (count > 0).then_some(counts);
            TrendPoint {
                id: s.id.clone(),
                finished_at: s.finished_at,
                partly: s.partly,
                missed: s.missed.clone(),
                security: had(rules.security, s.by_area.security),
                health: had(rules.health, s.by_area.health),
                efficiency: had(rules.efficiency, s.by_area.efficiency),
                unsorted: s.by_area.unsorted,
            }
        })
        .collect())
}

/// The folder and index of a configured workspace.
fn open(dir: &Path, known_ids: &[String], workspace_id: &str) -> Result<(PathBuf, Index), String> {
    if !known_ids.iter().any(|id| id == workspace_id) {
        return Err("That workspace no longer exists.".into());
    }
    let folder = workspace_folder(dir, workspace_id);
    let index = read_index(&folder)?;
    Ok((folder, index))
}

/// The folder name of a workspace: its id when that is safe as a file name, otherwise a hash of it.
fn folder_name(workspace_id: &str) -> String {
    const RESERVED: [&str; 4] = ["con", "prn", "aux", "nul"];
    let device = RESERVED.contains(&workspace_id)
        || ((workspace_id.starts_with("com") || workspace_id.starts_with("lpt"))
            && workspace_id.len() == 4);
    let plain = !workspace_id.is_empty()
        && workspace_id.len() <= 64
        && !device
        && workspace_id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'_' | b'-'));
    if plain {
        return workspace_id.to_string();
    }
    let hex: String = Sha256::digest(workspace_id.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    // No plain name holds '~', so the two never collide.
    format!("~{hex}")
}

fn workspace_folder(dir: &Path, workspace_id: &str) -> PathBuf {
    dir.join(FOLDER).join(folder_name(workspace_id))
}

fn report_path(folder: &Path, entry_id: &str) -> PathBuf {
    folder.join(REPORTS).join(format!("{entry_id}.json"))
}

/// Delete every report but those of the newest [`MAX_REPORTS`] checks, including any left behind by
/// an interrupted save.
fn drop_old_reports(folder: &Path, index: &Index) {
    let Ok(files) = fs::read_dir(folder.join(REPORTS)) else {
        return;
    };
    let keep: HashSet<String> = index
        .entries
        .iter()
        .take(MAX_REPORTS)
        .map(|e| format!("{}.json", e.summary.id))
        .collect();
    for file in files.flatten() {
        if file
            .file_name()
            .to_str()
            .is_some_and(|name| !keep.contains(name))
        {
            let _ = fs::remove_file(file.path());
        }
    }
}

/// A missing index is an empty history.
fn read_index(folder: &Path) -> Result<Index, String> {
    let path = folder.join(INDEX);
    let unreadable = |why: String| {
        format!(
            "The saved history could not be read ({why}). {} was left untouched.",
            path.display()
        )
    };
    let bytes = match fs::read(&path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Index::default()),
        Err(e) => return Err(unreadable(e.to_string())),
    };
    let index: Index = serde_json::from_slice(&bytes).map_err(|e| unreadable(e.to_string()))?;
    if index.version != VERSION {
        return Err(unreadable("it was written by another version".into()));
    }
    Ok(index)
}

fn read_report(path: &Path) -> Result<Option<CheckResult>, String> {
    let failed = |why: String| format!("That report could not be read ({why}).");
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|e| failed(e.to_string())),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(failed(e.to_string())),
    }
}

fn rules_by_area(index: &Index, rule_set: u32) -> AreaRules {
    let mut out = AreaRules::default();
    for rule in index.rule_sets.get(&rule_set).into_iter().flatten() {
        match rule.area {
            Some(Area::Security) => out.security += 1,
            Some(Area::Health) => out.health += 1,
            Some(Area::Efficiency) => out.efficiency += 1,
            None => out.unsorted += 1,
        }
    }
    out
}

fn entry_of(index: &Index, stored: &Stored) -> HistoryEntry {
    HistoryEntry {
        summary: stored.summary.clone(),
        rules_by_area: rules_by_area(index, stored.rule_set),
    }
}

/// The summary of a finished check and the rules that were in force for it.
fn summarise(finished: &Finished<'_>) -> (Summary, Vec<RuleRef>) {
    let rules: Vec<RuleRef> = finished
        .rules
        .iter()
        .map(|rule| RuleRef {
            id: rule.id.clone(),
            area: area_of(&rule.id),
            severity: rule.severity,
        })
        .collect();
    let mut by_area = AreaCounts::default();
    for (rule_id, counts) in &finished.facts.rule_counts {
        // A finding of a rule that was not in force belongs to no graph.
        let area = rules
            .iter()
            .find(|rule| rule.id.eq_ignore_ascii_case(rule_id))
            .and_then(|rule| rule.area);
        let total = match area {
            Some(Area::Security) => &mut by_area.security,
            Some(Area::Health) => &mut by_area.health,
            Some(Area::Efficiency) => &mut by_area.efficiency,
            None => &mut by_area.unsorted,
        };
        total.high += counts.high;
        total.medium += counts.medium;
        total.low += counts.low;
    }
    let (mode, commit) = match finished.mode {
        Mode::Uncommitted => (CheckKind::Uncommitted, None),
        Mode::Since(typed) => {
            let id = finished.facts.commit.as_ref().unwrap_or(typed);
            (CheckKind::Since, Some(id.clone()))
        }
        Mode::Baseline => (CheckKind::Baseline, None),
    };
    let result = finished.result;
    let summary = Summary {
        id: uuid::Uuid::new_v4().simple().to_string(),
        finished_at: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |since| {
                u64::try_from(since.as_millis()).unwrap_or(u64::MAX)
            }),
        mode,
        commit,
        verdict: result
            .verdict
            .unwrap_or_else(|| report::verdict(result.counts)),
        counts: result.counts,
        by_area,
        partly: finished.facts.file_limit || !result.partly_checked.is_empty(),
        stopped: finished.facts.stopped,
        failed: finished.facts.failed,
        missed: missed(result),
    };
    (summary, rules)
}

/// The notes and partly checked files, cut at about [`MAX_MISSED_CHARS`] with "and N more".
fn missed(result: &CheckResult) -> String {
    let notes = result.notes.iter().map(|note| (" ", note.clone()));
    let files = result.partly_checked.iter().enumerate().map(|(n, file)| {
        if n == 0 {
            (" ", format!("Partly checked: {file}"))
        } else {
            (", ", file.clone())
        }
    });
    let total = result.notes.len() + result.partly_checked.len();
    let mut out = String::new();
    let mut used = 0;
    for (taken, (separator, item)) in notes.chain(files).enumerate() {
        let separator = if out.is_empty() { "" } else { separator };
        let length = separator.len() + item.chars().count();
        if used + length > MAX_MISSED_CHARS {
            let mut rest = total - taken;
            if out.is_empty() {
                out.extend(item.chars().take(MAX_MISSED_CHARS));
                out.push('…');
                rest -= 1;
            }
            if rest > 0 {
                out.push_str(&format!(" and {rest} more"));
            }
            break;
        }
        out.push_str(separator);
        out.push_str(&item);
        used += length;
    }
    out
}
