//! The Windows adapter: the only code that touches Tauri's child-webview builder.
//!
//! Creating a child webview is asynchronous work: Tauri documents that `Window::add_child`
//! deadlocks when called from a synchronous command or event handler on Windows, so the command
//! layer runs it off the main thread. This adapter is also where a page's own navigation wishes
//! are refused (non-web schemes, popups and downloads) and where the surface rectangle is clamped
//! to the window, before any pane can cover an app control.

use super::records::is_allowed_url;
use super::surface::{BrowserSurface, CreateSurface, SurfaceBounds, SurfaceEvent};
use parking_lot::Mutex;
use std::collections::HashMap;
use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{
    AppHandle, LogicalPosition, LogicalSize, Manager, Position, Rect, Size, Url, Webview,
    WebviewUrl,
};

/// The Tauri-backed [`BrowserSurface`], one child webview per live workspace browser.
pub struct TauriBrowserSurface {
    app: AppHandle,
    webviews: Mutex<HashMap<String, Webview>>,
}

impl TauriBrowserSurface {
    pub fn new(app: AppHandle) -> Self {
        TauriBrowserSurface {
            app,
            webviews: Mutex::new(HashMap::new()),
        }
    }

    fn handle(&self, label: &str) -> Option<Webview> {
        self.webviews.lock().get(label).cloned()
    }
}

impl BrowserSurface for TauriBrowserSurface {
    fn create(&self, request: CreateSurface) -> Result<(), String> {
        let window = self
            .app
            .get_window("main")
            .ok_or_else(|| "The app window is not available.".to_string())?;
        let url = Url::parse(&request.url)
            .map_err(|_| "The browser address could not be read.".to_string())?;
        let bounds = clamp_to_window(&window, request.bounds)?;

        let nav_sink = request.on_event.clone();
        let load_sink = request.on_event.clone();
        let title_sink = request.on_event.clone();
        let builder = WebviewBuilder::new(&request.label, WebviewUrl::External(url))
            .initialization_script(request.script.as_str())
            .on_navigation(move |url| {
                let allowed = is_allowed_url(url.as_str());
                if allowed {
                    nav_sink(SurfaceEvent::Navigate {
                        url: url.to_string(),
                    });
                }
                allowed
            })
            .on_page_load(move |_webview, payload| {
                if payload.event() == PageLoadEvent::Finished {
                    load_sink(SurfaceEvent::LoadFinished {
                        url: payload.url().to_string(),
                    });
                }
            })
            .on_document_title_changed(move |_webview, title| {
                title_sink(SurfaceEvent::TitleChanged { title });
            })
            .on_new_window(|_url, _features| NewWindowResponse::Deny)
            .on_download(|_webview, _event| false);

        let webview = window
            .add_child(
                builder,
                LogicalPosition::new(bounds.x, bounds.y),
                LogicalSize::new(bounds.width, bounds.height),
            )
            .map_err(|error| error.to_string())?;
        if !request.visible {
            let _ = webview.hide();
        }
        self.webviews.lock().insert(request.label, webview);
        Ok(())
    }

    fn navigate(&self, label: &str, url: &str) -> Result<(), String> {
        let Some(webview) = self.handle(label) else {
            return Ok(());
        };
        let url =
            Url::parse(url).map_err(|_| "The browser address could not be read.".to_string())?;
        webview.navigate(url).map_err(|error| error.to_string())
    }

    fn reload(&self, label: &str) -> Result<(), String> {
        let Some(webview) = self.handle(label) else {
            return Ok(());
        };
        webview.reload().map_err(|error| error.to_string())
    }

    fn set_bounds(&self, label: &str, bounds: SurfaceBounds) -> Result<(), String> {
        let Some(webview) = self.handle(label) else {
            return Ok(());
        };
        let window = self
            .app
            .get_window("main")
            .ok_or_else(|| "The app window is not available.".to_string())?;
        let bounds = clamp_to_window(&window, bounds)?;
        webview
            .set_bounds(Rect {
                position: Position::Logical(LogicalPosition::new(bounds.x, bounds.y)),
                size: Size::Logical(LogicalSize::new(bounds.width, bounds.height)),
            })
            .map_err(|error| error.to_string())
    }

    fn set_visible(&self, label: &str, visible: bool) -> Result<(), String> {
        let Some(webview) = self.handle(label) else {
            return Ok(());
        };
        let result = if visible {
            webview.show()
        } else {
            webview.hide()
        };
        result.map_err(|error| error.to_string())
    }

    fn close(&self, label: &str) -> Result<(), String> {
        let webview = {
            let mut webviews = self.webviews.lock();
            webviews.remove(label)
        };
        match webview {
            Some(webview) => webview.close().map_err(|error| error.to_string()),
            None => Ok(()),
        }
    }
}

fn clamp_to_window(window: &tauri::Window, bounds: SurfaceBounds) -> Result<SurfaceBounds, String> {
    let inner = window.inner_size().map_err(|error| error.to_string())?;
    let scale = window.scale_factor().unwrap_or(1.0);
    let max_width = f64::from(inner.width) / scale;
    let max_height = f64::from(inner.height) / scale;
    Ok(bounds.clamped(max_width, max_height))
}
