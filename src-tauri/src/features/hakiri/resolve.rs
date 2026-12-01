//! Where the `hakiri` executable lives (R3).
//!
//! The sidecar is installed separately, so it is found at runtime in a fixed order:
//! `HAKIRI_BIN`, the running app's own folder, `%LOCALAPPDATA%\Programs\Hakiri`,
//! `%LOCALAPPDATA%\Hakiri\bin`, then `PATH`. The working directory is never consulted.
//!
//! The candidate sources are injected through [`Sources`] so the order can be tested without a
//! real install; [`resolve`] builds them from the environment.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

const EXE: &str = "hakiri.exe";

/// The raw inputs the resolver looks in, in its fixed order.
#[derive(Debug, Clone, Default)]
pub struct Sources {
    /// The `HAKIRI_BIN` value: the executable itself, not a folder.
    pub hakiri_bin: Option<PathBuf>,
    /// The folder the running app's executable lives in.
    pub app_dir: Option<PathBuf>,
    /// `%LOCALAPPDATA%`; the two per-user install folders are derived from it.
    pub local_appdata: Option<PathBuf>,
    /// The `PATH` value, scanned last.
    pub path: Option<OsString>,
}

impl Sources {
    /// Read the sources from the current process environment.
    pub fn from_environment() -> Sources {
        Sources {
            hakiri_bin: std::env::var_os("HAKIRI_BIN")
                .map(PathBuf::from)
                .filter(|p| !p.as_os_str().is_empty()),
            app_dir: std::env::current_exe()
                .ok()
                .and_then(|exe| exe.parent().map(Path::to_path_buf)),
            local_appdata: std::env::var_os("LOCALAPPDATA")
                .map(PathBuf::from)
                .filter(|p| !p.as_os_str().is_empty()),
            path: std::env::var_os("PATH"),
        }
    }

    /// Every candidate path in resolution order, whether or not it exists.
    pub fn candidates(&self) -> Vec<PathBuf> {
        let mut out: Vec<PathBuf> = Vec::new();
        if let Some(bin) = &self.hakiri_bin {
            out.push(bin.clone());
        }
        if let Some(dir) = &self.app_dir {
            out.push(dir.join(EXE));
        }
        if let Some(base) = &self.local_appdata {
            out.push(base.join("Programs").join("Hakiri").join(EXE));
            out.push(base.join("Hakiri").join("bin").join(EXE));
        }
        if let Some(path) = &self.path {
            out.extend(
                std::env::split_paths(path)
                    .filter(|dir| !dir.as_os_str().is_empty())
                    .map(|dir| dir.join(EXE)),
            );
        }
        out
    }
}

/// The first candidate that is a real file, in [`Sources::candidates`] order.
pub fn resolve_with(sources: &Sources) -> Option<PathBuf> {
    sources.candidates().into_iter().find(|p| p.is_file())
}

/// Resolve the `hakiri` executable from the environment, or `None` when it is not installed.
pub fn resolve() -> Option<PathBuf> {
    resolve_with(&Sources::from_environment())
}

/// Resolve the configured executable: a saved location wins outright, otherwise automatic discovery.
///
/// A saved location that is no longer an existing file is deliberately *not* replaced by automatic
/// discovery, so Test can report the stale choice and the screen can offer to clear it (R7, A1).
pub fn resolve_configured(saved: Option<&Path>) -> Option<PathBuf> {
    resolve_configured_with(&Sources::from_environment(), saved)
}

/// The testable form of [`resolve_configured`] with injected sources.
pub fn resolve_configured_with(sources: &Sources, saved: Option<&Path>) -> Option<PathBuf> {
    match saved {
        Some(path) => path.is_file().then(|| path.to_path_buf()),
        None => resolve_with(sources),
    }
}
