#![cfg(windows)]

//! Hakiri core behaviour: executable resolution (R3), the bounded diff built from the selected
//! changed paths including untracked files (R5, R1, A2), the fixed prompt (R5, R1), the secret
//! screen (A1), the per-generation session (A3, A4), the JSON-RPC sidecar dialogue (R3) and the
//! full generate outcome mapping (R1, R3, R4, R5). The sidecar is exercised against a small
//! PowerShell stub, so no real Hakiri install is needed.

use serde_json::{json, Value};
use std::cell::RefCell;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;
use std::time::Duration;
use tempfile::{tempdir, TempDir};
use tinkerdeck_lib::config::ConfigStore;
use tinkerdeck_lib::features::hakiri::commands::{
    generate_with_saved_model, propose_conflict_with,
};
use tinkerdeck_lib::features::hakiri::conflict::{compose_prompt, propose_captured};
use tinkerdeck_lib::features::hakiri::diff::{
    collect_diff, collect_diff_from, Snapshot, MAX_DIFF_CHARS,
};
use tinkerdeck_lib::features::hakiri::generate::{
    generate, generate_captured_with_progress, generate_with, generate_with_model_spawner,
    generate_with_selection_spawner, Suggestion,
};
use tinkerdeck_lib::features::hakiri::models::{
    list_with, list_with_timeout, listing_gate, ModelListing,
};
use tinkerdeck_lib::features::hakiri::prompt::{
    clean_reply, compose, SUMMARY_SYSTEM_PROMPT, SYSTEM_PROMPT,
};
use tinkerdeck_lib::features::hakiri::resolve::{resolve_with, Sources};
use tinkerdeck_lib::features::hakiri::secrets::{scan, SecretKind};
use tinkerdeck_lib::features::hakiri::session::{self, generation_gate, Gate, Registry, Session};
use tinkerdeck_lib::features::hakiri::sidecar::{Sidecar, Spawner};
use tinkerdeck_lib::features::hakiri::version;
use tinkerdeck_lib::git::{changes, merge, MergeOutcome};

// -------------------------------------------------------------------------------- fixtures

fn git(dir: &Path, args: &[&str]) {
    let output = Command::new("git")
        .args([
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.com",
            "-c",
            "commit.gpgsign=false",
        ])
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

fn git_out(dir: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .args(args)
        .current_dir(dir)
        .output()
        .expect("git runs");
    String::from_utf8_lossy(&output.stdout).trim().to_string()
}

fn write(dir: &Path, rel: &str, text: &str) {
    let path = dir.join(rel);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("fixture folder");
    }
    fs::write(path, text).expect("fixture file");
}

fn repo() -> TempDir {
    let dir = tempdir().expect("temp dir");
    git(dir.path(), &["init", "-q", "-b", "main"]);
    git(dir.path(), &["config", "user.name", "Test"]);
    git(dir.path(), &["config", "user.email", "test@example.com"]);
    git(dir.path(), &["config", "commit.gpgsign", "false"]);
    write(dir.path(), "a.txt", "one\n");
    git(dir.path(), &["add", "."]);
    git(dir.path(), &["commit", "-q", "-m", "first"]);
    dir
}

fn stage(dir: &Path) -> String {
    git_out(dir, &["diff", "--cached", "--name-only"])
}

fn touch(path: &Path) {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("fixture folder");
    }
    fs::write(path, "").expect("fixture file");
}

// ------------------------------------------------------------------------- process liveness

fn is_alive(pid: u32) -> bool {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    const STILL_ACTIVE: u32 = 259;
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() {
            return false;
        }
        let mut code: u32 = 0;
        let ok = GetExitCodeProcess(process, &mut code);
        CloseHandle(process);
        ok != 0 && code == STILL_ACTIVE
    }
}

fn wait_gone(pid: u32, timeout: Duration) -> bool {
    let start = std::time::Instant::now();
    loop {
        if !is_alive(pid) {
            return true;
        }
        if start.elapsed() >= timeout {
            return false;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}

// ---------------------------------------------------------------------------- stub sidecar

const STUB: &str = r#"
param([string]$ConfigPath)
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$cfg = Get-Content -Raw -LiteralPath $ConfigPath | ConvertFrom-Json
$capture = $cfg.capture
$pidfile = $cfg.pidfile
if ($pidfile) { [System.IO.File]::WriteAllText($pidfile, [string]$PID) }
if ($cfg.stderr) { [Console]::Error.WriteLine([string]$cfg.stderr); [Console]::Error.Flush() }
function Send($id, $result) {
  $msg = [ordered]@{ jsonrpc = '2.0'; id = $id; result = $result }
  [Console]::Out.WriteLine(($msg | ConvertTo-Json -Compress -Depth 20))
  [Console]::Out.Flush()
}
function SendError($id, $text) {
  $msg = [ordered]@{ jsonrpc = '2.0'; id = $id; error = [ordered]@{ code = -32000; message = $text } }
  [Console]::Out.WriteLine(($msg | ConvertTo-Json -Compress -Depth 20))
  [Console]::Out.Flush()
}
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if ($line.Trim().Length -eq 0) { continue }
  if ($capture) { [System.IO.File]::AppendAllText($capture, $line + "`n") }
  try { $request = $line | ConvertFrom-Json } catch { continue }
  $id = $request.id
  switch ($request.method) {
    'hello' {
      $mode = $cfg.hello
      if ($mode -eq 'silent') { Start-Sleep -Seconds 60; break }
      if ($mode -eq 'exit') { exit 0 }
      if ($mode -eq 'malformed') { [Console]::Out.WriteLine('this is not json'); [Console]::Out.Flush(); continue }
      if ($mode -eq 'error') { SendError $id 'hello failed'; continue }
      $result = [ordered]@{}
      if ($cfg.version) { $result['hakiriVersion'] = $cfg.version }
      Send $id $result
    }
    'setup' {
      $mode = $cfg.setup.mode
      if ($mode -eq 'silent') { Start-Sleep -Seconds 60; break }
      if ($mode -eq 'exit') { exit 0 }
      if ($mode -eq 'malformed') { [Console]::Out.WriteLine('{ broken'); [Console]::Out.Flush(); continue }
      if ($mode -eq 'error') { SendError $id 'setup failed'; continue }
      $result = [ordered]@{ ready = ($mode -eq 'ready') }
      if ($cfg.setup.details) { $result['details'] = $cfg.setup.details }
      if ($cfg.setup.nextSteps) { $result['nextSteps'] = $cfg.setup.nextSteps }
      Send $id $result
    }
    'ask' {
      $mode = $cfg.ask.mode
      if ($mode -eq 'silent') { Start-Sleep -Seconds 60; break }
      if ($mode -eq 'exit') { exit 0 }
      if ($mode -eq 'malformed') { [Console]::Out.WriteLine('not json at all'); [Console]::Out.Flush(); continue }
      if ($mode -eq 'error') { SendError $id 'ask failed'; continue }
      if ($cfg.ask.failOn -and $line.Contains($cfg.ask.failOn)) { SendError $id 'batch failed'; continue }
      Send $id ([ordered]@{ text = $cfg.ask.text })
    }
    'shutdown' {
      Send $id ([ordered]@{})
      exit 0
    }
    default {
      SendError $id ('unknown method ' + $request.method)
    }
  }
}
"#;

struct Stub {
    _dir: TempDir,
    script: PathBuf,
    config: PathBuf,
    capture: PathBuf,
    pidfile: PathBuf,
}

impl Stub {
    fn new() -> Stub {
        let dir = tempdir().expect("stub dir");
        let script = dir.path().join("stub.ps1");
        fs::write(&script, STUB).expect("stub script");
        let config = dir.path().join("config.json");
        let capture = dir.path().join("capture.jsonl");
        let pidfile = dir.path().join("stub.pid");
        Stub {
            _dir: dir,
            script,
            config,
            capture,
            pidfile,
        }
    }

    fn configure(&self, mut value: Value) {
        value["capture"] = json!(self.capture.to_string_lossy().to_string());
        value["pidfile"] = json!(self.pidfile.to_string_lossy().to_string());
        fs::write(
            &self.config,
            serde_json::to_vec(&value).expect("config json"),
        )
        .expect("config file");
    }

    /// The pid the stub wrote when it started, once it has started.
    fn pid(&self) -> Option<u32> {
        let start = std::time::Instant::now();
        loop {
            if let Ok(text) = fs::read_to_string(&self.pidfile) {
                if let Ok(pid) = text.trim().parse::<u32>() {
                    return Some(pid);
                }
            }
            if start.elapsed() >= Duration::from_secs(5) {
                return None;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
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

    fn captured(&self) -> Vec<Value> {
        let Ok(text) = fs::read_to_string(&self.capture) else {
            return Vec::new();
        };
        text.lines()
            .filter(|line| !line.trim().is_empty())
            .filter_map(|line| serde_json::from_str::<Value>(line).ok())
            .collect()
    }
}

fn session_for(id: &str) -> (Registry, Arc<Session>) {
    let registry = Registry::new();
    let session = registry.begin(id).expect("session begins");
    (registry, session)
}

fn ready_config(stub: &Stub, text: &str) {
    stub.configure(json!({
        "hello": "ok",
        "setup": { "mode": "ready" },
        "ask": { "mode": "text", "text": text },
    }));
}

// ------------------------------------------------------------------------------- resolver

#[test]
fn r3_hakiri_bin_is_used_even_when_not_on_path() {
    let d = tempdir().expect("dir");
    let bin = d.path().join("custom/hakiri.exe");
    touch(&bin);
    let path_dir = d.path().join("onpath");
    let on_path = path_dir.join("hakiri.exe");
    touch(&on_path);
    let sources = Sources {
        hakiri_bin: Some(bin.clone()),
        app_dir: None,
        local_appdata: None,
        path: Some(std::env::join_paths([path_dir]).expect("path list")),
    };
    assert_eq!(resolve_with(&sources), Some(bin));
}

#[test]
fn r3_the_app_folder_beats_the_known_install_folders_and_path() {
    let d = tempdir().expect("dir");
    let app_dir = d.path().join("app");
    let app = app_dir.join("hakiri.exe");
    touch(&app);
    let local = d.path().join("local");
    touch(&local.join("Programs/Hakiri/hakiri.exe"));
    let path_dir = d.path().join("onpath");
    touch(&path_dir.join("hakiri.exe"));
    let sources = Sources {
        hakiri_bin: None,
        app_dir: Some(app_dir),
        local_appdata: Some(local),
        path: Some(std::env::join_paths([path_dir]).expect("path list")),
    };
    assert_eq!(resolve_with(&sources), Some(app));
}

#[test]
fn r3_known_install_folders_beat_path_and_the_local_bin_folder_is_next() {
    let d = tempdir().expect("dir");
    let local = d.path().join("local");
    let programs = local.join("Programs/Hakiri/hakiri.exe");
    touch(&programs);
    let local_bin = local.join("Hakiri/bin/hakiri.exe");
    touch(&local_bin);
    let path_dir = d.path().join("onpath");
    touch(&path_dir.join("hakiri.exe"));
    let path = Some(std::env::join_paths([path_dir]).expect("path list"));

    let with_programs = Sources {
        hakiri_bin: None,
        app_dir: None,
        local_appdata: Some(local.clone()),
        path: path.clone(),
    };
    assert_eq!(resolve_with(&with_programs), Some(programs));

    fs::remove_file(local.join("Programs/Hakiri/hakiri.exe")).expect("remove");
    let with_local_bin = Sources {
        hakiri_bin: None,
        app_dir: None,
        local_appdata: Some(local),
        path,
    };
    assert_eq!(resolve_with(&with_local_bin), Some(local_bin));
}

#[test]
fn r3_a_stray_hakiri_earlier_on_path_does_not_beat_known_locations() {
    let d = tempdir().expect("dir");
    let local = d.path().join("local");
    let known = local.join("Hakiri/bin/hakiri.exe");
    touch(&known);
    let stray_dir = d.path().join("stray");
    let stray = stray_dir.join("hakiri.exe");
    touch(&stray);
    let sources = Sources {
        hakiri_bin: None,
        app_dir: None,
        local_appdata: Some(local),
        path: Some(std::env::join_paths([stray_dir]).expect("path list")),
    };
    assert_eq!(resolve_with(&sources), Some(known));
}

#[test]
fn r3_path_is_the_last_resort_and_a_missing_hakiri_bin_falls_through() {
    let d = tempdir().expect("dir");
    let path_dir = d.path().join("onpath");
    let on_path = path_dir.join("hakiri.exe");
    touch(&on_path);
    let app_dir = d.path().join("app");
    let app = app_dir.join("hakiri.exe");

    let missing_bin = Sources {
        hakiri_bin: Some(d.path().join("missing.exe")),
        app_dir: Some(app_dir.clone()),
        local_appdata: None,
        path: Some(std::env::join_paths([path_dir.clone()]).expect("path list")),
    };
    // The missing HAKIRI_BIN is skipped; with no app file yet, PATH is used.
    assert_eq!(resolve_with(&missing_bin), Some(on_path.clone()));

    touch(&app);
    let app_wins = Sources {
        hakiri_bin: Some(d.path().join("missing.exe")),
        app_dir: Some(app_dir),
        local_appdata: None,
        path: Some(std::env::join_paths([path_dir]).expect("path list")),
    };
    assert_eq!(resolve_with(&app_wins), Some(app));
}

// ----------------------------------------------------------------------------------- diff

#[test]
fn r5_only_selected_changed_paths_are_read_and_included() {
    let d = repo();
    write(d.path(), "a.txt", "AAA changed\n");
    write(d.path(), "b.txt", "BBB changed\n");
    git(d.path(), &["add", "b.txt"]);
    let diff = collect_diff(d.path(), &["a.txt".to_string()]).expect("diff");
    assert!(diff.text.contains("AAA changed"), "{}", diff.text);
    assert!(!diff.text.contains("BBB changed"), "{}", diff.text);
    assert_eq!(diff.paths, vec!["a.txt".to_string()]);
}

#[test]
fn r7_a_glob_like_selected_path_never_pulls_in_an_unselected_sibling() {
    let d = repo();
    write(d.path(), "a1.txt", "SIBLING-BODY\n");
    write(d.path(), "a[1].txt", "SELECTED-BODY\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "second"]);
    write(d.path(), "a1.txt", "SIBLING-SECRET\n");
    write(d.path(), "a[1].txt", "SELECTED-CHANGED\n");
    let diff = collect_diff(d.path(), &["a[1].txt".to_string()]).expect("diff");
    assert!(diff.text.contains("SELECTED-CHANGED"), "{}", diff.text);
    assert!(
        !diff.text.contains("SIBLING-SECRET"),
        "an unselected sibling leaked: {}",
        diff.text
    );
}

#[test]
fn r5_selected_untracked_files_are_included() {
    let d = repo();
    write(d.path(), "new file.txt", "hello-new\n");
    let diff = collect_diff(d.path(), &["new file.txt".to_string()]).expect("diff");
    assert!(diff.text.contains("new file.txt"), "{}", diff.text);
    assert!(diff.text.contains("+hello-new"), "{}", diff.text);
}

#[test]
fn r5_a_symlinked_untracked_file_never_reads_outside_the_repository() {
    let d = repo();
    let outside = tempdir().expect("outside dir");
    let secret = outside.path().join("outside.txt");
    fs::write(&secret, "TOPSECRET-OUTSIDE\n").expect("outside file");
    let link = d.path().join("link.txt");
    std::os::windows::fs::symlink_file(&secret, &link).expect("create symlink");
    let diff = collect_diff(d.path(), &["link.txt".to_string()]).expect("diff");
    assert!(!diff.text.contains("TOPSECRET-OUTSIDE"), "{}", diff.text);
}

#[test]
fn r1_a_selected_deleted_file_is_shown_as_a_deletion() {
    let d = repo();
    fs::remove_file(d.path().join("a.txt")).expect("remove");
    let diff = collect_diff(d.path(), &["a.txt".to_string()]).expect("diff");
    assert!(diff.text.contains("deleted file mode"), "{}", diff.text);
    assert!(diff.text.contains("-one"), "{}", diff.text);
}

#[test]
fn a2_a_path_outside_the_change_list_is_rejected() {
    let d = repo();
    write(d.path(), "changed.txt", "x\n");
    let error = collect_diff(d.path(), &["changed.txt".to_string(), "a.txt".to_string()])
        .expect_err("unchanged a.txt must be refused");
    assert!(error.contains("a.txt"), "{error}");
}

#[test]
fn r5_an_unreasonably_large_selection_is_rejected_before_any_work() {
    let selected: Vec<String> = (0..=10_000).map(|i| format!("file-{i}.txt")).collect();
    let error = collect_diff(Path::new("does-not-exist"), &selected)
        .expect_err("an oversized selection must be refused");
    assert!(error.contains("Too many files"), "{error}");
}

#[test]
fn r5_an_empty_selection_is_an_empty_untruncated_diff() {
    let d = repo();
    let diff = collect_diff(d.path(), &[]).expect("diff");
    assert!(diff.text.is_empty());
    assert!(!diff.truncated);
    assert!(diff.paths.is_empty());
}

#[test]
fn r5_a_large_diff_is_bounded_and_truncated() {
    let d = repo();
    let big = "a".repeat(300_000);
    write(d.path(), "big.txt", &format!("{big}\n"));
    git(d.path(), &["add", "big.txt"]);
    git(d.path(), &["commit", "-q", "-m", "big"]);
    let changed = "b".repeat(300_000);
    write(d.path(), "big.txt", &format!("{changed}\n"));
    let diff = collect_diff(d.path(), &["big.txt".to_string()]).expect("diff");
    assert!(diff.truncated, "a 300k change must be cut");
    assert!(diff.text.chars().count() <= MAX_DIFF_CHARS);
}

#[test]
fn r5_binary_content_is_not_sent_as_raw_bytes() {
    let d = repo();
    let mut bytes: Vec<u8> = Vec::new();
    for value in 0u8..=255u8 {
        bytes.push(value);
    }
    fs::write(d.path().join("blob.bin"), &bytes).expect("binary file");
    let diff = collect_diff(d.path(), &["blob.bin".to_string()]).expect("diff");
    assert!(diff.text.contains("Binary file added"), "{}", diff.text);
    assert!(!diff.text.contains('\u{0}'), "no raw NUL may be sent");
}

#[test]
fn r5_paths_with_spaces_and_non_ascii_are_handled() {
    let d = repo();
    write(d.path(), "a b.txt", "space\n");
    write(d.path(), "café.txt", "accent\n");
    let diff =
        collect_diff(d.path(), &["a b.txt".to_string(), "café.txt".to_string()]).expect("diff");
    assert!(diff.text.contains("a b.txt"), "{}", diff.text);
    assert!(diff.text.contains("café.txt"), "{}", diff.text);
    assert!(diff.text.contains("+accent"), "{}", diff.text);
}

#[test]
fn r5_a_rename_is_handled_without_corruption() {
    let d = repo();
    git(d.path(), &["mv", "a.txt", "renamed.txt"]);
    let diff = collect_diff(d.path(), &["renamed.txt".to_string()]).expect("diff");
    assert!(diff.text.contains("renamed.txt"), "{}", diff.text);
    assert!(diff.text.contains("+one"), "{}", diff.text);
    assert!(!diff.truncated, "a tiny rename must not be cut");
}

#[test]
fn r5_a_captured_snapshot_is_reused_rather_than_a_fresh_status_scan() {
    // One click captures the repo info and change list once and passes the snapshot down
    // (PERF-001). If a later step re-ran `git status`, the now-clean file would be rejected.
    let d = repo();
    write(d.path(), "a.txt", "one\nchanged\n");
    let snapshot = Snapshot::capture(d.path())
        .expect("snapshot")
        .expect("a repository");

    // Commit the change so a fresh status scan would report nothing changed.
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "second"]);

    let diff = collect_diff_from(&snapshot, &["a.txt".to_string()])
        .expect("the captured change list must be used, not a fresh scan");
    assert_eq!(diff.paths, vec!["a.txt".to_string()]);
    assert!(
        diff.text.is_empty(),
        "the working tree is clean now, so the reused diff is empty: {}",
        diff.text
    );
}

#[test]
fn r5_a_snapshot_capture_reads_root_and_head_without_a_second_worktree_scan() {
    // A repository with no commits has an empty HEAD; the snapshot must still carry the root and
    // the change list, which the one status read plus the cheap rev-parse probes provide.
    let d = tempdir().expect("temp dir");
    git(d.path(), &["init", "-q", "-b", "main"]);
    write(d.path(), "first.txt", "hello\n");
    let snapshot = Snapshot::capture(d.path())
        .expect("snapshot")
        .expect("a repository");
    assert_eq!(
        std::fs::canonicalize(&snapshot.info.toplevel).expect("captured root"),
        std::fs::canonicalize(d.path()).expect("fixture root")
    );
    assert!(snapshot.info.head.is_none(), "no commit exists yet");
    assert_eq!(snapshot.changes.len(), 1);
    assert_eq!(snapshot.changes[0].path, "first.txt");
}

// --------------------------------------------------------------------------------- prompt

#[test]
fn r5_the_prompt_is_capped_at_two_hundred_thousand_characters() {
    let huge = "x".repeat(300_000);
    let prompt = compose(&huge, "repo");
    assert!(prompt.chars().count() <= 200_000);
    assert!(
        prompt.contains("cut to fit the prompt size limit"),
        "{prompt}"
    );
}

#[test]
fn r7_a_conflict_prompt_is_capped_at_two_hundred_thousand_characters() {
    let huge = "x".repeat(300_000);
    let prompt = compose_prompt("conflicted.txt", &huge);
    assert!(
        prompt.chars().count() <= 200_000,
        "the conflict prompt must not exceed Hakiri's cap"
    );
    assert!(
        prompt.contains("cut to fit the prompt size limit"),
        "a truncated conflict prompt says so"
    );
    assert!(prompt.contains("conflicted.txt"), "the file path is kept");
}

#[test]
fn r1_the_prompt_carries_the_fixed_system_instruction() {
    assert!(SYSTEM_PROMPT.to_lowercase().contains("imperative"));
    let prompt = compose("+one\n", "my-repo");
    assert!(prompt.contains("my-repo"), "{prompt}");
    assert!(prompt.contains("+one"), "{prompt}");
}

#[test]
fn r5_a_plain_reply_is_trimmed_and_a_fence_is_unwrapped() {
    assert_eq!(clean_reply("  feat: x\n"), "feat: x");
    assert_eq!(clean_reply("```\nfeat: x\n\nbody\n```"), "feat: x\n\nbody");
    assert_eq!(clean_reply("```text\nfeat: y\n```"), "feat: y");
}

// -------------------------------------------------------------------------------- secrets

#[test]
fn r7_a1_likely_secret_files_and_lines_are_detected() {
    let paths = vec![
        "src/.env".to_string(),
        "README.md".to_string(),
        "deploy/key.pem".to_string(),
    ];
    let hits = scan(&paths, "");
    let env = hits
        .iter()
        .find(|hit| hit.path == "src/.env")
        .expect(".env");
    assert_eq!(env.kinds, vec![SecretKind::EnvironmentFile], "{hits:?}");
    let key = hits
        .iter()
        .find(|hit| hit.path == "deploy/key.pem")
        .expect("key.pem");
    assert_eq!(key.kinds, vec![SecretKind::PrivateKey], "{hits:?}");
    assert!(!hits.iter().any(|hit| hit.path == "README.md"), "{hits:?}");

    let diff = "diff --git a/config.txt b/config.txt\n+API_KEY=sk-live-abc123\n";
    let hits = scan(&["config.txt".to_string()], diff);
    let config = hits
        .iter()
        .find(|hit| hit.path == "config.txt")
        .expect("config.txt");
    assert_eq!(config.kinds, vec![SecretKind::ApiKey], "{hits:?}");
}

#[test]
fn r7_the_warning_names_the_kind_of_secret_it_detected() {
    // A diff-line secret must name its kind too, not just the file (R7).
    let diff = format!(
        "diff --git a/deploy.txt b/deploy.txt\n+{}RSA PRIVATE KEY-----\n",
        "-----BEGIN "
    );
    let hits = scan(&["deploy.txt".to_string()], &diff);
    let hit = hits
        .iter()
        .find(|hit| hit.path == "deploy.txt")
        .expect("deploy.txt");
    assert_eq!(hit.kinds, vec![SecretKind::PrivateKey], "{hits:?}");
}

#[test]
fn a1_a_clean_selection_produces_no_secret_hits() {
    let paths = vec!["src/main.rs".to_string()];
    let diff = "diff --git a/src/main.rs b/src/main.rs\n+fn main() {}\n-// a risk-free change\n";
    assert!(scan(&paths, diff).is_empty());
}

#[test]
fn r5_a_secret_after_large_multibyte_content_is_still_screened() {
    // Over 200,000 bytes but only 60,000 characters: the old byte cap stopped before the header.
    let mut diff = String::new();
    for _ in 0..60_000 {
        diff.push('\u{1F600}');
    }
    diff.push('\n');
    diff.push_str("diff --git a/leak.txt b/leak.txt\n");
    diff.push_str("+password=hunter2\n");
    let hits = scan(&["leak.txt".to_string()], &diff);
    assert!(hits.iter().any(|hit| hit.path == "leak.txt"), "{hits:?}");
}

#[test]
fn r5_a_risky_path_beyond_the_old_path_cap_is_still_checked() {
    // The diff builder refuses more than 10,000 paths, so every path handed to the scan is bounded
    // and must be name-checked rather than only the first 10,000.
    let mut paths: Vec<String> = (0..10_000).map(|i| format!("src/file-{i}.rs")).collect();
    paths.push("config/.env".to_string());
    let hits = scan(&paths, "");
    assert!(hits.iter().any(|hit| hit.path == "config/.env"), "{hits:?}");
}

// -------------------------------------------------------------------------------- session

#[test]
fn a4_a_session_can_be_cancelled_and_finished() {
    let registry = Registry::new();
    let session = registry.begin("a4-cancel").expect("begin");
    assert!(registry.is_registered("a4-cancel"));
    assert!(!session.is_cancelled());
    registry.cancel("a4-cancel");
    assert!(session.is_cancelled());
    registry.finish("a4-cancel");
    assert!(!registry.is_registered("a4-cancel"));
}

#[test]
fn a4_a_cancel_before_begin_stops_the_later_session() {
    let registry = Registry::new();
    registry.cancel("a4-early");
    let session = registry.begin("a4-early").expect("begin");
    assert!(session.is_cancelled());
    registry.finish("a4-early");
}

#[test]
fn r3_a_second_generation_is_refused_while_one_is_in_progress() {
    let gate = Gate::new();
    let first = gate
        .try_enter()
        .expect("the first generation takes the permit");
    assert!(
        gate.try_enter().is_none(),
        "a second generation must be refused while one is in progress"
    );
    drop(first);
    assert!(
        gate.try_enter().is_some(),
        "the permit is reusable once the generation finishes"
    );
}

#[test]
fn r3_a_concurrent_generation_returns_the_in_progress_outcome_and_starts_nothing() {
    let repo_dir = repo();
    write(repo_dir.path(), "a.txt", "one\nchanged\n");
    write(repo_dir.path(), "b.txt", "unselected\n");

    let held = generation_gate()
        .try_enter()
        .expect("hold the single generation permit");
    let snapshot = Snapshot::capture(repo_dir.path())
        .expect("snapshot")
        .expect("a repository");
    let suggestion = generate("gen-concurrent", &snapshot, &["a.txt".to_string()], false);
    drop(held);

    assert_eq!(suggestion.status, "failed", "{suggestion:?}");
    assert!(suggestion.text.is_none(), "no proposed message");
    let message = suggestion.message.unwrap_or_default().to_lowercase();
    assert!(message.contains("already in progress"), "{message}");
}

// -------------------------------------------------------------------------------- sidecar

#[test]
fn r3_the_sidecar_replies_over_newline_json_rpc() {
    let stub = Stub::new();
    ready_config(&stub, "feat: sidecar\n");
    let (_registry, session) = session_for("r3-dialogue");
    let mut sidecar = Sidecar::start(&stub.spawner(), session).expect("start");

    assert!(sidecar.call("hello", json!({})).is_ok());
    let setup = sidecar.call("setup", json!({})).expect("setup");
    assert_eq!(setup.get("ready").and_then(Value::as_bool), Some(true));
    let ask = sidecar
        .call("ask", json!({ "prompt": "p", "system": "s" }))
        .expect("ask");
    assert_eq!(
        ask.get("text").and_then(Value::as_str),
        Some("feat: sidecar\n")
    );
    sidecar.shutdown();

    let methods: Vec<String> = stub
        .captured()
        .iter()
        .filter_map(|request| request.get("method").and_then(Value::as_str))
        .map(str::to_string)
        .collect();
    assert!(methods.contains(&"hello".to_string()), "{methods:?}");
    assert!(methods.contains(&"ask".to_string()), "{methods:?}");
}

#[test]
fn r3_a_sidecar_that_never_replies_times_out_with_an_error() {
    let (_registry, session) = session_for("r3-timeout");
    let spawner = Spawner::command("cmd.exe", &["/C", "ping -n 10 127.0.0.1 >nul"])
        .with_timeout(Duration::from_millis(500));
    let mut sidecar = Sidecar::start(&spawner, session).expect("start");
    let error = sidecar
        .call("hello", json!({}))
        .expect_err("a silent sidecar must not hang");
    assert!(error.contains("did not reply"), "{error}");
    drop(sidecar);
}

#[test]
fn r3_a_malformed_or_missing_reply_fails_visibly() {
    let stub = Stub::new();
    stub.configure(json!({
        "hello": "ok",
        "setup": { "mode": "exit" },
        "ask": { "mode": "text", "text": "unused" },
    }));
    let (_registry, session) = session_for("r3-exit");
    let mut sidecar = Sidecar::start(&stub.spawner(), session).expect("start");
    assert!(sidecar.call("hello", json!({})).is_ok());
    let error = sidecar
        .call("setup", json!({}))
        .expect_err("an early exit must surface as an error");
    assert!(error.contains("stopped before"), "{error}");
}

#[test]
fn r3_sidecar_stderr_is_logged_as_diagnostics_and_never_the_message() {
    // The acceptance is that sidecar stderr is surfaced as a diagnostic and never becomes the
    // proposed message. Nothing would fail today if stderr were dropped, logged wrongly, or fed
    // into the reply, so point the app log at a temp folder and watch it.
    let log_dir = tempdir().expect("log dir");
    tinkerdeck_lib::logger::init(log_dir.path());

    let repo_dir = repo();
    write(repo_dir.path(), "a.txt", "one\nchanged\n");
    let stub = Stub::new();
    stub.configure(json!({
        "hello": "ok",
        "setup": { "mode": "ready" },
        "ask": { "mode": "text", "text": "feat: from stdout\n" },
        "stderr": "HAKIRI-STDERR-DIAGNOSTIC",
    }));

    let suggestion = generate_with(
        "r3-stderr",
        repo_dir.path(),
        &["a.txt".to_string()],
        false,
        &stub.spawner(),
    );
    assert_eq!(suggestion.status, "ready", "{suggestion:?}");
    let text = suggestion.text.unwrap_or_default();
    assert_eq!(text, "feat: from stdout");
    assert!(
        !text.contains("HAKIRI-STDERR-DIAGNOSTIC"),
        "stderr must never become the proposed message: {text}"
    );

    // The stderr drain thread logs each non-empty line as a diagnostic. Wait briefly for it, but
    // never forever.
    let log_path = log_dir.path().join("tinkerdeck.log");
    let start = std::time::Instant::now();
    loop {
        if let Ok(log) = fs::read_to_string(&log_path) {
            if log.contains("hakiri stderr: HAKIRI-STDERR-DIAGNOSTIC") {
                break;
            }
        }
        assert!(
            start.elapsed() < Duration::from_secs(5),
            "stderr must be logged as a diagnostic, log was {:?}",
            fs::read_to_string(&log_path)
        );
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn a4_cancelling_a_session_ends_a_blocked_sidecar_call() {
    let stub = Stub::new();
    stub.configure(json!({
        "hello": "ok",
        "setup": { "mode": "ready" },
        "ask": { "mode": "silent" },
    }));
    let (registry, session) = session_for("a4-blocked");
    let mut sidecar = Sidecar::start(&stub.spawner(), session.clone()).expect("start");
    assert!(sidecar.call("hello", json!({})).is_ok());

    let handle = std::thread::spawn(move || sidecar.call("ask", json!({})));
    std::thread::sleep(Duration::from_millis(400));
    registry.cancel("a4-blocked");

    let result = handle.join().expect("call thread");
    assert!(result.is_err(), "a cancelled call must not succeed");
    assert!(session.is_cancelled());
    registry.finish("a4-blocked");
}

// ------------------------------------------------------------------------------- generate

#[test]
fn r1_generate_returns_the_sidecar_ask_text_for_the_selected_diff() {
    let repo_dir = repo();
    write(repo_dir.path(), "a.txt", "one\nTWO\n");
    let stub = Stub::new();
    ready_config(&stub, "feat: add two\n\nwhy\n");

    let before = stage(repo_dir.path());
    let suggestion = generate_with(
        "gen-ready",
        repo_dir.path(),
        &["a.txt".to_string()],
        false,
        &stub.spawner(),
    );
    assert_eq!(suggestion.status, "ready", "{suggestion:?}");
    assert_eq!(suggestion.text.as_deref(), Some("feat: add two\n\nwhy"));
    assert!(suggestion.message.is_none());
    assert_eq!(stage(repo_dir.path()), before, "the index must not change");

    let ask = stub
        .captured()
        .into_iter()
        .find(|request| request.get("method").and_then(Value::as_str) == Some("ask"))
        .expect("an ask was sent");
    let params = ask.get("params").expect("ask carries params");
    let prompt = params
        .get("prompt")
        .and_then(Value::as_str)
        .expect("ask carries a prompt");
    assert!(prompt.contains("a.txt"), "{prompt}");
    assert!(prompt.contains("+TWO"), "{prompt}");
    // R1: the fixed commit-message system instruction rides on the same ask request, so removing
    // it from the wire would fail here rather than silently leaving the model unguided.
    assert_eq!(
        params.get("system").and_then(Value::as_str),
        Some(SYSTEM_PROMPT),
        "the ask must carry the fixed system instruction"
    );
}

#[test]
fn r1_generate_reports_nothing_to_describe_for_an_empty_selection() {
    let repo_dir = repo();
    let stub = Stub::new();
    ready_config(&stub, "unused");
    let suggestion = generate_with("gen-empty", repo_dir.path(), &[], false, &stub.spawner());
    assert_eq!(suggestion.status, "noChanges", "{suggestion:?}");
    assert!(suggestion.text.is_none());
    assert!(stub.captured().is_empty(), "no sidecar may be started");
}

#[test]
fn r4_a_not_ready_setup_returns_next_steps_without_a_message() {
    let repo_dir = repo();
    write(repo_dir.path(), "a.txt", "one\nchanged\n");
    let stub = Stub::new();
    stub.configure(json!({
        "hello": "ok",
        "setup": {
            "mode": "notReady",
            "details": "No AI tool is signed in.",
            "nextSteps": ["Sign in to Claude Code", "Run hakiri setup"],
        },
        "ask": { "mode": "text", "text": "unused" },
    }));

    let suggestion = generate_with(
        "gen-not-ready",
        repo_dir.path(),
        &["a.txt".to_string()],
        false,
        &stub.spawner(),
    );
    assert_eq!(suggestion.status, "notReady", "{suggestion:?}");
    assert!(suggestion.text.is_none(), "no proposed message");
    let message = suggestion.message.unwrap_or_default();
    assert!(message.contains("No AI tool"), "{message}");
    let steps = suggestion.next_steps.unwrap_or_default();
    assert!(steps.contains("Sign in to Claude Code"), "{steps}");
    assert!(steps.contains("Run hakiri setup"), "{steps}");

    let asked = stub
        .captured()
        .iter()
        .any(|request| request.get("method").and_then(Value::as_str) == Some("ask"));
    assert!(!asked, "not-ready must not ask for a message");
}

#[test]
fn r4_a_ready_setup_proceeds_without_a_not_ready_message() {
    let repo_dir = repo();
    write(repo_dir.path(), "a.txt", "one\nready\n");
    let stub = Stub::new();
    ready_config(&stub, "feat: ready\n");
    let suggestion = generate_with(
        "gen-ready-2",
        repo_dir.path(),
        &["a.txt".to_string()],
        false,
        &stub.spawner(),
    );
    assert_eq!(suggestion.status, "ready", "{suggestion:?}");
    assert!(suggestion.next_steps.is_none());
    assert!(suggestion.message.is_none());
}

#[test]
fn r3_a_missing_executable_is_a_visible_generation_error() {
    let repo_dir = repo();
    write(repo_dir.path(), "a.txt", "one\nchanged\n");
    let missing = Spawner::hakiri(&repo_dir.path().join("no-such-hakiri.exe"));
    let suggestion = generate_with(
        "gen-missing",
        repo_dir.path(),
        &["a.txt".to_string()],
        false,
        &missing,
    );
    assert_eq!(suggestion.status, "failed", "{suggestion:?}");
    let message = suggestion.message.unwrap_or_default();
    assert!(message.contains("not found"), "{message}");
}

#[test]
fn r3_a_sidecar_failure_is_reported_as_a_failed_generation() {
    let repo_dir = repo();
    write(repo_dir.path(), "a.txt", "one\nchanged\n");
    let stub = Stub::new();
    stub.configure(json!({
        "hello": "ok",
        "setup": { "mode": "error" },
        "ask": { "mode": "text", "text": "unused" },
    }));
    let suggestion = generate_with(
        "gen-failure",
        repo_dir.path(),
        &["a.txt".to_string()],
        false,
        &stub.spawner(),
    );
    assert_eq!(suggestion.status, "failed", "{suggestion:?}");
    let message = suggestion.message.unwrap_or_default();
    assert!(message.contains("setup failed"), "{message}");
}

#[test]
fn r7_a1_a_likely_secret_selection_needs_confirmation_and_sends_nothing() {
    let repo_dir = repo();
    write(repo_dir.path(), ".env", "API_KEY=sk-live-secret\n");
    let stub = Stub::new();
    ready_config(&stub, "unused");

    let selection = [".env".to_string()];
    let suggestion = generate_with(
        "gen-secret",
        repo_dir.path(),
        &selection,
        false,
        &stub.spawner(),
    );
    assert_eq!(suggestion.status, "needsConfirmation", "{suggestion:?}");
    assert!(suggestion.text.is_none());
    assert!(
        suggestion.files.contains(&".env".to_string()),
        "{suggestion:?}"
    );
    let message = suggestion.message.clone().unwrap_or_default();
    assert!(
        message.contains("environment file"),
        "the warning must name the kind of secret: {message}"
    );
    assert!(
        !message.contains("sk-live-secret"),
        "the warning must never repeat the secret value: {message}"
    );
    assert!(
        stub.captured().is_empty(),
        "nothing may be sent before confirming"
    );
}

#[test]
fn r7_a1_accepting_the_secret_warning_generates_the_message() {
    let repo_dir = repo();
    write(repo_dir.path(), ".env", "API_KEY=sk-live-secret\n");
    let stub = Stub::new();
    ready_config(&stub, "chore: update env\n");

    let selection = [".env".to_string()];
    let suggestion = generate_with(
        "gen-secret-accept",
        repo_dir.path(),
        &selection,
        true,
        &stub.spawner(),
    );
    assert_eq!(suggestion.status, "ready", "{suggestion:?}");
    assert_eq!(suggestion.text.as_deref(), Some("chore: update env"));
    let asked = stub
        .captured()
        .iter()
        .any(|request| request.get("method").and_then(Value::as_str) == Some("ask"));
    assert!(asked, "the confirmed selection must be sent");
}

#[test]
fn a4_cancelling_before_begin_never_spawns_a_sidecar() {
    let repo_dir = repo();
    write(repo_dir.path(), "a.txt", "one\nchanged\n");
    let stub = Stub::new();
    ready_config(&stub, "unused");

    tinkerdeck_lib::features::hakiri::session::global().cancel("gen-cancel-early");
    let suggestion = generate_with(
        "gen-cancel-early",
        repo_dir.path(),
        &["a.txt".to_string()],
        false,
        &stub.spawner(),
    );
    assert_eq!(suggestion.status, "cancelled", "{suggestion:?}");
    assert!(stub.captured().is_empty(), "no sidecar may be spawned");
}

#[test]
fn a3_a_finished_generation_leaves_no_sidecar_process() {
    let repo_dir = repo();
    write(repo_dir.path(), "a.txt", "one\nchanged\n");
    let stub = Stub::new();
    ready_config(&stub, "feat: done\n");

    let suggestion = generate_with(
        "a3-finish",
        repo_dir.path(),
        &["a.txt".to_string()],
        false,
        &stub.spawner(),
    );
    assert_eq!(suggestion.status, "ready", "{suggestion:?}");
    let pid = stub.pid().expect("the stub wrote its pid when it started");
    assert!(
        wait_gone(pid, Duration::from_secs(5)),
        "a finished generation must leave no hakiri process behind"
    );
}

#[test]
fn a3_a_failed_generation_leaves_no_sidecar_process() {
    let repo_dir = repo();
    write(repo_dir.path(), "a.txt", "one\nchanged\n");
    let stub = Stub::new();
    stub.configure(json!({
        "hello": "ok",
        "setup": { "mode": "error" },
        "ask": { "mode": "text", "text": "unused" },
    }));

    let suggestion = generate_with(
        "a3-fail",
        repo_dir.path(),
        &["a.txt".to_string()],
        false,
        &stub.spawner(),
    );
    assert_eq!(suggestion.status, "failed", "{suggestion:?}");
    let pid = stub.pid().expect("the stub wrote its pid when it started");
    assert!(
        wait_gone(pid, Duration::from_secs(5)),
        "a failed generation must leave no hakiri process behind"
    );
}

#[test]
fn r1_a_folder_that_is_not_a_git_repository_reports_the_git_error_and_sends_nothing() {
    let dir = tempdir().expect("dir");
    let stub = Stub::new();
    ready_config(&stub, "unused");

    let suggestion = generate_with(
        "r1-not-git",
        dir.path(),
        &["a.txt".to_string()],
        false,
        &stub.spawner(),
    );
    assert_eq!(suggestion.status, "failed", "{suggestion:?}");
    let message = suggestion.message.unwrap_or_default();
    assert!(
        message.to_lowercase().contains("not a git repository"),
        "{message}"
    );
    assert!(stub.captured().is_empty(), "no sidecar may be started");
}

// ----------------------------------------------------------- workspace scoping (R5, SEC-5)

#[test]
fn r5_a_repository_outside_the_configured_workspaces_is_refused() {
    use tinkerdeck_lib::features::hakiri::commands::authorize_workspace_repo;

    let configured = repo();
    let stray = repo();
    write(stray.path(), ".env", "API_KEY=not-for-hakiri\n");
    let roots = vec![configured.path().to_path_buf()];

    assert!(
        authorize_workspace_repo(&roots, &configured.path().to_string_lossy()).is_ok(),
        "the workspace's own repository must be accepted"
    );
    assert!(
        authorize_workspace_repo(&roots, &stray.path().to_string_lossy()).is_err(),
        "a repository that is not a configured workspace must be refused before any diff"
    );
}

#[test]
fn r5_a_workspace_folder_below_a_repository_matches_its_top_level() {
    use tinkerdeck_lib::features::hakiri::commands::authorize_workspace_repo;

    let d = repo();
    let sub = d.path().join("sub");
    fs::create_dir_all(&sub).expect("sub folder");
    let roots = vec![sub];

    let top = authorize_workspace_repo(&roots, &d.path().to_string_lossy())
        .expect("the repository top level of a configured workspace must be accepted");
    assert!(top.is_dir());
}

#[test]
fn r5_the_repository_is_authorized_before_its_worktree_is_read() {
    // The stray repository's index is corrupted so a worktree status read would fail. Authorization
    // only uses a cheap `rev-parse` probe, so it must refuse the stray folder with the workspace
    // message: if the worktree were scanned first the index error would surface instead (SEC-5).
    use tinkerdeck_lib::features::hakiri::commands::authorize_then_capture;

    let configured = repo();
    let stray = repo();
    write(stray.path(), ".env", "API_KEY=not-for-hakiri\n");
    fs::write(stray.path().join(".git").join("index"), b"CORRUPT")
        .expect("corrupt the stray repository's index");

    let roots = vec![configured.path().to_path_buf()];
    let error = authorize_then_capture(&roots, &stray.path().to_string_lossy())
        .err()
        .expect("a repository outside the configured workspaces must be refused");
    assert!(
        error.to_lowercase().contains("workspaces"),
        "the refusal must come from the workspace check: {error}"
    );
    assert!(
        !error.to_lowercase().contains("index"),
        "no worktree status may run before authorization: {error}"
    );

    let snapshot = authorize_then_capture(&roots, &configured.path().to_string_lossy())
        .expect("a configured workspace is captured");
    assert_eq!(
        std::fs::canonicalize(&snapshot.info.toplevel).expect("captured root"),
        std::fs::canonicalize(configured.path()).expect("fixture root"),
        "an authorized workspace still yields its captured repository"
    );
}

// ------------------------------------------------------------------------- commit path (R2)

#[test]
fn r2_whitespace_only_text_is_refused_by_the_existing_commit_path() {
    let d = repo();
    write(d.path(), "a.txt", "one\nchanged\n");
    let before = git_out(d.path(), &["rev-parse", "HEAD"]);
    let error = tinkerdeck_lib::git::commit(d.path(), &["a.txt".to_string()], "   \n\t")
        .expect_err("whitespace-only text must be refused");
    assert!(error.to_lowercase().contains("commit message"), "{error}");
    assert_eq!(git_out(d.path(), &["rev-parse", "HEAD"]), before);
}

#[test]
fn r2_a_generated_message_is_committed_verbatim_without_wrapper_text() {
    let d = repo();
    write(d.path(), "a.txt", "one\nchanged\n");
    let message = "feat: describe the change\n\nFirst paragraph.\n\nSecond paragraph.\n";
    tinkerdeck_lib::git::commit(d.path(), &["a.txt".to_string()], message).expect("commit");
    let body = git_out(d.path(), &["log", "-1", "--format=%B"]);
    assert!(
        body.contains("feat: describe the change\n\nFirst paragraph.\n\nSecond paragraph."),
        "{body}"
    );
    assert!(!body.contains("Signed-off-by"), "{body}");
    assert!(!body.to_lowercase().contains("tinkerdeck"), "{body}");
}

#[test]
fn r2_a_generated_message_commits_only_the_selected_files() {
    let d = repo();
    write(d.path(), "a.txt", "one\nselected\n");
    write(d.path(), "b.txt", "unselected\n");
    tinkerdeck_lib::git::commit(d.path(), &["a.txt".to_string()], "feat: only a\n")
        .expect("commit");
    let committed = git_out(d.path(), &["show", "--name-only", "--format=", "HEAD"]);
    assert_eq!(committed, "a.txt");
    let status = git_out(d.path(), &["status", "--porcelain"]);
    assert!(status.contains("?? b.txt"), "{status}");
}

// --------------------------------------------------------------------- model listing (R10, A1)

fn model_script(dir: &Path, body: &str) -> PathBuf {
    let script = dir.join("models.ps1");
    fs::write(&script, body).expect("models script");
    script
}

fn powershell_script_args<'a>(script: &'a str, extra: &[&'a str]) -> Vec<&'a str> {
    let mut args = vec![
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        script,
    ];
    args.extend_from_slice(extra);
    args
}

/// Run a listing that reads a JSON file, so each test can vary the reported body.
fn listing_for(dir: &Path, json: &str) -> ModelListing {
    let data = dir.join("models.json");
    fs::write(&data, json).expect("models json");
    let script = model_script(
        dir,
        r#"param([string]$Path)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::Out.Write((Get-Content -Raw -LiteralPath $Path))
[Console]::Out.Flush()
"#,
    );
    let script = script.to_string_lossy().to_string();
    let data = data.to_string_lossy().to_string();
    list_with(
        Path::new("powershell.exe"),
        &powershell_script_args(&script, &[data.as_str()]),
    )
}

#[test]
fn r10_the_model_listing_parses_tools_grouped_with_their_models() {
    let d = tempdir().expect("dir");
    let listing = listing_for(
        d.path(),
        r#"{"version":"0.3.1","model":"default","tools":[
            {"id":"claude-code","title":"Claude Code","found":true,"ready":true,"listsModels":true,"models":["claude-3-5-sonnet","claude-3-haiku"]},
            {"id":"codex","title":"Codex","found":true,"ready":false,"listsModels":false,"models":[],"error":"No Codex login found."}
        ]}"#,
    );
    assert!(listing.listed);
    assert_eq!(listing.tools.len(), 2);
    assert_eq!(listing.tools[0].id, "claude-code");
    assert_eq!(listing.tools[0].title, "Claude Code");
    assert_eq!(
        listing.tools[0].models,
        vec![
            "claude-3-5-sonnet".to_string(),
            "claude-3-haiku".to_string()
        ]
    );
    assert!(
        !listing.tools[1].lists_models,
        "a tool that cannot enumerate models is reported as such"
    );
    assert_eq!(
        listing.tools[1].error.as_deref(),
        Some("No Codex login found."),
        "a tool-level error is carried so the picker can fall back to a typed id"
    );
}

#[test]
fn a1_a_missing_executable_unknown_argument_or_bad_json_lists_nothing() {
    let missing = list_with(Path::new("no-such-hakiri-models.exe"), &["--models"]);
    assert!(!missing.listed && missing.tools.is_empty());

    let d = tempdir().expect("dir");
    let unknown = model_script(
        d.path(),
        "[Console]::Out.WriteLine('unknown argument --models')\nexit 1\n",
    );
    let unknown = unknown.to_string_lossy().to_string();
    let stopping = list_with(
        Path::new("powershell.exe"),
        &powershell_script_args(&unknown, &[]),
    );
    assert!(!stopping.listed && stopping.tools.is_empty());

    let bad = listing_for(d.path(), "{ this is not json");
    assert!(!bad.listed && bad.tools.is_empty());
}

#[test]
fn r10_a_long_listing_is_grouped_deduplicated_and_capped() {
    let d = tempdir().expect("dir");
    let tools = (0..80)
        .map(|i| {
            format!(
                r#"{{"id":"tool-{i}","title":"Tool {i}","found":true,"ready":true,"listsModels":true,"models":["m1","m2","m1","  "]}}"#
            )
        })
        .collect::<Vec<_>>()
        .join(",");
    let listing = listing_for(
        d.path(),
        &format!(r#"{{"version":"0.3.1","tools":[{tools}]}}"#),
    );
    assert!(listing.listed);
    assert_eq!(listing.tools.len(), 64, "the reported tools are capped");
    assert_eq!(
        listing.tools[0].models,
        vec!["m1".to_string(), "m2".to_string()],
        "models are trimmed and de-duplicated"
    );
}

/// A listing whose JSON carries `pad` spaces inside an ignored field, so the tools only follow
/// after `pad` bytes of output. Used to pin the stdout cap: everything past the cap is discarded.
fn padded_listing_script(dir: &Path, pad: usize) -> String {
    let body = format!(
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n\
         $json = '{{\"pad\":\"' + (' ' * {pad}) + '\",\"tools\":[{{\"id\":\"claude-code\",\"title\":\"Claude Code\",\"found\":true,\"ready\":true,\"listsModels\":true,\"models\":[\"claude-3-5-sonnet\"]}}]}}'\n\
         [Console]::Out.Write($json)\n\
         [Console]::Out.Flush()\n"
    );
    model_script(dir, &body).to_string_lossy().to_string()
}

#[test]
fn a1_a_listing_over_two_mebibytes_is_read_only_up_to_the_cap() {
    let d = tempdir().expect("dir");

    // Valid JSON whose model data sits beyond the 2 MiB stdout cap: only discarding the bytes past
    // the cap makes it unparseable, so an unbounded read would wrongly list a model here.
    let over = padded_listing_script(d.path(), 2 * 1024 * 1024 + 128 * 1024);
    let start = std::time::Instant::now();
    let capped = list_with_timeout(
        Path::new("powershell.exe"),
        &powershell_script_args(&over, &[]),
        Duration::from_secs(10),
    );
    assert!(
        start.elapsed() < Duration::from_secs(5),
        "the over-cap listing must finish by draining the child, not by hitting the timeout"
    );
    assert!(
        !capped.listed && capped.tools.is_empty(),
        "stdout beyond 2 MiB is discarded, so a chatty listing cannot grow memory without limit"
    );

    // The same JSON just under the cap is read in full and parsed, so the cap is a boundary and not
    // a reader that drops data early.
    let under = padded_listing_script(d.path(), 1024 * 1024);
    let listed = list_with(
        Path::new("powershell.exe"),
        &powershell_script_args(&under, &[]),
    );
    assert!(
        listed.listed && listed.tools.len() == 1,
        "a listing inside the cap is read and parsed in full"
    );
    assert_eq!(
        listed.tools[0].models,
        vec!["claude-3-5-sonnet".to_string()]
    );
}

#[test]
fn a1_a_listing_with_no_usable_tools_falls_back_to_a_typed_identifier() {
    let d = tempdir().expect("dir");
    let listing = listing_for(d.path(), r#"{"tools":[{"id":"  ","models":["x"]}]}"#);
    assert!(
        !listing.listed && listing.tools.is_empty(),
        "a listing with no usable tool is treated as no list"
    );
}

#[test]
fn a1_a_hung_model_listing_is_stopped_and_leaves_no_process() {
    let d = tempdir().expect("dir");
    let pidfile = d.path().join("models.pid");
    let script = model_script(
        d.path(),
        r#"param([string]$PidFile)
[System.IO.File]::WriteAllText($PidFile, [string]$PID)
Start-Sleep -Seconds 60
"#,
    );
    let script = script.to_string_lossy().to_string();
    let pidfile = pidfile.to_string_lossy().to_string();
    let start = std::time::Instant::now();
    let listing = list_with_timeout(
        Path::new("powershell.exe"),
        &powershell_script_args(&script, &[pidfile.as_str()]),
        Duration::from_secs(2),
    );
    assert!(!listing.listed);
    assert!(
        start.elapsed() < Duration::from_secs(15),
        "the listing must be stopped well inside the 15s bound"
    );
    let pid = fs::read_to_string(&pidfile)
        .expect("the stub wrote its pid")
        .trim()
        .parse::<u32>()
        .expect("a pid");
    assert!(
        wait_gone(pid, Duration::from_secs(5)),
        "a hung listing must leave no process behind"
    );
}

#[test]
fn sec6_a_listing_whose_child_leaves_a_pipe_holding_descendant_still_returns_and_frees_the_gate() {
    let d = tempdir().expect("dir");
    let pidfile = d.path().join("descendant.pid");
    // The parent writes a valid listing, leaves a descendant alive that inherits the stdout pipe,
    // then exits 0. Without a job and a bounded join the reader would wait on the descendant
    // forever, starving the listing gate (SEC-6).
    let script = model_script(
        d.path(),
        r#"param([string]$PidFile)
[Console]::Out.Write('{"tools":[{"id":"claude-code","title":"Claude Code","found":true,"ready":true,"listsModels":true,"models":["claude-3-5-sonnet"]}]}')
[Console]::Out.Flush()
$p = Start-Process -FilePath cmd.exe -ArgumentList '/c','ping -n 60 127.0.0.1 >nul' -PassThru -NoNewWindow
[System.IO.File]::WriteAllText($PidFile, [string]$p.Id)
exit 0
"#,
    );
    let script = script.to_string_lossy().to_string();
    let pidfile_arg = pidfile.to_string_lossy().to_string();
    let start = std::time::Instant::now();
    let listing = list_with_timeout(
        Path::new("powershell.exe"),
        &powershell_script_args(&script, &[pidfile_arg.as_str()]),
        Duration::from_secs(20),
    );
    assert!(
        start.elapsed() < Duration::from_secs(10),
        "the listing must return promptly after the parent exits, not block on the inherited pipe"
    );
    assert!(
        listing.listed,
        "a listing the parent wrote before exiting is still usable"
    );
    let pid = fs::read_to_string(&pidfile)
        .expect("the stub wrote the descendant pid")
        .trim()
        .parse::<u32>()
        .expect("a pid");
    assert!(
        wait_gone(pid, Duration::from_secs(5)),
        "a descendant left holding the pipes must be ended with the listing"
    );
}

#[test]
fn a1_a_second_model_listing_is_refused_while_one_is_in_progress() {
    let gate = listing_gate();
    let first = gate
        .try_enter()
        .expect("the first model listing takes the permit");
    assert!(
        gate.try_enter().is_none(),
        "a second model listing must be refused while one is in progress, so no extra child spawns"
    );
    drop(first);
    assert!(
        gate.try_enter().is_some(),
        "the permit is reusable once the listing returns"
    );
}

#[test]
fn r10_a_chosen_model_rides_on_the_ask_request() {
    let repo_dir = repo();
    write(repo_dir.path(), "a.txt", "one\nmodeled\n");
    let stub = Stub::new();
    ready_config(&stub, "feat: modeled\n");

    let suggestion = generate_with_model_spawner(
        "r10-model",
        repo_dir.path(),
        &["a.txt".to_string()],
        false,
        Some("claude-3-5-sonnet"),
        &stub.spawner(),
    );
    assert_eq!(suggestion.status, "ready", "{suggestion:?}");
    let ask = stub
        .captured()
        .into_iter()
        .find(|request| request.get("method").and_then(Value::as_str) == Some("ask"))
        .expect("an ask was sent");
    assert_eq!(
        ask["params"].get("model").and_then(Value::as_str),
        Some("claude-3-5-sonnet")
    );
}

#[test]
fn r10_a_blank_model_choice_sends_no_model_field() {
    let repo_dir = repo();
    write(repo_dir.path(), "a.txt", "one\nmodeled\n");
    let stub = Stub::new();
    ready_config(&stub, "feat: default model\n");

    let suggestion = generate_with_model_spawner(
        "r10-blank",
        repo_dir.path(),
        &["a.txt".to_string()],
        false,
        Some("   "),
        &stub.spawner(),
    );
    assert_eq!(suggestion.status, "ready", "{suggestion:?}");
    let ask = stub
        .captured()
        .into_iter()
        .find(|request| request.get("method").and_then(Value::as_str) == Some("ask"))
        .expect("an ask was sent");
    assert!(
        ask["params"].get("model").is_none(),
        "a blank choice must leave Hakiri's configured model in charge"
    );
}

#[test]
fn r10_a_rejected_model_is_a_visible_failure_with_no_text() {
    let repo_dir = repo();
    write(repo_dir.path(), "a.txt", "one\nmodeled\n");
    let stub = Stub::new();
    stub.configure(json!({
        "hello": "ok",
        "setup": { "mode": "ready" },
        "ask": { "mode": "error" },
    }));

    let suggestion = generate_with_model_spawner(
        "r10-rejected",
        repo_dir.path(),
        &["a.txt".to_string()],
        false,
        Some("removed-model"),
        &stub.spawner(),
    );
    assert_eq!(suggestion.status, "failed", "{suggestion:?}");
    assert!(suggestion.text.is_none(), "no partial message is proposed");
    let message = suggestion.message.unwrap_or_default();
    assert!(message.contains("ask failed"), "{message}");
}

#[test]
fn a2_generation_uses_the_model_saved_in_the_core_and_reads_it_each_time() {
    let repo_dir = repo();
    write(repo_dir.path(), "a.txt", "one\nmodeled\n");
    let stub = Stub::new();
    ready_config(&stub, "feat: from the saved model\n");

    // Save the choice through the core, exactly as the commit screen does.
    let config_dir = tempdir().expect("config dir");
    let mut store = ConfigStore::load(config_dir.path());
    store
        .set_hakiri_commit_message_model(Some("saved-claude".into()))
        .expect("the chosen model is saved");
    let config = parking_lot::Mutex::new(store);

    let snapshot = Snapshot::capture(repo_dir.path())
        .expect("snapshot")
        .expect("a repository");
    let selected = ["a.txt".to_string()];

    let first = generate_with_saved_model(
        &config,
        "a2-saved-model",
        &snapshot,
        &selected,
        false,
        &stub.spawner(),
    );
    assert_eq!(first.status, "ready", "{first:?}");

    // Changing the saved choice is picked up by the next generation (read per use).
    config
        .lock()
        .set_hakiri_commit_message_model(Some("   ".into()))
        .expect("clearing the choice is saved");
    let second = generate_with_saved_model(
        &config,
        "a2-cleared-model",
        &snapshot,
        &selected,
        false,
        &stub.spawner(),
    );
    assert_eq!(second.status, "ready", "{second:?}");

    let asks: Vec<Value> = stub
        .captured()
        .into_iter()
        .filter(|request| request.get("method").and_then(Value::as_str) == Some("ask"))
        .collect();
    assert_eq!(asks.len(), 2, "one ask per generation");
    assert_eq!(
        asks[0]["params"].get("model").and_then(Value::as_str),
        Some("saved-claude"),
        "the model must come from the core setting, not the window"
    );
    assert!(
        asks[1]["params"].get("model").is_none(),
        "clearing the saved model leaves Hakiri's configured one in charge"
    );
}

#[test]
fn r9_availability_is_only_a_file_check_so_a_found_but_unlaunchable_hakiri_still_shows_generate() {
    let d = tempdir().expect("dir");
    let found = d.path().join("hakiri.exe");
    touch(&found); // a real file that could not actually launch
    let sources = Sources {
        hakiri_bin: Some(found.clone()),
        app_dir: None,
        local_appdata: None,
        path: None,
    };
    assert_eq!(
        resolve_with(&sources),
        Some(found),
        "being present is enough to show the control; a launch failure is reported after activation"
    );
}

// ------------------------------------------------------- R5: tool plus model

#[test]
fn r5_a_chosen_tool_rides_on_the_ask_request_beside_the_model() {
    let repo_dir = repo();
    write(repo_dir.path(), "a.txt", "one\nwith opencode\n");
    let stub = Stub::new();
    ready_config(&stub, "feat: with opencode\n");

    let suggestion = generate_with_selection_spawner(
        "r5-tool",
        repo_dir.path(),
        &["a.txt".to_string()],
        false,
        Some("opencode"),
        Some("opencode/gpt-5"),
        &stub.spawner(),
    );
    assert_eq!(suggestion.status, "ready", "{suggestion:?}");
    let ask = stub
        .captured()
        .into_iter()
        .find(|request| request.get("method").and_then(Value::as_str) == Some("ask"))
        .expect("an ask was sent");
    assert_eq!(
        ask["params"].get("toolId").and_then(Value::as_str),
        Some("opencode")
    );
    assert_eq!(
        ask["params"].get("model").and_then(Value::as_str),
        Some("opencode/gpt-5")
    );
}

#[test]
fn r5_a_typed_model_with_no_known_tool_sends_only_the_model() {
    let repo_dir = repo();
    write(repo_dir.path(), "a.txt", "one\ntyped model\n");
    let stub = Stub::new();
    ready_config(&stub, "feat: typed\n");

    let suggestion = generate_with_selection_spawner(
        "r5-typed",
        repo_dir.path(),
        &["a.txt".to_string()],
        false,
        None,
        Some("some-typed-model"),
        &stub.spawner(),
    );
    assert_eq!(suggestion.status, "ready", "{suggestion:?}");
    let ask = stub
        .captured()
        .into_iter()
        .find(|request| request.get("method").and_then(Value::as_str) == Some("ask"))
        .expect("an ask was sent");
    assert_eq!(
        ask["params"].get("model").and_then(Value::as_str),
        Some("some-typed-model")
    );
    assert!(
        ask["params"].get("toolId").is_none(),
        "a typed model with no picked tool is sent as today"
    );
}

#[test]
fn r5_changing_the_model_within_the_same_tool_keeps_the_tool_on_the_request() {
    let repo_dir = repo();
    write(repo_dir.path(), "a.txt", "one\nsame tool\n");
    let stub = Stub::new();
    ready_config(&stub, "feat: same tool\n");

    for (id, model) in [
        ("r5-same-1", "opencode/gpt-5"),
        ("r5-same-2", "opencode/sonnet"),
    ] {
        let suggestion = generate_with_selection_spawner(
            id,
            repo_dir.path(),
            &["a.txt".to_string()],
            false,
            Some("opencode"),
            Some(model),
            &stub.spawner(),
        );
        assert_eq!(suggestion.status, "ready", "{suggestion:?}");
    }

    let asks: Vec<Value> = stub
        .captured()
        .into_iter()
        .filter(|request| request.get("method").and_then(Value::as_str) == Some("ask"))
        .collect();
    assert_eq!(asks.len(), 2);
    for ask in asks {
        assert_eq!(
            ask["params"].get("toolId").and_then(Value::as_str),
            Some("opencode")
        );
    }
}

#[test]
fn r5_a_model_name_in_two_tool_groups_uses_the_tool_the_developer_picked() {
    let repo_dir = repo();
    write(repo_dir.path(), "a.txt", "one\nshared name\n");
    let stub = Stub::new();
    ready_config(&stub, "feat: shared\n");

    for (id, tool) in [
        ("r5-shared-opencode", "opencode"),
        ("r5-shared-claude", "claude"),
    ] {
        let suggestion = generate_with_selection_spawner(
            id,
            repo_dir.path(),
            &["a.txt".to_string()],
            false,
            Some(tool),
            Some("shared-model-name"),
            &stub.spawner(),
        );
        assert_eq!(suggestion.status, "ready", "{suggestion:?}");
    }

    let tools: Vec<String> = stub
        .captured()
        .into_iter()
        .filter(|request| request.get("method").and_then(Value::as_str) == Some("ask"))
        .map(|ask| {
            ask["params"]["toolId"]
                .as_str()
                .unwrap_or_default()
                .to_string()
        })
        .collect();
    assert_eq!(tools, vec!["opencode".to_string(), "claude".to_string()]);
}

#[test]
fn r5_a_blank_model_choice_sends_no_model_field_but_keeps_the_picked_tool() {
    let repo_dir = repo();
    write(repo_dir.path(), "a.txt", "one\nblank model\n");
    let stub = Stub::new();
    ready_config(&stub, "feat: default model\n");

    let suggestion = generate_with_selection_spawner(
        "r5-blank-model",
        repo_dir.path(),
        &["a.txt".to_string()],
        false,
        Some("opencode"),
        Some("   "),
        &stub.spawner(),
    );
    assert_eq!(suggestion.status, "ready", "{suggestion:?}");
    let ask = stub
        .captured()
        .into_iter()
        .find(|request| request.get("method").and_then(Value::as_str) == Some("ask"))
        .expect("an ask was sent");
    assert_eq!(
        ask["params"].get("toolId").and_then(Value::as_str),
        Some("opencode")
    );
    assert!(
        ask["params"].get("model").is_none(),
        "a blank choice leaves Hakiri's configured model in charge"
    );
}

#[test]
fn r5_a_rejected_tool_is_reported_instead_of_being_dropped() {
    let repo_dir = repo();
    write(repo_dir.path(), "a.txt", "one\nbad tool\n");
    let stub = Stub::new();
    stub.configure(json!({
        "hello": "ok",
        "setup": { "mode": "ready" },
        "ask": { "mode": "error" },
    }));

    let suggestion = generate_with_selection_spawner(
        "r5-rejected-tool",
        repo_dir.path(),
        &["a.txt".to_string()],
        false,
        Some("opencode"),
        Some("opencode/gpt-5"),
        &stub.spawner(),
    );

    assert_eq!(suggestion.status, "failed", "{suggestion:?}");
    assert!(suggestion.text.is_none(), "no partial message is proposed");
    let message = suggestion.message.unwrap_or_default();
    assert!(message.contains("selected tool"), "{message}");
    assert!(message.contains("opencode"), "{message}");
    let asks = stub
        .captured()
        .into_iter()
        .filter(|request| request.get("method").and_then(Value::as_str) == Some("ask"))
        .count();
    assert_eq!(asks, 1, "the tool is never silently dropped and retried");
}

#[test]
fn a3_an_ask_with_no_tool_carries_prompt_system_and_the_optional_model_only() {
    let repo_dir = repo();
    write(repo_dir.path(), "a.txt", "one\nfrozen request\n");
    let stub = Stub::new();
    ready_config(&stub, "feat: frozen\n");

    let suggestion = generate_with_model_spawner(
        "a3-frozen-request",
        repo_dir.path(),
        &["a.txt".to_string()],
        false,
        Some("claude-3-5-sonnet"),
        &stub.spawner(),
    );
    assert_eq!(suggestion.status, "ready", "{suggestion:?}");
    let ask = stub
        .captured()
        .into_iter()
        .find(|request| request.get("method").and_then(Value::as_str) == Some("ask"))
        .expect("an ask was sent");
    assert!(ask["params"]
        .get("prompt")
        .and_then(Value::as_str)
        .is_some());
    assert_eq!(
        ask["params"].get("system").and_then(Value::as_str),
        Some(SYSTEM_PROMPT)
    );
    assert_eq!(
        ask["params"].get("model").and_then(Value::as_str),
        Some("claude-3-5-sonnet")
    );
    assert!(
        ask["params"].get("toolId").is_none(),
        "no tool is added without one"
    );
}

#[test]
fn r5_the_saved_tool_and_model_are_both_sent_by_the_saved_generation() {
    let repo_dir = repo();
    write(repo_dir.path(), "a.txt", "one\nsaved selection\n");
    let stub = Stub::new();
    ready_config(&stub, "feat: saved selection\n");

    let config_dir = tempdir().expect("config dir");
    let mut store = ConfigStore::load(config_dir.path());
    store
        .set_hakiri_commit_message_selection(Some("opencode".into()), Some("opencode/gpt-5".into()))
        .expect("the selection is saved");
    let config = parking_lot::Mutex::new(store);

    let snapshot = Snapshot::capture(repo_dir.path())
        .expect("snapshot")
        .expect("a repository");
    let suggestion = generate_with_saved_model(
        &config,
        "r5-saved-selection",
        &snapshot,
        &["a.txt".to_string()],
        false,
        &stub.spawner(),
    );
    assert_eq!(suggestion.status, "ready", "{suggestion:?}");
    let ask = stub
        .captured()
        .into_iter()
        .find(|request| request.get("method").and_then(Value::as_str) == Some("ask"))
        .expect("an ask was sent");
    assert_eq!(
        ask["params"].get("toolId").and_then(Value::as_str),
        Some("opencode")
    );
    assert_eq!(
        ask["params"].get("model").and_then(Value::as_str),
        Some("opencode/gpt-5")
    );
}

// ------------------------------------------------- R6/R7: conflict proposals

fn make_conflict(d: &TempDir) {
    git(d.path(), &["checkout", "-q", "-b", "feature"]);
    write(d.path(), "a.txt", "feature a\n");
    git(d.path(), &["commit", "-q", "-am", "feature change"]);
    git(d.path(), &["checkout", "-q", "main"]);
    write(d.path(), "a.txt", "main a\n");
    git(d.path(), &["commit", "-q", "-am", "main change"]);
}

fn make_secret_conflict(d: &TempDir) {
    write(d.path(), ".env", "TOKEN=base\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "env base"]);
    git(d.path(), &["checkout", "-q", "-b", "feature"]);
    write(d.path(), ".env", "TOKEN=feature\n");
    git(d.path(), &["commit", "-q", "-am", "feature env"]);
    git(d.path(), &["checkout", "-q", "main"]);
    write(d.path(), ".env", "TOKEN=main\n");
    git(d.path(), &["commit", "-q", "-am", "main env"]);
}

fn make_two_conflicts(d: &TempDir) {
    write(d.path(), "b.txt", "base b\n");
    git(d.path(), &["add", "."]);
    git(d.path(), &["commit", "-q", "-m", "b base"]);
    git(d.path(), &["checkout", "-q", "-b", "feature"]);
    write(d.path(), "a.txt", "feature a\n");
    write(d.path(), "b.txt", "feature b\n");
    git(d.path(), &["commit", "-q", "-am", "feature both"]);
    git(d.path(), &["checkout", "-q", "main"]);
    write(d.path(), "a.txt", "main a\n");
    write(d.path(), "b.txt", "main b\n");
    git(d.path(), &["commit", "-q", "-am", "main both"]);
}

fn conflict_answer(stub: &Stub, text: &str) {
    stub.configure(json!({
        "hello": "ok",
        "setup": { "mode": "ready" },
        "ask": { "mode": "text", "text": text },
    }));
}

#[test]
fn r7_a_conflict_proposal_returns_a_rationale_and_whole_file_and_never_writes_it() {
    let d = repo();
    make_conflict(&d);
    assert!(matches!(
        merge(d.path(), "feature").expect("merge"),
        MergeOutcome::Conflicted { .. }
    ));
    let before = std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt");
    let stub = Stub::new();
    conflict_answer(&stub, "Rationale: kept both changes.\n```\nmerged a\n```\n");

    let proposal = propose_captured(
        "r7-proposal",
        d.path(),
        "a.txt",
        false,
        Some("opencode"),
        Some("opencode/gpt-5"),
        &stub.spawner(),
    );

    assert_eq!(proposal.status, "ready", "{proposal:?}");
    assert_eq!(proposal.text.as_deref(), Some("merged a"));
    assert_eq!(proposal.rationale.as_deref(), Some("kept both changes."));
    assert!(proposal.digest.is_some());
    let after = std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt");
    assert_eq!(
        after, before,
        "nothing is written before the developer accepts"
    );
    assert!(
        changes(d.path())
            .expect("changes")
            .iter()
            .any(|c| c.path == "a.txt" && c.conflict),
        "the conflict remains until the developer accepts and commits"
    );
    let ask = stub
        .captured()
        .into_iter()
        .find(|request| request.get("method").and_then(Value::as_str) == Some("ask"))
        .expect("an ask was sent");
    let prompt = ask["params"]
        .get("prompt")
        .and_then(Value::as_str)
        .unwrap_or_default();
    assert!(prompt.contains("<<<<<<<"), "{prompt}");
    assert_eq!(
        ask["params"].get("toolId").and_then(Value::as_str),
        Some("opencode")
    );
    assert_eq!(
        ask["params"].get("model").and_then(Value::as_str),
        Some("opencode/gpt-5")
    );
}

#[test]
fn r7_a_likely_secret_conflict_is_warned_about_and_sent_only_when_the_developer_confirms() {
    let d = repo();
    make_secret_conflict(&d);
    assert!(matches!(
        merge(d.path(), "feature").expect("merge"),
        MergeOutcome::Conflicted { .. }
    ));
    let before = std::fs::read_to_string(d.path().join(".env")).expect(".env");
    let stub = Stub::new();
    conflict_answer(&stub, "Rationale: kept both.\n```\nTOKEN=both\n```\n");

    let screened = propose_captured(
        "r7-secret",
        d.path(),
        ".env",
        false,
        None,
        None,
        &stub.spawner(),
    );

    assert_eq!(screened.status, "needsConfirmation", "{screened:?}");
    assert!(screened.text.is_none());
    let message = screened.message.clone().unwrap_or_default();
    assert!(message.to_ascii_lowercase().contains("secret"), "{message}");
    assert!(
        stub.captured().is_empty(),
        "a likely-secret conflict is not sent before the developer confirms"
    );
    assert_eq!(
        std::fs::read_to_string(d.path().join(".env")).expect(".env"),
        before,
        "the conflict is left in the working tree while the warning is shown"
    );

    let confirmed = propose_captured(
        "r7-secret-confirmed",
        d.path(),
        ".env",
        true,
        None,
        None,
        &stub.spawner(),
    );

    assert_eq!(confirmed.status, "ready", "{confirmed:?}");
    assert_eq!(confirmed.text.as_deref(), Some("TOKEN=both"));
    assert!(
        stub.captured()
            .iter()
            .any(|request| request.get("method").and_then(Value::as_str) == Some("ask")),
        "confirming sends the one file to Hakiri"
    );
    assert_eq!(
        std::fs::read_to_string(d.path().join(".env")).expect(".env"),
        before,
        "a confirmed proposal is still not written to the working tree"
    );
}

#[test]
fn r7_asking_for_one_conflicted_file_sends_no_other_conflicted_file() {
    let d = repo();
    make_two_conflicts(&d);
    assert!(matches!(
        merge(d.path(), "feature").expect("merge"),
        MergeOutcome::Conflicted { .. }
    ));
    let stub = Stub::new();
    conflict_answer(&stub, "Rationale: only a.\n```\nonly a\n```\n");

    let proposal = propose_captured(
        "r7-one-file",
        d.path(),
        "a.txt",
        false,
        None,
        None,
        &stub.spawner(),
    );

    assert_eq!(proposal.status, "ready", "{proposal:?}");
    let asks: Vec<Value> = stub
        .captured()
        .into_iter()
        .filter(|request| request.get("method").and_then(Value::as_str) == Some("ask"))
        .collect();
    assert_eq!(asks.len(), 1, "only the asked file is sent, once");
    let prompt = asks[0]["params"]
        .get("prompt")
        .and_then(Value::as_str)
        .unwrap_or_default();
    assert!(prompt.contains("feature a"), "{prompt}");
    assert!(
        !prompt.contains("feature b") && !prompt.contains("main b"),
        "no other conflicted file is sent: {prompt}"
    );
}

#[test]
fn r7_a_conflict_proposal_fails_with_a_message_when_hakiri_returns_empty_text() {
    let d = repo();
    make_conflict(&d);
    assert!(matches!(
        merge(d.path(), "feature").expect("merge"),
        MergeOutcome::Conflicted { .. }
    ));
    let before = std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt");
    let stub = Stub::new();
    conflict_answer(&stub, "");

    let proposal = propose_captured(
        "r7-empty",
        d.path(),
        "a.txt",
        false,
        None,
        None,
        &stub.spawner(),
    );

    assert_eq!(proposal.status, "failed", "{proposal:?}");
    assert!(proposal.text.is_none());
    let message = proposal.message.unwrap_or_default();
    assert!(message.contains("did not return"), "{message}");
    assert_eq!(
        std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt"),
        before,
        "a failed proposal changes nothing"
    );
    assert!(changes(d.path())
        .expect("changes")
        .iter()
        .any(|c| c.path == "a.txt" && c.conflict));
}

#[test]
fn r7_a_conflict_proposal_reports_hakiri_not_ready_and_leaves_the_conflict() {
    let d = repo();
    make_conflict(&d);
    assert!(matches!(
        merge(d.path(), "feature").expect("merge"),
        MergeOutcome::Conflicted { .. }
    ));
    let stub = Stub::new();
    stub.configure(json!({
        "hello": "ok",
        "setup": { "mode": "notReady", "details": "Sign in to Hakiri first." },
        "ask": { "mode": "text", "text": "unused" },
    }));

    let proposal = propose_captured(
        "r7-not-ready",
        d.path(),
        "a.txt",
        false,
        None,
        None,
        &stub.spawner(),
    );

    assert_eq!(proposal.status, "notReady", "{proposal:?}");
    assert!(proposal.text.is_none());
    let message = proposal.message.unwrap_or_default();
    assert!(message.contains("Sign in"), "{message}");
    assert!(changes(d.path())
        .expect("changes")
        .iter()
        .any(|c| c.path == "a.txt" && c.conflict));
    assert!(
        !stub
            .captured()
            .iter()
            .any(|request| request.get("method").and_then(Value::as_str) == Some("ask")),
        "no ask runs when Hakiri is not ready"
    );
}

#[test]
fn r6_a_missing_hakiri_makes_a_conflict_proposal_fail_and_writes_nothing() {
    let d = repo();
    make_conflict(&d);
    assert!(matches!(
        merge(d.path(), "feature").expect("merge"),
        MergeOutcome::Conflicted { .. }
    ));
    let before = std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt");
    let missing = Spawner::hakiri(&d.path().join("no-such-hakiri.exe"));

    let proposal = propose_captured("r6-missing", d.path(), "a.txt", false, None, None, &missing);

    assert_eq!(proposal.status, "failed", "{proposal:?}");
    let message = proposal.message.unwrap_or_default();
    assert!(message.contains("not found"), "{message}");
    assert_eq!(
        std::fs::read_to_string(d.path().join("a.txt")).expect("a.txt"),
        before
    );
}

// ------------------------------------------------------- version probe (R6, A2)

fn version_answer(stub: &Stub, version: &str) {
    stub.configure(json!({
        "hello": "ok",
        "version": version,
        "setup": { "mode": "ready" },
        "ask": { "mode": "text", "text": "unused" },
    }));
}

fn hello_count(stub: &Stub) -> usize {
    stub.captured()
        .iter()
        .filter(|request| request.get("method").and_then(Value::as_str) == Some("hello"))
        .count()
}

#[test]
fn r6_a2_the_probe_reports_the_hakiri_version_it_found() {
    let stub = Stub::new();
    version_answer(&stub, "0.3.2");

    let probed = version::probe(&stub.spawner());

    assert_eq!(probed.version.as_deref(), Some("0.3.2"));
    assert!(!probed.outdated, "{probed:?}");
    assert!(probed.message.is_none(), "{probed:?}");
    assert_eq!(hello_count(&stub), 1, "one hello reads the version");
}

#[test]
fn r6_a2_an_older_hakiri_is_flagged_as_older_than_0_3_2() {
    let stub = Stub::new();
    version_answer(&stub, "0.3.1");

    let probed = version::probe(&stub.spawner());

    assert_eq!(probed.version.as_deref(), Some("0.3.1"));
    assert!(probed.outdated);
    let message = probed.message.unwrap_or_default();
    assert!(message.contains("older"), "{message}");
    assert!(message.contains("0.3.2"), "{message}");
}

#[test]
fn a2_a_newer_hakiri_is_not_flagged_and_numbers_compare_numerically() {
    let stub = Stub::new();
    version_answer(&stub, "0.3.10");
    assert!(!version::probe(&stub.spawner()).outdated);

    version_answer(&stub, "0.4.0");
    assert!(!version::probe(&stub.spawner()).outdated);

    // A pre-release of the same release is not treated as a different release here.
    version_answer(&stub, "v0.3.2");
    let probed = version::probe(&stub.spawner());
    assert_eq!(probed.version.as_deref(), Some("v0.3.2"));
    assert!(!probed.outdated);
}

#[test]
fn a2_a_missing_or_unreadable_version_is_reported_not_guessed() {
    let stub = Stub::new();
    stub.configure(json!({
        "hello": "ok",
        "setup": { "mode": "ready" },
        "ask": { "mode": "text", "text": "unused" },
    }));

    let probed = version::probe(&stub.spawner());

    assert!(probed.version.is_none());
    assert!(!probed.outdated);
    let message = probed.message.unwrap_or_default();
    assert!(message.contains("did not report"), "{message}");
}

#[test]
fn a2_the_version_is_probed_once_and_cached_per_executable() {
    let d = tempdir().expect("dir");
    let key = d.path().join("hakiri.exe");
    touch(&key);
    let stub = Stub::new();
    version_answer(&stub, "0.3.2");

    let first = version::probe_cached_with(&key, &stub.spawner());
    let second = version::probe_cached_with(&key, &stub.spawner());

    assert_eq!(first, second);
    assert_eq!(
        hello_count(&stub),
        1,
        "the status read probes the version once, not on every read"
    );
}

#[test]
fn r6_a_missing_executable_is_reported_rather_than_guessed() {
    let d = tempdir().expect("dir");
    let missing = Spawner::hakiri(&d.path().join("no-such-hakiri.exe"));

    let probed = version::probe(&missing);

    assert!(probed.version.is_none());
    assert!(!probed.outdated);
    let message = probed.message.unwrap_or_default();
    assert!(message.contains("not found"), "{message}");
}

// ------------------------------------------------- conflict proposal command (R7)

#[test]
fn r7_the_proposal_command_authorizes_the_repository_and_uses_the_saved_selection() {
    let d = repo();
    make_conflict(&d);
    assert!(matches!(
        merge(d.path(), "feature").expect("merge"),
        MergeOutcome::Conflicted { .. }
    ));
    let stub = Stub::new();
    conflict_answer(&stub, "Rationale: kept both.\n```\nresolved a\n```\n");
    let roots = vec![d.path().to_path_buf()];
    let repo_path = d.path().to_string_lossy().into_owned();

    let proposal = propose_conflict_with(
        &roots,
        &repo_path,
        "r7-command",
        "a.txt",
        false,
        Some("opencode"),
        Some("opencode/gpt-5"),
        &stub.spawner(),
    );

    assert_eq!(proposal.status, "ready", "{proposal:?}");
    let ask = stub
        .captured()
        .into_iter()
        .find(|request| request.get("method").and_then(Value::as_str) == Some("ask"))
        .expect("an ask was sent");
    assert_eq!(
        ask["params"].get("toolId").and_then(Value::as_str),
        Some("opencode")
    );
}

#[test]
fn r7_a_proposal_for_a_repository_outside_the_workspaces_is_refused_without_asking_hakiri() {
    let d = repo();
    make_conflict(&d);
    assert!(matches!(
        merge(d.path(), "feature").expect("merge"),
        MergeOutcome::Conflicted { .. }
    ));
    let elsewhere = tempdir().expect("dir");
    let stub = Stub::new();
    conflict_answer(&stub, "Rationale: kept both.\n```\nresolved a\n```\n");
    let roots = vec![elsewhere.path().to_path_buf()];
    let repo_path = d.path().to_string_lossy().into_owned();

    let proposal = propose_conflict_with(
        &roots,
        &repo_path,
        "r7-outside",
        "a.txt",
        false,
        None,
        None,
        &stub.spawner(),
    );

    assert_eq!(proposal.status, "failed", "{proposal:?}");
    let message = proposal.message.unwrap_or_default();
    assert!(message.contains("not one of your workspaces"), "{message}");
    assert!(
        stub.captured().is_empty(),
        "no Hakiri request starts for an unauthorized repository"
    );
}

// ---------------------------------------------------------- A2 messages for very large changes

/// Seven new files that fill three requests: three, three and one.
fn large_change() -> (TempDir, Vec<String>) {
    let dir = repo();
    let names: Vec<String> = (0..7).map(|n| format!("big{n}.rs")).collect();
    for name in &names {
        write(
            dir.path(),
            name,
            &"let filler_value = 12345;\n".repeat(2_200),
        );
    }
    (dir, names)
}

/// Write a message for `names`, collecting the progress; `on` may act on each step.
fn write_large(
    root: &Path,
    names: &[String],
    id: &str,
    stub: &Stub,
    on: &dyn Fn(usize),
) -> (Suggestion, Vec<(usize, usize)>) {
    let snapshot = Snapshot::capture(root)
        .expect("git reads")
        .expect("a repository");
    let steps = RefCell::new(Vec::new());
    let suggestion = generate_captured_with_progress(
        id,
        &snapshot,
        names,
        false,
        None,
        None,
        &stub.spawner(),
        &|done, total| {
            steps.borrow_mut().push((done, total));
            on(done);
        },
    );
    (suggestion, steps.into_inner())
}

/// The `system` and `prompt` of every request Hakiri was asked, in order.
fn asks(stub: &Stub) -> Vec<(String, String)> {
    let text = |request: &Value, key: &str| {
        request["params"][key]
            .as_str()
            .unwrap_or_default()
            .to_string()
    };
    stub.captured()
        .iter()
        .filter(|request| request["method"] == "ask")
        .map(|request| (text(request, "system"), text(request, "prompt")))
        .collect()
}

#[test]
fn a5_the_single_request_prompt_is_unchanged() {
    assert_eq!(
        compose("+a", "demo"),
        "Write a git commit message for the changes below in the repository \"demo\".\nReply with the commit message only.\n\n--- BEGIN DIFF ---\n+a\n--- END DIFF ---\n"
    );
}

#[test]
fn r13_a_large_change_is_summarised_in_batches_and_reports_zero_of_three_through_three() {
    let (dir, names) = large_change();
    let stub = Stub::new();
    ready_config(&stub, "feat: fill");

    let (done, steps) = write_large(dir.path(), &names, "a2-large", &stub, &|_| {});

    assert_eq!(done.status, "ready", "{done:?}");
    assert_eq!(done.note, None);
    assert_eq!(steps, [(0, 3), (1, 3), (2, 3), (3, 3)]);
    let asked = asks(&stub);
    assert_eq!(asked.len(), 4);
    assert!(asked[..3]
        .iter()
        .all(|(system, _)| system == SUMMARY_SYSTEM_PROMPT));
    let (system, prompt) = &asked[3];
    assert_eq!(system, SYSTEM_PROMPT);
    assert!(prompt.contains("Part 3 of 3:\nfeat: fill"), "{prompt}");
    assert!(!prompt.contains("filler_value"), "summaries only");
}

#[test]
fn r13_no_batch_prompt_and_no_final_prompt_exceeds_the_cap() {
    let dir = repo();
    let names: Vec<String> = (0..3).map(|n| format!("full{n}.rs")).collect();
    for name in &names {
        write(dir.path(), name, "base\n");
    }
    git(dir.path(), &["add", "."]);
    git(dir.path(), &["commit", "-q", "-m", "base"]);
    // Each file alone is over the cap, so every batch is filled to its budget.
    for name in &names {
        let body = "let filler_value = 12345;\n".repeat(8_000);
        write(dir.path(), name, &body);
    }
    let stub = Stub::new();
    ready_config(&stub, &"long summary ".repeat(8_000));

    let (done, _) = write_large(dir.path(), &names, "r13-cap", &stub, &|_| {});

    assert_eq!(done.status, "ready", "{done:?}");
    let lengths: Vec<usize> = asks(&stub)
        .iter()
        .map(|(_, prompt)| prompt.chars().count())
        .collect();
    assert_eq!(lengths.len(), 4);
    assert!(
        lengths.iter().all(|length| *length <= MAX_DIFF_CHARS),
        "{lengths:?}"
    );
    assert!(
        lengths
            .iter()
            .all(|length| *length > MAX_DIFF_CHARS - 1_000),
        "the batches and the summaries were meant to fill the cap: {lengths:?}"
    );
}

#[test]
fn a2_a_failed_batch_is_noted_on_the_message() {
    let (dir, names) = large_change();
    let stub = Stub::new();
    stub.configure(json!({
        "hello": "ok",
        "setup": { "mode": "ready" },
        "ask": { "mode": "text", "text": "feat: fill", "failOn": "big3.rs" },
    }));

    let (done, steps) = write_large(dir.path(), &names, "a2-partial", &stub, &|_| {});

    assert_eq!(done.status, "ready", "{done:?}");
    assert_eq!(steps.last(), Some(&(3, 3)));
    assert!(done.note.expect("a note").contains("may miss part"));
}

#[test]
fn a2_a_message_fails_when_no_batch_can_be_summarised() {
    let (dir, names) = large_change();
    let stub = Stub::new();
    stub.configure(json!({
        "hello": "ok",
        "setup": { "mode": "ready" },
        "ask": { "mode": "error" },
    }));

    let (failed, _) = write_large(dir.path(), &names, "a2-unsummarised", &stub, &|_| {});

    assert_eq!(failed.status, "failed", "{failed:?}");
    assert_eq!(asks(&stub).len(), 3, "no final request without a summary");
}

#[test]
fn a2_a_secret_in_a_later_batch_of_a_message_is_asked_about_before_anything_is_sent() {
    let (dir, mut names) = large_change();
    write(dir.path(), "z.env", "API_KEY=sk-live-secret\n");
    names.push("z.env".into());
    let stub = Stub::new();
    ready_config(&stub, "unused");

    let (asked, steps) = write_large(dir.path(), &names, "a2-large-secret", &stub, &|_| {});

    assert_eq!(asked.status, "needsConfirmation", "{asked:?}");
    assert_eq!(asked.files, ["z.env"]);
    assert!(steps.is_empty());
    assert!(stub.captured().is_empty());
}

#[test]
fn a2_stop_between_batches_of_a_message_asks_no_more() {
    let (dir, names) = large_change();
    let stub = Stub::new();
    ready_config(&stub, "feat: fill");

    let (stopped, _) = write_large(dir.path(), &names, "a2-large-stop", &stub, &|done| {
        if done == 1 {
            session::global().cancel("a2-large-stop");
        }
    });

    assert_eq!(stopped.status, "cancelled", "{stopped:?}");
    assert_eq!(asks(&stub).len(), 1);
}

#[test]
fn a2_one_file_too_big_to_send_whole_is_one_request_and_is_named() {
    let dir = repo();
    write(dir.path(), "huge.txt", &"filler line\n".repeat(8_000));
    let stub = Stub::new();
    ready_config(&stub, "feat: huge");

    let names = ["huge.txt".to_string()];
    let (done, steps) = write_large(dir.path(), &names, "a2-one-batch", &stub, &|_| {});

    assert_eq!(done.status, "ready", "{done:?}");
    assert_eq!(steps, [(0, 1), (1, 1)]);
    assert_eq!(done.note.as_deref(), Some("Only partly seen: huge.txt."));
    let asked = asks(&stub);
    assert_eq!(asked.len(), 1);
    assert_eq!(asked[0].0, SYSTEM_PROMPT);
}
