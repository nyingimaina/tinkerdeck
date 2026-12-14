//! Generate a commit message from the selected changes through Hakiri (R1, R3, R4, R5, A1, A2).
//!
//! This is the plain-Rust orchestration: resolve the executable, validate the selection, build a
//! bounded diff, screen it for likely secrets, then run `hello`, `setup` and `ask` against a fresh
//! sidecar in this generation's session. It never stages, commits or otherwise touches the index,
//! and every failure or not-ready reply is returned as its own status rather than as a proposed
//! message.

use crate::features::hakiri::session::{self, Session};
use crate::features::hakiri::{diff, prompt, resolve, secrets, sidecar};
use serde::Serialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;

/// What the window should do with a generation attempt.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Suggestion {
    /// `ready`, `notReady`, `needsConfirmation`, `noChanges`, `failed` or `cancelled`.
    pub status: String,
    /// The proposed commit message, only for `ready`.
    pub text: Option<String>,
    /// A human-readable explanation, never the proposed message.
    pub message: Option<String>,
    /// The sidecar's next steps when Hakiri is not ready or the call failed.
    pub next_steps: Option<String>,
    /// The selected files to confirm, only for `needsConfirmation`.
    pub files: Vec<String>,
}

impl Suggestion {
    fn ready(text: String) -> Suggestion {
        Suggestion {
            status: "ready".into(),
            text: Some(text),
            message: None,
            next_steps: None,
            files: Vec::new(),
        }
    }

    fn failed(message: impl Into<String>) -> Suggestion {
        Suggestion {
            status: "failed".into(),
            text: None,
            message: Some(message.into()),
            next_steps: None,
            files: Vec::new(),
        }
    }

    fn cancelled() -> Suggestion {
        Suggestion {
            status: "cancelled".into(),
            text: None,
            message: Some("The request was cancelled.".into()),
            next_steps: None,
            files: Vec::new(),
        }
    }

    fn no_changes(message: impl Into<String>) -> Suggestion {
        Suggestion {
            status: "noChanges".into(),
            text: None,
            message: Some(message.into()),
            next_steps: None,
            files: Vec::new(),
        }
    }

    fn needs_confirmation(hits: Vec<secrets::Hit>) -> Suggestion {
        // Name the kinds of likely secret alongside the files, so the developer knows what was
        // spotted; the labels are fixed and never repeat the matched values (R7).
        let mut kinds: Vec<&str> = Vec::new();
        for hit in &hits {
            for kind in &hit.kinds {
                let label = kind.label();
                if !kinds.contains(&label) {
                    kinds.push(label);
                }
            }
        }
        let message = if kinds.is_empty() {
            "These changes look like they may contain secrets. Send them to Hakiri anyway?"
                .to_string()
        } else {
            format!(
                "These changes may contain secrets ({}). Send them to Hakiri anyway?",
                kinds.join(", ")
            )
        };
        Suggestion {
            status: "needsConfirmation".into(),
            text: None,
            message: Some(message),
            next_steps: None,
            files: hits.into_iter().map(|hit| hit.path).collect(),
        }
    }

    fn not_ready(message: String, next_steps: Option<String>) -> Suggestion {
        Suggestion {
            status: "notReady".into(),
            text: None,
            message: Some(message),
            next_steps,
            files: Vec::new(),
        }
    }
}

enum Prepared {
    Outcome(Suggestion),
    Ready { diff: diff::Diff, repo_name: String },
}

/// Ask Hakiri for a commit message for the selected paths, from an already-derived snapshot.
///
/// The command captures the repository info and change list once and passes them here, so this
/// entry never re-runs `git status` for work the caller already did (USR-003).
pub fn generate(
    request_id: &str,
    snapshot: &diff::Snapshot,
    selected: &[String],
    accept_secrets: bool,
) -> Suggestion {
    generate_with_selection(request_id, snapshot, selected, accept_secrets, None, None)
}

/// The generation with an optional commit-message model chosen by the developer (R10).
///
/// A model picked from a tool group also carries that tool; [`generate_with_selection`] sends it.
/// The model is only put on the `ask` request when it is a non-blank identifier; a blank choice
/// leaves Hakiri's configured model in charge.
pub fn generate_with_model(
    request_id: &str,
    snapshot: &diff::Snapshot,
    selected: &[String],
    accept_secrets: bool,
    model: Option<&str>,
) -> Suggestion {
    generate_with_selection(request_id, snapshot, selected, accept_secrets, None, model)
}

/// The generation with the tool and model the developer picked in the Changes view (R5).
///
/// The admission gate is taken first, exactly as [`generate`] does, so a second activation is
/// refused before anything is resolved or spawned. A non-blank tool is sent beside the model in
/// the `ask` request; a typed model with no known tool sends only the model, as before. A blank
/// choice leaves that field out, so a blank model keeps Hakiri's configured default.
pub fn generate_with_selection(
    request_id: &str,
    snapshot: &diff::Snapshot,
    selected: &[String],
    accept_secrets: bool,
    tool: Option<&str>,
    model: Option<&str>,
) -> Suggestion {
    // Admission is checked before anything is resolved, diffed or spawned, so extra calls are
    // refused instead of starting another sidecar (SEC-4). The permit is released on every return.
    let _permit = match session::generation_gate().try_enter() {
        Some(permit) => permit,
        None => return in_progress(),
    };
    let executable = match resolve::resolve() {
        Some(executable) => executable,
        None => return no_hakiri(),
    };
    let spawner = sidecar::Spawner::hakiri(&executable);
    generate_snapshot(
        request_id,
        snapshot,
        selected,
        accept_secrets,
        tool,
        model,
        &spawner,
    )
}

/// The outcome when a generation is already running, so only one may run at a time (R6).
pub fn in_progress() -> Suggestion {
    Suggestion::failed(
        "A commit message generation is already in progress. Wait for it to finish and try again.",
    )
}

/// The outcome when no Hakiri executable can be found (R9).
pub fn no_hakiri() -> Suggestion {
    Suggestion::failed("Hakiri was not found. Install it or set HAKIRI_BIN to its executable.")
}

/// The dialogue over an already-captured snapshot with a prepared sidecar command (R10, A2).
///
/// The production command takes the admission gate, resolves the executable and captures the
/// worktree once before it calls this, then reads the saved commit-message model from the core and
/// passes it here, so no second `git status` is needed and the window cannot supply a model
/// (USR-003, A2). Tests pass a scripted stub spawner to prove that saved value is what is sent.
pub fn generate_captured(
    request_id: &str,
    snapshot: &diff::Snapshot,
    selected: &[String],
    accept_secrets: bool,
    model: Option<&str>,
    spawner: &sidecar::Spawner,
) -> Suggestion {
    generate_captured_selection(
        request_id,
        snapshot,
        selected,
        accept_secrets,
        None,
        model,
        spawner,
    )
}

/// The captured-snapshot dialogue carrying the saved tool beside the saved model (R5).
pub fn generate_captured_selection(
    request_id: &str,
    snapshot: &diff::Snapshot,
    selected: &[String],
    accept_secrets: bool,
    tool: Option<&str>,
    model: Option<&str>,
    spawner: &sidecar::Spawner,
) -> Suggestion {
    generate_snapshot(
        request_id,
        snapshot,
        selected,
        accept_secrets,
        tool,
        model,
        spawner,
    )
}

/// The same generation with the sidecar spawner injected, so the full dialogue can be tested
/// against a small scripted stub instead of a real Hakiri install. Captures the snapshot itself.
pub fn generate_with(
    request_id: &str,
    root: &Path,
    selected: &[String],
    accept_secrets: bool,
    spawner: &sidecar::Spawner,
) -> Suggestion {
    generate_with_model_spawner(request_id, root, selected, accept_secrets, None, spawner)
}

/// The model-aware dialogue with the sidecar spawner injected, so tests can prove the `ask`
/// request carries the chosen model without a real Hakiri install.
pub fn generate_with_model_spawner(
    request_id: &str,
    root: &Path,
    selected: &[String],
    accept_secrets: bool,
    model: Option<&str>,
    spawner: &sidecar::Spawner,
) -> Suggestion {
    generate_with_selection_spawner(
        request_id,
        root,
        selected,
        accept_secrets,
        None,
        model,
        spawner,
    )
}

/// The model- and tool-aware dialogue with the sidecar spawner injected, so tests can prove the
/// `ask` request carries the chosen tool beside the model without a real Hakiri install (R5).
pub fn generate_with_selection_spawner(
    request_id: &str,
    root: &Path,
    selected: &[String],
    accept_secrets: bool,
    tool: Option<&str>,
    model: Option<&str>,
    spawner: &sidecar::Spawner,
) -> Suggestion {
    let snapshot = match diff::Snapshot::capture(root) {
        Ok(Some(snapshot)) => snapshot,
        Ok(None) => return Suggestion::failed("This folder is not a git repository."),
        Err(e) => return Suggestion::failed(e),
    };
    generate_snapshot(
        request_id,
        &snapshot,
        selected,
        accept_secrets,
        tool,
        model,
        spawner,
    )
}

/// The shared dialogue over an already-derived snapshot: validation, secret screen, sidecar
/// `hello`/`setup`/`ask` and shutdown.
fn generate_snapshot(
    request_id: &str,
    snapshot: &diff::Snapshot,
    selected: &[String],
    accept_secrets: bool,
    tool: Option<&str>,
    model: Option<&str>,
    spawner: &sidecar::Spawner,
) -> Suggestion {
    let (built, repo_name) = match prepare(snapshot, selected) {
        Prepared::Outcome(outcome) => return outcome,
        Prepared::Ready { diff, repo_name } => (diff, repo_name),
    };

    let secret_hits = secrets::scan(&built.paths, &built.text);
    if !secret_hits.is_empty() && !accept_secrets {
        return Suggestion::needs_confirmation(secret_hits);
    }

    let session = match session::global().begin(request_id) {
        Ok(session) => session,
        Err(e) => return Suggestion::failed(e),
    };
    let outcome = run_sidecar(&session, spawner, &built.text, &repo_name, tool, model);
    session::global().finish(request_id);
    outcome
}

fn prepare(snapshot: &diff::Snapshot, selected: &[String]) -> Prepared {
    let top = PathBuf::from(&snapshot.info.toplevel);

    if selected.iter().all(|path| path.trim().is_empty()) {
        return Prepared::Outcome(Suggestion::no_changes(
            "Select at least one changed file to describe.",
        ));
    }

    let built = match diff::collect_diff_from(snapshot, selected) {
        Ok(built) => built,
        Err(e) => return Prepared::Outcome(Suggestion::failed(e)),
    };
    if built.paths.is_empty() || built.text.trim().is_empty() {
        return Prepared::Outcome(Suggestion::no_changes(
            "There is nothing to describe in the selected files.",
        ));
    }

    let repo_name = top
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| top.display().to_string());
    Prepared::Ready {
        diff: built,
        repo_name,
    }
}

fn run_sidecar(
    session: &Arc<Session>,
    spawner: &sidecar::Spawner,
    diff_text: &str,
    repo_name: &str,
    tool: Option<&str>,
    model: Option<&str>,
) -> Suggestion {
    if session.is_cancelled() {
        return Suggestion::cancelled();
    }

    let composed = prompt::compose(diff_text, repo_name);
    match dialogue(
        session,
        spawner,
        &composed,
        prompt::SYSTEM_PROMPT,
        tool,
        model,
    ) {
        Ok(Dialogue::Text(text)) if text.is_empty() => {
            Suggestion::failed("Hakiri did not return a commit message.")
        }
        Ok(Dialogue::Text(text)) => Suggestion::ready(text),
        Ok(Dialogue::NotReady {
            message,
            next_steps,
        }) => Suggestion::not_ready(message, next_steps),
        Ok(Dialogue::Cancelled) => Suggestion::cancelled(),
        Err(e) => cancelled_or_failed(session, e),
    }
}

/// What the shared `hello`/`setup`/`ask` dialogue produced, before it is mapped to the caller's
/// own outcome (a commit-message suggestion or a conflict proposal).
pub(crate) enum Dialogue {
    Text(String),
    NotReady {
        message: String,
        next_steps: Option<String>,
    },
    Cancelled,
}

/// Run one `hello`/`setup`/`ask` dialogue against a fresh sidecar in `session`.
///
/// This is the single sending path shared by commit messages and conflict proposals, so the
/// prompt cap, the fence unwrapping and the tool-plus-model `ask` fields cannot drift apart
/// (R5, R7). A non-blank tool is sent beside the model; if Hakiri rejects a request that carried a
/// tool, the failure names the tool instead of silently falling back to the model alone.
pub(crate) fn dialogue(
    session: &Arc<Session>,
    spawner: &sidecar::Spawner,
    prompt_text: &str,
    system: &str,
    tool: Option<&str>,
    model: Option<&str>,
) -> Result<Dialogue, String> {
    if session.is_cancelled() {
        return Ok(Dialogue::Cancelled);
    }

    let mut sidecar = sidecar::Sidecar::start(spawner, Arc::clone(session))?;

    sidecar.call("hello", json!({}))?;
    if session.is_cancelled() {
        return Ok(Dialogue::Cancelled);
    }

    let setup = sidecar.call("setup", json!({}))?;
    if session.is_cancelled() {
        return Ok(Dialogue::Cancelled);
    }
    if !setup_ready(&setup) {
        return Ok(Dialogue::NotReady {
            message: setup_message(&setup),
            next_steps: setup_next_steps(&setup),
        });
    }

    let tool = tool.map(str::trim).filter(|id| !id.is_empty());
    let model = model.map(str::trim).filter(|id| !id.is_empty());
    let mut ask = serde_json::Map::new();
    ask.insert("prompt".into(), Value::String(prompt_text.to_string()));
    ask.insert("system".into(), Value::String(system.to_string()));
    // A picked tool rides beside its model in the 0.3.2 contract's `toolId` field (R5).
    if let Some(tool) = tool {
        ask.insert("toolId".into(), Value::String(tool.to_string()));
    }
    // A blank choice means "use Hakiri's configured model", so no model field is sent (R10).
    if let Some(model) = model {
        ask.insert("model".into(), Value::String(model.to_string()));
    }
    let answer = match sidecar.call("ask", Value::Object(ask)) {
        Ok(answer) => answer,
        Err(e) => {
            // Never retry without the tool: that would silently fall back to Hakiri's default.
            return Err(match tool {
                Some(tool) => format!("Hakiri could not use the selected tool \"{tool}\": {e}"),
                None => e,
            });
        }
    };
    if session.is_cancelled() {
        return Ok(Dialogue::Cancelled);
    }

    let text = answer
        .get("text")
        .and_then(Value::as_str)
        .map(prompt::clean_reply)
        .unwrap_or_default();
    sidecar.shutdown();
    Ok(Dialogue::Text(text))
}

fn cancelled_or_failed(session: &Session, message: String) -> Suggestion {
    if session.is_cancelled() {
        Suggestion::cancelled()
    } else {
        Suggestion::failed(message)
    }
}

fn setup_ready(setup: &Value) -> bool {
    setup.get("ready").and_then(Value::as_bool).unwrap_or(false)
}

fn setup_message(setup: &Value) -> String {
    text_field(
        setup,
        &["message", "details", "detail", "reason", "readiness"],
    )
    .unwrap_or_else(|| "Hakiri is not ready.".to_string())
}

fn setup_next_steps(setup: &Value) -> Option<String> {
    text_field(setup, &["nextSteps", "next_steps", "steps"])
}

fn text_field(value: &Value, names: &[&str]) -> Option<String> {
    for name in names {
        if let Some(field) = value.get(*name) {
            if let Some(text) = as_text(field) {
                let trimmed = text.trim();
                if !trimmed.is_empty() {
                    return Some(trimmed.to_string());
                }
            }
        }
    }
    None
}

fn as_text(value: &Value) -> Option<String> {
    match value {
        Value::String(text) => Some(text.clone()),
        Value::Array(items) => {
            let parts: Vec<String> = items.iter().filter_map(as_text).collect();
            if parts.is_empty() {
                None
            } else {
                Some(parts.join("\n"))
            }
        }
        Value::Null => None,
        other => Some(other.to_string()),
    }
}
