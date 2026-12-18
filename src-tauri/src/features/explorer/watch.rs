//! Live filesystem watching for the Files explorer core (R1, R2, R3, R6, R7, A1).
//!
//! The window sends the folders currently shown. Every distinct absolute folder is watched once,
//! non-recursively, up to a generous cap on the number of requested folders; a folder the OS
//! refuses to watch is skipped without failing the rest and is tried again only on the next
//! reconfigure. Only create, remove and name
//! events matter (in-place content and metadata writes are ignored). Bursts in one folder are
//! coalesced behind a short trailing debounce by a single worker thread, which emits one batch
//! naming only each affected folder and whether it is gone. Watchers, pending timers and the
//! worker are released when a folder stops being shown, when the set becomes empty, or on drop.

use notify::Watcher;
use parking_lot::{Condvar, Mutex};
use serde::Serialize;
use std::collections::{BTreeMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// The quiet period a folder must stay unchanged before one re-read notice is emitted (R3, R8).
pub const DEBOUNCE: Duration = Duration::from_millis(150);

/// The longest folder path the core accepts from the window (A1).
pub const MAX_PATH_CHARS: usize = 32_767;

/// The most folders the core accepts in one watch request (SEC-1). This bounds OS watch handles,
/// worker time and watcher state on low-spec machines while leaving room for every folder a user
/// can practically keep expanded.
pub const MAX_WATCHED_FOLDERS: usize = 1024;

/// One folder whose level may have changed externally.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExplorerFolderChange {
    pub path: String,
    /// True when this watched folder itself no longer exists on disk (R5).
    pub gone: bool,
}

/// The one change-notice batch emitted to the main window (R6). It carries only the affected
/// folder paths and whether each is gone, never file contents.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExplorerFsChanged {
    pub changes: Vec<ExplorerFolderChange>,
}

/// The core's way of delivering a change batch to the window (tests inject a channel).
pub type ChangeEmitter = Arc<dyn Fn(ExplorerFsChanged) + Send + Sync>;

/// The change kinds that affect the explorer tree. Content writes and metadata/access events are
/// deliberately not represented (R3).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WatchKind {
    Create,
    Remove,
    Rename,
}

/// A change reported by a [`WatchBackend`], before it is mapped to watched folders.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RawWatchEvent {
    pub kind: WatchKind,
    pub paths: Vec<PathBuf>,
}

/// Where a backend delivers raw events.
pub type RawSink = Arc<dyn Fn(RawWatchEvent) + Send + Sync>;

/// The small backend surface the watcher core needs. Tests substitute a recording fake; production
/// uses the OS notifier through [`NotifyBackendFactory`].
pub trait WatchBackend: Send {
    fn watch(&mut self, path: &Path) -> Result<(), String>;
    fn unwatch(&mut self, path: &Path) -> Result<(), String>;
}

/// Creates a backend bound to the event sink. Creation may fail; the watcher degrades to no
/// watching and retries only on the next reconfigure (R8, R9).
pub trait WatchBackendFactory: Send + Sync {
    fn create(&self, sink: RawSink) -> Result<Box<dyn WatchBackend>, String>;
}

struct NotifyBackend {
    watcher: notify::RecommendedWatcher,
}

impl WatchBackend for NotifyBackend {
    fn watch(&mut self, path: &Path) -> Result<(), String> {
        self.watcher
            .watch(path, notify::RecursiveMode::NonRecursive)
            .map_err(|e| e.to_string())
    }

    fn unwatch(&mut self, path: &Path) -> Result<(), String> {
        self.watcher.unwatch(path).map_err(|e| e.to_string())
    }
}

/// The production backend: one OS watcher instance serving every non-recursive folder watch.
pub struct NotifyBackendFactory;

impl WatchBackendFactory for NotifyBackendFactory {
    fn create(&self, sink: RawSink) -> Result<Box<dyn WatchBackend>, String> {
        let watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
            if let Ok(event) = result {
                if let Some(kind) = notify_change_kind(&event.kind) {
                    if !event.paths.is_empty() {
                        sink(RawWatchEvent {
                            kind,
                            paths: event.paths,
                        });
                    }
                }
            }
        })
        .map_err(|e| e.to_string())?;
        Ok(Box::new(NotifyBackend { watcher }))
    }
}

/// Keep only the events that change names or folder contents (R3): create, remove and rename.
/// Content writes (Modify(Data)), metadata changes and access events are ignored.
pub fn notify_change_kind(kind: &notify::EventKind) -> Option<WatchKind> {
    match kind {
        notify::EventKind::Create(_) => Some(WatchKind::Create),
        notify::EventKind::Remove(_) => Some(WatchKind::Remove),
        notify::EventKind::Modify(notify::event::ModifyKind::Name(_)) => Some(WatchKind::Rename),
        _ => None,
    }
}

/// A case-insensitive, slash-style-independent key for a folder path (A1). A trailing separator is
/// ignored except for a drive root such as `c:\`.
pub fn watch_key(path: &str) -> String {
    let mut key = path.replace('/', "\\").to_lowercase();
    while key.len() > 3 && key.ends_with('\\') && !key.ends_with(":\\") {
        key.pop();
    }
    key
}

/// Validate and deduplicate a folder list from the window (A1).
///
/// Any empty, relative, over-long or `..`-containing path, or a request naming more than
/// [`MAX_WATCHED_FOLDERS`] folders, refuses the whole request before the watcher is touched.
/// Duplicate paths (including case and slash-style variants) keep only their first occurrence.
pub fn validate_watch_paths(requested: &[String]) -> Result<Vec<String>, String> {
    if requested.len() > MAX_WATCHED_FOLDERS {
        return Err(format!(
            "Too many folders to watch at once (limit {MAX_WATCHED_FOLDERS})."
        ));
    }
    let mut seen = HashSet::new();
    let mut unique = Vec::new();
    for raw in requested {
        if raw.trim().is_empty() {
            return Err("A folder path is required.".to_string());
        }
        if raw.chars().count() > MAX_PATH_CHARS {
            return Err("A folder path is too long.".to_string());
        }
        if raw.chars().any(|c| c == '\0' || c.is_control()) {
            return Err("A folder path contains an invalid character.".to_string());
        }
        let path = Path::new(raw);
        if !path.is_absolute() {
            return Err(format!("A folder path must be absolute: {raw}"));
        }
        if path.components().any(|component| match component {
            Component::ParentDir | Component::CurDir => true,
            Component::Normal(name) => {
                let name = name.to_string_lossy();
                let trimmed = name.trim_end_matches([' ', '.']);
                trimmed.is_empty() || trimmed == "." || trimmed == ".."
            }
            _ => false,
        }) {
            return Err(format!("A folder path cannot contain '.' or '..': {raw}"));
        }
        if seen.insert(watch_key(raw)) {
            unique.push(raw.clone());
        }
    }
    Ok(unique)
}

struct State {
    watched: BTreeMap<String, String>,
    pending: BTreeMap<String, Instant>,
    desired: Vec<String>,
    desired_keys: HashSet<String>,
    desired_seq: u64,
    shutdown: bool,
}

struct Inner {
    state: Mutex<State>,
    cv: Condvar,
    emitter: ChangeEmitter,
    debounce: Duration,
}

/// The watcher core: owns one worker thread that applies watch sets, waits for debounce deadlines
/// and emits change batches. It is plain Rust and independent of Tauri.
pub struct FolderWatcher {
    inner: Arc<Inner>,
    worker: Option<std::thread::JoinHandle<()>>,
}

impl FolderWatcher {
    /// Build a production watcher backed by the OS file-change notifications.
    pub fn new(emitter: ChangeEmitter) -> Self {
        Self::with_factory(emitter, Arc::new(NotifyBackendFactory))
    }

    /// Build a watcher with an explicit backend factory (tests use a recording fake).
    pub fn with_factory(emitter: ChangeEmitter, factory: Arc<dyn WatchBackendFactory>) -> Self {
        let inner = Arc::new(Inner {
            state: Mutex::new(State {
                watched: BTreeMap::new(),
                pending: BTreeMap::new(),
                desired: Vec::new(),
                desired_keys: HashSet::new(),
                desired_seq: 0,
                shutdown: false,
            }),
            cv: Condvar::new(),
            emitter,
            debounce: DEBOUNCE,
        });
        let sink_inner = Arc::clone(&inner);
        let sink: RawSink = Arc::new(move |event| handle_raw_event(&sink_inner, event));
        let worker_inner = Arc::clone(&inner);
        let worker = std::thread::Builder::new()
            .name("explorer-watch".to_string())
            .spawn(move || worker_loop(worker_inner, factory, sink))
            .ok();
        Self { inner, worker }
    }

    /// Replace the watched set with the validated, deduplicated paths (A1). Invalid input returns
    /// an error and leaves the current watches unchanged.
    pub fn reconfigure(&self, paths: &[String]) -> Result<(), String> {
        let unique = validate_watch_paths(paths)?;
        let desired_keys: HashSet<String> = unique.iter().map(|path| watch_key(path)).collect();
        let mut state = self.inner.state.lock();
        if state.shutdown {
            return Ok(());
        }
        // Cancel pending debounce deadlines for folders that are no longer shown before the worker
        // even applies the new set, so a removed folder can never emit a late notice (R5, R7, A1).
        state.pending.retain(|key, _| desired_keys.contains(key));
        state.desired = unique;
        state.desired_keys = desired_keys;
        state.desired_seq = state.desired_seq.wrapping_add(1);
        self.inner.cv.notify_all();
        Ok(())
    }

    /// The paths currently watched, in key order (used by lifecycle checks and tests).
    pub fn watched_paths(&self) -> Vec<String> {
        self.inner.state.lock().watched.values().cloned().collect()
    }

    /// How many folders currently have a debounce pending (bounded by the watched set).
    pub fn pending_count(&self) -> usize {
        self.inner.state.lock().pending.len()
    }
}

impl Drop for FolderWatcher {
    fn drop(&mut self) {
        {
            let mut state = self.inner.state.lock();
            state.shutdown = true;
            self.inner.cv.notify_all();
        }
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

/// Map one raw event to the watched folders whose levels it can change. An entry in a folder
/// affects that folder's parent listing; when the path itself is also a watched folder (for
/// example an expanded folder being removed or renamed by its parent), it is marked too so a
/// later missing-folder check can report it gone.
fn mark_targets(watched: &BTreeMap<String, String>, path: &Path, marked: &mut Vec<String>) {
    let own_key = watch_key(&path.to_string_lossy());
    if let Some(parent) = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
    {
        let parent_key = watch_key(&parent.to_string_lossy());
        if watched.contains_key(&parent_key) {
            marked.push(parent_key);
        }
    }
    if watched.contains_key(&own_key) {
        marked.push(own_key);
    }
}

/// The backend callback: only mark each affected watched folder dirty in a bounded map and wake
/// the worker. There is no queue of individual events, so a burst cannot grow memory.
fn handle_raw_event(inner: &Inner, event: RawWatchEvent) {
    if event.paths.is_empty() {
        return;
    }
    let mut state = inner.state.lock();
    if state.watched.is_empty() || state.shutdown {
        return;
    }
    let deadline = Instant::now() + inner.debounce;
    let mut marked = Vec::new();
    for path in &event.paths {
        mark_targets(&state.watched, path, &mut marked);
    }
    marked.sort();
    marked.dedup();
    // Raw events for a folder removed from the desired set are ignored even before the worker
    // has finished unwatching it (R5, R7, A1).
    marked.retain(|key| state.desired_keys.contains(key) && state.watched.contains_key(key));
    if marked.is_empty() {
        return;
    }
    let mut notify = false;
    for key in marked {
        if !state.pending.contains_key(&key) {
            notify = true;
        }
        state.pending.insert(key, deadline);
    }
    if notify {
        inner.cv.notify_all();
    }
}

fn worker_loop(inner: Arc<Inner>, factory: Arc<dyn WatchBackendFactory>, sink: RawSink) {
    let mut backend: Option<Box<dyn WatchBackend>> = None;
    let mut local: BTreeMap<String, String> = BTreeMap::new();
    let mut applied_seq: u64 = 0;

    loop {
        let (want_seq, desired, shutdown) = {
            let state = inner.state.lock();
            let desired = if state.desired_seq != applied_seq {
                Some(state.desired.clone())
            } else {
                None
            };
            (state.desired_seq, desired, state.shutdown)
        };
        if shutdown {
            break;
        }
        if let Some(desired) = desired {
            apply_set(&inner, &factory, &sink, &mut backend, &mut local, &desired);
            let mut state = inner.state.lock();
            state.watched = local.clone();
            state.pending.retain(|key, _| local.contains_key(key));
            applied_seq = want_seq;
            inner.cv.notify_all();
            continue;
        }

        let due: Vec<String> = {
            let mut state = inner.state.lock();
            let now = Instant::now();
            let due: Vec<String> = state
                .pending
                .iter()
                .filter(|(_, deadline)| **deadline <= now)
                .map(|(key, _)| key.clone())
                .collect();
            for key in &due {
                state.pending.remove(key);
            }
            due
        };
        if !due.is_empty() {
            let mut changes = Vec::new();
            {
                let state = inner.state.lock();
                for key in &due {
                    if !state.desired_keys.contains(key) {
                        continue;
                    }
                    if let Some(path) = state.watched.get(key) {
                        changes.push(ExplorerFolderChange {
                            path: path.clone(),
                            gone: !Path::new(path).is_dir(),
                        });
                    }
                }
            }
            if !changes.is_empty() {
                changes.sort_by(|a, b| a.path.cmp(&b.path));
                (inner.emitter)(ExplorerFsChanged { changes });
                continue;
            }
        }

        let mut state = inner.state.lock();
        if state.shutdown {
            break;
        }
        if state.desired_seq != applied_seq {
            continue;
        }
        let next_deadline = state.pending.values().min().copied();
        match next_deadline {
            Some(deadline) => {
                let wait = deadline.saturating_duration_since(Instant::now());
                if !wait.is_zero() {
                    inner.cv.wait_for(&mut state, wait);
                }
            }
            None => inner.cv.wait(&mut state),
        }
    }

    // Dropping the backend closes every OS watch and stops its notifier thread. Clear any state
    // so nothing can observe stale watched folders after shutdown.
    drop(backend);
    let mut state = inner.state.lock();
    state.watched.clear();
    state.pending.clear();
}

fn apply_set(
    inner: &Inner,
    factory: &Arc<dyn WatchBackendFactory>,
    sink: &RawSink,
    backend: &mut Option<Box<dyn WatchBackend>>,
    local: &mut BTreeMap<String, String>,
    desired: &[String],
) {
    let desired_map: BTreeMap<String, String> = desired
        .iter()
        .map(|path| (watch_key(path), path.clone()))
        .collect();

    let removed: Vec<(String, String)> = local
        .iter()
        .filter(|(key, _)| !desired_map.contains_key(*key))
        .map(|(key, path)| (key.clone(), path.clone()))
        .collect();
    for (key, path) in removed {
        local.remove(&key);
        {
            let mut state = inner.state.lock();
            state.watched.remove(&key);
            state.pending.remove(&key);
        }
        if let Some(active) = backend.as_mut() {
            let _ = active.unwatch(Path::new(&path));
        }
    }

    for (key, path) in &desired_map {
        if local.contains_key(key) {
            continue;
        }
        if backend.is_none() {
            match factory.create(Arc::clone(sink)) {
                Ok(created) => *backend = Some(created),
                Err(_) => break,
            }
        }
        let watched_ok = match backend.as_mut() {
            Some(active) => active.watch(Path::new(path)).is_ok(),
            None => false,
        };
        if watched_ok {
            local.insert(key.clone(), path.clone());
            let mut state = inner.state.lock();
            state.watched.insert(key.clone(), path.clone());
        }
    }

    if local.is_empty() {
        *backend = None;
    }
}
