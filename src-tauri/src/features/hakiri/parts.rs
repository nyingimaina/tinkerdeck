//! Cut a large change into per-file parts using the existing diff builder, a few files at a time, so
//! a change of any size can be packed into batches without holding it all. [`plan`] is the pass both
//! quality checks and commit messages make before anything is sent.

use super::diff::Diff;
use super::{secrets, session, take_chars};
use crate::shared::batching::Packer;
use std::collections::HashSet;
use std::ops::ControlFlow;

/// Most file names one message lists, so a huge batch stays readable.
const MAX_NAMED_FILES: usize = 20;

/// Files handed to the diff builder at once. Every git run re-reads the whole index, so a few big
/// groups cost far less than many small ones; a group that does not fit is halved below.
pub const GROUP_FILES: usize = 500;
const HEADER: &str = "diff --git ";

/// The diff of one file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Part {
    /// The file, or every file of its group when its header names none of them.
    pub paths: Vec<String>,
    pub text: String,
    /// The builder's own limit cut this file, so only part of it is here.
    pub cut: bool,
}

/// Hand `sink` one [`Part`] per changed file of `paths`, in order. `build` is one of the diff
/// builders. A group that comes back cut is halved until every file is whole, or is alone and cut.
/// Stops as soon as `sink` breaks, and says so.
pub fn for_each_part(
    paths: &[String],
    build: &dyn Fn(&[String]) -> Result<Diff, String>,
    sink: &mut dyn FnMut(Part) -> ControlFlow<()>,
) -> Result<ControlFlow<()>, String> {
    for group in paths.chunks(GROUP_FILES) {
        if group_parts(group, build, sink)?.is_break() {
            return Ok(ControlFlow::Break(()));
        }
    }
    Ok(ControlFlow::Continue(()))
}

fn group_parts(
    group: &[String],
    build: &dyn Fn(&[String]) -> Result<Diff, String>,
    sink: &mut dyn FnMut(Part) -> ControlFlow<()>,
) -> Result<ControlFlow<()>, String> {
    let built = build(group)?;
    if built.truncated && group.len() > 1 {
        drop(built);
        let (first, second) = group.split_at(group.len() / 2);
        if group_parts(first, build, sink)?.is_break() {
            return Ok(ControlFlow::Break(()));
        }
        return group_parts(second, build, sink);
    }
    for block in blocks(&built.text) {
        let header = block.lines().next().unwrap_or_default();
        let named = group.iter().find(|path| {
            header
                .strip_suffix(path.as_str())
                .is_some_and(|rest| rest.ends_with(" b/"))
        });
        let part = Part {
            paths: named.map_or_else(|| group.to_vec(), |path| vec![path.clone()]),
            text: block.to_string(),
            cut: built.truncated,
        };
        if sink(part).is_break() {
            return Ok(ControlFlow::Break(()));
        }
    }
    Ok(ControlFlow::Continue(()))
}

/// The text split before every file header. A changed line always starts with `+`, `-` or a space,
/// so it can never pass for one.
fn blocks(text: &str) -> impl Iterator<Item = &str> {
    let mut rest = text;
    std::iter::from_fn(move || {
        if rest.is_empty() {
            return None;
        }
        let end = rest
            .match_indices('\n')
            .map(|(at, _)| at + 1)
            .find(|at| rest[*at..].starts_with(HEADER))
            .unwrap_or(rest.len());
        let (block, tail) = rest.split_at(end);
        rest = tail;
        Some(block)
    })
}

/// Walk the parts of the named files until the sink breaks, as [`for_each_part`] does.
pub type Walk<'a> = dyn Fn(&[String], &mut dyn FnMut(Part) -> ControlFlow<()>) -> Result<ControlFlow<()>, String>
    + 'a;

/// Paths in the order first seen, without repeats.
#[derive(Debug, Default)]
pub struct Paths {
    pub list: Vec<String>,
    seen: HashSet<String>,
}

impl Paths {
    pub fn extend<'a>(&mut self, paths: impl IntoIterator<Item = &'a String>) {
        for path in paths {
            if self.seen.insert(path.clone()) {
                self.list.push(path.clone());
            }
        }
    }
}

/// The paths for a sentence, with a count in place of a very long tail.
pub fn named(paths: &[String]) -> String {
    let mut out = paths[..paths.len().min(MAX_NAMED_FILES)].join(", ");
    if paths.len() > MAX_NAMED_FILES {
        out.push_str(&format!(" and {} more", paths.len() - MAX_NAMED_FILES));
    }
    out
}

/// What the first pass learned, before anything is sent.
#[derive(Debug, Default)]
pub struct Plan {
    /// The files of each batch.
    pub batches: Vec<Vec<String>>,
    /// Every file that looks like it holds a secret, across all batches.
    pub secrets: Vec<secrets::Hit>,
    /// Files too big to send whole.
    pub cut: Paths,
    /// The most characters of code one request holds.
    budget: usize,
    /// The text of the only batch, so a one-batch run reads the change once.
    only_text: Option<String>,
}

/// The text of one request and the files in it.
#[derive(Default)]
struct Batch {
    paths: Paths,
    text: String,
}

impl Plan {
    fn asked_about(&self, path: &str) -> bool {
        self.secrets.iter().any(|known| known.path == path)
    }

    fn close(&mut self, batch: Batch) {
        if batch.text.is_empty() {
            return;
        }
        for hit in secrets::scan(&batch.paths.list, &batch.text) {
            if !self.asked_about(&hit.path) {
                self.secrets.push(hit);
            }
        }
        self.only_text = self.batches.is_empty().then_some(batch.text);
        self.batches.push(batch.paths.list);
    }

    /// The text to send for one planned batch. More than one batch is read again here, cut to the
    /// budget in case its files grew, and refused if it now shows a secret nobody was asked about.
    pub fn text_of(&mut self, walk: &Walk<'_>, paths: &[String]) -> Result<String, String> {
        if let Some(text) = self.only_text.take() {
            return Ok(text);
        }
        let mut text = String::new();
        let mut used = 0;
        let (budget, cut) = (self.budget, &mut self.cut);
        // The sink never breaks, so the flow has nothing to say.
        let _ = walk(paths, &mut |mut part| {
            part.cut |= take_chars(&mut part.text, budget - used);
            used += part.text.chars().count();
            if part.cut {
                cut.extend(&part.paths);
            }
            text.push_str(&part.text);
            ControlFlow::Continue(())
        })?;
        if text.trim().is_empty() {
            return Err("The changes were gone when they were read again.".into());
        }
        if secrets::scan(paths, &text)
            .iter()
            .any(|hit| !self.asked_about(&hit.path))
        {
            return Err("A possible secret appeared while checking.".into());
        }
        Ok(text)
    }
}

/// Split `files` into batches of at most `budget` characters, holding one batch of text at a time,
/// and screen each for secrets. `None` when `request_id` was stopped.
pub fn plan(
    walk: &Walk<'_>,
    files: &[String],
    budget: usize,
    request_id: &str,
) -> Result<Option<Plan>, String> {
    let mut plan = Plan {
        budget,
        ..Plan::default()
    };
    let mut batch = Batch::default();
    let mut packer = Packer::new(budget);
    let flow = walk(files, &mut |mut part| {
        if session::global().is_cancel_pending(request_id) {
            return ControlFlow::Break(());
        }
        part.cut |= take_chars(&mut part.text, budget);
        if part.cut {
            plan.cut.extend(&part.paths);
        }
        if part.text.trim().is_empty() {
            return ControlFlow::Continue(());
        }
        if packer.starts_new(part.text.chars().count()) {
            plan.close(std::mem::take(&mut batch));
        }
        batch.paths.extend(&part.paths);
        batch.text.push_str(&part.text);
        ControlFlow::Continue(())
    })?;
    if flow.is_break() {
        return Ok(None);
    }
    plan.close(batch);
    Ok(Some(plan))
}
