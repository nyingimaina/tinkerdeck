//! The fixed commit-message prompt and reply cleanup (R5, R1).
//!
//! The instruction is a constant the developer cannot edit in this build. The composed prompt is
//! hard-capped at Hakiri's 200,000-character limit on a character boundary. The sidecar has no
//! response schema, so the proposed message is taken from free text after a light trim and a
//! single surrounding markdown fence is unwrapped.

use crate::features::hakiri::take_chars;

/// The fixed instruction sent as the `system` field. A constant, not a setting (R1).
pub const SYSTEM_PROMPT: &str = "You write clear git commit messages. Start with an imperative \
subject line of at most 72 characters, then an optional short body that explains what changed and \
why. Reply with the commit message only, with no surrounding quotes, commentary or markdown.";

/// Hakiri caps the prompt at 200,000 characters; never send more than that.
pub const MAX_PROMPT_CHARS: usize = 200_000;

const TRUNCATION_NOTE: &str = "\n\n[The diff was cut to fit the prompt size limit.]\n";

/// The instruction for one batch of a change too big to send at once.
pub const SUMMARY_SYSTEM_PROMPT: &str = "You summarise one part of a larger git change, so that a \
commit message can be written from all the parts later. Say in short plain lines what changed and \
why, naming the files. Reply with the summary only, with no commentary or markdown.";

/// Wrap the diff in the fixed ask prompt, capped at [`MAX_PROMPT_CHARS`] characters.
pub fn compose(diff: &str, repo_name: &str) -> String {
    frame(
        "Write a git commit message for the changes below",
        "Reply with the commit message only.",
        "DIFF",
        diff,
        repo_name,
    )
}

/// The request to summarise one batch of a large change.
pub fn compose_batch(diff: &str, repo_name: &str) -> String {
    frame(
        "Summarise the part of a change below",
        "Reply with the summary only.",
        "DIFF",
        diff,
        repo_name,
    )
}

/// The final request of a large change, written from the batch summaries only.
pub fn compose_final(summaries: &str, repo_name: &str) -> String {
    frame(
        "Write one git commit message for the whole change summarised part by part below",
        "Reply with the commit message only.",
        "SUMMARIES",
        summaries,
        repo_name,
    )
}

fn frame(task: &str, reply: &str, label: &str, body: &str, repo_name: &str) -> String {
    let mut prompt = String::from(task);
    let name = repo_name.trim();
    if !name.is_empty() {
        prompt.push_str(" in the repository \"");
        prompt.push_str(name);
        prompt.push('"');
    }
    prompt.push_str(&format!(".\n{reply}\n\n--- BEGIN {label} ---\n"));
    prompt.push_str(body);
    prompt.push_str(&format!("\n--- END {label} ---\n"));

    if take_chars(&mut prompt, MAX_PROMPT_CHARS) {
        let reserve = MAX_PROMPT_CHARS - TRUNCATION_NOTE.chars().count();
        take_chars(&mut prompt, reserve);
        prompt.push_str(TRUNCATION_NOTE);
    }
    prompt
}

/// Trim a free-text reply and unwrap one leading/trailing markdown fence.
pub fn clean_reply(reply: &str) -> String {
    let mut text = reply.trim();
    if text.starts_with("```") {
        if let Some(newline) = text.find('\n') {
            text = &text[newline + 1..];
        }
    }
    let trimmed = text.trim_end();
    if trimmed.ends_with("```") {
        if let Some(start) = trimmed.rfind("```") {
            text = &trimmed[..start];
        }
    }
    text.trim().to_string()
}
