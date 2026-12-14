#![cfg(windows)]

//! Real Hakiri 0.3.2 verification (R5, R6, A1).
//!
//! The stub-driven tests in `hakiri.rs` prove the protocol only; they are not proof that a real
//! Hakiri 0.3.2 executable runs and selects the requested tool (R6). This file therefore has two
//! jobs:
//!
//! * an ignored-by-default integration test that starts a real `hakiri --stdio` 0.3.2 executable,
//!   runs `hello` and `setup`, then sends an `ask` carrying `toolId: "opencode"` and asserts that
//!   the real sidecar reports the `started` event with runtime `opencode` — proving it selected and
//!   started the requested runtime instead of defaulting to Claude. It is ignored so the ordinary
//!   suite stays fast and needs no install; run it with `HAKIRI_BIN` set to a real 0.3.2
//!   executable and `--ignored`.
//! * a plain test that reads `docs/hakiri-0.3.2.md` and proves the contract record names the tool
//!   field, its source, the real-executable command and the recorded real-run result (A1).

use serde_json::{json, Value};
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{sync_channel, Receiver};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

fn docs_path() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs/hakiri-0.3.2.md")
}

/// The contract and verification record that R6/A1 require (A1).
#[test]
fn a1_the_contract_document_names_the_toolid_field_its_source_and_the_real_check() {
    let path = docs_path();
    let text = fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("{} is required to exist: {e}", path.display()));

    // The exact field name and placement the 0.3.2 `ask` method accepts for a selected tool.
    assert!(
        text.contains("toolId"),
        "the document must name the `toolId` ask field"
    );
    assert!(
        text.contains("ask"),
        "the document must say toolId rides on the `ask` request"
    );
    // Where the contract was read from, not guessed.
    assert!(
        text.contains("sidecar-protocol.md"),
        "the document must name the contract source it was read from"
    );
    assert!(
        text.contains("0.3.2"),
        "the document must name the Hakiri version the contract applies to"
    );
    // The exact command that runs the real-executable check and what a run recorded.
    assert!(
        text.contains("HAKIRI_BIN"),
        "the document must give the real-executable command and its HAKIRI_BIN input"
    );
    assert!(
        text.contains("hakiri_real"),
        "the document must name the real-integration test that proves a real 0.3.2 runs"
    );
    assert!(
        text.contains("Verification record"),
        "the document must record the date, executable and result of the real run"
    );
    // The recorded real run must name the opencode runtime the real ask actually started.
    assert!(
        text.contains("started") && text.contains("runtime") && text.contains("opencode"),
        "the verification record must name the started opencode runtime from the real ask"
    );
}

/// A real `hakiri --stdio` process driven over its JSON-RPC lines for the ignored real check.
struct RealHakiri {
    child: Child,
    stdin: ChildStdin,
    lines: Receiver<String>,
    reader: Option<JoinHandle<()>>,
}

impl RealHakiri {
    fn start(executable: &Path) -> RealHakiri {
        let mut child = Command::new(executable)
            .arg("--stdio")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap_or_else(|e| panic!("a real Hakiri must start: {e}"));
        let stdin = child.stdin.take().expect("Hakiri stdin");
        let stdout = child.stdout.take().expect("Hakiri stdout");
        let (tx, lines) = sync_channel(256);
        let reader = std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                match line {
                    Ok(line) => {
                        if !line.trim().is_empty() && tx.send(line).is_err() {
                            break;
                        }
                    }
                    Err(_) => break,
                }
            }
        });
        RealHakiri {
            child,
            stdin,
            lines,
            reader: Some(reader),
        }
    }

    fn send(&mut self, message: Value) {
        let mut line = serde_json::to_vec(&message).expect("encode the Hakiri request");
        line.push(b'\n');
        self.stdin
            .write_all(&line)
            .and_then(|()| self.stdin.flush())
            .expect("send the Hakiri request");
    }

    fn recv(&self, timeout: Duration) -> Option<Value> {
        let line = self.lines.recv_timeout(timeout).ok()?;
        serde_json::from_str(&line).ok()
    }

    /// Wait for the reply whose `id` matches, skipping the events that arrive alongside it.
    fn reply(&self, id: u64, timeout: Duration) -> Value {
        let deadline = Instant::now() + timeout;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            let Some(value) = self.recv(left) else {
                panic!("no reply for id {id} in time");
            };
            if value.get("id").and_then(Value::as_u64) == Some(id) {
                return value;
            }
        }
    }

    /// Wait for one `event` of `name` for `request_id`, returning its `data` object.
    fn event(&self, request_id: u64, name: &str, timeout: Duration) -> Option<Value> {
        let deadline = Instant::now() + timeout;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return None;
            }
            let value = self.recv(left)?;
            if value.get("method").and_then(Value::as_str) != Some("event") {
                continue;
            }
            let Some(params) = value.get("params") else {
                continue;
            };
            if params.get("requestId").and_then(Value::as_u64) != Some(request_id) {
                continue;
            }
            if params.get("event").and_then(Value::as_str) != Some(name) {
                continue;
            }
            return params.get("data").cloned();
        }
    }
}

impl Drop for RealHakiri {
    fn drop(&mut self) {
        // The installed opencode build holds Hakiri's inherited stdin open, so end the process.
        let _ = self.child.kill();
        let _ = self.child.wait();
        if let Some(reader) = self.reader.take() {
            let _ = reader.join();
        }
    }
}

/// A real Hakiri 0.3.2 executable selects and starts the opencode runtime for an `ask` carrying the
/// 0.3.2 `toolId` (R5, R6). Ignored by default because it needs a real install and the opencode
/// tool; run it with `HAKIRI_BIN` set to a real 0.3.2 executable and `--ignored`.
#[test]
#[ignore = "needs a real Hakiri 0.3.2 executable in HAKIRI_BIN and an installed opencode"]
fn r6_a_real_hakiri_0_3_2_starts_the_selected_opencode_runtime() {
    let Ok(executable) = std::env::var("HAKIRI_BIN") else {
        eprintln!("skipped: set HAKIRI_BIN to a real Hakiri 0.3.2 executable");
        return;
    };
    let executable = PathBuf::from(executable);
    assert!(
        executable.is_file(),
        "HAKIRI_BIN must point at a file: {}",
        executable.display()
    );

    let mut hakiri = RealHakiri::start(&executable);

    hakiri.send(json!({"jsonrpc": "2.0", "id": 1, "method": "hello", "params": {}}));
    let hello = hakiri.reply(1, Duration::from_secs(60));
    assert_eq!(
        hello
            .pointer("/result/hakiriVersion")
            .and_then(Value::as_str),
        Some("0.3.2"),
        "the real executable must report Hakiri 0.3.2: {hello}"
    );

    hakiri.send(json!({"jsonrpc": "2.0", "id": 2, "method": "setup", "params": {}}));
    let setup = hakiri.reply(2, Duration::from_secs(120));
    assert_eq!(
        setup.pointer("/result/ready").and_then(Value::as_bool),
        Some(true),
        "the real executable must become ready: {setup}"
    );

    hakiri.send(json!({
        "jsonrpc": "2.0",
        "id": 3,
        "method": "ask",
        "params": {
            "prompt": "Write a one-line commit message describing a change that adds a greeting to the welcome screen.",
            "system": "You write terse git commit messages.",
            "toolId": "opencode",
            "model": "opencode-go/deepseek-v4.1-flash"
        }
    }));
    let started = hakiri
        .event(3, "started", Duration::from_secs(60))
        .expect("a real 0.3.2 must report the started event for an ask carrying toolId opencode");
    assert_eq!(
        started.get("runtime").and_then(Value::as_str),
        Some("opencode"),
        "the started runtime must be opencode, not the default: {started}"
    );
}
