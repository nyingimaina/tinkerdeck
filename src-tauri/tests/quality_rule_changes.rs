//! Which rule changes mark a trend graph (R9, R10).

#![cfg(windows)]

use serde_json::json;
use tinkerdeck_lib::features::quality::areas::Area;
use tinkerdeck_lib::features::quality::history::RuleRef;
use tinkerdeck_lib::features::quality::rule_changes::{diff, AreaChanges, MAX_NAMED};
use tinkerdeck_lib::features::quality::rules::Severity;

fn rule(id: &str, area: Option<Area>, severity: Severity) -> RuleRef {
    RuleRef {
        id: id.into(),
        area,
        severity,
    }
}

#[test]
fn r10_the_same_rules_in_another_order_or_case_are_no_change() {
    let before = [
        rule("one", Some(Area::Security), Severity::Low),
        rule("two", Some(Area::Health), Severity::High),
    ];
    let after = [
        rule("TWO", Some(Area::Health), Severity::High),
        rule("One", Some(Area::Security), Severity::Low),
    ];
    assert_eq!(diff(&before, &after), AreaChanges::default());
}

#[test]
fn r10_each_change_is_listed_for_the_area_it_affects() {
    let before = [
        rule("gone", Some(Area::Security), Severity::Low),
        rule("harder", Some(Area::Health), Severity::Low),
        rule("moved", Some(Area::Health), Severity::Low),
        rule("sorted", None, Severity::Low),
        rule("loose-gone", None, Severity::Low),
    ];
    let after = [
        rule("harder", Some(Area::Health), Severity::High),
        rule("moved", Some(Area::Efficiency), Severity::High),
        rule("new", Some(Area::Security), Severity::Low),
        rule("sorted", Some(Area::Efficiency), Severity::Low),
        rule("loose-new", None, Severity::Low),
    ];
    let seen = serde_json::to_value(diff(&before, &after)).expect("json");
    let moved =
        |what: &str| json!({"rule": "moved", "what": what, "from": "health", "to": "efficiency"});
    assert_eq!(
        seen,
        json!({
            "security": {"more": 0, "items": [
                {"rule": "gone", "what": "removed", "from": null, "to": null},
                {"rule": "new", "what": "added", "from": null, "to": null},
            ]},
            "health": {"more": 0, "items": [
                {"rule": "harder", "what": "severity", "from": "low", "to": "high"},
                moved("movedOut"),
            ]},
            "efficiency": {"more": 0, "items": [
                moved("movedIn"),
                {"rule": "sorted", "what": "movedIn", "from": null, "to": "efficiency"},
            ]},
        })
    );
}

#[test]
fn r10_a_long_list_of_changes_names_some_and_counts_the_rest() {
    let after: Vec<RuleRef> = (0..MAX_NAMED + 3)
        .map(|n| rule(&format!("r{n:02}"), Some(Area::Health), Severity::Low))
        .collect();
    let changes = diff(&[], &after);
    assert_eq!(changes.health.items.len(), MAX_NAMED);
    assert_eq!(changes.health.more, 3);
    assert!(changes.security.is_empty() && changes.efficiency.is_empty());
}
