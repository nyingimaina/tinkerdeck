#![cfg(windows)]

//! The persisted resource-readout preference and its core toggle (R7): additive default on,
//! round-trip under camelCase with other fields preserved, locked-config protection, and the
//! monitor only switches after a successful save.

use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tempfile::tempdir;
use tinkerdeck_lib::config::{ConfigStore, FILE_NAME};
use tinkerdeck_lib::features::resources::commands::save_resource_readout;
use tinkerdeck_lib::features::resources::{
    ProcessCounters, ProcessRow, ProcessSource, ResourceMonitor, UsageState,
};
use tinkerdeck_lib::model::Config;

fn write(dir: &Path, text: &str) {
    fs::write(dir.join(FILE_NAME), text).expect("write config");
}

fn read(dir: &Path) -> String {
    fs::read_to_string(dir.join(FILE_NAME)).expect("read config")
}

struct CountingSource {
    calls: Arc<AtomicUsize>,
}

impl ProcessSource for CountingSource {
    fn processes(&self) -> Result<Vec<ProcessRow>, String> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        Ok(vec![ProcessRow {
            pid: 100,
            parent_pid: 0,
        }])
    }

    fn counters(&self, _pid: u32) -> Result<Option<ProcessCounters>, String> {
        Ok(Some(ProcessCounters {
            cpu_time_100ns: 0,
            working_set_bytes: 10,
        }))
    }

    fn processors(&self) -> u32 {
        1
    }
}

fn counting_monitor() -> (ResourceMonitor, Arc<AtomicUsize>) {
    let calls = Arc::new(AtomicUsize::new(0));
    let monitor = ResourceMonitor::new(
        Arc::new(CountingSource {
            calls: calls.clone(),
        }),
        100,
        Arc::new(Vec::new),
        Arc::new(|_| {}),
        Duration::from_secs(2),
    );
    (monitor, calls)
}

#[test]
fn r7_config_without_resource_readout_loads_with_the_readout_on() {
    let d = tempdir().expect("dir");
    write(
        d.path(),
        r#"{"version":2,"theme":"dark","shell":"powershell.exe","workspaces":[]}"#,
    );
    let store = ConfigStore::load(d.path());
    assert!(store.config().resource_readout);
    assert!(Config::default().resource_readout);

    let parsed: Config =
        serde_json::from_str(r#"{"version":2,"workspaces":[]}"#).expect("old config parses");
    assert!(parsed.resource_readout);
    assert_eq!(parsed.version, 2);
}

#[test]
fn r7_resource_readout_false_round_trips_and_preserves_other_fields() {
    let d = tempdir().expect("dir");
    write(
        d.path(),
        r#"{"version":2,"theme":"light","shell":"pwsh.exe","lastRunning":["a1"],"workspaceSwitchAnimation":false,"tabSwitchAnimation":false,"workspaces":[{"id":"a1","name":"Shop","root":"C:\\shop"}],"update":{"autoCheck":false,"skippedVersion":"9.9.9","lastChecked":42},"hakiri":{"commitMessage":{"model":"opus","tool":"claude"}}}"#,
    );
    let mut store = ConfigStore::load(d.path());
    store
        .set_resource_readout(false)
        .expect("save resource readout");

    let value: serde_json::Value =
        serde_json::from_str(&read(d.path())).expect("saved config is JSON");
    assert_eq!(value["resourceReadout"], serde_json::json!(false));
    assert_eq!(value["version"], serde_json::json!(2));
    assert_eq!(value["theme"], serde_json::json!("light"));
    assert_eq!(value["shell"], serde_json::json!("pwsh.exe"));
    assert_eq!(value["workspaces"][0]["id"], serde_json::json!("a1"));
    assert_eq!(value["workspaceSwitchAnimation"], serde_json::json!(false));
    assert_eq!(value["tabSwitchAnimation"], serde_json::json!(false));
    assert_eq!(value["update"]["autoCheck"], serde_json::json!(false));
    assert_eq!(
        value["hakiri"]["commitMessage"]["model"],
        serde_json::json!("opus")
    );

    let reloaded = ConfigStore::load(d.path());
    assert!(!reloaded.config().resource_readout);
    assert_eq!(reloaded.config().version, 2);
    assert_eq!(reloaded.config().theme, "light");

    let mut back = ConfigStore::load(d.path());
    back.set_resource_readout(true).expect("save on again");
    let value: serde_json::Value =
        serde_json::from_str(&read(d.path())).expect("saved config is JSON");
    assert_eq!(value["resourceReadout"], serde_json::json!(true));
    assert_eq!(value["workspaceSwitchAnimation"], serde_json::json!(false));
}

#[test]
fn r7_a_locked_config_refuses_the_readout_save_and_leaves_the_file_untouched() {
    let d = tempdir().expect("dir");
    write(d.path(), "broken");
    let mut store = ConfigStore::load(d.path());
    assert!(store.status().locked);
    let result = store.set_resource_readout(false);
    assert!(result.is_err());
    assert_eq!(read(d.path()), "broken");

    let (monitor, calls) = counting_monitor();
    let refused = save_resource_readout(&mut store, &monitor, false);
    assert!(
        refused.is_err(),
        "a failed save must not toggle the monitor"
    );
    monitor.sample_tick(Instant::now());
    assert_eq!(
        calls.load(Ordering::SeqCst),
        1,
        "the monitor is still enabled after the refused save"
    );
}

#[test]
fn r7_saving_the_preference_toggles_the_monitor_and_stops_its_work() {
    let d = tempdir().expect("dir");
    let mut store = ConfigStore::load(d.path());
    let (monitor, calls) = counting_monitor();

    save_resource_readout(&mut store, &monitor, false).expect("save off");
    assert!(!store.config().resource_readout);
    assert_eq!(monitor.reading().state, UsageState::Measuring);
    let before = calls.load(Ordering::SeqCst);
    monitor.sample_tick(Instant::now());
    assert_eq!(
        calls.load(Ordering::SeqCst),
        before,
        "switching the preference off stops sampling"
    );

    save_resource_readout(&mut store, &monitor, true).expect("save on");
    assert!(store.config().resource_readout);
    assert_eq!(monitor.reading().state, UsageState::Measuring);
    monitor.sample_tick(Instant::now() + Duration::from_secs(4));
    assert_eq!(
        calls.load(Ordering::SeqCst),
        before + 1,
        "switching the preference back on resumes sampling"
    );

    let reloaded = ConfigStore::load(d.path());
    assert!(reloaded.config().resource_readout);
}
