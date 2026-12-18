//! Running one SDK analyzer for a saved file, bounded in time, output and lifetime (A1, A4).
//!
//! Commands are named by bare command name and resolved from PATH with PATHEXT, so installed
//! shims such as Flutter's `dart.bat` and npm's `tsc.cmd` are found as well as `.exe` programs
//! (Windows' `Command::new` alone would only find `.exe`). A missing SDK, a timeout or a spawn
//! failure produces an empty list silently; a non-zero exit code is normal for analyzers
//! reporting errors and its positioned output is still parsed.

use super::parse::parse_output;
use super::{
    AnalyzerDiagnostic, AnalyzerKind, ANALYZER_TIMEOUT, MAX_CONCURRENT_ANALYZERS, MAX_DIAGNOSTICS,
    MAX_OUTPUT_BYTES, MAX_PROJECT_DEPTH,
};
use crate::job;
use std::collections::HashMap;
use std::ffi::OsStr;
use std::fs;
use std::io::Read;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Bounds how many analyzer processes run at once so rapid events cannot exhaust a low-spec
/// machine (USR-003).
struct Gate {
    active: Mutex<usize>,
    ready: Condvar,
}

static ANALYZER_GATE: OnceLock<Gate> = OnceLock::new();

fn gate() -> &'static Gate {
    ANALYZER_GATE.get_or_init(|| Gate {
        active: Mutex::new(0),
        ready: Condvar::new(),
    })
}

struct GateGuard(&'static Gate);

impl Drop for GateGuard {
    fn drop(&mut self) {
        let mut active = self
            .0
            .active
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *active = active.saturating_sub(1);
        self.0.ready.notify_one();
    }
}

fn cancelled(flag: Option<&AtomicBool>) -> bool {
    flag.map(|f| f.load(Ordering::SeqCst)).unwrap_or(false)
}

/// Takes a concurrency slot, or `None` if the run was cancelled while waiting for one.
fn acquire_gate(cancel: Option<&AtomicBool>) -> Option<GateGuard> {
    let slot = gate();
    let mut active = slot
        .active
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    loop {
        if cancelled(cancel) {
            return None;
        }
        if *active < MAX_CONCURRENT_ANALYZERS {
            *active += 1;
            return Some(GateGuard(slot));
        }
        let (guard, _) = slot
            .ready
            .wait_timeout(active, Duration::from_millis(50))
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        active = guard;
    }
}

/// The runs in flight for each file path, so a newer request for the same file cancels the older
/// one instead of letting both processes compete (USR-003).
static IN_FLIGHT: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();

fn in_flight() -> &'static Mutex<HashMap<String, Arc<AtomicBool>>> {
    IN_FLIGHT.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Case-insensitive, slash-normalized key for a file path on Windows.
fn path_key(path: &Path) -> String {
    let resolved = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    resolved.to_string_lossy().replace('/', "\\").to_lowercase()
}

/// One analyzer invocation: its language, bare program name, arguments and working folder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommandSpec {
    pub kind: AnalyzerKind,
    pub program: String,
    pub args: Vec<String>,
    pub cwd: PathBuf,
    /// A temporary output folder the runner creates before spawning and removes afterwards, so a
    /// build-style analyzer never writes into the user's project (A5).
    pub cleanup_dir: Option<PathBuf>,
}

/// Removes a temporary output folder on every exit path of the runner.
struct CleanupDir(Option<PathBuf>);

impl Drop for CleanupDir {
    fn drop(&mut self) {
        if let Some(dir) = self.0.as_ref() {
            let _ = fs::remove_dir_all(dir);
        }
    }
}

/// Resolve a bare command name against the process `PATH` and `PATHEXT`, so `.bat`/`.cmd` SDK
/// shims (Flutter's `dart.bat`, npm's `tsc.cmd`) are found on Windows.
pub fn resolve_program(program: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    let pathext = std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".to_string());
    resolve_program_in(program, &path_var, &pathext)
}

/// The same lookup with explicit `PATH` and `PATHEXT` values, so it can be tested without touching
/// the process environment.
pub fn resolve_program_in(program: &str, path_var: &OsStr, pathext: &str) -> Option<PathBuf> {
    let extensions: Vec<String> = pathext
        .split(';')
        .map(str::trim)
        .filter(|ext| !ext.is_empty())
        .map(|ext| {
            if ext.starts_with('.') {
                ext.to_string()
            } else {
                format!(".{ext}")
            }
        })
        .collect();
    let program_path = Path::new(program);
    let is_bare = program_path.components().count() == 1 && !program_path.is_absolute();
    let bases: Vec<PathBuf> = if is_bare {
        std::env::split_paths(path_var)
            .map(|dir| {
                if dir.as_os_str().is_empty() {
                    PathBuf::from(".").join(program)
                } else {
                    dir.join(program)
                }
            })
            .collect()
    } else {
        vec![program_path.to_path_buf()]
    };
    let lower = program.to_ascii_lowercase();
    let already_has_ext = extensions
        .iter()
        .any(|ext| lower.ends_with(&ext.to_ascii_lowercase()));
    for base in bases {
        if already_has_ext && base.is_file() {
            return Some(base);
        }
        for ext in &extensions {
            let mut name = base.as_os_str().to_os_string();
            name.push(ext);
            let candidate = PathBuf::from(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
        if base.is_file() {
            return Some(base);
        }
    }
    None
}

/// The invocation for a saved path, or `None` for a language with no analyzer or a loose `.cs`
/// file that has no `.csproj`/`.sln` project above it (A4).
pub fn spec_for(path: &Path) -> Option<CommandSpec> {
    let kind = AnalyzerKind::for_path(path)?;
    let file_name = path.file_name()?.to_string_lossy().to_string();
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."));
    match kind {
        AnalyzerKind::Tsc => Some(CommandSpec {
            kind,
            program: kind.program().to_string(),
            args: vec![
                "--noEmit".to_string(),
                "--pretty".to_string(),
                "false".to_string(),
                "--allowJs".to_string(),
                "--checkJs".to_string(),
                "--jsx".to_string(),
                "preserve".to_string(),
                file_name,
            ],
            cwd: parent,
            cleanup_dir: None,
        }),
        AnalyzerKind::Dart => Some(CommandSpec {
            kind,
            program: kind.program().to_string(),
            args: vec![
                "--suppress-analytics".to_string(),
                "analyze".to_string(),
                file_name,
            ],
            cwd: parent,
            cleanup_dir: None,
        }),
        AnalyzerKind::Dotnet => {
            let project = nearest_project_dir(&parent)?;
            let temp = std::env::temp_dir()
                .join(format!("tinkerdeck-diagnostics-{}", uuid::Uuid::new_v4()));
            let bin = temp.join("bin");
            let obj = temp.join("obj");
            // Read the project's existing restore assets; `--no-restore` keeps MSBuild from writing
            // there, while every build output goes to the temporary folder.
            let extensions = project.join("obj");
            Some(CommandSpec {
                kind,
                program: kind.program().to_string(),
                args: vec![
                    "build".to_string(),
                    "--nologo".to_string(),
                    "--no-restore".to_string(),
                    format!("-p:BaseOutputPath={}\\", bin.display()),
                    format!("-p:BaseIntermediateOutputPath={}\\", obj.display()),
                    format!("-p:IntermediateOutputPath={}\\", obj.display()),
                    format!("-p:MSBuildProjectExtensionsPath={}\\", extensions.display()),
                ],
                cwd: project,
                cleanup_dir: Some(temp),
            })
        }
    }
}

/// The nearest ancestor folder holding a `.csproj` or `.sln`, walking at most
/// [`MAX_PROJECT_DEPTH`] levels (A4).
pub fn nearest_project_dir(start: &Path) -> Option<PathBuf> {
    nearest_project_dir_within(start, MAX_PROJECT_DEPTH)
}

/// The same walk with an explicit bound, so the limit can be tested without a deep fixture (A4).
pub fn nearest_project_dir_within(start: &Path, max_levels: usize) -> Option<PathBuf> {
    let mut current = start.to_path_buf();
    for _ in 0..=max_levels {
        if has_project_file(&current) {
            return Some(current);
        }
        match current.parent() {
            Some(parent) if parent != current => current = parent.to_path_buf(),
            _ => break,
        }
    }
    None
}

fn has_project_file(dir: &Path) -> bool {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return false;
    };
    for entry in entries.flatten() {
        if !entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
            continue;
        }
        let name = entry.file_name();
        let Some(ext) = Path::new(&name).extension().and_then(|e| e.to_str()) else {
            continue;
        };
        if ext.eq_ignore_ascii_case("csproj") || ext.eq_ignore_ascii_case("sln") {
            return true;
        }
    }
    false
}

/// Analyze one saved file with the installed SDK analyzer, using the production bounds.
pub fn analyze(path: &Path) -> Vec<AnalyzerDiagnostic> {
    analyze_with_timeout(path, ANALYZER_TIMEOUT)
}

/// Analyze one saved file, cancelling any older run for the same file path first (USR-003).
pub fn analyze_superseding(path: &Path) -> Vec<AnalyzerDiagnostic> {
    let Some(spec) = spec_for(path) else {
        return Vec::new();
    };
    run_spec_superseding(path, &spec, path, ANALYZER_TIMEOUT, MAX_OUTPUT_BYTES)
}

/// Run a spec for `key_path`, cancelling an older in-flight run for the same path and bounding
/// total concurrent analyzer processes (USR-003). A cancelled run returns no diagnostics.
pub fn run_spec_superseding(
    key_path: &Path,
    spec: &CommandSpec,
    requested: &Path,
    timeout: Duration,
    output_cap: usize,
) -> Vec<AnalyzerDiagnostic> {
    let key = path_key(key_path);
    let flag = Arc::new(AtomicBool::new(false));
    {
        let mut map = in_flight()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(older) = map.insert(key.clone(), flag.clone()) {
            older.store(true, Ordering::SeqCst);
        }
    }
    let diagnostics =
        run_spec_cancellable(spec, requested, timeout, output_cap, Some(flag.as_ref()));
    {
        let mut map = in_flight()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if map
            .get(&key)
            .map(|current| Arc::ptr_eq(current, &flag))
            .unwrap_or(false)
        {
            map.remove(&key);
        }
    }
    diagnostics
}

/// The same analysis with an explicit timeout so the bound can be tested (A1).
pub fn analyze_with_timeout(path: &Path, timeout: Duration) -> Vec<AnalyzerDiagnostic> {
    let Some(spec) = spec_for(path) else {
        return Vec::new();
    };
    run_spec(&spec, path, timeout, MAX_OUTPUT_BYTES)
}

/// Spawn one analyzer, bound its runtime and captured output, and parse the positioned errors for
/// `requested`. Never returns an error: anything unusable becomes an empty list (R2, A1, A3).
pub fn run_spec(
    spec: &CommandSpec,
    requested: &Path,
    timeout: Duration,
    output_cap: usize,
) -> Vec<AnalyzerDiagnostic> {
    run_spec_cancellable(spec, requested, timeout, output_cap, None)
}

/// The runner with a shared cancel flag and the global concurrency bound (USR-003).
pub fn run_spec_cancellable(
    spec: &CommandSpec,
    requested: &Path,
    timeout: Duration,
    output_cap: usize,
    cancel: Option<&AtomicBool>,
) -> Vec<AnalyzerDiagnostic> {
    if cancelled(cancel) {
        return Vec::new();
    }
    let _slot = match acquire_gate(cancel) {
        Some(slot) => slot,
        None => return Vec::new(),
    };
    if cancelled(cancel) {
        return Vec::new();
    }
    let _cleanup = CleanupDir(spec.cleanup_dir.clone());
    if let Some(dir) = spec.cleanup_dir.as_ref() {
        let _ = fs::create_dir_all(dir);
    }
    let program = resolve_program(&spec.program).unwrap_or_else(|| PathBuf::from(&spec.program));
    let mut command = Command::new(program);
    command
        .args(&spec.args)
        .current_dir(&spec.cwd)
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if spec.kind == AnalyzerKind::Dotnet {
        command
            .env("DOTNET_CLI_TELEMETRY_OPTOUT", "1")
            .env("DOTNET_SKIP_FIRST_TIME_EXPERIENCE", "1")
            .env("DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE", "1")
            .env("DOTNET_NOLOGO", "1");
    }
    if spec.kind == AnalyzerKind::Dart {
        command
            .env("DART_SUPPRESS_ANALYTICS", "true")
            .env("FLUTTER_SUPPRESS_ANALYTICS", "true");
    }
    let Ok(mut child) = command.spawn() else {
        return Vec::new();
    };
    let _ = job::assign_to_launcher(child.id());

    let stdout = Arc::new(parking_lot::Mutex::new(Vec::<u8>::new()));
    let stderr = Arc::new(parking_lot::Mutex::new(Vec::<u8>::new()));
    let mut readers = Vec::new();
    if let Some(stream) = child.stdout.take() {
        readers.push(spawn_reader(stream, stdout.clone(), output_cap));
    }
    if let Some(stream) = child.stderr.take() {
        readers.push(spawn_reader(stream, stderr.clone(), output_cap));
    }

    let started = Instant::now();
    let mut stopped = false;
    loop {
        if cancelled(cancel) {
            job::taskkill_tree(child.id());
            let _ = child.wait();
            stopped = true;
            break;
        }
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if started.elapsed() >= timeout => {
                job::taskkill_tree(child.id());
                let _ = child.wait();
                stopped = true;
                break;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
            Err(_) => {
                job::taskkill_tree(child.id());
                let _ = child.wait();
                stopped = true;
                break;
            }
        }
    }
    for reader in readers {
        let _ = reader.join();
    }
    if stopped || cancelled(cancel) {
        return Vec::new();
    }

    let mut diagnostics = {
        let bytes = stdout.lock().clone();
        parse_output(
            &String::from_utf8_lossy(&bytes),
            requested,
            &spec.cwd,
            spec.kind.source(),
        )
    };
    if diagnostics.len() < MAX_DIAGNOSTICS {
        let bytes = stderr.lock().clone();
        let more = parse_output(
            &String::from_utf8_lossy(&bytes),
            requested,
            &spec.cwd,
            spec.kind.source(),
        );
        diagnostics.extend(more.into_iter().take(MAX_DIAGNOSTICS - diagnostics.len()));
    }
    diagnostics.truncate(MAX_DIAGNOSTICS);
    diagnostics
}

/// Keep reading the pipe to EOF (so the child never blocks) while storing at most `cap` bytes.
fn spawn_reader<R: Read + Send + 'static>(
    mut stream: R,
    buffer: Arc<parking_lot::Mutex<Vec<u8>>>,
    cap: usize,
) -> std::thread::JoinHandle<()> {
    std::thread::spawn(move || {
        let mut chunk = [0u8; 4096];
        loop {
            match stream.read(&mut chunk) {
                Ok(0) => break,
                Ok(n) => {
                    let mut stored = buffer.lock();
                    let room = cap.saturating_sub(stored.len());
                    if room > 0 {
                        let take = n.min(room);
                        stored.extend_from_slice(&chunk[..take]);
                    }
                }
                Err(_) => break,
            }
        }
    })
}
