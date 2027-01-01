//! How the rules of one check differ from those of another, as each area sees it (R9, R10).
//!
//! Only a rule's id, area and severity are compared, so new wording or a new check is no change. A
//! check saves the rules that were in force, so switching one on reads as adding it. A rule with no
//! area is on no graph.

use super::areas::Area;
use super::history::RuleRef;
use super::rules::Severity;
use serde::Serialize;
use std::collections::BTreeMap;

/// Most changes named for one area of one check; the rest are only counted.
pub const MAX_NAMED: usize = 10;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ChangeKind {
    Added,
    Removed,
    MovedIn,
    MovedOut,
    Severity,
}

/// The severity before or after a severity change, or the area a moved rule came from or went to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(untagged)]
pub enum ChangeValue {
    Severity(Severity),
    Area(Area),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RuleChange {
    pub rule: String,
    pub what: ChangeKind,
    pub from: Option<ChangeValue>,
    pub to: Option<ChangeValue>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct ChangeList {
    /// At most [`MAX_NAMED`].
    pub items: Vec<RuleChange>,
    /// Changes left out of `items`.
    pub more: usize,
}

impl ChangeList {
    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }

    fn push(
        &mut self,
        rule: &RuleRef,
        what: ChangeKind,
        from: Option<ChangeValue>,
        to: Option<ChangeValue>,
    ) {
        if self.items.len() < MAX_NAMED {
            self.items.push(RuleChange {
                rule: rule.id.clone(),
                what,
                from,
                to,
            });
        } else {
            self.more += 1;
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct AreaChanges {
    pub security: ChangeList,
    pub health: ChangeList,
    pub efficiency: ChangeList,
}

impl AreaChanges {
    fn of(&mut self, area: Option<Area>) -> Option<&mut ChangeList> {
        area.map(|area| match area {
            Area::Security => &mut self.security,
            Area::Health => &mut self.health,
            Area::Efficiency => &mut self.efficiency,
        })
    }
}

/// The changes from `before` to `after`, in the order of the rule ids, which are compared without
/// case.
pub fn diff(before: &[RuleRef], after: &[RuleRef]) -> AreaChanges {
    let mut rules: BTreeMap<String, (Option<&RuleRef>, Option<&RuleRef>)> = BTreeMap::new();
    for rule in before {
        rules.entry(rule.id.to_ascii_lowercase()).or_default().0 = Some(rule);
    }
    for rule in after {
        rules.entry(rule.id.to_ascii_lowercase()).or_default().1 = Some(rule);
    }

    let mut changes = AreaChanges::default();
    for pair in rules.into_values() {
        match pair {
            (None, Some(new)) => {
                if let Some(list) = changes.of(new.area) {
                    list.push(new, ChangeKind::Added, None, None);
                }
            }
            (Some(old), None) => {
                if let Some(list) = changes.of(old.area) {
                    list.push(old, ChangeKind::Removed, None, None);
                }
            }
            (Some(old), Some(new)) if old.area != new.area => {
                let from = old.area.map(ChangeValue::Area);
                let to = new.area.map(ChangeValue::Area);
                if let Some(list) = changes.of(old.area) {
                    list.push(new, ChangeKind::MovedOut, from, to);
                }
                if let Some(list) = changes.of(new.area) {
                    list.push(new, ChangeKind::MovedIn, from, to);
                }
            }
            (Some(old), Some(new)) if old.severity != new.severity => {
                if let Some(list) = changes.of(new.area) {
                    list.push(
                        new,
                        ChangeKind::Severity,
                        Some(ChangeValue::Severity(old.severity)),
                        Some(ChangeValue::Severity(new.severity)),
                    );
                }
            }
            _ => {}
        }
    }
    changes
}
