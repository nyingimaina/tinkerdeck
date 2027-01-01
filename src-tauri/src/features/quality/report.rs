//! What a finished check reports (R6, R7, R8): the app, never Hakiri, merges the validated findings,
//! counts them and computes the verdict.
//!
//! [`build`] works in this order: sort worst severity first (then file, line, rule), drop duplicates
//! by rule, file and line (keeping the worst), count all that remain, count them per file and per
//! rule, and only then cut the listed findings to [`MAX_FINDINGS`], so cutting never changes a count
//! or the verdict.

use super::findings::{count, Counts, Finding};
use super::rules::Severity;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};

/// Most findings sent to the window, so a runaway answer cannot grow the payload.
pub const MAX_FINDINGS: usize = 500;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Verdict {
    /// Saved as "clean" before the word changed (A1).
    #[serde(alias = "clean")]
    Good,
    NeedsAttention,
    Blocking,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileCounts {
    pub file: String,
    pub high: u32,
    pub medium: u32,
    pub low: u32,
}

impl FileCounts {
    fn total(&self) -> u32 {
        self.high + self.medium + self.low
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Report {
    pub verdict: Verdict,
    pub counts: Counts,
    /// Most findings first, then by path.
    pub file_counts: Vec<FileCounts>,
    /// Counts for each rule, by its id in lower case.
    pub rule_counts: BTreeMap<String, Counts>,
    /// Worst first, then by file; at most [`MAX_FINDINGS`].
    pub findings: Vec<Finding>,
}

fn rank(severity: Severity) -> u8 {
    match severity {
        Severity::High => 0,
        Severity::Medium => 1,
        Severity::Low => 2,
    }
}

pub fn verdict(counts: Counts) -> Verdict {
    if counts.high > 0 {
        Verdict::Blocking
    } else if counts.medium > 0 || counts.low > 0 {
        Verdict::NeedsAttention
    } else {
        Verdict::Good
    }
}

fn per_file(findings: &[Finding]) -> Vec<FileCounts> {
    let mut files: BTreeMap<&str, Counts> = BTreeMap::new();
    for finding in findings {
        files
            .entry(finding.file.as_str())
            .or_default()
            .add(finding.severity);
    }
    let mut out: Vec<FileCounts> = files
        .into_iter()
        .map(|(file, c)| FileCounts {
            file: file.to_string(),
            high: c.high,
            medium: c.medium,
            low: c.low,
        })
        .collect();
    // Stable, so equal totals stay in path order.
    out.sort_by_key(|f| std::cmp::Reverse(f.total()));
    out
}

/// Merge the findings of one check (every batch concatenated) into its report.
pub fn build(mut findings: Vec<Finding>) -> Report {
    findings.sort_by(|a, b| {
        rank(a.severity)
            .cmp(&rank(b.severity))
            .then_with(|| a.file.cmp(&b.file))
            .then_with(|| a.line.cmp(&b.line))
            .then_with(|| a.rule_id.cmp(&b.rule_id))
    });
    let mut seen = HashSet::new();
    findings.retain(|f| seen.insert((f.rule_id.to_ascii_lowercase(), f.file.clone(), f.line)));
    let counts = count(&findings);
    let file_counts = per_file(&findings);
    let mut rule_counts: BTreeMap<String, Counts> = BTreeMap::new();
    for finding in &findings {
        rule_counts
            .entry(finding.rule_id.to_ascii_lowercase())
            .or_default()
            .add(finding.severity);
    }
    findings.truncate(MAX_FINDINGS);
    Report {
        verdict: verdict(counts),
        counts,
        file_counts,
        rule_counts,
        findings,
    }
}
