//! The one seam between the browser core and the native child webview.
//!
//! The controller only ever talks to a [`BrowserSurface`]; the production adapter lives in
//! [`super::tauri_surface`] and is the only code that touches Tauri's child-webview builder, while
//! the tests use a fake. Keeping the native layer behind a trait means the navigation, history and
//! bounds rules can be proven without a window.

use serde::{Deserialize, Serialize};
use std::sync::Arc;

/// A rectangle in logical pixels, relative to the window's client area.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct SurfaceBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl SurfaceBounds {
    /// Refuse a rectangle a webview cannot be placed at, before any native call (A1).
    pub fn validate(self) -> Result<(), String> {
        let finite = self.x.is_finite()
            && self.y.is_finite()
            && self.width.is_finite()
            && self.height.is_finite();
        if !finite {
            return Err("The browser pane bounds must be finite numbers.".into());
        }
        if self.width < 0.0 || self.height < 0.0 {
            return Err("The browser pane cannot have a negative size.".into());
        }
        Ok(())
    }

    /// Keep the rectangle inside a window of `max_width` by `max_height` (A1).
    pub fn clamped(self, max_width: f64, max_height: f64) -> SurfaceBounds {
        let max_w = if max_width.is_finite() && max_width > 0.0 {
            max_width
        } else {
            0.0
        };
        let max_h = if max_height.is_finite() && max_height > 0.0 {
            max_height
        } else {
            0.0
        };
        let width = self.width.clamp(0.0, max_w);
        let height = self.height.clamp(0.0, max_h);
        SurfaceBounds {
            x: self.x.clamp(0.0, (max_w - width).max(0.0)),
            y: self.y.clamp(0.0, (max_h - height).max(0.0)),
            width,
            height,
        }
    }
}

/// What the native layer tells the core about a page.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SurfaceEvent {
    /// A top-level navigation the adapter allowed is starting.
    Navigate { url: String },
    /// The page finished loading; `url` is the final address after any redirects.
    LoadFinished { url: String },
    /// The page changed its document title, which may carry a signed navigation report (A3).
    TitleChanged { title: String },
}

/// The receiver the adapter calls on the core for a given workspace's webview.
pub type SurfaceEventSink = Arc<dyn Fn(SurfaceEvent) + Send + Sync>;

/// Everything needed to bring one workspace's child webview to life.
pub struct CreateSurface {
    pub label: String,
    pub url: String,
    pub bounds: SurfaceBounds,
    pub script: String,
    pub visible: bool,
    pub on_event: SurfaceEventSink,
}

/// The native operations the core needs; no Tauri type crosses this boundary.
pub trait BrowserSurface: Send + Sync {
    fn create(&self, request: CreateSurface) -> Result<(), String>;
    fn navigate(&self, label: &str, url: &str) -> Result<(), String>;
    fn reload(&self, label: &str) -> Result<(), String>;
    fn set_bounds(&self, label: &str, bounds: SurfaceBounds) -> Result<(), String>;
    fn set_visible(&self, label: &str, visible: bool) -> Result<(), String>;
    fn close(&self, label: &str) -> Result<(), String>;
}
