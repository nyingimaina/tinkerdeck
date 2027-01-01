//! Ask Hakiri once for the common security exploits and developer mistakes of a workspace's stack
//! (R12).
//!
//! This is the same stack probe as the starting rules, so a workspace is described only once per
//! call. The starting step runs first when it is needed; the stack step runs only if the starting
//! step was not needed or saved its rules. The answer goes through the same rule validator as a
//! typed rule, colliding ids are left out, and at most [`MAX_STACK_RULES`] rules are added within
//! the per-workspace cap. The done mark is saved in the same commit as the rules, never on a
//! failed, stopped, invalid or empty answer.

use super::areas::area_guide;
use super::range;
use super::rules::MAX_RULES_PER_LEVEL;
use super::starter::{self, Probe, StackProbe, StarterResult};
use super::store::{self, RuleStore, MAX_STACK_RULES};
use super::{ask, Answer};
use crate::features::hakiri::sidecar::Spawner;
use std::collections::BTreeMap;
use std::path::Path;

/// What the stack step tells the user when the workspace already holds its full rule set.
pub const NO_ROOM_MESSAGE: &str =
    "This workspace is at 40 rules, so security rules will be written once one is deleted.";

/// The fixed instruction for the stack step. `{limit}` is replaced by the number of rules that fit.
pub const STACK_SYSTEM_PROMPT: &str = concat!(
    "You list the most common security exploits and developer \
mistakes for a project's stack: both problems particular to each language and problems common to \
all programming, for every stack present in the file list and extension counts. Reply with JSON \
only, no other text, in exactly this shape: {\"rules\":[{\"id\":\"<short-kebab-id>\",\
\"text\":\"<the rule in plain words>\",\"severity\":\"high|medium|low\",\
\"check\":\"<how a reviewer judges it from changed lines>\",\
\"area\":\"security|health|efficiency\"}]}. ",
    area_guide!(),
    " Write at most {limit} rules."
);

/// Whether the first open after the starting rules still needs the stack step.
pub fn needed(store: &RuleStore, workspace_id: &str) -> bool {
    store.problem().is_none() && !store.stack_done(workspace_id)
}

fn system_prompt(limit: usize) -> String {
    STACK_SYSTEM_PROMPT.replace("{limit}", &limit.to_string())
}

/// One bounded line of source-extension counts over the scanned names, so a second stack is not
/// lost behind the name cap of the description.
fn extension_line(files: &[String]) -> String {
    let mut counts: BTreeMap<String, usize> = BTreeMap::new();
    for name in files {
        let file = name.rsplit(['/', '\\']).next().unwrap_or(name);
        if !range::is_code_name(name) || range::is_manifest(file) {
            continue;
        }
        if let Some((_, ext)) = file.rsplit_once('.') {
            *counts.entry(ext.to_ascii_lowercase()).or_insert(0) += 1;
        }
    }
    let mut pairs: Vec<(String, usize)> = counts.into_iter().collect();
    pairs.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    let parts: Vec<String> = pairs
        .into_iter()
        .map(|(ext, count)| format!("{ext}={count}"))
        .collect();
    let body = if parts.is_empty() {
        "none".to_string()
    } else {
        parts.join(" ")
    };
    format!("Source extension counts: {body}")
}

fn prompt_input(ready: &StackProbe) -> String {
    format!("{}\n{}\n", ready.description, extension_line(&ready.files))
}

fn save_answer(
    dir: &Path,
    workspace_id: &str,
    generated: Vec<super::rules::Rule>,
) -> StarterResult {
    let _guard = store::lock();
    let mut store = RuleStore::load(dir);
    let room = MAX_RULES_PER_LEVEL.saturating_sub(store.workspace_rules(workspace_id).len());
    if room == 0 {
        return StarterResult::of("skipped", Some(NO_ROOM_MESSAGE.into()), Vec::new());
    }
    match store.add_stack_rules(workspace_id, generated) {
        Ok(count) => {
            let mut result = StarterResult::of(
                "generated",
                None,
                store.workspace_rules(workspace_id).to_vec(),
            );
            result.saved = count > 0;
            result
        }
        Err(e) => StarterResult::of("failed", Some(e), Vec::new()),
    }
}

fn stack_step(
    dir: &Path,
    workspace_id: &str,
    ready: &StackProbe,
    request_id: &str,
    tool: Option<&str>,
    model: Option<&str>,
    spawner: &Spawner,
) -> StarterResult {
    let room = {
        let _guard = store::lock();
        let store = RuleStore::load(dir);
        MAX_RULES_PER_LEVEL.saturating_sub(store.workspace_rules(workspace_id).len())
    };
    if room == 0 {
        return StarterResult::of("skipped", Some(NO_ROOM_MESSAGE.into()), Vec::new());
    }
    let limit = room.min(MAX_STACK_RULES);
    match ask(
        request_id,
        spawner,
        &system_prompt(limit),
        &prompt_input(ready),
        tool,
        model,
    ) {
        Ok(Answer::Text(text)) => match starter::parse_starter(&text) {
            Ok(rules) => save_answer(dir, workspace_id, rules),
            Err(e) => StarterResult::of("failed", Some(e), Vec::new()),
        },
        Ok(Answer::NotReady(message)) => StarterResult::of("notReady", Some(message), Vec::new()),
        Ok(Answer::Cancelled) => StarterResult::of(
            "cancelled",
            Some("Writing security rules was cancelled.".into()),
            Vec::new(),
        ),
        Err(e) => StarterResult::of("failed", Some(e), Vec::new()),
    }
}

/// Run both once-only rule-writing steps for a workspace, in order. The caller holds the one
/// quality gate. The store is read before and after each Hakiri call, never during one, so edits
/// the user makes meanwhile are kept.
pub fn generate(
    dir: &Path,
    workspace_id: &str,
    root: &Path,
    request_id: &str,
    tool: Option<&str>,
    model: Option<&str>,
    spawner: &Spawner,
) -> StarterResult {
    let (starter_needed, stack_needed, room) = {
        let _guard = store::lock();
        let store = RuleStore::load(dir);
        (
            starter::needed(&store, workspace_id),
            needed(&store, workspace_id),
            MAX_RULES_PER_LEVEL.saturating_sub(store.workspace_rules(workspace_id).len()),
        )
    };
    if !starter_needed && !stack_needed {
        return StarterResult::of("notNeeded", None, Vec::new());
    }
    if !starter_needed && room == 0 {
        return StarterResult::of("skipped", Some(NO_ROOM_MESSAGE.into()), Vec::new());
    }
    let ready = match starter::probe(root) {
        Probe::Ready(ready) => ready,
        Probe::NotGit => {
            return StarterResult::of("skipped", Some(starter::NOT_GIT.into()), Vec::new())
        }
        Probe::NoCode => {
            let message = if starter_needed {
                starter::NO_STARTER_STACK
            } else {
                starter::NO_SECURITY_STACK
            };
            return StarterResult::of("skipped", Some(message.into()), Vec::new());
        }
        Probe::Failed(e) => return StarterResult::of("failed", Some(e), Vec::new()),
    };

    let mut starter_written = false;
    let mut starter_rules = Vec::new();
    let mut starter_message = None;
    if starter_needed {
        let first = starter::generate_from_probe(
            dir,
            workspace_id,
            &ready,
            request_id,
            tool,
            model,
            spawner,
        );
        if first.status != "generated" {
            return first;
        }
        starter_written = true;
        starter_rules = first.rules;
        starter_message = first.message;
    }
    if !stack_needed {
        return StarterResult {
            status: "generated".into(),
            message: starter_message,
            rules: starter_rules,
            saved: starter_written,
        };
    }

    let mut result = stack_step(dir, workspace_id, &ready, request_id, tool, model, spawner);
    if starter_written {
        result.saved = true;
        if result.status != "generated" {
            let reason = result
                .message
                .take()
                .unwrap_or_else(|| "Security rules were not written.".into());
            result.message = Some(format!(
                "Starting rules were written, but security rules were not. {reason}"
            ));
            result.rules = starter_rules;
        }
    }
    result
}
