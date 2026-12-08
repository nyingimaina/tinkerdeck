//! The per-workspace browser feature.
//!
//! One in-memory record per workspace owns the page's address, a capped back/forward list and the
//! live child-webview label; [`controller`] is the single source of truth for navigation and the
//! offload lifecycle, [`surface`] is the only seam to the native layer, and [`script`] is the
//! main-frame-only navigation reporter that keeps an untrusted page from ever reaching the app.
//! Nothing here is persisted; the saved config and workspace model are untouched.

pub mod commands;
pub mod controller;
pub mod records;
pub mod script;
pub mod surface;
pub mod tauri_surface;
