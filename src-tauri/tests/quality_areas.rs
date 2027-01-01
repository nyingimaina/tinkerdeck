#![cfg(windows)]

//! Rule areas (R5-R8, A4): the shipped areas, the developer's and the AI's rules, old rule files and
//! the per-area tallies. Sorting by Hakiri is tested in `quality.rs`, beside the Hakiri stub.

use std::collections::BTreeMap;
use std::fs;
use tempfile::{tempdir, TempDir};
use tinkerdeck_lib::features::quality::areas::{tally, Area, AreaCounts, AreaRules};
use tinkerdeck_lib::features::quality::commands::{admit_check, admit_sort, rules_view, save_rule};
use tinkerdeck_lib::features::quality::findings::Counts;
use tinkerdeck_lib::features::quality::history::{page, record, report, Finished};
use tinkerdeck_lib::features::quality::range::Mode;
use tinkerdeck_lib::features::quality::report::Verdict;
use tinkerdeck_lib::features::quality::rules::{defaults, Rule, RuleInput};
use tinkerdeck_lib::features::quality::stack::STACK_SYSTEM_PROMPT;
use tinkerdeck_lib::features::quality::starter::{self, parse_starter, STARTER_SYSTEM_PROMPT};
use tinkerdeck_lib::features::quality::store::RuleStore;
use tinkerdeck_lib::features::quality::{CheckResult, RunFacts};

fn input(id: &str, area: Option<&str>) -> RuleInput {
    RuleInput {
        id: Some(id.into()),
        text: Some("Keep it simple.".into()),
        severity: Some("low".into()),
        check: Some("A changed line is needlessly complex.".into()),
        area: area.map(str::to_string),
    }
}

fn known() -> Vec<String> {
    vec!["w1".into()]
}

fn store_file(text: &str) -> TempDir {
    let dir = tempdir().expect("dir");
    fs::write(dir.path().join("quality-rules.json"), text).expect("rules file");
    dir
}

fn area_in(rules: &[Rule], id: &str) -> Option<Area> {
    rules.iter().find(|rule| rule.id == id).expect("rule").area
}

#[test]
fn r7_built_in_rules_come_sorted_into_their_areas() {
    let rules = defaults();
    for (area, ids) in [
        (
            Area::Security,
            &["no-hardcoded-secrets", "no-injection"][..],
        ),
        (
            Area::Efficiency,
            &[
                "no-unbounded-work",
                "no-unreleased-resources",
                "small-server-limits",
            ],
        ),
        (
            Area::Health,
            &[
                "no-swallowed-errors",
                "no-debug-leftovers",
                "no-duplicated-code",
            ],
        ),
    ] {
        for id in ids {
            assert_eq!(area_in(&rules, id), Some(area), "{id}");
        }
    }
    assert!(rules.iter().all(|rule| rule.area.is_some()));
}

#[test]
fn r7_a_rule_the_developer_saves_needs_an_area_and_keeps_the_one_picked() {
    let dir = tempdir().expect("dir");
    for scope in ["global", "workspace"] {
        for area in [None, Some(""), Some("speed")] {
            let refused = save_rule(
                dir.path(),
                &known(),
                scope,
                "w1",
                None,
                &input("mine", area),
            )
            .expect_err("no area");
            assert!(refused.contains("an area"), "{refused}");
        }
    }
    assert!(!dir.path().join("quality-rules.json").exists());

    let w = known();
    save_rule(
        dir.path(),
        &w,
        "workspace",
        "w1",
        None,
        &input("mine", Some("Security")),
    )
    .expect("saved");
    save_rule(
        dir.path(),
        &w,
        "workspace",
        "w1",
        Some("mine"),
        &input("mine", Some("efficiency")),
    )
    .expect("changed");
    let restarted = rules_view(dir.path(), &w, "w1").expect("view");
    assert_eq!(restarted.workspace[0].area, Some(Area::Efficiency));
}

#[test]
fn r7_rules_saved_before_areas_load_whole_and_switches_and_marks_stay() {
    let dir = store_file(
        r#"{"version":1,
            "globalRules":[{"id":"old-global","text":"t","severity":"low","check":"c"},
                           {"id":"odd","text":"t","severity":"low","check":"c","area":"speed"}],
            "disabledDefaults":["no-debug-leftovers"],
            "workspaces":{"w1":{"rules":[{"id":"old-own","text":"t","severity":"high","check":"c"}],
                                "starterDone":true,"stackDone":true}}}"#,
    );
    let store = RuleStore::load(dir.path());
    assert_eq!(store.problem(), None);
    assert_eq!(area_in(store.global_rules(), "old-global"), None);
    assert_eq!(area_in(store.global_rules(), "odd"), None);
    assert_eq!(area_in(store.workspace_rules("w1"), "old-own"), None);
    assert_eq!(store.disabled_defaults(), ["no-debug-leftovers"]);
    assert!(store.stack_done("w1"));
    assert!(
        !starter::needed(&store, "w1"),
        "AI rules are not written a second time"
    );
}

#[test]
fn a4_an_old_replacement_of_a_built_in_rule_takes_its_area_which_can_still_change() {
    let dir = store_file(
        r#"{"version":1,"globalRules":[{"id":"NO-INJECTION","text":"t","severity":"low","check":"c"}],
            "workspaces":{"w1":{"rules":[{"id":"no-unbounded-work","text":"t","severity":"low","check":"c"}]}}}"#,
    );
    let store = RuleStore::load(dir.path());
    assert_eq!(
        area_in(store.global_rules(), "NO-INJECTION"),
        Some(Area::Security)
    );
    assert_eq!(
        area_in(store.workspace_rules("w1"), "no-unbounded-work"),
        Some(Area::Efficiency)
    );

    // R7: a replacement counts under whatever area the developer leaves it with.
    let view = save_rule(
        dir.path(),
        &known(),
        "global",
        "w1",
        Some("NO-INJECTION"),
        &input("NO-INJECTION", Some("health")),
    )
    .expect("changed");
    assert_eq!(view.global[0].rule.area, Some(Area::Health));
    let active = RuleStore::load(dir.path()).effective("w1");
    assert_eq!(area_in(&active, "NO-INJECTION"), Some(Area::Health));
}

#[test]
fn r7_ai_written_rules_arrive_with_an_area_and_a_bad_one_is_kept_as_none() {
    let rules = parse_starter(
        r#"{"rules":[
            {"id":"a","text":"t","severity":"low","check":"c","area":"security"},
            {"id":"b","text":"t","severity":"low","check":"c","area":"speed"},
            {"id":"c","text":"t","severity":"low","check":"c"}]}"#,
    )
    .expect("all kept");
    let areas: Vec<Option<Area>> = rules.iter().map(|rule| rule.area).collect();
    assert_eq!(areas, [Some(Area::Security), None, None]);

    for prompt in [STARTER_SYSTEM_PROMPT, STACK_SYSTEM_PROMPT] {
        assert!(
            prompt.contains(r#""area":"security|health|efficiency""#),
            "{prompt}"
        );
        assert!(
            prompt.contains("performance problems in the code"),
            "{prompt}"
        );
    }
}

fn low(n: u32) -> Counts {
    Counts {
        low: n,
        ..Counts::default()
    }
}

fn rule(id: &str, area: Option<Area>) -> Rule {
    Rule {
        id: id.into(),
        area,
        ..defaults()[0].clone()
    }
}

#[test]
fn r5_r6_findings_are_counted_by_their_rules_area_and_those_with_none_in_no_area() {
    let rules = [
        rule("Sec", Some(Area::Security)),
        rule("new", None),
        rule("fast", Some(Area::Efficiency)),
    ];
    let counts = BTreeMap::from([
        ("sec".to_string(), low(2)),
        ("new".to_string(), low(3)),
        ("gone".to_string(), low(4)),
    ]);
    let (by_area, in_force) = tally(&rules, &counts);
    assert_eq!(
        by_area,
        AreaCounts {
            security: low(2),
            unsorted: low(7),
            ..AreaCounts::default()
        }
    );
    assert_eq!(
        in_force,
        AreaRules {
            security: 1,
            efficiency: 1,
            unsorted: 1,
            health: 0,
        }
    );
}

#[test]
fn r7_changing_an_area_does_not_change_a_saved_check() {
    let dir = tempdir().expect("dir");
    let mut result: CheckResult = serde_json::from_value(serde_json::json!({
        "status": "done", "message": null, "findings": [],
        "counts": {"high": 0, "medium": 0, "low": 1}, "verdict": "needsAttention",
        "fileCounts": [], "files": [], "skippedBinary": [], "secretFiles": [],
        "truncated": false, "baseline": true, "notes": [], "partlyChecked": [], "included": ""
    }))
    .expect("result");
    let facts = RunFacts {
        rule_counts: BTreeMap::from([("mine".to_string(), low(1))]),
        ..RunFacts::default()
    };
    let save = |result: &CheckResult, area| {
        record(
            dir.path(),
            known,
            "w1",
            &Finished {
                mode: &Mode::Baseline,
                result,
                facts: &facts,
                rules: &[rule("mine", Some(area))],
            },
        )
        .expect("saved");
    };
    save(&result, Area::Health);
    result.message = None;
    save(&result, Area::Security);

    let entries = page(dir.path(), &known(), "w1", 1).expect("page").entries;
    let (newest, oldest) = (&entries[0], &entries[1]);
    assert_eq!(newest.summary.by_area.security, low(1));
    assert_eq!(oldest.summary.by_area.health, low(1));
    assert_eq!(oldest.summary.by_area.security, Counts::default());
    assert_eq!(oldest.rules_by_area.health, 1);
}

#[test]
fn r6_a1_a2_a_check_saved_before_areas_opens_as_good_with_areas_from_its_own_rules() {
    let dir = tempdir().expect("dir");
    // As revision 1 wrote it: "clean", no areas on the findings, no numbers per area.
    let result: CheckResult = serde_json::from_value(serde_json::json!({
        "status": "done", "message": null,
        "findings": [{"ruleId": "Mine", "ruleName": null, "ruleCheck": null, "file": "a.rs",
                      "line": 1, "severity": "low", "reason": "Breaks it.", "fix": null}],
        "counts": {"high": 0, "medium": 0, "low": 0}, "verdict": "clean",
        "fileCounts": [], "files": [], "skippedBinary": [], "secretFiles": [],
        "truncated": false, "baseline": false, "notes": [], "partlyChecked": [], "included": ""
    }))
    .expect("an old report still loads");
    assert_eq!(result.verdict, Some(Verdict::Good));
    assert_eq!(
        serde_json::to_value(Verdict::Good).expect("json"),
        serde_json::json!("good")
    );

    let id = record(
        dir.path(),
        known,
        "w1",
        &Finished {
            mode: &Mode::Uncommitted,
            result: &result,
            facts: &RunFacts::default(),
            rules: &[rule("mine", Some(Area::Health))],
        },
    )
    .expect("saved")
    .expect("entry");
    let saved = report(dir.path(), &known(), "w1", &id).expect("report");
    assert_eq!(
        saved.result.expect("full").findings[0].area,
        Some(Area::Health)
    );
    assert_eq!(saved.entry.expect("entry").summary.verdict, Verdict::Good);
}

#[test]
fn r8_sorting_is_registered_and_waits_while_a_check_runs() {
    const LIB: &str = include_str!("../src/lib.rs");
    assert!(LIB.contains("features::quality::commands::quality_sort_rules,"));

    let running = admit_check().expect("free");
    let busy = admit_sort().err().expect("refused");
    assert_eq!(busy.status, "failed");
    assert!(busy.message.expect("why").contains("not sorted"));
    drop(running);
    assert!(admit_sort().is_ok());
}
