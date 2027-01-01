//! Thin command shells and the plain functions under them (R1-R5).
//!
//! Every rule change is validated in the core here, never only in the window. The window names a
//! workspace by id; its folder always comes from the saved config, so it cannot point a check at
//! another folder.

use super::history::{self, Finished};
use super::range::{self, Mode};
use super::rules::{self, Rule, RuleInput};
use super::sorting::{self, SortResult};
use super::store::{self, RuleStore};
use super::{run_check_recorded, stack, starter, CheckArgs, CheckResult};
use crate::commands::AppState;
use crate::features::hakiri::diff::Snapshot;
use crate::features::hakiri::settings::HakiriLocationStore;
use crate::features::hakiri::sidecar::Spawner;
use crate::features::hakiri::{resolve, session};
use crate::logger;
use crate::shared::progress::emit_progress;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, State};

const HAKIRI_MISSING: &str =
    "Hakiri was not found. Install it or set HAKIRI_BIN to its executable.";
const CHECK_RUNNING: &str = "A check is already running. Wait for it to finish and try again.";
const STARTER_WAITS: &str =
    "Another check or rule writing is running, so this workspace's starting \
    rules will be written the next time you open this tab.";
const SORT_WAITS: &str =
    "Another check or rule writing is running, so your rules were not sorted into areas.";

/// Admit one check (or starter-rules request) at a time, apart from commit messages (A3).
pub fn admit_check() -> Result<session::Permit<'static>, String> {
    session::quality_gate()
        .try_enter()
        .ok_or_else(|| CHECK_RUNNING.to_string())
}

/// The same gate for starter rules: a busy one says when they will be written instead (R1).
pub fn admit_starter() -> Result<session::Permit<'static>, starter::StarterResult> {
    admit_check().map_err(|_| starter::StarterResult {
        status: "failed".into(),
        message: Some(STARTER_WAITS.into()),
        rules: Vec::new(),
        saved: false,
    })
}

/// The same gate for sorting rules into areas: a busy one leaves them for the next open (R8).
pub fn admit_sort() -> Result<session::Permit<'static>, SortResult> {
    admit_check().map_err(|_| SortResult::failed(SORT_WAITS))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DefaultRuleView {
    pub rule: Rule,
    pub enabled: bool,
    /// A workspace rule with the same id wins for this workspace.
    pub overridden: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalRuleView {
    pub rule: Rule,
    pub overridden: bool,
}

/// Both rule layers for one workspace, in plain words for the rules screen.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RulesView {
    /// A saved-rules problem to show; checks still run.
    pub notice: Option<String>,
    pub defaults: Vec<DefaultRuleView>,
    pub global: Vec<GlobalRuleView>,
    pub workspace: Vec<Rule>,
    pub starter_done: bool,
}

fn view_of(store: &RuleStore, workspace_id: &str) -> RulesView {
    let own = store.workspace_rules(workspace_id);
    let shadowed = |id: &str| own.iter().any(|rule| rule.id.eq_ignore_ascii_case(id));
    let global_shadowed = |id: &str| {
        store
            .global_rules()
            .iter()
            .any(|rule| rule.id.eq_ignore_ascii_case(id))
    };
    RulesView {
        notice: store.problem(),
        defaults: rules::defaults()
            .into_iter()
            .map(|rule| DefaultRuleView {
                enabled: !store
                    .disabled_defaults()
                    .iter()
                    .any(|id| id.eq_ignore_ascii_case(&rule.id)),
                overridden: shadowed(&rule.id) || global_shadowed(&rule.id),
                rule,
            })
            .collect(),
        global: store
            .global_rules()
            .iter()
            .map(|rule| GlobalRuleView {
                overridden: shadowed(&rule.id),
                rule: rule.clone(),
            })
            .collect(),
        workspace: own.to_vec(),
        starter_done: store.starter_done(workspace_id),
    }
}

fn require_known(known_ids: &[String], workspace_id: &str) -> Result<(), String> {
    if known_ids.iter().any(|id| id == workspace_id) {
        Ok(())
    } else {
        Err("That workspace no longer exists.".into())
    }
}

/// Load the rules for a workspace. Rules of workspaces that were removed are dropped here.
pub fn rules_view(
    dir: &Path,
    known_ids: &[String],
    workspace_id: &str,
) -> Result<RulesView, String> {
    require_known(known_ids, workspace_id)?;
    let _guard = store::lock();
    let mut store = RuleStore::load(dir);
    // A failed prune only leaves stale rules for later; viewing must still work.
    let _ = store.prune(known_ids);
    Ok(view_of(&store, workspace_id))
}

/// Add or replace one rule at `scope` (`global` or `workspace`).
pub fn save_rule(
    dir: &Path,
    known_ids: &[String],
    scope: &str,
    workspace_id: &str,
    original_id: Option<&str>,
    input: &RuleInput,
) -> Result<RulesView, String> {
    require_known(known_ids, workspace_id)?;
    let _guard = store::lock();
    let mut store = RuleStore::load(dir);
    match scope {
        "global" => store.save_global(original_id, input)?,
        "workspace" => store.save_workspace(workspace_id, original_id, input)?,
        _ => return Err("Choose global or workspace rules.".into()),
    };
    Ok(view_of(&store, workspace_id))
}

/// Delete one rule at `scope`. A shipped default is refused.
pub fn delete_rule(
    dir: &Path,
    known_ids: &[String],
    scope: &str,
    workspace_id: &str,
    id: &str,
) -> Result<RulesView, String> {
    require_known(known_ids, workspace_id)?;
    let _guard = store::lock();
    let mut store = RuleStore::load(dir);
    match scope {
        "global" => store.delete_global(id)?,
        "workspace" => store.delete_workspace(workspace_id, id)?,
        _ => return Err("Choose global or workspace rules.".into()),
    }
    Ok(view_of(&store, workspace_id))
}

/// Switch a shipped default rule off or on.
pub fn set_default_enabled(
    dir: &Path,
    known_ids: &[String],
    workspace_id: &str,
    id: &str,
    enabled: bool,
) -> Result<RulesView, String> {
    require_known(known_ids, workspace_id)?;
    let _guard = store::lock();
    let mut store = RuleStore::load(dir);
    store.set_default_enabled(id, enabled)?;
    Ok(view_of(&store, workspace_id))
}

/// The folder of a configured workspace, plus every configured workspace id.
fn workspace_of(state: &AppState, workspace_id: &str) -> Result<(PathBuf, Vec<String>), String> {
    let config = state.config.lock();
    let workspaces = &config.config().workspaces;
    let ids: Vec<String> = workspaces.iter().map(|w| w.id.clone()).collect();
    let found = workspaces
        .iter()
        .find(|w| w.id == workspace_id)
        .ok_or_else(|| "That workspace no longer exists.".to_string())?;
    Ok((
        PathBuf::from(crate::paths::normalize_slashes(&found.root)),
        ids,
    ))
}

pub(super) fn known_ids(state: &AppState) -> Vec<String> {
    let config = state.config.lock();
    config
        .config()
        .workspaces
        .iter()
        .map(|w| w.id.clone())
        .collect()
}

fn hakiri_spawner(state: &AppState) -> Option<Spawner> {
    let saved = HakiriLocationStore::load(&state.config_dir)
        .executable()
        .map(Path::to_path_buf);
    resolve::resolve_configured(saved.as_deref()).map(|exe| Spawner::hakiri(&exe))
}

fn hakiri_choice(state: &AppState) -> (Option<String>, Option<String>) {
    let config = state.config.lock();
    let choice = &config.config().hakiri.commit_message;
    (choice.tool.clone(), choice.model.clone())
}

#[tauri::command]
pub fn quality_rules(
    state: State<'_, Arc<AppState>>,
    workspace_id: String,
) -> Result<RulesView, String> {
    rules_view(&state.config_dir, &known_ids(&state), &workspace_id)
}

#[tauri::command]
pub fn quality_save_rule(
    state: State<'_, Arc<AppState>>,
    scope: String,
    workspace_id: String,
    original_id: Option<String>,
    rule: RuleInput,
) -> Result<RulesView, String> {
    save_rule(
        &state.config_dir,
        &known_ids(&state),
        &scope,
        &workspace_id,
        original_id.as_deref(),
        &rule,
    )
}

#[tauri::command]
pub fn quality_delete_rule(
    state: State<'_, Arc<AppState>>,
    scope: String,
    workspace_id: String,
    id: String,
) -> Result<RulesView, String> {
    delete_rule(
        &state.config_dir,
        &known_ids(&state),
        &scope,
        &workspace_id,
        &id,
    )
}

#[tauri::command]
pub fn quality_set_default_enabled(
    state: State<'_, Arc<AppState>>,
    workspace_id: String,
    id: String,
    enabled: bool,
) -> Result<RulesView, String> {
    set_default_enabled(
        &state.config_dir,
        &known_ids(&state),
        &workspace_id,
        &id,
        enabled,
    )
}

/// Whether a check can run here, so the tab can say why not before anyone presses a button (R1).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Availability {
    /// Why no check is offered; `None` when one can run.
    pub reason: Option<String>,
    /// What kinds of change a check includes.
    pub included: String,
}

/// A check needs a git repository that holds code.
pub fn availability(root: &Path) -> Result<Availability, String> {
    let reason = match Snapshot::capture(root)? {
        None => Some("This workspace is not a git repository, so there is nothing to check."),
        Some(snapshot) => {
            let top = Path::new(&snapshot.info.toplevel);
            (!range::holds_code(top, &snapshot.changes)?)
                .then_some("This workspace holds no code, so there is nothing to check.")
        }
    };
    Ok(Availability {
        reason: reason.map(str::to_string),
        included: range::INCLUDED.into(),
    })
}

#[tauri::command]
pub async fn quality_availability(
    state: State<'_, Arc<AppState>>,
    workspace_id: String,
) -> Result<Availability, String> {
    let (root, _) = workspace_of(&state, &workspace_id)?;
    tauri::async_runtime::spawn_blocking(move || availability(&root))
        .await
        .map_err(|e| format!("The workspace could not be read: {e}"))?
}

/// Run a check and save it to the workspace's history before handing it back (R1), so saving does
/// not depend on any window. The configured ids are read after the check, so a workspace removed
/// while it ran gets nothing saved. A history that cannot be written changes nothing the check
/// found; the result only says that it was not saved (R11).
pub fn check_and_record(
    args: &CheckArgs<'_>,
    config_dir: &Path,
    workspace_id: &str,
    known_ids: impl FnOnce() -> Vec<String>,
    progress: &dyn Fn(usize, usize),
) -> CheckResult {
    let (mut result, facts) = run_check_recorded(args, progress);
    let finished = Finished {
        mode: args.mode,
        result: &result,
        facts: &facts,
        rules: args.rules,
    };
    if let Err(e) = history::record(config_dir, known_ids, workspace_id, &finished) {
        logger::log(&format!("quality history not saved: {e}"));
        result.not_saved = Some(e);
    }
    result
}

/// Run one check on a workspace. `mode` is `uncommitted`, `since` (with `commit`) or `baseline`.
/// Emits `task-progress` as batches finish (A2).
#[tauri::command]
pub async fn quality_run_check(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    workspace_id: String,
    mode: String,
    commit: Option<String>,
    request_id: String,
    accept_secrets: bool,
) -> Result<CheckResult, String> {
    let mode = Mode::parse(&mode, commit.as_deref())?;
    let (root, _) = workspace_of(&state, &workspace_id)?;
    let permit = match admit_check() {
        Ok(permit) => permit,
        Err(e) => return Ok(CheckResult::status("failed", e)),
    };
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let Some(spawner) = hakiri_spawner(&state) else {
            return CheckResult::status("failed", HAKIRI_MISSING);
        };
        let active = {
            let _guard = store::lock();
            RuleStore::load(&state.config_dir).effective(&workspace_id)
        };
        let (tool, model) = hakiri_choice(&state);
        let args = CheckArgs {
            root: &root,
            mode: &mode,
            rules: &active,
            request_id: &request_id,
            accept_secrets,
            tool: tool.as_deref(),
            model: model.as_deref(),
            spawner: &spawner,
        };
        check_and_record(
            &args,
            &state.config_dir,
            &workspace_id,
            || known_ids(&state),
            &|done, total| emit_progress(&app, &request_id, done, total),
        )
    })
    .await
    .map_err(|e| format!("The check could not run: {e}"))
}

/// When the quality tab opens: sort the rules that have no area yet (R8). Emits `task-progress`
/// only when there is something to sort.
#[tauri::command]
pub async fn quality_sort_rules(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    workspace_id: String,
    request_id: String,
) -> Result<SortResult, String> {
    require_known(&known_ids(&state), &workspace_id)?;
    // With nothing to sort, answer without taking the gate or looking for Hakiri.
    if !sorting::needed(&state.config_dir, &workspace_id) {
        return Ok(SortResult::not_needed());
    }
    let permit = match admit_sort() {
        Ok(permit) => permit,
        Err(busy) => return Ok(busy),
    };
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let Some(spawner) = hakiri_spawner(&state) else {
            return SortResult::failed(HAKIRI_MISSING);
        };
        let (tool, model) = hakiri_choice(&state);
        sorting::sort(
            &state.config_dir,
            &workspace_id,
            &request_id,
            tool.as_deref(),
            model.as_deref(),
            &spawner,
            &|done, total| emit_progress(&app, &request_id, done, total),
        )
    })
    .await
    .map_err(|e| format!("Your rules could not be sorted: {e}"))
}

/// On the first open of a workspace's quality tab: write its starting rules once (R5).
#[tauri::command]
pub async fn quality_starter_rules(
    state: State<'_, Arc<AppState>>,
    workspace_id: String,
    request_id: String,
) -> Result<starter::StarterResult, String> {
    let (root, _) = workspace_of(&state, &workspace_id)?;
    {
        // Answer the common case (both steps already done) without taking the Hakiri gate.
        let _guard = store::lock();
        let store = RuleStore::load(&state.config_dir);
        if !starter::needed(&store, &workspace_id) && !stack::needed(&store, &workspace_id) {
            return Ok(starter::StarterResult {
                status: "notNeeded".into(),
                message: None,
                rules: Vec::new(),
                saved: false,
            });
        }
    }
    let permit = match admit_starter() {
        Ok(permit) => permit,
        Err(busy) => return Ok(busy),
    };
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let Some(spawner) = hakiri_spawner(&state) else {
            return starter::StarterResult {
                status: "failed".into(),
                message: Some(HAKIRI_MISSING.into()),
                rules: Vec::new(),
                saved: false,
            };
        };
        let (tool, model) = hakiri_choice(&state);
        stack::generate(
            &state.config_dir,
            &workspace_id,
            &root,
            &request_id,
            tool.as_deref(),
            model.as_deref(),
            &spawner,
        )
    })
    .await
    .map_err(|e| format!("The workspace rules could not be written: {e}"))
}
