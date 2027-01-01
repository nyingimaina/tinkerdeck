#![cfg(windows)]

//! Code quality check, revision 1: the change range (R1, A4), strict findings (R2, A3), the rule
//! model and the two-layer store (R3, R4, A1, A2), starter rules (R5) and the plain functions under
//! the commands. Hakiri is a small PowerShell stub, so no real install is needed.

use std::cell::RefCell;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use tempfile::{tempdir, TempDir};
use tinkerdeck_lib::features::hakiri::generate::generate_with_selection_spawner;
use tinkerdeck_lib::features::hakiri::session;
use tinkerdeck_lib::features::hakiri::sidecar::Spawner;
use tinkerdeck_lib::features::quality::areas::Area;
use tinkerdeck_lib::features::quality::commands::{
    admit_check, availability, check_and_record, delete_rule, rules_view, save_rule,
    set_default_enabled,
};
use tinkerdeck_lib::features::quality::findings::{count, parse_findings, Finding, MAX_FIX_CHARS};
use tinkerdeck_lib::features::quality::history;
use tinkerdeck_lib::features::quality::range::{resolve, Mode, Resolved, MAX_RANGE_FILES};
use tinkerdeck_lib::features::quality::report::{build, Verdict, MAX_FINDINGS};
use tinkerdeck_lib::features::quality::rules::{
    defaults, effective, Rule, RuleInput, Severity, MAX_RULES_PER_LEVEL,
};
use tinkerdeck_lib::features::quality::sorting;
use tinkerdeck_lib::features::quality::stack;
use tinkerdeck_lib::features::quality::starter::{describe_stack, generate, needed, parse_starter};
use tinkerdeck_lib::features::quality::store::{AreaChoice, Level, RuleStore};
use tinkerdeck_lib::features::quality::{
    run_check, run_check_recorded, run_check_with_progress, CheckArgs, CheckResult,
};

// -------------------------------------------------------------------------------- fixtures

fn git(dir: &Path, args: &[&str]) {
    let output = Command::new("git")
        .args(args)
        .current_dir(dir)
        .output()
        .expect("git runs");
    assert!(
        output.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
}

fn write(dir: &Path, rel: &str, text: &str) {
    let path = dir.join(rel);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("fixture folder");
    }
    fs::write(path, text).expect("fixture file");
}

fn repo_with(file: &str) -> TempDir {
    let dir = tempdir().expect("temp dir");
    git(dir.path(), &["init", "-q", "-b", "main"]);
    git(dir.path(), &["config", "user.name", "Test"]);
    git(dir.path(), &["config", "user.email", "test@example.com"]);
    git(dir.path(), &["config", "commit.gpgsign", "false"]);
    write(dir.path(), file, "one\n");
    git(dir.path(), &["add", "."]);
    git(dir.path(), &["commit", "-q", "-m", "first"]);
    dir
}

fn input(id: &str, text: &str, severity: &str, check: &str) -> RuleInput {
    RuleInput {
        id: Some(id.into()),
        text: Some(text.into()),
        severity: Some(severity.into()),
        check: Some(check.into()),
        area: Some("health".into()),
    }
}

fn ok_input(id: &str) -> RuleInput {
    input(
        id,
        "Keep it simple.",
        "low",
        "A changed line is needlessly complex.",
    )
}

fn ids(list: &[Rule]) -> Vec<String> {
    list.iter().map(|r| r.id.clone()).collect()
}

fn known(ids: &[&str]) -> Vec<String> {
    ids.iter().map(|s| s.to_string()).collect()
}

const STUB: &str = r#"
param([string]$ConfigPath)
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$cfg = Get-Content -Raw -LiteralPath $ConfigPath | ConvertFrom-Json
function Send($id, $result) {
  $msg = [ordered]@{ jsonrpc = '2.0'; id = $id; result = $result }
  [Console]::Out.WriteLine(($msg | ConvertTo-Json -Compress -Depth 20))
  [Console]::Out.Flush()
}
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if ($line.Trim().Length -eq 0) { continue }
  try { $request = $line | ConvertFrom-Json } catch { continue }
  $id = $request.id
  switch ($request.method) {
    'hello' { Send $id ([ordered]@{}) }
    'setup' {
      $asked = 0
      if (Test-Path -LiteralPath $cfg.capture) { $asked = ([System.IO.File]::ReadAllLines($cfg.capture)).Length }
      if ($cfg.notReady -and $asked -ge [int]$cfg.notReadyAfter) {
        Send $id ([ordered]@{ ready = $false; details = $cfg.notReady; nextSteps = @('Sign in to Hakiri') })
      } else {
        Send $id ([ordered]@{ ready = $true })
      }
    }
    'ask' {
      [System.IO.File]::AppendAllText($cfg.capture, $line + "`n")
      $count = ([System.IO.File]::ReadAllLines($cfg.capture)).Length
      $waits = $cfg.waitFor -and ((-not $cfg.waitFrom) -or ($count -ge $cfg.waitFrom))
      if ($waits -and -not (Test-Path -LiteralPath $cfg.waitFor)) {
        $deadline = (Get-Date).AddSeconds(20)
        while (-not (Test-Path -LiteralPath $cfg.waitFor) -and (Get-Date) -lt $deadline) {
          Start-Sleep -Milliseconds 30
        }
      }
      $text = $cfg.text
      if ($cfg.texts) {
        $index = [Math]::Min($count - 1, $cfg.texts.Count - 1)
        $text = $cfg.texts[$index]
      }
      if ($cfg.failOn -and $line.Contains($cfg.failOn)) { $text = 'not findings' }
      Send $id ([ordered]@{ text = $text })
    }
    'shutdown' { Send $id ([ordered]@{}); exit 0 }
    default { Send $id ([ordered]@{}) }
  }
}
"#;

struct Stub {
    _dir: TempDir,
    script: PathBuf,
    config: PathBuf,
    capture: PathBuf,
}

impl Stub {
    fn answering(text: &str) -> Stub {
        Stub::failing_on(text, "")
    }

    /// Answers `text`, but prose to any request that contains `fail_on`.
    fn failing_on(text: &str, fail_on: &str) -> Stub {
        Stub::building(serde_json::json!({ "text": text, "failOn": fail_on }))
    }

    /// Answers each request in turn from `texts`, repeating the last one.
    fn answering_each(texts: &[&str]) -> Stub {
        Stub::building(serde_json::json!({ "text": "", "texts": texts }))
    }

    /// Hakiri reports it is not ready to answer.
    fn not_ready(details: &str) -> Stub {
        Stub::building(serde_json::json!({ "text": "", "notReady": details }))
    }

    /// Answers `answered` requests with `text`, then reports it is not ready.
    fn not_ready_after(answered: usize, text: &str) -> Stub {
        Stub::building(
            serde_json::json!({ "text": text, "notReady": "Signed out.", "notReadyAfter": answered }),
        )
    }

    /// Answers each request in turn from `texts`, waiting for `gate` before each, so a test can
    /// change the store while Hakiri is working.
    fn answering_each_after_gate(texts: &[&str], gate: &Path) -> Stub {
        Stub::building(serde_json::json!({ "text": "", "texts": texts, "waitFor": gate }))
    }

    fn building(extra: serde_json::Value) -> Stub {
        let dir = tempdir().expect("stub dir");
        let script = dir.path().join("stub.ps1");
        fs::write(&script, STUB).expect("stub script");
        let config = dir.path().join("config.json");
        let capture = dir.path().join("ask.json");
        let mut body = extra;
        body["capture"] = serde_json::json!(capture);
        fs::write(&config, body.to_string()).expect("stub config");
        Stub {
            _dir: dir,
            script,
            config,
            capture,
        }
    }

    /// The raw `ask` request the stub received, so a test can see what Hakiri was sent.
    fn asked(&self) -> String {
        fs::read_to_string(&self.capture).expect("Hakiri was asked")
    }

    /// How many requests Hakiri received.
    fn requests(&self) -> usize {
        fs::read_to_string(&self.capture).map_or(0, |sent| sent.lines().count())
    }

    fn spawner(&self) -> Spawner {
        let script = self.script.to_string_lossy().to_string();
        let config = self.config.to_string_lossy().to_string();
        let args = [
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            script.as_str(),
            config.as_str(),
        ];
        Spawner::command("powershell.exe", &args)
    }
}

fn check(root: &Path, mode: &Mode, rules: &[Rule], id: &str, spawner: &Spawner) -> String {
    let result = run_check(&CheckArgs {
        root,
        mode,
        rules,
        request_id: id,
        accept_secrets: false,
        tool: None,
        model: None,
        spawner,
    });
    format!(
        "{}|{}|{}",
        result.status,
        result.findings.len(),
        result.message.unwrap_or_default()
    )
}

// ------------------------------------------------------------------------------ R1 file limit

#[test]
fn r1_a_change_over_the_file_limit_never_reads_as_a_complete_check() {
    let dir = repo_with("a.rs");
    let root = dir.path();
    for n in 0..=MAX_RANGE_FILES {
        write(root, &format!("f{n:04}.rs"), "one\n");
    }
    git(root, &["add", "."]);
    git(root, &["commit", "-q", "-m", "many"]);

    // Stage other content while the working tree stays as committed: each file is listed as
    // changed but has no changed lines, so the diff stays far below the size cap.
    write(root, "other.txt", "two\n");
    let blob = Command::new("git")
        .args(["hash-object", "-w", "other.txt"])
        .current_dir(root)
        .output()
        .expect("git runs");
    let blob = String::from_utf8_lossy(&blob.stdout).trim().to_string();
    fs::remove_file(root.join("other.txt")).expect("remove");
    let index: String = (0..=MAX_RANGE_FILES)
        .map(|n| format!("100644 {blob}\tf{n:04}.rs\n"))
        .collect();
    let mut update = Command::new("git")
        .args(["update-index", "--index-info"])
        .current_dir(root)
        .stdin(Stdio::piped())
        .spawn()
        .expect("git runs");
    update
        .stdin
        .take()
        .expect("stdin")
        .write_all(index.as_bytes())
        .expect("index lines");
    assert!(update.wait().expect("git ends").success());

    let stub = Stub::answering(r#"{"findings":[]}"#);
    let spawner = stub.spawner();
    let rules = defaults();
    let run_recorded = |id: &str| {
        run_check_recorded(
            &CheckArgs {
                root,
                mode: &Mode::Uncommitted,
                rules: &rules,
                request_id: id,
                accept_secrets: false,
                tool: None,
                model: None,
                spawner: &spawner,
            },
            &|_, _| {},
        )
    };
    let run = |id: &str| run_recorded(id).0;

    let empty = run("r1-capped-empty");
    assert_eq!(empty.status, "nothing");
    assert!(empty.truncated);
    assert!(empty.message.expect("message").contains("not checked"));

    write(root, "a.rs", "two\n");
    let (done, facts) = run_recorded("r1-capped-done");
    assert_eq!(done.status, "done", "{:?}", done.message);
    // R3: the history is told the limit was hit, so the graphs can mark the run.
    assert!(facts.file_limit && !facts.stopped && !facts.failed);
    assert!(done.partly_checked.is_empty());
    assert!(done.truncated);
    assert!(done.notes.iter().any(|note| note.contains("first")));
}

// ------------------------------------------------------------------------------ R4 rule model

#[test]
fn r4_rule_missing_a_part_is_refused_naming_it() {
    let mut rule = ok_input("a-rule");
    rule.check = None;
    let message = rule.validate().expect_err("no check");
    assert!(message.contains("check"), "{message}");
    let message = RuleInput::default().validate().expect_err("empty");
    for part in ["id", "wording", "severity", "check"] {
        assert!(message.contains(part), "{message}");
    }
    let mut rule = ok_input("a-rule");
    rule.severity = Some("urgent".into());
    assert!(rule.validate().is_err());
    assert!(ok_input("a-rule").validate().is_ok());
}

#[test]
fn r4_very_long_rule_text_is_refused_with_a_message() {
    let long = "x".repeat(301);
    let message = input("a-rule", &long, "low", "ok")
        .validate()
        .expect_err("too long");
    assert!(message.contains("too long"), "{message}");
    assert!(input("a-rule", "ok", "low", &long).validate().is_err());
}

#[test]
fn r4_core_refuses_an_incomplete_rule_even_from_the_window_path() {
    let dir = tempdir().expect("dir");
    let mut bad = ok_input("a-rule");
    bad.text = Some("  ".into());
    let err =
        save_rule(dir.path(), &known(&["w1"]), "workspace", "w1", None, &bad).expect_err("refused");
    assert!(err.contains("wording"), "{err}");
    assert!(!dir.path().join("quality-rules.json").exists());
}

#[test]
fn r4_unreadable_rule_is_reported_and_other_rules_still_run() {
    let dir = tempdir().expect("dir");
    fs::write(
        dir.path().join("quality-rules.json"),
        r#"{"globalRules":[{"id":"good","text":"t","severity":"low","check":"c"},{"id":"bad","text":"t"}]}"#,
    )
    .expect("file");
    let store = RuleStore::load(dir.path());
    assert!(store.problem().expect("notice").contains("skipped"));
    assert!(ids(&store.effective("w1")).contains(&"good".to_string()));

    fs::write(dir.path().join("quality-rules.json"), "{ not json").expect("file");
    let store = RuleStore::load(dir.path());
    assert!(store.problem().is_some());
    assert_eq!(store.effective("w1").len(), defaults().len());
}

#[test]
fn r4_a2_corrupt_rules_file_is_never_overwritten_by_a_save() {
    let dir = tempdir().expect("dir");
    let file = dir.path().join("quality-rules.json");
    let w = known(&["w1"]);
    fs::write(&file, "{ not json").expect("file");

    for level in ["global", "workspace"] {
        let err =
            save_rule(dir.path(), &w, level, "w1", None, &ok_input("mine")).expect_err("refused");
        assert!(err.contains("Nothing was saved"), "{err}");
    }
    let id = defaults()[0].id.clone();
    assert!(set_default_enabled(dir.path(), &w, "w1", &id, false).is_err());

    assert_eq!(fs::read_to_string(&file).expect("file"), "{ not json");
}

#[test]
fn r5_r4_skipped_entries_are_never_written_away_or_replaced_by_starter_rules() {
    let w = known(&["w1"]);
    for text in [
        // One bad rule among good ones, and a workspace whose only rule is bad.
        r#"{"globalRules":[{"id":"bad","text":"t"}],"workspaces":{"w1":{"rules":[{"id":"mine"}]},"gone":{"rules":[]}}}"#,
        // Lists and entries of the wrong type.
        r#"{"globalRules":{"id":"good"}}"#,
        r#"{"disabledDefaults":"all"}"#,
        r#"{"workspaces":[]}"#,
        r#"{"workspaces":{"w1":"text"}}"#,
        r#"{"workspaces":{"w1":{"rules":"text"}}}"#,
    ] {
        let dir = tempdir().expect("dir");
        let file = dir.path().join("quality-rules.json");
        fs::write(&file, text).expect("file");

        let view = rules_view(dir.path(), &w, "w1").expect("view");
        assert!(view.notice.expect("notice").contains("not saved"), "{text}");
        let err =
            save_rule(dir.path(), &w, "global", "w1", None, &ok_input("new")).expect_err("refused");
        assert!(err.contains("Nothing was saved"), "{err}");
        let id = defaults()[0].id.clone();
        assert!(set_default_enabled(dir.path(), &w, "w1", &id, false).is_err());
        let mut store = RuleStore::load(dir.path());
        assert!(!needed(&store, "w1"), "{text}");
        assert!(store.add_starter("w1", defaults()).is_err());

        assert_eq!(fs::read_to_string(&file).expect("file"), text);
    }
}

// ------------------------------------------------------------------------- R3 two-layer rules

#[test]
fn r3_defaults_are_read_only_and_can_be_switched_off_and_on() {
    let dir = tempdir().expect("dir");
    let w = known(&["w1"]);
    let id = defaults()[0].id.clone();
    assert!(delete_rule(dir.path(), &w, "global", "w1", &id).is_err());
    assert!(save_rule(dir.path(), &w, "global", "w1", Some(&id), &ok_input("x")).is_err());
    assert!(save_rule(dir.path(), &w, "global", "w1", None, &ok_input(&id)).is_err());

    let view = set_default_enabled(dir.path(), &w, "w1", &id, false).expect("off");
    assert!(!view.defaults[0].enabled);
    assert!(!ids(&RuleStore::load(dir.path()).effective("w1")).contains(&id));
    let view = set_default_enabled(dir.path(), &w, "w1", &id, true).expect("on");
    assert!(view.defaults[0].enabled);
    assert_eq!(defaults()[0].id, id, "the shipped default is never altered");
}

#[test]
fn r3_duplicate_id_at_one_level_is_refused_and_workspace_rule_wins_over_global() {
    let dir = tempdir().expect("dir");
    let w = known(&["w1"]);
    save_rule(dir.path(), &w, "global", "w1", None, &ok_input("mine")).expect("first");
    let err = save_rule(dir.path(), &w, "global", "w1", None, &ok_input("MINE")).expect_err("dup");
    assert!(err.contains("already exists"), "{err}");

    let view = save_rule(dir.path(), &w, "workspace", "w1", None, &ok_input("mine")).expect("own");
    assert!(view.global[0].overridden);
    let active = RuleStore::load(dir.path()).effective("w1");
    assert_eq!(active.iter().filter(|r| r.id == "mine").count(), 1);
}

#[test]
fn r3_workspace_without_rules_uses_global_only_and_other_workspaces_are_unaffected() {
    let dir = tempdir().expect("dir");
    let w = known(&["w1", "w2"]);
    save_rule(dir.path(), &w, "global", "w1", None, &ok_input("g")).expect("global");
    save_rule(dir.path(), &w, "workspace", "w1", None, &ok_input("own")).expect("own");
    let store = RuleStore::load(dir.path());
    assert!(ids(&store.effective("w2")).contains(&"g".to_string()));
    assert!(!ids(&store.effective("w2")).contains(&"own".to_string()));
    assert_eq!(
        effective(&[], &[], &[]).len(),
        defaults().len(),
        "defaults alone"
    );
}

#[test]
fn r3_rules_survive_a_restart_and_removed_workspaces_lose_theirs() {
    let dir = tempdir().expect("dir");
    save_rule(
        dir.path(),
        &known(&["w1", "w2"]),
        "workspace",
        "w2",
        None,
        &ok_input("own"),
    )
    .expect("save");
    assert_eq!(RuleStore::load(dir.path()).workspace_rules("w2").len(), 1);
    let view = rules_view(dir.path(), &known(&["w1"]), "w1").expect("view");
    assert!(view.workspace.is_empty());
    assert!(RuleStore::load(dir.path()).workspace_rules("w2").is_empty());
    assert!(rules_view(dir.path(), &known(&["w1"]), "w2").is_err());
}

#[test]
fn r3_own_rules_can_be_edited_at_both_levels_and_global_ones_deleted() {
    let dir = tempdir().expect("dir");
    let w = known(&["w1"]);
    for scope in ["global", "workspace"] {
        let id = format!("{scope}-rule");
        save_rule(dir.path(), &w, scope, "w1", None, &ok_input(&id)).expect("add");
        let edit = input(&id, "New words.", "high", "new check");
        save_rule(dir.path(), &w, scope, "w1", Some(&id), &edit).expect("edit");
    }
    let store = RuleStore::load(dir.path());
    for rules in [store.global_rules(), store.workspace_rules("w1")] {
        assert_eq!(rules.len(), 1, "an edit replaces, never adds");
        assert_eq!(rules[0].text, "New words.");
        assert_eq!(rules[0].check, "new check");
    }

    delete_rule(dir.path(), &w, "global", "w1", "global-rule").expect("delete");
    let store = RuleStore::load(dir.path());
    assert!(store.global_rules().is_empty());
    assert_eq!(store.workspace_rules("w1").len(), 1);
}

#[test]
fn r3_deleting_a_rule_does_not_change_an_already_shown_result() {
    let dir = tempdir().expect("dir");
    let w = known(&["w1"]);
    save_rule(dir.path(), &w, "workspace", "w1", None, &ok_input("own")).expect("save");
    let active = RuleStore::load(dir.path()).effective("w1");
    let text = r#"{"findings":[{"rule":"own","file":"a.rs","line":2,"severity":"low","reason":"Line is complex."}]}"#;
    let before = parse_findings(text, &active, &known(&["a.rs"])).expect("valid");
    delete_rule(dir.path(), &w, "workspace", "w1", "own").expect("delete");
    assert_eq!(before[0].rule_name.as_deref(), Some("Keep it simple."));
    assert_eq!(before.len(), 1);
}

// --------------------------------------------------------------------------- R2 strict findings

#[test]
fn r2_only_strict_json_findings_are_accepted() {
    let rules = defaults();
    let files = known(&["src/a.rs"]);
    let good = r#"{"findings":[{"rule":"no-injection","file":"src/a.rs","line":3,"severity":"high","reason":"Query joins user text."}]}"#;
    let found = parse_findings(good, &rules, &files).expect("valid");
    assert_eq!(count(&found).high, 1);
    for bad in [
        "Looks fine to me",
        "```json\n{\"findings\":[]}\n```",
        r#"{"findings":[],"verdict":"Clean"}"#,
        r#"{"findings":[{"rule":"x","file":"src/a.rs","line":1,"severity":"critical","reason":"Bad."}]}"#,
        r#"{"findings":[{"rule":"x","file":"src/a.rs","line":1,"severity":"low","reason":"one two three four five six seven eight nine ten eleven twelve thirteen"}]}"#,
        r#"{"findings":[{"file":"src/a.rs","line":1,"severity":"low","reason":"No rule."}]}"#,
    ] {
        assert!(parse_findings(bad, &rules, &files).is_err(), "{bad}");
    }
}

#[test]
fn r2_a_reason_saying_consider_or_might_is_rejected() {
    let files = known(&["src/a.rs"]);
    let answer = |reason: &str| {
        format!(
            r#"{{"findings":[{{"rule":"x","file":"src/a.rs","line":1,"severity":"low","reason":"{reason}"}}]}}"#
        )
    };
    for bad in [
        "Consider renaming this.",
        "This might fail.",
        "Query MIGHT, leak data.",
    ] {
        assert!(
            parse_findings(&answer(bad), &defaults(), &files).is_err(),
            "{bad}"
        );
    }
    let whole_words_only = answer("Code ignores considerable mighty input.");
    assert!(parse_findings(&whole_words_only, &defaults(), &files).is_ok());
}

#[test]
fn r2_diff_prefixes_are_matched_and_a_file_that_was_not_checked_fails_the_answer() {
    let files = known(&["src/a.rs", "b/real.rs"]);
    let answer = |file: &str| {
        format!(
            r#"{{"findings":[{{"rule":"x","file":"{file}","line":1,"severity":"low","reason":"Line leaks."}}]}}"#
        )
    };
    for (named, expected) in [
        ("a/src/a.rs", "src/a.rs"),
        ("b/src/a.rs", "src/a.rs"),
        ("./src/a.rs", "src/a.rs"),
        ("./b/SRC/a.rs", "src/a.rs"),
        ("b/real.rs", "b/real.rs"),
    ] {
        let found = parse_findings(&answer(named), &defaults(), &files).expect(named);
        assert_eq!(found.len(), 1, "{named}");
        assert_eq!(found[0].file, expected, "{named}");
    }
    for outside in ["other.rs", "a/other.rs", "a/src/a.rs b/src/a.rs"] {
        assert!(
            parse_findings(&answer(outside), &defaults(), &files).is_err(),
            "{outside}"
        );
    }
}

#[test]
fn r2_no_findings_is_an_empty_list_not_a_failure() {
    let found = parse_findings(r#"{"findings":[]}"#, &defaults(), &[]).expect("empty is valid");
    assert!(found.is_empty());
}

#[test]
fn r2_a_finding_without_a_file_or_line_is_dropped_and_an_unknown_rule_has_no_name() {
    let text = r#"{"findings":[
        {"rule":"x","line":1,"severity":"low","reason":"No file."},
        {"rule":"x","file":" ","line":1,"severity":"low","reason":"Blank file."},
        {"rule":"x","file":"src/a.rs","severity":"low","reason":"No line."},
        {"rule":"x","file":"src/a.rs","line":0,"severity":"low","reason":"Zero line."},
        {"rule":"not-a-rule","file":"src/a.rs","line":4,"severity":"low","reason":"Unknown rule."}
    ]}"#;
    let found = parse_findings(text, &defaults(), &known(&["src/a.rs"])).expect("valid");
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].rule_id, "not-a-rule");
    assert_eq!(found[0].line, 4);
    assert_eq!(found[0].rule_name, None);
}

#[test]
fn r2_hakiri_never_decides_the_verdict_and_a_bad_answer_never_reads_clean() {
    let repo = repo_with("a.rs");
    write(repo.path(), "a.rs", "one\ntwo\n");
    let rules = defaults();
    let prose = Stub::answering("All good, verdict: Clean");
    let out = check(
        repo.path(),
        &Mode::Uncommitted,
        &rules,
        "q-prose",
        &prose.spawner(),
    );
    assert!(out.starts_with("failed|0|"), "{out}");

    let verdict = Stub::answering(r#"{"findings":[],"verdict":"Clean"}"#);
    let out = check(
        repo.path(),
        &Mode::Uncommitted,
        &rules,
        "q-verdict",
        &verdict.spawner(),
    );
    assert!(out.starts_with("failed|0|"), "{out}");
}

#[test]
fn r2_valid_answer_gives_findings_and_empty_answer_gives_done_with_none() {
    let repo = repo_with("a.rs");
    write(repo.path(), "a.rs", "one\ntwo\n");
    let rules = defaults();
    let found = Stub::answering(
        r#"{"findings":[{"rule":"no-debug-leftovers","file":"a.rs","line":2,"severity":"low","reason":"Line leaves debug output."}]}"#,
    );
    let out = check(
        repo.path(),
        &Mode::Uncommitted,
        &rules,
        "q-found",
        &found.spawner(),
    );
    assert!(out.starts_with("done|1|"), "{out}");
    let empty = Stub::answering(r#"{"findings":[]}"#);
    let out = check(
        repo.path(),
        &Mode::Uncommitted,
        &rules,
        "q-empty",
        &empty.spawner(),
    );
    assert!(out.starts_with("done|0|"), "{out}");
}

// ------------------------------------------------------------------------------- R1 the range

#[test]
fn r1_uncommitted_lists_changed_and_new_text_files_and_skips_binary() {
    let repo = repo_with("a.rs");
    write(repo.path(), "a.rs", "one\ntwo\n");
    write(repo.path(), "new.ts", "export const a = 1;\n");
    fs::write(repo.path().join("blob.bin"), [0u8, 1, 2, 0, 3]).expect("binary");
    let Resolved::Files(range) = resolve(repo.path(), &Mode::Uncommitted).expect("resolve") else {
        panic!("expected files");
    };
    assert!(range.files.contains(&"a.rs".to_string()));
    assert!(range.files.contains(&"new.ts".to_string()));
    assert!(!range.files.contains(&"blob.bin".to_string()));
    assert!(range.skipped_binary.contains(&"blob.bin".to_string()));
}

#[test]
fn r1_since_commit_lists_files_changed_after_it_and_names_a_bad_commit() {
    let repo = repo_with("a.rs");
    write(repo.path(), "b.rs", "fn b() {}\n");
    git(repo.path(), &["add", "."]);
    git(repo.path(), &["commit", "-q", "-m", "second"]);
    let Resolved::Files(range) =
        resolve(repo.path(), &Mode::Since("HEAD~1".into())).expect("resolve")
    else {
        panic!("expected files");
    };
    assert_eq!(range.files, vec!["b.rs".to_string()]);
    let Resolved::BadCommit(message) =
        resolve(repo.path(), &Mode::Since("nosuchcommit".into())).expect("resolve")
    else {
        panic!("expected a bad commit");
    };
    assert!(message.contains("nosuchcommit"));
    assert!(Mode::parse("since", Some("--output=x")).is_err());
    assert!(Mode::parse("since", None).is_err());
}

#[test]
fn r1_clean_tree_nothing_changed_and_no_code_say_why() {
    let repo = repo_with("a.rs");
    assert_eq!(
        resolve(repo.path(), &Mode::Uncommitted).expect("resolve"),
        Resolved::Nothing
    );
    let docs = repo_with("README.md");
    write(docs.path(), "README.md", "changed\n");
    assert_eq!(
        resolve(docs.path(), &Mode::Uncommitted).expect("resolve"),
        Resolved::NoCode
    );
    let plain = tempdir().expect("dir");
    assert_eq!(
        resolve(plain.path(), &Mode::Uncommitted).expect("resolve"),
        Resolved::NotGit
    );
    let stub = Stub::answering(r#"{"findings":[]}"#);
    let out = check(
        plain.path(),
        &Mode::Uncommitted,
        &defaults(),
        "q-nogit",
        &stub.spawner(),
    );
    assert!(out.starts_with("skipped|0|"), "{out}");
}

#[test]
fn r1_a_check_that_fails_part_way_is_not_a_clean_result() {
    let repo = repo_with("a.rs");
    write(repo.path(), "a.rs", "one\ntwo\n");
    let missing = Spawner::hakiri(&repo.path().join("no-such-hakiri.exe"));
    let out = check(
        repo.path(),
        &Mode::Uncommitted,
        &defaults(),
        "q-missing",
        &missing,
    );
    assert!(!out.starts_with("done|"), "{out}");
}

#[test]
fn r1_since_mode_sends_only_the_changed_lines_to_hakiri() {
    let repo = repo_with("a.rs");
    let filler: String = (0..30).map(|n| format!("// filler {n}\n")).collect();
    let base = format!("// far_off_line\n{filler}");
    write(repo.path(), "a.rs", &base);
    write(repo.path(), "untouched.rs", "// untouched_file_line\n");
    git(repo.path(), &["add", "."]);
    git(repo.path(), &["commit", "-q", "-m", "base"]);
    write(repo.path(), "a.rs", &format!("{base}// added_by_second\n"));
    git(repo.path(), &["commit", "-qam", "second"]);
    write(repo.path(), "b.rs", "// added_by_third\n");
    git(repo.path(), &["add", "."]);
    git(repo.path(), &["commit", "-q", "-m", "third"]);
    let stub = Stub::answering(r#"{"findings":[]}"#);
    let out = check(
        repo.path(),
        &Mode::Since("HEAD~2".into()),
        &defaults(),
        "q-since",
        &stub.spawner(),
    );
    assert!(out.starts_with("done|0|"), "{out}");
    let sent = stub.asked();
    for changed in ["+// added_by_second", "+// added_by_third"] {
        assert!(sent.contains(changed), "missing {changed}: {sent}");
    }
    for unchanged in ["far_off_line", "untouched_file_line", "untouched.rs"] {
        assert!(!sent.contains(unchanged), "sent {unchanged}: {sent}");
    }
}

#[test]
fn r1_a_renamed_file_sends_only_its_changed_lines() {
    let repo = repo_with("a.rs");
    let kept: String = (0..30).map(|n| format!("// kept {n}\n")).collect();
    let stay = kept.replace("kept", "stay");
    write(repo.path(), "old.rs", &kept);
    write(repo.path(), "moved.rs", &stay);
    git(repo.path(), &["add", "."]);
    git(repo.path(), &["commit", "-q", "-m", "base"]);
    // The rename detection the check relies on must not depend on the user's git settings.
    git(repo.path(), &["config", "diff.renames", "false"]);
    git(repo.path(), &["mv", "old.rs", "new.rs"]);
    git(repo.path(), &["mv", "moved.rs", "edited.rs"]);
    write(
        repo.path(),
        "edited.rs",
        &format!("{stay}// added_after_move\n"),
    );

    let assert_only_the_edit = |mode: Mode, id: &str| {
        let stub = Stub::answering(r#"{"findings":[]}"#);
        let out = check(repo.path(), &mode, &defaults(), id, &stub.spawner());
        assert!(out.starts_with("done|0|"), "{out}");
        let sent = stub.asked();
        assert!(sent.contains("+// added_after_move"), "{sent}");
        for old_line in ["+// kept", "+// stay"] {
            assert!(!sent.contains(old_line), "sent {old_line}: {sent}");
        }
    };
    assert_only_the_edit(Mode::Uncommitted, "q-mv-open");
    git(repo.path(), &["commit", "-qam", "moved"]);
    assert_only_the_edit(Mode::Since("HEAD~1".into()), "q-mv-since");
}

// ---------------------------------------------------------------------------- R5 starter rules

#[test]
fn r5_starter_rules_are_validated_like_typed_rules() {
    let text = r#"{"rules":[{"id":"ts-strict","text":"Use strict types.","severity":"medium","check":"A changed line uses any."},{"id":"broken","text":"No check","severity":"low"}]}"#;
    let rules = parse_starter(text).expect("one valid rule");
    assert_eq!(ids(&rules), vec!["ts-strict".to_string()]);
    assert!(parse_starter("here are some rules").is_err());
    assert!(parse_starter(r#"{"rules":[]}"#).is_err());
}

#[test]
fn r3_generated_rules_never_replace_a_shipped_rule() {
    let cfg = tempdir().expect("cfg");
    let mut shipped = defaults();
    shipped.truncate(1);
    let id = shipped[0].id.clone();
    let mut weaker = shipped[0].clone();
    weaker.id = id.to_uppercase();
    weaker.text = "Anything goes.".into();
    let mut own = weaker.clone();
    own.id = "ts-strict".into();

    let mut store = RuleStore::load(cfg.path());
    assert_eq!(store.add_starter("w1", vec![weaker, own]), Ok(1));
    assert_eq!(
        ids(store.workspace_rules("w1")),
        vec!["ts-strict".to_string()]
    );
    let effective = store.effective("w1");
    assert!(effective.contains(&shipped[0]), "{id} was replaced");
}

#[test]
fn r5_generated_once_never_regenerated_and_never_over_user_rules() {
    let repo = repo_with("package.json");
    let cfg = tempdir().expect("cfg");
    let stub = Stub::answering(
        r#"{"rules":[{"id":"ts-strict","text":"Use strict types.","severity":"medium","check":"A changed line uses any."}]}"#,
    );
    let first = generate(
        cfg.path(),
        "w1",
        repo.path(),
        "q-st1",
        None,
        None,
        &stub.spawner(),
    );
    assert_eq!(first.status, "generated", "{:?}", first.message);
    assert_eq!(first.rules.len(), 1);
    let again = generate(
        cfg.path(),
        "w1",
        repo.path(),
        "q-st2",
        None,
        None,
        &stub.spawner(),
    );
    assert_eq!(again.status, "notNeeded");

    // The user deletes every generated rule but owns another: still never regenerated.
    let w = known(&["w1"]);
    save_rule(cfg.path(), &w, "workspace", "w1", None, &ok_input("mine")).expect("own");
    delete_rule(cfg.path(), &w, "workspace", "w1", "ts-strict").expect("delete");
    assert!(!needed(&RuleStore::load(cfg.path()), "w1"));

    // A workspace that owns rules is never given a starter set.
    let owned = tempdir().expect("cfg");
    save_rule(owned.path(), &w, "workspace", "w1", None, &ok_input("mine")).expect("own");
    let result = generate(
        owned.path(),
        "w1",
        repo.path(),
        "q-st3",
        None,
        None,
        &stub.spawner(),
    );
    assert_eq!(result.status, "notNeeded");
    let mut store = RuleStore::load(owned.path());
    assert!(store.add_starter("w1", defaults()).is_err());
}

#[test]
fn r5_a_failed_generation_saves_nothing_tells_the_user_and_is_tried_next_time() {
    let repo = repo_with("a.rs");
    let cfg = tempdir().expect("cfg");
    let missing = Spawner::hakiri(&repo.path().join("no-such-hakiri.exe"));
    let prose = Stub::answering("here are some rules");

    for (id, spawner) in [("q-fail1", &missing), ("q-fail2", &prose.spawner())] {
        let result = generate(cfg.path(), "w1", repo.path(), id, None, None, spawner);
        assert_eq!(result.status, "failed", "{id}: {:?}", result.message);
        assert!(result.message.is_some_and(|m| !m.is_empty()), "{id}");
        assert!(result.rules.is_empty(), "{id}");
        let store = RuleStore::load(cfg.path());
        assert!(store.workspace_rules("w1").is_empty(), "{id}");
        assert!(needed(&store, "w1"), "{id}: must be tried next time");
    }

    // The check still runs, on the global rules alone.
    write(repo.path(), "a.rs", "one\ntwo\n");
    let rules = RuleStore::load(cfg.path()).effective("w1");
    assert_eq!(ids(&rules), ids(&defaults()));
    let empty = Stub::answering(r#"{"findings":[]}"#);
    let out = check(
        repo.path(),
        &Mode::Uncommitted,
        &rules,
        "q-fail-check",
        &empty.spawner(),
    );
    assert!(out.starts_with("done|0|"), "{out}");

    let working = Stub::answering(
        r#"{"rules":[{"id":"later","text":"Use strict types.","severity":"medium","check":"A changed line uses any."}]}"#,
    );
    let next = generate(
        cfg.path(),
        "w1",
        repo.path(),
        "q-fail3",
        None,
        None,
        &working.spawner(),
    );
    assert_eq!(next.status, "generated", "{:?}", next.message);
    assert_eq!(ids(&next.rules), vec!["later".to_string()]);
}

#[test]
fn r5_stopped_starter_writing_saves_no_rules_and_is_not_remembered() {
    let repo = repo_with("a.rs");
    let cfg = tempdir().expect("cfg");
    let stub = Stub::answering(
        r#"{"rules":[{"id":"unwanted","text":"Use strict types.","severity":"medium","check":"A changed line uses any."}]}"#,
    );
    session::global().cancel("r5-starter-stop");

    let result = generate(
        cfg.path(),
        "w1",
        repo.path(),
        "r5-starter-stop",
        None,
        None,
        &stub.spawner(),
    );

    assert_eq!(result.status, "cancelled", "{:?}", result.message);
    assert!(result.rules.is_empty());
    let store = RuleStore::load(cfg.path());
    assert!(store.workspace_rules("w1").is_empty());
    assert!(!store.starter_done("w1"));
    assert!(needed(&store, "w1"), "must be tried next time");
}

#[test]
fn r5_a_stack_that_cannot_be_told_gets_no_rules_and_a_message() {
    let repo = repo_with("notes.txt");
    let cfg = tempdir().expect("cfg");
    let stub = Stub::answering(r#"{"rules":[]}"#);
    let result = generate(
        cfg.path(),
        "w1",
        repo.path(),
        "q-st4",
        None,
        None,
        &stub.spawner(),
    );
    assert_eq!(result.status, "skipped");
    assert!(result.message.is_some());
    assert!(RuleStore::load(cfg.path()).workspace_rules("w1").is_empty());
}

#[test]
fn r5_only_bounded_secret_screened_manifest_content_is_sent() {
    let repo = tempdir().expect("dir");
    write(
        repo.path(),
        "package.json",
        &format!("{{\"name\":\"x\"}}\n{}", "a".repeat(20_000)),
    );
    write(repo.path(), "pyproject.toml", "password=hunter2\n");
    let names = known(&["package.json", "pyproject.toml", "src/a.ts"]);
    let text = describe_stack(repo.path(), &names);
    assert!(text.contains("Manifest package.json"));
    assert!(text.len() < 8_000, "bounded: {}", text.len());
    assert!(!text.contains("hunter2"));
    assert!(text.contains("content withheld"));
}

#[test]
fn r5_a_symlinked_manifest_never_sends_a_file_from_outside_the_repository() {
    let outside = tempdir().expect("outside");
    write(outside.path(), "private.txt", "OUTSIDE-CONTENT\n");
    let repo = tempdir().expect("dir");
    std::os::windows::fs::symlink_file(
        outside.path().join("private.txt"),
        repo.path().join("package.json"),
    )
    .expect("create symlink");
    write(repo.path(), "Cargo.toml", "[package]\n");
    let text = describe_stack(repo.path(), &known(&["package.json", "Cargo.toml"]));
    assert!(!text.contains("OUTSIDE-CONTENT"), "{text}");
    assert!(!text.contains("Manifest package.json"), "{text}");
    assert!(text.contains("Manifest Cargo.toml"), "{text}");
}

#[test]
fn r5_every_manifest_that_counts_as_code_has_its_content_described() {
    let dir = tempdir().expect("dir");
    let names = ["Gemfile", "mix.exs", "CMakeLists.txt", "deno.json"];
    for name in names {
        write(dir.path(), name, &format!("stack-of-{name}\n"));
    }

    let text = describe_stack(dir.path(), &known(&names));

    for name in names {
        assert!(text.contains(&format!("stack-of-{name}")), "{text}");
    }
}

// ------------------------------------------------ characterization of the shared diff builder

#[test]
fn r1_characterization_collect_diff_shows_tracked_and_untracked_changes() {
    use tinkerdeck_lib::features::hakiri::diff::collect_diff;
    let d = repo_with("main.rs");
    write(d.path(), "main.rs", "two\n");
    write(d.path(), "new.rs", "pub fn added() {}\n");
    let diff = collect_diff(d.path(), &["main.rs".into(), "new.rs".into()]).expect("diff");
    assert!(diff.text.contains("+two"));
    assert!(diff.text.contains("+++ b/new.rs"));
    assert!(diff.text.contains("+pub fn added() {}"));
    assert!(!diff.truncated);
    assert_eq!(diff.paths.len(), 2);
}

#[test]
fn r1_characterization_collect_diff_keeps_its_cap_and_truncated_flag() {
    use tinkerdeck_lib::features::hakiri::diff::{collect_diff, MAX_DIFF_CHARS};
    let d = repo_with("main.rs");
    write(d.path(), "huge.rs", &"let x = 1;\n".repeat(30_000));
    let diff = collect_diff(d.path(), &["huge.rs".into()]).expect("diff");
    assert!(diff.truncated);
    assert!(diff.text.chars().count() <= MAX_DIFF_CHARS);
}

#[test]
fn r1_characterization_secret_screen_flags_env_files_and_private_keys() {
    use tinkerdeck_lib::features::hakiri::secrets::scan;
    assert!(!scan(&[".env".to_string()], "+A=1\n").is_empty());
    // Split so the source holds no PEM header for the signing-key check to flag.
    let key_line = concat!("+-----BEGIN ", "RSA PRIVATE KEY-----\n");
    assert!(!scan(&["a.rs".to_string()], key_line).is_empty());
    assert!(scan(&["a.rs".to_string()], "+let a = 1;\n").is_empty());
}

#[test]
fn r1_a_commit_that_looks_like_a_git_option_is_refused() {
    assert!(Mode::parse("since", Some("--output=x")).is_err());
    assert!(Mode::parse("since", Some("")).is_err());
    assert!(Mode::parse("whole", None).is_err());
}

#[test]
fn r1_a_committed_binary_that_changed_is_skipped_not_sent() {
    let d = repo_with("main.rs");
    fs::write(d.path().join("img.bin"), [0u8, 1, 2]).expect("binary");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "bin"]);
    fs::write(d.path().join("img.bin"), [0u8, 9, 9, 9]).expect("binary");
    write(d.path(), "main.rs", "two\n");
    let Resolved::Files(range) = resolve(d.path(), &Mode::Uncommitted).expect("range") else {
        panic!("expected files");
    };
    assert_eq!(range.files, vec!["main.rs".to_string()]);
    assert_eq!(range.skipped_binary, vec!["img.bin".to_string()]);
}

#[test]
fn r1_availability_says_why_no_check_is_offered() {
    let code = repo_with("main.rs");
    let ready = availability(code.path()).expect("reads");
    assert_eq!(ready.reason, None);
    assert!(ready.included.contains("untracked"));

    let prose = repo_with("notes.txt");
    let none = availability(prose.path()).expect("reads");
    assert!(none.reason.expect("a reason").contains("no code"));

    let plain = tempdir().expect("temp dir");
    let not_git = availability(plain.path()).expect("reads");
    assert!(not_git.reason.expect("a reason").contains("not a git"));
}

// -------------------------------------------------------------------- R6, R7, R8 the report

/// Findings parsed from `(rule, file, line, severity)` rows.
fn parsed(rows: &[(&str, &str, u32, &str)]) -> Vec<Finding> {
    let items: Vec<_> = rows
        .iter()
        .map(|(rule, file, line, severity)| {
            serde_json::json!({ "rule": rule, "file": file, "line": line,
                "severity": severity, "reason": "Line breaks a rule." })
        })
        .collect();
    let files: Vec<String> = rows.iter().map(|r| r.1.to_string()).collect();
    let text = serde_json::json!({ "findings": items }).to_string();
    parse_findings(&text, &defaults(), &files).expect("valid")
}

#[test]
fn r7_the_app_computes_the_verdict_from_the_findings() {
    for (severities, expected) in [
        (&[][..], Verdict::Good),
        (&["low"][..], Verdict::NeedsAttention),
        (&["medium", "low"][..], Verdict::NeedsAttention),
        (&["low", "high"][..], Verdict::Blocking),
    ] {
        let rows: Vec<_> = severities
            .iter()
            .zip(1..)
            .map(|(s, line)| ("x", "a.rs", line, *s))
            .collect();
        assert_eq!(build(parsed(&rows)).verdict, expected, "{severities:?}");
    }
}

#[test]
fn r8_duplicates_go_by_rule_file_and_line_and_the_worst_come_first_then_by_file() {
    let report = build(parsed(&[
        ("x", "b.rs", 1, "low"),
        ("x", "b.rs", 2, "low"),
        ("X", "b.rs", 2, "high"),
        ("y", "b.rs", 2, "high"),
        ("x", "a.rs", 9, "high"),
        ("x", "c.rs", 1, "medium"),
    ]));
    let listed: Vec<_> = report
        .findings
        .iter()
        .map(|f| (f.file.as_str(), f.line, f.rule_id.as_str()))
        .collect();
    assert_eq!(
        listed,
        [
            ("a.rs", 9, "x"),
            ("b.rs", 2, "X"),
            ("b.rs", 2, "y"),
            ("c.rs", 1, "x"),
            ("b.rs", 1, "x"),
        ]
    );
    assert_eq!(
        (report.counts.high, report.counts.medium, report.counts.low),
        (3, 1, 1)
    );
    // R6: per file, most findings first, then path.
    let files: Vec<_> = report
        .file_counts
        .iter()
        .map(|f| (f.file.as_str(), f.high, f.medium, f.low))
        .collect();
    assert_eq!(
        files,
        [("b.rs", 2, 0, 1), ("a.rs", 1, 0, 0), ("c.rs", 0, 1, 0)]
    );
}

#[test]
fn r7_r8_cutting_the_list_changes_neither_counts_nor_verdict() {
    let lines = u32::try_from(MAX_FINDINGS).expect("fits") + 5;
    let mut rows: Vec<_> = (1..=lines).map(|n| ("x", "a.rs", n, "low")).collect();
    rows.push(("x", "z.rs", 1, "high"));
    let report = build(parsed(&rows));
    assert_eq!(report.findings.len(), MAX_FINDINGS);
    assert_eq!(report.findings[0].file, "z.rs");
    assert_eq!((report.counts.high, report.counts.low), (1, lines));
    assert_eq!(report.file_counts[0].low, lines);
    assert_eq!(report.verdict, Verdict::Blocking);
}

#[test]
fn r6_a_finding_carries_how_its_rule_is_judged_and_a_bounded_one_line_fix() {
    let files = known(&["a.rs"]);
    let found = |fix: &str| {
        let text = format!(
            r#"{{"findings":[{{"rule":"no-injection","file":"a.rs","line":1,"severity":"high","reason":"Query joins input."{fix}}}]}}"#
        );
        parse_findings(&text, &defaults(), &files).expect("valid")
    };
    let one = found(r#","fix":"  Use a\n bound   parameter. ""#);
    assert_eq!(one[0].fix.as_deref(), Some("Use a bound parameter."));
    assert!(one[0].rule_check.is_some());
    for none in ["", r#","fix":7"#, r#","fix":null"#, r#","fix":"  ""#] {
        assert_eq!(found(none)[0].fix, None, "{none}");
    }
    let long = format!(r#","fix":"{}""#, "é".repeat(MAX_FIX_CHARS + 50));
    let cut = found(&long)[0].fix.clone().expect("fix");
    assert_eq!(cut.chars().count(), MAX_FIX_CHARS);
}

#[test]
fn r7_only_a_finished_check_has_a_verdict() {
    let repo = repo_with("a.rs");
    write(repo.path(), "a.rs", "one\ntwo\n");
    let rules = defaults();
    let run = |answer: &str, id: &str| {
        let stub = Stub::answering(answer);
        let result = run_check(&CheckArgs {
            root: repo.path(),
            mode: &Mode::Uncommitted,
            rules: &rules,
            request_id: id,
            accept_secrets: false,
            tool: None,
            model: None,
            spawner: &stub.spawner(),
        });
        (result, stub.asked())
    };
    let (failed, _) = run("Verdict: Clean", "q-no-verdict");
    assert_eq!((failed.status.as_str(), failed.verdict), ("failed", None));
    let (done, asked) = run(r#"{"findings":[]}"#, "q-verdict-clean");
    assert_eq!(done.verdict, Some(Verdict::Good));
    assert!(done.file_counts.is_empty());
    assert!(asked.contains("optional suggested fix"), "{asked}");
}

// --------------------------------------------------------- A2, A3 batches, progress and gates

const ONE_LOW: &str = r#"{"findings":[{"rule":"x","file":"big0.rs","line":1,"severity":"low","reason":"Line leaks."}]}"#;
const NO_FINDINGS: &str = r#"{"findings":[]}"#;

/// Seven new files that fill three requests: three, three and one.
fn three_batches() -> TempDir {
    let repo = repo_with("a.rs");
    for n in 0..7 {
        write(
            repo.path(),
            &format!("big{n}.rs"),
            &"let filler_value = 12345;\n".repeat(2_200),
        );
    }
    repo
}

/// Run a check and collect the progress it reports; `on` may act on each step.
fn run_batched(
    root: &Path,
    mode: &Mode,
    id: &str,
    stub: &Stub,
    on: &dyn Fn(usize),
) -> (CheckResult, Vec<(usize, usize)>) {
    let rules = defaults();
    let spawner = stub.spawner();
    let steps = RefCell::new(Vec::new());
    let result = run_check_with_progress(
        &CheckArgs {
            root,
            mode,
            rules: &rules,
            request_id: id,
            accept_secrets: false,
            tool: None,
            model: None,
            spawner: &spawner,
        },
        &|done, total| {
            steps.borrow_mut().push((done, total));
            on(done);
        },
    );
    (result, steps.into_inner())
}

#[test]
fn r12_a_three_batch_check_reports_zero_of_three_through_three_of_three() {
    let repo = three_batches();
    let stub = Stub::answering(NO_FINDINGS);
    let (done, steps) = run_batched(repo.path(), &Mode::Uncommitted, "a2-three", &stub, &|_| {});
    assert_eq!(steps, [(0, 3), (1, 3), (2, 3), (3, 3)]);
    assert_eq!(done.status, "done", "{:?}", done.notes);
    assert_eq!(stub.requests(), 3);
    assert_eq!(done.files.len(), 7);
    assert!(!done.truncated, "{:?}", done.notes);
    assert!(!done.baseline);
}

#[test]
fn r12_every_batch_stays_under_the_cap_and_carries_the_whole_rule_list() {
    let repo = three_batches();
    let rules: Vec<Rule> = (0..100)
        .map(|n| Rule {
            id: format!("long-{n}"),
            text: format!("Long rule {n}. {}", "keep it short ".repeat(35)),
            ..defaults()[0].clone()
        })
        .collect();
    let stub = Stub::answering(NO_FINDINGS);
    let done = check(
        repo.path(),
        &Mode::Uncommitted,
        &rules,
        "r12-long-rules",
        &stub.spawner(),
    );
    assert!(done.starts_with("done|"), "{done}");
    assert!(stub.requests() >= 3, "{} requests", stub.requests());
    for (batch, line) in stub.asked().lines().enumerate() {
        let request: serde_json::Value = serde_json::from_str(line).expect("request");
        let prompt = request["params"]["prompt"].as_str().expect("prompt");
        let size = prompt.chars().count();
        assert!(size <= 190_000, "batch {batch} is {size} characters");
        for rule in &rules {
            assert!(
                prompt.contains(&rule.text),
                "batch {batch} lacks {}",
                rule.id
            );
        }
    }
}

#[test]
fn a2_a_failed_batch_is_named_and_the_others_still_count() {
    let repo = three_batches();
    let stub = Stub::failing_on(ONE_LOW, "big3.rs");
    let (done, steps) = run_batched(repo.path(), &Mode::Uncommitted, "a2-fail", &stub, &|_| {});
    assert_eq!(steps.last(), Some(&(3, 3)));
    assert_eq!(done.status, "done");
    assert!(done.truncated);
    assert!(
        done.notes[0].starts_with("Batch 2 of 3 failed"),
        "{:?}",
        done.notes
    );
    assert!(done.notes[0].contains("big3.rs"));
    assert!(!done.files.contains(&"big3.rs".to_string()));
    // The third batch does not hold big0.rs, so its answer is refused as well.
    assert_eq!(done.findings.len(), 1);
}

#[test]
fn a2_when_every_batch_fails_there_is_no_verdict() {
    let repo = three_batches();
    let stub = Stub::failing_on(NO_FINDINGS, "diff --git");
    let (failed, _) = run_batched(repo.path(), &Mode::Uncommitted, "a2-all", &stub, &|_| {});
    assert_eq!((failed.status.as_str(), failed.verdict), ("failed", None));
    let why = failed.message.expect("why");
    assert!(why.starts_with("All 3 batches failed."), "{why}");
    assert_eq!(failed.notes.len(), 3);
}

#[test]
fn a2_stop_between_batches_keeps_what_was_found_and_asks_no_more() {
    let repo = three_batches();
    let stub = Stub::answering(ONE_LOW);
    let (done, steps) = run_batched(repo.path(), &Mode::Uncommitted, "a2-stop", &stub, &|n| {
        if n == 1 {
            session::global().cancel("a2-stop");
        }
    });
    assert_eq!(steps, [(0, 3), (1, 3)]);
    assert_eq!(stub.requests(), 1);
    assert_eq!((done.status.as_str(), done.findings.len()), ("done", 1));
    assert!(done.truncated);
    assert!(done.notes[0].starts_with("Stopped"), "{:?}", done.notes);
}

#[test]
fn a2_a_stop_that_arrives_first_sends_nothing() {
    let repo = three_batches();
    let stub = Stub::answering(NO_FINDINGS);
    session::global().cancel("a2-early");
    assert!(session::global().is_cancel_pending("a2-early"));
    let (stopped, steps) = run_batched(repo.path(), &Mode::Uncommitted, "a2-early", &stub, &|_| {});
    assert_eq!(stopped.status, "cancelled");
    assert!(steps.is_empty());
    assert_eq!(stub.requests(), 0);
}

#[test]
fn a6_a_secret_in_a_later_batch_is_asked_about_before_anything_is_sent() {
    let repo = three_batches();
    write(repo.path(), "zzz.rs", "let password=1;\n");
    let stub = Stub::answering(NO_FINDINGS);
    let (asked, steps) = run_batched(repo.path(), &Mode::Uncommitted, "a2-secret", &stub, &|_| {});
    assert_eq!(asked.status, "needsConfirmation");
    assert_eq!(asked.secret_files, ["zzz.rs"]);
    assert!(steps.is_empty());
    assert_eq!(stub.requests(), 0);
}

#[test]
fn a6_a_secret_that_appears_while_checking_is_not_sent() {
    let repo = three_batches();
    let stub = Stub::answering(NO_FINDINGS);
    let (done, _) = run_batched(repo.path(), &Mode::Uncommitted, "a2-late", &stub, &|n| {
        if n == 1 {
            write(repo.path(), "big3.rs", "let password=1;\n");
        }
    });
    assert!(
        done.notes[0].contains("possible secret"),
        "{:?}",
        done.notes
    );
    assert!(!stub.asked().contains("password=1"));
}

#[test]
fn r11_baseline_judges_whole_tracked_files_and_skips_generated_ones() {
    let repo = repo_with("a.rs");
    write(repo.path(), "package-lock.json", "{}\n");
    write(repo.path(), "vendor/lib.rs", "// third party\n");
    write(repo.path(), "web/app.min.js", "x\n");
    write(repo.path(), "empty.rs", "");
    fs::write(repo.path().join("logo.bin"), [0u8, 1, 2]).expect("binary");
    write(repo.path(), "huge.rs", &"let x = 1;\n".repeat(30_000));
    git(repo.path(), &["add", "."]);
    git(repo.path(), &["commit", "-q", "-m", "all"]);
    write(repo.path(), "untracked.rs", "// not tracked\n");

    let mode = Mode::parse("baseline", None).expect("mode");
    let stub = Stub::answering(NO_FINDINGS);
    let (done, _) = run_batched(repo.path(), &mode, "a2-base", &stub, &|_| {});

    assert_eq!(done.status, "done", "{:?}", done.notes);
    assert!(done.baseline);
    assert_eq!(done.files, ["a.rs", "huge.rs"]);
    assert_eq!(done.skipped_binary, ["logo.bin"]);
    assert_eq!(done.partly_checked, ["huge.rs"]);
    assert!(done.truncated);
    let sent = stub.asked();
    assert!(sent.contains("1: one"), "numbered lines");
    for left_out in ["third party", "not tracked"] {
        assert!(!sent.contains(left_out), "sent {left_out}");
    }
}

#[test]
fn a2_a_submodule_folder_is_not_a_partly_checked_file_of_a_baseline() {
    let repo = repo_with("a.rs");
    // A gitlink is a tracked path that is a folder on disk; any commit id will do.
    let link = ["160000", &"1".repeat(40), "sub"].join(",");
    git(
        repo.path(),
        &["update-index", "--add", "--cacheinfo", &link],
    );
    fs::create_dir(repo.path().join("sub")).expect("submodule folder");
    let stub = Stub::answering(NO_FINDINGS);
    let (done, _) = run_batched(repo.path(), &Mode::Baseline, "a2-sub", &stub, &|_| {});

    assert_eq!(done.status, "done", "{:?}", done.notes);
    assert_eq!(done.files, ["a.rs"]);
    assert!(done.partly_checked.is_empty(), "{:?}", done.partly_checked);
    assert!(!done.truncated);
}

#[test]
fn a2_a_project_with_only_generated_files_has_nothing_to_check() {
    let repo = repo_with("dist/a.js");
    let stub = Stub::answering(NO_FINDINGS);
    let (none, _) = run_batched(repo.path(), &Mode::Baseline, "a2-none", &stub, &|_| {});
    assert_eq!(none.status, "nothing");
    assert_eq!(stub.requests(), 0);
}

#[test]
fn a3_a_check_has_its_own_slot_beside_the_commit_message() {
    let message = session::generation_gate().try_enter().expect("free");
    let check = admit_check().expect("a check runs beside a commit message");
    let refused = admit_check().err().expect("a second check is refused");
    assert!(refused.contains("check is already running"), "{refused}");
    assert!(session::generation_gate().try_enter().is_none());
    drop(message);

    // The message is really written while the check's slot is still held.
    let repo = repo_with("a.rs");
    write(repo.path(), "a.rs", "let changed = 1;\n");
    let stub = Stub::answering("feat: change");
    let written = generate_with_selection_spawner(
        "a3-message",
        repo.path(),
        &["a.rs".to_string()],
        false,
        None,
        None,
        &stub.spawner(),
    );
    assert_eq!(written.status, "ready", "{written:?}");
    drop(check);
    assert!(admit_check().is_ok());
}

// ----------------------------------------------------------------- R10, R11 new shipped rules

fn shipped_rule(id: &str) -> Rule {
    defaults()
        .into_iter()
        .find(|rule| rule.id == id)
        .expect("shipped rule")
}

fn make_rule(id: &str, text: &str) -> Rule {
    Rule {
        id: id.into(),
        text: text.into(),
        severity: Severity::Medium,
        check: "A changed line breaks it.".into(),
        area: None,
    }
}

fn asked_prompt(stub: &Stub) -> String {
    let raw = stub.asked();
    let line = raw.lines().next().expect("one request");
    let request: serde_json::Value = serde_json::from_str(line).expect("request");
    request["params"]["prompt"]
        .as_str()
        .expect("prompt")
        .to_string()
}

fn asked_requests(stub: &Stub) -> Vec<serde_json::Value> {
    stub.asked()
        .lines()
        .map(|line| serde_json::from_str(line).expect("request"))
        .collect()
}

fn asked_system(request: &serde_json::Value) -> String {
    request["params"]["system"]
        .as_str()
        .unwrap_or("")
        .to_string()
}

fn asked_text(request: &serde_json::Value) -> String {
    request["params"]["prompt"]
        .as_str()
        .unwrap_or("")
        .to_string()
}

#[test]
fn r10_the_dry_rule_is_shipped_on_switchable_and_keeps_saved_choices() {
    let all = defaults();
    assert_eq!(all.len(), 8);
    let dry = shipped_rule("no-duplicated-code");
    assert_eq!(dry.severity, Severity::Medium);
    assert!(dry.text.contains("DRY"), "{}", dry.text);
    assert!(dry.text.contains("comment"), "{}", dry.text);
    assert!(dry.text.to_lowercase().contains("reason"), "{}", dry.text);
    assert!(dry.check.contains("duplicate"), "{}", dry.check);
    assert!(dry.check.contains("real reason"), "{}", dry.check);
    assert!(dry.text.chars().count() <= 300);
    assert!(dry.check.chars().count() <= 300);

    let dir = tempdir().expect("dir");
    let w = known(&["w1"]);
    let view = rules_view(dir.path(), &w, "w1").expect("view");
    let listed = view
        .defaults
        .iter()
        .find(|d| d.rule.id == "no-duplicated-code")
        .expect("listed");
    assert!(listed.enabled);
    assert!(!listed.overridden);

    let off = set_default_enabled(dir.path(), &w, "w1", "no-duplicated-code", false).expect("off");
    assert!(
        !off.defaults
            .iter()
            .find(|d| d.rule.id == "no-duplicated-code")
            .expect("listed")
            .enabled
    );
    let restart = rules_view(dir.path(), &w, "w1").expect("view again");
    assert!(
        !restart
            .defaults
            .iter()
            .find(|d| d.rule.id == "no-duplicated-code")
            .expect("listed")
            .enabled
    );
    assert!(!ids(&RuleStore::load(dir.path()).effective("w1"))
        .contains(&"no-duplicated-code".to_string()));
    set_default_enabled(dir.path(), &w, "w1", "no-duplicated-code", true).expect("on");
    assert!(ids(&RuleStore::load(dir.path()).effective("w1"))
        .contains(&"no-duplicated-code".to_string()));
}

#[test]
fn r10_adding_new_defaults_keeps_the_saved_choices_of_the_earlier_six() {
    let dir = tempdir().expect("dir");
    fs::write(
        dir.path().join("quality-rules.json"),
        r#"{"version":1,"disabledDefaults":["no-debug-leftovers"],"workspaces":{"w1":{"rules":[],"starterDone":true}}}"#,
    )
    .expect("file");
    let w = known(&["w1"]);
    let view = rules_view(dir.path(), &w, "w1").expect("view");
    assert_eq!(view.defaults.len(), 8);
    let by_id = |id: &str| {
        view.defaults
            .iter()
            .find(|d| d.rule.id == id)
            .expect("rule")
    };
    assert!(!by_id("no-debug-leftovers").enabled);
    for id in [
        "no-hardcoded-secrets",
        "no-swallowed-errors",
        "no-injection",
        "no-unbounded-work",
        "no-unreleased-resources",
        "no-duplicated-code",
        "small-server-limits",
    ] {
        assert!(by_id(id).enabled, "{id} is switched on");
    }
    let active = RuleStore::load(dir.path()).effective("w1");
    assert!(!ids(&active).contains(&"no-debug-leftovers".to_string()));
    assert!(ids(&active).contains(&"no-duplicated-code".to_string()));
    assert!(ids(&active).contains(&"small-server-limits".to_string()));
}

#[test]
fn r10_a_check_sends_the_dry_rule_and_accepts_its_finding() {
    let repo = repo_with("a.rs");
    write(repo.path(), "a.rs", "one\ntwo\n");
    let dry = shipped_rule("no-duplicated-code");
    let found = Stub::answering(
        r#"{"findings":[{"rule":"no-duplicated-code","file":"a.rs","line":2,"severity":"medium","reason":"Line repeats code above."}]}"#,
    );
    let result = run_check(&CheckArgs {
        root: repo.path(),
        mode: &Mode::Uncommitted,
        rules: &defaults(),
        request_id: "r10-found",
        accept_secrets: false,
        tool: None,
        model: None,
        spawner: &found.spawner(),
    });
    assert_eq!(result.status, "done", "{:?}", result.message);
    assert_eq!(result.findings.len(), 1);
    assert_eq!(result.findings[0].rule_id, "no-duplicated-code");
    let prompt = asked_prompt(&found);
    assert!(prompt.contains(&dry.text), "rule wording reaches the model");
    assert!(prompt.contains(&dry.check), "rule check reaches the model");
    assert!(
        prompt.contains("bare label"),
        "the bare-label example reaches the model"
    );

    let quiet = Stub::answering(r#"{"findings":[]}"#);
    let none = run_check(&CheckArgs {
        root: repo.path(),
        mode: &Mode::Uncommitted,
        rules: &defaults(),
        request_id: "r10-quiet",
        accept_secrets: false,
        tool: None,
        model: None,
        spawner: &quiet.spawner(),
    });
    assert_eq!(none.status, "done", "{:?}", none.message);
    assert!(none.findings.is_empty());
}

#[test]
fn r10_a_workspace_or_global_rule_with_the_same_id_wins_over_the_built_in() {
    let dir = tempdir().expect("dir");
    let w = known(&["w1"]);
    let own = input(
        "no-duplicated-code",
        "Our own DRY rule.",
        "high",
        "Our own check.",
    );
    let view = save_rule(dir.path(), &w, "workspace", "w1", None, &own).expect("own");
    assert!(
        view.defaults
            .iter()
            .find(|d| d.rule.id == "no-duplicated-code")
            .expect("listed")
            .overridden
    );
    let active = RuleStore::load(dir.path()).effective("w1");
    let matching: Vec<_> = active
        .iter()
        .filter(|r| r.id.eq_ignore_ascii_case("no-duplicated-code"))
        .collect();
    assert_eq!(matching.len(), 1);
    assert_eq!(matching[0].text, "Our own DRY rule.");

    let dir = tempdir().expect("dir");
    fs::write(
        dir.path().join("quality-rules.json"),
        r#"{"version":1,"globalRules":[{"id":"SMALL-SERVER-LIMITS","text":"Our global limit rule.","severity":"low","check":"Our check."}]}"#,
    )
    .expect("file");
    let store = RuleStore::load(dir.path());
    let active = store.effective("w1");
    let matching: Vec<_> = active
        .iter()
        .filter(|r| r.id.eq_ignore_ascii_case("small-server-limits"))
        .collect();
    assert_eq!(matching.len(), 1);
    assert_eq!(matching[0].id, "SMALL-SERVER-LIMITS");
    assert_eq!(matching[0].text, "Our global limit rule.");
    let view = rules_view(dir.path(), &w, "w1").expect("view");
    assert!(
        view.defaults
            .iter()
            .find(|d| d.rule.id == "small-server-limits")
            .expect("listed")
            .overridden
    );
}

#[test]
fn r11_the_small_server_rule_is_shipped_with_grading_that_reaches_the_model() {
    let rule = shipped_rule("small-server-limits");
    assert_eq!(rule.severity, Severity::Medium);
    for part in [
        "1,000,000",
        "2 GB",
        "EC2",
        "input/output",
        "network calls",
        "async",
        "loops",
        "no-unbounded-work",
    ] {
        assert!(rule.text.contains(part), "missing {part}: {}", rule.text);
    }
    for part in [
        "severity by effect",
        "high =",
        "medium =",
        "low =",
        "run out of memory or connections",
    ] {
        assert!(rule.check.contains(part), "missing {part}: {}", rule.check);
    }
    assert!(rule.text.chars().count() <= 300);
    assert!(rule.check.chars().count() <= 300);

    let dir = tempdir().expect("dir");
    let w = known(&["w1"]);
    let view = rules_view(dir.path(), &w, "w1").expect("view");
    let listed = view
        .defaults
        .iter()
        .find(|d| d.rule.id == "small-server-limits")
        .expect("listed");
    assert!(listed.enabled);
    set_default_enabled(dir.path(), &w, "w1", "small-server-limits", false).expect("off");
    assert!(!ids(&RuleStore::load(dir.path()).effective("w1"))
        .contains(&"small-server-limits".to_string()));

    let repo = repo_with("a.rs");
    write(repo.path(), "a.rs", "one\ntwo\n");
    for (severity, wanted) in [
        ("high", Severity::High),
        ("medium", Severity::Medium),
        ("low", Severity::Low),
    ] {
        let answer = format!(
            r#"{{"findings":[{{"rule":"small-server-limits","file":"a.rs","line":2,"severity":"{severity}","reason":"Loads all rows into memory."}}]}}"#
        );
        let stub = Stub::answering(&answer);
        let request_id = format!("r11-{severity}");
        let result = run_check(&CheckArgs {
            root: repo.path(),
            mode: &Mode::Uncommitted,
            rules: &defaults(),
            request_id: &request_id,
            accept_secrets: false,
            tool: None,
            model: None,
            spawner: &stub.spawner(),
        });
        assert_eq!(result.status, "done", "{severity}: {:?}", result.message);
        assert_eq!(result.findings.len(), 1);
        assert_eq!(result.findings[0].severity, wanted);
        let json = serde_json::to_value(&result.findings[0]).expect("json");
        assert_eq!(json["severity"], severity);
        assert!(json.get("score").is_none(), "no numeric score");
        let prompt = asked_prompt(&stub);
        assert!(
            prompt.contains(&rule.text),
            "rule wording reaches the model"
        );
        assert!(
            prompt.contains(&rule.check),
            "the grading reaches the model: {prompt}"
        );
    }
}

#[test]
fn r12_stack_rules_are_saved_once_with_their_own_done_mark() {
    let dir = tempdir().expect("dir");
    let w = known(&["w1"]);
    save_rule(dir.path(), &w, "workspace", "w1", None, &ok_input("mine")).expect("own");
    save_rule(
        dir.path(),
        &w,
        "global",
        "w1",
        None,
        &ok_input("global-rule"),
    )
    .expect("global");
    let mut store = RuleStore::load(dir.path());
    assert!(!store.stack_done("w1"));

    let added = store
        .add_stack_rules(
            "w1",
            vec![
                make_rule("no-duplicated-code", "Shipped id is left out."),
                make_rule("GLOBAL-RULE", "Global id is left out."),
                make_rule("MINE", "Workspace id is left out."),
                make_rule("stack-one", "First stack rule."),
                make_rule("STACK-ONE", "Duplicate inside the answer."),
                make_rule("stack-two", "Second stack rule."),
            ],
        )
        .expect("stack rules");
    assert_eq!(added, 2);
    assert!(store.stack_done("w1"));
    assert!(!store.starter_done("w1"));
    assert_eq!(
        ids(store.workspace_rules("w1")),
        vec![
            "mine".to_string(),
            "stack-one".to_string(),
            "stack-two".to_string()
        ]
    );

    let reloaded = RuleStore::load(dir.path());
    assert!(reloaded.stack_done("w1"));
    assert_eq!(
        ids(reloaded.workspace_rules("w1")),
        vec![
            "mine".to_string(),
            "stack-one".to_string(),
            "stack-two".to_string()
        ]
    );
    let text = fs::read_to_string(dir.path().join("quality-rules.json")).expect("file");
    assert!(text.contains("\"stackDone\": true"), "{text}");
    assert!(text.contains("\"starterDone\": false"), "{text}");
}

#[test]
fn r12_stack_rules_fill_only_the_room_left_under_forty() {
    let dir = tempdir().expect("dir");
    let existing: Vec<Rule> = (0..38)
        .map(|n| make_rule(&format!("own-{n}"), "Existing rule."))
        .collect();
    let file = serde_json::json!({
        "version": 1,
        "globalRules": [],
        "disabledDefaults": [],
        "workspaces": { "w1": { "rules": existing, "starterDone": true, "stackDone": false } }
    });
    fs::write(dir.path().join("quality-rules.json"), file.to_string()).expect("file");
    let mut store = RuleStore::load(dir.path());
    assert!(!store.stack_done("w1"));
    let generated = vec![
        make_rule("own-0", "Collides with an existing rule."),
        make_rule("fresh-1", "First fresh."),
        make_rule("fresh-2", "Second fresh."),
        make_rule("fresh-3", "Third fresh."),
    ];
    assert_eq!(store.add_stack_rules("w1", generated), Ok(2));
    let rules = store.workspace_rules("w1");
    assert_eq!(rules.len(), 40);
    assert_eq!(rules[38].id, "fresh-1");
    assert_eq!(rules[39].id, "fresh-2");
    assert!(store.stack_done("w1"));
}

#[test]
fn r12_at_most_twenty_stack_rules_are_saved_from_a_larger_answer() {
    let dir = tempdir().expect("dir");
    let mut store = RuleStore::load(dir.path());
    let generated: Vec<Rule> = (0..100)
        .map(|n| make_rule(&format!("stack-{n}"), "Generated rule."))
        .collect();
    assert_eq!(store.add_stack_rules("w1", generated), Ok(20));
    let reloaded = RuleStore::load(dir.path());
    let rules = reloaded.workspace_rules("w1");
    assert_eq!(rules.len(), 20);
    assert_eq!(rules[19].id, "stack-19");
    assert!(reloaded.stack_done("w1"));
}

#[test]
fn r12_stack_rules_with_no_room_save_nothing_and_keep_the_mark_unset() {
    let dir = tempdir().expect("dir");
    let existing: Vec<Rule> = (0..40)
        .map(|n| make_rule(&format!("own-{n}"), "Existing rule."))
        .collect();
    let file = serde_json::json!({
        "version": 1,
        "workspaces": { "w1": { "rules": existing, "starterDone": true, "stackDone": false } }
    });
    let original = file.to_string();
    fs::write(dir.path().join("quality-rules.json"), &original).expect("file");
    let mut store = RuleStore::load(dir.path());
    assert_eq!(
        store.add_stack_rules("w1", vec![make_rule("fresh", "Would not fit.")]),
        Ok(0)
    );
    assert!(!store.stack_done("w1"));
    assert_eq!(store.workspace_rules("w1").len(), 40);
    assert_eq!(
        fs::read_to_string(dir.path().join("quality-rules.json")).expect("file"),
        original
    );
}

#[test]
fn r12_an_answer_whose_ids_all_collide_marks_the_step_done_without_adding() {
    let dir = tempdir().expect("dir");
    let mut store = RuleStore::load(dir.path());
    let added = store
        .add_stack_rules(
            "w1",
            vec![
                make_rule("NO-DUPLICATED-CODE", "Shipped."),
                make_rule("small-server-limits", "Shipped too."),
            ],
        )
        .expect("saved");
    assert_eq!(added, 0);
    assert!(store.stack_done("w1"));
    assert!(store.workspace_rules("w1").is_empty());
}

#[test]
fn r12_a_failed_stack_save_keeps_neither_rules_nor_the_done_mark() {
    let dir = tempdir().expect("dir");
    let file = dir.path().join("quality-rules.json");
    let original = r#"{"globalRules":[{"id":"bad","text":"t"}]}"#;
    fs::write(&file, original).expect("file");
    let mut store = RuleStore::load(dir.path());
    let err = store
        .add_stack_rules("w1", vec![make_rule("fresh", "A stack rule.")])
        .expect_err("refused");
    assert!(err.contains("Nothing was saved"), "{err}");
    assert!(!store.stack_done("w1"));
    assert!(store.workspace_rules("w1").is_empty());
    assert_eq!(fs::read_to_string(&file).expect("file"), original);
}

#[test]
fn a1_a_saved_global_rule_with_a_new_shipped_id_still_wins_and_stays_editable() {
    let dir = tempdir().expect("dir");
    let w = known(&["w1"]);
    fs::write(
        dir.path().join("quality-rules.json"),
        r#"{"version":1,"globalRules":[
            {"id":"no-duplicated-code","text":"My own copy rule.","severity":"low","check":"My check."},
            {"id":"small-server-limits","text":"My own limit rule.","severity":"low","check":"My check."}
        ]}"#,
    )
    .expect("file");
    for id in ["no-duplicated-code", "small-server-limits"] {
        let active = RuleStore::load(dir.path()).effective("w1");
        let matching: Vec<_> = active
            .iter()
            .filter(|r| r.id.eq_ignore_ascii_case(id))
            .collect();
        assert_eq!(matching.len(), 1, "{id}");
        assert!(matching[0].text.starts_with("My own"), "{id}");
        let view = rules_view(dir.path(), &w, "w1").expect("view");
        let shipped = view
            .defaults
            .iter()
            .find(|d| d.rule.id == id)
            .expect("shipped");
        assert!(
            shipped.overridden,
            "{id} says replaced by the user global rule"
        );
    }
    for (id, new_text) in [
        ("no-duplicated-code", "Edited duplicate rule."),
        ("small-server-limits", "Edited limit rule."),
    ] {
        let edit = input(id, new_text, "high", "Edited check.");
        let view =
            save_rule(dir.path(), &w, "global", "w1", Some(id), &edit).expect("edit allowed");
        let global = view
            .global
            .iter()
            .find(|g| g.rule.id == id)
            .expect("global rule");
        assert_eq!(global.rule.text, new_text);
    }
    for id in ["no-duplicated-code", "small-server-limits"] {
        delete_rule(dir.path(), &w, "global", "w1", id).expect("delete allowed");
        let active = RuleStore::load(dir.path()).effective("w1");
        let matching: Vec<_> = active
            .iter()
            .filter(|r| r.id.eq_ignore_ascii_case(id))
            .collect();
        assert_eq!(matching.len(), 1, "{id} falls back to the built-in");
        assert_ne!(matching[0].text, "My own copy rule.");
        let view = rules_view(dir.path(), &w, "w1").expect("view");
        assert!(
            !view
                .defaults
                .iter()
                .find(|d| d.rule.id == id)
                .expect("shipped")
                .overridden
        );
        assert!(
            delete_rule(dir.path(), &w, "global", "w1", id).is_err(),
            "{id} is shipped again"
        );
        let add = save_rule(dir.path(), &w, "global", "w1", None, &ok_input(id));
        assert!(add.is_err(), "{id} cannot be added as a new global rule");
    }
}

// ---------------------------------------------------------- R12 stack security rules

fn rules_json_answer(pairs: &[(&str, &str)]) -> String {
    let rules: Vec<serde_json::Value> = pairs
        .iter()
        .map(|(id, text)| {
            serde_json::json!({
                "id": id,
                "text": text,
                "severity": "medium",
                "check": "A changed line breaks it."
            })
        })
        .collect();
    serde_json::json!({ "rules": rules }).to_string()
}

fn workspace_store(workspace: serde_json::Value) -> (TempDir, Vec<String>) {
    let dir = tempdir().expect("dir");
    let file = serde_json::json!({ "version": 1, "workspaces": { "w1": workspace } });
    fs::write(dir.path().join("quality-rules.json"), file.to_string()).expect("file");
    (dir, known(&["w1"]))
}

#[test]
fn r12_an_open_with_existing_rules_writes_stack_rules_once_beside_the_old_ones() {
    let repo = repo_with("a.rs");
    write(repo.path(), "package.json", "{\"name\":\"x\"}\n");
    write(repo.path(), "app.py", "print('hello')\n");
    git(repo.path(), &["add", "."]);
    git(repo.path(), &["commit", "-q", "-m", "stack"]);
    write(repo.path(), "a.rs", "CONFIDENTIAL_SOURCE_BODY\n");
    // A starter-done mark must not count as done for the stack step.
    let (cfg, _) = workspace_store(serde_json::json!({
        "rules": [make_rule("mine", "Old rule.")],
        "starterDone": true,
        "stackDone": false
    }));
    let stub = Stub::answering(&rules_json_answer(&[
        ("no-eval-input", "Never evaluate user input."),
        ("a01-check-errors", "Check every fallible call."),
    ]));
    let result = stack::generate(
        cfg.path(),
        "w1",
        repo.path(),
        "r12-existing",
        None,
        None,
        &stub.spawner(),
    );
    assert_eq!(result.status, "generated", "{:?}", result.message);
    assert!(result.saved);
    assert_eq!(stub.requests(), 1);
    let store = RuleStore::load(cfg.path());
    assert!(store.stack_done("w1"));
    assert!(store.starter_done("w1"));
    assert_eq!(
        ids(store.workspace_rules("w1")),
        vec![
            "mine".to_string(),
            "no-eval-input".to_string(),
            "a01-check-errors".to_string()
        ]
    );
    assert_eq!(store.workspace_rules("w1")[0].text, "Old rule.");

    let asked = asked_requests(&stub);
    let system = asked_system(&asked[0]);
    assert!(
        system.contains("most common security exploits and developer mistakes"),
        "{system}"
    );
    assert!(
        system.contains("both problems particular to each language"),
        "{system}"
    );
    assert!(
        system.contains("problems common to all programming"),
        "{system}"
    );
    assert!(system.contains("every stack present"), "{system}");
    assert!(system.contains("at most 20 rules"), "{system}");
    let prompt = asked_text(&asked[0]);
    assert!(prompt.contains("Files:"), "{prompt}");
    assert!(prompt.contains("package.json"), "{prompt}");
    assert!(
        prompt.contains("rs=2") && prompt.contains("py=1"),
        "{prompt}"
    );
    assert!(
        !prompt.contains("CONFIDENTIAL_SOURCE_BODY"),
        "no source content sent"
    );
}

#[test]
fn r12_a_workspace_with_no_rules_gets_starting_and_stack_rules_in_one_wait() {
    let repo = repo_with("a.rs");
    let cfg = tempdir().expect("cfg");
    let stub = Stub::answering_each(&[
        &rules_json_answer(&[("start-one", "Starting rule.")]),
        &rules_json_answer(&[("stack-one", "Security rule.")]),
    ]);
    let first = stack::generate(
        cfg.path(),
        "w1",
        repo.path(),
        "r12-both",
        None,
        None,
        &stub.spawner(),
    );
    assert_eq!(first.status, "generated", "{:?}", first.message);
    assert!(first.saved);
    assert_eq!(stub.requests(), 2);
    let asked = asked_requests(&stub);
    assert!(asked_system(&asked[0]).contains("starting set of code quality rules"));
    assert!(asked_system(&asked[1]).contains("most common security exploits"));
    let store = RuleStore::load(cfg.path());
    assert!(store.starter_done("w1"));
    assert!(store.stack_done("w1"));
    assert_eq!(
        ids(store.workspace_rules("w1")),
        vec!["start-one".to_string(), "stack-one".to_string()]
    );
    assert_eq!(ids(&first.rules), ids(store.workspace_rules("w1")));

    // Opening again, even after a restart, writes nothing.
    let again = stack::generate(
        cfg.path(),
        "w1",
        repo.path(),
        "r12-both-again",
        None,
        None,
        &stub.spawner(),
    );
    assert_eq!(again.status, "notNeeded");
    assert!(!again.saved);
    assert_eq!(stub.requests(), 2);
}

#[test]
fn r12_an_invalid_starting_answer_never_stops_the_starting_rules_from_being_tried_again() {
    let repo = repo_with("a.rs");
    let cfg = tempdir().expect("cfg");
    let bad = Stub::answering("not json");
    let failed = stack::generate(
        cfg.path(),
        "w1",
        repo.path(),
        "r12-bad-starter",
        None,
        None,
        &bad.spawner(),
    );
    assert_eq!(failed.status, "failed", "{:?}", failed.message);
    assert!(!failed.saved);
    assert_eq!(bad.requests(), 1, "the stack step was not asked");
    let store = RuleStore::load(cfg.path());
    assert!(store.workspace_rules("w1").is_empty());
    assert!(!store.starter_done("w1"));
    assert!(!store.stack_done("w1"));

    let working = Stub::answering_each(&[
        &rules_json_answer(&[("start-one", "Starting rule.")]),
        &rules_json_answer(&[("stack-one", "Security rule.")]),
    ]);
    let next = stack::generate(
        cfg.path(),
        "w1",
        repo.path(),
        "r12-bad-starter-retry",
        None,
        None,
        &working.spawner(),
    );
    assert_eq!(next.status, "generated", "{:?}", next.message);
    assert_eq!(working.requests(), 2);
}

#[test]
fn r12_a_second_stack_beyond_the_name_cap_is_never_lost() {
    let repo = tempdir().expect("repo");
    git(repo.path(), &["init", "-q", "-b", "main"]);
    git(repo.path(), &["config", "user.name", "Test"]);
    git(repo.path(), &["config", "user.email", "test@example.com"]);
    git(repo.path(), &["config", "commit.gpgsign", "false"]);
    write(repo.path(), "package.json", "password=hunter2\n");
    for n in 0..305 {
        write(repo.path(), &format!("aaa{n:03}.rs"), "fn main() {}\n");
    }
    write(repo.path(), "zzz.py", "print('second stack')\n");
    git(repo.path(), &["add", "."]);
    git(repo.path(), &["commit", "-q", "-m", "many"]);

    let (cfg, _) = workspace_store(serde_json::json!({
        "rules": [],
        "starterDone": true,
        "stackDone": false
    }));
    let stub = Stub::answering(&rules_json_answer(&[("stack-one", "Security rule.")]));
    let result = stack::generate(
        cfg.path(),
        "w1",
        repo.path(),
        "r12-two-stacks",
        None,
        None,
        &stub.spawner(),
    );
    assert_eq!(result.status, "generated", "{:?}", result.message);
    assert_eq!(stub.requests(), 1);
    let asked = asked_requests(&stub);
    let prompt = asked_text(&asked[0]);
    assert!(
        prompt.contains("rs=305"),
        "all rust files counted: {prompt}"
    );
    assert!(
        prompt.contains("py=1"),
        "the second stack still reaches Hakiri: {prompt}"
    );
    assert!(
        prompt.contains("content withheld"),
        "secret manifest withheld: {prompt}"
    );
    assert!(!prompt.contains("hunter2"), "secret value never sent");
    assert!(!prompt.contains("fn main"), "no source content sent");
}

#[test]
fn r12_a_generated_stack_rule_is_used_by_a_check() {
    let repo = repo_with("a.rs");
    write(repo.path(), "a.rs", "one\ntwo\n");
    let (cfg, _) = workspace_store(serde_json::json!({
        "rules": [make_rule("mine", "Old rule.")],
        "starterDone": true,
        "stackDone": false
    }));
    let stub = Stub::answering(&rules_json_answer(&[(
        "no-eval-input",
        "Never evaluate user input.",
    )]));
    let saved = stack::generate(
        cfg.path(),
        "w1",
        repo.path(),
        "r12-check-save",
        None,
        None,
        &stub.spawner(),
    );
    assert_eq!(saved.status, "generated", "{:?}", saved.message);

    let rules = RuleStore::load(cfg.path()).effective("w1");
    let found = Stub::answering(
        r#"{"findings":[{"rule":"no-eval-input","file":"a.rs","line":2,"severity":"high","reason":"Evaluates user text."}]}"#,
    );
    let result = run_check(&CheckArgs {
        root: repo.path(),
        mode: &Mode::Uncommitted,
        rules: &rules,
        request_id: "r12-check",
        accept_secrets: false,
        tool: None,
        model: None,
        spawner: &found.spawner(),
    });
    assert_eq!(result.status, "done", "{:?}", result.message);
    assert_eq!(result.findings.len(), 1);
    assert_eq!(result.findings[0].rule_id, "no-eval-input");
    assert_eq!(result.findings[0].severity, Severity::High);
    assert!(asked_prompt(&found).contains("Never evaluate user input."));
}

#[test]
fn r12_deleted_or_edited_stack_rules_are_never_restored_by_a_later_open() {
    let repo = repo_with("a.rs");
    let (cfg, w) = workspace_store(serde_json::json!({
        "rules": [],
        "starterDone": true,
        "stackDone": false
    }));
    let stub = Stub::answering(&rules_json_answer(&[
        ("keep-edited", "Original stack rule."),
        ("to-delete", "Will be deleted."),
    ]));
    let first = stack::generate(
        cfg.path(),
        "w1",
        repo.path(),
        "r12-edit-first",
        None,
        None,
        &stub.spawner(),
    );
    assert_eq!(first.status, "generated", "{:?}", first.message);
    let edit = input("keep-edited", "My edited wording.", "high", "My check.");
    save_rule(
        cfg.path(),
        &w,
        "workspace",
        "w1",
        Some("keep-edited"),
        &edit,
    )
    .expect("edit");
    delete_rule(cfg.path(), &w, "workspace", "w1", "to-delete").expect("delete");
    // The stack changes, yet nothing is written again.
    write(repo.path(), "main.py", "print('new stack')\n");
    git(repo.path(), &["add", "."]);
    git(repo.path(), &["commit", "-q", "-m", "stack change"]);
    let quiet = Stub::answering(&rules_json_answer(&[("fresh", "Should never be saved.")]));
    let again = stack::generate(
        cfg.path(),
        "w1",
        repo.path(),
        "r12-edit-again",
        None,
        None,
        &quiet.spawner(),
    );
    assert_eq!(again.status, "notNeeded");
    assert_eq!(quiet.requests(), 0);
    let mut store = RuleStore::load(cfg.path());
    assert_eq!(
        ids(store.workspace_rules("w1")),
        vec!["keep-edited".to_string()]
    );
    assert_eq!(store.workspace_rules("w1")[0].text, "My edited wording.");
    assert!(store
        .add_stack_rules("w1", vec![make_rule("fresh", "No.")])
        .is_err());
}

#[test]
fn r12_no_room_skips_without_asking_and_runs_on_a_later_open_once_there_is_room() {
    let repo = repo_with("a.rs");
    let initial: Vec<Rule> = (0..MAX_RULES_PER_LEVEL)
        .map(|n| make_rule(&format!("own-{n}"), "Existing rule."))
        .collect();
    let (cfg, w) = workspace_store(serde_json::json!({
        "rules": initial,
        "starterDone": true,
        "stackDone": false
    }));
    let stub = Stub::answering(&rules_json_answer(&[
        ("fresh-1", "First fresh."),
        ("fresh-2", "Second fresh."),
        ("fresh-3", "Third fresh."),
        ("fresh-4", "Fourth fresh."),
    ]));
    let full = stack::generate(
        cfg.path(),
        "w1",
        repo.path(),
        "r12-full",
        None,
        None,
        &stub.spawner(),
    );
    assert_eq!(full.status, "skipped", "{:?}", full.message);
    assert!(!full.saved);
    let message = full.message.clone().expect("why");
    assert!(message.contains("40 rules"), "{message}");
    assert!(message.contains("once one is deleted"), "{message}");
    assert_eq!(stub.requests(), 0, "Hakiri is not asked with no room");
    let store = RuleStore::load(cfg.path());
    assert!(!store.stack_done("w1"));
    assert_eq!(store.workspace_rules("w1").len(), MAX_RULES_PER_LEVEL);

    for id in ["own-0", "own-1"] {
        delete_rule(cfg.path(), &w, "workspace", "w1", id).expect("delete");
    }
    let next = stack::generate(
        cfg.path(),
        "w1",
        repo.path(),
        "r12-room",
        None,
        None,
        &stub.spawner(),
    );
    assert_eq!(next.status, "generated", "{:?}", next.message);
    assert!(next.saved);
    assert_eq!(stub.requests(), 1);
    let asked = asked_requests(&stub);
    assert!(
        asked_system(&asked[0]).contains("at most 2 rules"),
        "only as many as fit: {}",
        asked_system(&asked[0])
    );
    let store = RuleStore::load(cfg.path());
    assert!(store.stack_done("w1"));
    let rules = store.workspace_rules("w1");
    assert_eq!(rules.len(), MAX_RULES_PER_LEVEL);
    assert_eq!(rules[38].id, "fresh-1");
    assert_eq!(rules[39].id, "fresh-2");
}

#[test]
fn r12_stopped_failed_invalid_not_ready_or_missing_hakiri_leaves_the_mark_unset() {
    let repo = repo_with("a.rs");
    let review = |cfg: &Path, id: &str, spawner: &Spawner| {
        stack::generate(cfg, "w1", repo.path(), id, None, None, spawner)
    };
    let existing = || {
        workspace_store(serde_json::json!({
            "rules": [make_rule("mine", "Old rule.")],
            "starterDone": true,
            "stackDone": false
        }))
        .0
    };

    // Invalid and empty answers.
    for (id, answer) in [
        ("r12-invalid", "here are some rules"),
        ("r12-empty", r#"{"rules":[]}"#),
    ] {
        let cfg = existing();
        let stub = Stub::answering(answer);
        let result = review(cfg.path(), id, &stub.spawner());
        assert_eq!(result.status, "failed", "{id}: {:?}", result.message);
        assert!(!result.saved);
        let store = RuleStore::load(cfg.path());
        assert!(!store.stack_done("w1"), "{id}");
        assert_eq!(ids(store.workspace_rules("w1")), vec!["mine".to_string()]);
    }

    // Hakiri not ready, and Hakiri not installed.
    let cfg = existing();
    let not_ready = Stub::not_ready("Sign in to Hakiri first.");
    let result = review(cfg.path(), "r12-not-ready", &not_ready.spawner());
    assert_eq!(result.status, "notReady", "{:?}", result.message);
    assert!(result.message.unwrap_or_default().contains("Sign in"));
    assert!(!RuleStore::load(cfg.path()).stack_done("w1"));
    assert_eq!(not_ready.requests(), 0, "not ready never asks");

    let missing = Spawner::hakiri(&repo.path().join("no-such-hakiri.exe"));
    let result = review(cfg.path(), "r12-missing", &missing);
    assert_eq!(result.status, "failed", "{:?}", result.message);
    assert!(!RuleStore::load(cfg.path()).stack_done("w1"));

    // Stopped.
    let cfg = existing();
    let stub = Stub::answering(&rules_json_answer(&[("never", "Stopped answer.")]));
    session::global().cancel("r12-stop");
    let result = review(cfg.path(), "r12-stop", &stub.spawner());
    assert_eq!(result.status, "cancelled", "{:?}", result.message);
    assert!(!result.saved);
    assert!(!RuleStore::load(cfg.path()).stack_done("w1"));
    assert_eq!(stub.requests(), 0);
}

#[test]
fn r12_a_saved_starting_step_survives_a_failed_stack_step_and_keeps_the_mark_unset() {
    let repo = repo_with("a.rs");
    let cfg = tempdir().expect("cfg");
    let stub = Stub::answering_each(&[
        &rules_json_answer(&[("start-one", "Starting rule.")]),
        "not json",
    ]);
    let first = stack::generate(
        cfg.path(),
        "w1",
        repo.path(),
        "r12-half",
        None,
        None,
        &stub.spawner(),
    );
    assert_eq!(first.status, "failed", "{:?}", first.message);
    assert!(first.saved, "something was saved in this run");
    let message = first.message.clone().expect("message");
    assert!(
        message.contains("Starting rules were written, but security rules were not."),
        "{message}"
    );
    let store = RuleStore::load(cfg.path());
    assert_eq!(
        ids(store.workspace_rules("w1")),
        vec!["start-one".to_string()]
    );
    assert!(store.starter_done("w1"));
    assert!(!store.stack_done("w1"));

    // A later open asks only for the stack step and keeps the starting rule.
    let retry = Stub::answering(&rules_json_answer(&[("stack-one", "Security rule.")]));
    let next = stack::generate(
        cfg.path(),
        "w1",
        repo.path(),
        "r12-half-retry",
        None,
        None,
        &retry.spawner(),
    );
    assert_eq!(next.status, "generated", "{:?}", next.message);
    assert_eq!(retry.requests(), 1);
    let store = RuleStore::load(cfg.path());
    assert_eq!(
        ids(store.workspace_rules("w1")),
        vec!["start-one".to_string(), "stack-one".to_string()]
    );
    assert!(store.stack_done("w1"));
}

#[test]
fn r12_a_stop_between_the_two_steps_is_honoured_with_the_same_request_id() {
    let repo = repo_with("a.rs");
    let cfg = tempdir().expect("cfg");
    let gate = cfg.path().join("gate");
    let stub = Stub::building(serde_json::json!({
        "text": "",
        "texts": [
            rules_json_answer(&[("start-one", "Starting rule.")]),
            rules_json_answer(&[("stack-one", "Security rule.")])
        ],
        "waitFor": gate,
        "waitFrom": 2
    }));
    let request_id = "r12-between";
    let cfg_path = cfg.path().to_path_buf();
    let repo_path = repo.path().to_path_buf();
    let handle = std::thread::spawn(move || {
        let result = stack::generate(
            &cfg_path,
            "w1",
            &repo_path,
            request_id,
            None,
            None,
            &stub.spawner(),
        );
        (result, stub)
    });
    // Wait until the starting rules are really saved, then Stop before step two.
    let rules_file = cfg.path().join("quality-rules.json");
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
    loop {
        let saved = fs::read_to_string(&rules_file)
            .map(|text| text.contains("start-one"))
            .unwrap_or(false);
        if saved {
            break;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "starting rules never saved"
        );
        std::thread::sleep(std::time::Duration::from_millis(25));
    }
    session::global().cancel(request_id);
    fs::write(&gate, "go").expect("gate");
    let (result, stub) = handle.join().expect("thread");
    assert_eq!(result.status, "cancelled", "{:?}", result.message);
    assert!(result.saved, "the starting rules saved are kept");
    let message = result.message.clone().expect("message");
    assert!(
        message.contains("Starting rules were written, but security rules were not."),
        "{message}"
    );
    assert!(stub.requests() <= 2, "step two never answered");
    let store = RuleStore::load(cfg.path());
    assert_eq!(
        ids(store.workspace_rules("w1")),
        vec!["start-one".to_string()]
    );
    assert!(store.starter_done("w1"));
    assert!(!store.stack_done("w1"));
}

#[test]
fn r12_not_git_or_no_known_stack_sends_nothing_and_says_why() {
    let plain = tempdir().expect("plain");
    write(plain.path(), "a.rs", "fn main() {}\n");
    let (cfg, _) = workspace_store(serde_json::json!({
        "rules": [make_rule("mine", "Old rule.")],
        "starterDone": true,
        "stackDone": false
    }));
    let stub = Stub::answering(&rules_json_answer(&[("never", "Never saved.")]));
    let not_git = stack::generate(
        cfg.path(),
        "w1",
        plain.path(),
        "r12-not-git",
        None,
        None,
        &stub.spawner(),
    );
    assert_eq!(not_git.status, "skipped", "{:?}", not_git.message);
    let message = not_git.message.clone().expect("why");
    assert!(message.contains("not a git repository"), "{message}");
    assert_eq!(stub.requests(), 0);
    assert!(!RuleStore::load(cfg.path()).stack_done("w1"));

    let prose = repo_with("notes.txt");
    let no_stack = stack::generate(
        cfg.path(),
        "w1",
        prose.path(),
        "r12-no-stack",
        None,
        None,
        &stub.spawner(),
    );
    assert_eq!(no_stack.status, "skipped", "{:?}", no_stack.message);
    let message = no_stack.message.clone().expect("why");
    assert!(message.contains("stack could not be told"), "{message}");
    assert_eq!(stub.requests(), 0);
    assert!(!RuleStore::load(cfg.path()).stack_done("w1"));
}

#[test]
fn r12_user_edits_while_hakiri_works_are_kept() {
    let repo = repo_with("a.rs");
    let (cfg, w) = workspace_store(serde_json::json!({
        "rules": [],
        "starterDone": true,
        "stackDone": false
    }));
    let gate = cfg.path().join("gate");
    let stub = Stub::answering_each_after_gate(
        &[&rules_json_answer(&[("stack-one", "Security rule.")])],
        &gate,
    );
    let capture = stub.capture.clone();
    let cfg_path = cfg.path().to_path_buf();
    let repo_path = repo.path().to_path_buf();
    let handle = std::thread::spawn(move || {
        let result = stack::generate(
            &cfg_path,
            "w1",
            &repo_path,
            "r12-midwork",
            None,
            None,
            &stub.spawner(),
        );
        (result, stub)
    });
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
    loop {
        let asked = fs::read_to_string(&capture)
            .map(|text| !text.trim().is_empty())
            .unwrap_or(false);
        if asked {
            break;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "Hakiri was never asked"
        );
        std::thread::sleep(std::time::Duration::from_millis(25));
    }
    save_rule(
        cfg.path(),
        &w,
        "workspace",
        "w1",
        None,
        &ok_input("mid-work"),
    )
    .expect("edit");
    fs::write(&gate, "go").expect("gate");
    let (result, stub) = handle.join().expect("thread");
    assert_eq!(result.status, "generated", "{:?}", result.message);
    assert_eq!(stub.requests(), 1);
    let store = RuleStore::load(cfg.path());
    assert_eq!(
        ids(store.workspace_rules("w1")),
        vec!["mid-work".to_string(), "stack-one".to_string()]
    );
    assert_eq!(store.workspace_rules("w1")[0].text, "Keep it simple.");
    assert!(store.stack_done("w1"));
}

// ------------------------------------------------------- A5 characterization: the check result

/// Pins the shape the window reads today, so saving history cannot change it (USR-004).
#[test]
fn a5_characterization_a_finished_check_result_keeps_its_shape() {
    let repo = repo_with("a.rs");
    write(repo.path(), "a.rs", "one\ntwo\n");
    let stub = Stub::answering(
        r#"{"findings":[{"rule":"no-injection","file":"a.rs","line":2,"severity":"high","reason":"Joins user text."}]}"#,
    );
    let rules = defaults();
    let result = run_check(&CheckArgs {
        root: repo.path(),
        mode: &Mode::Uncommitted,
        rules: &rules,
        request_id: "a5-shape",
        accept_secrets: false,
        tool: None,
        model: None,
        spawner: &stub.spawner(),
    });
    let rule = rules
        .iter()
        .find(|r| r.id == "no-injection")
        .expect("shipped rule");
    assert_eq!(
        serde_json::to_value(&result).expect("json"),
        serde_json::json!({
            "status": "done",
            "message": null,
            "findings": [{
                "ruleId": "no-injection",
                "ruleName": rule.text,
                "ruleCheck": rule.check,
                "file": "a.rs",
                "line": 2,
                "severity": "high",
                "reason": "Joins user text.",
                "fix": null,
                "area": "security",
            }],
            "counts": { "high": 1, "medium": 0, "low": 0 },
            "verdict": "blocking",
            "fileCounts": [{ "file": "a.rs", "high": 1, "medium": 0, "low": 0 }],
            "files": ["a.rs"],
            "skippedBinary": [],
            "secretFiles": [],
            "truncated": false,
            "baseline": false,
            "notes": [],
            "partlyChecked": [],
            "byArea": {
                "security": { "high": 1, "medium": 0, "low": 0 },
                "health": { "high": 0, "medium": 0, "low": 0 },
                "efficiency": { "high": 0, "medium": 0, "low": 0 },
                "unsorted": { "high": 0, "medium": 0, "low": 0 },
            },
            "rulesByArea": { "security": 2, "health": 3, "efficiency": 3, "unsorted": 0 },
            "included":"Staged, unstaged and new (untracked) text files. Deleted and binary files are skipped.",
        })
    );
}

#[test]
fn r5_a3_a_finished_check_carries_the_same_area_numbers_as_its_saved_entry() {
    let repo = repo_with("a.rs");
    write(repo.path(), "a.rs", "one\ntwo\n");
    let stub = Stub::answering(
        r#"{"findings":[{"rule":"no-injection","file":"a.rs","line":2,"severity":"high","reason":"Joins user text."}]}"#,
    );
    let config = tempdir().expect("config dir");
    let result = check_and_record(
        &CheckArgs {
            root: repo.path(),
            mode: &Mode::Uncommitted,
            rules: &defaults(),
            request_id: "a3-same-numbers",
            accept_secrets: false,
            tool: None,
            model: None,
            spawner: &stub.spawner(),
        },
        config.path(),
        "w",
        || vec!["w".to_string()],
        &|_, _| {},
    );
    let saved = history::page(config.path(), &["w".to_string()], "w", 1).expect("history");
    let entry = &saved.entries[0];
    assert_eq!(result.by_area.security.high, 1);
    assert_eq!(result.by_area, entry.summary.by_area);
    assert_eq!(result.rules_by_area, entry.rules_by_area);
}

// --------------------------------------------------------- R1-R3 what the history is told

#[test]
fn r1_r3_a_run_reports_whether_it_was_stopped_or_had_failed_batches() {
    let repo = three_batches();
    let rules = defaults();
    let run = |stub: &Stub, id: &str, stop_after_one: bool| {
        let spawner = stub.spawner();
        run_check_recorded(
            &CheckArgs {
                root: repo.path(),
                mode: &Mode::Uncommitted,
                rules: &rules,
                request_id: id,
                accept_secrets: false,
                tool: None,
                model: None,
                spawner: &spawner,
            },
            &|done, _| {
                if stop_after_one && done == 1 {
                    session::global().cancel(id);
                }
            },
        )
    };

    let (done, facts) = run(&Stub::answering(NO_FINDINGS), "r1-facts-whole", false);
    assert_eq!(done.status, "done");
    assert!(!facts.stopped && !facts.failed && !facts.file_limit);

    let (done, facts) = run(&Stub::answering(ONE_LOW), "r1-facts-stop", true);
    assert_eq!(done.status, "done");
    assert!(facts.stopped && !facts.failed);
    assert_eq!(facts.rule_counts.get("x").map(|c| c.low), Some(1));

    let stub = Stub::failing_on(NO_FINDINGS, "big3.rs");
    let (done, facts) = run(&stub, "r1-facts-fail", false);
    assert_eq!(done.status, "done");
    assert!(facts.failed && !facts.stopped);
}

#[test]
fn r3_a_run_hakiri_stopped_being_ready_for_is_saved_as_failed_and_not_plotted() {
    let repo = three_batches();
    // A whole-project check reads tracked files only.
    git(repo.path(), &["add", "."]);
    git(repo.path(), &["commit", "-q", "-m", "big"]);
    let rules = defaults();
    let config = tempdir().expect("config dir");
    let stub = Stub::not_ready_after(1, NO_FINDINGS);
    let result = check_and_record(
        &CheckArgs {
            root: repo.path(),
            mode: &Mode::Baseline,
            rules: &rules,
            request_id: "r3-unready-midway",
            accept_secrets: false,
            tool: None,
            model: None,
            spawner: &stub.spawner(),
        },
        config.path(),
        "w",
        || vec!["w".to_string()],
        &|_, _| {},
    );
    assert_eq!(result.status, "done", "{:?}", result.message);
    assert_eq!(stub.requests(), 1, "{:?}", result.notes);
    assert!(
        result.notes.iter().any(|note| note.contains("Signed out.")),
        "{:?}",
        result.notes
    );

    let known = ["w".to_string()];
    let saved = history::page(config.path(), &known, "w", 1).expect("history");
    assert_eq!(saved.total, 1);
    assert!(saved.entries[0].summary.failed && !saved.entries[0].summary.stopped);
    assert!(history::trends(config.path(), &known, "w")
        .expect("trends")
        .is_empty());
}

#[test]
fn r2_counts_per_rule_are_taken_before_the_list_is_cut() {
    let findings: Vec<Finding> = (1..=MAX_FINDINGS as u32 + 7)
        .map(|line| Finding {
            rule_id: "No-Injection".into(),
            rule_name: None,
            rule_check: None,
            file: "a.rs".into(),
            line,
            severity: Severity::Low,
            reason: "Joins user text.".into(),
            fix: None,
            area: None,
        })
        .collect();
    let report = build(findings);
    assert_eq!(report.findings.len(), MAX_FINDINGS);
    assert_eq!(
        report.rule_counts.get("no-injection").map(|c| c.low),
        Some(MAX_FINDINGS as u32 + 7)
    );
}

// ------------------------------------------------------------- R1 a finished check is saved

#[test]
fn r2_a_check_since_a_branch_saves_the_commit_id_it_was_made_against() {
    let repo = repo_with("a.rs");
    git(repo.path(), &["branch", "base"]);
    write(repo.path(), "a.rs", "two\n");
    let head = Command::new("git")
        .args(["rev-parse", "base"])
        .current_dir(repo.path())
        .output()
        .expect("git runs");
    let id = String::from_utf8_lossy(&head.stdout).trim().to_string();
    let rules = defaults();
    let config = tempdir().expect("config dir");
    let stub = Stub::answering(NO_FINDINGS);
    let result = check_and_record(
        &CheckArgs {
            root: repo.path(),
            mode: &Mode::Since("base".into()),
            rules: &rules,
            request_id: "r2-since-branch",
            accept_secrets: false,
            tool: None,
            model: None,
            spawner: &stub.spawner(),
        },
        config.path(),
        "w",
        || vec!["w".to_string()],
        &|_, _| {},
    );
    assert_eq!(result.status, "done", "{:?}", result.message);

    let known = ["w".to_string()];
    let saved = history::page(config.path(), &known, "w", 1).expect("history");
    assert_eq!(id.len(), 40);
    assert_eq!(
        saved.entries[0].summary.commit.as_deref(),
        Some(id.as_str())
    );
}

#[test]
fn r1_r2_a_finished_check_is_saved_once_unless_its_workspace_was_removed_while_it_ran() {
    let repo = repo_with("a.rs");
    write(repo.path(), "a.rs", "two\n");
    let rules = defaults();
    let config = tempdir().expect("config dir");
    let stub = Stub::answering(NO_FINDINGS);
    let spawner = stub.spawner();
    let run = |id: &str, known: &[&str]| {
        check_and_record(
            &CheckArgs {
                root: repo.path(),
                mode: &Mode::Uncommitted,
                rules: &rules,
                request_id: id,
                accept_secrets: false,
                tool: None,
                model: None,
                spawner: &spawner,
            },
            config.path(),
            "w",
            || known.iter().map(|id| id.to_string()).collect(),
            &|_, _| {},
        )
    };
    let total = || {
        history::page(config.path(), &["w".to_string()], "w", 1)
            .expect("history")
            .total
    };

    assert_eq!(run("r1-record-removed", &[]).status, "done");
    assert_eq!(total(), 0);
    assert_eq!(run("r1-record-kept", &["w"]).status, "done");
    assert_eq!(total(), 1);
}

#[test]
fn r1_a_history_that_cannot_be_written_leaves_the_result_as_it_was() {
    let repo = repo_with("a.rs");
    write(repo.path(), "a.rs", "two\n");
    let rules = defaults();
    let config = tempdir().expect("config dir");
    // A file where the history folder belongs.
    write(config.path(), "quality-history", "in the way");
    let stub = Stub::answering(NO_FINDINGS);
    let result = check_and_record(
        &CheckArgs {
            root: repo.path(),
            mode: &Mode::Uncommitted,
            rules: &rules,
            request_id: "r1-record-blocked",
            accept_secrets: false,
            tool: None,
            model: None,
            spawner: &stub.spawner(),
        },
        config.path(),
        "w",
        || vec!["w".to_string()],
        &|_, _| {},
    );
    assert_eq!(result.status, "done");
    assert_eq!(result.message, None);
    assert!(result.not_saved.is_some());
}

#[test]
fn r11_a_check_over_a_damaged_history_says_it_was_not_saved_and_leaves_it_alone() {
    let repo = repo_with("a.rs");
    write(repo.path(), "a.rs", "two\n");
    let rules = defaults();
    let config = tempdir().expect("config dir");
    let stub = Stub::answering(NO_FINDINGS);
    let spawner = stub.spawner();
    let run = |id: &str| {
        check_and_record(
            &CheckArgs {
                root: repo.path(),
                mode: &Mode::Uncommitted,
                rules: &rules,
                request_id: id,
                accept_secrets: false,
                tool: None,
                model: None,
                spawner: &spawner,
            },
            config.path(),
            "w",
            || vec!["w".to_string()],
            &|_, _| {},
        )
    };

    let saved = run("r11-saved");
    assert_eq!(saved.not_saved, None);
    let json = serde_json::to_value(&saved).expect("json");
    assert!(json.get("notSaved").is_none(), "{json}");

    let index = config.path().join("quality-history/w/index.json");
    fs::write(&index, "{ not json").expect("damage");
    let result = run("r11-damaged");
    assert_eq!(result.status, "done");
    let why = result.not_saved.as_deref().expect("says it was not saved");
    assert!(why.contains("could not be read"), "{why}");
    let json = serde_json::to_value(&result).expect("json");
    assert_eq!(json["notSaved"], why);
    assert_eq!(fs::read_to_string(&index).expect("index"), "{ not json");
}

// ------------------------------------------------------------------------- R8 sorting rules

const OLD_RULES: &str = r#"{"version":1,
    "globalRules":[{"id":"old-global","text":"Global wording.","severity":"low","check":"Global check."}],
    "workspaces":{"w1":{"starterDone":true,"stackDone":true,"rules":[
        {"id":"old-own","text":"Own wording.","severity":"high","check":"Own check."},
        {"id":"done-own","text":"Sorted already.","severity":"low","check":"c","area":"health"}]}}}"#;

fn old_rules() -> TempDir {
    let dir = tempdir().expect("dir");
    fs::write(dir.path().join("quality-rules.json"), OLD_RULES).expect("rules file");
    dir
}

fn sort_rules(dir: &Path, id: &str, stub: &Stub) -> sorting::SortResult {
    sorting::sort(dir, "w1", id, None, None, &stub.spawner(), &|_, _| {})
}

fn saved_areas(dir: &Path) -> Vec<Option<Area>> {
    let store = RuleStore::load(dir);
    store
        .global_rules()
        .iter()
        .chain(store.workspace_rules("w1"))
        .map(|rule| rule.area)
        .collect()
}

#[test]
fn r8_rules_with_no_area_are_sorted_once_and_only_their_area_changes() {
    let dir = old_rules();
    let before = RuleStore::load(dir.path());
    let stub = Stub::answering(
        r#"{"areas":[{"n":1,"area":"security"},{"n":2,"area":"efficiency"},{"n":9,"area":"health"}]}"#,
    );
    assert!(sorting::needed(dir.path(), "w1"));
    let progress = RefCell::new(Vec::new());

    let result = sorting::sort(
        dir.path(),
        "w1",
        "r8-once",
        None,
        None,
        &stub.spawner(),
        &|done, total| progress.borrow_mut().push((done, total)),
    );

    assert_eq!((result.status.as_str(), result.sorted), ("sorted", 2));
    assert_eq!(*progress.borrow(), [(0, 1)]);
    let sent = stub.asked();
    assert!(sent.contains("old-global | Global wording. | Global check."));
    assert!(sent.contains("old-own"));
    assert!(
        !sent.contains("done-own"),
        "sorted rules are not asked about"
    );
    assert_eq!(
        saved_areas(dir.path()),
        [
            Some(Area::Security),
            Some(Area::Efficiency),
            Some(Area::Health)
        ]
    );
    let after = RuleStore::load(dir.path());
    let without_area = |rules: &[Rule]| -> Vec<Rule> {
        rules
            .iter()
            .map(|rule| Rule {
                area: None,
                ..rule.clone()
            })
            .collect()
    };
    assert_eq!(
        without_area(after.global_rules()),
        without_area(before.global_rules())
    );
    assert_eq!(
        without_area(after.workspace_rules("w1")),
        without_area(before.workspace_rules("w1"))
    );
    assert!(after.starter_done("w1") && after.stack_done("w1"));

    // Nothing left: no request, and nothing shown as running.
    assert!(!sorting::needed(dir.path(), "w1"));
    let again = sorting::sort(
        dir.path(),
        "w1",
        "r8-again",
        None,
        None,
        &stub.spawner(),
        &|_, _| panic!("no progress with nothing to sort"),
    );
    assert_eq!(again.status, "notNeeded");
    assert_eq!(stub.requests(), 1);
}

#[test]
fn r8_a_partial_answer_sorts_what_it_covers_and_the_rest_is_asked_next_time() {
    let dir = old_rules();
    let partial = Stub::answering(
        r#"{"areas":[{"n":2,"area":"health"},{"n":1,"area":"speed"},{"n":0,"area":"health"}]}"#,
    );
    assert_eq!(sort_rules(dir.path(), "r8-part", &partial).sorted, 1);
    assert_eq!(
        saved_areas(dir.path()),
        [None, Some(Area::Health), Some(Area::Health)]
    );

    let rest = Stub::answering(r#"{"areas":[{"n":1,"area":"security"}]}"#);
    assert_eq!(sort_rules(dir.path(), "r8-rest", &rest).sorted, 1);
    assert!(rest.asked().contains("old-global"));
    assert!(!rest.asked().contains("old-own"));
}

#[test]
fn r8_a_bad_or_unavailable_answer_says_why_and_changes_nothing() {
    for (n, (stub, status)) in [
        (Stub::answering("Here are the areas."), "failed"),
        (Stub::answering(r#"{"areas":[]}"#), "failed"),
        (Stub::not_ready("Signed out."), "notReady"),
    ]
    .into_iter()
    .enumerate()
    {
        let dir = old_rules();
        let result = sort_rules(dir.path(), &format!("r8-bad-{n}"), &stub);
        assert_eq!(result.status, status);
        assert!(result.message.is_some_and(|m| !m.is_empty()));
        assert_eq!(
            fs::read_to_string(dir.path().join("quality-rules.json")).expect("file"),
            OLD_RULES
        );
        assert!(sorting::needed(dir.path(), "w1"), "tried again next time");
    }
}

#[test]
fn r8_unreadable_rules_are_not_sent_anywhere() {
    let dir = tempdir().expect("dir");
    fs::write(dir.path().join("quality-rules.json"), "{ not json").expect("file");
    let stub = Stub::answering("{}");
    assert!(!sorting::needed(dir.path(), "w1"));
    assert_eq!(
        sort_rules(dir.path(), "r8-broken", &stub).status,
        "notNeeded"
    );
    assert_eq!(stub.requests(), 0);
}

#[test]
fn r8_closing_the_tab_cancels_sorting_and_writes_nothing() {
    let dir = old_rules();
    let stub = Stub::answering(r#"{"areas":[{"n":1,"area":"health"}]}"#);
    session::global().cancel("r8-stop");
    assert_eq!(sort_rules(dir.path(), "r8-stop", &stub).status, "cancelled");
    assert_eq!(saved_areas(dir.path()), [None, None, Some(Area::Health)]);
}

#[test]
fn r8_a_choice_or_an_edit_made_while_sorting_runs_is_never_overwritten() {
    let dir = old_rules();
    let gate = dir.path().join("gate");
    let stub = Stub::answering_each_after_gate(
        &[r#"{"areas":[{"n":1,"area":"security"},{"n":2,"area":"security"}]}"#],
        &gate,
    );
    let path = dir.path().to_path_buf();
    let capture = stub.capture.clone();
    let handle = std::thread::spawn(move || {
        let result = sort_rules(&path, "r8-meanwhile", &stub);
        (result, stub)
    });
    // Only act once Hakiri has the request, so the rules were read before these changes.
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
    while !capture.exists() {
        assert!(std::time::Instant::now() < deadline, "never asked");
        std::thread::sleep(std::time::Duration::from_millis(25));
    }
    let w = known(&["w1"]);
    let mut picked = input("old-global", "Global wording.", "low", "Global check.");
    picked.area = Some("efficiency".into());
    save_rule(dir.path(), &w, "global", "w1", Some("old-global"), &picked).expect("picked");
    let reworded = input("old-own", "Own wording, changed.", "high", "Own check.");
    save_rule(
        dir.path(),
        &w,
        "workspace",
        "w1",
        Some("old-own"),
        &reworded,
    )
    .expect("reworded");
    fs::write(&gate, "go").expect("gate");

    let (result, _stub) = handle.join().expect("thread");
    assert_eq!((result.status.as_str(), result.sorted), ("sorted", 0));
    assert_eq!(
        saved_areas(dir.path()),
        [
            Some(Area::Efficiency),
            Some(Area::Health),
            Some(Area::Health)
        ]
    );
}

#[test]
fn r8_sorting_changes_only_rules_that_still_read_as_they_were_asked_about() {
    let dir = old_rules();
    let choice = |id: &str, text: &str| AreaChoice {
        level: Level::Workspace,
        id: id.into(),
        text: text.into(),
        check: "Own check.".into(),
        area: Area::Security,
    };
    let mut store = RuleStore::load(dir.path());
    let changed = store
        .apply_areas("w1", &[choice("old-own", "Older wording.")])
        .expect("saved");
    assert_eq!(changed, 0);
    assert_eq!(saved_areas(dir.path()), [None, None, Some(Area::Health)]);
}
