//! R6/A7: freeze the launch rules with the transparent stdin hooks (R1, A1). An app command keeps
//! its exact arguments for CMD, WSL and empty launches; PowerShell and Git Bash only prepend the
//! fixed hook prelude before the unchanged command string.

use std::path::Path;
use tinkerdeck_lib::features::shell_integration::augment;
use tinkerdeck_lib::features::stdin_prompt::hooks;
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
    let git_bash = shells::spec(shells::GITBASH, "b", "npm test", cwd());
    assert_eq!(&git_bash.args[..2], ["--login", "-c"]);
    assert_eq!(
        git_bash.args[2],
        format!("{}\nnpm test", hooks::git_bash_prelude())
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
    assert!(ps.args[2].starts_with(hooks::powershell_prelude()));
    assert!(ps.args[2].contains("\necho hi\n$__ok = $?"));
    assert!(ps.args[2].contains("exit $LASTEXITCODE"));
    assert_eq!(ps.args[2].matches("function global:Read-Host").count(), 1);
    assert_eq!(ps.args[2].matches("exit $LASTEXITCODE").count(), 1);

    // Interactive empty-command launches and unknown shells keep their exact arguments.
    assert_eq!(
        shells::spec(shells::POWERSHELL, "p", "", cwd()).args,
        ["-NoLogo"]
    );
    assert_eq!(
        shells::spec(shells::PWSH, "p", "  ", cwd()).args,
        ["-NoLogo"]
    );
    assert_eq!(shells::spec(shells::CMD, "c", "", cwd()).args, ["/D"]);
    assert_eq!(
        shells::spec(shells::GITBASH, "b", "", cwd()).args,
        ["--login", "-i"]
    );
    assert_eq!(
        shells::spec("unknown-shell", "p", "", cwd()).args,
        ["-NoLogo"]
    );
}

#[test]
fn a1_hook_preludes_apply_to_app_launches_only_and_keep_the_exit_code_wrapper() {
    // PowerShell and pwsh prepend the hook prelude before the unchanged command and its wrapper.
    for id in [shells::POWERSHELL, shells::PWSH] {
        let ps = shells::spec(id, "p", "echo hi", cwd());
        assert_eq!(&ps.args[..2], ["-NoLogo", "-Command"], "{id}");
        assert!(ps.args[2].starts_with(hooks::powershell_prelude()), "{id}");
        assert!(ps.args[2].contains("\necho hi\n$__ok = $?"), "{id}");
        assert!(ps.args[2].contains("exit $LASTEXITCODE"), "{id}");
        assert_eq!(
            ps.args[2].matches(hooks::powershell_prelude()).count(),
            1,
            "{id}: prelude added once per launch"
        );
        assert_eq!(
            ps.args[2].matches("exit $LASTEXITCODE").count(),
            1,
            "{id}: one exit-code wrapper"
        );
    }

    // Git Bash prepends the read hook inside its -c command string, once per launch.
    let bash = shells::spec(shells::GITBASH, "b", "npm test", cwd());
    assert_eq!(&bash.args[..2], ["--login", "-c"]);
    assert_eq!(
        bash.args[2],
        format!("{}\nnpm test", hooks::git_bash_prelude())
    );
    assert_eq!(bash.args[2].matches("export -f read").count(), 1);

    // CMD and WSL app commands are untouched.
    assert_eq!(
        shells::spec(shells::CMD, "c", "dir /b & echo done", cwd()).args,
        ["/D", "/C", "dir /b & echo done"]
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
