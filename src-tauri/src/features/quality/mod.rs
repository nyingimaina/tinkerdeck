//! Code quality check over changed lines only (R1-R5, revision 1).
//!
//! A check resolves the changed files ([`range`]), builds the bounded git diff with the existing
//! diff builder, screens it for secrets, asks Hakiri to judge it against the active rules
//! ([`rules`], [`store`]) and accepts only strict JSON findings ([`findings`]). Hakiri never decides
//! a verdict: the app only counts what it validated. Plain Rust, testable without a window; the
//! thin `#[tauri::command]` shells live in [`commands`].

pub mod commands;
pub mod findings;
pub mod range;
pub mod report;
pub mod rules;
pub mod starter;
pub mod store;

use crate::features::hakiri::diff::{self, Snapshot};
use crate::features::hakiri::generate::{dialogue, Dialogue};
use crate::features::hakiri::prompt::MAX_PROMPT_CHARS;
use crate::features::hakiri::sidecar::Spawner;
use crate::features::hakiri::{secrets, session, take_chars};
use findings::{Counts, Finding};
use range::{Mode, Resolved};
use report::{FileCounts, Verdict};
use rules::Rule;
use serde::Serialize;
use std::path::Path;

/// The fixed instruction for a check. Hakiri judges lines and never the overall result.
pub const CHECK_SYSTEM_PROMPT: &str = "You review code changes against a list of rules. Judge only \
the added or changed lines of the diff. Reply with JSON only, no other text, in exactly this shape: \
{\"findings\":[{\"rule\":\"<rule id>\",\"file\":\"<path as in the diff>\",\"line\":<line number in \
the new file>,\"severity\":\"high|medium|low\",\"reason\":\"<at most 12 words, active voice>\",\
\"fix\":\"<optional suggested fix, one line, at most 200 characters>\"}]}. \
Never use the words consider or might in a reason. If no rule is broken reply {\"findings\":[]}. Do not give a verdict, a summary or advice.";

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
    let session = session::global().begin(request_id)?;
    let outcome = dialogue(&session, spawner, prompt_text, system, tool, model);
    let cancelled = session.is_cancelled();
    session::global().finish(request_id);
    match outcome {
        Ok(Dialogue::Text(text)) => Ok(Answer::Text(text)),
        Ok(Dialogue::NotReady {
            message,
            next_steps,
        }) => Ok(Answer::NotReady(match next_steps {
            Some(steps) => format!("{message} {steps}"),
            None => message,
        })),
        Ok(Dialogue::Cancelled) => Ok(Answer::Cancelled),
        Err(_) if cancelled => Ok(Answer::Cancelled),
        Err(e) => Err(e),
    }
}

/// The result of one check as the window sees it. `status` is `done`, `nothing`, `skipped`,
/// `failed`, `needsConfirmation`, `notReady` or `cancelled`; only `done` carries findings, and a
/// failed or cancelled check never reads as a clean result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckResult {
    pub status: String,
    pub message: Option<String>,
    pub findings: Vec<Finding>,
    pub counts: Counts,
    /// Computed by the app, only for a `done` check.
    pub verdict: Option<Verdict>,
    pub file_counts: Vec<FileCounts>,
    pub files: Vec<String>,
    pub skipped_binary: Vec<String>,
    pub secret_files: Vec<String>,
    pub truncated: bool,
    /// What kinds of change a check includes, shown beside the run controls.
    pub included: String,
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
            included: range::INCLUDED.into(),
        }
    }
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

/// Run one check: resolve, diff, screen, ask once, validate. Never returns findings unless the
/// answer was valid.
pub fn run_check(args: &CheckArgs<'_>) -> CheckResult {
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
    let range = match range::resolve_snapshot(&snapshot, args.mode) {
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
                "Nothing to check: no changed text files in this range.",
            )
        }
        Ok(Resolved::BadCommit(message)) => return CheckResult::status("failed", message),
        Err(e) => return CheckResult::status("failed", e),
    };
    let built = match args.mode {
        Mode::Uncommitted => {
            diff::collect_diff_renamed(&snapshot, &range.files, &range.renamed_from)
        }
        Mode::Since(commit) => {
            diff::collect_diff_since(&snapshot, commit, &range.files, &range.renamed_from)
        }
    };
    let built = match built {
        Ok(built) => built,
        Err(e) => return CheckResult::status("failed", e),
    };
    let mut base = CheckResult::status("failed", "");
    base.message = None;
    base.files = built.paths.clone();
    base.skipped_binary = range.skipped_binary.clone();
    if built.text.trim().is_empty() {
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
    let hits = secrets::scan(&built.paths, &built.text);
    if !hits.is_empty() && !args.accept_secrets {
        base.status = "needsConfirmation".into();
        base.secret_files = hits.into_iter().map(|hit| hit.path).collect();
        base.message =
            Some("These changes may contain secrets. Send them to Hakiri anyway?".into());
        return base;
    }

    let header = format!("{}\nChanged lines (git diff):\n", rules_block(args.rules));
    let mut diff_text = built.text.clone();
    let room = MAX_PROMPT_CHARS.saturating_sub(header.chars().count() + 200);
    let truncated = range.capped | built.truncated | take_chars(&mut diff_text, room);
    let prompt_text = format!("{header}{diff_text}");
    base.truncated = truncated;

    match ask(
        args.request_id,
        args.spawner,
        CHECK_SYSTEM_PROMPT,
        &prompt_text,
        args.tool,
        args.model,
    ) {
        Ok(Answer::Text(text)) => match findings::parse_findings(&text, args.rules, &built.paths) {
            Ok(found) => {
                base.status = "done".into();
                let report = report::build(found);
                base.counts = report.counts;
                base.verdict = Some(report.verdict);
                base.file_counts = report.file_counts;
                base.findings = report.findings;
                base.message = truncated.then(|| {
                    "The change was large, so only its first part was checked.".to_string()
                });
                base
            }
            Err(e) => {
                base.status = "failed".into();
                base.message = Some(e);
                base
            }
        },
        Ok(Answer::NotReady(message)) => {
            base.status = "notReady".into();
            base.message = Some(message);
            base
        }
        Ok(Answer::Cancelled) => {
            base.status = "cancelled".into();
            base.message = Some("The check was cancelled.".into());
            base
        }
        Err(e) => {
            base.status = "failed".into();
            base.message = Some(e);
            base
        }
    }
}
