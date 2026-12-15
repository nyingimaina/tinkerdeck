//! Decide from Hakiri's `hello` and `setup` replies whether a request may be sent.
//!
//! `setup.ready` describes the tool Hakiri would pick on its own. A developer who chose a tool is
//! asking about that one, so its own entry decides.

use crate::features::hakiri::version;
use serde_json::Value;

/// Why a request was not sent, in words for the window.
pub struct Blocker {
    pub message: String,
    pub next_steps: Option<String>,
}

/// The tool a request is for. A model saved without a tool still names opencode by its prefix.
pub fn effective_tool(tool: Option<&str>, model: Option<&str>) -> Option<String> {
    if let Some(tool) = tool.map(str::trim).filter(|id| !id.is_empty()) {
        return Some(tool.to_string());
    }
    let model = model.map(str::trim)?;
    (model.starts_with("opencode/") || model.starts_with("opencode-go/"))
        .then(|| "opencode".to_string())
}

pub fn blocker(setup: &Value, hello: &Value, tool: Option<&str>) -> Option<Blocker> {
    let chosen = tool.and_then(|id| {
        setup
            .get("tools")?
            .as_array()?
            .iter()
            .find(|entry| entry.get("id").and_then(Value::as_str) == Some(id))
    });

    let (mut message, next_steps) = match chosen {
        Some(entry) => {
            if flag(entry, "ready") {
                return None;
            }
            let title = text(entry, "title").unwrap_or_else(|| "The chosen tool".to_string());
            let message = if flag(entry, "found") {
                format!("{title} needs setup before Hakiri can use it.")
            } else {
                format!("{title} was not found by Hakiri.")
            };
            (message, steps(entry))
        }
        None => {
            if flag(setup, "ready") {
                return None;
            }
            let message = [
                "summary",
                "message",
                "details",
                "detail",
                "reason",
                "readiness",
            ]
            .iter()
            .find_map(|name| text(setup, name))
            .unwrap_or_else(|| "Hakiri is not ready.".to_string());
            (message, steps(setup))
        }
    };

    let reported = hello.get("hakiriVersion").and_then(Value::as_str);
    let version = version::assess(reported);
    if let (true, Some(found)) = (version.outdated, version.version) {
        message.push_str(&format!(
            " This is Hakiri {found}: install {} or newer, which can start tools that winget installed.",
            version::MIN_VERSION
        ));
    }

    Some(Blocker {
        message,
        next_steps,
    })
}

fn flag(value: &Value, name: &str) -> bool {
    value.get(name).and_then(Value::as_bool).unwrap_or(false)
}

fn text(value: &Value, name: &str) -> Option<String> {
    let found = value.get(name)?.as_str()?.trim();
    (!found.is_empty()).then(|| found.to_string())
}

fn steps(value: &Value) -> Option<String> {
    let lines: Vec<String> = value
        .get("nextSteps")?
        .as_array()?
        .iter()
        .filter_map(step)
        .collect();
    (!lines.is_empty()).then(|| lines.join("\n"))
}

fn step(value: &Value) -> Option<String> {
    if let Some(line) = value.as_str() {
        return Some(line.to_string());
    }
    let mut line = text(value, "title")?;
    match text(value, "description") {
        Some(description) => line.push_str(&format!(": {description}")),
        None => line.push('.'),
    }
    if let Some(command) = text(value, "command") {
        line.push_str(&format!(" Run: {command}"));
    }
    if let Some(url) = text(value, "url") {
        line.push_str(&format!(" ({url})"));
    }
    Some(line)
}
