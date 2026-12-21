//! Characterization of the legacy saved terminal shape before placement is added (USR-004, A1).

use tinkerdeck_lib::model::{Config, TerminalDef, WorkspaceDef};

#[test]
fn a_saved_terminal_without_placement_keeps_its_existing_fields_and_defaults() {
    let config: Config = serde_json::from_str(
        r#"{"version":1,"apps":[{"id":"a","name":"A","root":"C:\\work","terminals":[{"id":"t","name":"api","command":"npm run dev"}]}]}"#,
    )
    .expect("legacy config parses");
    let t = &config.workspaces[0].terminals[0];
    assert_eq!(t.id, "t");
    assert_eq!(t.name, "api");
    assert_eq!(t.cwd, ".");
    assert_eq!(t.command, "npm run dev");
    assert_eq!(t.stop_command, None);
    assert!(t.env.is_empty());
    assert_eq!(t.shell, None);
    assert!(t.executable);
    assert_eq!(t.ready_pattern, None);
    assert_eq!(t.ready_url, None);
}

#[test]
fn a_terminal_saved_today_keeps_its_existing_json_shape() {
    let t = TerminalDef {
        id: "t".into(),
        name: "api".into(),
        cwd: ".".into(),
        command: "npm run dev".into(),
        ..Default::default()
    };
    let saved = serde_json::to_string(&t).expect("terminal serialises");
    assert!(saved.contains(r#""executable":true"#));
    assert!(!saved.contains("readyPattern"));
    assert!(!saved.contains("stopCommand"));
    assert!(
        !saved.contains("placement"),
        "a Show In Tab terminal keeps the older file shape: {saved}"
    );
}

#[test]
fn workspaces_round_trip_through_the_saved_model() {
    let w = WorkspaceDef {
        id: "a".into(),
        name: "A".into(),
        root: "C:\\work".into(),
        terminals: vec![TerminalDef {
            id: "t".into(),
            name: "api".into(),
            ..Default::default()
        }],
        ..Default::default()
    };
    let saved = serde_json::to_string(&w).expect("workspace serialises");
    let read: WorkspaceDef = serde_json::from_str(&saved).expect("workspace parses");
    assert_eq!(read, w);
}
