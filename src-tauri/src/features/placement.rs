//! Terminal placement: a saved terminal is shown on the tab strip (`tab`) or in the background
//! FAB (`fab`). Missing, null, non-string or unrecognized saved values load as `tab` (R1, R4, A1).

use serde::{Deserialize, Deserializer};

/// Show In Tab: the default for every saved terminal.
pub const TAB: &str = "tab";
/// Show in FAB: the terminal stays in the background and is listed by the FAB/footer menus.
pub const FAB: &str = "fab";

/// The default saved placement when a terminal has no recorded value (R4, A1).
pub fn tab() -> String {
    TAB.to_string()
}

/// Normalize a raw saved placement value. Only an explicit `fab` is background; a missing, null,
/// non-string or unknown value loads as Show In Tab (A1).
pub fn normalize(value: Option<&str>) -> String {
    match value {
        Some(value) if value == FAB => FAB.to_string(),
        _ => tab(),
    }
}

/// True when the value is the default Show In Tab, so the field is omitted when saving and an
/// older workspace file keeps its exact shape until a terminal is placed in the FAB (A1).
pub fn is_tab(value: &str) -> bool {
    value != FAB
}

/// Tolerant decode for the config: a null, number, boolean, object or unknown string becomes
/// Show In Tab instead of producing a parse error that would lock the config (A1).
pub fn deserialize<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(normalize(value.as_str()))
}
