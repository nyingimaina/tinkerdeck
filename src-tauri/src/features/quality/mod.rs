//! Code quality check over changed lines or the whole project (R1-R5, R11, R12).
//!
//! A check resolves the files ([`range`], [`baseline`]) and splits their diff into batches that
//! each fit one request. Every batch is screened for secrets before anything is sent; Hakiri then
//! judges each against the active rules ([`rules`], [`store`]) and only strict JSON findings are
//! accepted ([`findings`]). Hakiri never decides a verdict: the app only counts what it validated.
//! Plain Rust, testable without a window; the thin `#[tauri::command]` shells live in [`commands`].

pub mod areas;
pub mod baseline;
pub mod commands;
pub mod findings;
pub mod history;
pub mod history_commands;
pub mod range;
pub mod report;
pub mod rule_changes;
pub mod rules;
pub mod sorting;
pub mod stack;
pub mod starter;
pub mod store;

use crate::features::hakiri::diff::{self, Snapshot, MAX_DIFF_CHARS};
use crate::features::hakiri::generate::{request, Dialogue};
use crate::features::hakiri::parts::{self, Part, Paths};
use crate::features::hakiri::session;
use crate::features::hakiri::sidecar::Spawner;
use areas::{AreaCounts, AreaRules};
use findings::{Counts, Finding};
use range::{Mode, Range, Resolved, MAX_RANGE_FILES};
use report::{FileCounts, Verdict};
use rules::Rule;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};

/// Least room for code beside the rules; with less no check is worth sending.
const MIN_BUDGET_CHARS: usize = 1_000;

/// The fixed instruction for a check. Hakiri judges lines and never the overall result.
pub const CHECK_SYSTEM_PROMPT: &str = "You review code changes against a list of rules. Judge only \
the added or changed lines of the diff. Reply with JSON only, no other text, in exactly this shape: \
{\"findings\":[{\"rule\":\"<rule id>\",\"file\":\"<path as in the diff>\",\"line\":<line number in \
the new file>,\"severity\":\"high|medium|low\",\"reason\":\"<at most 12 words, active voice>\",\
\"fix\":\"<optional suggested fix, one line, at most 200 characters>\"}]}. \
Never use the words consider or might in a reason. If no rule is broken reply {\"findings\":[]}. Do not give a verdict, a summary or advice.";

/// The instruction for a baseline, which judges whole files. Same answer shape.
pub const BASELINE_SYSTEM_PROMPT: &str = "You review whole project files against a list of rules. \
Each file starts with a diff --git line and every line of it is numbered. Judge every line. Reply \
with JSON only, no other text, in exactly this shape: {\"findings\":[{\"rule\":\"<rule id>\",\
\"file\":\"<path as given>\",\"line\":<line number>,\"severity\":\"high|medium|low\",\
\"reason\":\"<at most 12 words, active voice>\",\"fix\":\"<optional suggested fix, one line, \
at most 200 characters>\"}]}. Never use the words consider or might in a reason. If no rule is \
broken reply {\"findings\":[]}. Do not give a verdict, a summary or advice.";

/// How a Hakiri call ended, before it is mapped to the caller's own result.
pub(crate) enum Answer {
    Text(String),
    NotReady(String),
    Cancelled,
}

/// One Hakiri dialogue in its own cancellable session. The caller holds the one-at-a-time gate.
pub(crate) fn ask(
    request_id: &str,
    spawner: &Spawner,
    system: &str,
    prompt_text: &str,
    tool: Option<&str>,
    model: Option<&str>,
) -> Result<Answer, String> {
    Ok(
        match request(request_id, spawner, prompt_text, system, tool, model)? {
            Dialogue::Text(text) => Answer::Text(text),
            Dialogue::NotReady {
                message,
                next_steps,
            } => Answer::NotReady(match next_steps {
                Some(steps) => format!("{message} {steps}"),
                None => message,
            }),
            Dialogue::Cancelled => Answer::Cancelled,
        },
    )
}

/// The result of one check as the window sees it. `status` is `done`, `nothing`, `skipped`,
/// `failed`, `needsConfirmation`, `notReady` or `cancelled`; only `done` carries findings, and a
/// failed or cancelled check never reads as a clean result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckResult {
    pub status: String,
    pub message: Option<String>,
    pub findings: Vec<Finding>,
    pub counts: Counts,
    /// Computed by the app, only for a `done` check.
    pub verdict: Option<Verdict>,
    pub file_counts: Vec<FileCounts>,
    /// The files that were sent and answered.
    pub files: Vec<String>,
    pub skipped_binary: Vec<String>,
    pub secret_files: Vec<String>,
    /// True whenever anything in the range was not checked.
    pub truncated: bool,
    /// Whether this was a whole-project baseline.
    pub baseline: bool,
    /// What was not checked and why.
    pub notes: Vec<String>,
    /// Files too big to send whole.
    pub partly_checked: Vec<String>,
    /// Every finding counted by its rule's area, before the list is cut.
    #[serde(default)]
    pub by_area: AreaCounts,
    /// How many rules of each area were in force.
    #[serde(default)]
    pub rules_by_area: AreaRules,
    /// What kinds of change a check includes, shown beside the run controls.
    pub included: String,
    /// Why this check could not be saved to history; absent when it was (R11). Set only after the
    /// report is written, so it is never saved.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub not_saved: Option<String>,
}

impl CheckResult {
    pub(crate) fn status(status: &str, message: impl Into<String>) -> CheckResult {
        CheckResult {
            status: status.into(),
            message: Some(message.into()),
            findings: Vec::new(),
            counts: Counts::default(),
            verdict: None,
            file_counts: Vec::new(),
            files: Vec::new(),
            skipped_binary: Vec::new(),
            secret_files: Vec::new(),
            truncated: false,
            baseline: false,
            notes: Vec::new(),
            partly_checked: Vec::new(),
            by_area: AreaCounts::default(),
            rules_by_area: AreaRules::default(),
            included: range::INCLUDED.into(),
            not_saved: None,
        }
    }
}

/// What a run knows that its [`CheckResult`] does not say apart, for the saved history.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RunFacts {
    /// Stopped before every batch was asked.
    pub stopped: bool,
    /// A batch failed or was never run.
    pub failed: bool,
    /// More files than one check takes.
    pub file_limit: bool,
    /// The commit id a `since` check was made against, whatever name was typed.
    pub commit: Option<String>,
    /// Every finding counted by its rule id in lower case, before the list is cut.
    pub rule_counts: BTreeMap<String, Counts>,
}

/// Everything a check needs, so callers and tests pass one value.
pub struct CheckArgs<'a> {
    pub root: &'a Path,
    pub mode: &'a Mode,
    pub rules: &'a [Rule],
    pub request_id: &'a str,
    pub accept_secrets: bool,
    pub tool: Option<&'a str>,
    pub model: Option<&'a str>,
    pub spawner: &'a Spawner,
}

fn rules_block(rules: &[Rule]) -> String {
    let mut out = String::from("Rules (id | severity | rule | how it is judged):\n");
    for rule in rules {
        out.push_str(&format!(
            "{} | {:?} | {} | {}\n",
            rule.id,
            rule.severity,
            rule.text.replace('\n', " "),
            rule.check.replace('\n', " ")
        ));
    }
    out
}

/// Where the parts of a range come from.
struct Source<'a> {
    mode: &'a Mode,
    snapshot: &'a Snapshot,
    range: &'a Range,
    /// The most characters of code one request holds.
    budget: usize,
}

impl Source<'_> {
    /// Hand `sink` the parts of `paths` until it breaks.
    fn each(
        &self,
        paths: &[String],
        sink: &mut dyn FnMut(Part) -> ControlFlow<()>,
    ) -> Result<ControlFlow<()>, String> {
        let renamed = &self.range.renamed_from;
        match self.mode {
            Mode::Uncommitted => parts::for_each_part(
                paths,
                &|group| diff::collect_diff_renamed(self.snapshot, group, renamed),
                sink,
            ),
            Mode::Since(commit) => parts::for_each_part(
                paths,
                &|group| diff::collect_diff_since(self.snapshot, commit, group, renamed),
                sink,
            ),
            Mode::Baseline => {
                let top = PathBuf::from(&self.snapshot.info.toplevel);
                let canonical = std::fs::canonicalize(&top)
                    .map_err(|e| format!("This folder could not be read: {e}"))?;
                for path in paths {
                    if let Some(part) = baseline::part(&canonical, &top, path, self.budget) {
                        if sink(part).is_break() {
                            return Ok(ControlFlow::Break(()));
                        }
                    }
                }
                Ok(ControlFlow::Continue(()))
            }
        }
    }
}

fn cancelled(mut result: CheckResult) -> CheckResult {
    result.status = "cancelled".into();
    result.message = Some("The check was cancelled.".into());
    result
}

/// Run one check without listening for progress.
pub fn run_check(args: &CheckArgs<'_>) -> CheckResult {
    run_check_with_progress(args, &|_, _| {})
}

/// Run one check: resolve, split into batches, screen them all, then ask about each in turn.
/// `progress` hears the batches finished and their total. Findings are only ever taken from a valid
/// answer.
pub fn run_check_with_progress(
    args: &CheckArgs<'_>,
    progress: &dyn Fn(usize, usize),
) -> CheckResult {
    run_check_recorded(args, progress).0
}

/// [`run_check_with_progress`] with the facts the history saves beside the result.
pub fn run_check_recorded(
    args: &CheckArgs<'_>,
    progress: &dyn Fn(usize, usize),
) -> (CheckResult, RunFacts) {
    let mut facts = RunFacts::default();
    let mut result = check(args, progress, &mut facts);
    result.baseline = *args.mode == Mode::Baseline;
    (result, facts)
}

fn check(
    args: &CheckArgs<'_>,
    progress: &dyn Fn(usize, usize),
    facts: &mut RunFacts,
) -> CheckResult {
    if args.rules.is_empty() {
        return CheckResult::status(
            "nothing",
            "No rules are switched on, so there is nothing to check against.",
        );
    }
    let snapshot = match Snapshot::capture(args.root) {
        Ok(Some(snapshot)) => snapshot,
        Ok(None) => {
            return CheckResult::status(
                "skipped",
                "This workspace is not a git repository, so there is nothing to check.",
            )
        }
        Err(e) => return CheckResult::status("failed", e),
    };
    // A branch or HEAD moves: pin it to its id, so the whole check and the saved history mean one
    // commit. A name that does not resolve is left as typed, for the message below.
    let mut mode = args.mode.clone();
    if let Mode::Since(name) = &mut mode {
        let top = Path::new(&snapshot.info.toplevel);
        let spec = format!("{name}^{{commit}}");
        match diff::probe(top, &["rev-parse", "--verify", "--quiet", &spec]) {
            Ok(Some(id)) => {
                *name = id.trim().to_string();
                facts.commit = Some(name.clone());
            }
            Ok(None) => {}
            Err(e) => return CheckResult::status("failed", e),
        }
    }
    let range = match range::resolve_snapshot(&snapshot, &mode) {
        Ok(Resolved::Files(range)) => range,
        Ok(Resolved::NotGit) => {
            return CheckResult::status("skipped", "This workspace is not a git repository.")
        }
        Ok(Resolved::NoCode) => {
            return CheckResult::status(
                "skipped",
                "This workspace holds no code, so there is nothing to check.",
            )
        }
        Ok(Resolved::Nothing) => {
            return CheckResult::status(
                "nothing",
                if *args.mode == Mode::Baseline {
                    "Nothing to check: the project has no text files of its own."
                } else {
                    "Nothing to check: no changed text files in this range."
                },
            )
        }
        Ok(Resolved::BadCommit(message)) => return CheckResult::status("failed", message),
        Err(e) => return CheckResult::status("failed", e),
    };

    let (system, intro) = if *args.mode == Mode::Baseline {
        (BASELINE_SYSTEM_PROMPT, "Project files, with line numbers:")
    } else {
        (CHECK_SYSTEM_PROMPT, "Changed lines (git diff):")
    };
    let header = format!("{}\n{intro}\n", rules_block(args.rules));
    let budget = MAX_DIFF_CHARS.saturating_sub(header.chars().count() + 200);
    if budget < MIN_BUDGET_CHARS {
        return CheckResult::status(
            "failed",
            "The rules are too long to send with any code. Switch some off and try again.",
        );
    }
    let source = Source {
        mode: &mode,
        snapshot: &snapshot,
        range: &range,
        budget,
    };

    let mut base = CheckResult::status("failed", "");
    base.message = None;
    base.skipped_binary = range.skipped_binary.clone();
    let walk =
        |paths: &[String], sink: &mut dyn FnMut(Part) -> ControlFlow<()>| source.each(paths, sink);
    let mut planned = match parts::plan(&walk, &range.files, budget, args.request_id) {
        Ok(Some(plan)) => plan,
        Ok(None) => return cancelled(base),
        Err(e) => return CheckResult::status("failed", e),
    };
    if planned.batches.is_empty() {
        base.status = "nothing".into();
        base.truncated = range.capped;
        base.message = Some(if range.capped {
            "The change was large: the files read had no changed lines, and the rest were not checked."
                .into()
        } else {
            "Nothing to check: the changed files have no changed lines.".into()
        });
        return base;
    }
    if !planned.secrets.is_empty() && !args.accept_secrets {
        base.status = "needsConfirmation".into();
        base.secret_files = planned.secrets.into_iter().map(|hit| hit.path).collect();
        base.message =
            Some("These changes may contain secrets. Send them to Hakiri anyway?".into());
        return base;
    }

    let batches = std::mem::take(&mut planned.batches);
    let total = batches.len();
    let mut found: Vec<Finding> = Vec::new();
    let mut checked = Paths::default();
    let mut failures: Vec<String> = Vec::new();
    let mut not_ready = None;
    let mut stopped_at = None;
    progress(0, total);
    for (index, paths) in batches.iter().enumerate() {
        if session::global().is_cancel_pending(args.request_id) {
            stopped_at = Some(index);
            break;
        }
        let answer = planned.text_of(&walk, paths).and_then(|text| {
            ask(
                args.request_id,
                args.spawner,
                system,
                &format!("{header}{text}"),
                args.tool,
                args.model,
            )
        });
        let judged = match answer {
            Ok(Answer::Text(text)) => findings::parse_findings(&text, args.rules, paths),
            Ok(Answer::NotReady(message)) => {
                not_ready = Some((index, message));
                break;
            }
            Ok(Answer::Cancelled) => {
                stopped_at = Some(index);
                break;
            }
            Err(e) => Err(e),
        };
        match judged {
            Ok(more) => {
                found.extend(more);
                checked.extend(paths);
            }
            Err(why) => {
                base.notes.push(format!(
                    "Batch {} of {total} failed: {why} Not checked: {}.",
                    index + 1,
                    parts::named(paths)
                ));
                failures.push(why);
            }
        }
        progress(index + 1, total);
    }

    base.files = checked.list;
    base.partly_checked = planned.cut.list;
    if base.files.is_empty() {
        if stopped_at.is_some() {
            return cancelled(base);
        }
        if let Some((_, message)) = not_ready {
            base.status = "notReady".into();
            base.message = Some(message);
            return base;
        }
        let first = failures.into_iter().next().unwrap_or_default();
        base.message = Some(if total == 1 {
            base.notes.clear();
            first
        } else {
            format!("All {total} batches failed. {first}")
        });
        return base;
    }
    if let Some(index) = stopped_at {
        base.notes.push(format!(
            "Stopped: batches {} to {total} were not checked.",
            index + 1
        ));
    }
    facts.stopped = stopped_at.is_some();
    facts.failed = !failures.is_empty() || not_ready.is_some();
    facts.file_limit = range.capped;
    if let Some((index, message)) = not_ready {
        base.notes.push(format!(
            "Batches {} to {total} were not checked. {message}",
            index + 1
        ));
    }
    if range.capped {
        base.notes.push(format!(
            "Only the first {MAX_RANGE_FILES} files were checked."
        ));
    }
    base.truncated = !base.notes.is_empty() || !base.partly_checked.is_empty();
    base.status = "done".into();
    let report = report::build(found);
    base.counts = report.counts;
    base.verdict = Some(report.verdict);
    base.file_counts = report.file_counts;
    (base.by_area, base.rules_by_area) = areas::tally(args.rules, &report.rule_counts);
    facts.rule_counts = report.rule_counts;
    base.findings = report.findings;
    base
}
