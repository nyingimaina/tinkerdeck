//! Conservative, bounded screening for likely secrets before anything leaves the machine (A1).
//!
//! A match does not block by itself: it is reported to the caller so the developer can choose to
//! send anyway or cancel. Only the already-selected paths and the already-bounded diff are scanned,
//! so the scan does no extra file reading, network access or traversal.

/// A category of likely secret, named in the warning without ever repeating the value (R7).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SecretKind {
    /// An environment file such as `.env` or `.env.local`.
    EnvironmentFile,
    /// A credentials file such as `.npmrc`, `.netrc` or a name mentioning credentials.
    CredentialsFile,
    /// A private key file or an inline PEM private-key header.
    PrivateKey,
    /// An API key or GitHub-style personal access token.
    ApiKey,
    /// A cloud secret key such as `aws_secret_access_key`.
    SecretKey,
    /// A raw password assignment.
    Password,
    /// A chat/cloud access token.
    AccessToken,
}

impl SecretKind {
    /// A short, fixed description safe to show: it never contains any of the matched text.
    pub fn label(self) -> &'static str {
        match self {
            SecretKind::EnvironmentFile => "environment file",
            SecretKind::CredentialsFile => "credentials file",
            SecretKind::PrivateKey => "private key",
            SecretKind::ApiKey => "API key",
            SecretKind::SecretKey => "secret key",
            SecretKind::Password => "password",
            SecretKind::AccessToken => "access token",
        }
    }
}

/// One selected path (or diff file) that looks like it holds a secret, with every kind found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hit {
    /// The affected file, exactly as it was selected or as the diff named it.
    pub path: String,
    /// The kinds of likely secret seen, in order and without duplicates.
    pub kinds: Vec<SecretKind>,
}

/// Names that strongly suggest a file holds an environment or credential file.
const ENV_NAMES: [&str; 2] = [".env", ".envrc"];
const CREDENTIAL_NAMES: [&str; 3] = [".npmrc", ".pypirc", ".netrc"];
const KEY_NAMES: [&str; 2] = ["id_rsa", "id_ed25519"];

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

/// Every selected path or diff file range that looks like it contains a secret, in order and
/// without duplicates, each naming the kind(s) found (R7).
pub fn scan(paths: &[String], diff: &str) -> Vec<Hit> {
    let mut hits: Vec<Hit> = Vec::new();
    // The diff builder already refuses selections larger than its own path cap, so every path here
    // is bounded and worth checking; skipping the tail would let a later `.env` or key slip through.
    for path in paths {
        if let Some(kind) = risky_name(path) {
            push_hit(&mut hits, path.clone(), kind);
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
        if let Some(kind) = risky_line(line) {
            let name = current.clone().unwrap_or_else(|| "<diff>".to_string());
            push_hit(&mut hits, name, kind);
        }
    }
    hits
}

fn push_hit(hits: &mut Vec<Hit>, path: String, kind: SecretKind) {
    if let Some(existing) = hits.iter_mut().find(|hit| hit.path == path) {
        if !existing.kinds.contains(&kind) {
            existing.kinds.push(kind);
        }
    } else {
        hits.push(Hit {
            path,
            kinds: vec![kind],
        });
    }
}

fn risky_name(path: &str) -> Option<SecretKind> {
    let base = path
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or(path)
        .to_ascii_lowercase();
    if ENV_NAMES.contains(&base.as_str()) || base.starts_with(".env.") {
        return Some(SecretKind::EnvironmentFile);
    }
    if CREDENTIAL_NAMES.contains(&base.as_str()) {
        return Some(SecretKind::CredentialsFile);
    }
    if KEY_NAMES.contains(&base.as_str()) {
        return Some(SecretKind::PrivateKey);
    }
    if RISKY_SUFFIXES.iter().any(|suffix| base.ends_with(suffix)) {
        return Some(SecretKind::PrivateKey);
    }
    if ["credential", "secret", "password"]
        .iter()
        .any(|needle| base.contains(needle))
    {
        return Some(SecretKind::CredentialsFile);
    }
    None
}

fn risky_line(line: &str) -> Option<SecretKind> {
    let lower = line.to_ascii_lowercase();
    if lower.contains("-----begin") || lower.contains("private key-----") {
        return Some(SecretKind::PrivateKey);
    }
    if lower.contains("aws_secret_access_key")
        || lower.contains("secret_key")
        || lower.contains("client_secret")
    {
        return Some(SecretKind::SecretKey);
    }
    if lower.contains("api_key") || lower.contains("apikey") {
        return Some(SecretKind::ApiKey);
    }
    if lower.contains("password=") {
        return Some(SecretKind::Password);
    }
    RISKY_PREFIXES
        .iter()
        .find(|prefix| has_token_prefix(&lower, prefix))
        .map(|prefix| {
            if *prefix == "sk-" {
                SecretKind::ApiKey
            } else {
                SecretKind::AccessToken
            }
        })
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
