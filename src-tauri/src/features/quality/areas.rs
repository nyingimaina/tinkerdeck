//! The three areas, which one each shipped rule has, and the per-area tallies (R5-R7, A1, A3).
//!
//! Every rule carries its own area ([`Rule::area`]); one without is "No area yet" and its findings
//! count towards the whole check but towards no area.

use super::findings::Counts;
use super::rules::Rule;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// The line of the rule-writing prompts that says what each area means.
macro_rules! area_guide {
    () => {
        "Give every rule one area: security (protects data, secrets and access), health \
         (correct, readable and maintainable code) or efficiency (performance problems in the code)."
    };
}
pub(crate) use area_guide;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Area {
    Security,
    Health,
    Efficiency,
}

impl Area {
    pub fn parse(text: &str) -> Option<Area> {
        match text.trim().to_ascii_lowercase().as_str() {
            "security" => Some(Area::Security),
            "health" => Some(Area::Health),
            "efficiency" => Some(Area::Efficiency),
            _ => None,
        }
    }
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

/// The area of the shipped rule with this id (compared without case), if there is one. A saved
/// rule that replaces a shipped one and names no area takes it.
pub fn area_of(rule_id: &str) -> Option<Area> {
    BUILTIN
        .iter()
        .find(|(id, _)| id.eq_ignore_ascii_case(rule_id))
        .map(|(_, area)| *area)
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
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct AreaRules {
    pub security: u32,
    pub health: u32,
    pub efficiency: u32,
    pub unsorted: u32,
}

impl AreaRules {
    /// Count rules by the area each one has.
    pub fn of(areas: impl IntoIterator<Item = Option<Area>>) -> AreaRules {
        let mut out = AreaRules::default();
        for area in areas {
            match area {
                Some(Area::Security) => out.security += 1,
                Some(Area::Health) => out.health += 1,
                Some(Area::Efficiency) => out.efficiency += 1,
                None => out.unsorted += 1,
            }
        }
        out
    }
}

/// The findings and the rules in force, per area. `rule_counts` is keyed by rule id in any case; a
/// finding of a rule that was not in force belongs to no area.
pub fn tally(rules: &[Rule], rule_counts: &BTreeMap<String, Counts>) -> (AreaCounts, AreaRules) {
    let mut by_area = AreaCounts::default();
    for (rule_id, counts) in rule_counts {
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
    (by_area, AreaRules::of(rules.iter().map(|rule| rule.area)))
}
