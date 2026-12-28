//! Whole-process-tree resource usage for Tinkerdeck (R6, R7, R10, A1, A2).
//!
//! One process-lifetime thread samples the OS once every [`SAMPLE_INTERVAL`] (2 s): one process
//! snapshot, the live terminal pids from the runtime, the counters of the pids in the tree only,
//! and the result replaces the previous reading. There is no history. When the preference is
//! switched off the thread waits on a condvar and the previous-tick map is cleared, so switching
//! it back on starts with a fresh baseline and a `Measuring` reading.

pub mod commands;
pub mod sample;

use parking_lot::{Condvar, Mutex};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// How often a live sample replaces the stored one (R6).
pub const SAMPLE_INTERVAL: Duration = Duration::from_secs(2);

/// One process from a ToolHelp-style snapshot.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProcessRow {
    pub pid: u32,
    pub parent_pid: u32,
}

/// Raw process counters as the operating system reports them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProcessCounters {
    /// User plus kernel CPU time in 100-nanosecond units (`GetProcessTimes`).
    pub cpu_time_100ns: u64,
    /// Working-set size in bytes (`GetProcessMemoryInfo`).
    pub working_set_bytes: u64,
}

/// What the monitor reads from the operating system; tests substitute a fake source (A1).
pub trait ProcessSource: Send + Sync {
    /// One snapshot of every process and its parent.
    fn processes(&self) -> Result<Vec<ProcessRow>, String>;
    /// CPU time and working-set memory of one process, or `None` when it has already exited.
    fn counters(&self, pid: u32) -> Result<Option<ProcessCounters>, String>;
    /// Logical processors used to normalise CPU percentage.
    fn processors(&self) -> u32;
}

/// The live terminal pids, read from the runtime on every tick (A2).
pub type TerminalPids = Arc<dyn Fn() -> Vec<(String, u32)> + Send + Sync>;

/// Sends each new reading to the window; tests record the events instead.
pub type UsageEmitter = Arc<dyn Fn(ResourceUsage) + Send + Sync>;

/// Whether the current reading has numbers, is waiting for its first sample, or failed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum UsageState {
    Measuring,
    Ready,
    Unavailable,
}

/// A CPU percentage and memory size pair.
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageFigures {
    pub cpu_percent: f64,
    pub memory_bytes: u64,
}

/// One row of the breakdown. `workspace_id` is `None` for the separate Tinkerdeck base group:
/// processes with no terminal ancestor (the app process, WebView2, the Hakiri sidecar and other
/// children that belong to no workspace).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupUsage {
    pub workspace_id: Option<String>,
    pub cpu_percent: f64,
    pub memory_bytes: u64,
}

/// The current whole-tree reading and its per-group breakdown (R6, R10).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceUsage {
    pub state: UsageState,
    pub total: UsageFigures,
    pub breakdown: Vec<GroupUsage>,
}

impl ResourceUsage {
    fn empty(state: UsageState) -> ResourceUsage {
        ResourceUsage {
            state,
            total: UsageFigures::default(),
            breakdown: Vec::new(),
        }
    }

    /// Before the first reading exists (R10).
    pub fn measuring() -> ResourceUsage {
        ResourceUsage::empty(UsageState::Measuring)
    }

    /// A snapshot failed; a later tick keeps retrying so recovery works (R6, R10).
    pub fn unavailable() -> ResourceUsage {
        ResourceUsage::empty(UsageState::Unavailable)
    }
}

/// Attribute the process tree rooted at the app process plus every live terminal pid to a
/// workspace, returning `pid -> Some(workspace_id)` or `pid -> None` for the Tinkerdeck base group.
///
/// A process belongs to a workspace when it or one of its ancestors is a live terminal pid; the
/// nearest terminal ancestor wins. Processes outside the roots' descendant tree are left out.
pub fn attribute_processes(
    rows: &[ProcessRow],
    app_pid: u32,
    live_terminals: &[(String, u32)],
) -> Vec<(u32, Option<String>)> {
    let mut present: HashSet<u32> = HashSet::with_capacity(rows.len());
    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
    for row in rows {
        present.insert(row.pid);
        if row.parent_pid != 0 && row.parent_pid != row.pid {
            children.entry(row.parent_pid).or_default().push(row.pid);
        }
    }
    let terminals: HashMap<u32, &str> = live_terminals
        .iter()
        .map(|(workspace, pid)| (*pid, workspace.as_str()))
        .collect();
    let mut stack: Vec<(u32, Option<String>)> = Vec::new();
    if present.contains(&app_pid) {
        stack.push((app_pid, None));
    }
    for (workspace, pid) in live_terminals {
        if present.contains(pid) {
            stack.push((*pid, Some(workspace.clone())));
        }
    }
    let mut seen: HashSet<u32> = HashSet::with_capacity(rows.len());
    let mut out: Vec<(u32, Option<String>)> = Vec::new();
    while let Some((pid, inherited)) = stack.pop() {
        if !seen.insert(pid) {
            continue;
        }
        let workspace = terminals
            .get(&pid)
            .map(|workspace| (*workspace).to_string())
            .or(inherited);
        out.push((pid, workspace.clone()));
        if let Some(kids) = children.get(&pid) {
            for &kid in kids {
                stack.push((kid, workspace.clone()));
            }
        }
    }
    out.sort_by_key(|(pid, _)| *pid);
    out
}

struct Previous {
    at: Instant,
    cpu: HashMap<u32, u64>,
}

struct Inner {
    reading: ResourceUsage,
    previous: Option<Previous>,
    enabled: bool,
}

struct Capture {
    attributed: Vec<(u32, Option<String>)>,
    counters: HashMap<u32, ProcessCounters>,
}

/// Samples the whole tree on one background thread and publishes the latest reading (R6, A2).
pub struct ResourceMonitor {
    source: Arc<dyn ProcessSource>,
    app_pid: u32,
    terminal_pids: TerminalPids,
    emitter: UsageEmitter,
    interval: Duration,
    inner: Mutex<Inner>,
    wake: Condvar,
}

impl ResourceMonitor {
    pub fn new(
        source: Arc<dyn ProcessSource>,
        app_pid: u32,
        terminal_pids: TerminalPids,
        emitter: UsageEmitter,
        interval: Duration,
    ) -> ResourceMonitor {
        ResourceMonitor {
            source,
            app_pid,
            terminal_pids,
            emitter,
            interval: interval.max(Duration::from_millis(1)),
            inner: Mutex::new(Inner {
                reading: ResourceUsage::measuring(),
                previous: None,
                enabled: true,
            }),
            wake: Condvar::new(),
        }
    }

    /// The current reading for a first mount or a later poll (R6, R10).
    pub fn reading(&self) -> ResourceUsage {
        self.inner.lock().reading.clone()
    }

    /// Start or stop sampling. Disabling clears the previous-tick map and wakes the thread so it
    /// parks on the condvar; enabling starts again from a fresh baseline with `Measuring` (R6, R7).
    pub fn set_enabled(&self, enabled: bool) {
        let mut inner = self.inner.lock();
        if inner.enabled == enabled {
            return;
        }
        inner.enabled = enabled;
        inner.previous = None;
        inner.reading = ResourceUsage::measuring();
        if enabled {
            (self.emitter)(inner.reading.clone());
        }
        drop(inner);
        self.wake.notify_all();
    }

    /// Start the one process-lifetime sampling thread.
    pub fn start(self: &Arc<Self>) -> Result<(), String> {
        let monitor = Arc::clone(self);
        std::thread::Builder::new()
            .name("resources".into())
            .spawn(move || monitor.run_loop())
            .map(|_| ())
            .map_err(|e| format!("Could not start the resource monitor: {e}"))
    }

    fn run_loop(self: Arc<Self>) {
        loop {
            {
                let mut inner = self.inner.lock();
                while !inner.enabled {
                    self.wake.wait(&mut inner);
                }
            }
            self.sample_tick(Instant::now());
            let mut inner = self.inner.lock();
            let mut remaining = self.interval;
            while inner.enabled && !remaining.is_zero() {
                let started = Instant::now();
                self.wake.wait_for(&mut inner, remaining);
                remaining = remaining.saturating_sub(started.elapsed());
            }
        }
    }

    /// One sampling tick at `now`: the monitor thread calls this every interval and tests call it
    /// with a controlled clock.
    pub fn sample_tick(&self, now: Instant) {
        if !self.inner.lock().enabled {
            return;
        }
        let captured = self.capture();
        let mut inner = self.inner.lock();
        if !inner.enabled {
            inner.previous = None;
            return;
        }
        match captured {
            Err(_restart) => {
                inner.previous = None;
                let reading = ResourceUsage::unavailable();
                inner.reading = reading.clone();
                (self.emitter)(reading);
            }
            Ok(capture) => {
                if let Some(previous) = inner.previous.take() {
                    let reading = build_reading(&capture, &previous, now, self.source.processors());
                    inner.previous = Some(Previous {
                        at: now,
                        cpu: cpu_times(&capture),
                    });
                    inner.reading = reading.clone();
                    (self.emitter)(reading);
                } else {
                    inner.previous = Some(Previous {
                        at: now,
                        cpu: cpu_times(&capture),
                    });
                }
            }
        }
    }

    fn capture(&self) -> Result<Capture, String> {
        let rows = self.source.processes()?;
        let terminals = (self.terminal_pids)();
        let attributed = attribute_processes(&rows, self.app_pid, &terminals);
        let mut counters = HashMap::with_capacity(attributed.len());
        for &(pid, _) in &attributed {
            if let Some(values) = self.source.counters(pid)? {
                counters.insert(pid, values);
            }
        }
        Ok(Capture {
            attributed,
            counters,
        })
    }
}

fn cpu_times(capture: &Capture) -> HashMap<u32, u64> {
    capture
        .counters
        .iter()
        .map(|(pid, counters)| (*pid, counters.cpu_time_100ns))
        .collect()
}

fn build_reading(
    capture: &Capture,
    previous: &Previous,
    now: Instant,
    processors: u32,
) -> ResourceUsage {
    let elapsed = now.saturating_duration_since(previous.at).as_secs_f64();
    let processors = processors.max(1) as f64;
    let mut groups: BTreeMap<Option<String>, (f64, u64)> = BTreeMap::new();
    groups.insert(None, (0.0, 0));
    let mut total = UsageFigures::default();
    for (pid, workspace) in &capture.attributed {
        let Some(counters) = capture.counters.get(pid) else {
            continue;
        };
        let previous_cpu = previous
            .cpu
            .get(pid)
            .copied()
            .unwrap_or(counters.cpu_time_100ns);
        let delta = counters.cpu_time_100ns.saturating_sub(previous_cpu);
        let cpu_percent = percent(delta, elapsed, processors);
        let entry = groups.entry(workspace.clone()).or_insert((0.0, 0));
        entry.0 += cpu_percent;
        entry.1 = entry.1.saturating_add(counters.working_set_bytes);
        total.cpu_percent += cpu_percent;
        total.memory_bytes = total
            .memory_bytes
            .saturating_add(counters.working_set_bytes);
    }
    let mut breakdown = Vec::new();
    for (workspace, (cpu_percent, memory_bytes)) in &groups {
        if let Some(id) = workspace {
            breakdown.push(GroupUsage {
                workspace_id: Some(id.clone()),
                cpu_percent: *cpu_percent,
                memory_bytes: *memory_bytes,
            });
        }
    }
    if let Some((cpu_percent, memory_bytes)) = groups.get(&None) {
        breakdown.push(GroupUsage {
            workspace_id: None,
            cpu_percent: *cpu_percent,
            memory_bytes: *memory_bytes,
        });
    }
    ResourceUsage {
        state: UsageState::Ready,
        total,
        breakdown,
    }
}

fn percent(cpu_time_100ns: u64, elapsed_secs: f64, processors: f64) -> f64 {
    if elapsed_secs <= 0.0 || cpu_time_100ns == 0 {
        return 0.0;
    }
    let cpu_secs = cpu_time_100ns as f64 / 10_000_000.0;
    cpu_secs / (elapsed_secs * processors) * 100.0
}
