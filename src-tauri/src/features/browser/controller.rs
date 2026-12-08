//! The browser core: the single source of truth for every workspace's page, history and lifecycle.
//!
//! Every window-supplied value is checked here before the native layer is touched: the workspace
//! id and address lengths and the allowed schemes (A1), and the surface rectangle. The controller
//! keeps no lock while it calls the native surface, because a navigation callback can fire
//! synchronously from inside that call and needs the same store; that keeps the native adapter
//! from deadlocking the core.

use super::records::{
    is_allowed_url, origin_of, BrowserState, BrowserStore, MAX_URL, MAX_WORKSPACE_ID, START_URL,
};
use super::script;
use super::surface::{
    BrowserSurface, CreateSurface, SurfaceBounds, SurfaceEvent, SurfaceEventSink,
};
use parking_lot::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// How the core tells the window a workspace's state changed. The window's `browser-state` event
/// carries exactly this value.
pub type StateEmitter = Arc<dyn Fn(BrowserState) + Send + Sync>;

/// How the core defers a coalesced emission. Production runs it on a timer (see
/// [`interval_flusher`]); tests supply a manual queue so the coalescing is deterministic.
pub type FlushScheduler = Arc<dyn Fn(Box<dyn FnOnce() + Send + Sync>) + Send + Sync>;

/// The shortest gap between coalesced emissions: about one animation frame, so a page that floods
/// in-page navigations cannot drive more main-window re-renders than a normal 60 Hz page (SEC-1).
pub const EMIT_INTERVAL: Duration = Duration::from_millis(16);

/// A single background thread that runs each scheduled flush after `interval`. The controller
/// schedules at most one flush at a time, so a burst of page reports collapses into one emission of
/// the latest state — a bounded stream with a bounded trailing edge. The thread exits when the
/// returned scheduler (and with it the sender) is dropped.
pub fn interval_flusher(interval: Duration) -> FlushScheduler {
    let (tx, rx) = std::sync::mpsc::channel::<Box<dyn FnOnce() + Send + Sync>>();
    let spawned = std::thread::Builder::new()
        .name("browser-state-flush".into())
        .spawn(move || {
            while let Ok(job) = rx.recv() {
                std::thread::sleep(interval);
                job();
            }
        });
    match spawned {
        Ok(_) => Arc::new(move |job| {
            let _ = tx.send(job);
        }),
        // A thread we cannot start must not silence the browser: run the flush inline instead.
        Err(_) => Arc::new(|job| job()),
    }
}

/// The label prefix every untrusted browser child webview is given. The window's invoke handler
/// refuses every app command from a label with this prefix (A3), so a remote page can never reach
/// `start_terminal`, `editor_save_any`, `explorer_delete` or any other app command.
pub const LABEL_PREFIX: &str = "browser-";

/// True when `label` names one of the untrusted browser child webviews (A3).
pub fn is_browser_webview_label(label: &str) -> bool {
    label.starts_with(LABEL_PREFIX)
}

/// One workspace's browser, driven by thin commands.
pub struct BrowserController {
    store: Mutex<BrowserStore>,
    surface: Arc<dyn BrowserSurface>,
    emit: StateEmitter,
    /// The latest state waiting to be emitted; only the newest one survives a burst.
    pending: Arc<Mutex<Option<BrowserState>>>,
    /// True while a flush is already scheduled, so a burst only ever queues one.
    scheduled: Arc<AtomicBool>,
    schedule: FlushScheduler,
    next_label: AtomicU64,
}

impl BrowserController {
    pub fn new(surface: Arc<dyn BrowserSurface>, emit: StateEmitter) -> Self {
        Self::with_scheduler(surface, emit, interval_flusher(EMIT_INTERVAL))
    }

    /// Build a controller with an explicit flush scheduler (tests use a manual queue).
    pub fn with_scheduler(
        surface: Arc<dyn BrowserSurface>,
        emit: StateEmitter,
        schedule: FlushScheduler,
    ) -> Self {
        BrowserController {
            store: Mutex::new(BrowserStore::new()),
            surface,
            emit,
            pending: Arc::new(Mutex::new(None)),
            scheduled: Arc::new(AtomicBool::new(false)),
            schedule,
            next_label: AtomicU64::new(1),
        }
    }

    /// Visit the Browser tab for `workspace_id`: create its webview at the neutral start address
    /// on first use, then report the current state. Leaves an existing live page untouched.
    pub fn open(
        self: &Arc<Self>,
        workspace_id: &str,
        bounds: SurfaceBounds,
    ) -> Result<BrowserState, String> {
        check_workspace_id(workspace_id)?;
        bounds.validate()?;
        self.ensure_live(workspace_id, bounds)?;
        let state = {
            let mut store = self.store.lock();
            store.ensure(workspace_id).state()
        };
        self.publish(state.clone());
        Ok(state)
    }

    /// Navigate to `url`. Only web addresses are accepted; the new address is recorded before the
    /// native call so the resulting navigation event is not recorded twice.
    pub fn navigate(
        self: &Arc<Self>,
        workspace_id: &str,
        url: &str,
        bounds: SurfaceBounds,
    ) -> Result<BrowserState, String> {
        check_workspace_id(workspace_id)?;
        bounds.validate()?;
        check_url(url)?;
        self.ensure_live(workspace_id, bounds)?;
        let (label, state) = {
            let mut store = self.store.lock();
            let record = store
                .get_mut(workspace_id)
                .ok_or_else(|| "The workspace no longer has a browser.".to_string())?;
            record.visit(url);
            record.loading = true;
            record.pending = Some(url.to_string());
            (record.label.clone(), record.state())
        };
        self.publish(state.clone());
        if let Some(label) = label {
            match self.surface.navigate(&label, url) {
                Ok(()) => {}
                Err(error) => {
                    self.mark_stopped(workspace_id);
                    return Err(error);
                }
            }
        }
        Ok(state)
    }

    /// Step one address back and load it as a fresh GET. At the start of the list it does nothing.
    pub fn back(self: &Arc<Self>, workspace_id: &str) -> Result<BrowserState, String> {
        check_workspace_id(workspace_id)?;
        let (label, url, state) = {
            let mut store = self.store.lock();
            let Some(record) = store.get_mut(workspace_id) else {
                return Ok(BrowserState::offscreen(workspace_id));
            };
            match record.back() {
                Some(url) => {
                    record.loading = true;
                    record.pending = Some(url.clone());
                    (record.label.clone(), Some(url), record.state())
                }
                None => (record.label.clone(), None, record.state()),
            }
        };
        self.publish(state.clone());
        if let (Some(label), Some(url)) = (label, url) {
            let _ = self.surface.navigate(&label, &url);
        }
        Ok(state)
    }

    /// Step one address forward and load it as a fresh GET. At the end it does nothing.
    pub fn forward(self: &Arc<Self>, workspace_id: &str) -> Result<BrowserState, String> {
        check_workspace_id(workspace_id)?;
        let (label, url, state) = {
            let mut store = self.store.lock();
            let Some(record) = store.get_mut(workspace_id) else {
                return Ok(BrowserState::offscreen(workspace_id));
            };
            match record.forward() {
                Some(url) => {
                    record.loading = true;
                    record.pending = Some(url.clone());
                    (record.label.clone(), Some(url), record.state())
                }
                None => (record.label.clone(), None, record.state()),
            }
        };
        self.publish(state.clone());
        if let (Some(label), Some(url)) = (label, url) {
            let _ = self.surface.navigate(&label, &url);
        }
        Ok(state)
    }

    /// Reload the current page. It adds no history entry, so the recorded list is unchanged.
    pub fn reload(self: &Arc<Self>, workspace_id: &str) -> Result<BrowserState, String> {
        check_workspace_id(workspace_id)?;
        let (label, state) = {
            let mut store = self.store.lock();
            let Some(record) = store.get_mut(workspace_id) else {
                return Ok(BrowserState::offscreen(workspace_id));
            };
            let label = record.label.clone();
            if label.is_some() {
                record.loading = true;
                record.pending = Some(record.url().to_string());
            }
            (label, record.state())
        };
        self.publish(state.clone());
        if let Some(label) = label {
            let _ = self.surface.reload(&label);
        }
        Ok(state)
    }

    /// Move or resize the live page. A workspace without a live page just ignores this.
    pub fn set_bounds(&self, workspace_id: &str, bounds: SurfaceBounds) -> Result<(), String> {
        check_workspace_id(workspace_id)?;
        bounds.validate()?;
        let label = {
            let store = self.store.lock();
            store
                .get(workspace_id)
                .and_then(|record| record.label.clone())
        };
        if let Some(label) = label {
            self.surface.set_bounds(&label, bounds)?;
        }
        Ok(())
    }

    /// Show or hide the live page without unloading it, as an overlay needs (A4).
    pub fn set_visible(&self, workspace_id: &str, visible: bool) -> Result<(), String> {
        check_workspace_id(workspace_id)?;
        let label = {
            let store = self.store.lock();
            store
                .get(workspace_id)
                .and_then(|record| record.label.clone())
        };
        if let Some(label) = label {
            self.surface.set_visible(&label, visible)?;
        }
        Ok(())
    }

    /// Destroy the live page while keeping its address and back/forward list. Offload is silent:
    /// a native failure is swallowed because the state the window sees is already "not live".
    pub fn offload(&self, workspace_id: &str) -> BrowserState {
        let (label, state) = {
            let mut store = self.store.lock();
            match store.get_mut(workspace_id) {
                Some(record) => {
                    let label = record.label.take();
                    record.loading = false;
                    record.pending = None;
                    (label, record.state())
                }
                None => (None, BrowserState::offscreen(workspace_id)),
            }
        };
        if let Some(label) = label {
            let _ = self.surface.close(&label);
        }
        self.publish(state.clone());
        state
    }

    /// Forget a workspace's browser for good, destroying its page if it is still live.
    pub fn forget(&self, workspace_id: &str) -> BrowserState {
        let removed = {
            let mut store = self.store.lock();
            store.remove(workspace_id)
        };
        if let Some(label) = removed.and_then(|record| record.label) {
            let _ = self.surface.close(&label);
        }
        let state = BrowserState::offscreen(workspace_id);
        self.publish(state.clone());
        state
    }

    /// The current state of a workspace's browser, without side effects.
    pub fn state(&self, workspace_id: &str) -> BrowserState {
        let store = self.store.lock();
        match store.get(workspace_id) {
            Some(record) => record.state(),
            None => BrowserState::offscreen(workspace_id),
        }
    }

    fn ensure_live(
        self: &Arc<Self>,
        workspace_id: &str,
        bounds: SurfaceBounds,
    ) -> Result<(), String> {
        let prepared = {
            let mut store = self.store.lock();
            let record = store.ensure(workspace_id);
            if record.label.is_some() {
                None
            } else {
                let label = format!(
                    "{LABEL_PREFIX}{}",
                    self.next_label.fetch_add(1, Ordering::Relaxed)
                );
                record.label = Some(label.clone());
                record.loading = false;
                record.pending = Some(record.url().to_string());
                let url = record.url().to_string();
                let script = script::navigation_script(&record.nonce);
                Some((label, url, script))
            }
        };
        let Some((label, url, script)) = prepared else {
            return Ok(());
        };
        let request = CreateSurface {
            label: label.clone(),
            url,
            bounds,
            script,
            visible: true,
            on_event: self.event_sink(workspace_id),
        };
        if let Err(error) = self.surface.create(request) {
            let mut store = self.store.lock();
            if let Some(record) = store.get_mut(workspace_id) {
                if record.label.as_deref() == Some(label.as_str()) {
                    record.label = None;
                    record.pending = None;
                }
            }
            return Err(error);
        }
        Ok(())
    }

    fn event_sink(self: &Arc<Self>, workspace_id: &str) -> SurfaceEventSink {
        let weak = Arc::downgrade(self);
        let id = workspace_id.to_string();
        Arc::new(move |event| {
            if let Some(controller) = weak.upgrade() {
                controller.handle_event(&id, event);
            }
        })
    }

    fn handle_event(&self, workspace_id: &str, event: SurfaceEvent) {
        let state = {
            let mut store = self.store.lock();
            let Some(record) = store.get_mut(workspace_id) else {
                return;
            };
            match event {
                SurfaceEvent::Navigate { url } => {
                    if !is_allowed_url(&url) {
                        return;
                    }
                    if record.pending.as_deref() == Some(url.as_str()) {
                        record.pending = None;
                    } else if record.loading {
                        record.replace_current(&url);
                    } else {
                        record.visit(&url);
                    }
                    record.loading = true;
                }
                SurfaceEvent::LoadFinished { url } => {
                    if is_allowed_url(&url) {
                        record.replace_current(&url);
                    }
                    record.loading = false;
                    record.pending = None;
                }
                SurfaceEvent::TitleChanged { title } => {
                    // A report is only trusted when its MAC proves the injected script wrote it
                    // for that exact address (A3/SEC-3); a title the page wrote itself has no
                    // valid MAC and is ignored.
                    let Some(url) = script::parse_title_report(&record.nonce, &title) else {
                        return;
                    };
                    // A page may only move within the origin it is already on. Real cross-site
                    // navigations arrive through the native adapter's own Navigate event, so a
                    // title report can never rename the address bar to a different site.
                    let same_origin =
                        origin_of(&url).is_some() && origin_of(&url) == origin_of(record.url());
                    // The neutral start address is never a history entry; the injected script
                    // reports it once on load, so keep the first real navigation's Back disabled.
                    if url != START_URL
                        && is_allowed_url(&url)
                        && url.len() <= MAX_URL
                        && same_origin
                    {
                        // The injected script reports once on every load, so a report for the
                        // address that is already current is the document's own load-time report,
                        // not an in-page navigation: it confirms the existing entry instead of
                        // adding a duplicate (which would wrongly enable Back on the first page)
                        // or truncating the forward entries after Back. Only a report for a
                        // different address is a real pushState/popstate navigation (A3).
                        let is_current = url == record.url();
                        if is_current {
                            record.replace_current(&url);
                        } else {
                            record.visit(&url);
                        }
                    }
                }
            }
            record.state()
        };
        self.publish(state);
    }

    fn mark_stopped(&self, workspace_id: &str) {
        let state = {
            let mut store = self.store.lock();
            let Some(record) = store.get_mut(workspace_id) else {
                return;
            };
            record.loading = false;
            record.pending = None;
            record.state()
        };
        self.publish(state);
    }

    /// Emit the latest state, coalesced (SEC-1). A page can drive many in-page navigations in one
    /// burst; keeping only the newest pending state and scheduling at most one flush bounds the
    /// event stream to one emission per [`EMIT_INTERVAL`] and always settles on the newest state, so
    /// an untrusted page cannot flood the trusted main window with one re-render per report.
    fn publish(&self, state: BrowserState) {
        *self.pending.lock() = Some(state);
        if self.scheduled.swap(true, Ordering::AcqRel) {
            return;
        }
        let pending = self.pending.clone();
        let scheduled = self.scheduled.clone();
        let emit = self.emit.clone();
        let job: Box<dyn FnOnce() + Send + Sync> = Box::new(move || {
            scheduled.store(false, Ordering::Release);
            if let Some(state) = pending.lock().take() {
                emit(state);
            }
        });
        (self.schedule)(job);
    }
}

fn check_workspace_id(workspace_id: &str) -> Result<(), String> {
    if workspace_id.is_empty() {
        return Err("A workspace id is required.".into());
    }
    if workspace_id.len() > MAX_WORKSPACE_ID {
        return Err(format!(
            "A workspace id can be at most {MAX_WORKSPACE_ID} characters."
        ));
    }
    Ok(())
}

fn check_url(url: &str) -> Result<(), String> {
    if url.is_empty() {
        return Err("An address is required.".into());
    }
    if url.len() > MAX_URL {
        return Err(format!("An address can be at most {MAX_URL} characters."));
    }
    if !is_allowed_url(url) {
        return Err("Only web addresses (http, https or about:blank) can be opened.".into());
    }
    Ok(())
}
