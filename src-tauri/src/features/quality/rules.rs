//! The rule model: id, plain words, severity and check, validated in the core (R3, R4, A1).
//!
//! The window is never trusted: every rule, typed by a person or written by Hakiri, goes through
//! [`RuleInput::validate`], which names exactly what is missing.

use super::areas::{area_of, Area};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Longest rule id, in characters.
pub const MAX_ID_CHARS: usize = 64;
/// Longest wording or check, in characters. A longer one is refused, never silently cut.
pub const MAX_TEXT_CHARS: usize = 300;
/// Most rules held at one level, so the prompt stays bounded.
pub const MAX_RULES_PER_LEVEL: usize = 40;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    High,
    Medium,
    Low,
}

impl Severity {
    pub fn parse(text: &str) -> Option<Severity> {
        match text.trim().to_ascii_lowercase().as_str() {
            "high" => Some(Severity::High),
            "medium" => Some(Severity::Medium),
            "low" => Some(Severity::Low),
            _ => None,
        }
    }
}

/// A complete, valid rule.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rule {
    pub id: String,
    /// The rule in plain words.
    pub text: String,
    pub severity: Severity,
    /// How the rule is judged.
    pub check: String,
    /// `None` is "No area yet".
    #[serde(default)]
    pub area: Option<Area>,
}

/// A rule as typed or generated: every part may be missing until it is validated.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct RuleInput {
    pub id: Option<String>,
    pub text: Option<String>,
    pub severity: Option<String>,
    pub check: Option<String>,
    pub area: Option<String>,
}

fn present(value: &Option<String>) -> Option<String> {
    value
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_string)
}

impl RuleInput {
    /// The parts of a saved or generated JSON rule; one that is absent or not text stays missing.
    pub fn from_json(item: &Value) -> RuleInput {
        let field = |key: &str| item.get(key).and_then(Value::as_str).map(str::to_string);
        RuleInput {
            id: field("id"),
            text: field("text"),
            severity: field("severity"),
            check: field("check"),
            area: field("area"),
        }
    }

    /// Check every part and return the rule, or a message naming what is missing or wrong. A missing
    /// or unknown area is kept as none, so saved files and generated answers still load.
    pub fn validate(&self) -> Result<Rule, String> {
        let id = present(&self.id);
        let text = present(&self.text);
        let check = present(&self.check);
        let severity_text = present(&self.severity);
        let mut missing: Vec<&str> = Vec::new();
        if id.is_none() {
            missing.push("an id");
        }
        if text.is_none() {
            missing.push("its wording (the rule in plain words)");
        }
        if severity_text.is_none() {
            missing.push("a severity");
        }
        if check.is_none() {
            missing.push("a check (how it is judged)");
        }
        if !missing.is_empty() {
            return Err(format!("This rule is missing {}.", missing.join(", ")));
        }
        let (Some(id), Some(text), Some(check), Some(severity_text)) =
            (id, text, check, severity_text)
        else {
            return Err("This rule is incomplete.".into());
        };
        if id.chars().count() > MAX_ID_CHARS
            || !id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        {
            return Err(format!(
                "The rule id must use letters, digits, '-', '_' or '.', at most {MAX_ID_CHARS} characters."
            ));
        }
        if text.chars().count() > MAX_TEXT_CHARS {
            return Err(format!(
                "The rule wording is too long; keep it to {MAX_TEXT_CHARS} characters."
            ));
        }
        if check.chars().count() > MAX_TEXT_CHARS {
            return Err(format!(
                "The rule check is too long; keep it to {MAX_TEXT_CHARS} characters."
            ));
        }
        let severity = Severity::parse(&severity_text)
            .ok_or_else(|| "The severity must be high, medium or low.".to_string())?;
        Ok(Rule {
            id,
            text,
            severity,
            check,
            area: self.area.as_deref().and_then(Area::parse),
        })
    }

    /// [`RuleInput::validate`] for a rule the developer saves, which must also name its area.
    pub fn validate_typed(&self) -> Result<Rule, String> {
        let rule = self.validate()?;
        if rule.area.is_none() {
            return Err("This rule is missing an area (Security, Health or Efficiency).".into());
        }
        Ok(rule)
    }
}

/// The shipped default global rules: a code constant, never stored, never editable.
pub fn defaults() -> Vec<Rule> {
    const DEFAULTS: [(&str, &str, Severity, &str); 8] = [
        (
            "no-hardcoded-secrets",
            "Do not put passwords, keys or tokens in code.",
            Severity::High,
            "A changed line assigns a literal secret, key or token.",
        ),
        (
            "no-swallowed-errors",
            "Do not hide errors with empty catch blocks or ignored results.",
            Severity::Medium,
            "A changed line catches or discards an error without handling or reporting it.",
        ),
        (
            "no-injection",
            "Build queries and commands from safe parameters, not joined user text.",
            Severity::High,
            "A changed line joins user input into a query, command or path.",
        ),
        (
            "no-debug-leftovers",
            "Do not leave debug printing or commented-out code behind.",
            Severity::Low,
            "A changed line adds debug output or commented-out code.",
        ),
        (
            "no-unbounded-work",
            "Bound loops, reads and queries that grow with the data.",
            Severity::Medium,
            "A changed line loads or loops over all data with no limit or paging.",
        ),
        (
            "no-unreleased-resources",
            "Release files, connections, timers and listeners you open.",
            Severity::Medium,
            "A changed line opens a resource that is never closed or removed.",
        ),
        (
            "no-duplicated-code",
            "Do not repeat code (DRY) unless a comment beside it gives a good reason for the duplication.",
            Severity::Medium,
            "A changed line repeats code seen elsewhere in this request with no comment giving a real reason; a bare label such as \"duplicate\" is not a reason.",
        ),
        (
            "small-server-limits",
            "Code must cope with 1,000,000 iterations on a 2 GB EC2 server, above all input/output, network calls, async work and loops. Skip a line already reported by no-unbounded-work.",
            Severity::Medium,
            "Set each finding's severity by effect, not by this rule's: high = could run out of memory or connections, crash or freeze the server at 1,000,000 iterations; medium = finishes but unduly slow; low = wasteful, unlikely to cause trouble.",
        ),
    ];
    DEFAULTS
        .iter()
        .map(|(id, text, severity, check)| Rule {
            id: (*id).into(),
            text: (*text).into(),
            severity: *severity,
            check: (*check).into(),
            area: area_of(id),
        })
        .collect()
}

/// Whether `id` names a shipped default (compared without case).
pub fn is_default(id: &str) -> bool {
    defaults()
        .iter()
        .any(|rule| rule.id.eq_ignore_ascii_case(id))
}

/// The rules a check runs against: switched-on defaults and the user's global rules, with any global
/// rule replaced by a workspace rule of the same id, then the workspace rules (R3).
pub fn effective(user_global: &[Rule], disabled: &[String], workspace: &[Rule]) -> Vec<Rule> {
    let mut rules: Vec<Rule> = defaults()
        .into_iter()
        .filter(|rule| !disabled.iter().any(|id| id.eq_ignore_ascii_case(&rule.id)))
        .filter(|rule| {
            !user_global
                .iter()
                .any(|own| own.id.eq_ignore_ascii_case(&rule.id))
        })
        .chain(user_global.iter().cloned())
        .filter(|rule| {
            !workspace
                .iter()
                .any(|own| own.id.eq_ignore_ascii_case(&rule.id))
        })
        .collect();
    rules.extend(workspace.iter().cloned());
    rules
}
