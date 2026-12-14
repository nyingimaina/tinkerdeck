//! The `hakiri --stdio` child and its JSON-RPC 2.0 dialogue (R3, R4, A3, A4).
//!
//! One JSON object per line. A dedicated reader thread parses stdout onto a bounded channel so a
//! call can wait with a timeout instead of hanging forever, while stderr is drained into the app
//! log and never returned as text. The child is put in the launcher job (so it dies with the app)
//! and in the generation's own job (so cancelling ends it at once).

use crate::features::hakiri::session::Session;
use serde_json::{json, Value};
use std::ffi::OsString;
use std::io::{BufRead, BufReader, Write};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{sync_channel, Receiver, RecvTimeoutError, SyncSender};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const DEFAULT_TIMEOUT: Duration = Duration::from_secs(30);
const SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(2);
/// The most stdout lines buffered ahead of a call; beyond this surplus lines are dropped so a
/// chatty process can never grow memory without limit.
const CHANNEL_CAPACITY: usize = 64;
/// One JSON-RPC line bigger than this is treated as malformed and discarded.
const MAX_LINE_BYTES: usize = 2 * 1024 * 1024;

/// How to start the sidecar. Production uses [`Spawner::hakiri`]; tests can point at a stub.
#[derive(Debug, Clone)]
pub struct Spawner {
    program: PathBuf,
    args: Vec<OsString>,
    timeout: Duration,
}

impl Spawner {
    /// `hakiri --stdio`, the only production shape.
    pub fn hakiri(executable: &Path) -> Spawner {
        Spawner::command(executable.to_path_buf(), &["--stdio"])
    }

    /// A ready-made program and arguments. Used to drive a scripted stub in tests.
    pub fn command(program: impl Into<PathBuf>, args: &[&str]) -> Spawner {
        Spawner {
            program: program.into(),
            args: args.iter().map(OsString::from).collect(),
            timeout: DEFAULT_TIMEOUT,
        }
    }

    /// Replace the per-call wait, so a test need not wait the production 30 seconds.
    pub fn with_timeout(mut self, timeout: Duration) -> Spawner {
        self.timeout = timeout;
        self
    }
}

/// A started sidecar child and the channel its replies arrive on.
pub struct Sidecar {
    child: Child,
    stdin: Option<ChildStdin>,
    replies: Receiver<Value>,
    reader: Option<JoinHandle<()>>,
    stderr: Option<JoinHandle<()>>,
    session: Arc<Session>,
    next_id: u64,
    timeout: Duration,
}

impl Sidecar {
    /// Spawn the process described by `spawner`, wire it into the generation session and start the
    /// stdout/stderr drain threads.
    pub fn start(spawner: &Spawner, session: Arc<Session>) -> Result<Sidecar, String> {
        let mut command = Command::new(&spawner.program);
        command
            .args(&spawner.args)
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = command.spawn().map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                format!(
                    "Hakiri was not found at {}. Install it or set HAKIRI_BIN.",
                    spawner.program.display()
                )
            } else {
                format!("Hakiri could not be started: {e}")
            }
        })?;
        let pid = child.id();
        let _ = crate::job::assign_to_launcher(pid);
        let _ = session.job().assign_pid(pid);

        let stdin = child.stdin.take();
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Hakiri's output could not be read.".to_string())?;
        let stderr = child.stderr.take();

        let (tx, replies) = sync_channel(CHANNEL_CAPACITY);
        let reader = std::thread::spawn(move || read_stdout(stdout, tx));
        let stderr = stderr.map(|pipe| {
            std::thread::spawn(move || {
                let mut reader = BufReader::new(pipe);
                let mut line = Vec::new();
                loop {
                    match read_line_bounded(&mut reader, &mut line, MAX_LINE_BYTES) {
                        Ok(0) => break,
                        Ok(_) => {
                            let text = String::from_utf8_lossy(&line).trim().to_string();
                            if !text.is_empty() {
                                crate::logger::log(&format!("hakiri stderr: {text}"));
                            }
                        }
                        Err(_) => break,
                    }
                }
            })
        });

        Ok(Sidecar {
            child,
            stdin,
            replies,
            reader: Some(reader),
            stderr,
            session,
            next_id: 0,
            timeout: spawner.timeout,
        })
    }

    /// Send one request and wait for the reply whose id matches it, bounded by the timeout.
    pub fn call(&mut self, method: &str, params: Value) -> Result<Value, String> {
        self.call_with_timeout(method, params, self.timeout)
    }

    /// Ask for a model's answer, which takes far longer than the other calls.
    pub fn ask(&mut self, params: Value) -> Result<Value, String> {
        self.call_with_timeout("ask", params, self.timeout * 6)
    }

    fn call_with_timeout(
        &mut self,
        method: &str,
        params: Value,
        timeout: Duration,
    ) -> Result<Value, String> {
        if self.session.is_cancelled() {
            return Err("The request was cancelled.".into());
        }
        self.next_id += 1;
        let id = self.next_id;
        let message = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        });
        let mut line = serde_json::to_vec(&message)
            .map_err(|e| format!("The Hakiri request could not be encoded: {e}"))?;
        line.push(b'\n');
        let stdin = self
            .stdin
            .as_mut()
            .ok_or_else(|| "Hakiri is no longer accepting input.".to_string())?;
        stdin
            .write_all(&line)
            .and_then(|()| stdin.flush())
            .map_err(|e| format!("The Hakiri request could not be sent: {e}"))?;

        let deadline = Instant::now() + timeout;
        loop {
            let now = Instant::now();
            if now >= deadline {
                return Err("Hakiri did not reply in time.".into());
            }
            match self.replies.recv_timeout(deadline - now) {
                Ok(value) => {
                    let Some(reply_id) = value.get("id").and_then(Value::as_u64) else {
                        continue;
                    };
                    if reply_id != id {
                        continue;
                    }
                    if let Some(error) = value.get("error") {
                        return Err(error_text(error));
                    }
                    return value
                        .get("result")
                        .cloned()
                        .ok_or_else(|| "Hakiri's reply had no result.".to_string());
                }
                Err(RecvTimeoutError::Timeout) => {
                    return Err("Hakiri did not reply in time.".into())
                }
                Err(RecvTimeoutError::Disconnected) => {
                    return Err("Hakiri stopped before it replied.".into())
                }
            }
        }
    }

    /// Best-effort graceful stop: ask for `shutdown`, close stdin, then let the drop cleanup end
    /// whatever is still alive. Never reports an error.
    pub fn shutdown(&mut self) {
        if !self.session.is_cancelled() {
            let _ = self.call_with_timeout("shutdown", json!({}), SHUTDOWN_TIMEOUT);
        }
        self.stdin.take();
        let start = Instant::now();
        while start.elapsed() < Duration::from_millis(500) {
            match self.child.try_wait() {
                Ok(Some(_)) => break,
                _ => std::thread::sleep(Duration::from_millis(10)),
            }
        }
    }
}

impl Drop for Sidecar {
    fn drop(&mut self) {
        self.stdin.take();
        // Kill the whole tree in case the child ignored stdin closing or is still working.
        self.session.job().terminate();
        let start = Instant::now();
        while start.elapsed() < Duration::from_millis(500) {
            match self.child.try_wait() {
                Ok(Some(_)) => break,
                _ => std::thread::sleep(Duration::from_millis(10)),
            }
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
        if let Some(reader) = self.reader.take() {
            let _ = reader.join();
        }
        if let Some(stderr) = self.stderr.take() {
            let _ = stderr.join();
        }
    }
}

fn error_text(error: &Value) -> String {
    let message = error
        .get("message")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|m| !m.is_empty());
    match message {
        Some(message) => format!("Hakiri reported an error: {message}"),
        None => "Hakiri reported an error.".to_string(),
    }
}

fn read_stdout(pipe: std::process::ChildStdout, tx: SyncSender<Value>) {
    let mut reader = BufReader::new(pipe);
    let mut line = Vec::new();
    loop {
        match read_line_bounded(&mut reader, &mut line, MAX_LINE_BYTES) {
            Ok(0) => break,
            Ok(_) => {
                let text = String::from_utf8_lossy(&line);
                let trimmed = text.trim();
                if trimmed.is_empty() {
                    continue;
                }
                if let Ok(value) = serde_json::from_str::<Value>(trimmed) {
                    // A full channel means nobody is waiting right now; drop the surplus rather
                    // than block the reader (which would make shutdown hang) or grow memory.
                    let _ = tx.try_send(value);
                }
            }
            Err(_) => break,
        }
    }
}

/// Read one newline-terminated line into `out`, discarding anything past `max` bytes. Returns the
/// number of bytes read, including the newline, or 0 at end of input.
fn read_line_bounded<R: BufRead>(
    reader: &mut R,
    out: &mut Vec<u8>,
    max: usize,
) -> std::io::Result<usize> {
    out.clear();
    let mut total = 0usize;
    loop {
        let available = reader.fill_buf()?;
        if available.is_empty() {
            return Ok(total);
        }
        let newline = available.iter().position(|&byte| byte == b'\n');
        let (chunk, consumed) = match newline {
            Some(pos) => (&available[..pos], pos + 1),
            None => (available, available.len()),
        };
        if out.len() < max {
            let room = max - out.len();
            let take = chunk.len().min(room);
            out.extend_from_slice(&chunk[..take]);
        }
        total += chunk.len();
        reader.consume(consumed);
        if newline.is_some() {
            return Ok(total);
        }
    }
}
