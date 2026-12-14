//! Propose a whole-file resolution for one conflicted file through Hakiri (R7).
//!
//! The developer asks for one file at a time; nothing here runs automatically, nothing is written
//! until the developer accepts the proposal, and the proposal lives only in memory for the open
//! panel. The shared ask dialogue is used, so the prompt cap, the fence unwrapping and the
//! tool-plus-model request are the same as commit messages (R5, R7).

use crate::features::hakiri::generate::{self, Dialogue};
use crate::features::hakiri::{prompt, secrets, session, sidecar, take_chars};
use crate::git;
use serde::Serialize;
use std::path::Path;

/// The fixed instruction sent as the `system` field for a conflict proposal (R7).
pub const CONFLICT_SYSTEM_PROMPT: &str = "You resolve git merge conflicts. Keep both sides' \
intended changes where you can. Reply with a single line starting with \"Rationale: \" that \
explains the choice in one sentence, then one fenced block containing the complete resolved file \
with no conflict markers. Do not add any other text.";

const CONFLICT_TRUNCATION_NOTE: &str = "\n\n[The file was cut to fit the prompt size limit.]\n";

/// The proposal shown for one conflicted file. It is never written to the working tree here; the
/// developer must accept it first (R7).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Proposal {
    /// `ready`, `needsConfirmation`, `notReady`, `failed` or `cancelled`.
    pub status: String,
    /// The conflicted file the proposal is for.
    pub path: String,
    /// The whole proposed file content, only for `ready`.
    pub text: Option<String>,
    /// The one-line rationale, only for `ready`.
    pub rationale: Option<String>,
    /// The fingerprint of the file the proposal was read from, only for `ready`.
    pub digest: Option<String>,
    /// A human-readable explanation, never the proposed content.
    pub message: Option<String>,
    /// The sidecar's next steps when Hakiri is not ready.
    pub next_steps: Option<String>,
}

impl Proposal {
    fn ready(path: &str, text: String, rationale: Option<String>, digest: String) -> Proposal {
        Proposal {
            status: "ready".into(),
            path: path.to_string(),
            text: Some(text),
            rationale,
            digest: Some(digest),
            message: None,
            next_steps: None,
        }
    }

    pub(crate) fn failed(path: &str, message: impl Into<String>) -> Proposal {
        Proposal {
            status: "failed".into(),
            path: path.to_string(),
            text: None,
            rationale: None,
            digest: None,
            message: Some(message.into()),
            next_steps: None,
        }
    }

    /// The same likely-secret warning a commit message gets, but bound to this one file: nothing
    /// is sent until the developer confirms, so a credential-bearing conflicted file is not
    /// silently uploaded to the selected AI tool (SEC-1). The labels are fixed and never repeat the
    /// matched values.
    fn needs_confirmation(path: &str, hits: &[secrets::Hit]) -> Proposal {
        let mut kinds: Vec<&str> = Vec::new();
        for hit in hits {
            for kind in &hit.kinds {
                let label = kind.label();
                if !kinds.contains(&label) {
                    kinds.push(label);
                }
            }
        }
        let message = if kinds.is_empty() {
            "This file may contain secrets. Send it to Hakiri anyway?".to_string()
        } else {
            format!(
                "This file may contain secrets ({}). Send it to Hakiri anyway?",
                kinds.join(", ")
            )
        };
        Proposal {
            status: "needsConfirmation".into(),
            path: path.to_string(),
            text: None,
            rationale: None,
            digest: None,
            message: Some(message),
            next_steps: None,
        }
    }

    fn not_ready(path: &str, message: String, next_steps: Option<String>) -> Proposal {
        Proposal {
            status: "notReady".into(),
            path: path.to_string(),
            text: None,
            rationale: None,
            digest: None,
            message: Some(message),
            next_steps,
        }
    }

    fn cancelled(path: &str) -> Proposal {
        Proposal {
            status: "cancelled".into(),
            path: path.to_string(),
            text: None,
            rationale: None,
            digest: None,
            message: Some("The request was cancelled.".into()),
            next_steps: None,
        }
    }
}

/// Ask Hakiri for a proposed resolution of exactly one conflicted file.
///
/// The file is read with its conflict markers and is the only file content in the prompt. Like a
/// commit message, it is screened for likely secrets first: a hit stops before anything leaves the
/// machine and is returned as `needsConfirmation`, so the developer must send it again with
/// `accept_secrets` (SEC-1). A blank Hakiri reply is a failure, the conflict is left exactly as it
/// was, and nothing is written; the developer can ask again or resolve the file by hand (R7). The
/// caller holds the one-at-a-time generation gate before it resolves an executable and spawns the
/// sidecar.
pub fn propose_captured(
    request_id: &str,
    repo_path: &Path,
    path: &str,
    accept_secrets: bool,
    tool: Option<&str>,
    model: Option<&str>,
    spawner: &sidecar::Spawner,
) -> Proposal {
    let file = match git::read_conflicted_file(repo_path, path) {
        Ok(file) => file,
        Err(e) => return Proposal::failed(path, e),
    };
    let secret_hits = secrets::scan(std::slice::from_ref(&file.path), &file.content);
    if !secret_hits.is_empty() && !accept_secrets {
        return Proposal::needs_confirmation(&file.path, &secret_hits);
    }
    let composed = compose_prompt(&file.path, &file.content);

    let session = match session::global().begin(request_id) {
        Ok(session) => session,
        Err(e) => return Proposal::failed(path, e),
    };
    let outcome = generate::dialogue(
        &session,
        spawner,
        &composed,
        CONFLICT_SYSTEM_PROMPT,
        tool,
        model,
    );
    session::global().finish(request_id);

    match outcome {
        Ok(Dialogue::Text(text)) => {
            let (rationale, content) = parse_reply(&text);
            if content.trim().is_empty() {
                Proposal::failed(path, "Hakiri did not return a proposed resolution.")
            } else {
                Proposal::ready(path, content, rationale, file.digest)
            }
        }
        Ok(Dialogue::NotReady {
            message,
            next_steps,
        }) => Proposal::not_ready(path, message, next_steps),
        Ok(Dialogue::Cancelled) => Proposal::cancelled(path),
        Err(e) => {
            if session.is_cancelled() {
                Proposal::cancelled(path)
            } else {
                Proposal::failed(path, e)
            }
        }
    }
}

/// Wrap one conflicted file in the fixed proposal prompt, capped exactly like a commit message.
pub fn compose_prompt(path: &str, content: &str) -> String {
    let mut prompt = String::new();
    prompt.push_str("Resolve the git merge conflict in the file \"");
    prompt.push_str(path);
    prompt.push_str("\" below. Keep both sides' intended changes where you can. Reply in exactly this form:\nRationale: <one sentence explaining the choice>\n```\n<the complete resolved file contents>\n```\n\n--- BEGIN FILE WITH CONFLICT MARKERS ---\n");
    prompt.push_str(content);
    prompt.push_str("\n--- END FILE ---\n");
    if take_chars(&mut prompt, prompt::MAX_PROMPT_CHARS) {
        let reserve = prompt::MAX_PROMPT_CHARS - CONFLICT_TRUNCATION_NOTE.chars().count();
        take_chars(&mut prompt, reserve);
        prompt.push_str(CONFLICT_TRUNCATION_NOTE);
    }
    prompt
}

/// Split Hakiri's free-text reply into its one-line rationale and the whole resolved file.
///
/// The rationale is the first `Rationale:` line before any fenced block; the file is the body of
/// the first fenced block (unwrapped), or the rest of the reply when no block is present.
pub fn parse_reply(reply: &str) -> (Option<String>, String) {
    let text = reply.trim();
    if text.is_empty() {
        return (None, String::new());
    }
    let lines: Vec<&str> = text.lines().collect();
    let fence_at = lines
        .iter()
        .position(|line| line.trim_start().starts_with("```"));
    let mut rationale: Option<String> = None;
    let mut body: Vec<&str> = Vec::new();
    for (index, line) in lines.iter().enumerate() {
        if Some(index) == fence_at {
            body.extend_from_slice(&lines[index..]);
            break;
        }
        if rationale.is_none() {
            if let Some(rest) = rationale_of(line) {
                let cleaned = rest.trim();
                if !cleaned.is_empty() {
                    rationale = Some(cleaned.to_string());
                }
                continue;
            }
        }
        body.push(line);
    }
    (rationale, extract_body(&body))
}

fn rationale_of(line: &str) -> Option<&str> {
    let trimmed = line.trim_start();
    let lower = trimmed.to_ascii_lowercase();
    for prefix in ["rationale:", "rationale -", "rationale \u{2014}"] {
        if lower.starts_with(prefix) {
            return Some(&trimmed[prefix.len()..]);
        }
    }
    None
}

fn extract_body(lines: &[&str]) -> String {
    let start = lines
        .iter()
        .position(|line| line.trim_start().starts_with("```"));
    if let Some(start) = start {
        let end = lines
            .iter()
            .enumerate()
            .skip(start + 1)
            .find(|(_, line)| line.trim_start().starts_with("```"))
            .map(|(index, _)| index);
        return match end {
            Some(end) => lines[start + 1..end].join("\n"),
            None => lines[start + 1..].join("\n"),
        };
    }
    prompt::clean_reply(&lines.join("\n"))
}
