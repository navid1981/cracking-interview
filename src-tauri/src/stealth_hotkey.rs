// Stealth Hotkey & Focus-Loss Prevention Module
//
// This module solves two critical security tripwires that proctoring and assessment
// platforms (like Criteria Corp / ondemandassessment.com) use to detect external tools:
//
// 1. `window.blur` / Focus Loss Prevention:
//    Assessment sites attach `window.addEventListener('blur', ...)` to detect when
//    the candidate switches applications or triggers overlays.
//    Standard Tauri calls like `win.show()` and `win.set_focus()` command the OS
//    to make CrackingInterview the active foreground window, immediately firing `blur` in Chrome.
//    Here, we provide `bring_to_front_without_focus`:
//    - On macOS: Uses raw AppKit `orderFrontRegardless` to order the window to the front
//      without making it key window and without activating NSApplication.
//    - On Windows: Uses `ShowWindow(hwnd, SW_SHOWNOACTIVATE)` and
//      `SetWindowPos(hwnd, HWND_TOPMOST, ..., SWP_NOACTIVATE | SWP_SHOWWINDOW)`,
//      plus `WS_EX_NOACTIVATE` window style so clicks never steal focus.
//
// 2. `keydown` Leak Prevention (Event Swallowing):
//    Assessment sites attach `window.addEventListener('keydown', ...)` to log shortcuts.
//    Chrome also reserves shortcuts like Cmd+1 / Cmd+2 to switch tabs.
//    If global shortcuts aren't swallowed, Chrome receives the keydown event and
//    switches tabs (triggering `visibilitychange` and `blur`).
//    Here, we provide low-level OS hooks that swallow hotkeys:
//    - On macOS: Uses CoreGraphics `CGEventTapCreate` at `kCGHeadInsertEventTap`.
//      When our hotkey is pressed, the callback returns NULL, completely deleting
//      the event from the OS event stream before Chrome or any app can see it.
//    - On Windows: Uses `SetWindowsHookExW(WH_KEYBOARD_LL, ...)`.
//      When our hotkey is pressed, the hook procedure returns LRESULT(1), dropping
//      the message before Windows posts it to Chrome's message queue.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{Emitter, Manager};

// ── Global State ────────────────────────────────────────────────────────────

lazy_static::lazy_static! {
    static ref ACTIVE_HOTKEYS: Mutex<Vec<ParsedHotkey>> = Mutex::new(Vec::new());
    static ref APP_HANDLE: Mutex<Option<tauri::AppHandle>> = Mutex::new(None);
}

static SWALLOWING_ACTIVE: AtomicBool = AtomicBool::new(false);
/// True while global-shortcut fallbacks are registered (they can coexist with the OS hook,
/// e.g. the Windows hook finishes installing after `register_hotkeys` checked it).
pub(crate) static FALLBACK_SHORTCUTS_ACTIVE: AtomicBool = AtomicBool::new(false);
static HOOK_INITIALIZED: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "macos")]
static MAC_EVENT_TAP: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);
#[cfg(target_os = "macos")]
static MAC_RUN_LOOP: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);

#[cfg(target_os = "windows")]
static WIN_HOOK_HANDLE: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);
#[cfg(target_os = "windows")]
static WIN_HOOK_THREAD_ID: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

// Set when a hotkey combo is swallowed while the given modifier is held,
// used to coordinate mask-key sending so releasing Alt/Win never activates
// the menu bar or Start menu.
#[cfg(target_os = "windows")]
static WIN_ALT_COMBO_FIRED: AtomicBool = AtomicBool::new(false);
#[cfg(target_os = "windows")]
static WIN_CTRL_COMBO_FIRED: AtomicBool = AtomicBool::new(false);
#[cfg(target_os = "windows")]
static WIN_SHIFT_COMBO_FIRED: AtomicBool = AtomicBool::new(false);
#[cfg(target_os = "windows")]
static WIN_WIN_COMBO_FIRED: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HotkeyAction {
    SolveText,
    SolveScreenshot,
    AudioToggle,
    ScrollUp,
    ScrollDown,
    MoveUp,
    MoveDown,
    MoveLeft,
    MoveRight,
    ToggleVisibility,
    QuitApp,
    CaptureSelection,
}

impl HotkeyAction {
    /// Hotkeys whose keystroke must never reach the foreground app, even without stealth mode.
    /// Capture Selection reads the selection in the foreground app; letting Cmd/Alt+4 through
    /// makes Chrome/Lockdown Browser switch tabs first, so the selection is gone.
    pub fn always_swallow(&self) -> bool {
        matches!(self, HotkeyAction::CaptureSelection)
    }

    #[allow(dead_code)]
    pub fn event_name(&self) -> Option<&'static str> {
        match self {
            HotkeyAction::SolveText => Some("hotkey-solve-text"),
            HotkeyAction::SolveScreenshot => Some("hotkey-solve-screenshot"),
            HotkeyAction::AudioToggle => Some("hotkey-audio-toggle"),
            HotkeyAction::ScrollUp => Some("hotkey-scroll-up"),
            HotkeyAction::ScrollDown => Some("hotkey-scroll-down"),
            HotkeyAction::MoveUp => Some("hotkey-move-up"),
            HotkeyAction::MoveDown => Some("hotkey-move-down"),
            HotkeyAction::MoveLeft => Some("hotkey-move-left"),
            HotkeyAction::MoveRight => Some("hotkey-move-right"),
            HotkeyAction::ToggleVisibility => None,
            HotkeyAction::QuitApp => None,
            HotkeyAction::CaptureSelection => None, // emitted by selection::capture with the captured text
        }
    }

    pub fn label(&self) -> &'static str {
        match self {
            HotkeyAction::SolveText => "solve-text",
            HotkeyAction::SolveScreenshot => "solve-screenshot",
            HotkeyAction::AudioToggle => "audio-toggle",
            HotkeyAction::ScrollUp => "scroll-up",
            HotkeyAction::ScrollDown => "scroll-down",
            HotkeyAction::MoveUp => "move-up",
            HotkeyAction::MoveDown => "move-down",
            HotkeyAction::MoveLeft => "move-left",
            HotkeyAction::MoveRight => "move-right",
            HotkeyAction::ToggleVisibility => "toggle-visibility",
            HotkeyAction::QuitApp => "quit-app",
            HotkeyAction::CaptureSelection => "capture-selection",
        }
    }
}

#[derive(Debug, Clone)]
pub struct ParsedHotkey {
    pub cmd: bool,
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
    pub key_code: u32,
    pub action: HotkeyAction,
    /// Always swallowed, even with Stealth Mode off (`clashes_with_browser_or_os`): the browser's
    /// "go to tab N" shortcut (Cmd+1–9 / Ctrl+1–9), and on macOS every Cmd combo (Chrome/macOS
    /// commands such as Cmd+Shift+H = Home, Cmd+Shift+Q = Log Out).
    pub clashes_with_tab_switch: bool,
}

/// Combos swallowed even with Stealth Mode off, because letting them through makes the browser
/// or the OS act on them too.
/// On macOS any Cmd combo is a command of the front app or the system, so it is never passed on.
fn clashes_with_browser_or_os(mac: bool, cmd: bool, ctrl: bool, alt: bool, shift: bool, key: &str) -> bool {
    (mac && cmd) || clashes_with_browser_tab_switch(mac, cmd, ctrl, alt, shift, key)
}

#[cfg(test)]
mod browser_clash_tests {
    use super::clashes_with_browser_or_os;

    #[test]
    fn mac_cmd_combos_are_always_swallowed() {
        // macOS: every Cmd combo is a command of the front app or the system
        // (Cmd+Shift+H = Chrome Home, Cmd+Shift+Q = Log Out, Cmd+Up = top of page).
        assert!(clashes_with_browser_or_os(true, true, false, false, true, "H"));
        assert!(clashes_with_browser_or_os(true, true, false, false, true, "Q"));
        assert!(clashes_with_browser_or_os(true, true, false, false, false, "Up"));
        assert!(clashes_with_browser_or_os(true, true, false, false, true, "Left"));
        assert!(clashes_with_browser_or_os(true, true, false, false, false, "1"));
        // macOS without Cmd: passes through (stealth off).
        assert!(!clashes_with_browser_or_os(true, false, true, false, true, "H"));
        // Windows: only the tab-switch digits.
        assert!(!clashes_with_browser_or_os(false, false, false, true, true, "H"));
        assert!(!clashes_with_browser_or_os(false, false, false, true, false, "1"));
        assert!(clashes_with_browser_or_os(false, false, true, false, false, "1"));
    }
}

/// Chrome's "go to tab N" shortcuts: Cmd+1–9 on macOS, Ctrl+1–9 on Windows (no other modifiers).
fn clashes_with_browser_tab_switch(mac: bool, cmd: bool, ctrl: bool, alt: bool, shift: bool, key: &str) -> bool {
    let is_tab_digit = key.len() == 1 && matches!(key.as_bytes()[0], b'1'..=b'9');
    if !is_tab_digit || alt || shift {
        return false;
    }
    if mac { cmd && !ctrl } else { ctrl && !cmd }
}

// ── Public API ──────────────────────────────────────────────────────────────

/// Returns whether low-level OS event swallowing is currently active.
pub fn is_swallowing_active() -> bool {
    crate::STEALTH_ENABLED.load(Ordering::Relaxed) && SWALLOWING_ACTIVE.load(Ordering::Relaxed)
}

/// Check if accessibility / input monitoring permission is granted (macOS).
pub fn is_accessibility_granted() -> bool {
    #[cfg(target_os = "macos")]
    {
        #[link(name = "ApplicationServices", kind = "framework")]
        extern "C" {
            fn AXIsProcessTrusted() -> bool;
        }
        unsafe { AXIsProcessTrusted() }
    }
    #[cfg(target_os = "windows")]
    {
        // Windows low-level keyboard hooks do not require special accessibility permissions
        true
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        false
    }
}

/// Trigger native system accessibility permission prompt if not already granted (macOS).
pub fn request_accessibility_permission() -> bool {
    #[cfg(target_os = "macos")]
    {
        #[link(name = "ApplicationServices", kind = "framework")]
        extern "C" {
            fn AXIsProcessTrustedWithOptions(options: *const std::ffi::c_void) -> bool;
            static kAXTrustedCheckOptionPrompt: *const std::ffi::c_void;
        }
        #[link(name = "CoreFoundation", kind = "framework")]
        extern "C" {
            fn CFDictionaryCreate(
                allocator: *mut std::ffi::c_void,
                keys: *const *const std::ffi::c_void,
                values: *const *const std::ffi::c_void,
                numValues: isize,
                keyCallBacks: *const std::ffi::c_void,
                valueCallBacks: *const std::ffi::c_void,
            ) -> *mut std::ffi::c_void;
            fn CFRelease(cf: *mut std::ffi::c_void);
            static kCFBooleanTrue: *const std::ffi::c_void;
            static kCFTypeDictionaryKeyCallBacks: std::ffi::c_void;
            static kCFTypeDictionaryValueCallBacks: std::ffi::c_void;
        }

        unsafe {
            let key = kAXTrustedCheckOptionPrompt;
            let val = kCFBooleanTrue;
            let dict = CFDictionaryCreate(
                std::ptr::null_mut(),
                &key,
                &val,
                1,
                &kCFTypeDictionaryKeyCallBacks,
                &kCFTypeDictionaryValueCallBacks,
            );
            let trusted = AXIsProcessTrustedWithOptions(dict);
            if !dict.is_null() {
                CFRelease(dict);
            }
            trusted
        }
    }
    #[cfg(target_os = "windows")]
    {
        true
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        false
    }
}

/// Focus protection (the app appears without taking focus from the browser) is part of Stealth
/// Mode, a Pro feature. With stealth off (always for free users) showing the app also focuses it.
pub fn focus_on_show(stealth_enabled: bool) -> bool {
    !stealth_enabled
}

/// Show the window for a hotkey (Solve, Live Audio, Show/Hide). Focus protection only with stealth.
pub fn show_from_hotkey(win: &tauri::WebviewWindow) {
    bring_to_front_without_focus(win);
    if focus_on_show(crate::STEALTH_ENABLED.load(Ordering::Relaxed)) {
        let _ = win.set_focus();
    }
}

#[cfg(test)]
mod focus_protection_tests {
    use super::focus_on_show;

    #[test]
    fn only_stealth_keeps_focus_on_the_browser() {
        assert!(!focus_on_show(true));
        assert!(focus_on_show(false));
    }
}

/// Bring the main window to the front without stealing focus from Chrome or the active app.
/// Blur prevention is ALWAYS active so test tabs never register a window.blur event.
pub fn bring_to_front_without_focus(win: &tauri::WebviewWindow) {
    let restored_coords = crate::resilience::consume_offscreen_restore_coords_if_hidden();
    #[cfg(target_os = "macos")]
    {
        let _ = restored_coords;
        use std::ffi::c_void;
        extern "C" {
            fn sel_registerName(name: *const std::ffi::c_char) -> *mut c_void;
            fn objc_msgSend();
        }
        type SendNoArg = unsafe extern "C" fn(*mut c_void, *mut c_void) -> *mut c_void;

        unsafe {
            if let Ok(ptr) = win.ns_window() {
                let ns_win = ptr as *mut c_void;
                if !ns_win.is_null() {
                    // orderFrontRegardless brings the window to the front within its level
                    // (floating/always-on-top) WITHOUT activating NSApp and WITHOUT becoming key.
                    let order_front_sel = sel_registerName(b"orderFrontRegardless\0".as_ptr() as *const _);
                    let send: SendNoArg = std::mem::transmute(objc_msgSend as *const ());
                    let _ = send(ns_win, order_front_sel);
                }
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::*;

        if let Ok(h) = win.hwnd() {
            unsafe {
                let hwnd = HWND(h.0 as *mut _);
                // SW_SHOWNOACTIVATE (4): Displays window without activating it.
                let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                if let Some((rx, ry)) = restored_coords {
                    let _ = SetWindowPos(
                        hwnd,
                        HWND_TOPMOST,
                        rx,
                        ry,
                        0,
                        0,
                        SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                    );
                } else {
                    let _ = SetWindowPos(
                        hwnd,
                        HWND_TOPMOST,
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                    );
                }
            }
        }
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = win.show();
    }
}

/// Hide the window with the same mechanism `bring_to_front_without_focus` uses to show it.
/// On Windows the show is a raw `ShowWindow(SW_SHOWNOACTIVATE)` that Tauri/tao does not see, so
/// tao's cached flag stays "hidden" after the first `win.hide()` and every later `win.hide()` was
/// skipped as a no-op (Alt+Shift+H worked once, then never hid again with stealth off).
fn hide_window_native(win: &tauri::WebviewWindow) {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};
        if let Ok(h) = win.hwnd() {
            unsafe {
                let _ = ShowWindow(HWND(h.0 as *mut _), SW_HIDE);
            }
            return;
        }
        let _ = win.hide();
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = win.hide();
    }
}

/// Toggle window visibility without stealing focus from the active foreground app.
pub fn toggle_visibility_without_focus(app: &tauri::AppHandle) {
    crate::resilience::record_user_interaction();
    if let Some(win) = app.get_webview_window("main") {
        #[cfg(target_os = "windows")]
        {
            if crate::STEALTH_ENABLED.load(Ordering::Relaxed) {
                crate::toggle_window_offscreen_win32(&win);
                crate::resilience::session::update_window_state_in_snapshot(app);
                return;
            }
        }

        match win.is_visible() {
            Ok(true) => {
                crate::resilience::USER_HIDDEN.store(true, Ordering::Relaxed);
                hide_window_native(&win);
            }
            Ok(false) => {
                crate::resilience::USER_HIDDEN.store(false, Ordering::Relaxed);
                show_from_hotkey(&win);
                crate::reapply_stealth_after_show(&win);
            }
            Err(_) => {
                crate::resilience::USER_HIDDEN.store(false, Ordering::Relaxed);
                show_from_hotkey(&win);
                crate::reapply_stealth_after_show(&win);
            }
        }
        crate::resilience::session::update_window_state_in_snapshot(app);
    }
}

/// Dispatch a matched hotkey action safely in the background.
pub fn dispatch_action(app: &tauri::AppHandle, action: HotkeyAction) {
    crate::resilience::record_user_interaction();
    match action {
        HotkeyAction::SolveText => {
            if let Some(win) = app.get_webview_window("main") {
                show_from_hotkey(&win);
                crate::reapply_stealth_after_show(&win);
            }
            let _ = app.emit("hotkey-solve-text", ());
        }
        HotkeyAction::SolveScreenshot => {
            if let Some(win) = app.get_webview_window("main") {
                show_from_hotkey(&win);
                crate::reapply_stealth_after_show(&win);
            }
            let _ = app.emit("hotkey-solve-screenshot", ());
        }
        HotkeyAction::AudioToggle => {
            if let Some(win) = app.get_webview_window("main") {
                show_from_hotkey(&win);
                crate::reapply_stealth_after_show(&win);
            }
            let _ = app.emit("hotkey-audio-toggle", ());
        }
        HotkeyAction::ScrollUp => {
            let _ = app.emit("hotkey-scroll-up", ());
        }
        HotkeyAction::ScrollDown => {
            let _ = app.emit("hotkey-scroll-down", ());
        }
        HotkeyAction::MoveUp => {
            let _ = app.emit("hotkey-move-up", ());
        }
        HotkeyAction::MoveDown => {
            let _ = app.emit("hotkey-move-down", ());
        }
        HotkeyAction::MoveLeft => {
            let _ = app.emit("hotkey-move-left", ());
        }
        HotkeyAction::MoveRight => {
            let _ = app.emit("hotkey-move-right", ());
        }
        HotkeyAction::ToggleVisibility => {
            toggle_visibility_without_focus(app);
        }
        HotkeyAction::QuitApp => dispatch_quit(app),
        HotkeyAction::CaptureSelection => {
            crate::resilience::log_event("[selection] CaptureSelection hotkey dispatched");
            crate::selection::capture(app);
        }
    }
}

/// User-initiated quit (hotkey or app menu): authorize first so the
/// `ExitRequested` guard lets it through, tear down hooks, then exit.
pub fn dispatch_quit(app: &tauri::AppHandle) {
    crate::resilience::authorize_quit(app);
    teardown_stealth_hotkeys();
    app.exit(0);
}

/// Cleanly tear down OS-level hooks and run-loops on exit.
pub fn teardown_stealth_hotkeys() {
    #[cfg(target_os = "macos")]
    {
        let tap = MAC_EVENT_TAP.swap(0, Ordering::Relaxed) as CFMachPortRef;
        if !tap.is_null() {
            unsafe {
                CGEventTapEnable(tap, false);
                CFRelease(tap);
            }
        }
        let rl = MAC_RUN_LOOP.swap(0, Ordering::Relaxed) as CFRunLoopRef;
        if !rl.is_null() {
            unsafe {
                CFRunLoopStop(rl);
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        use windows::Win32::UI::WindowsAndMessaging::{UnhookWindowsHookEx, PostThreadMessageW, HHOOK, WM_QUIT};
        use windows::Win32::Foundation::{WPARAM, LPARAM};
        use windows::Win32::UI::Input::KeyboardAndMouse::*;

        let handle = WIN_HOOK_HANDLE.swap(0, Ordering::Relaxed);
        if handle != 0 {
            unsafe {
                let _ = UnhookWindowsHookEx(HHOOK(handle as *mut _));
            }
        }
        let tid = WIN_HOOK_THREAD_ID.swap(0, Ordering::Relaxed);
        if tid != 0 {
            unsafe {
                let _ = PostThreadMessageW(tid, WM_QUIT, WPARAM(0), LPARAM(0));
            }
        }

        WIN_ALT_COMBO_FIRED.store(false, Ordering::Relaxed);
        WIN_CTRL_COMBO_FIRED.store(false, Ordering::Relaxed);
        WIN_SHIFT_COMBO_FIRED.store(false, Ordering::Relaxed);
        WIN_WIN_COMBO_FIRED.store(false, Ordering::Relaxed);

        // Safety cleanup: synthesize KEYUP for any modifiers that might still be marked down in the OS buffer
        unsafe {
            let modifiers = [
                VK_LMENU, VK_RMENU, VK_MENU,
                VK_LCONTROL, VK_RCONTROL, VK_CONTROL,
                VK_LSHIFT, VK_RSHIFT, VK_SHIFT,
                VK_LWIN, VK_RWIN,
            ];
            let inputs: Vec<INPUT> = modifiers
                .iter()
                .filter(|&&vk| (GetAsyncKeyState(vk.0 as i32) as u16 & 0x8000) != 0)
                .map(|&vk| INPUT {
                    r#type: INPUT_KEYBOARD,
                    Anonymous: INPUT_0 {
                        ki: KEYBDINPUT {
                            wVk: vk,
                            wScan: 0,
                            dwFlags: KEYEVENTF_KEYUP,
                            time: 0,
                            dwExtraInfo: 0,
                        },
                    },
                })
                .collect();

            if !inputs.is_empty() {
                let _ = SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
            }
        }
    }

    SWALLOWING_ACTIVE.store(false, Ordering::Relaxed);
    HOOK_INITIALIZED.store(false, Ordering::Relaxed);
    println!("🕵️ [stealth-hotkeys] Low-level hooks cleanly torn down");
}

/// Register all configured hotkeys with low-level event swallowing.
/// Returns true if OS-level event swallowing is successfully active, false if fallback is needed.
pub fn setup_stealth_hotkeys(app: &tauri::AppHandle, cfg: &crate::HotkeysConfig) -> bool {
    let mut parsed_list = Vec::new();

    let pairs = [
        (&cfg.text, HotkeyAction::SolveText),
        (&cfg.screenshot, HotkeyAction::SolveScreenshot),
        (&cfg.audio_toggle, HotkeyAction::AudioToggle),
        (&cfg.scroll_up, HotkeyAction::ScrollUp),
        (&cfg.scroll_down, HotkeyAction::ScrollDown),
        (&cfg.move_up, HotkeyAction::MoveUp),
        (&cfg.move_down, HotkeyAction::MoveDown),
        (&cfg.move_left, HotkeyAction::MoveLeft),
        (&cfg.move_right, HotkeyAction::MoveRight),
        (&cfg.toggle_visibility, HotkeyAction::ToggleVisibility),
        (&cfg.quit_app, HotkeyAction::QuitApp),
        (&cfg.capture_selection, HotkeyAction::CaptureSelection),
    ];

    for (hotkey_str, action) in pairs {
        if let Some(parsed) = parse_hotkey_string(hotkey_str, action) {
            parsed_list.push(parsed);
        }
    }

    {
        let mut guard = ACTIVE_HOTKEYS.lock().unwrap();
        *guard = parsed_list;
    }
    {
        let mut app_guard = APP_HANDLE.lock().unwrap();
        *app_guard = Some(app.clone());
    }

    // Initialize OS hook once
    if !HOOK_INITIALIZED.load(Ordering::Relaxed) {
        #[cfg(target_os = "macos")]
        {
            init_macos_event_tap();
        }
        #[cfg(target_os = "windows")]
        {
            init_windows_hook();
        }
        HOOK_INITIALIZED.store(true, Ordering::Relaxed);
    }

    SWALLOWING_ACTIVE.load(Ordering::Relaxed)
}

/// Dynamic re-check and re-initialization of stealth hotkeys.
/// Call this when the user grants accessibility permissions while the app is already running.
pub fn refresh_stealth_hotkeys(app: &tauri::AppHandle, cfg: &crate::HotkeysConfig) -> bool {
    if SWALLOWING_ACTIVE.load(Ordering::Relaxed) {
        return true;
    }

    // Reset init flag to allow a new attempt
    HOOK_INITIALIZED.store(false, Ordering::Relaxed);
    let active = setup_stealth_hotkeys(app, cfg);
    if active {
        // If low-level swallowing succeeded, unregister fallback shortcuts so they don't fire twice
        crate::unregister_all_fallback_hotkeys(app, cfg);
        println!("🕵️ [stealth-hotkeys] Dynamically activated! Fallback shortcuts unregistered.");
    }
    active
}

// ── Hotkey String Parsing ───────────────────────────────────────────────────

fn parse_hotkey_string(input: &str, action: HotkeyAction) -> Option<ParsedHotkey> {
    let parts: Vec<&str> = input.split('+').map(|s| s.trim()).filter(|s| !s.is_empty()).collect();
    if parts.is_empty() {
        return None;
    }

    let mut cmd = false;
    let mut ctrl = false;
    let mut alt = false;
    let mut shift = false;
    let mut key_str = "";

    for p in parts {
        if p.eq_ignore_ascii_case("cmd") || p.eq_ignore_ascii_case("command") || p.eq_ignore_ascii_case("super") {
            cmd = true;
        } else if p.eq_ignore_ascii_case("ctrl") || p.eq_ignore_ascii_case("control") {
            ctrl = true;
        } else if p.eq_ignore_ascii_case("alt") || p.eq_ignore_ascii_case("option") {
            alt = true;
        } else if p.eq_ignore_ascii_case("shift") {
            shift = true;
        } else if p.eq_ignore_ascii_case("cmdorctrl") {
            #[cfg(target_os = "macos")]
            { cmd = true; }
            #[cfg(not(target_os = "macos"))]
            { ctrl = true; }
        } else {
            key_str = p;
        }
    }

    if key_str.is_empty() {
        return None;
    }

    let key_code = os_keycode_from_str(key_str)?;

    Some(ParsedHotkey {
        cmd,
        ctrl,
        alt,
        shift,
        key_code,
        action,
        clashes_with_tab_switch: clashes_with_browser_or_os(cfg!(target_os = "macos"), cmd, ctrl, alt, shift, key_str),
    })
}

fn os_keycode_from_str(key: &str) -> Option<u32> {
    #[cfg(target_os = "macos")]
    {
        match key.to_uppercase().as_str() {
            "1" => Some(18),
            "2" => Some(19),
            "3" => Some(20),
            "4" => Some(21),
            "5" => Some(23),
            "6" => Some(22),
            "7" => Some(26),
            "8" => Some(28),
            "9" => Some(25),
            "0" => Some(29),
            "A" => Some(0),
            "B" => Some(11),
            "C" => Some(8),
            "D" => Some(2),
            "E" => Some(14),
            "F" => Some(3),
            "G" => Some(5),
            "H" => Some(4),
            "I" => Some(34),
            "J" => Some(38),
            "K" => Some(40),
            "L" => Some(37),
            "M" => Some(46),
            "N" => Some(45),
            "O" => Some(31),
            "P" => Some(35),
            "Q" => Some(12),
            "R" => Some(15),
            "S" => Some(1),
            "T" => Some(17),
            "U" => Some(32),
            "V" => Some(9),
            "W" => Some(13),
            "X" => Some(7),
            "Y" => Some(16),
            "Z" => Some(6),
            "UP" | "ARROWUP" => Some(126),
            "DOWN" | "ARROWDOWN" => Some(125),
            "LEFT" | "ARROWLEFT" => Some(123),
            "RIGHT" | "ARROWRIGHT" => Some(124),
            "ENTER" | "RETURN" => Some(36),
            "TAB" => Some(48),
            "SPACE" => Some(49),
            "ESCAPE" | "ESC" => Some(53),
            "F1" => Some(122),
            "F2" => Some(120),
            "F3" => Some(99),
            "F4" => Some(118),
            "F5" => Some(96),
            "F6" => Some(97),
            "F7" => Some(98),
            "F8" => Some(100),
            "F9" => Some(101),
            "F10" => Some(109),
            "F11" => Some(103),
            "F12" => Some(111),
            _ => None,
        }
    }

    #[cfg(target_os = "windows")]
    {
        match key.to_uppercase().as_str() {
            "0" => Some(0x30),
            "1" => Some(0x31),
            "2" => Some(0x32),
            "3" => Some(0x33),
            "4" => Some(0x34),
            "5" => Some(0x35),
            "6" => Some(0x36),
            "7" => Some(0x37),
            "8" => Some(0x38),
            "9" => Some(0x39),
            "A" => Some(0x41),
            "B" => Some(0x42),
            "C" => Some(0x43),
            "D" => Some(0x44),
            "E" => Some(0x45),
            "F" => Some(0x46),
            "G" => Some(0x47),
            "H" => Some(0x48),
            "I" => Some(0x49),
            "J" => Some(0x4A),
            "K" => Some(0x4B),
            "L" => Some(0x4C),
            "M" => Some(0x4D),
            "N" => Some(0x4E),
            "O" => Some(0x4F),
            "P" => Some(0x50),
            "Q" => Some(0x51),
            "R" => Some(0x52),
            "S" => Some(0x53),
            "T" => Some(0x54),
            "U" => Some(0x55),
            "V" => Some(0x56),
            "W" => Some(0x57),
            "X" => Some(0x58),
            "Y" => Some(0x59),
            "Z" => Some(0x5A),
            "UP" | "ARROWUP" => Some(0x26),
            "DOWN" | "ARROWDOWN" => Some(0x28),
            "LEFT" | "ARROWLEFT" => Some(0x25),
            "RIGHT" | "ARROWRIGHT" => Some(0x27),
            "ENTER" | "RETURN" => Some(0x0D),
            "TAB" => Some(0x09),
            "SPACE" => Some(0x20),
            "ESCAPE" | "ESC" => Some(0x1B),
            "F1" => Some(0x70),
            "F2" => Some(0x71),
            "F3" => Some(0x72),
            "F4" => Some(0x73),
            "F5" => Some(0x74),
            "F6" => Some(0x75),
            "F7" => Some(0x76),
            "F8" => Some(0x77),
            "F9" => Some(0x78),
            "F10" => Some(0x79),
            "F11" => Some(0x7A),
            "F12" => Some(0x7B),
            _ => None,
        }
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = key;
        None
    }
}

// ── macOS Low-Level Event Tap Implementation ────────────────────────────────

#[cfg(target_os = "macos")]
type CGEventRef = *mut std::ffi::c_void;
#[cfg(target_os = "macos")]
type CGEventTapProxy = *mut std::ffi::c_void;
#[cfg(target_os = "macos")]
type CFMachPortRef = *mut std::ffi::c_void;
#[cfg(target_os = "macos")]
type CFRunLoopSourceRef = *mut std::ffi::c_void;
#[cfg(target_os = "macos")]
type CFRunLoopRef = *mut std::ffi::c_void;
#[cfg(target_os = "macos")]
type CFStringRef = *const std::ffi::c_void;

#[cfg(target_os = "macos")]
type CGEventTapCallBack = unsafe extern "C" fn(
    proxy: CGEventTapProxy,
    r#type: u32,
    event: CGEventRef,
    refcon: *mut std::ffi::c_void,
) -> CGEventRef;

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGEventTapCreate(
        tap: u32,
        place: u32,
        options: u32,
        eventsOfInterest: u64,
        callback: CGEventTapCallBack,
        refcon: *mut std::ffi::c_void,
    ) -> CFMachPortRef;

    fn CGEventTapEnable(tap: CFMachPortRef, enable: bool);
    fn CGEventGetFlags(event: CGEventRef) -> u64;
    fn CGEventGetIntegerValueField(event: CGEventRef, field: u32) -> i64;
}

#[cfg(target_os = "macos")]
#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFMachPortCreateRunLoopSource(
        allocator: *mut std::ffi::c_void,
        port: CFMachPortRef,
        order: isize,
    ) -> CFRunLoopSourceRef;
    fn CFRunLoopGetCurrent() -> CFRunLoopRef;
    fn CFRunLoopAddSource(rl: CFRunLoopRef, source: CFRunLoopSourceRef, mode: CFStringRef);
    fn CFRunLoopRun();
    fn CFRunLoopStop(rl: CFRunLoopRef);
    fn CFRelease(cf: *mut std::ffi::c_void);
    static kCFRunLoopCommonModes: CFStringRef;
}

#[cfg(target_os = "macos")]
unsafe extern "C" fn macos_event_tap_callback(
    _proxy: CGEventTapProxy,
    event_type: u32,
    event: CGEventRef,
    _refcon: *mut std::ffi::c_void,
) -> CGEventRef {
    // kCGEventTapDisabledByTimeout = 0xFFFFFFFE, kCGEventTapDisabledByUserInput = 0xFFFFFFFD
    if event_type == 0xFFFFFFFE || event_type == 0xFFFFFFFD {
        let tap = MAC_EVENT_TAP.load(Ordering::Relaxed) as CFMachPortRef;
        if !tap.is_null() {
            CGEventTapEnable(tap, true);
        }
        return event;
    }

    // kCGEventKeyDown = 10
    if event_type == 10 {
        let flags = CGEventGetFlags(event);
        // kCGKeyboardEventKeycode = 9
        let keycode = CGEventGetIntegerValueField(event, 9) as u32;

        // CoreGraphics Event Flags:
        // kCGEventFlagMaskCommand   = 0x00100000 (1 << 20)
        // kCGEventFlagMaskShift     = 0x00020000 (1 << 17)
        // kCGEventFlagMaskControl   = 0x00080000 (1 << 19)
        // kCGEventFlagMaskAlternate = 0x00040000 (1 << 18)
        const CG_FLAG_COMMAND: u64 = 0x00100000;
        const CG_FLAG_SHIFT: u64 = 0x00020000;
        const CG_FLAG_CONTROL: u64 = 0x00080000;
        const CG_FLAG_ALT: u64 = 0x00040000;

        // Only evaluate primary modifier masks, ignoring auxiliary state bits
        // such as AlphaShift (Caps Lock 0x00010000) or NumericPad (0x00200000)
        let has_cmd = (flags & CG_FLAG_COMMAND) != 0;
        let has_shift = (flags & CG_FLAG_SHIFT) != 0;
        let has_ctrl = (flags & CG_FLAG_CONTROL) != 0;
        let has_alt = (flags & CG_FLAG_ALT) != 0;

        let matched_action = {
            let guard = ACTIVE_HOTKEYS.lock().unwrap();
            guard.iter().find(|h| {
                h.cmd == has_cmd
                    && h.shift == has_shift
                    && h.ctrl == has_ctrl
                    && h.alt == has_alt
                    && h.key_code == keycode
            }).map(|h| (h.action, h.clashes_with_tab_switch))
        };

        if let Some((action, clashes_with_tab_switch)) = matched_action {
            let is_stealth = crate::STEALTH_ENABLED.load(Ordering::Relaxed) || action.always_swallow() || clashes_with_tab_switch;
            if is_stealth {
                println!("🕵️ [stealth-hotkey-macOS] Swallowed key event for {}", action.label());
            } else {
                println!("⌨️ [normal-hotkey-macOS] Key event triggered for {}", action.label());
            }

            // Dispatch on the MAIN thread so AppKit NSWindow calls never crash
            let dispatch = hook_should_dispatch(is_stealth, FALLBACK_SHORTCUTS_ACTIVE.load(Ordering::Relaxed));
            if !dispatch {
                // left to the fallback global shortcut
            } else if let Some(app) = APP_HANDLE.lock().unwrap().clone() {
                let app_handle = app.clone();
                let _ = app.run_on_main_thread(move || {
                    dispatch_action(&app_handle, action);
                });
            }

            if is_stealth {
                // SWALLOW THE KEY EVENT: Returning NULL deletes the event completely.
                // Chrome never sees keydown, never switches tabs, and DOM listeners never fire.
                return std::ptr::null_mut();
            }
        }
    }

    event
}

#[cfg(target_os = "macos")]
fn init_macos_event_tap() {
    unsafe {
        // kCGSessionEventTap = 1, kCGHeadInsertEventTap = 0, kCGEventTapOptionDefault = 0
        // eventsOfInterest: 1 << 10 (kCGEventKeyDown)
        let tap = CGEventTapCreate(
            1,
            0,
            0,
            1 << 10,
            macos_event_tap_callback,
            std::ptr::null_mut(),
        );

        if tap.is_null() {
            println!("⚠️ [stealth-hotkey-macOS] CGEventTapCreate returned NULL. Check Accessibility permissions in System Settings.");
            SWALLOWING_ACTIVE.store(false, Ordering::Relaxed);
            return;
        }

        MAC_EVENT_TAP.store(tap as isize, Ordering::Relaxed);
        let loop_source = CFMachPortCreateRunLoopSource(std::ptr::null_mut(), tap, 0);
        if loop_source.is_null() {
            println!("⚠️ [stealth-hotkey-macOS] CFMachPortCreateRunLoopSource failed.");
            SWALLOWING_ACTIVE.store(false, Ordering::Relaxed);
            return;
        }

        CGEventTapEnable(tap, true);
        SWALLOWING_ACTIVE.store(true, Ordering::Relaxed);
        println!("🕵️ [stealth-hotkey-macOS] ✅ Active CGEventTap installed at kCGHeadInsertEventTap. Key event swallowing ENABLED.");

        let loop_source_isize = loop_source as isize;
        std::thread::spawn(move || {
            let run_loop = CFRunLoopGetCurrent();
            MAC_RUN_LOOP.store(run_loop as isize, Ordering::Relaxed);
            CFRunLoopAddSource(run_loop, loop_source_isize as CFRunLoopSourceRef, kCFRunLoopCommonModes);
            CFRunLoopRun();
        });
    }
}

// ── Windows Low-Level Keyboard Hook Implementation ──────────────────────────

#[cfg(target_os = "windows")]
fn send_mask_key(for_win: bool) {
    use windows::Win32::UI::Input::KeyboardAndMouse::*;
    unsafe {
        // Send a neutral key-up event (VK_NONAME: 0xFC for Alt, VK_CONTROL for Win) via SendInput.
        // Sending KEYEVENTF_KEYUP:
        // 1. Informs Windows input subsystem that another key event occurred while the modifier
        //    was down, clearing Windows' internal "modifier tapped alone" state (preventing
        //    WM_SYSCOMMAND SC_KEYMENU which would focus Chrome's menu bar and fire window.blur,
        //    or opening the Windows Start menu on Win release).
        // 2. Produces NO WM_KEYDOWN / DOM keydown event, keeping assessment site listeners (and test_harness.html) clean.
        // 3. Does not leave any key stuck down.
        let vk = if for_win { VK_CONTROL } else { VK_NONAME };
        let input = INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: 0,
                    dwFlags: KEYEVENTF_KEYUP,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        let _ = SendInput(&[input], std::mem::size_of::<INPUT>() as i32);
    }
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn windows_keyboard_proc(
    code: i32,
    wparam: windows::Win32::Foundation::WPARAM,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::Win32::Foundation::LRESULT {
    use windows::Win32::Foundation::LRESULT;
    use windows::Win32::UI::WindowsAndMessaging::*;
    use windows::Win32::UI::Input::KeyboardAndMouse::*;

    if code >= 0 {
        let msg = wparam.0 as u32;
        let is_keydown = msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN;
        let is_keyup = msg == WM_KEYUP || msg == WM_SYSKEYUP;

        if is_keydown || is_keyup {
            let kbd = *(lparam.0 as *const KBDLLHOOKSTRUCT);
            let vk = kbd.vkCode;

            // Modifier keyups and keydowns are NEVER swallowed.
            // Swallowing modifier keyups causes Windows OS keyboard state to desynchronize,
            // leaving Alt/Ctrl/Shift/Win permanently stuck down and breaking normal typing
            // (e.g. Enter acts as Alt+Enter, maximizing windows).
            //
            // To prevent Chrome/Windows from activating the menu bar (or Start menu)
            // when Alt (or Win) is released after a swallowed combo, we send an artificial
            // neutral key-up (mask key) via SendInput when the combo is swallowed.
            // This informs Windows that the modifier was part of a combo without leaking
            // any keydown event to Chrome or stealing focus.
            let modifier_flag = match vk {
                v if v == VK_LMENU.0 as u32 || v == VK_RMENU.0 as u32 || v == VK_MENU.0 as u32 => Some(&WIN_ALT_COMBO_FIRED),
                v if v == VK_LCONTROL.0 as u32 || v == VK_RCONTROL.0 as u32 || v == VK_CONTROL.0 as u32 => Some(&WIN_CTRL_COMBO_FIRED),
                v if v == VK_LSHIFT.0 as u32 || v == VK_RSHIFT.0 as u32 || v == VK_SHIFT.0 as u32 => Some(&WIN_SHIFT_COMBO_FIRED),
                v if v == VK_LWIN.0 as u32 || v == VK_RWIN.0 as u32 => Some(&WIN_WIN_COMBO_FIRED),
                _ => None,
            };

            if let Some(flag) = modifier_flag {
                if is_keyup {
                    let combo_fired = flag.swap(false, Ordering::Relaxed);
                    // Secondary safety check: if Alt was part of a swallowed combo, ensure Windows
                    // clears any residual menu candidate state.
                    if combo_fired && (vk == VK_LMENU.0 as u32 || vk == VK_RMENU.0 as u32 || vk == VK_MENU.0 as u32) {
                        send_mask_key(false);
                    }
                }
                return CallNextHookEx(None, code, wparam, lparam);
            }

            if is_keydown {
                // Check modifier states via GetAsyncKeyState:
                let ctrl = (GetAsyncKeyState(VK_CONTROL.0 as i32) as u16 & 0x8000) != 0;
                let alt = (GetAsyncKeyState(VK_MENU.0 as i32) as u16 & 0x8000) != 0;
                let shift = (GetAsyncKeyState(VK_SHIFT.0 as i32) as u16 & 0x8000) != 0;
                let win = ((GetAsyncKeyState(VK_LWIN.0 as i32) as u16 & 0x8000) != 0)
                    || ((GetAsyncKeyState(VK_RWIN.0 as i32) as u16 & 0x8000) != 0);

                let matched = {
                    let guard = ACTIVE_HOTKEYS.lock().unwrap();
                    guard.iter().find(|h| {
                        h.ctrl == ctrl
                            && h.alt == alt
                            && h.shift == shift
                            && h.cmd == win
                            && h.key_code == vk
                    }).map(|h| (h.action, h.ctrl, h.alt, h.shift, h.cmd, h.clashes_with_tab_switch))
                };

                if let Some((action, h_ctrl, h_alt, h_shift, h_cmd, clashes_with_tab_switch)) = matched {
                    let is_stealth = crate::STEALTH_ENABLED.load(Ordering::Relaxed) || action.always_swallow() || clashes_with_tab_switch;
                    if is_stealth {
                        println!("🕵️ [stealth-hotkey-windows] Swallowed key event for {}", action.label());
                        if h_ctrl { WIN_CTRL_COMBO_FIRED.store(true, Ordering::Relaxed); }
                        if h_alt { WIN_ALT_COMBO_FIRED.store(true, Ordering::Relaxed); }
                        if h_shift { WIN_SHIFT_COMBO_FIRED.store(true, Ordering::Relaxed); }
                        if h_cmd { WIN_WIN_COMBO_FIRED.store(true, Ordering::Relaxed); }

                        // Mask Alt / Win key release so Windows will not activate
                        // the active window menu bar (firing window.blur) or Start Menu.
                        if h_alt {
                            send_mask_key(false);
                        } else if h_cmd {
                            send_mask_key(true);
                        }
                    } else {
                        println!("⌨️ [normal-hotkey-windows] Key event triggered for {}", action.label());
                    }

                    let dispatch = hook_should_dispatch(is_stealth, FALLBACK_SHORTCUTS_ACTIVE.load(Ordering::Relaxed));
                    if !dispatch {
                        // left to the fallback global shortcut (it receives the unswallowed key)
                    } else if let Some(app) = APP_HANDLE.lock().unwrap().clone() {
                        let app_handle = app.clone();
                        let _ = app.run_on_main_thread(move || {
                            dispatch_action(&app_handle, action);
                        });
                    }

                    if is_stealth {
                        // SWALLOW THE KEY EVENT: Returning 1 halts propagation.
                        // Windows will NOT dispatch WM_KEYDOWN to Chrome.
                        return LRESULT(1);
                    }
                }
            }
        }
    }

    CallNextHookEx(None, code, wparam, lparam)
}

#[cfg(target_os = "windows")]
fn init_windows_hook() {
    std::thread::spawn(|| {
        use windows::Win32::UI::WindowsAndMessaging::*;
        use windows::Win32::System::Threading::GetCurrentThreadId;
        unsafe {
            let tid = GetCurrentThreadId();
            WIN_HOOK_THREAD_ID.store(tid, Ordering::Relaxed);

            let hook = SetWindowsHookExW(
                WH_KEYBOARD_LL,
                Some(windows_keyboard_proc),
                None,
                0,
            );

            match hook {
                Ok(h) => {
                    WIN_HOOK_HANDLE.store(h.0 as isize, Ordering::Relaxed);
                    SWALLOWING_ACTIVE.store(true, Ordering::Relaxed);
                    println!("🕵️ [stealth-hotkey-windows] ✅ WH_KEYBOARD_LL installed. Key event swallowing ENABLED.");
                    crate::resilience::log_event("[hotkeys] WH_KEYBOARD_LL installed");
                    // Queued to the main thread: runs after setup() registered the fallbacks.
                    if let Some(app) = APP_HANDLE.lock().unwrap().clone() {
                        let h = app.clone();
                        let _ = app.run_on_main_thread(move || crate::drop_fallbacks_hook_is_active(&h));
                    }

                    let mut msg = MSG::default();
                    while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                        TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    }
                }
                Err(e) => {
                    println!("⚠️ [stealth-hotkey-windows] Failed to install WH_KEYBOARD_LL: {:?}", e);
                    crate::resilience::log_event(&format!("[hotkeys] WH_KEYBOARD_LL install failed: {:?}", e));
                    SWALLOWING_ACTIVE.store(false, Ordering::Relaxed);
                }
            }
        }
    });
}

/// Whether the OS hook/tap should run a matched action itself.
/// An unswallowed key also reaches the fallback global shortcut, which runs the action, so
/// the hook acting too would run it twice (Alt+Shift+H hid and re-showed the window).
pub fn hook_should_dispatch(swallowed: bool, fallback_active: bool) -> bool {
    swallowed || !fallback_active
}

#[cfg(test)]
mod hook_dispatch_tests {
    use super::*;

    #[test]
    fn unswallowed_key_is_left_to_the_fallback_shortcut() {
        // Stealth off + fallback registered: the global shortcut also sees the key -> hook must not act.
        assert!(!hook_should_dispatch(false, true));
        // Swallowed keys never reach the fallback -> hook acts.
        assert!(hook_should_dispatch(true, true));
        assert!(hook_should_dispatch(true, false));
        // No fallback registered -> hook is the only path.
        assert!(hook_should_dispatch(false, false));
    }
}

#[cfg(test)]
mod tab_switch_clash_tests {
    use super::*;

    #[test]
    fn mac_cmd_digit_clashes() {
        for d in ["1", "5", "9"] {
            assert!(clashes_with_browser_tab_switch(true, true, false, false, false, d), "Cmd+{d}");
        }
    }

    #[test]
    fn mac_other_combos_do_not_clash() {
        assert!(!clashes_with_browser_tab_switch(true, true, false, false, true, "1")); // Cmd+Shift+1
        assert!(!clashes_with_browser_tab_switch(true, true, false, true, false, "1")); // Cmd+Option+1
        assert!(!clashes_with_browser_tab_switch(true, false, true, false, false, "1")); // Ctrl+1 on Mac
        assert!(!clashes_with_browser_tab_switch(true, true, false, false, false, "0")); // Cmd+0 (zoom reset)
        assert!(!clashes_with_browser_tab_switch(true, true, false, false, false, "H"));
    }

    #[test]
    fn windows_ctrl_digit_clashes() {
        assert!(clashes_with_browser_tab_switch(false, false, true, false, false, "1"));
        assert!(clashes_with_browser_tab_switch(false, false, true, false, false, "9"));
    }

    #[test]
    fn windows_other_combos_do_not_clash() {
        assert!(!clashes_with_browser_tab_switch(false, false, true, false, true, "1")); // Ctrl+Shift+1
        assert!(!clashes_with_browser_tab_switch(false, true, false, false, false, "1")); // Win+1 (taskbar, not Chrome)
        assert!(!clashes_with_browser_tab_switch(false, false, false, true, false, "1")); // Alt+1
        assert!(!clashes_with_browser_tab_switch(false, false, true, false, false, "Up"));
    }

    #[test]
    fn parsed_default_hotkey_is_marked() {
        let mac = cfg!(target_os = "macos");
        let combo = if mac { "Cmd+1" } else { "Ctrl+1" };
        let h = parse_hotkey_string(combo, HotkeyAction::SolveText).expect("parses");
        assert!(h.clashes_with_tab_switch);
        // (On macOS every Cmd combo is swallowed; a combo without Cmd still passes through.)
        let other = "Ctrl+Shift+1";
        assert!(!parse_hotkey_string(other, HotkeyAction::SolveText).expect("parses").clashes_with_tab_switch);
    }
}
