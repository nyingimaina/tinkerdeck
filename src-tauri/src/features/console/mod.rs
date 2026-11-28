//! "Open terminal here": the start folder carried by a console instance id (R10, A2).
//!
//! A console id may end in a fourth segment holding a folder relative to the owning workspace
//! root. The window supplies that id, so it is untrusted input: only a relative folder that stays
//! inside the root is accepted, and a folder that has gone away is refused before a shell starts.

use crate::paths;

const CONSOLE_PREFIX: &str = "console-";

/// The raw start-folder segment of a console instance id, if it has one.
///
/// The first three segments are the workspace, the console number and the optional shell; the
/// fourth, when present, is the relative start folder. Existing three-segment ids have none.
pub fn folder_segment(terminal_id: &str) -> Option<&str> {
    terminal_id
        .strip_prefix(CONSOLE_PREFIX)
        .and_then(|rest| rest.splitn(4, ':').nth(3))
        .map(str::trim)
        .filter(|segment| !segment.is_empty())
}

fn is_absolute(folder: &str) -> bool {
    let bytes = folder.as_bytes();
    (bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'\\' || bytes[2] == b'/'))
        || folder.starts_with("\\\\")
        || folder.starts_with("//")
}

/// A folder segment must be relative and must not climb out with a parent component.
fn relative_only(folder: &str) -> Result<(), String> {
    if is_absolute(folder)
        || folder.starts_with('\\')
        || folder.starts_with('/')
        || folder.contains(':')
    {
        return Err(format!(
            "The console start folder \"{folder}\" must stay inside the workspace folder."
        ));
    }
    if folder.split(['\\', '/']).any(|part| part == "..") {
        return Err(format!(
            "The console start folder \"{folder}\" must stay inside the workspace folder."
        ));
    }
    Ok(())
}

/// The start folder carried by a console id, relative to the workspace root, without touching the
/// file system. `"."` means the root. An absolute, drive or parent path is refused (A2).
///
/// Used for every console lookup so a forged id can never point outside the workspace; the
/// existence check belongs to starting a shell, not to stopping one that is already running.
pub fn relative_start_folder(root: &str, terminal_id: &str) -> Result<String, String> {
    let Some(raw) = folder_segment(terminal_id) else {
        return Ok(".".to_string());
    };
    let folder = paths::normalize_slashes(raw);
    relative_only(&folder)?;
    let resolved = paths::resolve_cwd(root, &folder);
    if !crate::features::explorer::within(&resolved.to_string_lossy(), root) {
        return Err(format!(
            "The console start folder \"{folder}\" must stay inside the workspace folder."
        ));
    }
    Ok(folder)
}

/// The start folder for a console id, refusing a folder that no longer exists so no Console is
/// opened for a path that has just been deleted (R10). Call this before starting a shell.
pub fn start_folder(root: &str, terminal_id: &str) -> Result<String, String> {
    let folder = relative_start_folder(root, terminal_id)?;
    if folder != "." {
        let resolved = paths::resolve_cwd(root, &folder);
        if !resolved.is_dir() {
            return Err(paths::missing_folder_message(&resolved));
        }
    }
    Ok(folder)
}

/// True when `folder` (relative) resolves inside `root`; used by the tests and callers that need
/// the resolved path without touching the file system.
pub fn resolves_inside(root: &str, folder: &str) -> bool {
    let resolved = paths::resolve_cwd(root, folder);
    crate::features::explorer::within(&resolved.to_string_lossy(), root)
}
