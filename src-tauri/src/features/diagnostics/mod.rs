//! First-cut editor diagnostics: the analyzer output contract and the run bounds.
//!
//! The window asks about one saved file at a time. Only positioned error diagnostics for that
//! file are returned; a missing SDK, a warning, a project-level failure without a location or a
//! timeout is dropped silently by the runner and parser.

pub mod analyze;
pub mod commands;
pub mod parse;

use serde::Serialize;
use std::path::Path;
use std::time::Duration;

/// The longest an analyzer run may take before its process tree is killed (A1).
pub const ANALYZER_TIMEOUT: Duration = Duration::from_secs(30);

/// The most bytes captured from each of an analyzer's two output streams (A1).
pub const MAX_OUTPUT_BYTES: usize = 256 * 1024;

/// The most diagnostics returned for one run (A1).
pub const MAX_DIAGNOSTICS: usize = 500;

/// How many ancestor folders are checked for a C# project before giving up (A4).
pub const MAX_PROJECT_DEPTH: usize = 32;

/// The most analyzer processes allowed to run at the same time across the whole app (USR-003).
pub const MAX_CONCURRENT_ANALYZERS: usize = 2;

/// One positioned error in the open file, with one-based line and column numbers (camelCase to the
/// window).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalyzerDiagnostic {
    pub line: u32,
    pub column: u32,
    pub end_column: u32,
    pub message: String,
    pub severity: String,
    pub source: String,
}

/// The SDK analyzer used for a language, chosen from the file extension.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AnalyzerKind {
    Tsc,
    Dart,
    Dotnet,
}

impl AnalyzerKind {
    /// The analyzer for a saved file path, from its extension alone (project context is checked
    /// separately for C#).
    pub fn for_path(path: &Path) -> Option<Self> {
        let ext = path.extension()?.to_str()?.to_ascii_lowercase();
        match ext.as_str() {
            "js" | "jsx" | "mjs" | "cjs" | "ts" | "tsx" | "mts" | "cts" => Some(Self::Tsc),
            "dart" => Some(Self::Dart),
            "cs" => Some(Self::Dotnet),
            _ => None,
        }
    }

    /// The bare command looked up on PATH.
    pub fn program(self) -> &'static str {
        match self {
            Self::Tsc => "tsc",
            Self::Dart => "dart",
            Self::Dotnet => "dotnet",
        }
    }

    /// The value reported in [`AnalyzerDiagnostic::source`].
    pub fn source(self) -> &'static str {
        match self {
            Self::Tsc => "tsc",
            Self::Dart => "dart",
            Self::Dotnet => "dotnet",
        }
    }
}
