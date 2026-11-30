//! Conservative, bounded screening for likely secrets before anything leaves the machine (A1).
//!
//! A match does not block by itself: it is reported to the caller so the developer can choose to
//! send anyway or cancel. Only the already-selected paths and the already-bounded diff are scanned,
//! so the scan does no extra file reading, network access or traversal.

/// Names that strongly suggest a file holds credentials.
const RISKY_NAMES: [&str; 7] = [
    ".env",
    ".envrc",
    ".npmrc",
    ".pypirc",
    ".netrc",
    "id_rsa",
    "id_ed25519",
];

const RISKY_SUFFIXES: [&str; 6] = [".pem", ".key", ".pfx", ".p12", ".keystore", ".ppk"];

/// Token prefixes that almost always introduce a credential.
const RISKY_PREFIXES: [&str; 13] = [
    "ghp_",
    "gho_",
    "ghu_",
    "ghs_",
    "ghr_",
    "github_pat_",
    "sk-",
    "xoxb-",
    "xoxp-",
    "xoxa-",
    "xoxr-",
    "xoxs-",
    "akia",
];

/// Header and key-assignment markers that suggest a private key or a raw secret.
const RISKY_MARKERS: [&str; 8] = [
    "-----begin",
    "private key-----",
    "aws_secret_access_key",
    "api_key",
    "apikey",
    "secret_key",
    "client_secret",
    "password=",
];

/// Every selected path or diff file range that looks like it contains a secret, in order and
/// without duplicates.
pub fn scan(paths: &[String], diff: &str) -> Vec<String> {
    let mut hits: Vec<String> = Vec::new();
    // The diff builder already refuses selections larger than its own path cap, so every path here
    // is bounded and worth checking; skipping the tail would let a later `.env` or key slip through.
    for path in paths {
        if risky_name(path) {
            push_unique(&mut hits, path.clone());
        }
    }

    // The diff is already bounded by the builder (in characters), so scanning all of it is bounded
    // too. Counting bytes here previously stopped early on multi-byte content and missed later
    // lines; iterating the bounded text by lines covers everything the prompt will carry.
    let mut current: Option<String> = None;
    for line in diff.lines() {
        if let Some(rest) = line.strip_prefix("diff --git ") {
            current = parse_b_path(rest);
            continue;
        }
        if risky_line(line) {
            let name = current.clone().unwrap_or_else(|| "<diff>".to_string());
            push_unique(&mut hits, name);
        }
    }
    hits
}

fn push_unique(hits: &mut Vec<String>, value: String) {
    if !hits.iter().any(|existing| existing == &value) {
        hits.push(value);
    }
}

fn risky_name(path: &str) -> bool {
    let base = path
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or(path)
        .to_ascii_lowercase();
    if RISKY_NAMES.contains(&base.as_str()) || base.starts_with(".env.") {
        return true;
    }
    if RISKY_SUFFIXES.iter().any(|suffix| base.ends_with(suffix)) {
        return true;
    }
    ["credential", "secret", "password"]
        .iter()
        .any(|needle| base.contains(needle))
}

fn risky_line(line: &str) -> bool {
    let lower = line.to_ascii_lowercase();
    if RISKY_MARKERS.iter().any(|marker| lower.contains(marker)) {
        return true;
    }
    RISKY_PREFIXES
        .iter()
        .any(|prefix| has_token_prefix(&lower, prefix))
}

/// True when `prefix` appears as a token: either at the start or after a non-alphanumeric byte, so
/// an ordinary word such as "risk-" is not mistaken for an `sk-` key.
fn has_token_prefix(line: &str, prefix: &str) -> bool {
    let bytes = line.as_bytes();
    let mut start = 0usize;
    while let Some(found) = line[start..].find(prefix) {
        let at = start + found;
        let before_ok = at == 0 || !bytes[at - 1].is_ascii_alphanumeric();
        if before_ok {
            return true;
        }
        start = at + 1;
    }
    false
}

fn parse_b_path(rest: &str) -> Option<String> {
    // `a/<path> b/<path>`; the b side is the path after the change.
    let idx = rest.find(" b/")?;
    let path = rest[idx + 3..].trim();
    if path.is_empty() {
        None
    } else {
        Some(path.to_string())
    }
}
