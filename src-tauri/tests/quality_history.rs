#![cfg(windows)]

//! Saved check history (R1-R4, A1, A2): what is kept, for how long, and what the views read.

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use tempfile::tempdir;
use tinkerdeck_lib::config::{ConfigStore, FILE_NAME};
use tinkerdeck_lib::features::quality::areas::{area_of, Area};
use tinkerdeck_lib::features::quality::findings::{Counts, Finding};
use tinkerdeck_lib::features::quality::history::{
    overview, page, record, report, save_forgetting_removed, trends, AreasDiffer, CheckKind,
    Finished, ReportState, MAX_MISSED_CHARS, MAX_REPORTS, MAX_SUMMARIES, PAGE_SIZE,
};
use tinkerdeck_lib::features::quality::range::Mode;
use tinkerdeck_lib::features::quality::report::build;
use tinkerdeck_lib::features::quality::rules::{defaults, effective, Rule, Severity};
use tinkerdeck_lib::features::quality::{CheckResult, RunFacts};
use tinkerdeck_lib::model::WorkspaceDef;

fn known() -> Vec<String> {
    vec!["w1".into(), "w2".into()]
}

fn finding(rule: &str, severity: Severity, line: u32) -> Finding {
    Finding {
        rule_id: rule.into(),
        rule_name: None,
        rule_check: None,
        file: "a.rs".into(),
        line,
        severity,
        reason: "Breaks the rule.".into(),
        fix: None,
        area: area_of(rule),
    }
}

/// A finished check as a run would hand it over.
fn done(findings: Vec<Finding>) -> (CheckResult, RunFacts) {
    let built = build(findings);
    let result = CheckResult {
        status: "done".into(),
        message: None,
        findings: built.findings,
        counts: built.counts,
        verdict: Some(built.verdict),
        file_counts: built.file_counts,
        files: vec!["a.rs".into()],
        skipped_binary: Vec::new(),
        secret_files: Vec::new(),
        truncated: false,
        baseline: false,
        notes: Vec::new(),
        partly_checked: Vec::new(),
        by_area: Default::default(),
        rules_by_area: Default::default(),
        included: "all".into(),
        not_saved: None,
    };
    let facts = RunFacts {
        rule_counts: built.rule_counts,
        ..RunFacts::default()
    };
    (result, facts)
}

fn save_with(
    dir: &Path,
    workspace: &str,
    mode: &Mode,
    run: &(CheckResult, RunFacts),
    rules: &[Rule],
) -> Result<Option<String>, String> {
    record(
        dir,
        known,
        workspace,
        &Finished {
            mode,
            result: &run.0,
            facts: &run.1,
            rules,
        },
    )
}

fn save(dir: &Path, mode: &Mode, run: &(CheckResult, RunFacts)) -> String {
    save_with(dir, "w1", mode, run, &defaults())
        .expect("saved")
        .expect("an entry")
}

fn total(dir: &Path, workspace: &str) -> usize {
    page(dir, &known(), workspace, 1).expect("page").total
}

fn index_of(dir: &Path) -> PathBuf {
    dir.join("quality-history").join("w1").join("index.json")
}

fn reports_of(dir: &Path) -> PathBuf {
    dir.join("quality-history").join("w1").join("reports")
}

fn one_high() -> (CheckResult, RunFacts) {
    done(vec![finding("no-injection", Severity::High, 1)])
}

// ------------------------------------------------------------------------------ R1 saving

#[test]
fn r1_every_kind_of_finished_check_is_saved_and_reads_back_whole() {
    let dir = tempdir().expect("dir");
    assert_eq!(total(dir.path(), "w1"), 0, "history starts empty");
    for mode in [
        Mode::Uncommitted,
        Mode::Since("abc123".into()),
        Mode::Baseline,
    ] {
        let run = one_high();
        let id = save(dir.path(), &mode, &run);
        // Every read comes from disk, as after a restart.
        let saved = report(dir.path(), &known(), "w1", &id).expect("report");
        assert_eq!(saved.state, ReportState::Full);
        assert_eq!(saved.result, Some(run.0));
        assert!(saved.entry.expect("entry").summary.finished_at > 0);
    }
    let listed = page(dir.path(), &known(), "w1", 1).expect("page").entries;
    let kinds: Vec<_> = listed
        .iter()
        .map(|e| (e.summary.mode, e.summary.commit.as_deref()))
        .collect();
    assert_eq!(
        kinds,
        [
            (CheckKind::Baseline, None),
            (CheckKind::Since, Some("abc123")),
            (CheckKind::Uncommitted, None),
        ]
    );
    assert_eq!(total(dir.path(), "w2"), 0, "workspaces never mix");
}

#[test]
fn r1_a_check_without_a_report_or_of_a_removed_workspace_saves_nothing() {
    let dir = tempdir().expect("dir");
    let (mut result, facts) = one_high();
    for status in [
        "failed",
        "cancelled",
        "notReady",
        "nothing",
        "skipped",
        "needsConfirmation",
    ] {
        result.status = status.into();
        let run = (result.clone(), facts.clone());
        let saved = save_with(dir.path(), "w1", &Mode::Baseline, &run, &defaults());
        assert_eq!(saved, Ok(None), "{status}");
    }
    let removed = save_with(
        dir.path(),
        "gone",
        &Mode::Baseline,
        &one_high(),
        &defaults(),
    );
    assert_eq!(removed, Ok(None));
    assert!(!dir.path().join("quality-history").exists());
}

#[test]
fn r1_checks_of_two_workspaces_finishing_together_are_both_saved_and_rules_are_untouched() {
    let dir = tempdir().expect("dir");
    let rules_file = dir.path().join("quality-rules.json");
    fs::write(&rules_file, "the user's rules").expect("rules");
    std::thread::scope(|scope| {
        for workspace in ["w1", "w2"] {
            let path = dir.path();
            scope.spawn(move || {
                for _ in 0..5 {
                    save_with(path, workspace, &Mode::Baseline, &one_high(), &defaults())
                        .expect("saved");
                }
            });
        }
    });
    assert_eq!((total(dir.path(), "w1"), total(dir.path(), "w2")), (5, 5));
    assert_eq!(
        fs::read_to_string(rules_file).expect("rules"),
        "the user's rules"
    );
}

// ------------------------------------------------------------------------------ R2 bounds

#[test]
fn r2_only_the_newest_reports_are_kept_and_older_checks_keep_their_summary() {
    let dir = tempdir().expect("dir");
    let mut stopped = one_high();
    stopped.1.stopped = true;
    let oldest = save(dir.path(), &Mode::Since("first".into()), &stopped);
    let second = save(dir.path(), &Mode::Uncommitted, &one_high());
    for _ in 2..=MAX_REPORTS {
        save(dir.path(), &Mode::Uncommitted, &one_high());
    }

    assert_eq!(total(dir.path(), "w1"), MAX_REPORTS + 1);
    assert_eq!(
        fs::read_dir(reports_of(dir.path()))
            .expect("reports")
            .count(),
        MAX_REPORTS
    );
    let old = report(dir.path(), &known(), "w1", &oldest).expect("old");
    assert_eq!((old.state, old.result), (ReportState::SummaryOnly, None));
    let entry = old.entry.expect("summary");
    assert_eq!(entry.summary.counts.high, 1);
    assert_eq!(entry.summary.by_area.security.high, 1);
    assert_eq!(entry.summary.commit.as_deref(), Some("first"));
    assert!(entry.summary.stopped);
    assert_eq!(
        (
            entry.rules_by_area.security,
            entry.rules_by_area.health,
            entry.rules_by_area.efficiency
        ),
        (2, 3, 3)
    );
    let kept = report(dir.path(), &known(), "w1", &second).expect("second");
    assert_eq!(kept.state, ReportState::Full);
}

#[test]
fn r2_r4_past_a_thousand_checks_the_oldest_is_gone() {
    let dir = tempdir().expect("dir");
    let first = save(dir.path(), &Mode::Baseline, &one_high());
    // Fill the index from its one real entry rather than running a thousand saves.
    let mut index: serde_json::Value =
        serde_json::from_slice(&fs::read(index_of(dir.path())).expect("index")).expect("json");
    let template = index["entries"][0].clone();
    let mut entries: Vec<serde_json::Value> = (1..MAX_SUMMARIES)
        .map(|n| {
            let mut entry = template.clone();
            entry["id"] = format!("filler{n}").into();
            entry
        })
        .collect();
    entries.push(template);
    index["entries"] = entries.into();
    fs::write(index_of(dir.path()), index.to_string()).expect("index");
    assert_eq!(total(dir.path(), "w1"), MAX_SUMMARIES);

    save(dir.path(), &Mode::Baseline, &one_high());

    assert_eq!(total(dir.path(), "w1"), MAX_SUMMARIES);
    let gone = report(dir.path(), &known(), "w1", &first).expect("trimmed");
    assert_eq!(
        (gone.state, gone.entry, gone.result),
        (ReportState::Gone, None, None)
    );
    let last = page(dir.path(), &known(), "w1", usize::MAX).expect("last");
    assert_eq!(
        last.entries.last().expect("oldest kept").summary.id,
        "filler999"
    );
}

#[test]
fn r2_what_was_not_checked_stays_short_however_many_files_were_missed() {
    let dir = tempdir().expect("dir");
    let mut run = one_high();
    run.0.notes = vec!["Only the first 5000 files were checked.".into()];
    run.0.partly_checked = (0..4_000).map(|n| format!("src/big{n}.rs")).collect();
    save(dir.path(), &Mode::Baseline, &run);
    run.0.notes = vec!["é".repeat(2_000)];
    run.0.partly_checked = Vec::new();
    save(dir.path(), &Mode::Baseline, &run);

    let entries = page(dir.path(), &known(), "w1", 1).expect("page").entries;
    let long_note = &entries[0].summary.missed;
    assert!(long_note.chars().count() <= MAX_MISSED_CHARS + 1);
    let many = &entries[1].summary.missed;
    assert!(
        many.starts_with("Only the first 5000 files were checked. Partly checked: src/big0.rs, ")
    );
    assert!(many.ends_with(" more"), "{many}");
    assert!(many.chars().count() < MAX_MISSED_CHARS + 20);
    assert!(entries[1].summary.partly);
}

fn workspaces(ids: &[&str]) -> Vec<WorkspaceDef> {
    ids.iter()
        .map(|id| WorkspaceDef {
            id: id.to_string(),
            name: id.to_string(),
            root: format!("C:/{id}"),
            ..Default::default()
        })
        .collect()
}

fn ids_of(store: &RefCell<ConfigStore>) -> Vec<String> {
    let store = store.borrow();
    let list = &store.config().workspaces;
    list.iter().map(|w| w.id.clone()).collect()
}

/// Save a new workspace list the way the window's command does.
fn save_list(dir: &Path, store: &RefCell<ConfigStore>, list: &[&str]) -> Result<(), String> {
    save_forgetting_removed(
        dir,
        || ids_of(store),
        || store.borrow_mut().set_workspaces(workspaces(list)),
    )
}

fn history_of(dir: &Path, workspace: &str) -> bool {
    dir.join("quality-history").join(workspace).exists()
}

#[test]
fn r2_saving_a_removal_deletes_that_workspaces_history_at_once() {
    let dir = tempdir().expect("dir");
    let store = RefCell::new(ConfigStore::load(dir.path()));
    save_list(dir.path(), &store, &["w1", "w2"]).expect("added");
    save(dir.path(), &Mode::Baseline, &one_high());
    save_with(dir.path(), "w2", &Mode::Baseline, &one_high(), &defaults()).expect("saved");

    save_list(dir.path(), &store, &["w2"]).expect("removed");
    assert!(!history_of(dir.path(), "w1"));
    assert!(history_of(dir.path(), "w2"));
    // The last workspace too, with no later read or check to notice it.
    save_list(dir.path(), &store, &[]).expect("removed");
    assert!(!history_of(dir.path(), "w2"));

    let none: Vec<String> = Vec::new();
    assert!(page(dir.path(), &none, "w1", 1).is_err());
    assert!(trends(dir.path(), &none, "w1").is_err());
    assert!(report(dir.path(), &none, "w1", "x").is_err());
}

#[test]
fn r1_r2_a_config_recovered_from_its_backup_deletes_no_history() {
    let dir = tempdir().expect("dir");
    let mut first = ConfigStore::load(dir.path());
    first.set_workspaces(workspaces(&["w2"])).expect("saved");
    // The backup is the save before this one, so it does not know w1.
    first
        .set_workspaces(workspaces(&["w1", "w2"]))
        .expect("saved");
    save(dir.path(), &Mode::Baseline, &one_high());
    fs::write(dir.path().join(FILE_NAME), "{ damaged").expect("damage");

    let store = RefCell::new(ConfigStore::load(dir.path()));
    let recovered = ids_of(&store);
    assert_eq!(recovered, ["w2"]);
    page(dir.path(), &recovered, "w2", 1).expect("page");
    trends(dir.path(), &recovered, "w2").expect("trends");
    let run = one_high();
    let finished = Finished {
        mode: &Mode::Baseline,
        result: &run.0,
        facts: &run.1,
        rules: &defaults(),
    };
    record(dir.path(), || recovered.clone(), "w2", &finished).expect("saved");
    assert!(save_list(dir.path(), &store, &[]).is_err(), "locked");
    assert!(history_of(dir.path(), "w1") && history_of(dir.path(), "w2"));
    // Accepting the backup and saving it is not a removal of w1 either.
    store.borrow_mut().acknowledge().expect("continue");
    save_list(dir.path(), &store, &["w2"]).expect("saved");
    assert_eq!(total(dir.path(), "w1"), 1);
}

#[test]
fn r2_the_windows_workspace_save_is_the_one_that_deletes_removed_history() {
    const LIB: &str = include_str!("../src/lib.rs");
    const SHELLS: &str = include_str!("../src/features/quality/history_commands.rs");
    assert!(LIB.contains("features::quality::history_commands::forget_removed("));
    assert!(LIB.contains("commands::save_workspaces,"));
    // The wrapper picks the command out by name.
    assert!(SHELLS.contains(r#"invoke.message.command() == "save_workspaces""#));
    assert!(SHELLS.contains("history::save_forgetting_removed("));
}

#[test]
fn r2_a_workspace_id_that_is_no_file_name_stays_inside_the_history_folder() {
    let dir = tempdir().expect("dir");
    let ids: Vec<String> = ["..\\..", "Shop One", "con"].map(String::from).to_vec();
    for id in &ids {
        let run = one_high();
        let finished = Finished {
            mode: &Mode::Baseline,
            result: &run.0,
            facts: &run.1,
            rules: &defaults(),
        };
        record(dir.path(), || ids.clone(), id, &finished).expect("saved");
    }
    for id in &ids {
        assert_eq!(page(dir.path(), &ids, id, 1).expect("page").total, 1);
    }
    let folders = fs::read_dir(dir.path().join("quality-history"))
        .expect("history")
        .count();
    assert_eq!(folders, ids.len());
}

// ------------------------------------------------------------------------------ R3 trends

#[test]
fn r3_only_whole_checks_of_the_project_are_plotted_oldest_first() {
    let dir = tempdir().expect("dir");
    let first = save(dir.path(), &Mode::Baseline, &one_high());
    save(dir.path(), &Mode::Uncommitted, &one_high());
    save(dir.path(), &Mode::Since("abc".into()), &one_high());
    let mut stopped = one_high();
    stopped.1.stopped = true;
    save(dir.path(), &Mode::Baseline, &stopped);
    let mut failed = one_high();
    failed.1.failed = true;
    save(dir.path(), &Mode::Baseline, &failed);
    let mut capped = one_high();
    capped.1.file_limit = true;
    capped.0.notes = vec!["Only the first 5000 files were checked.".into()];
    let last = save(dir.path(), &Mode::Baseline, &capped);

    let points = trends(dir.path(), &known(), "w1").expect("trends");
    let ids: Vec<&str> = points.iter().map(|p| p.id.as_str()).collect();
    assert_eq!(ids, [first.as_str(), last.as_str()]);
    assert!(!points[0].partly);
    assert!(points[1].partly);
    assert!(points[1].missed.contains("first 5000 files"));
    assert_eq!(total(dir.path(), "w1"), 6, "all are still listed");
    let listed = page(dir.path(), &known(), "w1", 1).expect("page").entries;
    assert!(listed[1].summary.failed && listed[2].summary.stopped);
}

#[test]
fn r3_an_area_with_no_rules_is_a_gap_not_a_zero() {
    let dir = tempdir().expect("dir");
    let security_off = vec!["no-hardcoded-secrets".into(), "no-injection".into()];
    let rules = effective(&[], &security_off, &[]);
    let run = done(vec![finding("no-injection", Severity::High, 1)]);
    save_with(dir.path(), "w1", &Mode::Baseline, &run, &rules).expect("saved");

    let points = trends(dir.path(), &known(), "w1").expect("trends");
    assert_eq!(points[0].security, None);
    assert_eq!(points[0].health, Some(Counts::default()));
    // A finding of a rule that was not in force is not lost.
    assert_eq!(points[0].unsorted.high, 1);
}

// ------------------------------------------------------------------------------ R4 pages

#[test]
fn r4_pages_hold_twenty_newest_first_without_opening_a_report() {
    let dir = tempdir().expect("dir");
    for n in 0..PAGE_SIZE {
        save(dir.path(), &Mode::Since(format!("c{n}")), &one_high());
    }
    let one = page(dir.path(), &known(), "w1", 2).expect("page");
    assert_eq!((one.page, one.pages, one.entries.len()), (1, 1, 20));

    for n in PAGE_SIZE..45 {
        save(dir.path(), &Mode::Since(format!("c{n}")), &one_high());
    }
    for file in fs::read_dir(reports_of(dir.path())).expect("reports") {
        fs::write(file.expect("file").path(), "damaged").expect("damage");
    }
    let mut seen = Vec::new();
    for (number, size) in [(1, 20), (2, 20), (3, 5)] {
        let shown = page(dir.path(), &known(), "w1", number).expect("page");
        assert_eq!((shown.page, shown.pages, shown.total), (number, 3, 45));
        assert_eq!(shown.entries.len(), size);
        seen.extend(shown.entries.into_iter().map(|e| e.summary.commit));
    }
    let newest_first: Vec<_> = (0..45).rev().map(|n| Some(format!("c{n}"))).collect();
    assert_eq!(seen, newest_first);

    let id = page(dir.path(), &known(), "w1", 1).expect("page").entries[0]
        .summary
        .id
        .clone();
    assert!(report(dir.path(), &known(), "w1", &id).is_err());
}

// ------------------------------------------------------------------------------ A1 areas

#[test]
fn a1_every_shipped_rule_has_an_area_and_its_findings_are_counted_there() {
    let mut per_area: BTreeMap<&str, u32> = BTreeMap::new();
    for rule in defaults() {
        let name = match area_of(&rule.id).expect("every shipped rule has an area") {
            Area::Security => "security",
            Area::Health => "health",
            Area::Efficiency => "efficiency",
        };
        *per_area.entry(name).or_default() += 1;
    }
    assert_eq!(
        per_area,
        BTreeMap::from([("security", 2), ("health", 3), ("efficiency", 3)])
    );
    assert_eq!(area_of("NO-INJECTION"), Some(Area::Security));
    assert_eq!(area_of("my-own-rule"), None);

    let dir = tempdir().expect("dir");
    let mut findings: Vec<Finding> = defaults()
        .iter()
        .zip(1..)
        .map(|(rule, line)| finding(&rule.id, Severity::Low, line))
        .collect();
    findings.push(finding("my-own-rule", Severity::Medium, 20));
    let mut rules = defaults();
    rules.push(Rule {
        id: "my-own-rule".into(),
        area: None,
        ..defaults()[0].clone()
    });
    save_with(dir.path(), "w1", &Mode::Baseline, &done(findings), &rules).expect("saved");

    let points = trends(dir.path(), &known(), "w1").expect("trends");
    assert_eq!(points[0].security.map(|c| c.low), Some(2));
    assert_eq!(points[0].health.map(|c| c.low), Some(3));
    assert_eq!(points[0].efficiency.map(|c| c.low), Some(3));
    assert_eq!(points[0].unsorted.medium, 1);
}

// ------------------------------------------------------------------------------ R9 overview

/// A whole-project check, changed as a run that missed something would be.
fn baseline(dir: &Path, rules: &[Rule], change: impl FnOnce(&mut RunFacts)) -> String {
    let mut run = one_high();
    change(&mut run.1);
    save_with(dir, "w1", &Mode::Baseline, &run, rules)
        .expect("saved")
        .expect("an entry")
}

#[test]
fn r9_the_overview_compares_the_two_newest_whole_checks_that_count() {
    let dir = tempdir().expect("dir");
    let empty = overview(dir.path(), &known(), "w1").expect("overview");
    assert_eq!((empty.latest, empty.previous), (None, None));
    assert!(!empty.newer_not_counted);

    let first = baseline(dir.path(), &defaults(), |_| {});
    let second = baseline(dir.path(), &defaults(), |_| {});
    save(dir.path(), &Mode::Uncommitted, &one_high());
    save(dir.path(), &Mode::Since("abc".into()), &one_high());
    let seen = overview(dir.path(), &known(), "w1").expect("overview");
    assert_eq!(seen.latest.expect("latest").summary.id, second);
    assert_eq!(seen.previous.expect("previous").summary.id, first);
    assert!(
        !seen.newer_not_counted,
        "smaller checks are not whole-project checks"
    );
    assert_eq!(seen.rules_differ, AreasDiffer::default());
}

#[test]
fn r9_a_newer_stopped_or_failed_whole_check_is_not_counted_and_says_so() {
    for stop in [true, false] {
        let dir = tempdir().expect("dir");
        let miss = |facts: &mut RunFacts| {
            facts.stopped = stop;
            facts.failed = !stop;
        };
        baseline(dir.path(), &defaults(), miss);
        let none = overview(dir.path(), &known(), "w1").expect("overview");
        assert_eq!(none.latest, None);
        assert!(none.newer_not_counted);

        let good = baseline(dir.path(), &defaults(), |_| {});
        let seen = overview(dir.path(), &known(), "w1").expect("overview");
        assert!(!seen.newer_not_counted, "an older one is of no interest");

        baseline(dir.path(), &defaults(), miss);
        let kept = overview(dir.path(), &known(), "w1").expect("overview");
        assert_eq!(kept.latest, seen.latest);
        assert_eq!(kept.latest.expect("latest").summary.id, good);
        assert!(kept.newer_not_counted);
    }
}

#[test]
fn r9_rules_that_differ_are_said_for_the_areas_they_belong_to() {
    let dir = tempdir().expect("dir");
    let differ = |rules: &[Rule]| {
        baseline(dir.path(), rules, |_| {});
        overview(dir.path(), &known(), "w1")
            .expect("overview")
            .rules_differ
    };
    let mut rules = defaults();
    differ(&rules);
    // Only words and the case of an id change: the same rules.
    for rule in &mut rules {
        rule.text.push_str(" Reworded.");
        rule.id = rule.id.to_ascii_uppercase();
    }
    assert_eq!(differ(&rules), AreasDiffer::default());

    // A rule moves from Security to Health; Efficiency is untouched.
    rules
        .iter_mut()
        .find(|r| r.area == Some(Area::Security))
        .expect("a security rule")
        .area = Some(Area::Health);
    let moved = AreasDiffer {
        security: true,
        health: true,
        efficiency: false,
    };
    assert_eq!(differ(&rules), moved);

    let only_efficiency = AreasDiffer {
        efficiency: true,
        ..AreasDiffer::default()
    };
    let rule = rules
        .iter_mut()
        .find(|r| r.area == Some(Area::Efficiency))
        .expect("an efficiency rule");
    rule.severity = if rule.severity == Severity::Low {
        Severity::High
    } else {
        Severity::Low
    };
    assert_eq!(differ(&rules), only_efficiency, "severity");

    let gone = rules
        .iter()
        .position(|r| r.area == Some(Area::Efficiency))
        .expect("an efficiency rule");
    rules.remove(gone);
    assert_eq!(differ(&rules), only_efficiency, "removed");
}

#[test]
fn r10_a_trend_point_carries_the_changes_since_the_point_before() {
    let dir = tempdir().expect("dir");
    let mut rules = defaults();
    baseline(dir.path(), &rules, |_| {});
    // Only the words and the check change: no mark.
    rules[0].text.push_str(" Reworded.");
    rules[0].check.push_str(" Reworded.");
    baseline(dir.path(), &rules, |_| {});
    let mut added = rules[0].clone();
    added.id = "new-security-rule".into();
    added.area = Some(Area::Security);
    rules.push(added);
    baseline(dir.path(), &rules, |_| {});
    baseline(dir.path(), &rules, |_| {});

    let points = trends(dir.path(), &known(), "w1").expect("trends");
    let named: Vec<Vec<&str>> = points
        .iter()
        .map(|point| {
            let changes = &point.changes;
            [&changes.security, &changes.health, &changes.efficiency]
                .iter()
                .flat_map(|list| list.items.iter().map(|change| change.rule.as_str()))
                .collect()
        })
        .collect();
    // No mark for the first point, for new wording or for the same rules again.
    let expected: [&[&str]; 4] = [&[], &[], &["new-security-rule"], &[]];
    assert_eq!(named, expected);
}

#[test]
fn r9_r11_a_damaged_history_gives_no_overview_and_stays_as_it_is() {
    let dir = tempdir().expect("dir");
    baseline(dir.path(), &defaults(), |_| {});
    fs::write(index_of(dir.path()), b"{ not json").expect("damage");
    let problem = overview(dir.path(), &known(), "w1").expect_err("unreadable");
    assert!(problem.contains("could not be read"), "{problem}");
    assert_eq!(
        fs::read(index_of(dir.path())).expect("index"),
        b"{ not json"
    );
    // The damage is one workspace's own.
    assert!(overview(dir.path(), &known(), "w2").is_ok());
    assert!(overview(dir.path(), &known(), "gone").is_err());
}

#[test]
fn r11_an_interrupted_save_leaves_the_previously_saved_history_readable() {
    let dir = tempdir().expect("dir");
    let first = save(dir.path(), &Mode::Baseline, &one_high());
    let index = index_of(dir.path());
    let saved_index = fs::read(&index).expect("index");
    let tmp = index.with_file_name("index.json.tmp");
    let assert_still_readable = || {
        assert_eq!(fs::read(&index).expect("index"), saved_index);
        let listed = page(dir.path(), &known(), "w1", 1).expect("page");
        assert_eq!(listed.total, 1);
        assert_eq!(listed.entries[0].summary.id, first);
        let shown = overview(dir.path(), &known(), "w1").expect("overview");
        assert_eq!(shown.latest.expect("latest").summary.id, first);
    };

    // The app closed in the middle of writing the next index.
    fs::write(&tmp, b"half an ind").expect("partial write");
    assert_still_readable();

    // The next write of the index fails: a directory is where its temporary file goes.
    fs::remove_file(&tmp).expect("remove");
    fs::create_dir(&tmp).expect("block");
    let next = save_with(dir.path(), "w1", &Mode::Baseline, &one_high(), &defaults());
    assert!(next.expect_err("not saved").contains("Could not write"));
    assert_still_readable();
}

// ------------------------------------------------------------------- A2 unreadable history

#[test]
fn a2_an_unreadable_history_is_reported_and_never_written_over() {
    for damaged in ["{ not json", r#"{"version":99,"ruleSets":{},"entries":[]}"#] {
        let dir = tempdir().expect("dir");
        let first = save(dir.path(), &Mode::Baseline, &one_high());
        fs::write(index_of(dir.path()), damaged).expect("damage");

        let saved = save_with(dir.path(), "w1", &Mode::Baseline, &one_high(), &defaults());
        assert!(saved.expect_err("refused").contains("left untouched"));
        assert!(page(dir.path(), &known(), "w1", 1).is_err(), "not 'empty'");
        assert!(trends(dir.path(), &known(), "w1").is_err());
        assert!(report(dir.path(), &known(), "w1", &first).is_err());
        assert_eq!(
            fs::read(index_of(dir.path())).expect("index"),
            damaged.as_bytes()
        );
        assert_eq!(
            fs::read_dir(reports_of(dir.path()))
                .expect("reports")
                .count(),
            1
        );
    }
}
