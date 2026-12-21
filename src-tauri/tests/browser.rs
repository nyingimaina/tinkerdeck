//! Tests for the per-workspace browser core. They use a fake surface, so they prove navigation,
//! history, validation and the no-IPC title reporting without a window or Tauri runtime.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use tinkerdeck_lib::features::browser::controller::{BrowserController, FlushScheduler};
use tinkerdeck_lib::features::browser::records::{
    BrowserState, BrowserStore, MAX_HISTORY, MAX_RECORDS, MAX_URL, MAX_WORKSPACE_ID, START_URL,
};
use tinkerdeck_lib::features::browser::script::{
    navigation_script, parse_title_report, sign_report, NONCE_SEPARATOR,
};
use tinkerdeck_lib::features::browser::surface::{
    BrowserSurface, CreateSurface, SurfaceBounds, SurfaceEvent, SurfaceEventSink,
};

#[derive(Clone)]
struct Created {
    label: String,
    url: String,
    script: String,
    bounds: SurfaceBounds,
    visible: bool,
}

#[derive(Clone, Default)]
struct FakeSurface {
    sinks: Arc<Mutex<HashMap<String, SurfaceEventSink>>>,
    created: Arc<Mutex<Vec<Created>>>,
    navigations: Arc<Mutex<Vec<(String, String)>>>,
    closed: Arc<Mutex<Vec<String>>>,
}

impl FakeSurface {
    fn last_created(&self) -> Option<Created> {
        self.created.lock().unwrap().last().cloned()
    }

    fn fire(&self, label: &str, event: SurfaceEvent) {
        let sink = self.sinks.lock().unwrap().get(label).cloned();
        if let Some(sink) = sink {
            sink(event);
        }
    }
}

impl BrowserSurface for FakeSurface {
    fn create(&self, request: CreateSurface) -> Result<(), String> {
        self.created.lock().unwrap().push(Created {
            label: request.label.clone(),
            url: request.url.clone(),
            script: request.script.clone(),
            bounds: request.bounds,
            visible: request.visible,
        });
        self.sinks
            .lock()
            .unwrap()
            .insert(request.label, request.on_event);
        Ok(())
    }

    fn navigate(&self, label: &str, url: &str) -> Result<(), String> {
        self.navigations
            .lock()
            .unwrap()
            .push((label.to_string(), url.to_string()));
        Ok(())
    }

    fn reload(&self, _label: &str) -> Result<(), String> {
        Ok(())
    }

    fn set_bounds(&self, _label: &str, _bounds: SurfaceBounds) -> Result<(), String> {
        Ok(())
    }

    fn set_visible(&self, _label: &str, _visible: bool) -> Result<(), String> {
        Ok(())
    }

    fn close(&self, label: &str) -> Result<(), String> {
        self.sinks.lock().unwrap().remove(label);
        self.closed.lock().unwrap().push(label.to_string());
        Ok(())
    }
}

fn bounds() -> SurfaceBounds {
    SurfaceBounds {
        x: 0.0,
        y: 0.0,
        width: 800.0,
        height: 600.0,
    }
}

fn controller() -> (
    Arc<BrowserController>,
    FakeSurface,
    Arc<Mutex<Vec<BrowserState>>>,
) {
    let surface = FakeSurface::default();
    let states = Arc::new(Mutex::new(Vec::new()));
    let sink = states.clone();
    let emit = Arc::new(move |state: BrowserState| sink.lock().unwrap().push(state));
    let surface_trait: Arc<dyn BrowserSurface> = Arc::new(surface.clone());
    // Run every flush immediately: these tests check the store synchronously and do not need the
    // trailing-edge coalescing that the dedicated SEC-1 test below exercises.
    let immediate: FlushScheduler = Arc::new(|job| job());
    let controller = Arc::new(BrowserController::with_scheduler(
        surface_trait,
        emit,
        immediate,
    ));
    (controller, surface, states)
}

type FlushJobs = Arc<Mutex<Vec<Box<dyn FnOnce() + Send + Sync>>>>;

fn controller_with_manual_flush() -> (
    Arc<BrowserController>,
    FakeSurface,
    Arc<Mutex<Vec<BrowserState>>>,
    FlushJobs,
) {
    let surface = FakeSurface::default();
    let states = Arc::new(Mutex::new(Vec::new()));
    let sink = states.clone();
    let emit = Arc::new(move |state: BrowserState| sink.lock().unwrap().push(state));
    let surface_trait: Arc<dyn BrowserSurface> = Arc::new(surface.clone());
    let jobs: FlushJobs = Arc::new(Mutex::new(Vec::new()));
    let queue = jobs.clone();
    let schedule: FlushScheduler = Arc::new(move |job| queue.lock().unwrap().push(job));
    let controller = Arc::new(BrowserController::with_scheduler(
        surface_trait,
        emit,
        schedule,
    ));
    (controller, surface, states, jobs)
}

fn key_from_script(script: &str) -> String {
    let marker = "var key = \"";
    let start = script
        .find(marker)
        .expect("the script holds the signing key")
        + marker.len();
    let rest = &script[start..];
    let end = rest.find('"').expect("the key string is closed");
    rest[..end].to_string()
}

#[test]
fn a3_an_in_page_navigation_reported_with_a_valid_mac_updates_the_address_and_history() {
    let (controller, surface, _states) = controller();
    controller.open("ws", bounds()).expect("open the browser");
    let created = surface.last_created().expect("a webview is created");
    assert_eq!(created.url, START_URL);
    assert_eq!(created.bounds, bounds());
    assert!(created.visible);
    let label = created.label.clone();
    let key = key_from_script(&created.script);

    surface.fire(
        &label,
        SurfaceEvent::Navigate {
            url: "https://example.com/a".into(),
        },
    );
    surface.fire(
        &label,
        SurfaceEvent::LoadFinished {
            url: "https://example.com/a".into(),
        },
    );

    let title = sign_report(&key, "https://example.com/b");
    surface.fire(&label, SurfaceEvent::TitleChanged { title });

    let state = controller.state("ws");
    assert_eq!(state.url, "https://example.com/b");
    assert!(
        state.can_back,
        "the in-page navigation is recorded in history"
    );

    let after_back = controller.back("ws").expect("back");
    assert_eq!(after_back.url, "https://example.com/a");
}

#[test]
fn a3_a_title_without_a_valid_mac_is_ignored() {
    let (controller, surface, _states) = controller();
    controller.open("ws", bounds()).expect("open the browser");
    let created = surface.last_created().expect("a webview is created");
    let label = created.label.clone();

    surface.fire(
        &label,
        SurfaceEvent::Navigate {
            url: "https://example.com/a".into(),
        },
    );
    surface.fire(
        &label,
        SurfaceEvent::LoadFinished {
            url: "https://example.com/a".into(),
        },
    );

    // A page's own ordinary title has no MAC at all.
    surface.fire(
        &label,
        SurfaceEvent::TitleChanged {
            title: "Bridge - just a page title".into(),
        },
    );
    // A fabricated MAC of the right shape is not a valid HMAC for this session.
    let made_up = format!("{}{NONCE_SEPARATOR}https://evil.example/", "0".repeat(64));
    surface.fire(&label, SurfaceEvent::TitleChanged { title: made_up });
    // A MAC computed with the wrong key is refused by the core's verification.
    let wrong_key = sign_report("not-the-session-key", "https://evil.example/");
    surface.fire(&label, SurfaceEvent::TitleChanged { title: wrong_key });

    let state = controller.state("ws");
    assert_eq!(state.url, "https://example.com/a");
    assert!(
        !state.can_back,
        "an unverified title never becomes a record"
    );
}

#[test]
fn a3_a_valid_mac_cannot_move_the_address_bar_to_another_origin() {
    // SEC-3: even a report the injected script really signed may only stay on the origin the page
    // is already on, so a compromised or same-origin frame cannot make the bar name another site.
    let (controller, surface, _states) = controller();
    controller.open("ws", bounds()).expect("open the browser");
    let created = surface.last_created().expect("a webview is created");
    let label = created.label.clone();
    let key = key_from_script(&created.script);

    surface.fire(
        &label,
        SurfaceEvent::Navigate {
            url: "https://shop.example/cart".into(),
        },
    );
    surface.fire(
        &label,
        SurfaceEvent::LoadFinished {
            url: "https://shop.example/cart".into(),
        },
    );

    let phishing = sign_report(&key, "https://bank.example/login");
    surface.fire(&label, SurfaceEvent::TitleChanged { title: phishing });

    let state = controller.state("ws");
    assert_eq!(state.url, "https://shop.example/cart");
    assert!(
        !state.can_back,
        "a correctly signed report for another origin is refused"
    );
    assert_eq!(
        controller
            .navigate("ws", "https://shop.example/pay", bounds())
            .unwrap()
            .url,
        "https://shop.example/pay"
    );
}

#[test]
fn a3_a_title_report_needs_the_exact_hmac() {
    let title = sign_report("abc", "https://example.com");
    assert_eq!(
        parse_title_report("abc", &title),
        Some("https://example.com".to_string())
    );
    assert_eq!(parse_title_report("abcd", &title), None);
    // The key itself placed where the MAC belongs is not a valid HMAC.
    let echoed = format!("abc{NONCE_SEPARATOR}https://example.com");
    assert_eq!(parse_title_report("abc", &echoed), None);
    assert_eq!(parse_title_report("abc", "https://example.com"), None);
}

#[test]
fn a3_an_app_command_from_a_browser_child_webview_is_refused() {
    // A3: the untrusted page's child webview carries a browser-<n> label, and the app's invoke
    // handler refuses every command from such a label; the main window is the only one allowed.
    use tinkerdeck_lib::features::browser::controller::is_browser_webview_label;

    let (controller, surface, _states) = controller();
    controller.open("ws", bounds()).expect("open the browser");
    let created = surface.last_created().expect("a webview is created");
    assert!(
        is_browser_webview_label(&created.label),
        "the controller labels its untrusted child webview so the invoke gate can refuse it: {}",
        created.label
    );
    assert!(is_browser_webview_label("browser-1"));
    assert!(is_browser_webview_label("browser-42"));
    assert!(
        !is_browser_webview_label("main"),
        "the main webview still reaches the app's commands"
    );
}

#[test]
fn a3_the_navigation_script_has_no_ipc_and_reports_only_through_the_title() {
    let script = navigation_script("session-nonce");
    assert!(!script.contains("__TAURI__"));
    assert!(!script.contains("invoke"));
    assert!(!script.contains("postMessage"));
    assert!(!script.contains("@tauri"));
    assert!(script.contains("document.title"));
    assert!(script.contains("session-nonce"));
    assert!(script.contains("pushState"));
    assert!(script.contains("replaceState"));
    assert!(script.contains("popstate"));
    assert!(script.contains("hashchange"));
}

#[test]
fn a3_the_initial_blank_report_does_not_become_a_history_entry() {
    let (controller, surface, _states) = controller();
    controller.open("ws", bounds()).expect("open the browser");
    let created = surface.last_created().expect("a webview is created");
    let label = created.label.clone();
    let key = key_from_script(&created.script);

    let title = sign_report(&key, START_URL);
    surface.fire(&label, SurfaceEvent::TitleChanged { title });

    surface.fire(
        &label,
        SurfaceEvent::Navigate {
            url: "https://example.com/a".into(),
        },
    );
    surface.fire(
        &label,
        SurfaceEvent::LoadFinished {
            url: "https://example.com/a".into(),
        },
    );

    let state = controller.state("ws");
    assert_eq!(state.url, "https://example.com/a");
    assert!(
        !state.can_back,
        "the neutral start address is never a back entry"
    );
}

#[test]
fn a3_the_load_time_report_of_the_current_page_is_not_a_new_history_entry() {
    // REV-1/A3: the injected script reports the address once on every load. That report is for the
    // address already current, so it must confirm the entry, not add a duplicate that would wrongly
    // enable Back on the first page.
    let (controller, surface, _states) = controller();
    controller.open("ws", bounds()).expect("open the browser");
    let created = surface.last_created().expect("a webview is created");
    let label = created.label.clone();
    let key = key_from_script(&created.script);

    surface.fire(
        &label,
        SurfaceEvent::Navigate {
            url: "https://example.com/a".into(),
        },
    );
    surface.fire(
        &label,
        SurfaceEvent::LoadFinished {
            url: "https://example.com/a".into(),
        },
    );
    // The real page's own load-time report of the address it is already on.
    surface.fire(
        &label,
        SurfaceEvent::TitleChanged {
            title: sign_report(&key, "https://example.com/a"),
        },
    );

    let state = controller.state("ws");
    assert_eq!(state.url, "https://example.com/a");
    assert!(
        !state.can_back,
        "a load-time report of the current page does not add a duplicate entry"
    );
}

#[test]
fn a3_a_load_time_report_after_back_keeps_the_forward_entry() {
    // REV-1/A3: after Back the reloaded page reports its address once on load. That report must not
    // be treated as a new visit, or it would truncate the forward history and lose Forward.
    let (controller, surface, _states) = controller();
    controller.open("ws", bounds()).expect("open the browser");
    let created = surface.last_created().expect("a webview is created");
    let label = created.label.clone();
    let key = key_from_script(&created.script);

    for url in ["https://example.com/a", "https://example.com/b"] {
        surface.fire(&label, SurfaceEvent::Navigate { url: url.into() });
        surface.fire(&label, SurfaceEvent::LoadFinished { url: url.into() });
        surface.fire(
            &label,
            SurfaceEvent::TitleChanged {
                title: sign_report(&key, url),
            },
        );
    }
    assert_eq!(controller.state("ws").url, "https://example.com/b");

    let after_back = controller.back("ws").expect("back");
    assert_eq!(after_back.url, "https://example.com/a");
    assert!(after_back.can_forward, "Back leaves Forward available");

    // The page reloaded by Back reports its address once on load.
    surface.fire(
        &label,
        SurfaceEvent::TitleChanged {
            title: sign_report(&key, "https://example.com/a"),
        },
    );

    let state = controller.state("ws");
    assert_eq!(state.url, "https://example.com/a");
    assert!(
        state.can_forward,
        "the load-time report after Back does not truncate the forward entry"
    );

    let after_forward = controller.forward("ws").expect("forward");
    assert_eq!(after_forward.url, "https://example.com/b");
}

#[test]
fn a3_a_redirect_chain_leaves_one_entry_at_the_final_address() {
    let (controller, surface, _states) = controller();
    controller.open("ws", bounds()).expect("open the browser");
    let label = surface.last_created().expect("created").label;

    controller
        .navigate("ws", "https://example.com/start", bounds())
        .expect("navigate");
    surface.fire(
        &label,
        SurfaceEvent::Navigate {
            url: "https://example.com/start".into(),
        },
    );
    surface.fire(
        &label,
        SurfaceEvent::Navigate {
            url: "https://example.com/final".into(),
        },
    );
    surface.fire(
        &label,
        SurfaceEvent::LoadFinished {
            url: "https://example.com/final".into(),
        },
    );

    let state = controller.state("ws");
    assert_eq!(state.url, "https://example.com/final");
    assert!(
        !state.can_back,
        "a redirect chain is one entry, not several"
    );
}

#[test]
fn a5_the_child_webview_builder_feature_is_enabled() {
    let cargo = include_str!("../Cargo.toml");
    let tauri_line = cargo
        .lines()
        .find(|line| line.trim_start().starts_with("tauri ="))
        .expect("the tauri dependency is declared");
    assert!(
        tauri_line.contains("\"unstable\""),
        "the child-webview builder needs tauri's unstable feature: {tauri_line}"
    );
}

fn cargo_dependency_names(cargo: &str) -> Vec<String> {
    let mut names = Vec::new();
    let mut in_deps = false;
    for raw in cargo.lines() {
        let line = raw.trim();
        if line.starts_with('[') {
            let section = line.trim_matches(|c| c == '[' || c == ']');
            in_deps = section.ends_with("dependencies");
            continue;
        }
        if !in_deps || line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some(eq) = line.find('=') {
            let name = line[..eq].trim();
            if !name.is_empty() {
                names.push(name.to_string());
            }
        }
    }
    names.sort();
    names
}

#[test]
fn a5_enabling_unstable_adds_no_new_crate_or_plugin() {
    // A5 acceptance 2: turning on tauri's unstable feature must not drag in a new Rust crate or a
    // new tauri plugin. The dependency set is pinned, so adding either makes this test fail.
    let cargo = include_str!("../Cargo.toml");
    let expected = [
        "anyhow",
        "base64",
        "ed25519-dalek",
        "notify",
        "parking_lot",
        "portable-pty",
        "regex",
        "serde",
        "serde_json",
        "sha2",
        "tauri",
        "tauri-build",
        "tauri-plugin-dialog",
        "tauri-plugin-notification",
        "tauri-plugin-single-instance",
        "tempfile",
        "trash",
        "ureq",
        "uuid",
        "windows-sys",
        "zip",
    ];
    let mut expected: Vec<String> = expected.iter().map(|name| name.to_string()).collect();
    expected.sort();
    assert_eq!(
        cargo_dependency_names(cargo),
        expected,
        "A5 must not add a Rust crate or tauri plugin"
    );

    // The tauri line enables exactly the unstable feature and nothing else.
    let tauri_line = cargo
        .lines()
        .find(|line| line.trim_start().starts_with("tauri ="))
        .expect("the tauri dependency is declared");
    assert!(
        tauri_line.contains("features = [\"unstable\"]"),
        "tauri keeps only its unstable feature: {tauri_line}"
    );
}

#[test]
fn a5_updating_the_build_feature_adds_no_capability_file() {
    // A5 acceptance 2: no capability file is added. Exactly the two existing files remain.
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
    let mut names: Vec<String> = std::fs::read_dir(&dir)
        .expect("the capabilities directory exists")
        .map(|entry| {
            entry
                .expect("a capability entry is readable")
                .file_name()
                .to_string_lossy()
                .into_owned()
        })
        .filter(|name| name.ends_with(".json"))
        .collect();
    names.sort();
    assert_eq!(
        names,
        vec!["default.json".to_string(), "notifications.json".to_string()],
        "A5 adds no capability file; the two existing ones remain"
    );
}

#[test]
fn a5_the_two_capabilities_are_narrowed_not_widened() {
    // A5 acceptance 2: the two existing capability files are narrowed, not widened. Their
    // permissions are pinned to exactly what they were, so a bolt-on grant (say an fs:* permission)
    // would fail even though the webview targeting stayed correct.
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
    let read = |name: &str| -> serde_json::Value {
        let text = std::fs::read_to_string(dir.join(name)).expect("the capability exists");
        serde_json::from_str(&text).expect("the capability is valid JSON")
    };

    let default = read("default.json");
    assert_eq!(default["webviews"], serde_json::json!(["main"]));
    assert!(default.get("windows").is_none());
    assert_eq!(
        default["permissions"],
        serde_json::json!(["core:default", "dialog:allow-open"]),
        "the default capability keeps exactly its original, narrow permissions"
    );

    let notifications = read("notifications.json");
    assert_eq!(notifications["webviews"], serde_json::json!(["main"]));
    assert!(notifications.get("windows").is_none());
    assert_eq!(
        notifications["permissions"],
        serde_json::json!(["notification:allow-notify"]),
        "the notification capability is not widened"
    );
}

#[test]
fn a5_the_csp_is_unchanged() {
    // A5 acceptance 2: no CSP rule is added. The whole policy string is pinned to its old value.
    let text = include_str!("../tauri.conf.json");
    let json: serde_json::Value =
        serde_json::from_str(text).expect("tauri.conf.json is valid JSON");
    assert_eq!(
        json["app"]["security"]["csp"],
        serde_json::json!(
            "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src blob:; object-src blob:; connect-src ipc: http://ipc.localhost"
        ),
        "A5 adds no CSP rule"
    );
}

#[test]
fn a5_the_application_version_is_not_bumped() {
    // A5 acceptance 2: no application version is added or bumped by the browser feature. All
    // three manifests stay at the repo-wide 4.0.3, so a browser-driven bump still fails here.
    let cargo = include_str!("../Cargo.toml");
    let cargo_version = cargo
        .lines()
        .find(|line| line.trim_start().starts_with("version ="))
        .expect("the package declares a version");
    assert!(
        cargo_version.contains("\"4.0.3\""),
        "Cargo.toml keeps the 4.0.3 version: {cargo_version}"
    );

    let package: serde_json::Value = serde_json::from_str(include_str!("../../package.json"))
        .expect("package.json is valid JSON");
    assert_eq!(package["version"], serde_json::json!("4.0.3"));

    let conf: serde_json::Value =
        serde_json::from_str(include_str!("../tauri.conf.json")).expect("tauri.conf.json is valid");
    assert_eq!(conf["version"], serde_json::json!("4.0.3"));
}

#[test]
fn a_browsers_history_list_is_capped() {
    let mut store = BrowserStore::new();
    let record = store.ensure("ws");
    for i in 0..MAX_HISTORY + 5 {
        record.visit(&format!("https://example.com/{i}"));
    }
    assert_eq!(record.url(), "https://example.com/54");
    let mut steps = 0;
    while record.back().is_some() {
        steps += 1;
    }
    assert_eq!(steps, MAX_HISTORY - 1);
}

#[test]
fn a_new_navigation_after_back_drops_the_forward_entries() {
    let mut store = BrowserStore::new();
    let record = store.ensure("ws");
    record.visit("https://example.com/a");
    record.visit("https://example.com/b");
    assert_eq!(record.back().as_deref(), Some("https://example.com/a"));
    record.visit("https://example.com/c");
    assert!(!record.can_forward());
    assert_eq!(record.url(), "https://example.com/c");
}

#[test]
fn the_neutral_start_address_is_not_a_history_entry() {
    let mut store = BrowserStore::new();
    let record = store.ensure("ws");
    record.replace_current(START_URL);
    assert!(!record.can_back());
    assert_eq!(record.url(), START_URL);
}

#[test]
fn only_web_addresses_are_accepted() {
    let (controller, surface, _states) = controller();
    controller.open("ws", bounds()).expect("open the browser");
    for bad in [
        "file:///C:/Windows/win.ini",
        "javascript:alert(1)",
        "data:text/html,hi",
        "mailto:a@b.c",
        "not an address",
    ] {
        assert!(
            controller.navigate("ws", bad, bounds()).is_err(),
            "{bad} must be refused"
        );
    }
    assert!(
        surface.navigations.lock().unwrap().is_empty(),
        "no native navigation may happen for a refused address"
    );
    assert!(controller
        .navigate("ws", "https://example.com", bounds())
        .is_ok());
}

#[test]
fn over_long_ids_and_addresses_are_refused() {
    let (controller, _surface, _states) = controller();
    let long_id = "w".repeat(MAX_WORKSPACE_ID + 1);
    assert!(controller.open(&long_id, bounds()).is_err());
    let long_url = format!("https://example.com/{}", "a".repeat(MAX_URL));
    assert!(controller.navigate("ws", &long_url, bounds()).is_err());
}

#[test]
fn the_store_evicts_the_least_recently_used_record_but_never_a_live_one() {
    let mut store = BrowserStore::new();
    for i in 0..MAX_RECORDS {
        let id = format!("ws-{i}");
        let record = store.ensure(&id);
        if i == 0 {
            record.label = Some("browser-live".into());
        }
    }
    assert_eq!(store.len(), MAX_RECORDS);
    store.ensure("ws-1");
    store.ensure("fresh");
    assert_eq!(store.len(), MAX_RECORDS);
    assert!(store.get("fresh").is_some());
    assert!(
        store.get("ws-0").is_some(),
        "a record with a live page is never evicted"
    );
    assert!(
        store.get("ws-2").is_none(),
        "the least recently used non-live record is evicted"
    );
}

#[test]
fn bounds_must_be_finite_and_are_clamped_to_the_window() {
    let good = SurfaceBounds {
        x: 10.0,
        y: 10.0,
        width: 400.0,
        height: 300.0,
    };
    assert!(good.validate().is_ok());

    let clamped = SurfaceBounds {
        x: 900.0,
        y: 900.0,
        width: 400.0,
        height: 300.0,
    }
    .clamped(800.0, 600.0);
    assert_eq!(
        clamped,
        SurfaceBounds {
            x: 400.0,
            y: 300.0,
            width: 400.0,
            height: 300.0,
        }
    );

    let infinite = SurfaceBounds {
        x: f64::NAN,
        y: 0.0,
        width: 10.0,
        height: 10.0,
    };
    assert!(infinite.validate().is_err());
}

#[test]
fn a1_a_page_requested_popup_or_download_is_refused() {
    // A1 acceptance 2: an untrusted page may not open a popup or trigger a download the app would
    // write. A live child webview cannot be created without a window, so this freezes the native
    // adapter's builder wiring: a popup is answered with NewWindowResponse::Deny and the download
    // handler returns false. Deleting either call (so Tauri's defaults allow popups and downloads)
    // or flipping the value makes this test fail.
    let source = include_str!("../src/features/browser/tauri_surface.rs");

    let popup = source
        .split(".on_new_window(")
        .nth(1)
        .expect("the child-webview builder handles page-requested popups");
    let popup_handler = &popup[..popup.find(')').expect("the popup handler is closed")];
    assert!(
        popup_handler.contains("NewWindowResponse::Deny"),
        "a page-requested popup is denied, not allowed: {popup_handler}"
    );

    let download = source
        .split(".on_download(")
        .nth(1)
        .expect("the child-webview builder handles page-requested downloads");
    let download_handler = &download[..download.find(')').expect("the download handler is closed")];
    assert!(
        download_handler.contains("false"),
        "a page-requested download is refused, not written: {download_handler}"
    );
}

#[test]
fn offload_destroys_the_page_but_keeps_the_address_and_history() {
    let (controller, surface, _states) = controller();
    controller.open("ws", bounds()).expect("open the browser");
    let label = surface.last_created().expect("created").label;
    surface.fire(
        &label,
        SurfaceEvent::Navigate {
            url: "https://example.com/a".into(),
        },
    );
    surface.fire(
        &label,
        SurfaceEvent::LoadFinished {
            url: "https://example.com/a".into(),
        },
    );

    let state = controller.offload("ws");
    assert!(!state.live);
    assert_eq!(state.url, "https://example.com/a");
    assert!(surface.closed.lock().unwrap().contains(&label));

    let reopened = controller.open("ws", bounds()).expect("reopen the browser");
    assert!(reopened.live);
    assert_eq!(reopened.url, "https://example.com/a");
    let created = surface.last_created().expect("created again");
    assert_ne!(created.label, label, "a fresh webview label is used");
    assert_eq!(created.url, "https://example.com/a");
}

#[test]
fn a2_forgetting_a_workspace_destroys_its_live_page_and_drops_its_record() {
    // A2: deleting a workspace through the existing flow must destroy its webview if one is live
    // and drop the record, so no hidden page or browser state is left behind.
    let (controller, surface, _states) = controller();
    controller.open("ws", bounds()).expect("open the browser");
    let label = surface.last_created().expect("created").label;
    surface.fire(
        &label,
        SurfaceEvent::Navigate {
            url: "https://example.com/a".into(),
        },
    );
    surface.fire(
        &label,
        SurfaceEvent::LoadFinished {
            url: "https://example.com/a".into(),
        },
    );
    assert!(
        controller.state("ws").live,
        "the page is live before delete"
    );

    let state = controller.forget("ws");
    assert!(!state.live, "a forgotten workspace has no live page");
    assert!(
        surface.closed.lock().unwrap().contains(&label),
        "forgetting a workspace closes its live child webview"
    );

    // The record is gone, so state is the neutral offscreen default again.
    let after = controller.state("ws");
    assert!(!after.live);
    assert_eq!(after.url, START_URL);

    // Forgetting a workspace that was never opened, or already forgotten, is harmless and never
    // disturbs another workspace's live page.
    controller.open("other", bounds()).expect("open other");
    let other = surface.last_created().expect("created other").label;
    controller.forget("missing");
    assert!(!surface.closed.lock().unwrap().contains(&other));
    assert!(controller.state("other").live);
}

/// Run every flush queued by the controller, in order.
fn run_flushes(jobs: &FlushJobs) {
    let queued: Vec<_> = jobs.lock().unwrap().drain(..).collect();
    for job in queued {
        job();
    }
}

#[test]
fn sec1_r5_a_tight_alternating_pushstate_loop_does_not_emit_one_event_per_call() {
    // SEC-1/USR-003: a page controls the in-page navigation reports. A tight alternating
    // pushState loop must not drive one trusted-window event (and re-render) per call; the core
    // coalesces a whole burst into one emission of the newest state.
    let (controller, surface, states, jobs) = controller_with_manual_flush();
    controller.open("ws", bounds()).expect("open the browser");
    let created = surface.last_created().expect("a webview is created");
    let label = created.label.clone();
    let key = key_from_script(&created.script);

    surface.fire(
        &label,
        SurfaceEvent::Navigate {
            url: "https://example.com/".into(),
        },
    );
    surface.fire(
        &label,
        SurfaceEvent::LoadFinished {
            url: "https://example.com/".into(),
        },
    );
    // Drain the flushes queued by open and the first load so the burst starts clean.
    run_flushes(&jobs);
    states.lock().unwrap().clear();

    for i in 0..200 {
        let url = if i % 2 == 0 {
            "https://example.com/a"
        } else {
            "https://example.com/b"
        };
        surface.fire(
            &label,
            SurfaceEvent::TitleChanged {
                title: sign_report(&key, url),
            },
        );
    }

    assert!(
        states.lock().unwrap().is_empty(),
        "a report burst must not emit synchronously on every call"
    );
    assert_eq!(
        jobs.lock().unwrap().len(),
        1,
        "200 alternating reports queue exactly one coalesced flush"
    );

    run_flushes(&jobs);
    let emitted = states.lock().unwrap().clone();
    assert_eq!(
        emitted.len(),
        1,
        "the burst emits a single event, not one event per call"
    );
    assert_eq!(
        emitted[0].url, "https://example.com/b",
        "the coalesced event carries the newest address"
    );
    assert_eq!(controller.state("ws").url, "https://example.com/b");
}

#[test]
fn sec1_r5_the_injected_reporter_coalesces_a_pushstate_loop_to_one_report_per_frame() {
    // SEC-1: the reporter itself defers a whole synchronous pushState/replaceState loop to one
    // report on the next animation frame instead of writing a fresh signed title per call.
    let script = navigation_script("session-nonce");
    assert!(script.contains("requestAnimationFrame"));
    assert!(script.contains("function schedule()"));
    assert!(script.contains("if (scheduled) { return; }"));
    assert!(
        script.contains("try { schedule(); } catch (e) {}"),
        "the history wrappers schedule a coalesced report instead of reporting per call"
    );
    assert!(
        !script.contains("try { report(); } catch (e) {}"),
        "a history call must not write a fresh title synchronously"
    );
    assert!(script.contains("addEventListener(\"popstate\", schedule)"));
    assert!(script.contains("addEventListener(\"hashchange\", schedule)"));
}

#[test]
fn two_workspaces_keep_their_own_pages() {
    let (controller, surface, _states) = controller();
    controller.open("a", bounds()).expect("open a");
    controller.open("b", bounds()).expect("open b");
    let labels: Vec<String> = surface
        .created
        .lock()
        .unwrap()
        .iter()
        .map(|created| created.label.clone())
        .collect();
    assert_eq!(labels.len(), 2);
    assert_ne!(labels[0], labels[1]);
    assert_eq!(controller.state("a").workspace_id, "a");
    assert_eq!(controller.state("b").workspace_id, "b");
}

#[test]
fn r7_a2_a_browser_child_webview_is_labelled_and_refused_while_main_still_reaches_commands() {
    // R7/A2: the controller labels its untrusted child webview browser-<n>, that label is refused
    // every app command, and the main webview still reaches the app's commands. The invoke gate
    // wraps the whole generated handler, so the refusal happens before any app handler runs.
    use tinkerdeck_lib::features::browser::controller::{is_browser_webview_label, LABEL_PREFIX};

    let (controller, surface, _states) = controller();
    controller.open("ws", bounds()).expect("open the browser");
    let created = surface.last_created().expect("a webview is created");

    assert!(
        created.label.starts_with(LABEL_PREFIX),
        "the child webview carries a browser-<n> label: {}",
        created.label
    );
    assert!(
        is_browser_webview_label(&created.label),
        "the browser-<n> label is refused an app command: {}",
        created.label
    );
    assert!(
        !is_browser_webview_label("main"),
        "the main webview still reaches the app's commands"
    );

    // Prove the gate is wired around every app command, not just that the predicate exists.
    let lib = include_str!("../src/lib.rs");
    assert!(
        lib.contains("gate_app_commands(tauri::generate_handler!["),
        "the invoke gate wraps the whole app command handler"
    );
    assert!(
        lib.contains("invoke.message.webview_ref().label()"),
        "the gate reads the calling webview's label"
    );
    assert!(
        lib.contains("is_browser_webview_label("),
        "the gate refuses a browser-<n> label before any app handler runs"
    );
}

#[test]
fn r7_the_browser_is_a_native_child_webview_built_with_unstable_not_an_iframe() {
    // R7: the page is built as a native Tauri child webview (WebviewBuilder + Window::add_child),
    // never an iframe, and the child-webview API is compiled in by tauri's unstable feature.
    let surface = include_str!("../src/features/browser/tauri_surface.rs");
    assert!(
        surface.contains("WebviewBuilder::new("),
        "the browser page is built by the native child-webview builder"
    );
    assert!(
        surface.contains(".add_child("),
        "the native child webview is attached to the window"
    );
    assert!(
        !surface.to_lowercase().contains("iframe"),
        "the browser page is not an iframe"
    );

    let cargo = include_str!("../Cargo.toml");
    let tauri_line = cargo
        .lines()
        .find(|line| line.trim_start().starts_with("tauri ="))
        .expect("the tauri dependency is declared");
    assert!(
        tauri_line.contains("\"unstable\""),
        "the child-webview builder needs tauri's unstable feature: {tauri_line}"
    );
}
