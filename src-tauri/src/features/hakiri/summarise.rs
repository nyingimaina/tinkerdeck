//! Write the commit message of a change too big for one request (A2): split it into batches, screen
//! them all for secrets, summarise each, then make one final call from the summaries.

use super::generate::{request, Dialogue, Suggestion};
use super::parts::{self, Part, Paths};
use super::{diff, prompt, session, sidecar, take_chars};
use std::ops::ControlFlow;

/// Room each summary leaves for its "Part N of M" line.
const PART_HEADING_CHARS: usize = 40;

/// What every request of one commit message shares.
pub(crate) struct Writer<'a> {
    pub request_id: &'a str,
    pub repo_name: &'a str,
    pub tool: Option<&'a str>,
    pub model: Option<&'a str>,
    pub spawner: &'a sidecar::Spawner,
}

impl Writer<'_> {
    /// The characters left for the body of a prompt once `compose` has wrapped it.
    fn room(&self, compose: fn(&str, &str) -> String) -> usize {
        diff::MAX_DIFF_CHARS.saturating_sub(compose("", self.repo_name).chars().count())
    }

    fn ask(&self, composed: &str, system: &str) -> Result<Dialogue, String> {
        request(
            self.request_id,
            self.spawner,
            composed,
            system,
            self.tool,
            self.model,
        )
    }

    /// Ask for the commit message itself and say how that ended.
    pub(crate) fn message(&self, composed: &str) -> Suggestion {
        match self.ask(composed, prompt::SYSTEM_PROMPT) {
            Ok(Dialogue::Text(text)) if text.is_empty() => {
                Suggestion::failed("Hakiri did not return a commit message.")
            }
            Ok(Dialogue::Text(text)) => Suggestion::ready(text),
            Ok(Dialogue::NotReady {
                message,
                next_steps,
            }) => Suggestion::not_ready(message, next_steps),
            Ok(Dialogue::Cancelled) => Suggestion::cancelled(),
            Err(e) => Suggestion::failed(e),
        }
    }

    /// The message for `files`, whose diff does not fit one request. Nothing is sent until every
    /// batch has been screened; `progress` hears the batches done and their total.
    pub(crate) fn in_batches(
        &self,
        snapshot: &diff::Snapshot,
        files: &[String],
        accept_secrets: bool,
        progress: &dyn Fn(usize, usize),
    ) -> Suggestion {
        let walk = |paths: &[String], sink: &mut dyn FnMut(Part) -> ControlFlow<()>| {
            parts::for_each_part(
                paths,
                &|group| diff::collect_diff_from(snapshot, group),
                sink,
            )
        };
        // The cap is on the whole prompt, so the code gets what the longer wrapper leaves.
        let budget = self
            .room(prompt::compose)
            .min(self.room(prompt::compose_batch));
        let mut plan = match parts::plan(&walk, files, budget, self.request_id) {
            Ok(Some(plan)) => plan,
            Ok(None) => return Suggestion::cancelled(),
            Err(e) => return Suggestion::failed(e),
        };
        if !plan.secrets.is_empty() && !accept_secrets {
            return Suggestion::needs_confirmation(plan.secrets);
        }
        let batches = std::mem::take(&mut plan.batches);
        let total = batches.len();
        if total == 0 {
            return Suggestion::no_changes("There is nothing to describe in the selected files.");
        }

        progress(0, total);
        if total == 1 {
            let outcome = match plan.text_of(&walk, &batches[0]) {
                Ok(text) => self.message(&prompt::compose(&text, self.repo_name)),
                Err(e) => Suggestion::failed(e),
            };
            progress(1, 1);
            return noted(outcome, false, &plan.cut);
        }

        let room = self.room(prompt::compose_final);
        let share = (room / total).saturating_sub(PART_HEADING_CHARS);
        let mut summaries = String::new();
        let mut missed = false;
        let mut failure = String::new();
        for (index, paths) in batches.iter().enumerate() {
            if session::global().is_cancel_pending(self.request_id) {
                return Suggestion::cancelled();
            }
            let answer = plan.text_of(&walk, paths).and_then(|text| {
                self.ask(
                    &prompt::compose_batch(&text, self.repo_name),
                    prompt::SUMMARY_SYSTEM_PROMPT,
                )
            });
            match answer {
                Ok(Dialogue::Text(mut summary)) if !summary.is_empty() => {
                    take_chars(&mut summary, share);
                    let part = index + 1;
                    summaries.push_str(&format!("Part {part} of {total}:\n{summary}\n\n"));
                }
                Ok(Dialogue::Text(_)) => {
                    missed = true;
                    failure = "Hakiri returned an empty summary.".into();
                }
                Ok(Dialogue::NotReady {
                    message,
                    next_steps,
                }) => return Suggestion::not_ready(message, next_steps),
                Ok(Dialogue::Cancelled) => return Suggestion::cancelled(),
                Err(e) => {
                    missed = true;
                    failure = e;
                }
            }
            progress(index + 1, total);
        }
        if summaries.is_empty() {
            return Suggestion::failed(format!(
                "No part of the change could be summarised. {failure}"
            ));
        }
        // With thousands of parts the headings alone could pass the cap.
        take_chars(&mut summaries, room);
        let outcome = self.message(&prompt::compose_final(&summaries, self.repo_name));
        noted(outcome, missed, &plan.cut)
    }
}

/// Tell the developer what a ready message did not see.
fn noted(mut outcome: Suggestion, missed: bool, cut: &Paths) -> Suggestion {
    if outcome.status != "ready" {
        return outcome;
    }
    let mut notes = Vec::new();
    if missed {
        notes.push("This message may miss part of the change.".to_string());
    }
    if !cut.list.is_empty() {
        notes.push(format!("Only partly seen: {}.", parts::named(&cut.list)));
    }
    outcome.note = (!notes.is_empty()).then(|| notes.join(" "));
    outcome
}
