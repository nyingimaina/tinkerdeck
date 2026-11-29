//! `tdk mcp`: a Model Context Protocol server on stdio (BRS 7.12). Few tools with short
//! descriptions and compact results, so the tool list and every call cost an LLM very little.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, Write};

/// The guide for LLMs: printed by `tdk llms` and installed next to the exe as README-LLM.md.
pub const LLM_GUIDE: &str = include_str!("../../../../installer/llm-readme.md");

const PROTOCOL: &str = "2024-11-05";

const INSTRUCTIONS: &str = "Controls the user's local dev workspaces (Tinkerdeck). Address workspaces and terminals by name (or \"console\"). \
Cheap workflow: td_status (note its rev; pass it as since to get \"unchanged\"), td_up (waits until every terminal is READY or one fails), \
td_run (brief by default: counts plus only the failures; format \"full\" for everything), td_logs (new:true for only unseen output; errors, grep, dedupe, brief to narrow), \
td_wait for a pattern, td_git for git. Every parameter is documented in README-LLM.md next to tdk.exe (run `tdk llms` to print it).";

fn tool(name: &str, description: &str, props: Value, required: &[&str]) -> Value {
    json!({ "name": name, "description": description, "inputSchema": { "type": "object", "properties": props, "required": required } })
}

pub fn tools() -> Value {
    let workspace =
        json!({ "type": "string", "description": "Workspace name, unique prefix or id" });
    let term =
        json!({ "type": "string", "description": "Terminal name, or \"console\" / \"console:2\"" });
    json!([
        tool("td_status", "All workspaces with their terminals' states (and git branch if git=true). Start here. Reply ends with `rev`; pass it back as `since` to get just \"unchanged\".", json!({ "git": { "type": "boolean", "description": "add branch, dirty, ahead, behind" }, "since": { "type": "string", "description": "rev from the previous reply; same state returns unchanged" } }), &[]),
        tool("td_up", "Start every terminal of a workspace in order and (default) wait until each is READY, or one fails.", json!({ "workspace": workspace, "wait": { "type": "boolean", "description": "default true: return when ready or failed" }, "timeout_s": { "type": "integer", "description": "wait limit, default 120" } }), &["workspace"]),
        tool("td_down", "Stop every terminal of a workspace; returns when they are stopped.", json!({ "workspace": workspace }), &["workspace"]),
        tool("td_start", "Start one terminal (or a console).", json!({ "workspace": workspace, "terminal": term, "shell": { "type": "string", "description": "Console only: powershell.exe, pwsh.exe, cmd.exe, gitbash, wsl.exe" } }), &["workspace", "terminal"]),
        tool("td_stop", "Stop one terminal and everything it started.", json!({ "workspace": workspace, "terminal": term }), &["workspace", "terminal"]),
        tool("td_restart", "Stop then start one terminal.", json!({ "workspace": workspace, "terminal": term }), &["workspace", "terminal"]),
        tool("td_logs", "Recent plain-text output (no colour codes), filterable. `new` or `since` returns only unseen output.", json!({ "workspace": workspace, "terminal": term, "lines": { "type": "integer", "description": "default 60, max 1000" }, "since": { "type": "integer", "description": "cursor from a previous reply" }, "new": { "type": "boolean", "description": "only output since your last td_logs of this terminal" }, "grep": { "type": "string", "description": "keep lines containing this (a|b = either), case-insensitive" }, "context": { "type": "integer", "description": "lines around each grep/errors hit (max 20)" }, "errors": { "type": "boolean", "description": "only error-looking lines" }, "dedupe": { "type": "boolean", "description": "fold lines that differ only in numbers" }, "brief": { "type": "boolean", "description": "summarise test/build output" } }), &["workspace", "terminal"]),
        tool("td_wait", "Wait until a terminal prints `pattern` (ready detection), exits, or is running. Prefer this over polling logs.", json!({ "workspace": workspace, "terminal": term, "pattern": { "type": "string" }, "until": { "type": "string", "enum": ["exit", "running", "match"] }, "timeout_s": { "type": "integer", "description": "default 60, max 600" } }), &["workspace", "terminal"]),
        tool("td_send", "Type text into a running terminal (Enter is added unless enter=false).", json!({ "workspace": workspace, "terminal": term, "text": { "type": "string" }, "enter": { "type": "boolean" } }), &["workspace", "terminal", "text"]),
        tool("td_run", "Run one command in the workspace's folder; returns exit code and a brief result (test/build runners become counts plus only the failures). No terminal is kept.", json!({ "workspace": workspace, "command": { "type": "string" }, "cwd": { "type": "string", "description": "Subfolder, relative to the workspace root" }, "shell": { "type": "string", "description": "powershell.exe, pwsh.exe, cmd.exe, gitbash, wsl.exe" }, "timeout_s": { "type": "integer", "description": "default 60, max 600" }, "lines": { "type": "integer", "description": "tail length for format full" }, "format": { "type": "string", "enum": ["brief", "full"], "description": "default brief" }, "grep": { "type": "string" }, "context": { "type": "integer" }, "errors": { "type": "boolean" }, "dedupe": { "type": "boolean" } }), &["workspace", "command"]),
        tool("td_git", "Git for a workspace. op: status | branches | log | switch | commit | fetch | pull | push | sync. Pull is fast-forward only; push never forces.", json!({ "workspace": workspace, "op": { "type": "string", "enum": ["status", "branches", "log", "switch", "commit", "fetch", "pull", "push", "sync"] }, "branch": { "type": "string" }, "message": { "type": "string" }, "paths": { "type": "array", "items": { "type": "string" } }, "all": { "type": "boolean" }, "limit": { "type": "integer" } }), &["workspace", "op"]),
        tool("td_add", "Add a folder as a workspace; terminals (npm scripts, dotnet, docker compose...) are detected automatically.", json!({ "path": { "type": "string" }, "name": { "type": "string" } }), &["path"]),
        tool("td_detect", "Preview what td_add would detect in a folder.", json!({ "path": { "type": "string" } }), &["path"]),
        tool("td_shells", "Shells installed on this machine.", json!({}), &[])
    ])
}

/// State kept for one MCP connection: the last log cursor of each terminal (for `new: true`).
#[derive(Default)]
pub struct Session {
    cursors: HashMap<String, u64>,
}

fn cursor_key(args: &Value) -> String {
    let get = |k: &str| {
        args.get(k)
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_lowercase()
    };
    format!("{}|{}", get("workspace"), get("terminal"))
}

/// Engine method and params for a tool call.
pub fn route(name: &str, args: &Value) -> Result<(String, Value), String> {
    let direct = |m: &str| Ok((m.to_string(), args.clone()));
    match name {
        "td_status" => {
            // always ask for a revision so the model can say "unchanged" next time
            let mut a = args.clone();
            if let Some(o) = a.as_object_mut() {
                o.entry("since").or_insert(json!(""));
            }
            Ok(("status".to_string(), a))
        }
        "td_up" => {
            let mut a = args.clone();
            if let Some(o) = a.as_object_mut() {
                o.entry("wait").or_insert(json!(true));
            }
            Ok(("workspace.up".to_string(), a))
        }
        "td_down" => direct("workspace.down"),
        "td_start" => direct("term.start"),
        "td_stop" => direct("term.stop"),
        "td_restart" => direct("term.restart"),
        "td_logs" => direct("term.logs"),
        "td_wait" => direct("term.wait"),
        "td_send" => direct("term.send"),
        "td_run" => {
            // brief by default: the cheapest honest answer; `format: "full"` opts out
            let mut a = args.clone();
            if let Some(o) = a.as_object_mut() {
                if !o.contains_key("format")
                    && !o.contains_key("brief")
                    && !o.contains_key("grep")
                    && !o.contains_key("errors")
                    && !o.contains_key("dedupe")
                {
                    o.insert("format".into(), json!("brief"));
                }
            }
            Ok(("run".to_string(), a))
        }
        "td_add" => direct("workspace.add"),
        "td_detect" => direct("workspace.detect"),
        "td_shells" => direct("shells"),
        "td_git" => {
            let op = args
                .get("op")
                .and_then(|o| o.as_str())
                .ok_or("Missing \"op\".")?;
            let mut a = args.clone();
            if let Some(o) = a.as_object_mut() {
                o.remove("op");
            }
            Ok((format!("git.{op}"), a))
        }
        other => Err(format!("Unknown tool \"{other}\".")),
    }
}

/// Short text for the model; compact JSON unless a plain form is cheaper and clearer.
pub fn format_result(name: &str, v: &Value) -> String {
    let str_of = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("");
    match name {
        "td_status" if v.get("unchanged").is_some() => {
            format!("unchanged (rev {})", v["rev"].as_str().unwrap_or(""))
        }
        "td_status" if v.get("apps").is_some() => {
            format!("{}\n-- rev {}", v["apps"], v["rev"].as_str().unwrap_or(""))
        }
        "td_up" if v.get("ready").is_some() => {
            let secs = v["elapsed_ms"].as_f64().unwrap_or(0.0) / 1000.0;
            let terms = v["terminals"].as_array().cloned().unwrap_or_default();
            if v["ready"] == true {
                let names: Vec<String> = terms
                    .iter()
                    .map(|t| {
                        format!(
                            "{} {}",
                            t["name"].as_str().unwrap_or(""),
                            t["state"].as_str().unwrap_or("")
                        )
                    })
                    .collect();
                format!("READY in {secs:.1}s: {}", names.join(", "))
            } else {
                let mut out = match v.get("failed").and_then(|f| f.as_str()) {
                    Some(f) => format!("NOT READY after {secs:.1}s: {f} failed"),
                    None => format!("NOT READY after {secs:.1}s (timed out)"),
                };
                for t in terms.iter().filter(|t| t["ready"] != true) {
                    out.push_str(&format!(
                        "\n- {} [{}]",
                        t["name"].as_str().unwrap_or(""),
                        t["state"].as_str().unwrap_or("")
                    ));
                    for l in t
                        .get("tail")
                        .and_then(|x| x.as_str())
                        .unwrap_or("")
                        .lines()
                        .take(6)
                    {
                        out.push_str(&format!("\n    {l}"));
                    }
                }
                out
            }
        }
        "td_logs" => {
            let mut foot = format!("-- cursor {}, {}", v["cursor"], str_of("state"));
            if v["truncated"] == true {
                foot.push_str(", earlier output cut");
            }
            format!("{}\n{foot}", str_of("text"))
        }
        "td_wait" => format!(
            "{}: {} ({}) {:.1}s\n{}",
            if v["ok"] == true { "ok" } else { "not ok" },
            str_of("reason"),
            str_of("state"),
            v["elapsed_ms"].as_f64().unwrap_or(0.0) / 1000.0,
            str_of("text")
        ),
        "td_run" => {
            let head = if v["timedOut"] == true {
                "timed out".to_string()
            } else {
                format!("exit {}", v["exit"])
            };
            format!(
                "{head}{}\n{}",
                if v["truncated"] == true {
                    " (output cut)"
                } else {
                    ""
                },
                str_of("text")
            )
        }
        _ => v.to_string(),
    }
}

fn error(id: &Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

/// Handle one JSON-RPC message with a fresh session (used by the tests); `call` runs an engine method.
#[cfg(test)]
pub fn handle(
    msg: &Value,
    call: &mut dyn FnMut(&str, Value) -> Result<Value, String>,
) -> Option<Value> {
    handle_with(msg, call, &mut Session::default())
}

/// Like `handle`, with per-connection state (log cursors for `new: true`).
pub fn handle_with(
    msg: &Value,
    call: &mut dyn FnMut(&str, Value) -> Result<Value, String>,
    session: &mut Session,
) -> Option<Value> {
    let id = msg.get("id").cloned();
    let method = msg.get("method").and_then(|m| m.as_str()).unwrap_or("");
    let id = id?; // a notification has no id and gets no reply
    match method {
        "initialize" => {
            let want = msg["params"]["protocolVersion"]
                .as_str()
                .unwrap_or(PROTOCOL);
            Some(json!({ "jsonrpc": "2.0", "id": id, "result": {
                "protocolVersion": want,
                "capabilities": { "tools": {} },
                "serverInfo": { "name": "tinkerdeck", "version": env!("CARGO_PKG_VERSION") },
                "instructions": INSTRUCTIONS
            }}))
        }
        "ping" => Some(json!({ "jsonrpc": "2.0", "id": id, "result": {} })),
        "tools/list" => Some(json!({ "jsonrpc": "2.0", "id": id, "result": { "tools": tools() } })),
        "tools/call" => {
            let name = msg["params"]["name"].as_str().unwrap_or("");
            let args = msg["params"]
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            let (m, mut params) = match route(name, &args) {
                Ok(r) => r,
                Err(e) => return Some(error(&id, -32602, &e)),
            };
            let key = cursor_key(&args);
            if name == "td_logs" {
                if let Some(o) = params.as_object_mut() {
                    let wants_new = o.remove("new").and_then(|n| n.as_bool()).unwrap_or(false);
                    if wants_new && !o.contains_key("since") {
                        o.insert(
                            "since".into(),
                            json!(session.cursors.get(&key).copied().unwrap_or(0)),
                        );
                    }
                }
            }
            let (text, is_error) = match call(&m, params) {
                Ok(v) => {
                    if name == "td_logs" {
                        if let Some(c) = v.get("cursor").and_then(|c| c.as_u64()) {
                            session.cursors.insert(key, c);
                        }
                    }
                    (format_result(name, &v), false)
                }
                Err(e) => (e, true),
            };
            Some(
                json!({ "jsonrpc": "2.0", "id": id, "result": { "content": [{ "type": "text", "text": text }], "isError": is_error } }),
            )
        }
        other => Some(error(&id, -32601, &format!("Method not found: {other}"))),
    }
}

/// Serve MCP on stdin/stdout. The engine connection is made lazily, on the first tool call.
pub fn run_stdio() -> i32 {
    let mut client: Option<crate::client::Client> = None;
    let mut session = Session::default();
    let stdin = std::io::stdin();
    let mut out = std::io::stdout();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let reply = match serde_json::from_str::<Value>(&line) {
            Err(e) => Some(error(&Value::Null, -32700, &format!("Parse error: {e}"))),
            Ok(msg) => handle_with(
                &msg,
                &mut |method, params| {
                    if client.is_none() {
                        client = Some(crate::client::Client::connect(true)?);
                    }
                    match client.as_mut().map(|c| c.call(method, params.clone())) {
                        Some(Err(e))
                            if e.starts_with("Lost the connection")
                                || e.contains("closed the connection") =>
                        {
                            // the app restarted: reconnect once
                            client = Some(crate::client::Client::connect(true)?);
                            client.as_mut().ok_or("not connected")?.call(method, params)
                        }
                        Some(r) => r,
                        None => Err("not connected".into()),
                    }
                },
                &mut session,
            ),
        };
        if let Some(r) = reply {
            if writeln!(out, "{r}").is_err() || out.flush().is_err() {
                break;
            }
        }
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(msg: Value, reply: Result<Value, String>) -> (Option<Value>, Vec<(String, Value)>) {
        let mut seen = Vec::new();
        let r = handle(&msg, &mut |m, p| {
            seen.push((m.to_string(), p));
            reply.clone()
        });
        (r, seen)
    }

    #[test]
    fn initialize_announces_tools_and_cheap_usage_instructions() {
        let (r, _) = run(
            json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-03-26" } }),
            Ok(json!(null)),
        );
        let r = r.unwrap();
        assert_eq!(r["result"]["protocolVersion"], "2025-03-26");
        assert!(r["result"]["capabilities"]["tools"].is_object());
        assert_eq!(r["result"]["serverInfo"]["name"], "tinkerdeck");
        assert!(r["result"]["instructions"]
            .as_str()
            .unwrap()
            .contains("td_wait"));
    }

    #[test]
    fn notifications_get_no_reply_and_ping_works() {
        assert!(run(
            json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }),
            Ok(json!(null))
        )
        .0
        .is_none());
        assert_eq!(
            run(
                json!({ "jsonrpc": "2.0", "id": 5, "method": "ping" }),
                Ok(json!(null))
            )
            .0
            .unwrap()["result"],
            json!({})
        );
    }

    #[test]
    fn the_tool_list_is_small_valid_and_cheap() {
        let (r, _) = run(
            json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }),
            Ok(json!(null)),
        );
        let list = r.unwrap()["result"]["tools"].clone();
        let names: Vec<&str> = list
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["name"].as_str().unwrap())
            .collect();
        for n in [
            "td_status",
            "td_up",
            "td_down",
            "td_start",
            "td_stop",
            "td_restart",
            "td_logs",
            "td_wait",
            "td_send",
            "td_run",
            "td_git",
            "td_add",
            "td_detect",
            "td_shells",
        ] {
            assert!(names.contains(&n), "missing {n}");
        }
        for t in list.as_array().unwrap() {
            assert_eq!(t["inputSchema"]["type"], "object");
            assert!(
                t["description"].as_str().unwrap().len() < 260,
                "{}",
                t["name"]
            );
            let props = t["inputSchema"]["properties"].as_object().unwrap();
            for req in t["inputSchema"]["required"].as_array().unwrap() {
                assert!(
                    props.contains_key(req.as_str().unwrap()),
                    "{} requires an undeclared property",
                    t["name"]
                );
            }
        }
        let size = serde_json::to_string(&list).unwrap().len();
        assert!(
            size < 9000,
            "the tool list must stay cheap, got {size} bytes"
        );
    }

    #[test]
    fn tool_calls_map_to_engine_methods() {
        let cases = [
            ("td_status", json!({ "git": true }), "status"),
            ("td_up", json!({ "workspace": "Shop" }), "workspace.up"),
            (
                "td_start",
                json!({ "workspace": "Shop", "terminal": "api" }),
                "term.start",
            ),
            (
                "td_logs",
                json!({ "workspace": "Shop", "terminal": "api", "since": 5 }),
                "term.logs",
            ),
            (
                "td_wait",
                json!({ "workspace": "Shop", "terminal": "web", "pattern": "Local:" }),
                "term.wait",
            ),
            (
                "td_send",
                json!({ "workspace": "Shop", "terminal": "console", "text": "ls" }),
                "term.send",
            ),
            (
                "td_run",
                json!({ "workspace": "Shop", "command": "npm test" }),
                "run",
            ),
            ("td_add", json!({ "path": "E:\\x" }), "workspace.add"),
        ];
        for (tool, args, method) in cases {
            let (_, seen) = run(
                json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": tool, "arguments": args } }),
                Ok(json!({})),
            );
            assert_eq!(seen[0].0, method, "{tool}");
            // the engine receives everything the caller sent (defaults may be added on top)
            for (k, v) in args.as_object().unwrap() {
                assert_eq!(&seen[0].1[k], v, "{tool}: {k}");
            }
        }
    }

    #[test]
    fn td_git_routes_by_op_and_drops_it_from_the_params() {
        let (_, seen) = run(
            json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "td_git", "arguments": { "workspace": "Shop", "op": "commit", "message": "m", "all": true } } }),
            Ok(json!({ "commit": "abc1234" })),
        );
        assert_eq!(seen[0].0, "git.commit");
        assert_eq!(
            seen[0].1,
            json!({ "workspace": "Shop", "message": "m", "all": true })
        );
        let (r, seen) = run(
            json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "td_git", "arguments": { "workspace": "Shop" } } }),
            Ok(json!({})),
        );
        assert!(seen.is_empty());
        assert_eq!(r.unwrap()["error"]["code"], -32602);
    }

    /// R7: the MCP surface carries the Workspace name, not the old App/Project concept.
    #[test]
    fn r7_mcp_tools_and_docs_speak_of_workspaces() {
        let list = tools();
        let tools = list.as_array().unwrap();
        let concept_words = |s: &str| -> Vec<String> {
            s.split(|c: char| !c.is_alphanumeric())
                .filter(|w| !w.is_empty())
                .map(|w| w.to_lowercase())
                .collect()
        };
        for t in tools {
            let name = t["name"].as_str().unwrap();
            let props = t["inputSchema"]["properties"].as_object().unwrap();
            assert!(
                !props.contains_key("app"),
                "{name} still takes an `app` argument"
            );
            let description = t["description"].as_str().unwrap();
            for w in concept_words(description) {
                assert!(
                    w != "app" && w != "apps" && w != "project" && w != "projects",
                    "{name} description still names the old concept: {description}"
                );
            }
        }
        for name in [
            "td_up",
            "td_down",
            "td_start",
            "td_stop",
            "td_restart",
            "td_logs",
            "td_wait",
            "td_send",
            "td_run",
            "td_git",
        ] {
            let t = tools.iter().find(|t| t["name"] == name).unwrap();
            assert!(
                t["inputSchema"]["properties"].get("workspace").is_some(),
                "{name} must take a workspace argument"
            );
            assert!(
                t["inputSchema"]["required"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|r| r == "workspace"),
                "{name} must require workspace"
            );
        }
        for (tool, args, method) in [
            ("td_up", json!({ "workspace": "Shop" }), "workspace.up"),
            ("td_down", json!({ "workspace": "Shop" }), "workspace.down"),
            ("td_add", json!({ "path": "E:\\x" }), "workspace.add"),
            ("td_detect", json!({ "path": "E:\\x" }), "workspace.detect"),
        ] {
            let (m, p) = route(tool, &args).unwrap();
            assert_eq!(m.as_str(), method, "{tool} routes to {m}");
            for (k, v) in args.as_object().unwrap() {
                assert_eq!(&p[k.as_str()], v, "{tool} sends an unchanged {k}");
            }
        }
        let guide = LLM_GUIDE.to_lowercase();
        let short = LLMS_TXT.to_lowercase();
        for doc in [&guide, &short] {
            assert!(
                doc.contains("workspace"),
                "the LLM docs must speak of workspaces"
            );
            assert!(
                !doc.contains("**apps**"),
                "the LLM docs still name the concept apps"
            );
        }
    }

    #[test]
    fn results_are_compact_text_and_engine_errors_are_tool_errors_not_protocol_errors() {
        let (r, _) = run(
            json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "td_status", "arguments": {} } }),
            Ok(json!([{ "app": "Shop", "state": "running" }])),
        );
        let r = r.unwrap();
        assert_eq!(r["result"]["isError"], false);
        assert_eq!(
            r["result"]["content"][0]["text"],
            "[{\"app\":\"Shop\",\"state\":\"running\"}]"
        );
        let (e, _) = run(
            json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "td_up", "arguments": { "workspace": "zz" } } }),
            Err("No single workspace matches \"zz\".".into()),
        );
        let e = e.unwrap();
        assert_eq!(e["result"]["isError"], true);
        assert!(e["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("No single workspace"));
        assert!(e.get("error").is_none());
    }

    #[test]
    fn logs_wait_and_run_have_short_plain_forms() {
        assert_eq!(
            format_result(
                "td_logs",
                &json!({ "text": "a\nb", "cursor": 42, "state": "running", "truncated": false })
            ),
            "a\nb\n-- cursor 42, running"
        );
        assert!(format_result(
            "td_logs",
            &json!({ "text": "x", "cursor": 1, "state": "running", "truncated": true })
        )
        .ends_with("earlier output cut"));
        assert_eq!(
            format_result(
                "td_wait",
                &json!({ "ok": true, "reason": "matched", "state": "running", "text": "Local: http://x", "elapsed_ms": 1500 })
            ),
            "ok: matched (running) 1.5s\nLocal: http://x"
        );
        assert_eq!(
            format_result(
                "td_run",
                &json!({ "exit": 0, "timedOut": false, "text": "done", "truncated": false })
            ),
            "exit 0\ndone"
        );
        assert!(format_result(
            "td_run",
            &json!({ "exit": null, "timedOut": true, "text": "", "truncated": false })
        )
        .starts_with("timed out"));
    }

    // ---- documentation must keep up with the functionality (BRS 7.12)

    const LLMS_TXT: &str = include_str!("../../../../llms.txt");

    #[test]
    fn the_guide_documents_every_tool_and_every_parameter_of_every_tool() {
        for t in tools().as_array().unwrap() {
            let name = t["name"].as_str().unwrap();
            assert!(
                LLM_GUIDE.contains(&format!("`{name}`")),
                "README-LLM.md does not mention the tool {name}"
            );
            for key in t["inputSchema"]["properties"].as_object().unwrap().keys() {
                assert!(
                    LLM_GUIDE.contains(&format!("`{key}`")),
                    "README-LLM.md does not document `{key}` (a parameter of {name})"
                );
            }
            if let Some(e) = t["inputSchema"]["properties"]["format"]["enum"].as_array() {
                for v in e {
                    assert!(
                        LLM_GUIDE.contains(v.as_str().unwrap()),
                        "enum value {v} of {name} is undocumented"
                    );
                }
            }
            if let Some(e) = t["inputSchema"]["properties"]["op"]["enum"].as_array() {
                for v in e {
                    assert!(
                        LLM_GUIDE.contains(&format!("`{}`", v.as_str().unwrap())),
                        "git op {v} is undocumented"
                    );
                }
            }
        }
    }

    #[test]
    fn the_guide_documents_every_command_line_flag_and_command() {
        let flags: std::collections::BTreeSet<String> = crate::cli::HELP
            .split_whitespace()
            .map(|w| w.trim_matches(|c: char| !(c.is_alphanumeric() || c == '-')))
            .filter(|w| w.starts_with("--") && w.len() > 2)
            .map(String::from)
            .collect();
        assert!(
            flags.len() >= 15,
            "expected to find the flags in the help text, found {flags:?}"
        );
        for f in &flags {
            assert!(
                LLM_GUIDE.contains(f.as_str()),
                "README-LLM.md does not mention the flag {f}"
            );
        }
        for cmd in [
            "status",
            "up",
            "down",
            "add",
            "detect",
            "start",
            "stop",
            "restart",
            "logs",
            "wait",
            "send",
            "run",
            "git",
            "shells",
            "doctor",
            "ping",
            "update",
            "ui",
            "quit",
            "mcp install",
            "mcp status",
            "mcp config",
            "mcp uninstall",
            "llms",
            "version",
            "help",
        ] {
            assert!(
                LLM_GUIDE.contains(&format!("tdk {cmd}"))
                    || LLM_GUIDE.contains(&format!("{cmd} "))
                    || LLM_GUIDE.contains(&format!("`{cmd}`")),
                "README-LLM.md does not mention the command {cmd}"
            );
            assert!(
                crate::cli::HELP.contains(cmd),
                "tdk help does not mention {cmd}"
            );
        }
    }

    #[test]
    fn the_guide_covers_discovery_ready_checks_and_the_token_saving_rules() {
        for needle in [
            "tdk help",
            "tdk status",
            "tdk mcp install",
            "tdk mcp config",
            "tdk doctor",
            "opencode",
            "README-LLM.md",
            "readyPattern",
            "readyUrl",
            "READY",
            "rev",
            "unchanged",
            "cursor",
            "new: true",
            "format: \"full\"",
            "fast-forward",
            "never force",
        ] {
            assert!(LLM_GUIDE.contains(needle), "guide is missing {needle}");
        }
        assert!(
            LLM_GUIDE.len() < 16_000,
            "keep the guide cheap to read, now {} bytes",
            LLM_GUIDE.len()
        );
    }

    #[test]
    fn llms_txt_and_the_server_instructions_name_every_tool() {
        for t in tools().as_array().unwrap() {
            let name = t["name"].as_str().unwrap();
            assert!(LLMS_TXT.contains(name), "llms.txt does not mention {name}");
        }
        assert!(LLMS_TXT.contains("README-LLM.md") && LLMS_TXT.contains("tdk llms"));
        for word in ["td_status", "td_up", "td_run", "td_logs"] {
            assert!(
                INSTRUCTIONS.contains(word),
                "server instructions do not mention {word}"
            );
        }
        assert!(
            INSTRUCTIONS.contains("README-LLM.md") || INSTRUCTIONS.contains("tdk llms"),
            "instructions must say where the full guide is"
        );
    }

    #[test]
    fn token_saving_defaults_are_applied_unless_the_model_overrides_them() {
        let routed = |name: &str, args: Value| route(name, &args).unwrap().1;
        assert_eq!(
            routed("td_status", json!({}))["since"],
            "",
            "status always asks for a revision"
        );
        assert_eq!(routed("td_status", json!({ "since": "ab" }))["since"], "ab");
        assert_eq!(
            routed("td_up", json!({ "workspace": "Shop" }))["wait"],
            true
        );
        assert_eq!(
            routed("td_up", json!({ "workspace": "Shop", "wait": false }))["wait"],
            false
        );
        assert_eq!(
            routed(
                "td_run",
                json!({ "workspace": "Shop", "command": "npm test" })
            )["format"],
            "brief"
        );
        assert_eq!(
            routed(
                "td_run",
                json!({ "workspace": "Shop", "command": "x", "format": "full" })
            )["format"],
            "full"
        );
        assert!(
            routed(
                "td_run",
                json!({ "workspace": "Shop", "command": "x", "grep": "FAIL" })
            )
            .get("format")
            .is_none(),
            "a filter replaces the brief default"
        );
    }

    #[test]
    fn new_true_reads_only_output_since_the_last_lc_logs_of_that_terminal() {
        let mut session = Session::default();
        let mut seen: Vec<Value> = Vec::new();
        let mut cursor = 100u64;
        let mut call = |_: &str, p: Value| -> Result<Value, String> {
            seen.push(p);
            cursor += 50;
            Ok(json!({ "text": "x", "cursor": cursor, "state": "running", "truncated": false }))
        };
        let msg = |args: Value| json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "td_logs", "arguments": args } });
        handle_with(
            &msg(json!({ "workspace": "Shop", "terminal": "api", "new": true })),
            &mut call,
            &mut session,
        );
        handle_with(
            &msg(json!({ "workspace": "shop", "terminal": "API", "new": true })),
            &mut call,
            &mut session,
        );
        handle_with(
            &msg(json!({ "workspace": "Shop", "terminal": "web", "new": true })),
            &mut call,
            &mut session,
        );
        handle_with(
            &msg(json!({ "workspace": "Shop", "terminal": "api", "new": true, "since": 7 })),
            &mut call,
            &mut session,
        );
        handle_with(
            &msg(json!({ "workspace": "Shop", "terminal": "api" })),
            &mut call,
            &mut session,
        );
        assert_eq!(seen[0]["since"], 0, "first read starts at the beginning");
        assert_eq!(
            seen[1]["since"], 150,
            "the next read starts where the last one ended (case-insensitive key)"
        );
        assert_eq!(seen[2]["since"], 0, "another terminal has its own cursor");
        assert_eq!(seen[3]["since"], 7, "an explicit since wins");
        assert!(
            seen[4].get("since").is_none(),
            "without new or since the whole recent output is returned"
        );
        assert!(
            seen.iter().all(|p| p.get("new").is_none()),
            "`new` is a client-side switch and is never sent to the engine"
        );
    }

    #[test]
    fn status_and_up_results_have_short_plain_forms() {
        assert_eq!(
            format_result(
                "td_status",
                &json!({ "unchanged": true, "rev": "ab12cd34" })
            ),
            "unchanged (rev ab12cd34)"
        );
        let s = format_result(
            "td_status",
            &json!({ "rev": "ab12cd34", "apps": [{ "app": "Shop", "state": "running" }] }),
        );
        assert_eq!(
            s,
            "[{\"app\":\"Shop\",\"state\":\"running\"}]\n-- rev ab12cd34"
        );
        let ready = json!({ "ready": true, "elapsed_ms": 4200, "terminals": [{ "name": "api", "state": "running", "ready": true }] });
        assert_eq!(format_result("td_up", &ready), "READY in 4.2s: api running");
        let bad = json!({ "ready": false, "failed": "api", "elapsed_ms": 900, "terminals": [{ "name": "api", "state": "exited:3", "ready": false, "tail": "exit 3\nERROR: boom" }] });
        let f = format_result("td_up", &bad);
        assert!(
            f.starts_with("NOT READY after 0.9s: api failed") && f.contains("ERROR: boom"),
            "{f}"
        );
        assert!(
            format_result("td_up", &json!([{ "name": "api", "state": "running" }]))
                .starts_with('['),
            "a non-wait up keeps the plain list"
        );
    }

    #[test]
    fn unknown_tools_and_methods_are_protocol_errors() {
        let (r, _) = run(
            json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": { "name": "td_nope" } }),
            Ok(json!({})),
        );
        assert_eq!(r.unwrap()["error"]["code"], -32602);
        let (r, _) = run(
            json!({ "jsonrpc": "2.0", "id": 4, "method": "resources/list" }),
            Ok(json!({})),
        );
        assert_eq!(r.unwrap()["error"]["code"], -32601);
    }
}
