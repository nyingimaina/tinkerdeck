//! Strict validation of Hakiri's answer to a check (R2, A3).
//!
//! Hakiri must answer with JSON only: `{"findings":[{"rule","file","line","severity","reason"}]}`.
//! Anything else is an error, never a clean result. Hakiri never decides a verdict; the app only
//! counts the validated findings.

use super::areas::Area;
use super::rules::{Rule, Severity};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Longest reason, in words.
pub const MAX_REASON_WORDS: usize = 12;
/// Words that make a reason a suggestion instead of a statement of what is wrong.
const HEDGE_WORDS: [&str; 2] = ["consider", "might"];
/// Longest suggested fix kept, in characters.
pub const MAX_FIX_CHARS: usize = 200;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Finding {
    pub rule_id: String,
    /// The rule's wording, or `None` when Hakiri named an id that is not an active rule.
    pub rule_name: Option<String>,
    /// How that rule is judged, or `None` for an unknown id.
    pub rule_check: Option<String>,
    pub file: String,
    pub line: u32,
    pub severity: Severity,
    pub reason: String,
    /// Hakiri's short suggested fix, on one line, when it sent one.
    pub fix: Option<String>,
    /// The rule's area when it was checked; `None` for an unknown rule or one with no area yet.
    #[serde(default)]
    pub area: Option<Area>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Counts {
    pub high: u32,
    pub medium: u32,
    pub low: u32,
}

impl Counts {
    /// Count one finding of `severity`.
    pub fn add(&mut self, severity: Severity) {
        match severity {
            Severity::High => self.high += 1,
            Severity::Medium => self.medium += 1,
            Severity::Low => self.low += 1,
        }
    }
}

pub fn count(findings: &[Finding]) -> Counts {
    let mut counts = Counts::default();
    for finding in findings {
        counts.add(finding.severity);
    }
    counts
}

fn hedges(reason: &str) -> bool {
    reason
        .split(|c: char| !c.is_alphabetic())
        .any(|word| HEDGE_WORDS.iter().any(|h| word.eq_ignore_ascii_case(h)))
}

fn norm(path: &str) -> String {
    path.trim().replace('\\', "/").to_ascii_lowercase()
}

/// The batch path `file` names, allowing the `./`, `a/` and `b/` prefixes of diff headers. An exact
/// match wins, so a real top folder called `a` or `b` is not mistaken for a prefix.
fn batch_path<'a>(file: &str, batch_files: &'a [String]) -> Option<&'a String> {
    let wanted = norm(file);
    let wanted = wanted.strip_prefix("./").unwrap_or(&wanted);
    let find = |path: &str| batch_files.iter().find(|f| norm(f) == path);
    find(wanted).or_else(|| {
        wanted
            .strip_prefix("a/")
            .or_else(|| wanted.strip_prefix("b/"))
            .and_then(find)
    })
}

/// The suggested fix on one line and cut to [`MAX_FIX_CHARS`]; anything but text is no fix.
fn fix_of(value: Option<&Value>) -> Option<String> {
    let words: Vec<&str> = value?.as_str()?.split_whitespace().collect();
    let line: String = words.join(" ").chars().take(MAX_FIX_CHARS).collect();
    Some(line).filter(|l| !l.is_empty())
}

/// Validate `text` as the findings answer for a batch of `batch_files` judged against `rules`.
///
/// A finding with no file or no positive line is dropped. A file outside the batch, an unknown
/// severity, a missing rule or reason, or a reason that is longer than twelve words or says
/// "consider" or "might" rejects the whole answer, as does any text that is not exactly the findings
/// object. A kept finding carries the batch's own spelling of the path. The optional fix never
/// rejects an answer. All findings are kept: [`super::report::build`] cuts the list after counting.
pub fn parse_findings(
    text: &str,
    rules: &[Rule],
    batch_files: &[String],
) -> Result<Vec<Finding>, String> {
    let bad = |why: &str| format!("Hakiri's answer was not valid findings ({why}).");
    let value: Value = serde_json::from_str(text.trim()).map_err(|_| bad("not JSON"))?;
    let Value::Object(map) = value else {
        return Err(bad("not an object"));
    };
    if map.len() != 1 {
        return Err(bad("unexpected content"));
    }
    let Some(Value::Array(items)) = map.get("findings") else {
        return Err(bad("no findings list"));
    };
    let mut out: Vec<Finding> = Vec::new();
    for item in items {
        let Value::Object(entry) = item else {
            return Err(bad("a finding is not an object"));
        };
        let file = entry
            .get("file")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|f| !f.is_empty());
        let line = entry
            .get("line")
            .and_then(Value::as_u64)
            .filter(|n| *n >= 1)
            .and_then(|n| u32::try_from(n).ok());
        let (Some(file), Some(line)) = (file, line) else {
            continue;
        };
        let severity = entry
            .get("severity")
            .and_then(Value::as_str)
            .and_then(Severity::parse)
            .ok_or_else(|| bad("unknown severity"))?;
        let rule_id = entry
            .get("rule")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|r| !r.is_empty())
            .ok_or_else(|| bad("a finding has no rule"))?;
        let reason = entry
            .get("reason")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|r| !r.is_empty())
            .ok_or_else(|| bad("a finding has no reason"))?;
        if reason.split_whitespace().count() > MAX_REASON_WORDS {
            return Err(bad("a reason is longer than 12 words"));
        }
        if hedges(reason) {
            return Err(bad("a reason says 'consider' or 'might'"));
        }
        let file = batch_path(file, batch_files)
            .ok_or_else(|| bad("a finding names a file that was not checked"))?;
        let rule = rules
            .iter()
            .find(|rule| rule.id.eq_ignore_ascii_case(rule_id));
        out.push(Finding {
            rule_id: rule_id.to_string(),
            rule_name: rule.map(|r| r.text.clone()),
            rule_check: rule.map(|r| r.check.clone()),
            file: file.clone(),
            line,
            severity,
            reason: reason.to_string(),
            fix: fix_of(entry.get("fix")),
            area: rule.and_then(|r| r.area),
        });
    }
    Ok(out)
}
