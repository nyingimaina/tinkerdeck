//! Read the Hakiri version the app is actually running against (R6, A2).
//!
//! Hakiri 0.3.2's published sidecar contract reports `hakiriVersion` in the `hello` result, so the
//! probe is one short `hello`/`shutdown` dialogue with the resolved executable. The answer is
//! compared numerically with 0.3.2; anything older is flagged, anything equal or newer is not. A
//! missing or unreadable version is reported as unknown rather than guessed, and the result is
//! cached per resolved executable so a screen or status read never probes on every render or poll.

use crate::features::hakiri::session::Registry;
use crate::features::hakiri::sidecar::{Sidecar, Spawner};
use parking_lot::Mutex;
use serde::Serialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

/// The Hakiri release this app is built and verified against.
pub const MIN_VERSION: &str = "0.3.2";

/// What the app could learn about the resolved Hakiri's version (R6, A2).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HakiriVersion {
    /// The version Hakiri reported, or `None` when it could not be read.
    pub version: Option<String>,
    /// True only when a version was read and it is older than [`MIN_VERSION`].
    pub outdated: bool,
    /// A plain-language note when the version is older or could not be read; never a guess.
    pub message: Option<String>,
}

impl HakiriVersion {
    /// The result when Hakiri could not answer at all.
    fn unread(message: impl Into<String>) -> HakiriVersion {
        HakiriVersion {
            version: None,
            outdated: false,
            message: Some(message.into()),
        }
    }
}

/// Compare a reported version with [`MIN_VERSION`] and explain the outcome.
pub fn assess(reported: Option<&str>) -> HakiriVersion {
    let Some(text) = reported.map(str::trim).filter(|text| !text.is_empty()) else {
        return HakiriVersion::unread(format!(
            "Hakiri did not report its version, so the app cannot confirm it is {MIN_VERSION} or newer."
        ));
    };
    let Some(version) = parse(text) else {
        return HakiriVersion {
            version: Some(text.to_string()),
            outdated: false,
            message: Some(format!(
                "Hakiri reported version \"{text}\", which this app could not compare to {MIN_VERSION}."
            )),
        };
    };
    let minimum = parse(MIN_VERSION).unwrap_or((0, 3, 2));
    let outdated = version < minimum;
    HakiriVersion {
        version: Some(text.to_string()),
        outdated,
        message: outdated.then(|| {
            format!(
                "Hakiri {text} is older than the required {MIN_VERSION}. Install Hakiri {MIN_VERSION} or newer."
            )
        }),
    }
}

/// The leading `major.minor.patch` numbers of a version string, ignoring a `v` prefix and any
/// pre-release suffix. `None` when there is no usable number to compare.
fn parse(text: &str) -> Option<(u64, u64, u64)> {
    let text = text.trim();
    let text = text
        .strip_prefix('v')
        .or_else(|| text.strip_prefix('V'))
        .unwrap_or(text);
    let numeric: String = text
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == '.')
        .collect();
    let numeric = numeric.trim_end_matches('.');
    if numeric.is_empty() {
        return None;
    }
    let mut parts = numeric.split('.');
    let major: u64 = parts.next()?.parse().ok()?;
    let minor: u64 = match parts.next() {
        Some(part) => part.parse().ok()?,
        None => 0,
    };
    let patch: u64 = match parts.next() {
        Some(part) => part.parse().ok()?,
        None => 0,
    };
    Some((major, minor, patch))
}

/// Probe one executable with a single `hello`/`shutdown` dialogue.
pub fn probe(spawner: &Spawner) -> HakiriVersion {
    const REQUEST_ID: &str = "hakiri-version";
    let registry = Registry::new();
    let session = match registry.begin(REQUEST_ID) {
        Ok(session) => session,
        Err(e) => return HakiriVersion::unread(format!("Hakiri's version could not be read: {e}")),
    };
    let read = read_version(spawner, &session);
    registry.finish(REQUEST_ID);
    match read {
        Ok(reported) => assess(reported.as_deref()),
        Err(e) => HakiriVersion::unread(format!("Hakiri's version could not be read: {e}")),
    }
}

fn read_version(
    spawner: &Spawner,
    session: &Arc<super::session::Session>,
) -> Result<Option<String>, String> {
    let mut sidecar = Sidecar::start(spawner, Arc::clone(session))?;
    let hello = sidecar.call("hello", json!({}))?;
    let version = hello
        .get("hakiriVersion")
        .and_then(Value::as_str)
        .map(str::to_string);
    sidecar.shutdown();
    Ok(version)
}

/// Probe the resolved executable, reusing the last answer while it is the same executable.
pub fn probe_cached(executable: &Path) -> HakiriVersion {
    probe_cached_with(executable, &Spawner::hakiri(executable))
}

/// The cacheable probe with the sidecar command injected, so a scripted stub can be used in tests.
///
/// The cache holds one entry, keyed by the resolved executable path, so it is bounded and a changed
/// saved location is probed afresh. A failed probe is not cached, so a transient start failure can
/// be retried on the next status read.
pub fn probe_cached_with(key: &Path, spawner: &Spawner) -> HakiriVersion {
    let mut cache = cache().lock();
    if let Some((cached_key, version)) = cache.as_ref() {
        if cached_key == key {
            return version.clone();
        }
    }
    let probed = probe(spawner);
    if probed.version.is_some() {
        *cache = Some((key.to_path_buf(), probed.clone()));
    }
    probed
}

fn cache() -> &'static Mutex<Option<(PathBuf, HakiriVersion)>> {
    static CACHE: OnceLock<Mutex<Option<(PathBuf, HakiriVersion)>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}
