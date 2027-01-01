//! The two rule layers, saved in their own `quality-rules.json` beside the app config (R3, R4, A2).
//!
//! The file holds the user's global rules, the ids of switched-off shipped defaults, and each
//! workspace's own rules keyed by workspace id. It is written atomically (temp file, then rename).
//! An unreadable file, or one holding entries that cannot be read, is reported and never
//! overwritten, so nothing the user wrote is lost; checks still run with what could be read. Every
//! change is applied to a copy and saved before it is kept, so a failed save leaves nothing
//! half-done.

use super::areas::{area_of, Area};
use super::rules::{self, Rule, RuleInput, MAX_RULES_PER_LEVEL};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

const FILE_NAME: &str = "quality-rules.json";

/// Most stack rules added to one workspace in one go.
pub const MAX_STACK_RULES: usize = 20;

/// Which of the two layers a rule is saved in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Level {
    Global,
    Workspace,
}

/// The area decided for one saved rule, with the wording and check it was decided from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AreaChoice {
    pub level: Level,
    pub id: String,
    pub text: String,
    pub check: String,
    pub area: Area,
}

#[derive(Debug, Clone, Default, PartialEq)]
struct WorkspaceData {
    rules: Vec<Rule>,
    starter_done: bool,
    stack_done: bool,
}

#[derive(Debug, Clone, Default, PartialEq)]
struct Data {
    global_rules: Vec<Rule>,
    disabled_defaults: Vec<String>,
    workspaces: BTreeMap<String, WorkspaceData>,
}

#[derive(Debug)]
pub struct RuleStore {
    dir: PathBuf,
    data: Data,
    /// Set when the file exists but could not be read; saving is then refused.
    unreadable: Option<String>,
    /// Set when single entries were skipped on reading; saving is then refused too.
    notice: Option<String>,
}

fn same(a: &str, b: &str) -> bool {
    a.eq_ignore_ascii_case(b)
}

fn read_rules(value: Option<&Value>, skipped: &mut usize) -> Vec<Rule> {
    let items = match value {
        Some(Value::Array(items)) => items,
        None => return Vec::new(),
        Some(_) => {
            *skipped += 1;
            return Vec::new();
        }
    };
    let mut out: Vec<Rule> = Vec::new();
    for item in items {
        match RuleInput::from_json(item).validate() {
            Ok(mut rule) if !out.iter().any(|known| same(&known.id, &rule.id)) => {
                // A replacement of a shipped rule saved without an area keeps the shipped one (A4).
                rule.area = rule.area.or_else(|| area_of(&rule.id));
                out.push(rule);
            }
            _ => *skipped += 1,
        }
    }
    out
}

fn rules_json(rules: &[Rule]) -> Value {
    serde_json::to_value(rules).unwrap_or(Value::Array(Vec::new()))
}

impl RuleStore {
    /// Read the store from `dir`. A missing file is an empty store; an unreadable one is reported
    /// through [`RuleStore::problem`] and never overwritten.
    pub fn load(dir: &Path) -> RuleStore {
        let mut store = RuleStore {
            dir: dir.to_path_buf(),
            data: Data::default(),
            unreadable: None,
            notice: None,
        };
        let text = match std::fs::read_to_string(dir.join(FILE_NAME)) {
            Ok(text) => text,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return store,
            Err(e) => {
                store.unreadable = Some(format!("Your saved rules could not be read ({e})."));
                return store;
            }
        };
        let value: Value = match serde_json::from_str(&text) {
            Ok(Value::Object(map)) => Value::Object(map),
            _ => {
                store.unreadable = Some(
                    "Your saved rules file could not be read, so only the shipped rules are used. It was left untouched."
                        .into(),
                );
                return store;
            }
        };
        let mut skipped = 0usize;
        store.data.global_rules = read_rules(value.get("globalRules"), &mut skipped);
        let disabled = value.get("disabledDefaults");
        if disabled.is_some_and(|v| !v.is_array()) {
            skipped += 1;
        }
        store.data.disabled_defaults = disabled
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(Value::as_str)
                    .filter(|id| rules::is_default(id))
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default();
        let workspaces = value.get("workspaces");
        if workspaces.is_some_and(|v| !v.is_object()) {
            skipped += 1;
        }
        if let Some(Value::Object(map)) = workspaces {
            for (id, entry) in map {
                if !entry.is_object() {
                    skipped += 1;
                }
                store.data.workspaces.insert(
                    id.clone(),
                    WorkspaceData {
                        rules: read_rules(entry.get("rules"), &mut skipped),
                        starter_done: entry
                            .get("starterDone")
                            .and_then(Value::as_bool)
                            .unwrap_or(false),
                        stack_done: entry
                            .get("stackDone")
                            .and_then(Value::as_bool)
                            .unwrap_or(false),
                    },
                );
            }
        }
        if skipped > 0 {
            store.notice = Some(format!(
                "{skipped} saved entries could not be read and were skipped; the other rules still run. Rule changes are not saved until {} is fixed, so nothing in it is lost.",
                dir.join(FILE_NAME).display()
            ));
        }
        store
    }

    /// Why the saved rules could not be used, or that some were skipped. While this is set nothing
    /// is written.
    pub fn problem(&self) -> Option<String> {
        self.unreadable.clone().or_else(|| self.notice.clone())
    }

    pub fn global_rules(&self) -> &[Rule] {
        &self.data.global_rules
    }

    pub fn disabled_defaults(&self) -> &[String] {
        &self.data.disabled_defaults
    }

    pub fn workspace_rules(&self, workspace_id: &str) -> &[Rule] {
        self.data
            .workspaces
            .get(workspace_id)
            .map(|w| w.rules.as_slice())
            .unwrap_or(&[])
    }

    pub fn starter_done(&self, workspace_id: &str) -> bool {
        self.data
            .workspaces
            .get(workspace_id)
            .is_some_and(|w| w.starter_done)
    }

    pub fn stack_done(&self, workspace_id: &str) -> bool {
        self.data
            .workspaces
            .get(workspace_id)
            .is_some_and(|w| w.stack_done)
    }

    /// The rules a check on this workspace runs against.
    pub fn effective(&self, workspace_id: &str) -> Vec<Rule> {
        rules::effective(
            &self.data.global_rules,
            &self.data.disabled_defaults,
            self.workspace_rules(workspace_id),
        )
    }

    /// Add a global rule, or replace `original` with it.
    pub fn save_global(
        &mut self,
        original: Option<&str>,
        input: &RuleInput,
    ) -> Result<Rule, String> {
        let rule = input.validate_typed()?;
        if let Some(original) = original {
            self.guard_shipped_id(original)?;
        }
        self.commit(|data| {
            if rules::is_default(&rule.id)
                && !data
                    .global_rules
                    .iter()
                    .any(|known| same(&known.id, &rule.id))
            {
                return Err(format!(
                    "\"{}\" is the id of a shipped rule; choose another id.",
                    rule.id
                ));
            }
            put(&mut data.global_rules, original, &rule)
        })?;
        Ok(rule)
    }

    pub fn delete_global(&mut self, id: &str) -> Result<(), String> {
        self.guard_shipped_id(id)?;
        self.commit(|data| remove(&mut data.global_rules, id))
    }

    fn guard_shipped_id(&self, id: &str) -> Result<(), String> {
        if rules::is_default(id)
            && !self
                .data
                .global_rules
                .iter()
                .any(|known| same(&known.id, id))
        {
            Err("Shipped rules cannot be edited or deleted; switch them off instead.".into())
        } else {
            Ok(())
        }
    }

    /// Switch a shipped default off or on. Only the id is stored; the rule itself is never changed.
    pub fn set_default_enabled(&mut self, id: &str, enabled: bool) -> Result<(), String> {
        if !rules::is_default(id) {
            return Err("That is not a shipped rule.".into());
        }
        self.commit(|data| {
            data.disabled_defaults.retain(|known| !same(known, id));
            if !enabled {
                data.disabled_defaults.push(id.to_string());
            }
            Ok(())
        })
    }

    pub fn save_workspace(
        &mut self,
        workspace_id: &str,
        original: Option<&str>,
        input: &RuleInput,
    ) -> Result<Rule, String> {
        let rule = input.validate_typed()?;
        self.commit(|data| {
            let entry = data.workspaces.entry(workspace_id.to_string()).or_default();
            put(&mut entry.rules, original, &rule)
        })?;
        Ok(rule)
    }

    pub fn delete_workspace(&mut self, workspace_id: &str, id: &str) -> Result<(), String> {
        self.commit(|data| {
            let entry = data.workspaces.entry(workspace_id.to_string()).or_default();
            remove(&mut entry.rules, id)
        })
    }

    /// Save generated starter rules once. Refused when the workspace already owns rules or the
    /// starter was already written, so generation never touches user-written or edited rules and
    /// never repeats (R5). Returns how many rules were saved.
    pub fn add_starter(
        &mut self,
        workspace_id: &str,
        generated: Vec<Rule>,
    ) -> Result<usize, String> {
        if self.starter_done(workspace_id) || !self.workspace_rules(workspace_id).is_empty() {
            return Err("This workspace already has its rules.".into());
        }
        let mut kept: Vec<Rule> = Vec::new();
        for rule in generated {
            if kept.len() >= MAX_RULES_PER_LEVEL {
                break;
            }
            // A generated rule must never stand in for a shipped one; only the user may do that.
            if !rules::is_default(&rule.id) && !kept.iter().any(|known| same(&known.id, &rule.id)) {
                kept.push(rule);
            }
        }
        if kept.is_empty() {
            return Err("There were no usable rules to save.".into());
        }
        let count = kept.len();
        self.commit(|data| {
            let entry = data.workspaces.entry(workspace_id.to_string()).or_default();
            entry.rules = kept;
            entry.starter_done = true;
            Ok(())
        })?;
        Ok(count)
    }

    /// Append generated stack rules once (R12). Ids colliding with a shipped, global or existing
    /// workspace rule (ignoring case) are left out, and at most [`MAX_STACK_RULES`] are added within
    /// the per-level cap. The rules and the done mark are saved together; with no room nothing is
    /// saved and the mark stays unset. An answer whose ids all collide adds nothing and is marked
    /// done. Returns how many rules were appended.
    pub fn add_stack_rules(
        &mut self,
        workspace_id: &str,
        generated: Vec<Rule>,
    ) -> Result<usize, String> {
        if self.stack_done(workspace_id) {
            return Err("This workspace already has its security rules.".into());
        }
        let current = self.workspace_rules(workspace_id).len();
        let room = MAX_RULES_PER_LEVEL.saturating_sub(current);
        if room == 0 {
            return Ok(0);
        }
        let limit = room.min(MAX_STACK_RULES);
        let mut kept: Vec<Rule> = Vec::new();
        for rule in generated {
            if kept.len() >= limit {
                break;
            }
            let collides = rules::is_default(&rule.id)
                || self
                    .data
                    .global_rules
                    .iter()
                    .any(|known| same(&known.id, &rule.id))
                || self
                    .workspace_rules(workspace_id)
                    .iter()
                    .any(|known| same(&known.id, &rule.id))
                || kept.iter().any(|known| same(&known.id, &rule.id));
            if !collides {
                kept.push(rule);
            }
        }
        let count = kept.len();
        self.commit(|data| {
            let entry = data.workspaces.entry(workspace_id.to_string()).or_default();
            entry.rules.extend(kept);
            entry.stack_done = true;
            Ok(())
        })?;
        Ok(count)
    }

    /// Give sorted rules their area, in one save (R8). Only the area is set, and only where the
    /// rule at that level still has none and still reads as it did when it was asked about, so a
    /// choice or an edit made meanwhile is never overwritten. Returns how many rules changed.
    pub fn apply_areas(
        &mut self,
        workspace_id: &str,
        choices: &[AreaChoice],
    ) -> Result<usize, String> {
        self.commit(|data| {
            let mut changed = 0;
            for choice in choices {
                let list = match choice.level {
                    Level::Global => Some(&mut data.global_rules),
                    Level::Workspace => data.workspaces.get_mut(workspace_id).map(|w| &mut w.rules),
                };
                let found = list.into_iter().flatten().find(|rule| {
                    rule.area.is_none()
                        && same(&rule.id, &choice.id)
                        && rule.text == choice.text
                        && rule.check == choice.check
                });
                if let Some(rule) = found {
                    rule.area = Some(choice.area);
                    changed += 1;
                }
            }
            Ok(changed)
        })
    }

    /// Forget the rules of workspaces that no longer exist (R3). Returns whether anything changed.
    pub fn prune(&mut self, known_ids: &[String]) -> Result<bool, String> {
        if !self
            .data
            .workspaces
            .keys()
            .any(|id| !known_ids.contains(id))
        {
            return Ok(false);
        }
        self.commit(|data| {
            data.workspaces.retain(|id, _| known_ids.contains(id));
            Ok(())
        })?;
        Ok(true)
    }

    fn commit<T>(
        &mut self,
        change: impl FnOnce(&mut Data) -> Result<T, String>,
    ) -> Result<T, String> {
        if let Some(problem) = self.problem() {
            return Err(format!("{problem} Nothing was saved."));
        }
        let mut next = self.data.clone();
        let out = change(&mut next)?;
        if next.global_rules.len() > MAX_RULES_PER_LEVEL
            || next
                .workspaces
                .values()
                .any(|w| w.rules.len() > MAX_RULES_PER_LEVEL)
        {
            return Err(format!(
                "At most {MAX_RULES_PER_LEVEL} rules fit at one level; delete one first."
            ));
        }
        write_atomic(&self.dir, &next)?;
        self.data = next;
        Ok(out)
    }
}

/// Insert `rule`, or replace the rule named `original`; an id already used at this level is refused.
fn put(list: &mut Vec<Rule>, original: Option<&str>, rule: &Rule) -> Result<(), String> {
    let at = match original {
        Some(original) => Some(
            list.iter()
                .position(|known| same(&known.id, original))
                .ok_or_else(|| "That rule no longer exists.".to_string())?,
        ),
        None => None,
    };
    if list
        .iter()
        .enumerate()
        .any(|(index, known)| Some(index) != at && same(&known.id, &rule.id))
    {
        return Err(format!(
            "A rule with the id \"{}\" already exists at this level; choose another id.",
            rule.id
        ));
    }
    match at {
        Some(index) => list[index] = rule.clone(),
        None => list.push(rule.clone()),
    }
    Ok(())
}

fn remove(list: &mut Vec<Rule>, id: &str) -> Result<(), String> {
    let before = list.len();
    list.retain(|known| !same(&known.id, id));
    if list.len() == before {
        return Err("That rule no longer exists.".into());
    }
    Ok(())
}

static STORE_LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

/// Serialises load-change-save cycles so two commands never overwrite each other's change.
pub fn lock() -> parking_lot::MutexGuard<'static, ()> {
    STORE_LOCK.lock()
}

fn write_atomic(dir: &Path, data: &Data) -> Result<(), String> {
    let workspaces: serde_json::Map<String, Value> = data
        .workspaces
        .iter()
        .map(|(id, w)| {
            (
                id.clone(),
                serde_json::json!({
                    "rules": rules_json(&w.rules),
                    "starterDone": w.starter_done,
                    "stackDone": w.stack_done,
                }),
            )
        })
        .collect();
    let value = serde_json::json!({
        "version": 1,
        "globalRules": rules_json(&data.global_rules),
        "disabledDefaults": data.disabled_defaults,
        "workspaces": workspaces,
    });
    let text = serde_json::to_string_pretty(&value)
        .map_err(|e| format!("Could not serialize the rules: {e}"))?;
    std::fs::create_dir_all(dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    let main = dir.join(FILE_NAME);
    let tmp = dir.join(format!("{FILE_NAME}.tmp"));
    std::fs::write(&tmp, text).map_err(|e| format!("Could not write {}: {e}", tmp.display()))?;
    if main.exists() {
        let _ = std::fs::copy(&main, dir.join(format!("{FILE_NAME}.bak")));
    }
    std::fs::rename(&tmp, &main).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("Could not replace {}: {e}", main.display())
    })
}
