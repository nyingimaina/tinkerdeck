//! R6/A7: freeze the existing launch rules before the completion adapter extends interactive
//! Consoles. An app command must keep its exact arguments for every shell.

use std::path::Path;
use tinkerdeck_lib::features::shell_integration::augment;
use tinkerdeck_lib::shells::{self, Spec};

fn cwd() -> &'static Path {
    Path::new("E:\\code\\Qonsol\\frontend")
}

#[test]
fn r6_existing_non_interactive_launch_rules_are_unchanged() {
    assert_eq!(
        shells::spec(shells::CMD, "c", "dir /b & echo done", cwd()).args,
        ["/D", "/C", "dir /b & echo done"]
    );
    assert_eq!(
        shells::spec(shells::GITBASH, "b", "npm test", cwd()).args,
        ["--login", "-c", "npm test"]
    );
    assert_eq!(
        shells::spec(shells::WSL, "w", "ls -la", cwd()).args,
        [
            "--cd",
            "E:\\code\\Qonsol\\frontend",
            "-e",
            "bash",
            "-lc",
            "ls -la"
        ]
    );

    let ps = shells::spec(shells::POWERSHELL, "p", "echo hi", cwd());
    assert_eq!(&ps.args[..2], ["-NoLogo", "-Command"]);
    assert!(ps.args[2].starts_with("echo hi\n"));
    assert!(ps.args[2].contains("exit $LASTEXITCODE"));
}

#[test]
fn r6_the_completion_adapter_does_not_touch_an_app_command_for_any_shell() {
    for id in [
        shells::POWERSHELL,
        shells::PWSH,
        shells::CMD,
        shells::GITBASH,
        shells::WSL,
    ] {
        let command: Spec = shells::spec(id, "program", "npm run build", cwd());
        let augmented = augment(command.clone(), id, "npm run build");
        assert_eq!(augmented, command, "{id}");
        assert!(
            !augmented
                .args
                .iter()
                .any(|a| a.contains("633") || a.contains("133")),
            "{id}: {:?}",
            augmented.args
        );
    }
}
