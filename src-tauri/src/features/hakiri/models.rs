//! Discover the models Hakiri reports, for the commit-message picker (R10, A1).
//!
//! A single bounded one-shot `hakiri --models` child is run when the commit screen activates: the
//! child gets no window, empty stdin and piped output, its whole tree is stopped after 15 seconds,
//! stdout is capped at 2 MiB and the parsed tools/models are capped, so a chatty or hung install
//! can never freeze the screen or grow memory without limit.
//!
//! Every failure (missing executable, non-zero exit, unknown `--models` argument, timeout or
//! malformed JSON) degrades to `listed:false` with no tools. That is the signal the window uses to
//! offer a typed model identifier, so an old or broken Hakiri is never a generation failure (R10).

use crate::features::hakiri::session::Gate;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::io::{ErrorKind, Read};
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{ChildStderr, ChildStdout, Command, Stdio};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// A hung listing is stopped after this long.
const LIST_TIMEOUT: Duration = Duration::from_secs(15);
/// How long the reader threads may still be running after the child's tree has been ended, before
/// the join is given up so a pipe held open elsewhere cannot starve the listing gate (SEC-6).
const JOIN_GRACE: Duration = Duration::from_secs(2);
/// stdout read from the listing child; anything past this is drained and discarded.
const MAX_STDOUT_BYTES: usize = 2 * 1024 * 1024;
/// stderr kept for the log, so a noisy child cannot grow memory or the log without limit.
const MAX_STDERR_BYTES: usize = 64 * 1024;
/// The parsed list is bounded too, so the picker never renders an unbounded number of options.
const MAX_TOOLS: usize = 64;
const MAX_MODELS_PER_TOOL: usize = 500;

/// The models Hakiri reports, grouped by the AI tool they belong to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelListing {
    /// True only when a usable list was parsed; false means the window should offer a typed model.
    pub listed: bool,
    pub tools: Vec<HakiriToolModels>,
}

impl ModelListing {
    /// The fallback when Hakiri cannot list models: nothing to choose, so the window types one.
    pub fn unlisted() -> ModelListing {
        ModelListing {
            listed: false,
            tools: Vec::new(),
        }
    }
}

impl Default for ModelListing {
    fn default() -> Self {
        ModelListing::unlisted()
    }
}

/// One AI tool and the models Hakiri reports for it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HakiriToolModels {
    pub id: String,
    /// The tool's display name, falling back to its id when Hakiri sends none.
    pub title: String,
    pub found: bool,
    pub ready: bool,
    /// False when the tool cannot enumerate its models; the window then accepts a typed identifier.
    pub lists_models: bool,
    pub models: Vec<String>,
    /// A tool-level problem (for example "not signed in"). It is shown with the picker, never as a
    /// generation failure.
    pub error: Option<String>,
}

/// Run `hakiri --models` for `executable` and return what it reports, or an unlisted fallback.
pub fn list(executable: &Path) -> ModelListing {
    list_with(executable, &["--models"])
}

/// The process-wide single-permit gate for model listings (SEC-2).
///
/// The command takes this before it resolves or spawns `hakiri --models`, so a window that asks in
/// a loop, or several commit screens mounting at once, can never keep more than one listing child,
/// its pipes and reader threads alive at a time. An extra call that arrives while a listing is in
/// flight returns `listed:false` - the typed-identifier fallback (R10) - instead of starting a
/// second child. The permit is released when the listing returns, including on an early error.
pub fn listing_gate() -> &'static Gate {
    static GATE: Gate = Gate::new();
    &GATE
}

/// The same listing with the program and arguments injected, so a scripted stub can be used.
pub fn list_with(program: &Path, args: &[&str]) -> ModelListing {
    list_with_timeout(program, args, LIST_TIMEOUT)
}

/// The same listing with an explicit timeout, so a test need not wait the production 15 seconds.
pub fn list_with_timeout(program: &Path, args: &[&str], timeout: Duration) -> ModelListing {
    match run(program, args, timeout) {
        Some(bytes) => parse(&bytes).unwrap_or_else(ModelListing::unlisted),
        None => ModelListing::unlisted(),
    }
}

/// Run the one-shot child. `None` for any failure: spawn, non-zero exit, read error or timeout.
fn run(program: &Path, args: &[&str], timeout: Duration) -> Option<Vec<u8>> {
    let mut command = Command::new(program);
    command
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command.spawn().ok()?;
    // Put the listing child in its own kill-on-close job, like the generation sidecar, so a
    // descendant it leaves behind is ended with the parent instead of surviving to hold the
    // inherited stdout/stderr pipes open (SEC-6).
    let job = crate::job::Job::new_kill_on_close().ok();
    if let Some(job) = &job {
        let _ = job.assign_pid(child.id());
    }
    let stdout = child.stdout.take()?;
    let stderr = child.stderr.take();
    let stdout_reader = std::thread::spawn(move || read_stdout(stdout));
    let stderr_reader = stderr.map(|pipe| std::thread::spawn(move || log_stderr(pipe)));

    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) if start.elapsed() > timeout => {
                crate::job::taskkill_tree(child.id());
                let _ = child.wait();
                break None;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(15)),
            Err(_) => {
                crate::job::taskkill_tree(child.id());
                let _ = child.wait();
                break None;
            }
        }
    };

    // End any descendant the child left running, whether it exited by itself or was stopped, so the
    // inherited pipe write ends close and the reader threads get EOF. Then join them only up to a
    // short grace, detaching instead of blocking the listing gate forever if a pipe stays open.
    if let Some(job) = &job {
        job.terminate();
    }
    let deadline = Instant::now() + JOIN_GRACE;
    let stdout = join_bounded(stdout_reader, deadline).unwrap_or_default();
    if let Some(reader) = stderr_reader {
        let _ = join_bounded(reader, deadline);
    }
    status.and_then(|status| status.success().then_some(stdout))
}

/// Wait for a reader thread until `deadline`, or give up and detach it so the caller is never stuck.
fn join_bounded<T>(handle: JoinHandle<T>, deadline: Instant) -> Option<T> {
    while !handle.is_finished() {
        if Instant::now() >= deadline {
            return None;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    handle.join().ok()
}

fn read_stdout(mut pipe: ChildStdout) -> Vec<u8> {
    read_capped(&mut pipe, MAX_STDOUT_BYTES)
}

fn log_stderr(mut pipe: ChildStderr) {
    let bytes = read_capped(&mut pipe, MAX_STDERR_BYTES);
    let text = String::from_utf8_lossy(&bytes);
    let trimmed = text.trim();
    if !trimmed.is_empty() {
        crate::logger::log(&format!("hakiri --models stderr: {trimmed}"));
    }
}

/// Read up to `max` bytes, still draining everything so the child never blocks on a full pipe.
fn read_capped<R: Read>(reader: &mut R, max: usize) -> Vec<u8> {
    let mut buf: Vec<u8> = Vec::new();
    let mut chunk = [0u8; 16 * 1024];
    loop {
        match reader.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                if buf.len() < max {
                    let room = max - buf.len();
                    let take = n.min(room);
                    buf.extend_from_slice(&chunk[..take]);
                }
            }
            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
            Err(_) => break,
        }
    }
    buf
}

/// The shape Hakiri sends. Unknown fields are ignored, so a newer Hakiri still reads here.
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct RawListing {
    #[serde(default)]
    tools: Vec<RawTool>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct RawTool {
    #[serde(default)]
    id: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    found: bool,
    #[serde(default)]
    ready: bool,
    #[serde(default)]
    lists_models: bool,
    #[serde(default)]
    models: Vec<String>,
    #[serde(default)]
    error: Option<String>,
}

fn parse(bytes: &[u8]) -> Option<ModelListing> {
    let raw: RawListing = serde_json::from_slice(bytes).ok()?;
    Some(normalize(raw))
}

fn normalize(raw: RawListing) -> ModelListing {
    let mut tools: Vec<HakiriToolModels> = Vec::new();
    let mut seen_tools: HashSet<String> = HashSet::new();
    for tool in raw.tools {
        if tools.len() >= MAX_TOOLS {
            break;
        }
        let id = tool.id.trim().to_string();
        if id.is_empty() || !seen_tools.insert(id.to_lowercase()) {
            continue;
        }
        let title = {
            let title = tool.title.trim();
            if title.is_empty() {
                id.clone()
            } else {
                title.to_string()
            }
        };
        let mut models: Vec<String> = Vec::new();
        let mut seen_models: HashSet<String> = HashSet::new();
        for model in tool.models {
            if models.len() >= MAX_MODELS_PER_TOOL {
                break;
            }
            let model = model.trim().to_string();
            if model.is_empty() || !seen_models.insert(model.to_lowercase()) {
                continue;
            }
            models.push(model);
        }
        let error = tool
            .error
            .map(|text| text.trim().to_string())
            .filter(|text| !text.is_empty());
        tools.push(HakiriToolModels {
            id,
            title,
            found: tool.found,
            ready: tool.ready,
            lists_models: tool.lists_models,
            models,
            error,
        });
    }
    ModelListing {
        listed: !tools.is_empty(),
        tools,
    }
}
