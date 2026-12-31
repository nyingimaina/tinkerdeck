//! Per-generation sidecar sessions (R3, A3, A4).
//!
//! Each generation is registered under the request id the window supplies. The session holds a
//! cancel flag and its own kill-on-close Windows job; the started child is assigned to that job, so
//! [`Registry::cancel`] ends the whole process tree at once and a blocked stdout read gets EOF.
//!
//! A cancel that arrives before the request registered is remembered, so the late registration
//! aborts before it spawns anything. The remembered set is bounded so a stream of unknown ids can
//! never grow it without limit.

use crate::job::Job;
use parking_lot::Mutex;
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};

/// How many cancel-before-begin ids are remembered. A window can only have a handful in flight.
const MAX_EARLY_CANCELS: usize = 64;

/// One generation in flight.
pub struct Session {
    cancelled: AtomicBool,
    job: Job,
}

impl Session {
    fn new(job: Job) -> Session {
        Session {
            cancelled: AtomicBool::new(false),
            job,
        }
    }

    /// True once this generation was cancelled (before or after it started).
    pub fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }

    /// The per-generation job the child process is put in, so cancelling ends its tree.
    pub fn job(&self) -> &Job {
        &self.job
    }

    /// Set the flag and terminate any process already in the job. Idempotent.
    fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        self.job.terminate();
    }
}

#[derive(Default)]
struct State {
    sessions: HashMap<String, Arc<Session>>,
    early: VecDeque<String>,
}

/// An in-process registry of the generations currently in flight.
pub struct Registry {
    state: Mutex<State>,
}

impl Default for Registry {
    fn default() -> Self {
        Registry::new()
    }
}

impl Registry {
    pub fn new() -> Registry {
        Registry {
            state: Mutex::new(State::default()),
        }
    }

    /// Register `id` and hand back its session. A cancel that arrived earlier is honoured here.
    pub fn begin(&self, id: &str) -> Result<Arc<Session>, String> {
        let job = Job::new_kill_on_close()
            .map_err(|e| format!("The Hakiri process could not be prepared: {e}"))?;
        let session = Arc::new(Session::new(job));
        let mut state = self.state.lock();
        if let Some(pos) = state.early.iter().position(|known| known == id) {
            state.early.remove(pos);
            session.cancel();
        }
        state.sessions.insert(id.to_string(), Arc::clone(&session));
        Ok(session)
    }

    /// Forget a generation on every exit path.
    pub fn finish(&self, id: &str) {
        self.state.lock().sessions.remove(id);
    }

    /// Cancel a generation, or remember the cancel for one that has not registered yet.
    pub fn cancel(&self, id: &str) {
        let mut state = self.state.lock();
        match state.sessions.get(id) {
            Some(session) => session.cancel(),
            None => {
                if !state.early.iter().any(|known| known == id) {
                    state.early.push_back(id.to_string());
                    while state.early.len() > MAX_EARLY_CANCELS {
                        state.early.pop_front();
                    }
                }
            }
        }
    }

    /// Whether a cancel is waiting for `id` to register: a Stop that arrived between two requests
    /// of one task.
    pub fn is_cancel_pending(&self, id: &str) -> bool {
        self.state.lock().early.iter().any(|known| known == id)
    }

    /// Cancel every registered generation. Used by tests and shutdown paths.
    pub fn cancel_all(&self) {
        let state = self.state.lock();
        for session in state.sessions.values() {
            session.cancel();
        }
    }

    /// Whether `id` is currently registered. Used by tests.
    pub fn is_registered(&self, id: &str) -> bool {
        self.state.lock().sessions.contains_key(id)
    }
}

/// The process-wide registry the generate path and the cancel command share.
pub fn global() -> &'static Registry {
    static REGISTRY: OnceLock<Registry> = OnceLock::new();
    REGISTRY.get_or_init(Registry::new)
}

/// A single-permit admission gate for generations (SEC-4).
///
/// The production generate path takes this before it resolves the executable, builds a diff or
/// spawns a sidecar, so a caller that asks in a loop can never keep more than one Hakiri process,
/// job and reader-thread pair alive at a time. The permit is released when the generation returns,
/// including on an early error or a panic.
pub struct Gate {
    busy: AtomicBool,
}

impl Default for Gate {
    fn default() -> Self {
        Gate::new()
    }
}

impl Gate {
    pub const fn new() -> Gate {
        Gate {
            busy: AtomicBool::new(false),
        }
    }

    /// Take the permit, or return `None` while a generation already holds it.
    pub fn try_enter(&self) -> Option<Permit<'_>> {
        self.busy
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .ok()
            .map(|_| Permit { gate: self })
    }
}

/// Releases its [`Gate`] when dropped, including on an early return or a panic.
pub struct Permit<'a> {
    gate: &'a Gate,
}

impl Drop for Permit<'_> {
    fn drop(&mut self) {
        self.gate.busy.store(false, Ordering::Release);
    }
}

/// The process-wide generation gate shared by every production call.
pub fn generation_gate() -> &'static Gate {
    static GATE: Gate = Gate::new();
    &GATE
}

/// The gate of quality checks and starter rules, apart from [`generation_gate`] so a check and a
/// commit message can run together. At most two Hakiri processes are then alive.
pub fn quality_gate() -> &'static Gate {
    static GATE: Gate = Gate::new();
    &GATE
}
