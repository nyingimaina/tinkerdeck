#![cfg(windows)]
#![allow(clippy::cloned_ref_to_slice_refs)]

//! The Files explorer watcher core, exercised against both a recording fake backend and the real
//! OS notifier on temporary folders (R1, R2, R3, R5, R6, R7, R8, R9, A1).

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};
use tempfile::tempdir;
use tinkerdeck_lib::features::explorer::watch::{
    notify_change_kind, validate_watch_paths, ExplorerFolderChange, ExplorerFsChanged,
    FolderWatcher, RawSink, RawWatchEvent, WatchBackend, WatchBackendFactory, WatchKind,
    MAX_WATCHED_FOLDERS,
};

#[derive(Default)]
struct FakeState {
    active: HashSet<String>,
    watches: Vec<String>,
    watch_attempts: Vec<String>,
    unwatches: Vec<String>,
    fail_watch: HashSet<String>,
    sink: Option<RawSink>,
    create_calls: usize,
    fail_create: bool,
}

struct FakeFactory {
    state: Arc<Mutex<FakeState>>,
}

impl FakeFactory {
    fn new() -> (Arc<Self>, Arc<Mutex<FakeState>>) {
        let state = Arc::new(Mutex::new(FakeState::default()));
        (
            Arc::new(Self {
                state: Arc::clone(&state),
            }),
            state,
        )
    }
}

struct FakeBackend {
    state: Arc<Mutex<FakeState>>,
}

impl WatchBackend for FakeBackend {
    fn watch(&mut self, path: &Path) -> Result<(), String> {
        let text = path.to_string_lossy().to_string();
        let mut state = self.state.lock().expect("fake state");
        state.watch_attempts.push(text.clone());
        if state.fail_watch.contains(&text) {
            return Err("the OS refused this folder".to_string());
        }
        state.watches.push(text.clone());
        state.active.insert(text);
        Ok(())
    }

    fn unwatch(&mut self, path: &Path) -> Result<(), String> {
        let text = path.to_string_lossy().to_string();
        let mut state = self.state.lock().expect("fake state");
        state.unwatches.push(text.clone());
        state.active.remove(&text);
        Ok(())
    }
}

impl Drop for FakeBackend {
    fn drop(&mut self) {
        if let Ok(mut state) = self.state.lock() {
            state.active.clear();
            state.sink = None;
        }
    }
}

impl WatchBackendFactory for FakeFactory {
    fn create(&self, sink: RawSink) -> Result<Box<dyn WatchBackend>, String> {
        let mut state = self.state.lock().expect("fake state");
        state.create_calls += 1;
        if state.fail_create {
            return Err("the OS watcher could not start".to_string());
        }
        state.sink = Some(sink);
        Ok(Box::new(FakeBackend {
            state: Arc::clone(&self.state),
        }))
    }
}

fn fake_watcher() -> (
    FolderWatcher,
    Arc<FakeFactory>,
    Arc<Mutex<FakeState>>,
    mpsc::Receiver<ExplorerFsChanged>,
) {
    let (tx, rx) = mpsc::channel();
    let emitter = Arc::new(move |changed: ExplorerFsChanged| {
        let _ = tx.send(changed);
    });
    let (factory, state) = FakeFactory::new();
    let watcher = FolderWatcher::with_factory(emitter, factory.clone());
    (watcher, factory, state, rx)
}

fn real_watcher() -> (FolderWatcher, mpsc::Receiver<ExplorerFsChanged>) {
    let (tx, rx) = mpsc::channel();
    let emitter = Arc::new(move |changed: ExplorerFsChanged| {
        let _ = tx.send(changed);
    });
    (FolderWatcher::new(emitter), rx)
}

fn wait_until<F: FnMut() -> bool>(mut check: F, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    loop {
        if check() {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn wait_watched(watcher: &FolderWatcher, expected: &[String]) {
    let want: HashSet<String> = expected.iter().cloned().collect();
    let ok = wait_until(
        || {
            let got: HashSet<String> = watcher.watched_paths().into_iter().collect();
            got == want
        },
        Duration::from_secs(2),
    );
    assert!(
        ok,
        "watched {:?}, expected {:?}",
        watcher.watched_paths(),
        expected
    );
}

fn fire(state: &Arc<Mutex<FakeState>>, kind: WatchKind, path: &Path) {
    let sink = state.lock().expect("fake state").sink.clone();
    let sink = sink.expect("fake backend sink is installed");
    sink(RawWatchEvent {
        kind,
        paths: vec![path.to_path_buf()],
    });
}

fn drain(rx: &mpsc::Receiver<ExplorerFsChanged>, quiet: Duration) {
    while rx.recv_timeout(quiet).is_ok() {}
}

#[test]
fn a1_invalid_paths_are_refused_and_change_nothing() {
    let (watcher, _factory, state, _rx) = fake_watcher();
    let root = "C:\\watch\\root".to_string();
    watcher.reconfigure(&[root.clone()]).expect("valid root");
    wait_watched(&watcher, &[root.clone()]);

    let long = format!("C:\\{}", "a".repeat(40_000));
    let invalid = vec![
        vec![String::new()],
        vec!["   ".to_string()],
        vec!["relative\\folder".to_string()],
        vec![format!("{root}\\..\\other")],
        vec![format!("{root}\\.. \\other")],
        vec![format!("{root}\\.. .\\other")],
        vec![format!("{root}\\...\\other")],
        vec![format!("{root}/.. /other")],
        vec![long],
        vec!["C:\\bad\0path".to_string()],
        vec![root.clone(), "relative\\folder".to_string()],
    ];
    for request in invalid {
        assert!(
            watcher.reconfigure(&request).is_err(),
            "the request should be refused as a whole: {request:?}"
        );
    }

    std::thread::sleep(Duration::from_millis(60));
    assert_eq!(watcher.watched_paths(), vec![root]);
    let state = state.lock().expect("fake state");
    assert_eq!(
        state.watches.len(),
        1,
        "refused requests never touch the watcher"
    );
    assert!(state.unwatches.is_empty());
}

#[test]
fn a1_duplicate_paths_in_case_and_slash_style_create_one_watch() {
    let (watcher, _factory, state, _rx) = fake_watcher();
    let root = "C:\\Watch\\Root".to_string();
    let lower = root.to_lowercase();
    let slashed = root.replace('\\', "/");
    let trailing = format!("{root}\\");

    watcher
        .reconfigure(&[root.clone(), lower, slashed, trailing])
        .expect("valid duplicate paths");
    wait_watched(&watcher, &[root]);

    std::thread::sleep(Duration::from_millis(60));
    let state = state.lock().expect("fake state");
    assert_eq!(state.watches.len(), 1, "duplicates open one watch");
    assert_eq!(state.active.len(), 1);
}

#[test]
fn a1_large_shown_folder_set_within_cap_watches_every_folder() {
    let (watcher, _factory, state, _rx) = fake_watcher();
    let dir = tempdir().expect("temp dir");
    let base = dir.path().to_string_lossy().to_string();
    let mut paths = vec![base.clone()];
    for i in 0..205 {
        paths.push(format!("{base}\\sub{i:03}"));
    }

    watcher.reconfigure(&paths).expect("valid large set");
    wait_watched(&watcher, &paths);

    let state = state.lock().expect("fake state");
    assert_eq!(state.active.len(), 206);
    assert_eq!(state.watches.len(), 206);
}

#[test]
fn a1_too_many_folders_is_refused_and_keeps_current_watches() {
    let (watcher, _factory, state, _rx) = fake_watcher();
    let root = "C:\\watch\\root".to_string();
    watcher.reconfigure(&[root.clone()]).expect("valid root");
    wait_watched(&watcher, &[root.clone()]);

    let mut at_cap: Vec<String> = Vec::with_capacity(MAX_WATCHED_FOLDERS + 1);
    at_cap.push(root.clone());
    for i in 1..MAX_WATCHED_FOLDERS {
        at_cap.push(format!("C:\\watch\\cap\\folder{i:05}"));
    }
    assert!(
        validate_watch_paths(&at_cap).is_ok(),
        "a set exactly at the cap is accepted"
    );

    let mut over_cap = at_cap;
    over_cap.push("C:\\watch\\cap\\one-too-many".to_string());
    assert!(
        watcher.reconfigure(&over_cap).is_err(),
        "a list over the watch cap is refused as a whole"
    );

    let duplicates = vec![root.clone(); MAX_WATCHED_FOLDERS + 1];
    assert!(
        watcher.reconfigure(&duplicates).is_err(),
        "an oversized duplicate list is refused before deduplication work"
    );

    std::thread::sleep(Duration::from_millis(60));
    assert_eq!(watcher.watched_paths(), vec![root]);
    let state = state.lock().expect("fake state");
    assert_eq!(
        state.watches.len(),
        1,
        "refused requests never touch the watcher"
    );
    assert!(state.unwatches.is_empty());
}

#[test]
fn a1_reconfigure_replaces_previous_set_without_duplicate_watchers() {
    let (watcher, _factory, state, _rx) = fake_watcher();
    let a = "C:\\watch\\a".to_string();
    let b = "C:\\watch\\b".to_string();
    let c = "C:\\watch\\c".to_string();
    let d = "C:\\watch\\d".to_string();

    watcher
        .reconfigure(&[a.clone(), b.clone(), c.clone()])
        .expect("first set");
    wait_watched(&watcher, &[a.clone(), b.clone(), c.clone()]);
    let first_watch_count = state.lock().expect("fake state").watches.len();

    watcher
        .reconfigure(&[b.clone(), d.clone()])
        .expect("replacement set");
    wait_watched(&watcher, &[b.clone(), d.clone()]);
    {
        let state = state.lock().expect("fake state");
        assert_eq!(state.watches.len(), first_watch_count + 1);
        assert!(
            state.unwatches.contains(&a),
            "the removed folder is unwatched"
        );
        assert!(
            state.unwatches.contains(&c),
            "the removed folder is unwatched"
        );
        assert_eq!(state.active.len(), 2);
    }

    watcher
        .reconfigure(&[b.clone(), d.clone()])
        .expect("same set again");
    std::thread::sleep(Duration::from_millis(60));
    assert_eq!(
        state.lock().expect("fake state").watches.len(),
        first_watch_count + 1,
        "showing the same set again does not rewatch folders"
    );

    watcher.reconfigure(&[]).expect("empty set");
    wait_watched(&watcher, &[]);
    let state = state.lock().expect("fake state");
    assert!(state.active.is_empty(), "empty set releases every watch");
    assert!(state.unwatches.contains(&b));
    assert!(state.unwatches.contains(&d));
}

#[test]
fn a1_refused_folder_is_skipped_and_retried_only_on_next_reconfigure() {
    let (watcher, _factory, state, _rx) = fake_watcher();
    let good = "C:\\watch\\good".to_string();
    let bad = "C:\\watch\\bad".to_string();
    state
        .lock()
        .expect("fake state")
        .fail_watch
        .insert(bad.clone());

    watcher
        .reconfigure(&[good.clone(), bad.clone()])
        .expect("one unwatchable folder does not fail the set");
    wait_watched(&watcher, &[good.clone()]);

    let attempts = |state: &Arc<Mutex<FakeState>>| {
        state
            .lock()
            .expect("fake state")
            .watch_attempts
            .iter()
            .filter(|path| **path == bad)
            .count()
    };
    std::thread::sleep(Duration::from_millis(250));
    assert_eq!(attempts(&state), 1, "no repeating retry loop");
    assert_eq!(state.lock().expect("fake state").active.len(), 1);

    watcher
        .reconfigure(&[good.clone(), bad.clone()])
        .expect("next reconfigure retries");
    assert!(wait_until(|| attempts(&state) == 2, Duration::from_secs(1)));
    std::thread::sleep(Duration::from_millis(150));
    assert_eq!(
        attempts(&state),
        2,
        "still only one attempt per reconfigure"
    );

    state.lock().expect("fake state").fail_watch.clear();
    watcher
        .reconfigure(&[good.clone(), bad.clone()])
        .expect("fixed folder");
    wait_watched(&watcher, &[good, bad]);
}

#[test]
fn r2_r7_pending_event_for_removed_folder_is_discarded() {
    let (watcher, _factory, state, rx) = fake_watcher();
    let dir = tempdir().expect("temp dir");
    let root = dir.path().to_string_lossy().to_string();
    let sub_path = dir.path().join("sub");
    fs::create_dir_all(&sub_path).expect("sub folder");
    let sub = sub_path.to_string_lossy().to_string();

    watcher
        .reconfigure(&[root.clone(), sub.clone()])
        .expect("watch root and sub");
    wait_watched(&watcher, &[root.clone(), sub.clone()]);

    let child = sub_path.join("change.txt");
    fire(&state, WatchKind::Create, &child);
    assert!(wait_until(
        || watcher.pending_count() == 1,
        Duration::from_secs(1)
    ));

    watcher.reconfigure(&[root.clone()]).expect("collapse sub");
    wait_watched(&watcher, &[root.clone()]);
    assert_eq!(watcher.pending_count(), 0, "the pending timer is cancelled");
    assert!(
        rx.recv_timeout(Duration::from_millis(350)).is_err(),
        "a discarded debounce timer must not emit a notice"
    );

    fire(&state, WatchKind::Create, &sub_path.join("later.txt"));
    std::thread::sleep(Duration::from_millis(300));
    assert!(
        rx.try_recv().is_err(),
        "events for a folder no longer shown are ignored"
    );
}

#[test]
fn r7_a1_reconfigure_cancels_a_pending_timer_and_ignores_raw_events_before_unwatch_finishes() {
    let (entered_tx, entered_rx) = mpsc::channel();
    let (gate_tx, gate_rx) = mpsc::channel::<()>();
    let gate = Arc::new(Mutex::new(gate_rx));
    let (tx, rx) = mpsc::channel();
    let emitter = Arc::new(move |changed: ExplorerFsChanged| {
        let _ = entered_tx.send(());
        if let Ok(gate) = gate.lock() {
            let _ = gate.recv();
        }
        let _ = tx.send(changed);
    });
    let (factory, state) = FakeFactory::new();
    let watcher = FolderWatcher::with_factory(emitter, factory);

    let dir = tempdir().expect("temp dir");
    let root_path = dir.path().to_path_buf();
    let sub_path = root_path.join("sub");
    fs::create_dir_all(&sub_path).expect("sub folder");
    let root = root_path.to_string_lossy().to_string();
    let sub = sub_path.to_string_lossy().to_string();

    watcher
        .reconfigure(&[root.clone(), sub.clone()])
        .expect("watch root and sub");
    wait_watched(&watcher, &[root.clone(), sub.clone()]);

    fire(&state, WatchKind::Create, &sub_path.join("one.txt"));
    entered_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("worker reaches the emitter and blocks there");

    // While the worker is still busy emitting, a change in the root is pending.
    fire(&state, WatchKind::Create, &root_path.join("pending.txt"));
    assert_eq!(watcher.pending_count(), 1);

    // Removing the root from the desired set cancels its pending timer immediately, even though
    // the worker has not yet processed the reconfigure.
    watcher
        .reconfigure(&[sub.clone()])
        .expect("root no longer shown");
    assert_eq!(
        watcher.pending_count(),
        0,
        "a pending debounce timer for a folder no longer shown is cancelled synchronously"
    );

    // A raw event for the root is ignored even though the worker has not unwatched it yet.
    fire(&state, WatchKind::Create, &root_path.join("late.txt"));
    assert_eq!(
        watcher.pending_count(),
        0,
        "raw events for a folder removed from the desired set are ignored"
    );

    gate_tx.send(()).expect("release the blocked emitter");
    let batch = rx.recv_timeout(Duration::from_secs(1)).expect("sub batch");
    assert!(
        batch
            .changes
            .iter()
            .all(|change| change.path.eq_ignore_ascii_case(&sub)),
        "the blocked batch names only the still-shown sub folder"
    );
    wait_watched(&watcher, &[sub.clone()]);
    assert!(
        rx.recv_timeout(Duration::from_millis(400)).is_err(),
        "the cancelled root timer and its late raw events never emit a notice"
    );
}

#[test]
fn r8_r9_watcher_start_failure_degrades_without_retry_loop() {
    let (tx, rx) = mpsc::channel();
    let emitter = Arc::new(move |changed: ExplorerFsChanged| {
        let _ = tx.send(changed);
    });
    let (factory, state) = FakeFactory::new();
    state.lock().expect("fake state").fail_create = true;
    let watcher = FolderWatcher::with_factory(emitter, factory);

    let root = "C:\\watch\\root".to_string();
    watcher
        .reconfigure(&[root.clone()])
        .expect("a watcher start failure does not fail the command");
    std::thread::sleep(Duration::from_millis(150));
    {
        let state = state.lock().expect("fake state");
        assert_eq!(state.create_calls, 1, "no retry loop without a new request");
        assert_eq!(state.active.len(), 0);
        assert_eq!(state.watches.len(), 0);
    }
    assert!(watcher.watched_paths().is_empty());
    assert_eq!(watcher.pending_count(), 0);

    watcher
        .reconfigure(&[root.clone()])
        .expect("next reconfigure retries");
    assert!(wait_until(
        || state.lock().expect("fake state").create_calls >= 2,
        Duration::from_secs(1)
    ));
    assert!(rx.try_recv().is_err());
}

#[test]
fn r7_dropping_watcher_releases_watches_and_stops_worker_quickly() {
    let (watcher, _factory, state, rx) = fake_watcher();
    let a = "C:\\watch\\a".to_string();
    watcher.reconfigure(&[a.clone()]).expect("watch a");
    wait_watched(&watcher, &[a]);

    let started = Instant::now();
    drop(watcher);
    assert!(started.elapsed() < Duration::from_secs(2));
    assert!(state.lock().expect("fake state").active.is_empty());
    assert!(rx.try_recv().is_err());

    // Closing while a watch set is just starting must also finish cleanly.
    let (starting, _factory, _state, _rx) = fake_watcher();
    starting
        .reconfigure(&["C:\\watch\\starting".to_string()])
        .expect("start watching");
    let started = Instant::now();
    drop(starting);
    assert!(started.elapsed() < Duration::from_secs(2));
}

#[test]
fn r3_event_filter_keeps_create_remove_and_rename_only() {
    use notify::event::{
        AccessKind, CreateKind, DataChange, MetadataKind, ModifyKind, RemoveKind, RenameMode,
    };
    use notify::EventKind;

    assert_eq!(
        notify_change_kind(&EventKind::Create(CreateKind::File)),
        Some(WatchKind::Create)
    );
    assert_eq!(
        notify_change_kind(&EventKind::Remove(RemoveKind::File)),
        Some(WatchKind::Remove)
    );
    assert_eq!(
        notify_change_kind(&EventKind::Modify(ModifyKind::Name(RenameMode::Both))),
        Some(WatchKind::Rename)
    );
    assert_eq!(
        notify_change_kind(&EventKind::Modify(ModifyKind::Data(DataChange::Content))),
        None,
        "content writes are ignored"
    );
    assert_eq!(
        notify_change_kind(&EventKind::Modify(ModifyKind::Metadata(MetadataKind::Any))),
        None,
        "metadata writes are ignored"
    );
    assert_eq!(
        notify_change_kind(&EventKind::Access(AccessKind::Any)),
        None
    );
    assert_eq!(notify_change_kind(&EventKind::Any), None);
}

#[test]
fn r6_change_notice_carries_only_folder_path_and_gone_flag() {
    let payload = ExplorerFsChanged {
        changes: vec![ExplorerFolderChange {
            path: "C:\\root".to_string(),
            gone: false,
        }],
    };
    let value = serde_json::to_value(&payload).expect("serialize notice");
    assert_eq!(
        value,
        serde_json::json!({
            "changes": [{ "path": "C:\\root", "gone": false }]
        }),
        "notices carry only the folder path and gone flag, never file contents"
    );
}

#[test]
fn r3_burst_in_one_folder_emits_one_batch_after_quiet() {
    let (watcher, _factory, state, rx) = fake_watcher();
    let dir = tempdir().expect("temp dir");
    let root = dir.path().to_string_lossy().to_string();
    watcher.reconfigure(&[root.clone()]).expect("watch root");
    wait_watched(&watcher, &[root.clone()]);

    let child = dir.path().join("many.txt");
    for i in 0..1000 {
        let kind = match i % 3 {
            0 => WatchKind::Create,
            1 => WatchKind::Remove,
            _ => WatchKind::Rename,
        };
        fire(&state, kind, &child);
    }

    let started = Instant::now();
    let batch = rx
        .recv_timeout(Duration::from_secs(1))
        .expect("one settled batch within 1 second");
    assert!(started.elapsed() <= Duration::from_secs(1));
    assert_eq!(
        batch.changes,
        vec![ExplorerFolderChange {
            path: root,
            gone: false,
        }]
    );
    assert!(
        rx.recv_timeout(Duration::from_millis(300)).is_err(),
        "one burst produces one re-read notice, not one per change"
    );
}

#[test]
fn r8_continuous_burst_across_debounce_interval_emits_one_batch_after_pause() {
    let (watcher, _factory, state, rx) = fake_watcher();
    let dir = tempdir().expect("temp dir");
    let root = dir.path().to_string_lossy().to_string();
    watcher.reconfigure(&[root.clone()]).expect("watch root");
    wait_watched(&watcher, &[root.clone()]);

    let child = dir.path().join("stream.txt");
    for i in 0..16 {
        fire(&state, WatchKind::Create, &child);
        std::thread::sleep(Duration::from_millis(40));
        assert!(
            rx.try_recv().is_err(),
            "a continuous burst keeping gaps shorter than the debounce must not emit before it pauses (event {i})"
        );
    }
    let paused = Instant::now();
    let batch = rx
        .recv_timeout(Duration::from_secs(1))
        .expect("one settled batch within 1 second of the pause");
    assert!(
        paused.elapsed() <= Duration::from_secs(1),
        "the settled batch arrives within 1 second after the burst pauses"
    );
    assert_eq!(
        batch.changes,
        vec![ExplorerFolderChange {
            path: root,
            gone: false,
        }]
    );
    assert!(
        rx.recv_timeout(Duration::from_millis(350)).is_err(),
        "a burst spanning several debounce windows still produces only one batch"
    );
}

#[test]
fn r3_burst_of_same_name_changes_settles_to_final_listing_within_one_second() {
    let dir = tempdir().expect("temp dir");
    let root_path = dir.path().to_path_buf();
    let root = root_path.to_string_lossy().to_string();
    let (watcher, rx) = real_watcher();
    watcher.reconfigure(&[root.clone()]).expect("watch root");
    wait_watched(&watcher, &[root.clone()]);
    drain(&rx, Duration::from_millis(120));

    let first = root_path.join("same.txt");
    let moved = root_path.join("moved.txt");
    let final_name = root_path.join("final.txt");
    fs::write(&first, b"a").expect("create same name");
    fs::rename(&first, &moved).expect("rename away");
    fs::write(&first, b"b").expect("recreate same name");
    fs::remove_file(&first).expect("delete same name");
    fs::rename(&moved, &final_name).expect("rename to final");

    let started = Instant::now();
    let batch = rx
        .recv_timeout(Duration::from_secs(1))
        .expect("settled notice within 1 second");
    assert!(started.elapsed() <= Duration::from_secs(1));
    assert!(batch
        .changes
        .iter()
        .any(|change| change.path.eq_ignore_ascii_case(&root) && !change.gone));

    let listing = tinkerdeck_lib::features::explorer::list_level(&root_path, false);
    let names: Vec<String> = listing
        .entries
        .into_iter()
        .map(|entry| entry.name)
        .collect();
    assert_eq!(
        names,
        vec!["final.txt".to_string()],
        "the final re-read sees the settled on-disk listing"
    );
}

#[test]
fn r3_change_in_one_watched_folder_only_notifies_that_folder() {
    let (watcher, _factory, state, rx) = fake_watcher();
    let dir = tempdir().expect("temp dir");
    let root_path = dir.path().to_path_buf();
    let sub_path = root_path.join("sub");
    let other_path = root_path.join("other");
    fs::create_dir_all(&sub_path).expect("sub");
    fs::create_dir_all(&other_path).expect("other");
    let root = root_path.to_string_lossy().to_string();
    let sub = sub_path.to_string_lossy().to_string();
    let other = other_path.to_string_lossy().to_string();

    watcher
        .reconfigure(&[root.clone(), sub.clone(), other.clone()])
        .expect("watch shown folders");
    wait_watched(&watcher, &[root.clone(), sub.clone(), other]);

    fire(&state, WatchKind::Create, &sub_path.join("inner.txt"));
    let batch = rx.recv_timeout(Duration::from_secs(1)).expect("sub notice");
    assert_eq!(
        batch.changes,
        vec![ExplorerFolderChange {
            path: sub,
            gone: false,
        }],
        "only the changed watched folder is named"
    );

    fire(&state, WatchKind::Create, &root_path.join("top.txt"));
    let batch = rx
        .recv_timeout(Duration::from_secs(1))
        .expect("root notice");
    assert_eq!(
        batch.changes,
        vec![ExplorerFolderChange {
            path: root,
            gone: false,
        }]
    );
}

#[test]
fn r5_r6_removed_watched_folder_is_reported_gone() {
    let (watcher, _factory, state, rx) = fake_watcher();
    let dir = tempdir().expect("temp dir");
    let root_path = dir.path().to_path_buf();
    let sub_path = root_path.join("expanded");
    fs::create_dir_all(&sub_path).expect("expanded folder");
    let root = root_path.to_string_lossy().to_string();
    let sub = sub_path.to_string_lossy().to_string();

    watcher
        .reconfigure(&[root.clone(), sub.clone()])
        .expect("watch root and expanded folder");
    wait_watched(&watcher, &[root.clone(), sub.clone()]);

    fs::remove_dir(&sub_path).expect("remove expanded folder externally");
    fire(&state, WatchKind::Remove, &sub_path);

    let batch = rx
        .recv_timeout(Duration::from_secs(1))
        .expect("gone notice");
    let by_path: HashMap<String, bool> = batch
        .changes
        .iter()
        .map(|change| (change.path.clone(), change.gone))
        .collect();
    assert_eq!(
        by_path.get(&root),
        Some(&false),
        "the parent folder still exists"
    );
    assert_eq!(by_path.get(&sub), Some(&true), "the removed folder is gone");
}

#[test]
fn r1_r6_real_watcher_reports_create_rename_delete_within_one_second() {
    let dir = tempdir().expect("temp dir");
    let root = dir.path().to_string_lossy().to_string();
    let (watcher, rx) = real_watcher();
    watcher.reconfigure(&[root.clone()]).expect("watch root");
    wait_watched(&watcher, &[root.clone()]);

    let file = dir.path().join("alpha.txt");
    fs::write(&file, b"x").expect("create file");
    let batch = rx
        .recv_timeout(Duration::from_secs(1))
        .expect("create notice within 1 second");
    assert!(batch
        .changes
        .iter()
        .any(|change| change.path.eq_ignore_ascii_case(&root) && !change.gone));

    drain(&rx, Duration::from_millis(80));
    let renamed = dir.path().join("beta.txt");
    fs::rename(&file, &renamed).expect("rename file");
    let batch = rx
        .recv_timeout(Duration::from_secs(1))
        .expect("rename notice within 1 second");
    assert!(batch
        .changes
        .iter()
        .any(|change| change.path.eq_ignore_ascii_case(&root)));

    drain(&rx, Duration::from_millis(80));
    fs::remove_file(&renamed).expect("delete file");
    let batch = rx
        .recv_timeout(Duration::from_secs(1))
        .expect("delete notice within 1 second");
    assert!(batch
        .changes
        .iter()
        .any(|change| change.path.eq_ignore_ascii_case(&root)));
}

#[test]
fn r1_r2_real_change_in_expanded_subfolder_notifies_that_level() {
    let dir = tempdir().expect("temp dir");
    let root_path = dir.path().to_path_buf();
    let sub_path = root_path.join("sub");
    fs::create_dir_all(&sub_path).expect("sub folder");
    let root = root_path.to_string_lossy().to_string();
    let sub = sub_path.to_string_lossy().to_string();
    let (watcher, rx) = real_watcher();
    watcher
        .reconfigure(&[root.clone(), sub.clone()])
        .expect("watch root and expanded sub");
    wait_watched(&watcher, &[root.clone(), sub.clone()]);
    drain(&rx, Duration::from_millis(120));

    fs::write(sub_path.join("inner.txt"), b"x").expect("create inside sub");
    let batch = rx
        .recv_timeout(Duration::from_secs(1))
        .expect("subfolder notice within 1 second");
    assert!(batch
        .changes
        .iter()
        .any(|change| change.path.eq_ignore_ascii_case(&sub) && !change.gone));
    assert!(
        !batch
            .changes
            .iter()
            .any(|change| change.path.eq_ignore_ascii_case(&root)),
        "a non-recursive root watch is not notified for a nested file"
    );
}

#[test]
fn r3_real_content_write_to_existing_file_triggers_no_notice() {
    let dir = tempdir().expect("temp dir");
    let root = dir.path().to_string_lossy().to_string();
    let existing = dir.path().join("existing.txt");
    fs::write(&existing, b"a").expect("existing file");
    let (watcher, rx) = real_watcher();
    watcher.reconfigure(&[root.clone()]).expect("watch root");
    wait_watched(&watcher, &[root.clone()]);
    drain(&rx, Duration::from_millis(200));

    fs::write(&existing, b"changed content in place").expect("write in place");
    assert!(
        rx.recv_timeout(Duration::from_millis(400)).is_err(),
        "an in-place content write must not trigger a tree re-read"
    );

    let created = dir.path().join("new.txt");
    fs::write(&created, b"x").expect("create new file");
    let batch = rx
        .recv_timeout(Duration::from_secs(1))
        .expect("a create still triggers within 1 second");
    assert!(batch
        .changes
        .iter()
        .any(|change| change.path.eq_ignore_ascii_case(&root)));
}

#[test]
fn r2_r7_real_reconfigure_and_empty_set_release_removed_watches() {
    let dir = tempdir().expect("temp dir");
    let root_path = dir.path().to_path_buf();
    let sub_path = root_path.join("sub");
    fs::create_dir_all(&sub_path).expect("sub folder");
    let root = root_path.to_string_lossy().to_string();
    let sub = sub_path.to_string_lossy().to_string();
    let (watcher, rx) = real_watcher();
    watcher
        .reconfigure(&[root.clone(), sub.clone()])
        .expect("watch root and sub");
    wait_watched(&watcher, &[root.clone(), sub]);

    watcher.reconfigure(&[root.clone()]).expect("collapse sub");
    wait_watched(&watcher, &[root.clone()]);
    drain(&rx, Duration::from_millis(200));
    fs::write(sub_path.join("inner.txt"), b"x").expect("write inside collapsed sub");
    assert!(
        rx.recv_timeout(Duration::from_millis(400)).is_err(),
        "a collapsed folder is no longer watched"
    );

    watcher
        .reconfigure(&[])
        .expect("drive list shows no folders");
    wait_watched(&watcher, &[]);
    drain(&rx, Duration::from_millis(200));
    fs::write(root_path.join("after.txt"), b"x").expect("write in root");
    assert!(
        rx.recv_timeout(Duration::from_millis(400)).is_err(),
        "the drive list watches no folder"
    );
}

#[test]
fn r3_r8_real_change_after_activity_appears_within_one_second() {
    let dir = tempdir().expect("temp dir");
    let root = dir.path().to_string_lossy().to_string();
    let (watcher, rx) = real_watcher();
    watcher.reconfigure(&[root.clone()]).expect("watch root");
    wait_watched(&watcher, &[root.clone()]);
    drain(&rx, Duration::from_millis(120));

    for i in 0..10 {
        fs::write(dir.path().join(format!("burst{i}.txt")), b"x").expect("write burst file");
    }
    drain(&rx, Duration::from_millis(250));

    let last = dir.path().join("final.txt");
    fs::write(&last, b"x").expect("write final file");
    let started = Instant::now();
    let batch = rx
        .recv_timeout(Duration::from_secs(1))
        .expect("settled notice within 1 second");
    assert!(started.elapsed() <= Duration::from_secs(1));
    assert!(batch
        .changes
        .iter()
        .any(|change| change.path.eq_ignore_ascii_case(&root)));
}

#[test]
fn r6_r9_watch_dependency_and_adapter_are_where_the_design_puts_them() {
    let cargo = include_str!("../Cargo.toml");
    assert!(
        cargo
            .lines()
            .any(|line| line.trim_start().starts_with("notify =")),
        "the notify crate is declared as the watch dependency"
    );
    let lib = include_str!("../src/lib.rs");
    assert!(lib.contains("explorer_watch"));
    assert!(lib.contains("\"explorer-fs-changed\""));
    assert!(lib.contains("tauri::EventTarget::webview(\"main\")"));
    assert!(
        !lib.contains("RecommendedWatcher") && !lib.contains("DEBOUNCE"),
        "lib.rs receives only minimal adapter wiring, not watcher logic"
    );
}

#[test]
fn r6_r9_explorer_notices_target_only_the_main_webview() {
    let lib = include_str!("../src/lib.rs");
    assert_eq!(
        lib.matches("\"explorer-fs-changed\"").count(),
        1,
        "the explorer change event is emitted from exactly one place"
    );
    let start = lib
        .find("let explorer_emit:")
        .expect("lib.rs wires the explorer change emitter");
    let rest = &lib[start..];
    let end = rest
        .find("features::explorer::watch::FolderWatcher::new(")
        .expect("the explorer emitter feeds the managed FolderWatcher");
    let emitter = &rest[..end];

    let emit_call = emitter
        .find(".emit_to(")
        .expect("explorer notices use targeted emit_to, never a broadcast emit");
    let after_call = &emitter[emit_call..];
    let target = after_call
        .find("tauri::EventTarget::webview(\"main\")")
        .expect("the explorer notice target is the main webview only");
    let event = after_call
        .find("\"explorer-fs-changed\"")
        .expect("the explorer emitter sends the explorer-fs-changed event");
    assert!(
        target < event,
        "explorer-fs-changed is the event of the main-webview emit_to call"
    );
    assert!(
        !emitter.contains(".emit("),
        "explorer notices must not broadcast with emit()"
    );
    for wrong_target in [
        "EventTarget::any()",
        "EventTarget::app()",
        "EventTarget::window(",
        "EventTarget::webview(\"browser",
    ] {
        assert!(
            !emitter.contains(wrong_target),
            "a browser child webview must never receive explorer-fs-changed: found {wrong_target}"
        );
    }
}

#[test]
fn r6_module_docs_describe_watched_scope_and_lifecycle() {
    let docs = include_str!("../src/features/explorer/mod.rs");
    let header = docs
        .lines()
        .take_while(|line| line.starts_with("//!"))
        .collect::<Vec<_>>()
        .join("\n")
        .to_lowercase();
    assert!(
        !header.contains("unwatched") && !header.contains("not watched"),
        "the explorer module docs must no longer claim the module is unwatched"
    );
    assert!(
        header.contains("folders currently shown") && header.contains("root"),
        "the module docs describe the watched scope: the root and shown expanded folders"
    );
    assert!(
        header.contains("bursts are coalesced") && header.contains("change notices"),
        "the module docs describe coalesced change notices to the main window"
    );
    assert!(
        header.contains("released when folders stop being shown")
            && header.contains("window closes"),
        "the module docs describe the watcher and timer lifecycle release rules"
    );
    assert!(
        header.contains("existing listing path"),
        "the module docs describe that the window re-reads through the existing listing path"
    );
}
