//! The optional per-user Hakiri executable location (R7, A1).
//!
//! Kept in its own `hakiri-settings.json` in the per-user app config folder so the shared main
//! config (and `model.rs`) stay untouched. The file holds only the chosen executable path, is
//! written atomically with a `.bak` rotation like the main config, and a missing, blank or corrupt
//! file simply means "no saved location", so automatic discovery keeps working and nothing ever
//! blocks the app from starting.

use std::path::{Path, PathBuf};

const FILE_NAME: &str = "hakiri-settings.json";

#[derive(Debug, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileData {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    executable: Option<String>,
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

/// The saved executable location, or `None` for automatic discovery.
#[derive(Debug, Clone)]
pub struct HakiriLocationStore {
    dir: PathBuf,
    executable: Option<PathBuf>,
}

impl HakiriLocationStore {
    /// Read the saved location from `dir`. A missing or corrupt file is treated as no location.
    pub fn load(dir: &Path) -> HakiriLocationStore {
        let mut store = HakiriLocationStore {
            dir: dir.to_path_buf(),
            executable: None,
        };
        let Ok(text) = std::fs::read_to_string(main_path(dir)) else {
            return store;
        };
        let Ok(data) = serde_json::from_str::<FileData>(&text) else {
            return store;
        };
        store.executable = data
            .executable
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
            .map(PathBuf::from);
        store
    }

    /// The saved executable, or `None` when automatic discovery is in use.
    pub fn executable(&self) -> Option<&Path> {
        self.executable.as_deref()
    }

    /// Save a path, or clear it when the value is `None`/blank.
    ///
    /// Only an absolute path to an existing file is accepted; anything else is rejected and the
    /// previously saved location is left unchanged (R7, A1).
    pub fn set(&mut self, path: Option<String>) -> Result<(), String> {
        let cleaned = match path {
            None => None,
            Some(value) => {
                let trimmed = value.trim();
                if trimmed.is_empty() {
                    None
                } else {
                    Some(validate(trimmed)?)
                }
            }
        };
        let data = FileData {
            executable: cleaned
                .as_ref()
                .map(|path| path.to_string_lossy().into_owned()),
        };
        write_atomic(&self.dir, &data)?;
        self.executable = cleaned;
        Ok(())
    }
}

fn validate(value: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(value);
    if !path.is_absolute() || !path.is_file() {
        return Err(
            "The Hakiri location must be the full path to an existing file. Choose it with Browse."
                .into(),
        );
    }
    Ok(path)
}

fn write_atomic(dir: &Path, data: &FileData) -> Result<(), String> {
    let text = serde_json::to_string_pretty(data)
        .map_err(|e| format!("Could not serialize the Hakiri settings: {e}"))?;
    std::fs::create_dir_all(dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    let main = main_path(dir);
    let tmp = tmp_path(dir);
    std::fs::write(&tmp, text).map_err(|e| format!("Could not write {}: {e}", tmp.display()))?;
    if main.exists() {
        let _ = std::fs::copy(&main, bak_path(dir));
    }
    std::fs::rename(&tmp, &main).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("Could not replace {}: {e}", main.display())
    })
}
