//! Which of the three areas a rule belongs to (R2, R3, A1).
//!
//! Only the shipped rules have an area. A user rule with a shipped id replaces that rule, so it
//! takes its area; any other rule has none.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Area {
    Security,
    Health,
    Efficiency,
}

const BUILTIN: [(&str, Area); 8] = [
    ("no-hardcoded-secrets", Area::Security),
    ("no-injection", Area::Security),
    ("no-swallowed-errors", Area::Health),
    ("no-debug-leftovers", Area::Health),
    ("no-duplicated-code", Area::Health),
    ("no-unbounded-work", Area::Efficiency),
    ("no-unreleased-resources", Area::Efficiency),
    ("small-server-limits", Area::Efficiency),
];

/// The area of the rule with this id (compared without case), if it has one.
pub fn area_of(rule_id: &str) -> Option<Area> {
    BUILTIN
        .iter()
        .find(|(id, _)| id.eq_ignore_ascii_case(rule_id))
        .map(|(_, area)| *area)
}
