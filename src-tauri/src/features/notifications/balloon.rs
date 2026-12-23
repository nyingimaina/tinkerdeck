//! Windows click activation for the waiting-terminal notification (R2).
//!
//! The notification plugin reports a click only while its toast is still on screen; once the
//! toast has moved to the Action Center it never reports the click. Prompt notifications
//! therefore use a `Shell_NotifyIcon` balloon, whose `NIN_BALLOONUSERCLICK` callback reaches the
//! registered window even when the click happens later in the Action Center. Only the cleaned
//! terminal and workspace names travel in the balloon; the click only brings the already-running
//! main window to the front and never sends input or reopens a prompt.

use super::Notification;
use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, OnceLock};
use std::time::Duration;

type Hwnd = *mut c_void;
type Hinstance = *mut c_void;
type Hicon = *mut c_void;
type Hcursor = *mut c_void;
type Hbrush = *mut c_void;
type Wparam = usize;
type Lparam = isize;
type Lresult = isize;
type WndProc = Option<unsafe extern "system" fn(Hwnd, u32, Wparam, Lparam) -> Lresult>;

const WM_USER_CALLBACK: u32 = 0x8001;
pub const NIN_BALLOON_USER_CLICK: isize = 0x0405;

const NIM_ADD: u32 = 0;
const NIM_MODIFY: u32 = 1;
const NIF_MESSAGE: u32 = 0x1;
const NIF_ICON: u32 = 0x2;
const NIF_TIP: u32 = 0x4;
const NIF_INFO: u32 = 0x10;
const NIIF_INFO: u32 = 0x1;
const IDI_APPLICATION: usize = 32512;
const ERROR_CLASS_ALREADY_EXISTS: u32 = 1410;
const ICON_ID: u32 = 1;

#[repr(C)]
struct WndClassExW {
    cb_size: u32,
    style: u32,
    lpfn_wnd_proc: WndProc,
    cb_cls_extra: i32,
    cb_wnd_extra: i32,
    h_instance: Hinstance,
    h_icon: Hicon,
    h_cursor: Hcursor,
    hbr_background: Hbrush,
    lpsz_menu_name: *const u16,
    lpsz_class_name: *const u16,
    h_icon_sm: Hicon,
}

#[repr(C)]
struct Point {
    x: i32,
    y: i32,
}

#[repr(C)]
struct Msg {
    hwnd: Hwnd,
    message: u32,
    w_param: Wparam,
    l_param: Lparam,
    time: u32,
    pt: Point,
}

#[repr(C)]
struct Guid {
    data1: u32,
    data2: u16,
    data3: u16,
    data4: [u8; 8],
}

#[repr(C)]
struct NotifyIconDataW {
    cb_size: u32,
    h_wnd: Hwnd,
    u_id: u32,
    u_flags: u32,
    u_callback_message: u32,
    h_icon: Hicon,
    sz_tip: [u16; 128],
    dw_state: u32,
    dw_state_mask: u32,
    sz_info: [u16; 256],
    u_version: u32,
    sz_info_title: [u16; 64],
    dw_info_flags: u32,
    guid_item: Guid,
    h_balloon_icon: Hicon,
}

#[link(name = "user32")]
extern "system" {
    fn RegisterClassExW(class: *const WndClassExW) -> u16;
    fn CreateWindowExW(
        ex_style: u32,
        class_name: *const u16,
        window_name: *const u16,
        style: u32,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
        parent: Hwnd,
        menu: *mut c_void,
        instance: Hinstance,
        param: *mut c_void,
    ) -> Hwnd;
    fn DefWindowProcW(hwnd: Hwnd, msg: u32, w_param: Wparam, l_param: Lparam) -> Lresult;
    fn LoadIconW(instance: Hinstance, name: *const u16) -> Hicon;
    fn GetMessageW(msg: *mut Msg, hwnd: Hwnd, min: u32, max: u32) -> i32;
    fn TranslateMessage(msg: *const Msg) -> i32;
    fn DispatchMessageW(msg: *const Msg) -> Lresult;
}

#[link(name = "kernel32")]
extern "system" {
    fn GetModuleHandleW(name: *const u16) -> Hinstance;
    fn GetLastError() -> u32;
}

#[link(name = "shell32")]
extern "system" {
    fn Shell_NotifyIconW(message: u32, data: *const NotifyIconDataW) -> i32;
}

static CLICK_HANDLER: OnceLock<Arc<dyn Fn() + Send + Sync>> = OnceLock::new();
static WINDOW: OnceLock<Option<usize>> = OnceLock::new();
static ICON_ADDED: AtomicBool = AtomicBool::new(false);

fn to_wide_null(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

fn fill_wide(destination: &mut [u16], text: &str) {
    let limit = destination.len().saturating_sub(1);
    for (written, unit) in text.encode_utf16().take(limit).enumerate() {
        destination[written] = unit;
    }
    if let Some(last) = destination.last_mut() {
        *last = 0;
    }
}

fn empty_icon_data(hwnd: Hwnd) -> NotifyIconDataW {
    NotifyIconDataW {
        cb_size: std::mem::size_of::<NotifyIconDataW>() as u32,
        h_wnd: hwnd,
        u_id: ICON_ID,
        u_flags: 0,
        u_callback_message: 0,
        h_icon: std::ptr::null_mut(),
        sz_tip: [0; 128],
        dw_state: 0,
        dw_state_mask: 0,
        sz_info: [0; 256],
        u_version: 0,
        sz_info_title: [0; 64],
        dw_info_flags: 0,
        guid_item: Guid {
            data1: 0,
            data2: 0,
            data3: 0,
            data4: [0; 8],
        },
        h_balloon_icon: std::ptr::null_mut(),
    }
}

/// True only for a click callback from the waiting-terminal balloon, including a click later
/// made in the Windows Action Center. A dismiss or timeout callback never focuses the window.
pub fn is_balloon_click(message: u32, l_param: isize) -> bool {
    if message != WM_USER_CALLBACK {
        return false;
    }
    let raw = l_param as u32;
    raw == NIN_BALLOON_USER_CLICK as u32 || (raw >> 16) == NIN_BALLOON_USER_CLICK as u32
}

fn create_hidden_window() -> Result<Hwnd, String> {
    let class_name = to_wide_null("TinkerdeckPromptNotification");
    let window_name = to_wide_null("TinkerdeckPromptNotification");
    let instance = unsafe { GetModuleHandleW(std::ptr::null()) };
    if instance.is_null() {
        return Err("no module instance for the prompt notification window".to_string());
    }
    let class = WndClassExW {
        cb_size: std::mem::size_of::<WndClassExW>() as u32,
        style: 0,
        lpfn_wnd_proc: Some(window_proc),
        cb_cls_extra: 0,
        cb_wnd_extra: 0,
        h_instance: instance,
        h_icon: std::ptr::null_mut(),
        h_cursor: std::ptr::null_mut(),
        hbr_background: std::ptr::null_mut(),
        lpsz_menu_name: std::ptr::null(),
        lpsz_class_name: class_name.as_ptr(),
        h_icon_sm: std::ptr::null_mut(),
    };
    let atom = unsafe { RegisterClassExW(&class) };
    if atom == 0 {
        let error = unsafe { GetLastError() };
        if error != ERROR_CLASS_ALREADY_EXISTS {
            return Err(format!("RegisterClassExW failed with {error}"));
        }
    }
    let hwnd = unsafe {
        CreateWindowExW(
            0,
            class_name.as_ptr(),
            window_name.as_ptr(),
            0,
            0,
            0,
            0,
            0,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            instance,
            std::ptr::null_mut(),
        )
    };
    if hwnd.is_null() {
        return Err(format!("CreateWindowExW failed with {}", unsafe {
            GetLastError()
        }));
    }
    Ok(hwnd)
}

unsafe extern "system" fn window_proc(
    hwnd: Hwnd,
    message: u32,
    w_param: Wparam,
    l_param: Lparam,
) -> Lresult {
    if is_balloon_click(message, l_param) {
        if let Some(click) = CLICK_HANDLER.get() {
            let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| click()));
        }
        return 0;
    }
    DefWindowProcW(hwnd, message, w_param, l_param)
}

fn window() -> Option<Hwnd> {
    let raw = WINDOW.get().copied().flatten()?;
    Some(raw as Hwnd)
}

fn ensure_icon(hwnd: Hwnd) -> Result<(), String> {
    let mut data = empty_icon_data(hwnd);
    data.u_flags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
    data.u_callback_message = WM_USER_CALLBACK;
    fill_wide(&mut data.sz_tip, "Tinkerdeck");
    let icon = unsafe { LoadIconW(std::ptr::null_mut(), IDI_APPLICATION as *const u16) };
    if icon.is_null() {
        return Err("could not load the prompt notification icon".to_string());
    }
    data.h_icon = icon;
    let shown = unsafe { Shell_NotifyIconW(NIM_ADD, &data) };
    if shown == 0 {
        return Err("Shell_NotifyIcon NIM_ADD failed".to_string());
    }
    Ok(())
}

/// Create the hidden callback window once on its own message-pumping thread and remember the
/// click handler, which only brings the main window to the front.
pub fn install(click: Arc<dyn Fn() + Send + Sync>) {
    let _ = CLICK_HANDLER.set(click);
    if WINDOW.get().is_some() {
        return;
    }
    let (ready_tx, ready_rx) = mpsc::channel::<Result<usize, String>>();
    let spawned = std::thread::Builder::new()
        .name("prompt-toast".to_string())
        .spawn(move || match create_hidden_window() {
            Ok(hwnd) => {
                if ready_tx.send(Ok(hwnd as usize)).is_ok() {
                    pump_messages();
                }
            }
            Err(error) => {
                let _ = ready_tx.send(Err(error));
            }
        });
    let created = match spawned {
        Ok(_) => match ready_rx.recv_timeout(Duration::from_secs(2)) {
            Ok(result) => result,
            Err(_) => Err("the prompt notification thread did not start".to_string()),
        },
        Err(error) => Err(format!(
            "could not start the prompt notification thread: {error}"
        )),
    };
    match created {
        Ok(hwnd) => {
            let _ = WINDOW.set(Some(hwnd));
        }
        Err(error) => {
            crate::logger::log(&format!(
                "prompt notification click window unavailable: {error}"
            ));
            let _ = WINDOW.set(None);
        }
    }
}

fn pump_messages() {
    let mut message = Msg {
        hwnd: std::ptr::null_mut(),
        message: 0,
        w_param: 0,
        l_param: 0,
        time: 0,
        pt: Point { x: 0, y: 0 },
    };
    loop {
        let got = unsafe { GetMessageW(&mut message, std::ptr::null_mut(), 0, 0) };
        if got <= 0 {
            break;
        }
        unsafe {
            TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    }
}

/// Show one waiting-terminal balloon whose click callback reaches the hidden window from the
/// screen as well as the Windows Action Center. Delivery failure leaves the plugin toast path
/// available and never blocks the side-pane prompt.
pub fn show(notification: &Notification) -> Result<(), String> {
    let hwnd = window().ok_or_else(|| "prompt notification window is not available".to_string())?;
    if !ICON_ADDED.load(Ordering::SeqCst) {
        ensure_icon(hwnd)?;
        ICON_ADDED.store(true, Ordering::SeqCst);
    }
    let mut data = empty_icon_data(hwnd);
    data.u_flags = NIF_INFO;
    data.dw_info_flags = NIIF_INFO;
    fill_wide(&mut data.sz_info_title, &notification.title);
    fill_wide(&mut data.sz_info, &notification.body);
    let shown = unsafe { Shell_NotifyIconW(NIM_MODIFY, &data) };
    if shown == 0 {
        return Err("Shell_NotifyIcon NIM_MODIFY failed".to_string());
    }
    Ok(())
}
