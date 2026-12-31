//! Ask Hakiri once for a starting set of workspace rules from the stack (R5, R4).
//!
//! Only a bounded list of file names and the head of known manifests are sent, and a manifest that
//! looks like it holds a secret is sent by name only. The answer goes through the same rule
//! validator as a typed rule; malformed rules are dropped. The set is saved once and never
//! regenerated, and it never overwrites rules the user owns.

use super::range;
use super::rules::{Rule, RuleInput, MAX_RULES_PER_LEVEL};
use super::store::RuleStore;
use super::{ask, Answer};
use crate::features::hakiri::diff::read_head_inside;
use crate::features::hakiri::secrets;
use crate::features::hakiri::sidecar::Spawner;
use serde::Serialize;
use serde_json::Value;
use std::path::Path;

const MAX_NAMES: usize = 300;
const MAX_MANIFESTS: usize = 6;
const MAX_MANIFEST_BYTES: usize = 4 * 1024;
const MAX_NAME_SCAN_DEPTH: usize = 3;

pub const STARTER_SYSTEM_PROMPT: &str = "You write a short starting set of code quality rules for \
a project, from its file list and manifests. Reply with JSON only, no other text, in exactly this \
shape: {\"rules\":[{\"id\":\"<short-kebab-id>\",\"text\":\"<the rule in plain words>\",\
\"severity\":\"high|medium|low\",\"check\":\"<how a reviewer judges it from changed lines>\"}]}. \
Write at most 10 rules that fit this stack.";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StarterResult {
    /// `generated`, `notNeeded`, `skipped`, `failed`, `notReady` or `cancelled`.
    pub status: String,
    pub message: Option<String>,
    pub rules: Vec<Rule>,
}

impl StarterResult {
    fn of(status: &str, message: Option<String>, rules: Vec<Rule>) -> StarterResult {
        StarterResult {
            status: status.into(),
            message,
            rules,
        }
    }
}

/// The bounded, secret-screened description of the stack that is sent to Hakiri.
pub fn describe_stack(top: &Path, files: &[String]) -> String {
    let mut out = String::from("Files:\n");
    for name in files
        .iter()
        .filter(|name| name.matches('/').count() < MAX_NAME_SCAN_DEPTH)
        .take(MAX_NAMES)
    {
        out.push_str(name);
        out.push('\n');
    }
    // Without a canonical root nothing can be proven to be inside it, so no manifest is read.
    let Ok(canonical_top) = std::fs::canonicalize(top) else {
        return out;
    };
    let mut manifests = 0usize;
    for name in files.iter().filter(|name| !name.contains('/')) {
        if manifests >= MAX_MANIFESTS || !range::is_manifest(name) {
            continue;
        }
        let limit = MAX_MANIFEST_BYTES as u64;
        let Ok(Some(bytes)) = read_head_inside(&canonical_top, &top.join(name), limit) else {
            continue;
        };
        let text = String::from_utf8_lossy(&bytes).to_string();
        if !secrets::scan(std::slice::from_ref(name), &text).is_empty() {
            out.push_str(&format!("\nManifest {name}: (content withheld)\n"));
        } else {
            out.push_str(&format!("\nManifest {name}:\n{text}\n"));
        }
        manifests += 1;
    }
    out
}

/// Validate Hakiri's starter answer. Malformed rules are dropped; an answer with no usable rule, or
/// that is not the expected JSON, is an error.
pub fn parse_starter(text: &str) -> Result<Vec<Rule>, String> {
    let bad = || "Hakiri's starter rules were not valid, so none were saved.".to_string();
    let value: Value = serde_json::from_str(text.trim()).map_err(|_| bad())?;
    let Some(Value::Array(items)) = value.get("rules") else {
        return Err(bad());
    };
    let mut out: Vec<Rule> = Vec::new();
    for item in items {
        if let Ok(rule) = RuleInput::from_json(item).validate() {
            if !out
                .iter()
                .any(|known| known.id.eq_ignore_ascii_case(&rule.id))
            {
                out.push(rule);
            }
        }
        if out.len() >= MAX_RULES_PER_LEVEL {
            break;
        }
    }
    if out.is_empty() {
        return Err(bad());
    }
    Ok(out)
}

/// Whether the first open of the quality tab should ask Hakiri for starter rules.
pub fn needed(store: &RuleStore, workspace_id: &str) -> bool {
    store.problem().is_none()
        && !store.starter_done(workspace_id)
        && store.workspace_rules(workspace_id).is_empty()
}

/// Generate and save the starter rules. The caller holds the one-at-a-time Hakiri gate. The store
/// is locked only while it is read and again while it is saved, never during the Hakiri call, and
/// it is re-read before saving so rules the user added meanwhile are never overwritten.
pub fn generate(
    dir: &Path,
    workspace_id: &str,
    root: &Path,
    request_id: &str,
    tool: Option<&str>,
    model: Option<&str>,
    spawner: &Spawner,
) -> StarterResult {
    {
        let _guard = super::store::lock();
        if !needed(&RuleStore::load(dir), workspace_id) {
            return StarterResult::of("notNeeded", None, Vec::new());
        }
    }
    let snapshot = match crate::features::hakiri::diff::Snapshot::capture(root) {
        Ok(Some(snapshot)) => snapshot,
        Ok(None) => {
            return StarterResult::of(
                "skipped",
                Some("This workspace is not a git repository.".into()),
                Vec::new(),
            )
        }
        Err(e) => return StarterResult::of("failed", Some(e), Vec::new()),
    };
    let top = Path::new(&snapshot.info.toplevel);
    let mut files = match range::tracked_files(top) {
        Ok(files) => files,
        Err(e) => return StarterResult::of("failed", Some(e), Vec::new()),
    };
    files.extend(snapshot.changes.iter().map(|change| change.path.clone()));
    if !files.iter().any(|name| range::is_code_name(name)) {
        return StarterResult::of(
            "skipped",
            Some("The stack could not be told from this workspace's files, so no starter rules were written.".into()),
            Vec::new(),
        );
    }
    let prompt_text = describe_stack(top, &files);
    match ask(
        request_id,
        spawner,
        STARTER_SYSTEM_PROMPT,
        &prompt_text,
        tool,
        model,
    ) {
        Ok(Answer::Text(text)) => match parse_starter(&text) {
            Ok(rules) => {
                let _guard = super::store::lock();
                let mut store = RuleStore::load(dir);
                match store.add_starter(workspace_id, rules) {
                    Ok(_) => StarterResult::of(
                        "generated",
                        None,
                        store.workspace_rules(workspace_id).to_vec(),
                    ),
                    Err(e) => StarterResult::of("failed", Some(e), Vec::new()),
                }
            }
            Err(e) => StarterResult::of("failed", Some(e), Vec::new()),
        },
        Ok(Answer::NotReady(message)) => StarterResult::of("notReady", Some(message), Vec::new()),
        Ok(Answer::Cancelled) => StarterResult::of(
            "cancelled",
            Some("Writing starter rules was cancelled.".into()),
            Vec::new(),
        ),
        Err(e) => StarterResult::of("failed", Some(e), Vec::new()),
    }
}
