//! In-memory browser state, one record per workspace.
//!
//! Nothing here is persisted: the saved config, the workspace model and the editor are untouched,
//! and every record and its address list die with the app. The store is bounded twice — a record's
//! address list keeps at most [`MAX_HISTORY`] entries and the store keeps at most [`MAX_RECORDS`]
//! records, evicting the least recently used one that has no live page. Looking a record up is a
//! `HashMap` hit, so per-navigation work stays constant as the number of workspaces grows.

use serde::Serialize;
use std::collections::HashMap;

/// The most addresses one workspace keeps in its back/forward list.
pub const MAX_HISTORY: usize = 50;

/// The most browser records kept at once.
pub const MAX_RECORDS: usize = 256;

/// The longest workspace id the window may send.
pub const MAX_WORKSPACE_ID: usize = 256;

/// The longest address accepted, whether typed by the developer or reported by a page.
pub const MAX_URL: usize = 8192;

/// The neutral start address, shown before any real site is opened.
pub const START_URL: &str = "about:blank";

/// The snapshot the window receives, in the same shape for every command and event.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserState {
    pub workspace_id: String,
    pub url: String,
    pub can_back: bool,
    pub can_forward: bool,
    pub live: bool,
    pub loading: bool,
}

impl BrowserState {
    /// The state of a workspace whose browser does not exist yet: nothing loaded, nothing live.
    pub fn offscreen(workspace_id: &str) -> Self {
        BrowserState {
            workspace_id: workspace_id.to_string(),
            url: START_URL.to_string(),
            can_back: false,
            can_forward: false,
            live: false,
            loading: false,
        }
    }
}

/// One workspace's browser: its address list and cursor, the live webview label if any, and the
/// per-session secret its injected navigation reporter signs its title reports with.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BrowserRecord {
    pub workspace_id: String,
    addresses: Vec<String>,
    cursor: usize,
    /// The label of the live child webview, or `None` once it has been offloaded.
    pub label: Option<String>,
    /// True between a navigation starting and its page finishing loading.
    pub loading: bool,
    /// The per-session secret HMAC key the injected script signs its title reports with (A3). It
    /// lives only inside the script's closure and is never written where a page could read it.
    pub nonce: String,
    /// The address the core itself asked the webview to load, so the resulting navigation is not
    /// recorded a second time.
    pub pending: Option<String>,
    /// Sort key for least-recently-used eviction; larger means more recently used.
    pub last_used: u64,
}

impl BrowserRecord {
    fn new(workspace_id: String, nonce: String, last_used: u64) -> Self {
        BrowserRecord {
            workspace_id,
            addresses: Vec::new(),
            cursor: 0,
            label: None,
            loading: false,
            nonce,
            pending: None,
            last_used,
        }
    }

    /// The address shown in the address bar: the current entry, or the neutral start address.
    pub fn url(&self) -> &str {
        self.addresses
            .get(self.cursor)
            .map(String::as_str)
            .unwrap_or(START_URL)
    }

    pub fn can_back(&self) -> bool {
        self.cursor > 0 && !self.addresses.is_empty()
    }

    pub fn can_forward(&self) -> bool {
        self.cursor + 1 < self.addresses.len()
    }

    /// Record a new navigation: drop any forward entries, append, and keep the list capped.
    pub fn visit(&mut self, url: &str) {
        self.addresses.truncate(self.cursor + 1);
        self.addresses.push(url.to_string());
        if self.addresses.len() > MAX_HISTORY {
            let excess = self.addresses.len() - MAX_HISTORY;
            self.addresses.drain(0..excess);
        }
        self.cursor = self.addresses.len().saturating_sub(1);
    }

    /// Replace the current entry with `url`, as a redirect or a finished load does.
    ///
    /// The neutral start address is never stored as a history entry, so the first real navigation
    /// leaves Back disabled instead of stepping back to `about:blank`.
    pub fn replace_current(&mut self, url: &str) {
        if self.addresses.is_empty() {
            if url != START_URL {
                self.addresses.push(url.to_string());
                self.cursor = 0;
            }
            return;
        }
        if let Some(slot) = self.addresses.get_mut(self.cursor) {
            *slot = url.to_string();
        }
    }

    /// Step one entry back and return the address to load, or `None` when already at the start.
    pub fn back(&mut self) -> Option<String> {
        if !self.can_back() {
            return None;
        }
        self.cursor -= 1;
        self.addresses.get(self.cursor).cloned()
    }

    /// Step one entry forward and return the address to load, or `None` at the end.
    pub fn forward(&mut self) -> Option<String> {
        if !self.can_forward() {
            return None;
        }
        self.cursor += 1;
        self.addresses.get(self.cursor).cloned()
    }

    /// The snapshot for the window.
    pub fn state(&self) -> BrowserState {
        BrowserState {
            workspace_id: self.workspace_id.clone(),
            url: self.url().to_string(),
            can_back: self.can_back(),
            can_forward: self.can_forward(),
            live: self.label.is_some(),
            loading: self.loading,
        }
    }
}

/// The bounded collection of workspace browser records.
#[derive(Default)]
pub struct BrowserStore {
    records: HashMap<String, BrowserRecord>,
    tick: u64,
}

impl BrowserStore {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn len(&self) -> usize {
        self.records.len()
    }

    pub fn is_empty(&self) -> bool {
        self.records.is_empty()
    }

    pub fn get(&self, workspace_id: &str) -> Option<&BrowserRecord> {
        self.records.get(workspace_id)
    }

    pub fn get_mut(&mut self, workspace_id: &str) -> Option<&mut BrowserRecord> {
        self.records.get_mut(workspace_id)
    }

    /// Return the record for `workspace_id`, creating it if needed and marking it as just used.
    ///
    /// When the store is full, the least recently used record with no live page is evicted first;
    /// a record with a live page is never evicted here, so an in-use page is never orphaned.
    pub fn ensure(&mut self, workspace_id: &str) -> &mut BrowserRecord {
        if !self.records.contains_key(workspace_id) {
            self.make_room();
        }
        self.tick = self.tick.saturating_add(1);
        let tick = self.tick;
        let record = self
            .records
            .entry(workspace_id.to_string())
            .or_insert_with(|| BrowserRecord::new(workspace_id.to_string(), new_nonce(), tick));
        record.last_used = tick;
        record
    }

    pub fn remove(&mut self, workspace_id: &str) -> Option<BrowserRecord> {
        self.records.remove(workspace_id)
    }

    fn make_room(&mut self) {
        while self.records.len() >= MAX_RECORDS {
            let victim = self
                .records
                .iter()
                .filter(|(_, record)| record.label.is_none())
                .min_by_key(|(_, record)| record.last_used)
                .map(|(id, _)| id.clone());
            match victim {
                Some(id) => {
                    self.records.remove(&id);
                }
                None => break,
            }
        }
    }
}

fn new_nonce() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

/// The scheme of `url` (`http`, `https`, `about`, …), or `None` when it has no readable scheme.
pub fn scheme_of(url: &str) -> Option<&str> {
    let (scheme, _rest) = url.split_once(':')?;
    if scheme.is_empty()
        || !scheme
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
    {
        return None;
    }
    Some(scheme)
}

/// The origin (`scheme://authority`) of a web address, lowercased, or `None` when it has no
/// authority (for example the neutral `about:blank`). Reports are only accepted within the origin
/// the page is already on, so a page cannot point the address bar at a different site (SEC-3).
pub fn origin_of(url: &str) -> Option<String> {
    let scheme = scheme_of(url)?;
    if !scheme.eq_ignore_ascii_case("http") && !scheme.eq_ignore_ascii_case("https") {
        return None;
    }
    let rest = url.get(scheme.len() + 1..)?;
    let rest = rest.trim_start_matches("//");
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..end];
    if authority.is_empty() {
        return None;
    }
    Some(format!(
        "{}://{}",
        scheme.to_ascii_lowercase(),
        authority.to_ascii_lowercase()
    ))
}

/// True only for the schemes a plain website may use. Everything else — `file:`, `data:`,
/// `javascript:`, `mailto:` and every plugin scheme — is refused before any native call (A1).
pub fn is_allowed_url(url: &str) -> bool {
    if url.len() > MAX_URL {
        return false;
    }
    if url.eq_ignore_ascii_case(START_URL) {
        return true;
    }
    match scheme_of(url) {
        Some(scheme) => scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https"),
        None => false,
    }
}
