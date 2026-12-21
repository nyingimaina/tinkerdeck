#![cfg(windows)]

//! The diagnostics core, exercised without a window: output parsing for the three analyzer shapes,
//! file filtering, the C# project walk, and the bounded spawn/timeout/cap runner.

use std::ffi::OsString;
use std::fs;
use std::path::Path;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tempfile::tempdir;
use tinkerdeck_lib::features::diagnostics::analyze::{
    analyze_with_timeout, nearest_project_dir, nearest_project_dir_within, resolve_program_in,
    run_spec, run_spec_cancellable, run_spec_superseding, spec_for, CommandSpec,
};
use tinkerdeck_lib::features::diagnostics::parse::{parse_output, same_path};
use tinkerdeck_lib::features::diagnostics::{
    AnalyzerDiagnostic, AnalyzerKind, MAX_CONCURRENT_ANALYZERS, MAX_DIAGNOSTICS,
};

fn write(path: &Path, text: &str) {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("create fixture folder");
    }
    fs::write(path, text).expect("write fixture file");
}

fn diag(line: u32, column: u32, message: &str, source: &str) -> AnalyzerDiagnostic {
    AnalyzerDiagnostic {
        line,
        column,
        end_column: column + 1,
        message: message.to_string(),
        severity: "error".to_string(),
        source: source.to_string(),
    }
}

fn powershell_spec(kind: AnalyzerKind, script: &str, cwd: &Path) -> CommandSpec {
    CommandSpec {
        kind,
        program: "powershell".to_string(),
        args: vec![
            "-NoProfile".to_string(),
            "-Command".to_string(),
            script.to_string(),
        ],
        cwd: cwd.to_path_buf(),
        cleanup_dir: None,
    }
}

#[test]
fn r1_r2_a3_parses_tsc_and_msbuild_error_shapes_for_the_requested_file() {
    let dir = tempdir().expect("temp dir");
    let ts = dir.path().join("a.ts");
    write(&ts, "const x = ;\n");
    let tsc = "\
a.ts(12,5): error TS2322: Type 'string' is not assignable.
other.ts(1,1): error TS1005: wrong file
a.ts:7:9 - error TS2304: Cannot find name 'x'.
a.ts(3,2): warning TS6385: deprecated
";
    assert_eq!(
        parse_output(tsc, &ts, dir.path(), "tsc"),
        vec![
            diag(12, 5, "Type 'string' is not assignable.", "tsc"),
            diag(7, 9, "Cannot find name 'x'.", "tsc"),
        ]
    );

    let cs = dir.path().join("Program.cs");
    write(&cs, "class Program {}\n");
    let dotnet = "\
Program.cs(4,10): error CS1002: ; expected [C:\\proj\\proj.csproj]
Program.cs(8,1): warning CS0168: unused [C:\\proj\\proj.csproj]
";
    assert_eq!(
        parse_output(dotnet, &cs, dir.path(), "dotnet"),
        vec![diag(4, 10, "; expected", "dotnet")]
    );
}

#[test]
fn r1_a3_parses_dart_analyze_bullet_lines_for_the_requested_file() {
    let dir = tempdir().expect("temp dir");
    let dart = dir.path().join("lib").join("a.dart");
    write(&dart, "void main() {}\n");
    let output = "\
Analyzing lib...
  error \u{2022} Undefined name 'x'. \u{2022} lib/a.dart:2:10 \u{2022} undefined_identifier
  warning \u{2022} unused_import \u{2022} lib/a.dart:1:1 \u{2022} unused_import
  info \u{2022} Some info \u{2022} lib/a.dart:3:1 \u{2022} info_code
  error \u{2022} Other file error \u{2022} lib/b.dart:1:1 \u{2022} other
";
    assert_eq!(
        parse_output(output, &dart, dir.path(), "dart"),
        vec![diag(2, 10, "Undefined name 'x'.", "dart")]
    );
}

#[test]
fn r1_r2_a3_parses_real_dart_analyze_dash_lines_for_the_requested_file() {
    let dir = tempdir().expect("temp dir");
    let dart = dir.path().join("bad.dart");
    write(&dart, "void main() {\n  var x = ;\n}\n");
    let output = "\
Analyzing bad.dart...

  error - bad.dart:2:11 - Expected an identifier. - missing_identifier
  warning - bad.dart:1:1 - The declaration isn't referenced. - unused_element
  info - bad.dart:1:1 - Some info. - info_code
  error - other.dart:1:1 - Other file error. - other_code
  error - bad.dart:3:1 - The operator '-' isn't defined. - undefined_operator

2 issues found.
";
    assert_eq!(
        parse_output(output, &dart, dir.path(), "dart"),
        vec![
            diag(2, 11, "Expected an identifier.", "dart"),
            diag(3, 1, "The operator '-' isn't defined.", "dart"),
        ]
    );
}

#[test]
fn r4_a3_ignores_messages_without_a_position_and_caps_the_list() {
    let dir = tempdir().expect("temp dir");
    let requested = dir.path().join("a.ts");
    let unstructured = "\
error: something broke
MSBUILD : error MSB1001: Unknown switch.
The build failed.
";
    assert!(parse_output(unstructured, &requested, dir.path(), "dotnet").is_empty());

    let mut many = String::new();
    for i in 1..=600 {
        many.push_str(&format!("a.ts({i},1): error TS1000: bad\n"));
    }
    let parsed = parse_output(&many, &requested, dir.path(), "tsc");
    assert_eq!(parsed.len(), MAX_DIAGNOSTICS);
    assert_eq!(parsed[0].line, 1);
    assert_eq!(parsed[parsed.len() - 1].line, MAX_DIAGNOSTICS as u32);
}

#[test]
fn a3_same_path_ignores_case_and_slash_style() {
    assert!(same_path(
        Path::new(r"C:\Work\src\A.ts"),
        Path::new("c:/work/src/a.ts")
    ));
    assert!(!same_path(
        Path::new(r"C:\Work\src\A.ts"),
        Path::new(r"C:\Work\src\B.ts")
    ));
}

#[test]
fn a4_spec_for_picks_the_analyzer_and_finds_the_nearest_csharp_project() {
    let dir = tempdir().expect("temp dir");
    let project = dir.path().join("proj");
    fs::create_dir_all(project.join("src")).expect("create project");
    write(&project.join("App.csproj"), "<Project />");

    let program = project.join("src").join("Program.cs");
    write(&program, "class Program {}\n");
    let cs_spec = spec_for(&program).expect("dotnet spec for a project file");
    assert_eq!(cs_spec.kind, AnalyzerKind::Dotnet);
    assert_eq!(cs_spec.program, "dotnet");
    assert!(cs_spec.args.iter().any(|a| a == "build"));
    assert!(
        cs_spec.args.iter().any(|a| a == "--no-restore"),
        "dotnet build must not implicitly restore over the network"
    );
    let project_text = project.to_string_lossy().to_string();
    let tempdir = cs_spec
        .cleanup_dir
        .as_ref()
        .expect("dotnet output is redirected to a temporary folder");
    assert!(
        !tempdir.starts_with(&project),
        "temporary build output must not live inside the user's project"
    );
    for prefix in [
        "-p:BaseOutputPath=",
        "-p:BaseIntermediateOutputPath=",
        "-p:IntermediateOutputPath=",
    ] {
        let arg = cs_spec
            .args
            .iter()
            .find(|a| a.starts_with(prefix))
            .unwrap_or_else(|| panic!("missing {prefix}"));
        assert!(
            !arg.contains(&project_text),
            "{prefix} must redirect output away from the project: {arg}"
        );
    }
    assert_eq!(cs_spec.cwd, project);

    let loose_dir = dir.path().join("loose");
    let loose = loose_dir.join("Loose.cs");
    write(&loose, "class Loose {}\n");
    assert!(
        spec_for(&loose).is_none(),
        "a loose .cs file has no project"
    );
    assert!(spec_for(Path::new("")).is_none());

    let ts = dir.path().join("a.ts");
    let ts_spec = spec_for(&ts).expect("tsc spec");
    assert_eq!(ts_spec.kind, AnalyzerKind::Tsc);
    assert_eq!(ts_spec.program, "tsc");
    assert!(ts_spec.args.iter().any(|a| a == "--noEmit"));
    assert!(ts_spec.args.iter().any(|a| a == "a.ts"));
    assert_eq!(ts_spec.cwd, dir.path());
    assert!(ts_spec.cleanup_dir.is_none());

    let dart = dir.path().join("a.dart");
    let dart_spec = spec_for(&dart).expect("dart spec");
    assert_eq!(dart_spec.kind, AnalyzerKind::Dart);
    assert_eq!(dart_spec.program, "dart");
    assert_eq!(
        dart_spec.args,
        vec!["--suppress-analytics", "analyze", "a.dart"]
    );
    assert!(dart_spec.cleanup_dir.is_none());
    assert!(spec_for(&dir.path().join("a.sql")).is_none());
    assert!(spec_for(&dir.path().join("a.txt")).is_none());
}

#[test]
fn a5_analyzer_runner_removes_the_temporary_output_folder_after_the_run() {
    let dir = tempdir().expect("temp dir");
    let project = dir.path().join("proj");
    fs::create_dir_all(project.join("src")).expect("create project");
    write(&project.join("App.csproj"), "<Project />");
    let program = project.join("src").join("Program.cs");
    write(&program, "class Program {}\n");

    let mut spec = spec_for(&program).expect("dotnet spec");
    let cleanup = spec
        .cleanup_dir
        .clone()
        .expect("dotnet spec has a temporary output folder");
    assert!(!cleanup.exists());
    let script = format!(
        "mkdir \"{0}\\obj\" & echo artifact> \"{0}\\obj\\generated.txt\" & \
         echo {1}(1,1): error CS1002: ; expected",
        cleanup.display(),
        program.display()
    );
    spec.program = "cmd".to_string();
    spec.args = vec!["/D".to_string(), "/C".to_string(), script];

    let diagnostics = run_spec(&spec, &program, Duration::from_secs(10), 4096);

    assert_eq!(diagnostics, vec![diag(1, 1, "; expected", "dotnet")]);
    assert!(
        !cleanup.exists(),
        "the temporary analyzer output folder is removed after the run"
    );
}

fn tree_snapshot(root: &Path) -> Vec<(String, Vec<u8>)> {
    fn walk(root: &Path, dir: &Path, out: &mut Vec<(String, Vec<u8>)>) {
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                walk(root, &path, out);
            } else {
                let relative = path
                    .strip_prefix(root)
                    .unwrap_or(&path)
                    .to_string_lossy()
                    .to_string();
                let bytes = fs::read(&path).unwrap_or_default();
                out.push((relative, bytes));
            }
        }
    }
    let mut files = Vec::new();
    walk(root, root, &mut files);
    files.sort_by(|a, b| a.0.cmp(&b.0));
    files
}

#[test]
fn a5_privacy_dotnet_spec_restores_nothing_and_leaves_the_project_untouched() {
    let dir = tempdir().expect("temp dir");
    let project = dir.path().join("proj");
    fs::create_dir_all(project.join("src")).expect("create project");
    write(&project.join("App.csproj"), "<Project />");
    let program = project.join("src").join("Program.cs");
    write(&program, "class Program {}\n");
    let before = tree_snapshot(&project);

    let mut spec = spec_for(&program).expect("dotnet spec");
    assert!(
        spec.args.iter().any(|a| a == "--no-restore"),
        "the build reads existing restore assets and must not restore over the network"
    );
    let cleanup = spec
        .cleanup_dir
        .clone()
        .expect("dotnet spec redirects outputs to a temporary folder");
    assert!(
        !cleanup.starts_with(&project),
        "temporary outputs must stay outside the user's project"
    );
    let project_text = project.to_string_lossy().to_string();
    for prefix in [
        "-p:BaseOutputPath=",
        "-p:BaseIntermediateOutputPath=",
        "-p:IntermediateOutputPath=",
    ] {
        let arg = spec
            .args
            .iter()
            .find(|a| a.starts_with(prefix))
            .unwrap_or_else(|| panic!("missing {prefix}"));
        assert!(
            !arg.contains(&project_text),
            "{prefix} must not point into the user's project: {arg}"
        );
    }

    let script = format!(
        "mkdir \"{0}\\bin\" & mkdir \"{0}\\obj\" & \
         echo artifact> \"{0}\\bin\\app.dll\" & echo artifact> \"{0}\\obj\\generated.txt\" & \
         echo {1}(1,1): error CS1002: ; expected",
        cleanup.display(),
        program.display()
    );
    spec.program = "cmd".to_string();
    spec.args = vec!["/D".to_string(), "/C".to_string(), script];

    let diagnostics = run_spec(&spec, &program, Duration::from_secs(10), 4096);

    assert_eq!(diagnostics, vec![diag(1, 1, "; expected", "dotnet")]);
    assert!(
        !cleanup.exists(),
        "the temporary analyzer output folder is removed after the run"
    );
    assert_eq!(
        tree_snapshot(&project),
        before,
        "checking a C# file must not create or change files in the user's project"
    );
}

#[test]
fn r2_a5_dart_analyzer_suppresses_analytics_for_the_child_process() {
    let dir = tempdir().expect("temp dir");
    let dart = dir.path().join("a.dart");
    write(&dart, "void main() {}\n");
    let spec_for = spec_for(&dart).expect("dart spec");
    assert!(
        spec_for.args.iter().any(|a| a == "--suppress-analytics"),
        "dart analyze must not persist or send analytics telemetry"
    );

    let script = r#"Write-Output ("error - a.dart:1:1 - DART={0} FLUTTER={1} - analytics" -f $env:DART_SUPPRESS_ANALYTICS, $env:FLUTTER_SUPPRESS_ANALYTICS)"#;
    let spec = powershell_spec(AnalyzerKind::Dart, script, dir.path());
    let diagnostics = run_spec(&spec, &dart, Duration::from_secs(10), 4096);
    assert_eq!(
        diagnostics,
        vec![diag(1, 1, "DART=true FLUTTER=true", "dart")]
    );
}

#[test]
fn a4_project_walk_finds_sln_and_stops_at_the_depth_bound() {
    let dir = tempdir().expect("temp dir");
    let root = dir.path().join("root");
    let deep = root.join("a").join("b").join("c");
    write(&root.join("a").join("Solution.sln"), "sln");
    write(&deep.join("Deep.cs"), "class Deep {}\n");

    assert_eq!(nearest_project_dir(&deep), Some(root.join("a")));
    assert_eq!(nearest_project_dir_within(&deep, 2), Some(root.join("a")));
    assert_eq!(nearest_project_dir_within(&deep, 1), None);

    // A nearer project wins over an ancestor project.
    write(&deep.join("Deep.csproj"), "<Project />");
    assert_eq!(nearest_project_dir(&deep), Some(deep));
}

#[test]
fn r2_a4_loose_csharp_and_unsupported_files_return_empty_without_spawning() {
    let dir = tempdir().expect("temp dir");
    let loose = dir.path().join("Loose.cs");
    write(&loose, "class Loose {}\n");
    assert!(analyze_with_timeout(&loose, Duration::from_millis(100)).is_empty());
    assert!(analyze_with_timeout(Path::new(""), Duration::from_millis(100)).is_empty());
    assert!(
        analyze_with_timeout(&dir.path().join("notes.txt"), Duration::from_millis(100)).is_empty()
    );
}

#[test]
fn r2_a3_runner_returns_positioned_errors_from_both_streams_even_on_nonzero_exit() {
    let dir = tempdir().expect("temp dir");
    let ts = dir.path().join("a.ts");
    write(&ts, "const x = ;\n");
    let script = r#"Write-Output "a.ts(2,3): error TS1005: ';' expected"; [Console]::Error.WriteLine("a.ts(4,1): error TS2304: Cannot find name 'x'."); exit 1"#;
    let spec = powershell_spec(AnalyzerKind::Tsc, script, dir.path());

    let diagnostics = run_spec(&spec, &ts, Duration::from_secs(10), 64 * 1024);

    assert_eq!(
        diagnostics,
        vec![
            diag(2, 3, "';' expected", "tsc"),
            diag(4, 1, "Cannot find name 'x'.", "tsc"),
        ]
    );
}

#[test]
fn r2_missing_sdk_returns_empty_silently() {
    let dir = tempdir().expect("temp dir");
    let dart = dir.path().join("a.dart");
    write(&dart, "void main() {}\n");
    let spec = CommandSpec {
        kind: AnalyzerKind::Dart,
        program: "tinkerdeck-no-such-sdk-xyz".to_string(),
        args: vec!["analyze".to_string()],
        cwd: dir.path().to_path_buf(),
        cleanup_dir: None,
    };
    assert!(run_spec(&spec, &dart, Duration::from_secs(2), 4096).is_empty());
}

#[test]
fn r2_bat_and_cmd_shims_on_path_are_resolved_and_run_by_bare_name() {
    let dir = tempdir().expect("temp dir");
    let sdk_dir = dir.path().join("flutter-bin");
    write(&sdk_dir.join("dart.bat"), "@echo off\r\n");
    let path_var = std::env::join_paths([sdk_dir.as_path()]).expect("join PATH");
    assert!(same_path(
        &resolve_program_in("dart", &path_var, ".COM;.EXE;.BAT;.CMD")
            .expect("dart.bat is found through PATHEXT"),
        &sdk_dir.join("dart.bat")
    ));
    assert!(resolve_program_in("missing-sdk", &path_var, ".COM;.EXE;.BAT;.CMD").is_none());

    let ts = dir.path().join("a.ts");
    write(&ts, "const x = ;\n");
    let bin = dir.path().join("npm-bin");
    write(
        &bin.join("tsc.cmd"),
        "@echo off\r\necho a.ts(2,3): error TS1005: shim error\r\nexit /b 1\r\n",
    );

    struct PathGuard(OsString);
    impl Drop for PathGuard {
        fn drop(&mut self) {
            std::env::set_var("PATH", &self.0);
        }
    }
    let original_path = std::env::var_os("PATH").expect("PATH is set");
    let mut entries = vec![bin.clone()];
    entries.extend(std::env::split_paths(&original_path));
    let path_with_bin = std::env::join_paths(entries).expect("join PATH");
    std::env::set_var("PATH", &path_with_bin);
    let _guard = PathGuard(original_path);

    let spec = CommandSpec {
        kind: AnalyzerKind::Tsc,
        program: "tsc".to_string(),
        args: Vec::new(),
        cwd: dir.path().to_path_buf(),
        cleanup_dir: None,
    };
    let diagnostics = run_spec(&spec, &ts, Duration::from_secs(10), 4096);
    assert_eq!(diagnostics, vec![diag(2, 3, "shim error", "tsc")]);
}

fn slow_child_spec(dir: &Path, tag: &str) -> (CommandSpec, String) {
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".to_string());
    let source = Path::new(&root).join("System32").join("PING.EXE");
    let image = format!("td-slow-{tag}-{}.exe", std::process::id());
    let child = dir.join(&image);
    fs::copy(&source, &child).expect("copy ping.exe for the slow analyzer child");
    let script = dir.join(format!("slow-{tag}.cmd"));
    fs::write(
        &script,
        format!("@\"{}\" -n 30 127.0.0.1\r\n", child.display()),
    )
    .expect("write slow analyzer script");
    let spec = CommandSpec {
        kind: AnalyzerKind::Tsc,
        program: "cmd.exe".to_string(),
        args: vec![
            "/D".to_string(),
            "/C".to_string(),
            script.display().to_string(),
        ],
        cwd: dir.to_path_buf(),
        cleanup_dir: None,
    };
    (spec, image)
}

fn image_alive(image: &str) -> bool {
    let filter = format!("IMAGENAME eq {image}");
    match Command::new("tasklist")
        .args(["/FI", &filter, "/NH"])
        .output()
    {
        Ok(out) => String::from_utf8_lossy(&out.stdout)
            .to_ascii_lowercase()
            .contains(&image.to_ascii_lowercase()),
        Err(_) => false,
    }
}

fn wait_until<F: Fn() -> bool>(timeout: Duration, check: F) -> bool {
    let start = Instant::now();
    while start.elapsed() < timeout {
        if check() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    check()
}

#[test]
fn a1_slow_analyzer_is_killed_with_its_tree_on_timeout_and_returns_nothing() {
    let dir = tempdir().expect("temp dir");
    let ts = dir.path().join("a.ts");
    write(&ts, "const x = ;\n");
    let (spec, image) = slow_child_spec(dir.path(), "a1");
    let requested = ts.clone();

    let started = Instant::now();
    let handle =
        std::thread::spawn(move || run_spec(&spec, &requested, Duration::from_millis(3000), 4096));
    assert!(
        wait_until(Duration::from_secs(60), || image_alive(&image)),
        "the analyzer child did not start"
    );
    let diagnostics = handle.join().expect("analyzer thread");
    assert!(diagnostics.is_empty());
    assert!(started.elapsed() < Duration::from_secs(30));
    assert!(
        wait_until(Duration::from_secs(10), || !image_alive(&image)),
        "the analyzer's child process survived the timeout"
    );
}

#[test]
fn r4_analyzer_diagnostic_serializes_camel_case_for_the_window() {
    let value = serde_json::to_value(diag(3, 4, "bad", "dart")).expect("serialize diagnostic");
    assert_eq!(
        value,
        serde_json::json!({
            "line": 3,
            "column": 4,
            "endColumn": 5,
            "message": "bad",
            "severity": "error",
            "source": "dart"
        })
    );
}

#[test]
fn a1_runner_caps_the_result_count_and_captured_output() {
    let dir = tempdir().expect("temp dir");
    let ts = dir.path().join("a.ts");
    write(&ts, "const x = ;\n");

    let many =
        r#"1..600 | ForEach-Object { Write-Output ("a.ts({0},1): error TS1000: bad" -f $_) }"#;
    let many_spec = powershell_spec(AnalyzerKind::Tsc, many, dir.path());
    let capped = run_spec(&many_spec, &ts, Duration::from_secs(15), 64 * 1024);
    assert_eq!(capped.len(), MAX_DIAGNOSTICS);
    assert_eq!(capped[0].line, 1);

    let two = r#"Write-Output "a.ts(1,1): error TS1000: first"; Write-Output "a.ts(2,1): error TS1000: second""#;
    let small_spec = powershell_spec(AnalyzerKind::Tsc, two, dir.path());
    let limited = run_spec(&small_spec, &ts, Duration::from_secs(10), 40);
    assert_eq!(limited, vec![diag(1, 1, "first", "tsc")]);
}

#[test]
fn r3_a2_cancelling_an_analyzer_kills_it_and_returns_nothing() {
    let dir = tempdir().expect("temp dir");
    let ts = dir.path().join("a.ts");
    write(&ts, "const x = ;\n");
    let (spec, image) = slow_child_spec(dir.path(), "cancel");
    let requested = ts.clone();
    let cancel = Arc::new(AtomicBool::new(false));
    let flag = cancel.clone();
    let started = Instant::now();
    let handle = std::thread::spawn(move || {
        run_spec_cancellable(
            &spec,
            &requested,
            Duration::from_secs(20),
            4096,
            Some(flag.as_ref()),
        )
    });

    assert!(
        wait_until(Duration::from_secs(60), || image_alive(&image)),
        "the analyzer child did not start"
    );
    cancel.store(true, Ordering::SeqCst);

    let diagnostics = handle.join().expect("analyzer thread");
    assert!(diagnostics.is_empty());
    assert!(started.elapsed() < Duration::from_secs(30));
    assert!(
        wait_until(Duration::from_secs(10), || !image_alive(&image)),
        "the cancelled analyzer's child process survived"
    );
}

#[test]
fn r3_a2_a_newer_request_for_the_same_file_cancels_the_older_run() {
    let dir = tempdir().expect("temp dir");
    let ts = dir.path().join("a.ts");
    write(&ts, "const x = ;\n");
    let (first_spec, image) = slow_child_spec(dir.path(), "newer");
    let second_spec = CommandSpec {
        kind: AnalyzerKind::Tsc,
        program: "cmd.exe".to_string(),
        args: vec![
            "/D".to_string(),
            "/C".to_string(),
            "echo a.ts(2,1): error TS1000: newer".to_string(),
        ],
        cwd: dir.path().to_path_buf(),
        cleanup_dir: None,
    };
    let first_path = ts.clone();
    let second_path = ts.clone();

    let handle = std::thread::spawn(move || {
        run_spec_superseding(
            &first_path,
            &first_spec,
            &first_path,
            Duration::from_secs(20),
            4096,
        )
    });

    assert!(
        wait_until(Duration::from_secs(60), || image_alive(&image)),
        "the older analyzer run did not start"
    );

    let started = Instant::now();
    let newer = run_spec_superseding(
        &second_path,
        &second_spec,
        &second_path,
        Duration::from_secs(10),
        4096,
    );
    assert_eq!(newer, vec![diag(2, 1, "newer", "tsc")]);
    assert!(started.elapsed() < Duration::from_secs(30));

    let older = handle.join().expect("older analyzer thread");
    assert!(
        older.is_empty(),
        "the cancelled older run must return nothing"
    );
    assert!(
        wait_until(Duration::from_secs(10), || !image_alive(&image)),
        "the older analyzer's child process survived cancellation"
    );
}

#[test]
fn r2_a1_analyzer_processes_are_bounded_to_the_concurrency_limit() {
    let dir = tempdir().expect("temp dir");
    let ts = dir.path().join("a.ts");
    write(&ts, "const x = ;\n");
    let shared = dir.path().join("active");
    fs::create_dir_all(&shared).expect("create shared folder");
    let runs = MAX_CONCURRENT_ANALYZERS + 2;
    let mut handles = Vec::new();
    for i in 0..runs {
        let marker = shared.join(format!("m{i}.mark"));
        let out = dir.path().join(format!("count{i}.txt"));
        let script = format!(
            "New-Item -ItemType File -Path '{}' -Force | Out-Null; \
             Start-Sleep -Milliseconds 700; \
             $n = (Get-ChildItem '{}' -Filter *.mark | Measure-Object).Count; \
             Set-Content -Path '{}' -Value $n; \
             Remove-Item '{}' -Force",
            marker.display(),
            shared.display(),
            out.display(),
            marker.display()
        );
        let spec = powershell_spec(AnalyzerKind::Tsc, &script, dir.path());
        let requested = ts.clone();
        handles.push(std::thread::spawn(move || {
            run_spec(&spec, &requested, Duration::from_secs(20), 4096)
        }));
    }
    for handle in handles {
        let _ = handle.join().expect("analyzer thread");
    }
    for i in 0..runs {
        let text = fs::read_to_string(dir.path().join(format!("count{i}.txt")))
            .expect("the script wrote its observed count");
        let observed: usize = text.trim().parse().expect("count is a number");
        assert!(
            observed > 0 && observed <= MAX_CONCURRENT_ANALYZERS,
            "observed {observed} concurrent analyzer processes, limit {MAX_CONCURRENT_ANALYZERS}"
        );
    }
}
