//! Whether a request may go to Hakiri, and what the developer is told when it may not.

use serde_json::{json, Value};
use tinkerdeck_lib::features::hakiri::readiness::{blocker, effective_tool};

fn setup(ready: bool) -> Value {
    json!({
        "ready": ready,
        "summary": "Claude Code is installed but needs a sign-in. claude auth login",
        "nextSteps": [{
            "title": "Sign in to Claude",
            "description": "Run this in a terminal and complete the browser sign-in.",
            "command": "claude auth login",
            "url": "https://example.test/auth",
            "platform": null,
            "canRun": false
        }],
        "tools": [
            { "id": "claude-code", "title": "Claude Code", "found": true, "ready": false, "nextSteps": [] },
            { "id": "opencode", "title": "opencode", "found": true, "ready": true, "nextSteps": [] },
            { "id": "codex", "title": "Codex", "found": false, "ready": false,
              "nextSteps": [{ "title": "Install Codex", "command": "npm install -g @openai/codex" }] }
        ]
    })
}

fn hello(version: &str) -> Value {
    json!({ "hakiriVersion": version })
}

#[test]
fn a_saved_opencode_model_without_a_tool_still_goes_to_opencode() {
    for model in ["opencode-go/deepseek-v4.1-flash", "opencode/big-pickle"] {
        assert_eq!(
            effective_tool(None, Some(model)).as_deref(),
            Some("opencode")
        );
    }
    assert_eq!(
        effective_tool(Some("codex"), Some("opencode/x")).as_deref(),
        Some("codex")
    );
    assert_eq!(effective_tool(None, Some("sonnet")), None);
    assert_eq!(effective_tool(Some("  "), None), None);
}

#[test]
fn a_ready_chosen_tool_is_not_blocked_by_another_tools_sign_in() {
    assert!(blocker(&setup(false), &hello("0.3.2"), Some("opencode")).is_none());
}

#[test]
fn a_chosen_tool_that_is_not_ready_is_named_with_its_own_steps() {
    let signed_out = blocker(&setup(true), &hello("0.3.2"), Some("claude-code")).unwrap();
    assert_eq!(
        signed_out.message,
        "Claude Code needs setup before Hakiri can use it."
    );

    let missing = blocker(&setup(true), &hello("0.3.2"), Some("codex")).unwrap();
    assert_eq!(missing.message, "Codex was not found by Hakiri.");
    assert_eq!(
        missing.next_steps.as_deref(),
        Some("Install Codex. Run: npm install -g @openai/codex")
    );
}

#[test]
fn with_no_chosen_tool_the_summary_and_readable_steps_are_shown() {
    let blocked = blocker(&setup(false), &hello("0.3.2"), None).unwrap();

    assert!(blocked
        .message
        .starts_with("Claude Code is installed but needs a sign-in."));
    let steps = blocked.next_steps.unwrap();
    assert_eq!(
        steps,
        "Sign in to Claude: Run this in a terminal and complete the browser sign-in. Run: claude auth login (https://example.test/auth)"
    );
    assert!(!steps.contains("canRun"));
}

#[test]
fn an_old_hakiri_says_that_updating_may_be_the_fix() {
    let blocked = blocker(&setup(false), &hello("0.3.1"), None).unwrap();

    assert!(blocked.message.contains("This is Hakiri 0.3.1"));
}

#[test]
fn a_reply_without_a_tool_list_falls_back_to_the_overall_readiness() {
    let bare = json!({ "ready": true });
    assert!(blocker(&bare, &json!({}), Some("opencode")).is_none());
    let not = json!({ "ready": false, "nextSteps": ["Run hakiri setup"] });
    let blocked = blocker(&not, &json!({}), Some("opencode")).unwrap();
    assert_eq!(blocked.message, "Hakiri is not ready.");
    assert_eq!(blocked.next_steps.as_deref(), Some("Run hakiri setup"));
}
