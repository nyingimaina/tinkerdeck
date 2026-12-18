//! Pure parsing of tsc, dotnet build and dart analyze output into positioned error diagnostics.
//!
//! Only error lines with a `file(line,col)` or `file:line:col` location (and dart's bullet
//! location) that belong to the requested file are kept (A3, R4). Warnings, summaries and
//! project-level failures are dropped: the first cut only understands document positions.

use super::{AnalyzerDiagnostic, MAX_DIAGNOSTICS};
use regex::Regex;
use std::path::{Component, Path, PathBuf};

struct Patterns {
    paren: Option<Regex>,
    dash: Option<Regex>,
    colon: Option<Regex>,
    dart_dash: Option<Regex>,
}

impl Patterns {
    fn new() -> Self {
        Self {
            paren: Regex::new(
                r"(?i)^(.+?)\((\d+),(\d+)\):\s*(error|warning|info|hint)(?:\s+[a-z]+\d+)?:\s*(.+)$",
            )
            .ok(),
            dash: Regex::new(
                r"(?i)^(.+?):(\d+):(\d+)\s*-\s*(error|warning|info|hint)(?:\s+[a-z]+\d+)?:\s*(.+)$",
            )
            .ok(),
            colon: Regex::new(
                r"(?i)^(.+?):(\d+):(\d+):\s*(error|warning|info|hint)(?:\s+[a-z]+\d+)?:\s*(.+)$",
            )
            .ok(),
            dart_dash: Regex::new(
                r"(?i)^(error|warning|info|hint)\s+-\s+(.+?):(\d+):(\d+)\s+-\s+(.+?)(?:\s+-\s+([a-z_][a-z0-9_]*))?$",
            )
            .ok(),
        }
    }
}

struct RawDiagnostic {
    file: String,
    line: u32,
    column: u32,
    severity: String,
    message: String,
}

/// Extract up to [`MAX_DIAGNOSTICS`] error diagnostics for `requested` from `text`.
///
/// Relative paths in the output are resolved against `cwd` (the analyzer's working folder) before
/// comparing them with `requested`. Output without a parsable location is ignored.
pub fn parse_output(
    text: &str,
    requested: &Path,
    cwd: &Path,
    source: &str,
) -> Vec<AnalyzerDiagnostic> {
    let patterns = Patterns::new();
    let mut out = Vec::new();
    for line in text.lines() {
        if out.len() >= MAX_DIAGNOSTICS {
            break;
        }
        let Some(raw) = parse_line(line, &patterns) else {
            continue;
        };
        if !raw.severity.eq_ignore_ascii_case("error") {
            continue;
        }
        let resolved = resolve_path(&raw.file, cwd);
        if !same_path(&resolved, requested) {
            continue;
        }
        let column = raw.column.max(1);
        out.push(AnalyzerDiagnostic {
            line: raw.line.max(1),
            column,
            end_column: column.saturating_add(1),
            message: raw.message.trim().to_string(),
            severity: "error".to_string(),
            source: source.to_string(),
        });
    }
    out
}

fn parse_line(line: &str, patterns: &Patterns) -> Option<RawDiagnostic> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(raw) = parse_dart_bullet(trimmed) {
        return Some(raw);
    }
    if let Some(raw) = parse_dart_dash(trimmed, patterns) {
        return Some(raw);
    }
    let captures = patterns
        .paren
        .as_ref()
        .and_then(|re| re.captures(trimmed))
        .or_else(|| patterns.dash.as_ref().and_then(|re| re.captures(trimmed)))
        .or_else(|| patterns.colon.as_ref().and_then(|re| re.captures(trimmed)))?;
    Some(RawDiagnostic {
        file: clean_file(captures.get(1)?.as_str()),
        line: captures.get(2)?.as_str().parse().ok()?,
        column: captures.get(3)?.as_str().parse().ok()?,
        severity: captures.get(4)?.as_str().to_string(),
        message: strip_project_suffix(captures.get(5)?.as_str()),
    })
}

fn parse_dart_bullet(line: &str) -> Option<RawDiagnostic> {
    if !line.contains('\u{2022}') {
        return None;
    }
    let mut parts = line.split('\u{2022}').map(str::trim);
    let severity = parts.next()?;
    let message = parts.next()?;
    let location = parts.next()?;
    if !matches!(
        severity.to_ascii_lowercase().as_str(),
        "error" | "warning" | "info" | "hint"
    ) {
        return None;
    }
    let (file, line_no, column) = split_location(location)?;
    Some(RawDiagnostic {
        file: clean_file(&file),
        line: line_no,
        column,
        severity: severity.to_string(),
        message: message.to_string(),
    })
}

/// Plain `dart analyze` output: `  error - path/file.dart:line:col - message - code`.
fn parse_dart_dash(line: &str, patterns: &Patterns) -> Option<RawDiagnostic> {
    let captures = patterns.dart_dash.as_ref()?.captures(line)?;
    Some(RawDiagnostic {
        file: clean_file(captures.get(2)?.as_str()),
        line: captures.get(3)?.as_str().parse().ok()?,
        column: captures.get(4)?.as_str().parse().ok()?,
        severity: captures.get(1)?.as_str().to_string(),
        message: captures.get(5)?.as_str().trim().to_string(),
    })
}

fn split_location(location: &str) -> Option<(String, u32, u32)> {
    let (rest, column) = location.rsplit_once(':')?;
    let (file, line) = rest.rsplit_once(':')?;
    Some((
        file.to_string(),
        line.trim().parse().ok()?,
        column.trim().parse().ok()?,
    ))
}

fn clean_file(raw: &str) -> String {
    raw.trim().trim_matches('"').to_string()
}

/// MSBuild appends the owning project in brackets; it is not part of the message.
fn strip_project_suffix(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some(start) = trimmed.rfind(" [") {
        if trimmed.ends_with(']') {
            return trimmed[..start].trim().to_string();
        }
    }
    trimmed.to_string()
}

fn resolve_path(file: &str, cwd: &Path) -> PathBuf {
    let path = Path::new(file);
    if path.is_absolute() {
        path.to_path_buf()
    } else {
        cwd.join(path)
    }
}

/// True when both paths name the same file, ignoring case, slash direction and `..` segments.
pub fn same_path(a: &Path, b: &Path) -> bool {
    comparable(a) == comparable(b)
}

fn comparable(path: &Path) -> String {
    let resolved = std::fs::canonicalize(path).unwrap_or_else(|_| lexical(path));
    let text = resolved.to_string_lossy();
    let text = text.strip_prefix("\\\\?\\").unwrap_or(&text);
    text.replace('/', "\\").to_ascii_lowercase()
}

fn lexical(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}
