//! Loading and saving `tinkerdeck.json` safely (BRS 5.3).
//!
//! Rules: never overwrite a file we could not parse; never let a corrupt main
//! file replace the good `.bak`; saving is locked until the user acknowledges.

use crate::model::{validate_workspaces, Config, WorkspaceDef, CONFIG_VERSION};
use serde::Serialize;
use std::path::{Path, PathBuf};

pub const FILE_NAME: &str = "tinkerdeck.json";

/// The longest commit-message model identifier kept, so a paste cannot bloat the config (A2).
pub const MAX_HAKIRI_MODEL_CHARS: usize = 200;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ConfigStatus {
    /// Saving is refused until acknowledged (or forever when `permanent`).
    pub locked: bool,
    pub permanent: bool,
    pub message: Option<String>,
    pub path: String,
}

pub struct ConfigStore {
    dir: PathBuf,
    config: Config,
    locked: bool,
    permanent: bool,
    message: Option<String>,
    /// A broken main file that must be copied aside on acknowledge.
    corrupt_main: bool,
}

fn main_path(dir: &Path) -> PathBuf {
    dir.join(FILE_NAME)
}
fn bak_path(dir: &Path) -> PathBuf {
    dir.join(format!("{FILE_NAME}.bak"))
}
fn tmp_path(dir: &Path) -> PathBuf {
    dir.join(format!("{FILE_NAME}.tmp"))
}

enum Parsed {
    Ok(Config),
    TooNew(u32),
    Bad(String),
}

fn parse(text: &str) -> Parsed {
    // Check the version first so a newer file with unknown shape is reported as "too new".
    match serde_json::from_str::<serde_json::Value>(text) {
        Err(e) => return Parsed::Bad(e.to_string()),
        Ok(v) => {
            if let Some(ver) = v.get("version").and_then(|x| x.as_u64()) {
                if ver > CONFIG_VERSION as u64 {
                    return Parsed::TooNew(ver as u32);
                }
            }
        }
    }
    match serde_json::from_str::<Config>(text) {
        Ok(mut c) => {
            // A version 1 file stores its list under `apps` (the field alias reads it); it is
            // converted in memory to version 2 here and written back as version 2 on the next save.
            c.version = CONFIG_VERSION;
            c.normalize();
            Parsed::Ok(c)
        }
        Err(e) => Parsed::Bad(e.to_string()),
    }
}

impl ConfigStore {
    pub fn load(dir: &Path) -> ConfigStore {
        let mut store = ConfigStore {
            dir: dir.to_path_buf(),
            config: Config::default(),
            locked: false,
            permanent: false,
            message: None,
            corrupt_main: false,
        };
        let main = main_path(dir);
        if !main.exists() {
            return store;
        }
        let text = match std::fs::read_to_string(&main) {
            Ok(t) => t,
            Err(e) => {
                store.fail(
                    format!("Your saved workspaces could not be read ({e})."),
                    None,
                );
                return store;
            }
        };
        match parse(&text) {
            Parsed::Ok(c) => store.config = c,
            Parsed::TooNew(v) => {
                store.locked = true;
                store.permanent = true;
                store.message = Some(format!(
                    "Your saved workspaces were written by a newer version of Tinkerdeck (file version {v}). Update the app; nothing will be saved this session."
                ));
            }
            Parsed::Bad(reason) => {
                let bak = bak_path(dir);
                let from_bak = std::fs::read_to_string(&bak)
                    .ok()
                    .and_then(|t| match parse(&t) {
                        Parsed::Ok(c) => Some(c),
                        _ => None,
                    });
                store.corrupt_main = true;
                store.fail(
                    format!("Your saved workspaces could not be read ({reason})."),
                    from_bak.as_ref().map(|_| bak.display().to_string()),
                );
                if let Some(c) = from_bak {
                    store.config = c;
                }
            }
        }
        store
    }

    fn fail(&mut self, base: String, bak: Option<String>) {
        self.locked = true;
        self.message = Some(match bak {
            Some(b) => format!("{base} The last good backup was loaded from {b}."),
            None => format!("{base} No usable backup was found, so the list is empty. Your file has not been touched."),
        });
    }

    pub fn config(&self) -> &Config {
        &self.config
    }

    pub fn status(&self) -> ConfigStatus {
        ConfigStatus {
            locked: self.locked,
            permanent: self.permanent,
            message: self.message.clone(),
            path: main_path(&self.dir).display().to_string(),
        }
    }

    /// The user pressed Continue. Preserves a broken file, then allows saving.
    pub fn acknowledge(&mut self) -> Result<(), String> {
        if self.permanent {
            return Err(
                "This file was written by a newer version and cannot be saved over.".into(),
            );
        }
        if self.corrupt_main {
            let main = main_path(&self.dir);
            if main.exists() {
                let stamp = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                let dest = self.dir.join(format!("{FILE_NAME}.corrupt-{stamp}"));
                std::fs::copy(&main, &dest)
                    .map_err(|e| format!("Could not keep a copy of the broken file: {e}"))?;
            }
            self.corrupt_main = false;
            // Replace the broken main file with what we loaded (the good .bak, or empty),
            // WITHOUT rotating, so the good .bak is never overwritten by the broken file.
            write_file(&self.dir, &self.config, false)?;
        }
        self.locked = false;
        self.message = None;
        Ok(())
    }

    pub fn set_workspaces(&mut self, workspaces: Vec<WorkspaceDef>) -> Result<(), String> {
        validate_workspaces(&workspaces)?;
        let mut next = self.config.clone();
        next.workspaces = workspaces;
        next.normalize();
        self.commit(next)
    }

    pub fn set_favourite(&mut self, workspace_id: &str, favourite: bool) -> Result<(), String> {
        let mut next = self.config.clone();
        let workspace = next
            .workspaces
            .iter_mut()
            .find(|a| a.id == workspace_id)
            .ok_or("That workspace no longer exists.")?;
        workspace.favourite = favourite;
        self.commit(next)
    }

    /// Record that the workspace was opened or started. Only moves forward in time.
    pub fn touch_workspace(&mut self, workspace_id: &str, unix_seconds: i64) -> Result<(), String> {
        let mut next = self.config.clone();
        let workspace = next
            .workspaces
            .iter_mut()
            .find(|a| a.id == workspace_id)
            .ok_or("That workspace no longer exists.")?;
        if workspace
            .last_opened
            .map(|t| t >= unix_seconds)
            .unwrap_or(false)
        {
            return Ok(());
        }
        workspace.last_opened = Some(unix_seconds);
        self.commit(next)
    }

    /// Change the update preferences (auto-check, skipped version, last check time).
    pub fn set_update(
        &mut self,
        change: impl FnOnce(&mut crate::model::UpdateSettings),
    ) -> Result<(), String> {
        let mut next = self.config.clone();
        change(&mut next.update);
        self.commit(next)
    }

    /// Change one or both switch-animation preferences, leaving the rest of the config untouched (R8).
    pub fn set_switch_animations(
        &mut self,
        workspace_switch_animation: Option<bool>,
        tab_switch_animation: Option<bool>,
    ) -> Result<(), String> {
        let mut next = self.config.clone();
        if let Some(v) = workspace_switch_animation {
            next.workspace_switch_animation = v;
        }
        if let Some(v) = tab_switch_animation {
            next.tab_switch_animation = v;
        }
        self.commit(next)
    }

    /// Change the resource-readout preference, leaving the rest of the config untouched (R7).
    pub fn set_resource_readout(&mut self, enabled: bool) -> Result<(), String> {
        let mut next = self.config.clone();
        next.resource_readout = enabled;
        self.commit(next)
    }

    /// Save the commit-message model choice, trimmed and length-capped; blank clears it (R10, A2).
    ///
    /// Only `hakiri.commit_message.model` changes: the rest of the config, including the version,
    /// is copied through untouched, and the usual lock/`.bak`/atomic-write rules still apply.
    pub fn set_hakiri_commit_message_model(&mut self, model: Option<String>) -> Result<(), String> {
        let mut next = self.config.clone();
        next.hakiri.commit_message.model = clean_model(model);
        self.commit(next)
    }

    /// Save the tool and model the developer picked together (R5).
    ///
    /// Both are trimmed and length-capped, and a blank value clears it, so a typed model with no
    /// known tool is saved with no tool. Only `hakiri.commit_message` changes; every other setting,
    /// including the config version, is copied through untouched by the usual commit rules.
    pub fn set_hakiri_commit_message_selection(
        &mut self,
        tool: Option<String>,
        model: Option<String>,
    ) -> Result<(), String> {
        let mut next = self.config.clone();
        next.hakiri.commit_message.tool = clean_model(tool);
        next.hakiri.commit_message.model = clean_model(model);
        self.commit(next)
    }

    pub fn set_theme(&mut self, theme: &str) -> Result<(), String> {
        let mut next = self.config.clone();
        next.theme = theme.to_string();
        next.normalize();
        self.commit(next)
    }

    pub fn set_shell(&mut self, shell: &str) -> Result<(), String> {
        let mut next = self.config.clone();
        next.shell = shell.to_string();
        next.normalize();
        self.commit(next)
    }

    pub fn set_last_running(&mut self, ids: Vec<String>) -> Result<(), String> {
        let mut next = self.config.clone();
        next.last_running = ids;
        next.normalize();
        self.commit(next)
    }

    fn commit(&mut self, next: Config) -> Result<(), String> {
        if self.locked {
            return Err("Saving is locked because Your saved workspaces could not be read. Press Continue first.".into());
        }
        write_atomic(&self.dir, &next)?;
        self.config = next;
        Ok(())
    }
}

/// Trim, drop a blank choice and cap the length on a character boundary (A2).
fn clean_model(model: Option<String>) -> Option<String> {
    let text = model?;
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(trimmed.chars().take(MAX_HAKIRI_MODEL_CHARS).collect())
}

/// Serialize first, write a temp file, keep `.bak`, then rename over the real file.
pub fn write_atomic(dir: &Path, config: &Config) -> Result<(), String> {
    write_file(dir, config, true)
}

fn write_file(dir: &Path, config: &Config, rotate_bak: bool) -> Result<(), String> {
    let text = serde_json::to_string_pretty(config)
        .map_err(|e| format!("Could not serialize the config: {e}"))?;
    std::fs::create_dir_all(dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    let main = main_path(dir);
    let tmp = tmp_path(dir);
    std::fs::write(&tmp, text).map_err(|e| format!("Could not write {}: {e}", tmp.display()))?;
    if rotate_bak && main.exists() {
        let _ = std::fs::copy(&main, bak_path(dir));
    }
    std::fs::rename(&tmp, &main).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("Could not replace {}: {e}", main.display())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::TerminalDef;
    use tempfile::tempdir;

    fn sample_workspaces() -> Vec<WorkspaceDef> {
        vec![WorkspaceDef {
            id: "a1".into(),
            name: "Qonsol".into(),
            root: "C:\\code".into(),
            terminals: vec![TerminalDef {
                id: "t1".into(),
                name: "db".into(),
                cwd: ".".into(),
                command: "docker start db".into(),
                ..Default::default()
            }],
            ..Default::default()
        }]
    }

    #[test]
    fn favourite_and_touch_update_only_that_workspace_and_persist() {
        let d = tempdir().unwrap();
        let mut s = ConfigStore::load(d.path());
        let mut workspaces = sample_workspaces();
        workspaces.push(WorkspaceDef {
            id: "a2".into(),
            name: "Other".into(),
            root: "C:\\o".into(),
            ..Default::default()
        });
        s.set_workspaces(workspaces).unwrap();
        s.set_favourite("a2", true).unwrap();
        s.touch_workspace("a1", 1_700_000_100).unwrap();
        let s2 = ConfigStore::load(d.path());
        let by = |id: &str| {
            s2.config()
                .workspaces
                .iter()
                .find(|a| a.id == id)
                .unwrap()
                .clone()
        };
        assert!(by("a2").favourite && !by("a1").favourite);
        assert_eq!(by("a1").last_opened, Some(1_700_000_100));
        assert_eq!(by("a2").last_opened, None);
        assert_eq!(by("a1").terminals.len(), 1, "terminals untouched");
    }

    #[test]
    fn favourite_and_touch_reject_unknown_workspaces_and_respect_the_lock() {
        let d = tempdir().unwrap();
        let mut s = ConfigStore::load(d.path());
        s.set_workspaces(sample_workspaces()).unwrap();
        assert!(s.set_favourite("nope", true).is_err());
        assert!(s.touch_workspace("nope", 1).is_err());
        write(d.path(), FILE_NAME, "broken");
        let mut locked = ConfigStore::load(d.path());
        assert!(locked.set_favourite("a1", true).is_err());
        assert!(locked.touch_workspace("a1", 5).is_err());
        assert_eq!(read(d.path(), FILE_NAME), "broken");
    }

    #[test]
    fn update_settings_persist_without_touching_anything_else() {
        let d = tempdir().unwrap();
        let mut s = ConfigStore::load(d.path());
        s.set_workspaces(sample_workspaces()).unwrap();
        s.set_update(|u| {
            u.auto_check = false;
            u.skipped_version = Some("1.4.0".into());
            u.last_checked = 1234;
        })
        .unwrap();
        let s2 = ConfigStore::load(d.path());
        assert_eq!(
            (
                s2.config().update.auto_check,
                s2.config().update.skipped_version.as_deref(),
                s2.config().update.last_checked
            ),
            (false, Some("1.4.0"), 1234)
        );
        assert_eq!(s2.config().workspaces, sample_workspaces());
    }

    #[test]
    fn update_settings_respect_the_lock() {
        let d = tempdir().unwrap();
        write(d.path(), FILE_NAME, "broken");
        let mut s = ConfigStore::load(d.path());
        assert!(s.set_update(|u| u.last_checked = 5).is_err());
        assert_eq!(read(d.path(), FILE_NAME), "broken");
    }

    #[test]
    fn touching_a_workspace_only_moves_forward_in_time() {
        let d = tempdir().unwrap();
        let mut s = ConfigStore::load(d.path());
        s.set_workspaces(sample_workspaces()).unwrap();
        s.touch_workspace("a1", 200).unwrap();
        s.touch_workspace("a1", 100).unwrap(); // older stamp: ignored
        assert_eq!(s.config().workspaces[0].last_opened, Some(200));
    }

    fn write(dir: &Path, name: &str, text: &str) {
        std::fs::write(dir.join(name), text).unwrap();
    }
    fn read(dir: &Path, name: &str) -> String {
        std::fs::read_to_string(dir.join(name)).unwrap()
    }

    #[test]
    fn missing_file_starts_empty_and_unlocked() {
        let d = tempdir().unwrap();
        let s = ConfigStore::load(d.path());
        assert!(s.config().workspaces.is_empty());
        assert!(!s.status().locked);
    }

    #[test]
    fn save_then_load_round_trips() {
        let d = tempdir().unwrap();
        let mut s = ConfigStore::load(d.path());
        s.set_workspaces(sample_workspaces()).unwrap();
        s.set_theme("light").unwrap();
        let s2 = ConfigStore::load(d.path());
        assert_eq!(s2.config().workspaces, sample_workspaces());
        assert_eq!(s2.config().theme, "light");
    }

    #[test]
    fn second_save_keeps_previous_version_as_bak_and_leaves_no_tmp() {
        let d = tempdir().unwrap();
        let mut s = ConfigStore::load(d.path());
        s.set_workspaces(sample_workspaces()).unwrap();
        let first = read(d.path(), FILE_NAME);
        s.set_theme("light").unwrap();
        assert_eq!(read(d.path(), &format!("{FILE_NAME}.bak")), first);
        assert!(!d.path().join(format!("{FILE_NAME}.tmp")).exists());
    }

    #[test]
    fn setters_do_not_clobber_other_fields() {
        let d = tempdir().unwrap();
        let mut s = ConfigStore::load(d.path());
        s.set_workspaces(sample_workspaces()).unwrap();
        s.set_last_running(vec!["a1".into()]).unwrap();
        s.set_theme("light").unwrap();
        s.set_shell("pwsh.exe").unwrap();
        let c = s.config();
        assert_eq!((c.theme.as_str(), c.shell.as_str()), ("light", "pwsh.exe"));
        assert_eq!(c.last_running, vec!["a1".to_string()]);
        assert_eq!(c.workspaces.len(), 1);
    }

    #[test]
    fn invalid_workspaces_are_rejected_and_file_untouched() {
        let d = tempdir().unwrap();
        let mut s = ConfigStore::load(d.path());
        s.set_workspaces(sample_workspaces()).unwrap();
        let before = read(d.path(), FILE_NAME);
        let mut bad = sample_workspaces();
        bad[0].name = "  ".into();
        assert!(s.set_workspaces(bad).is_err());
        assert_eq!(read(d.path(), FILE_NAME), before);
    }

    #[test]
    fn invalid_json_without_bak_starts_empty_locked_and_untouched() {
        let d = tempdir().unwrap();
        write(d.path(), FILE_NAME, "{ \"version\": 1, \"apps\": [ , ] }");
        let mut s = ConfigStore::load(d.path());
        assert!(s.config().workspaces.is_empty());
        assert!(s.status().locked);
        assert!(s.status().message.unwrap().contains("could not be read"));
        assert!(
            s.set_workspaces(sample_workspaces()).is_err(),
            "saving must be refused"
        );
        assert_eq!(
            read(d.path(), FILE_NAME),
            "{ \"version\": 1, \"apps\": [ , ] }"
        );
    }

    #[test]
    fn invalid_json_with_valid_bak_loads_bak_but_stays_locked() {
        let d = tempdir().unwrap();
        let mut s = ConfigStore::load(d.path());
        s.set_workspaces(sample_workspaces()).unwrap();
        s.set_theme("light").unwrap(); // now .bak holds a valid file
        write(d.path(), FILE_NAME, "not json at all");
        let s2 = ConfigStore::load(d.path());
        assert_eq!(s2.config().workspaces, sample_workspaces());
        assert!(s2.status().locked);
        assert!(s2.status().message.unwrap().contains(".bak"));
    }

    #[test]
    fn acknowledge_keeps_corrupt_copy_and_protects_good_bak() {
        let d = tempdir().unwrap();
        let mut s = ConfigStore::load(d.path());
        s.set_workspaces(sample_workspaces()).unwrap();
        s.set_theme("light").unwrap();
        let good_bak = read(d.path(), &format!("{FILE_NAME}.bak"));
        write(d.path(), FILE_NAME, "garbage");
        let mut s2 = ConfigStore::load(d.path());
        s2.acknowledge().unwrap();
        // corrupt copy exists
        let found = std::fs::read_dir(d.path())
            .unwrap()
            .filter_map(|e| e.ok())
            .any(|e| {
                e.file_name().to_string_lossy().contains(".corrupt-")
                    && std::fs::read_to_string(e.path()).unwrap() == "garbage"
            });
        assert!(found, "the broken file must be preserved");
        // main is now a valid file again and the good bak was not replaced by "garbage"
        assert_eq!(read(d.path(), &format!("{FILE_NAME}.bak")), good_bak);
        s2.set_theme("dark").unwrap();
        let s3 = ConfigStore::load(d.path());
        assert!(!s3.status().locked);
        assert_eq!(s3.config().workspaces, sample_workspaces());
        assert_ne!(read(d.path(), &format!("{FILE_NAME}.bak")), "garbage");
    }

    #[test]
    fn newer_version_is_refused_forever() {
        let d = tempdir().unwrap();
        write(
            d.path(),
            FILE_NAME,
            r#"{"version": 99, "somethingNew": true}"#,
        );
        let mut s = ConfigStore::load(d.path());
        let st = s.status();
        assert!(st.locked && st.permanent);
        assert!(s.acknowledge().is_err());
        assert!(s.set_theme("light").is_err());
        assert_eq!(
            read(d.path(), FILE_NAME),
            r#"{"version": 99, "somethingNew": true}"#
        );
    }

    #[test]
    fn r9_a_version_1_file_migrates_every_workspace_and_saves_version_2_with_a_bak() {
        let d = tempdir().unwrap();
        let v1 = r#"{"version":1,"apps":[{"id":"a1","name":"Shop App","root":"C:\\shop"},{"id":"a2","name":"Shipping Project","root":"C:\\ship"}]}"#;
        write(d.path(), FILE_NAME, v1);

        let mut s = ConfigStore::load(d.path());
        let names: Vec<&str> = s
            .config()
            .workspaces
            .iter()
            .map(|w| w.name.as_str())
            .collect();
        assert_eq!(
            names,
            vec!["Shop App", "Shipping Project"],
            "user-given names are kept"
        );
        assert_eq!(s.config().version, 2, "converted in memory");

        s.set_theme("light").unwrap();

        let saved = read(d.path(), FILE_NAME);
        let value: serde_json::Value = serde_json::from_str(&saved).unwrap();
        assert_eq!(value["version"], 2, "{saved}");
        assert!(value.get("workspaces").is_some(), "{saved}");
        assert!(
            value.get("apps").is_none(),
            "the version 1 key is gone: {saved}"
        );
        assert_eq!(
            read(d.path(), &format!("{FILE_NAME}.bak")),
            v1,
            "the previous file is kept as .bak"
        );
    }

    #[test]
    fn r9_a_version_1_file_without_an_apps_key_loads_with_no_workspaces_and_saves_v2() {
        let d = tempdir().unwrap();
        write(d.path(), FILE_NAME, r#"{"version":1}"#);
        let mut s = ConfigStore::load(d.path());
        assert!(s.config().workspaces.is_empty());
        s.set_theme("light").unwrap();
        let value: serde_json::Value = serde_json::from_str(&read(d.path(), FILE_NAME)).unwrap();
        assert_eq!(value["version"], 2);
        assert_eq!(value["workspaces"], serde_json::json!([]));
        assert!(value.get("apps").is_none());
    }

    #[test]
    fn r9_a_version_2_file_loads_without_migrating_again_and_round_trips() {
        let d = tempdir().unwrap();
        write(
            d.path(),
            FILE_NAME,
            r#"{"version":2,"workspaces":[{"id":"a1","name":"Shop","root":"C:\\shop"}]}"#,
        );
        let mut s = ConfigStore::load(d.path());
        assert_eq!(s.config().version, 2);
        assert_eq!(s.config().workspaces.len(), 1);
        s.set_theme("light").unwrap();
        let again = ConfigStore::load(d.path());
        assert_eq!(again.config().workspaces, s.config().workspaces);
        assert_eq!(again.config().version, 2);
        let value: serde_json::Value = serde_json::from_str(&read(d.path(), FILE_NAME)).unwrap();
        assert!(value.get("apps").is_none());
    }

    #[test]
    fn r9_a_version_3_file_is_refused_as_too_new_with_the_newer_version_message() {
        let d = tempdir().unwrap();
        let original = r#"{"version":3,"workspaces":[{"id":"a","name":"Future"}]}"#;
        write(d.path(), FILE_NAME, original);
        let mut s = ConfigStore::load(d.path());
        let status = s.status();
        assert!(status.locked && status.permanent);
        let message = status.message.unwrap_or_default();
        assert!(message.contains("written by a newer version"), "{message}");
        assert!(s.set_theme("light").is_err());
        assert_eq!(
            read(d.path(), FILE_NAME),
            original,
            "a too-new file is never overwritten"
        );
    }

    #[test]
    fn r7_the_saved_file_messages_say_workspaces_and_never_apps() {
        let d = tempdir().unwrap();
        write(d.path(), FILE_NAME, "{ \"version\": 1, \"apps\": [ , ] }");
        let mut s = ConfigStore::load(d.path());
        let read_failure = s.status().message.unwrap_or_default();
        assert!(
            read_failure.contains("Your saved workspaces could not be read"),
            "{read_failure}"
        );
        assert!(!read_failure.contains("saved apps"), "{read_failure}");

        let locked_save = s.set_workspaces(sample_workspaces()).unwrap_err();
        assert!(
            locked_save.contains("Your saved workspaces"),
            "{locked_save}"
        );
        assert!(!locked_save.contains("saved apps"), "{locked_save}");

        let future = tempdir().unwrap();
        write(
            future.path(),
            FILE_NAME,
            r#"{"version": 3, "workspaces": []}"#,
        );
        let too_new = ConfigStore::load(future.path())
            .status()
            .message
            .unwrap_or_default();
        assert!(too_new.contains("Your saved workspaces"), "{too_new}");
        assert!(!too_new.contains("saved apps"), "{too_new}");
    }

    #[test]
    fn r9_a_failed_save_leaves_the_existing_configuration_untouched() {
        let d = tempdir().unwrap();
        let original = r#"{"version":1,"apps":[{"id":"a1","name":"Shop","root":"C:\\shop"}]}"#;
        write(d.path(), FILE_NAME, original);
        // Make the temporary file unwritable so the save fails after loading the v1 file.
        std::fs::create_dir(d.path().join(format!("{FILE_NAME}.tmp"))).unwrap();

        let mut s = ConfigStore::load(d.path());
        assert!(s.set_theme("light").is_err(), "the save must fail");

        assert_eq!(
            read(d.path(), FILE_NAME),
            original,
            "the configuration is not corrupted or deleted"
        );
    }

    #[test]
    fn unknown_theme_in_file_loads_as_dark() {
        let d = tempdir().unwrap();
        write(
            d.path(),
            FILE_NAME,
            r#"{"version":1,"theme":"neon","apps":[]}"#,
        );
        assert_eq!(ConfigStore::load(d.path()).config().theme, "dark");
    }

    #[test]
    fn missing_theme_in_file_loads_as_dark() {
        let d = tempdir().unwrap();
        write(d.path(), FILE_NAME, r#"{"version":1,"apps":[]}"#);
        assert_eq!(ConfigStore::load(d.path()).config().theme, "dark");
    }

    #[test]
    fn r10_saving_a_model_persists_it_without_touching_other_fields_or_the_version() {
        let d = tempdir().unwrap();
        write(
            d.path(),
            FILE_NAME,
            r#"{"version":2,"theme":"light","workspaces":[{"id":"a1","name":"Shop","root":"C:\\shop"}]}"#,
        );
        let mut s = ConfigStore::load(d.path());
        s.set_hakiri_commit_message_model(Some("  claude-3-5-sonnet  ".into()))
            .unwrap();

        let s2 = ConfigStore::load(d.path());
        let c = s2.config();
        assert_eq!(
            c.hakiri.commit_message.model.as_deref(),
            Some("claude-3-5-sonnet"),
            "the model is trimmed and survives a restart"
        );
        assert_eq!(c.theme, "light", "an unrelated setting is unchanged");
        assert_eq!(c.workspaces.len(), 1);
        assert_eq!(c.version, 2, "saving must not bump the config version");

        let value: serde_json::Value = serde_json::from_str(&read(d.path(), FILE_NAME)).unwrap();
        assert_eq!(
            value["hakiri"]["commitMessage"]["model"],
            "claude-3-5-sonnet"
        );
    }

    #[test]
    fn r10_a_blank_choice_clears_the_model_and_writes_no_model_key() {
        let d = tempdir().unwrap();
        let mut s = ConfigStore::load(d.path());
        s.set_hakiri_commit_message_model(Some("claude-3-5-sonnet".into()))
            .unwrap();
        s.set_hakiri_commit_message_model(Some("   \t".into()))
            .unwrap();
        let s2 = ConfigStore::load(d.path());
        assert_eq!(s2.config().hakiri.commit_message.model, None);
        let text = read(d.path(), FILE_NAME);
        assert!(!text.contains("\"model\""), "{text}");
    }

    #[test]
    fn r10_a_long_model_is_length_capped_and_saving_respects_the_lock() {
        let d = tempdir().unwrap();
        let mut s = ConfigStore::load(d.path());
        s.set_hakiri_commit_message_model(Some("x".repeat(500)))
            .unwrap();
        assert_eq!(
            s.config()
                .hakiri
                .commit_message
                .model
                .as_deref()
                .map(str::len),
            Some(MAX_HAKIRI_MODEL_CHARS)
        );

        write(d.path(), FILE_NAME, "broken");
        let mut locked = ConfigStore::load(d.path());
        assert!(locked
            .set_hakiri_commit_message_model(Some("m".into()))
            .is_err());
        assert_eq!(read(d.path(), FILE_NAME), "broken");
    }

    #[test]
    fn a2_a_file_written_before_this_feature_still_loads_and_saves_the_model() {
        let d = tempdir().unwrap();
        write(
            d.path(),
            FILE_NAME,
            r#"{"version":1,"apps":[{"id":"a1","name":"Shop","root":"C:\\shop"}]}"#,
        );
        let mut s = ConfigStore::load(d.path());
        assert_eq!(s.config().hakiri.commit_message.model, None);
        s.set_hakiri_commit_message_model(Some("gpt-5".into()))
            .unwrap();
        let saved = ConfigStore::load(d.path());
        assert_eq!(
            saved.config().hakiri.commit_message.model.as_deref(),
            Some("gpt-5")
        );
        assert_eq!(saved.config().workspaces.len(), 1);
    }

    #[test]
    fn r5_the_tool_and_model_are_saved_together_and_survive_a_reload() {
        let d = tempdir().unwrap();
        write(
            d.path(),
            FILE_NAME,
            r#"{"version":2,"theme":"light","workspaces":[{"id":"a1","name":"Shop","root":"C:\\shop"}]}"#,
        );
        let mut s = ConfigStore::load(d.path());
        s.set_hakiri_commit_message_selection(
            Some("  opencode  ".into()),
            Some("  opencode/gpt-5  ".into()),
        )
        .unwrap();

        let s2 = ConfigStore::load(d.path());
        let c = s2.config();
        assert_eq!(
            c.hakiri.commit_message.tool.as_deref(),
            Some("opencode"),
            "the tool is trimmed and survives a restart"
        );
        assert_eq!(
            c.hakiri.commit_message.model.as_deref(),
            Some("opencode/gpt-5"),
            "the model is still saved beside the tool"
        );
        assert_eq!(c.theme, "light", "an unrelated setting is unchanged");
        assert_eq!(c.workspaces.len(), 1);
        assert_eq!(c.version, 2, "saving must not bump the config version");

        let value: serde_json::Value = serde_json::from_str(&read(d.path(), FILE_NAME)).unwrap();
        assert_eq!(value["hakiri"]["commitMessage"]["tool"], "opencode");
        assert_eq!(value["hakiri"]["commitMessage"]["model"], "opencode/gpt-5");
    }

    #[test]
    fn r5_a_blank_tool_and_model_clear_them_and_write_no_keys() {
        let d = tempdir().unwrap();
        let mut s = ConfigStore::load(d.path());
        s.set_hakiri_commit_message_selection(
            Some("opencode".into()),
            Some("opencode/gpt-5".into()),
        )
        .unwrap();
        s.set_hakiri_commit_message_selection(Some("   \t".into()), Some("  ".into()))
            .unwrap();
        let s2 = ConfigStore::load(d.path());
        assert_eq!(s2.config().hakiri.commit_message.tool, None);
        assert_eq!(s2.config().hakiri.commit_message.model, None);
        let text = read(d.path(), FILE_NAME);
        assert!(!text.contains("\"tool\""), "{text}");
        assert!(!text.contains("\"model\""), "{text}");
    }

    #[test]
    fn a3_saving_the_selection_leaves_a_saved_commit_message_model_and_other_fields_intact() {
        let d = tempdir().unwrap();
        let mut s = ConfigStore::load(d.path());
        s.set_hakiri_commit_message_selection(
            Some("claude".into()),
            Some("claude-3-5-sonnet".into()),
        )
        .unwrap();
        s.set_hakiri_commit_message_selection(
            Some("claude".into()),
            Some("claude-3-7-sonnet".into()),
        )
        .unwrap();
        let saved = ConfigStore::load(d.path());
        assert_eq!(
            saved.config().hakiri.commit_message.tool.as_deref(),
            Some("claude")
        );
        assert_eq!(
            saved.config().hakiri.commit_message.model.as_deref(),
            Some("claude-3-7-sonnet")
        );
        assert_eq!(saved.config().version, CONFIG_VERSION);
    }
}
