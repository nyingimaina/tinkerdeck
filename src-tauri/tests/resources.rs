#![cfg(windows)]

//! The resource monitor core (R6, R10, A1, A2): process-tree attribution, CPU/memory sampling,
//! unavailable/recovery, disable/resume, the real Windows process source and the runtime's live
//! terminal pids.

use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tinkerdeck_lib::features::resources::sample::WindowsProcessSource;
use tinkerdeck_lib::features::resources::{
    attribute_processes, ProcessCounters, ProcessRow, ProcessSource, ResourceMonitor,
    ResourceUsage, UsageState, SAMPLE_INTERVAL,
};
use tinkerdeck_lib::model::TerminalDef;
use tinkerdeck_lib::runtime::{Runtime, StatePayload, Terminal};
use tinkerdeck_lib::state::TermState;

fn row(pid: u32, parent_pid: u32) -> ProcessRow {
    ProcessRow { pid, parent_pid }
}

fn counters(cpu_time_100ns: u64, working_set_bytes: u64) -> ProcessCounters {
    ProcessCounters {
        cpu_time_100ns,
        working_set_bytes,
    }
}

#[derive(Default)]
struct FakeState {
    rows: Vec<ProcessRow>,
    counters: HashMap<u32, ProcessCounters>,
    processors: u32,
    fail: bool,
    calls: usize,
}

struct FakeSource {
    state: Arc<Mutex<FakeState>>,
}

impl ProcessSource for FakeSource {
    fn processes(&self) -> Result<Vec<ProcessRow>, String> {
        let mut state = self.state.lock();
        state.calls += 1;
        if state.fail {
            return Err("snapshot failed".into());
        }
        Ok(state.rows.clone())
    }

    fn counters(&self, pid: u32) -> Result<Option<ProcessCounters>, String> {
        Ok(self.state.lock().counters.get(&pid).copied())
    }

    fn processors(&self) -> u32 {
        self.state.lock().processors.max(1)
    }
}

type Terminals = Arc<Mutex<Vec<(String, u32)>>>;
type Events = Arc<Mutex<Vec<ResourceUsage>>>;

fn fake_monitor(
    state: Arc<Mutex<FakeState>>,
    terminals: Terminals,
    events: Events,
    interval: Duration,
) -> ResourceMonitor {
    ResourceMonitor::new(
        Arc::new(FakeSource { state }),
        100,
        Arc::new(move || terminals.lock().clone()),
        Arc::new(move |usage| events.lock().push(usage)),
        interval,
    )
}

fn wait_for(condition: impl Fn() -> bool, secs: u64, what: &str) {
    let started = Instant::now();
    while !condition() {
        assert!(
            started.elapsed() < Duration::from_secs(secs),
            "timed out waiting for {what}"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn wait_state(terminal: &Arc<Terminal>, wanted: TermState, secs: u64) {
    let started = Instant::now();
    while terminal.state() != wanted {
        assert!(
            started.elapsed() < Duration::from_secs(secs),
            "timed out waiting for {wanted:?}, state is {:?}",
            terminal.state()
        );
        std::thread::sleep(Duration::from_millis(25));
    }
}

#[test]
fn a2_monitor_attributes_terminal_descendants_to_the_workspace_and_rest_to_the_base_group() {
    let rows = vec![
        row(100, 0),
        row(101, 100),
        row(200, 100),
        row(201, 200),
        row(202, 201),
        row(300, 100),
        row(301, 300),
        row(999, 50),
    ];
    let got = attribute_processes(
        &rows,
        100,
        &[("ws-a".to_string(), 200), ("ws-b".to_string(), 300)],
    );
    let map: HashMap<u32, Option<String>> = got.into_iter().collect();
    assert_eq!(map.get(&100), Some(&None), "app process is base");
    assert_eq!(map.get(&101), Some(&None), "WebView2 is base");
    for pid in [200, 201, 202] {
        assert_eq!(
            map.get(&pid),
            Some(&Some("ws-a".to_string())),
            "pid {pid} belongs to its terminal's workspace"
        );
    }
    for pid in [300, 301] {
        assert_eq!(
            map.get(&pid),
            Some(&Some("ws-b".to_string())),
            "pid {pid} belongs to its terminal's workspace"
        );
    }
    assert!(
        !map.contains_key(&999),
        "a process outside the app's tree is not counted"
    );
}

#[test]
fn a2_runtime_live_pids_lists_running_terminal_and_console_and_is_empty_when_stopped() {
    let rt = Runtime::new(Arc::new(|_: StatePayload| {}));
    assert!(rt.live_pids().is_empty(), "nothing running yet");
    let dir = tempfile::tempdir().expect("dir");
    let root = dir.path().display().to_string();
    let terminal = TerminalDef {
        id: "dev".into(),
        name: "Dev".into(),
        cwd: ".".into(),
        command: "ping -n 60 127.0.0.1".into(),
        ..Default::default()
    };
    let console = TerminalDef {
        id: "console-ws-b:1".into(),
        name: "Console 1".into(),
        cwd: ".".into(),
        command: "ping -n 60 127.0.0.1".into(),
        ..Default::default()
    };
    rt.start("ws-a", &root, &terminal, "powershell.exe");
    rt.start("ws-b", &root, &console, "powershell.exe");
    let t = rt.get("dev").expect("terminal");
    let c = rt.get("console-ws-b:1").expect("console");
    wait_state(&t, TermState::Running, 15);
    wait_state(&c, TermState::Running, 15);

    let live = rt.live_pids();
    assert_eq!(
        live.len(),
        2,
        "one pair per running terminal/Console: {live:?}"
    );
    let by_workspace: HashMap<String, u32> = live.into_iter().collect();
    let source = WindowsProcessSource;
    let terminal_pid = *by_workspace.get("ws-a").expect("terminal workspace pid");
    let console_pid = *by_workspace.get("ws-b").expect("console workspace pid");
    assert_ne!(terminal_pid, 0);
    assert_ne!(console_pid, 0);
    assert_ne!(terminal_pid, console_pid);
    assert!(
        source
            .counters(terminal_pid)
            .expect("read terminal pid")
            .is_some(),
        "the reported terminal pid is a live process"
    );
    assert!(
        source
            .counters(console_pid)
            .expect("read console pid")
            .is_some(),
        "the reported Console pid is a live process"
    );

    rt.stop(&t);
    rt.stop(&c);
    assert!(
        rt.live_pids().is_empty(),
        "stopping the processes leaves no live pids"
    );
}

#[test]
fn a2_monitor_reads_terminal_pids_every_tick_and_attributes_their_descendants() {
    let state = Arc::new(Mutex::new(FakeState {
        rows: vec![row(100, 0), row(101, 100), row(200, 100), row(201, 200)],
        counters: HashMap::from([
            (100, counters(0, 1000)),
            (101, counters(0, 200)),
            (200, counters(0, 300)),
            (201, counters(0, 400)),
        ]),
        processors: 4,
        fail: false,
        calls: 0,
    }));
    let terminals: Terminals = Arc::new(Mutex::new(vec![("ws-a".to_string(), 200)]));
    let events: Events = Arc::new(Mutex::new(Vec::new()));
    let monitor = fake_monitor(
        state.clone(),
        terminals.clone(),
        events.clone(),
        Duration::from_secs(2),
    );

    let t0 = Instant::now();
    monitor.sample_tick(t0);
    assert_eq!(
        monitor.reading().state,
        UsageState::Measuring,
        "baseline only"
    );

    state.lock().counters.insert(200, counters(10_000_000, 300));
    state.lock().counters.insert(201, counters(10_000_000, 400));
    monitor.sample_tick(t0 + Duration::from_secs(2));
    let ready = monitor.reading();
    assert_eq!(ready.state, UsageState::Ready);
    assert!((ready.total.cpu_percent - 25.0).abs() < 0.001, "{ready:?}");
    assert_eq!(ready.total.memory_bytes, 1900);
    assert_eq!(ready.breakdown.len(), 2, "{ready:?}");
    assert_eq!(ready.breakdown[0].workspace_id.as_deref(), Some("ws-a"));
    assert_eq!(ready.breakdown[0].memory_bytes, 700);
    assert!((ready.breakdown[0].cpu_percent - 25.0).abs() < 0.001);
    assert_eq!(ready.breakdown[1].workspace_id, None, "base row last");
    assert_eq!(ready.breakdown[1].memory_bytes, 1200);

    // The terminal stopped: on the next tick the runtime reports no live pids and the same
    // processes must now fall into the base group.
    terminals.lock().clear();
    state.lock().rows = vec![row(100, 0), row(101, 100), row(200, 100), row(201, 200)];
    monitor.sample_tick(t0 + Duration::from_secs(4));
    let after = monitor.reading();
    assert_eq!(after.state, UsageState::Ready);
    assert_eq!(after.breakdown.len(), 1, "{after:?}");
    assert_eq!(after.breakdown[0].workspace_id, None);
    assert_eq!(after.breakdown[0].memory_bytes, 1900);
    assert_eq!(after.total.memory_bytes, 1900);
}

#[test]
fn r6_monitor_computes_cpu_from_the_previous_tick_and_replaces_the_sample() {
    let state = Arc::new(Mutex::new(FakeState {
        rows: vec![row(100, 0), row(101, 100), row(200, 100), row(201, 200)],
        counters: HashMap::from([
            (100, counters(0, 1000)),
            (101, counters(0, 2000)),
            (200, counters(0, 300)),
            (201, counters(0, 400)),
        ]),
        processors: 4,
        fail: false,
        calls: 0,
    }));
    let terminals: Terminals = Arc::new(Mutex::new(vec![("ws-a".to_string(), 200)]));
    let events: Events = Arc::new(Mutex::new(Vec::new()));
    let monitor = fake_monitor(
        state.clone(),
        terminals,
        events.clone(),
        Duration::from_secs(2),
    );

    let t0 = Instant::now();
    monitor.sample_tick(t0);
    state.lock().counters.insert(200, counters(10_000_000, 300));
    state.lock().counters.insert(201, counters(10_000_000, 400));
    monitor.sample_tick(t0 + Duration::from_secs(2));
    let first = monitor.reading();
    assert_eq!(first.state, UsageState::Ready);
    assert!((first.total.cpu_percent - 25.0).abs() < 0.001, "{first:?}");
    assert_eq!(first.total.memory_bytes, 3700);
    assert_eq!(first.breakdown.len(), 2);
    assert_eq!(first.breakdown[0].workspace_id.as_deref(), Some("ws-a"));
    assert_eq!(first.breakdown[0].memory_bytes, 700);
    assert_eq!(first.breakdown[1].workspace_id, None);
    assert_eq!(first.breakdown[1].memory_bytes, 3000);
    assert_eq!(
        events.lock().last().map(|u| u.state),
        Some(UsageState::Ready)
    );

    // The child exits and the remaining terminal uses another second of CPU: the next reading
    // replaces the previous one instead of accumulating history.
    state.lock().rows = vec![row(100, 0), row(101, 100), row(200, 100)];
    state.lock().counters.remove(&201);
    state.lock().counters.insert(200, counters(20_000_000, 350));
    monitor.sample_tick(t0 + Duration::from_secs(4));
    let second = monitor.reading();
    assert_eq!(second.state, UsageState::Ready);
    assert!(
        (second.total.cpu_percent - 12.5).abs() < 0.001,
        "{second:?}"
    );
    assert_eq!(second.total.memory_bytes, 3350);
    assert_eq!(second.breakdown.len(), 2);
    assert_eq!(second.breakdown[0].memory_bytes, 350);
    assert_eq!(second.breakdown[1].memory_bytes, 3000);
}

#[test]
fn r6_short_lived_child_counts_cpu_while_it_runs_and_disappears_after_exit() {
    let state = Arc::new(Mutex::new(FakeState {
        rows: vec![row(100, 0), row(101, 100), row(200, 100)],
        counters: HashMap::from([
            (100, counters(0, 1000)),
            (101, counters(0, 2000)),
            (200, counters(0, 100)),
        ]),
        processors: 4,
        fail: false,
        calls: 0,
    }));
    let terminals: Terminals = Arc::new(Mutex::new(vec![("ws-a".to_string(), 200)]));
    let events: Events = Arc::new(Mutex::new(Vec::new()));
    let monitor = fake_monitor(state.clone(), terminals, events, Duration::from_secs(2));

    let t0 = Instant::now();
    monitor.sample_tick(t0);

    // A git/docker probe appears for a single tick under the terminal: its lifetime CPU counts.
    state.lock().rows.push(row(300, 200));
    state.lock().counters.insert(300, counters(5_000_000, 400));
    monitor.sample_tick(t0 + Duration::from_secs(2));
    let child = monitor.reading();
    assert_eq!(child.state, UsageState::Ready);
    assert!(
        (child.total.cpu_percent - 6.25).abs() < 0.001,
        "the new child's CPU is not dropped: {child:?}"
    );
    assert_eq!(child.total.memory_bytes, 3500);
    assert_eq!(child.breakdown[0].workspace_id.as_deref(), Some("ws-a"));
    assert!((child.breakdown[0].cpu_percent - 6.25).abs() < 0.001);
    assert_eq!(child.breakdown[0].memory_bytes, 500);

    // The probe exits: it is gone from the totals and the breakdown on the next tick.
    state.lock().rows.retain(|row| row.pid != 300);
    state.lock().counters.remove(&300);
    monitor.sample_tick(t0 + Duration::from_secs(4));
    let gone = monitor.reading();
    assert_eq!(gone.state, UsageState::Ready);
    assert_eq!(gone.total.cpu_percent, 0.0);
    assert_eq!(gone.total.memory_bytes, 3100);
    assert_eq!(gone.breakdown[0].memory_bytes, 100);
}

#[test]
fn r6_monitor_reports_unavailable_on_failure_and_recovers_on_a_later_tick() {
    let state = Arc::new(Mutex::new(FakeState {
        rows: vec![row(100, 0)],
        counters: HashMap::from([(100, counters(0, 1000))]),
        processors: 1,
        fail: true,
        calls: 0,
    }));
    let terminals: Terminals = Arc::new(Mutex::new(Vec::new()));
    let events: Events = Arc::new(Mutex::new(Vec::new()));
    let monitor = fake_monitor(
        state.clone(),
        terminals,
        events.clone(),
        Duration::from_secs(2),
    );

    let t0 = Instant::now();
    monitor.sample_tick(t0);
    let failed = monitor.reading();
    assert_eq!(failed.state, UsageState::Unavailable);
    assert_eq!(failed.total.cpu_percent, 0.0);
    assert_eq!(failed.total.memory_bytes, 0);
    assert!(failed.breakdown.is_empty());
    assert_eq!(events.lock().len(), 1);
    assert_eq!(events.lock()[0].state, UsageState::Unavailable);

    // The source recovers: a fresh baseline then a real reading, without restarting the monitor.
    state.lock().fail = false;
    monitor.sample_tick(t0 + Duration::from_secs(2));
    assert_eq!(
        monitor.reading().state,
        UsageState::Unavailable,
        "baseline after failure"
    );
    state
        .lock()
        .counters
        .insert(100, counters(10_000_000, 1200));
    monitor.sample_tick(t0 + Duration::from_secs(4));
    let recovered = monitor.reading();
    assert_eq!(recovered.state, UsageState::Ready);
    assert!(
        (recovered.total.cpu_percent - 50.0).abs() < 0.001,
        "{recovered:?}"
    );
    assert_eq!(recovered.total.memory_bytes, 1200);
    assert_eq!(
        events.lock().last().map(|u| u.state),
        Some(UsageState::Ready)
    );
}

#[test]
fn r6_disabling_stops_sampling_clears_the_baseline_and_resuming_measures_afresh() {
    let state = Arc::new(Mutex::new(FakeState {
        rows: vec![row(100, 0)],
        counters: HashMap::from([(100, counters(0, 1000))]),
        processors: 1,
        fail: false,
        calls: 0,
    }));
    let terminals: Terminals = Arc::new(Mutex::new(Vec::new()));
    let events: Events = Arc::new(Mutex::new(Vec::new()));
    let monitor = fake_monitor(
        state.clone(),
        terminals,
        events.clone(),
        Duration::from_secs(2),
    );

    let t0 = Instant::now();
    monitor.sample_tick(t0);
    state
        .lock()
        .counters
        .insert(100, counters(10_000_000, 1000));
    monitor.sample_tick(t0 + Duration::from_secs(2));
    assert_eq!(monitor.reading().state, UsageState::Ready);
    let event_count = events.lock().len();

    monitor.set_enabled(false);
    assert_eq!(monitor.reading().state, UsageState::Measuring);
    let calls_before = state.lock().calls;
    monitor.sample_tick(t0 + Duration::from_secs(4));
    assert_eq!(
        state.lock().calls,
        calls_before,
        "disabled monitor does no work"
    );
    assert_eq!(
        events.lock().len(),
        event_count,
        "disabled monitor emits nothing"
    );

    monitor.set_enabled(true);
    assert_eq!(monitor.reading().state, UsageState::Measuring);
    assert_eq!(events.lock().len(), event_count + 1);
    assert_eq!(
        events.lock().last().map(|u| u.state),
        Some(UsageState::Measuring)
    );

    // Time ran on while disabled: the fresh baseline means only the CPU used after enabling
    // counts, not the whole pause.
    state
        .lock()
        .counters
        .insert(100, counters(100_000_000, 1000));
    monitor.sample_tick(t0 + Duration::from_secs(6));
    assert_eq!(monitor.reading().state, UsageState::Measuring);
    state
        .lock()
        .counters
        .insert(100, counters(110_000_000, 1000));
    monitor.sample_tick(t0 + Duration::from_secs(8));
    let resumed = monitor.reading();
    assert_eq!(resumed.state, UsageState::Ready);
    assert!(
        (resumed.total.cpu_percent - 50.0).abs() < 0.001,
        "{resumed:?}"
    );
}

#[test]
fn r6_monitor_thread_samples_on_its_interval_and_parks_while_disabled() {
    let state = Arc::new(Mutex::new(FakeState {
        rows: vec![row(100, 0)],
        counters: HashMap::from([(100, counters(0, 1000))]),
        processors: 1,
        fail: false,
        calls: 0,
    }));
    let terminals: Terminals = Arc::new(Mutex::new(Vec::new()));
    let events: Events = Arc::new(Mutex::new(Vec::new()));
    let monitor = Arc::new(fake_monitor(
        state.clone(),
        terminals,
        events.clone(),
        Duration::from_millis(25),
    ));
    monitor.start().expect("start monitor thread");
    wait_for(
        || {
            events
                .lock()
                .iter()
                .any(|usage| usage.state == UsageState::Ready)
        },
        5,
        "the first Ready sample",
    );

    monitor.set_enabled(false);
    std::thread::sleep(Duration::from_millis(40));
    let calls_before = state.lock().calls;
    std::thread::sleep(Duration::from_millis(120));
    assert_eq!(
        state.lock().calls,
        calls_before,
        "the parked thread does no work"
    );

    monitor.set_enabled(true);
    let ready_count = events
        .lock()
        .iter()
        .filter(|usage| usage.state == UsageState::Ready)
        .count();
    wait_for(
        || {
            events
                .lock()
                .iter()
                .filter(|usage| usage.state == UsageState::Ready)
                .count()
                > ready_count
        },
        5,
        "a Ready sample after re-enabling",
    );
}

#[test]
fn a1_windows_process_source_reads_processes_cpu_time_and_working_set() {
    let source = WindowsProcessSource;
    let rows = source.processes().expect("toolhelp snapshot");
    let me = std::process::id();
    assert!(
        rows.iter().any(|row| row.pid == me),
        "the current process is in the snapshot"
    );
    let counts = source
        .counters(me)
        .expect("process counters")
        .expect("current process counters");
    assert!(counts.working_set_bytes > 0, "working set is readable");
    let _ = counts.cpu_time_100ns;
    assert!(source.processors() >= 1);
    assert_eq!(source.counters(0).expect("pid 0 is skipped"), None);
}

#[test]
fn a1_cargo_enables_only_the_two_windows_process_status_features() {
    let cargo = include_str!("../Cargo.toml");
    assert!(cargo.contains("\"Win32_System_ProcessStatus\""));
    assert!(cargo.contains("\"Win32_System_Diagnostics_ToolHelp\""));

    let mut section = "";
    let mut crates: Vec<(String, String)> = Vec::new();
    for line in cargo.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            section = &trimmed[1..trimmed.len() - 1];
            continue;
        }
        let is_dep_section = matches!(
            section,
            "dependencies"
                | "build-dependencies"
                | "dev-dependencies"
                | "target.'cfg(windows)'.dependencies"
        );
        if !is_dep_section || trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if let Some((name, _)) = trimmed.split_once(" = ") {
            crates.push((section.to_string(), name.trim().to_string()));
        }
    }
    crates.sort();

    let expected: Vec<(String, String)> = {
        let mut rows: Vec<(String, String)> = Vec::new();
        for name in [
            "tauri",
            "tauri-plugin-dialog",
            "tauri-plugin-notification",
            "tauri-plugin-single-instance",
            "portable-pty",
            "serde",
            "serde_json",
            "uuid",
            "parking_lot",
            "anyhow",
            "ureq",
            "sha2",
            "ed25519-dalek",
            "base64",
            "regex",
            "zip",
            "trash",
            "notify",
        ] {
            rows.push(("dependencies".to_string(), name.to_string()));
        }
        rows.push((
            "target.'cfg(windows)'.dependencies".to_string(),
            "windows-sys".to_string(),
        ));
        rows.push(("build-dependencies".to_string(), "tauri-build".to_string()));
        rows.push(("dev-dependencies".to_string(), "tempfile".to_string()));
        rows.sort();
        rows
    };
    assert_eq!(
        crates, expected,
        "no crate may be added or removed; windows-sys features are the only allowed change"
    );

    let start = cargo
        .find("windows-sys = ")
        .expect("windows-sys dependency");
    let block = &cargo[start..];
    let features_start = block.find("features = [").expect("features list");
    let features_end = features_start + block[features_start..].find(']').expect("features end");
    let names: Vec<&str> = block[features_start..features_end]
        .split('"')
        .filter(|part| part.starts_with("Win32_"))
        .collect();
    assert_eq!(
        names.len(),
        8,
        "six existing features plus the two process-status features: {names:?}"
    );
}

#[test]
fn r6_production_sample_interval_is_two_seconds_and_wired_into_the_monitor() {
    assert_eq!(
        SAMPLE_INTERVAL,
        Duration::from_secs(2),
        "R6 samples the process tree every 2 seconds"
    );

    const LIB: &str = include_str!("../src/lib.rs");
    let wiring_start = LIB
        .find("features::resources::ResourceMonitor::new(")
        .expect("lib.rs builds the production resource monitor");
    let wiring_rest = &LIB[wiring_start..];
    let wiring_end = wiring_rest
        .find("));")
        .expect("the ResourceMonitor::new call closes");
    let wiring = &wiring_rest[..wiring_end];
    assert!(
        !wiring.contains("Duration"),
        "lib.rs does not override the interval with a literal duration: {wiring}"
    );
    let args = wiring
        .strip_prefix("features::resources::ResourceMonitor::new(")
        .expect("the monitor call starts at the located constructor")
        .trim()
        .trim_end_matches(',')
        .trim();
    assert_eq!(
        args.rsplit(',').next().map(str::trim),
        Some("features::resources::SAMPLE_INTERVAL"),
        "the production monitor is constructed with the 2-second SAMPLE_INTERVAL: {wiring}"
    );
}

#[test]
fn a2_monitor_reaches_runtime_live_pids_each_tick() {
    let calls = Arc::new(AtomicUsize::new(0));
    let counter = calls.clone();
    let pids_source: Arc<dyn Fn() -> Vec<(String, u32)> + Send + Sync> = Arc::new(move || {
        counter.fetch_add(1, Ordering::SeqCst);
        Vec::new()
    });
    let state = Arc::new(Mutex::new(FakeState {
        rows: vec![row(100, 0)],
        counters: HashMap::new(),
        processors: 1,
        fail: false,
        calls: 0,
    }));
    let monitor = ResourceMonitor::new(
        Arc::new(FakeSource { state }),
        100,
        pids_source,
        Arc::new(|_| {}),
        Duration::from_secs(2),
    );
    let t0 = Instant::now();
    monitor.sample_tick(t0);
    monitor.sample_tick(t0 + Duration::from_secs(2));
    assert_eq!(
        calls.load(Ordering::SeqCst),
        2,
        "pairs are read on every tick"
    );
}
