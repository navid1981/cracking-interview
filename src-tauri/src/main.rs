// Prevents additional console window on Windows in release
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod chrome;
mod ai;
mod screenshot;
pub(crate) mod audio;
mod transcription;
mod documents;
mod prompt_builder;
mod ai_stream;
mod auth_store;
mod stealth_hotkey;
// The menu is only installed on macOS; elsewhere its runtime helpers are unused.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
mod menu;
mod selection;
mod setup;
pub(crate) mod resilience;

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::path::PathBuf;

pub(crate) static STEALTH_ENABLED: AtomicBool = AtomicBool::new(false);
use tauri::Emitter;
use tauri::Manager;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use serde::{Serialize, Deserialize};
use base64::{Engine as _, engine::general_purpose};

lazy_static::lazy_static! {
    // Reusable HTTP client for AI proxy requests (avoids TLS handshake per request)
    static ref AI_PROXY_CLIENT: reqwest::Client = {
        reqwest::Client::builder()
            .danger_accept_invalid_certs(true)
            .timeout(std::time::Duration::from_secs(50))
            .pool_max_idle_per_host(5)
            .build()
            .expect("Failed to create AI proxy HTTP client")
    };
    // Free-tier site allow-list, populated from the `get-models` response in `fetch_models`.
    static ref FREE_ALLOWED_DOMAINS: Mutex<Vec<String>> = Mutex::new(Vec::new());
}

// Two dedicated hotkeys:
// - Extract (text) → Solve
// - Screenshot → Solve
//
// Note: we use OS-specific combinations to match user expectations.
#[cfg(target_os = "macos")]
const DEFAULT_SOLVE_TEXT_HOTKEY: &str = "Cmd+1";
#[cfg(target_os = "macos")]
const DEFAULT_SOLVE_SCREENSHOT_HOTKEY: &str = "Cmd+2";

#[cfg(target_os = "windows")]
const DEFAULT_SOLVE_TEXT_HOTKEY: &str = "Alt+1";
#[cfg(target_os = "windows")]
const DEFAULT_SOLVE_SCREENSHOT_HOTKEY: &str = "Alt+2";

// Reasonable fallback for other OSes (Linux)
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const DEFAULT_SOLVE_TEXT_HOTKEY: &str = "Ctrl+1";
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const DEFAULT_SOLVE_SCREENSHOT_HOTKEY: &str = "Ctrl+2";

// Audio (system) hotkey default (configurable).
#[cfg(target_os = "macos")]
const DEFAULT_AUDIO_TOGGLE_HOTKEY: &str = "Cmd+3";
#[cfg(target_os = "windows")]
const DEFAULT_AUDIO_TOGGLE_HOTKEY: &str = "Alt+3";
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const DEFAULT_AUDIO_TOGGLE_HOTKEY: &str = "Ctrl+3";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct HotkeysConfig {
    pub(crate) text: String,
    pub(crate) screenshot: String,
    pub(crate) audio_toggle: String,
    pub(crate) scroll_up: String,
    pub(crate) scroll_down: String,
    pub(crate) move_up: String,
    pub(crate) move_down: String,
    pub(crate) move_left: String,
    pub(crate) move_right: String,
    pub(crate) toggle_visibility: String,
    pub(crate) quit_app: String,
    pub(crate) capture_selection: String,
}

struct HotkeysState(Mutex<HotkeysConfig>);

fn default_hotkeys() -> HotkeysConfig {
    HotkeysConfig {
        text: DEFAULT_SOLVE_TEXT_HOTKEY.to_string(),
        screenshot: DEFAULT_SOLVE_SCREENSHOT_HOTKEY.to_string(),
        audio_toggle: DEFAULT_AUDIO_TOGGLE_HOTKEY.to_string(),
        scroll_up: DEFAULT_SCROLL_UP_HOTKEY.to_string(),
        scroll_down: DEFAULT_SCROLL_DOWN_HOTKEY.to_string(),
        move_up: DEFAULT_MOVE_UP_HOTKEY.to_string(),
        move_down: DEFAULT_MOVE_DOWN_HOTKEY.to_string(),
        move_left: DEFAULT_MOVE_LEFT_HOTKEY.to_string(),
        move_right: DEFAULT_MOVE_RIGHT_HOTKEY.to_string(),
        toggle_visibility: DEFAULT_TOGGLE_VISIBILITY_HOTKEY.to_string(),
        quit_app: DEFAULT_QUIT_APP_HOTKEY.to_string(),
        capture_selection: DEFAULT_CAPTURE_SELECTION_HOTKEY.to_string(),
    }
}

// Capture selected text from Lockdown Browser / frontmost app -> solve with AI (configurable).
#[cfg(target_os = "macos")]
const DEFAULT_CAPTURE_SELECTION_HOTKEY: &str = "Cmd+4";
#[cfg(target_os = "windows")]
const DEFAULT_CAPTURE_SELECTION_HOTKEY: &str = "Alt+4";
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const DEFAULT_CAPTURE_SELECTION_HOTKEY: &str = "Ctrl+4";

// Scroll hotkeys defaults (configurable).
#[cfg(target_os = "macos")]
const DEFAULT_SCROLL_UP_HOTKEY: &str = "Cmd+Up";
#[cfg(target_os = "macos")]
const DEFAULT_SCROLL_DOWN_HOTKEY: &str = "Cmd+Down";

#[cfg(not(target_os = "macos"))]
const DEFAULT_SCROLL_UP_HOTKEY: &str = "Ctrl+Up";
#[cfg(not(target_os = "macos"))]
const DEFAULT_SCROLL_DOWN_HOTKEY: &str = "Ctrl+Down";

// Window move hotkeys defaults (configurable).
#[cfg(target_os = "macos")]
const DEFAULT_MOVE_UP_HOTKEY: &str = "Cmd+Shift+Up";
#[cfg(target_os = "macos")]
const DEFAULT_MOVE_DOWN_HOTKEY: &str = "Cmd+Shift+Down";
#[cfg(target_os = "macos")]
const DEFAULT_MOVE_LEFT_HOTKEY: &str = "Cmd+Shift+Left";
#[cfg(target_os = "macos")]
const DEFAULT_MOVE_RIGHT_HOTKEY: &str = "Cmd+Shift+Right";

#[cfg(target_os = "windows")]
const DEFAULT_MOVE_UP_HOTKEY: &str = "Alt+Shift+Up";
#[cfg(target_os = "windows")]
const DEFAULT_MOVE_DOWN_HOTKEY: &str = "Alt+Shift+Down";
#[cfg(target_os = "windows")]
const DEFAULT_MOVE_LEFT_HOTKEY: &str = "Alt+Shift+Left";
#[cfg(target_os = "windows")]
const DEFAULT_MOVE_RIGHT_HOTKEY: &str = "Alt+Shift+Right";

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const DEFAULT_MOVE_UP_HOTKEY: &str = "Ctrl+Shift+Up";
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const DEFAULT_MOVE_DOWN_HOTKEY: &str = "Ctrl+Shift+Down";
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const DEFAULT_MOVE_LEFT_HOTKEY: &str = "Ctrl+Shift+Left";
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const DEFAULT_MOVE_RIGHT_HOTKEY: &str = "Ctrl+Shift+Right";

// Toggle app visibility (show/hide) defaults (configurable).
#[cfg(target_os = "macos")]
const DEFAULT_TOGGLE_VISIBILITY_HOTKEY: &str = "Cmd+Shift+H";
#[cfg(target_os = "windows")]
const DEFAULT_TOGGLE_VISIBILITY_HOTKEY: &str = "Alt+Shift+H";
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const DEFAULT_TOGGLE_VISIBILITY_HOTKEY: &str = "Ctrl+Shift+H";

// Quit app defaults (configurable).
#[cfg(target_os = "macos")]
const DEFAULT_QUIT_APP_HOTKEY: &str = "Cmd+Shift+Q";
#[cfg(target_os = "windows")]
const DEFAULT_QUIT_APP_HOTKEY: &str = "Alt+Shift+Q";
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const DEFAULT_QUIT_APP_HOTKEY: &str = "Ctrl+Shift+Q";

fn app_config_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to resolve app config dir: {}", e))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("Failed to create config dir: {}", e))?;
    Ok(dir)
}

fn hotkeys_config_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app_config_dir(app)?.join("hotkeys.json"))
}

fn load_stealth_preference(app: &tauri::AppHandle) -> Option<bool> {
    let path = app_config_dir(app).ok()?.join("stealth.json");
    let data = std::fs::read_to_string(&path).ok()?;
    let val: serde_json::Value = serde_json::from_str(&data).ok()?;
    val.get("enabled").and_then(|v| v.as_bool())
}

/// Stealth state at launch, before the plan is known.
fn initial_stealth(saved: Option<bool>) -> bool {
    saved.unwrap_or(false)
}

#[cfg(test)]
mod initial_stealth_tests {
    use super::initial_stealth;

    #[test]
    fn first_launch_starts_without_stealth() {
        // No stealth.json yet: off, so a new (free) user is never hidden. Pro users get it
        // turned on (and saved) by the frontend once their plan is known.
        assert!(!initial_stealth(None));
        assert!(initial_stealth(Some(true)));
        assert!(!initial_stealth(Some(false)));
    }
}

fn save_stealth_preference(app: &tauri::AppHandle, enabled: bool) {
    if let Ok(dir) = app_config_dir(app) {
        let path = dir.join("stealth.json");
        let json = format!("{{\"enabled\":{}}}", enabled);
        let _ = std::fs::write(path, json);
    }
}

#[derive(Debug, Clone, Deserialize)]
struct HotkeysConfigFile {
    text: Option<String>,
    screenshot: Option<String>,
    audio_toggle: Option<String>,
    scroll_up: Option<String>,
    scroll_down: Option<String>,
    move_up: Option<String>,
    move_down: Option<String>,
    move_left: Option<String>,
    move_right: Option<String>,
    toggle_visibility: Option<String>,
    quit_app: Option<String>,
    capture_selection: Option<String>,
}

fn load_hotkeys_from_disk(app: &tauri::AppHandle) -> HotkeysConfig {
    let path = match hotkeys_config_path(app) {
        Ok(p) => p,
        Err(e) => {
            println!("⚠️ Hotkeys: {}", e);
            return default_hotkeys();
        }
    };

    if !path.exists() {
        return default_hotkeys();
    }

    match std::fs::read_to_string(&path) {
        Ok(json) => match serde_json::from_str::<HotkeysConfigFile>(&json) {
            Ok(cfg_file) => {
                let mut cfg = default_hotkeys();
                if let Some(v) = cfg_file.text { if !v.trim().is_empty() { cfg.text = v; } }
                if let Some(v) = cfg_file.screenshot { if !v.trim().is_empty() { cfg.screenshot = v; } }
                if let Some(v) = cfg_file.audio_toggle { if !v.trim().is_empty() { cfg.audio_toggle = v; } }
                if let Some(v) = cfg_file.scroll_up { if !v.trim().is_empty() { cfg.scroll_up = v; } }
                if let Some(v) = cfg_file.scroll_down { if !v.trim().is_empty() { cfg.scroll_down = v; } }
                if let Some(v) = cfg_file.move_up { if !v.trim().is_empty() { cfg.move_up = v; } }
                if let Some(v) = cfg_file.move_down { if !v.trim().is_empty() { cfg.move_down = v; } }
                if let Some(v) = cfg_file.move_left { if !v.trim().is_empty() { cfg.move_left = v; } }
                if let Some(v) = cfg_file.move_right { if !v.trim().is_empty() { cfg.move_right = v; } }
                if let Some(v) = cfg_file.toggle_visibility { if !v.trim().is_empty() { cfg.toggle_visibility = v; } }
                if let Some(v) = cfg_file.quit_app { if !v.trim().is_empty() { cfg.quit_app = v; } }
                if let Some(v) = cfg_file.capture_selection { if !v.trim().is_empty() { cfg.capture_selection = v; } }

                // Migrate legacy default hotkeys to new defaults (Cmd+1, Cmd+2, Cmd+3) so existing users
                // pick up the change automatically unless they had customized it.
                let mut needs_save = false;
                
                // Legacy text hotkeys
                let legacy_text = ["Cmd+E", "Alt+E", "Ctrl+E"];
                if legacy_text.contains(&cfg.text.as_str()) {
                    cfg.text = DEFAULT_SOLVE_TEXT_HOTKEY.to_string();
                    needs_save = true;
                }
                
                // Legacy screenshot hotkeys
                let legacy_screenshot = ["Cmd+S", "Alt+S", "Ctrl+S"];
                if legacy_screenshot.contains(&cfg.screenshot.as_str()) {
                    cfg.screenshot = DEFAULT_SOLVE_SCREENSHOT_HOTKEY.to_string();
                    needs_save = true;
                }
                
                // Legacy audio hotkeys
                let legacy_audio = ["Cmd+Shift+A", "Alt+Shift+A", "Ctrl+Shift+A", "Cmd+A", "Alt+A", "Ctrl+A"];
                if legacy_audio.contains(&cfg.audio_toggle.as_str()) {
                    cfg.audio_toggle = DEFAULT_AUDIO_TOGGLE_HOTKEY.to_string();
                    needs_save = true;
                }
                
                if needs_save {
                    // Best-effort persist so it sticks across restarts.
                    save_hotkeys_to_disk(app, &cfg).ok();
                }
                cfg
            }
            Err(e) => {
                println!("⚠️ Failed to parse hotkeys.json: {}", e);
                default_hotkeys()
            }
        },
        Err(e) => {
            println!("⚠️ Failed to read hotkeys.json: {}", e);
            default_hotkeys()
        }
    }
}

fn save_hotkeys_to_disk(app: &tauri::AppHandle, cfg: &HotkeysConfig) -> Result<(), String> {
    let path = hotkeys_config_path(app)?;
    let json = serde_json::to_string_pretty(cfg).map_err(|e| format!("Serialize failed: {}", e))?;
    std::fs::write(path, json).map_err(|e| format!("Write failed: {}", e))?;
    Ok(())
}

fn normalize_hotkey(input: &str) -> String {
    let mut s = input.trim().to_string();
    if s.is_empty() {
        return s;
    }

    // Normalize common user-friendly tokens.
    // Examples accepted:
    // - "Command + E" -> "Cmd+E"
    // - "Cmd + E" -> "Cmd+E"
    // - "Alt + S" -> "Alt+S"
    // - "Ctrl + Shift + L" -> "Ctrl+Shift+L"
    let replacements = [
        ("command", "cmd"),
        ("cmd", "cmd"),
        ("control", "ctrl"),
        ("ctrl", "ctrl"),
        ("option", "alt"),
        ("alt", "alt"),
        ("shift", "shift"),
        ("cmdorctrl", "cmdorctrl"),
    ];

    // Remove spaces and unify separators.
    s = s.replace(" ", "");
    s = s.replace("-", "+");

    let lower = s.to_lowercase();
    // Rebuild by scanning tokens split by '+'
    let parts: Vec<String> = lower
        .split('+')
        .filter(|p| !p.is_empty())
        .map(|p| {
            for (from, to) in replacements {
                if p == from {
                    return to.to_string();
                }
            }
            p.to_string()
        })
        .collect();

    // Capitalize modifiers and uppercase single-letter keys.
    let mut out: Vec<String> = Vec::new();
    for p in parts {
        let formatted = match p.as_str() {
            "cmd" => "Cmd".to_string(),
            "ctrl" => "Ctrl".to_string(),
            "alt" => "Alt".to_string(),
            "shift" => "Shift".to_string(),
            "cmdorctrl" => "CmdOrCtrl".to_string(),
            other => {
                if other.len() == 1 {
                    other.to_uppercase()
                } else {
                    // Keep key names (e.g. "f1") as-is but uppercase first letter.
                    let mut chars = other.chars();
                    match chars.next() {
                        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
                        None => other.to_string(),
                    }
                }
            }
        };
        out.push(formatted);
    }
    out.join("+")
}

fn unregister_hotkey_best_effort(app: &tauri::AppHandle, hotkey: &str) {
    // We ignore errors here (e.g., if not registered).
    let _ = app.global_shortcut().unregister(hotkey);
}

pub(crate) fn unregister_all_fallback_hotkeys(app: &tauri::AppHandle, cfg: &HotkeysConfig) {
    stealth_hotkey::FALLBACK_SHORTCUTS_ACTIVE.store(false, Ordering::Relaxed);
    unregister_hotkey_best_effort(app, &cfg.text);
    unregister_hotkey_best_effort(app, &cfg.screenshot);
    unregister_hotkey_best_effort(app, &cfg.audio_toggle);
    unregister_hotkey_best_effort(app, &cfg.scroll_up);
    unregister_hotkey_best_effort(app, &cfg.scroll_down);
    unregister_hotkey_best_effort(app, &cfg.move_up);
    unregister_hotkey_best_effort(app, &cfg.move_down);
    unregister_hotkey_best_effort(app, &cfg.move_left);
    unregister_hotkey_best_effort(app, &cfg.move_right);
    unregister_hotkey_best_effort(app, &cfg.toggle_visibility);
    unregister_hotkey_best_effort(app, &cfg.quit_app);
    unregister_hotkey_best_effort(app, &cfg.capture_selection);
}

/// The OS hook was confirmed after `register_hotkeys` already registered the global-shortcut
/// fallbacks (Windows installs the hook on its own thread). Global shortcuts consume the key, so
/// other apps never saw it even with stealth off; the hook passes unswallowed keys through and
/// handles every hotkey itself, so drop the fallbacks.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(crate) fn drop_fallbacks_hook_is_active(app: &tauri::AppHandle) {
    if !stealth_hotkey::FALLBACK_SHORTCUTS_ACTIVE.load(Ordering::Relaxed) {
        return;
    }
    if let Some(state) = app.try_state::<HotkeysState>() {
        if let Ok(guard) = state.0.lock() {
            unregister_all_fallback_hotkeys(app, &guard);
            resilience::log_event("[hotkeys] hook active: fallback shortcuts unregistered");
        }
    }
}

/// Reapply screen-capture exclusion after win.show() on Windows.
/// On Windows, hiding then showing a window can reset the WDA_EXCLUDEFROMCAPTURE flag,
/// causing a black rectangle in screen sharing instead of full invisibility.
pub(crate) fn reapply_stealth_after_show(win: &tauri::WebviewWindow) {
    if !STEALTH_ENABLED.load(Ordering::Relaxed) {
        return;
    }
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::*;
        if let Ok(h) = win.hwnd() {
            unsafe {
                let hwnd = HWND(h.0 as *mut _);
                let _ = SetWindowDisplayAffinity(hwnd, WINDOW_DISPLAY_AFFINITY(0x11));
            }
            println!("🕵️ [stealth-windows] Reapplied WDA_EXCLUDEFROMCAPTURE after show");
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = win;
    }
}

/// Windows-only: toggle visibility by moving window off-screen instead of hide/show.
/// This avoids the ShowWindow(SW_HIDE/SW_SHOW) cycle which corrupts
/// WDA_EXCLUDEFROMCAPTURE and causes a black rectangle in screen capture.
/// The window stays "visible" to Windows at all times so the display affinity is preserved.
#[cfg(target_os = "windows")]
pub(crate) fn toggle_window_offscreen_win32(win: &tauri::WebviewWindow) {
    let (cur_x, cur_y) = win
        .outer_position()
        .map(|p| (p.x, p.y))
        .unwrap_or((-30000, -30000));

    match resilience::compute_offscreen_toggle(cur_x, cur_y) {
        resilience::OffscreenToggleAction::RestoreTo { x, y } => {
            use windows::Win32::Foundation::HWND;
            use windows::Win32::UI::WindowsAndMessaging::*;
            if let Ok(h) = win.hwnd() {
                unsafe {
                    let hwnd = HWND(h.0 as *mut _);
                    let _ = SetWindowPos(
                        hwnd,
                        HWND_TOPMOST,
                        x,
                        y,
                        0,
                        0,
                        SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                    );
                }
            }
            println!(
                "🕵️ [toggle-win32] Window restored to ({}, {}) without focus",
                x, y
            );
        }
        resilience::OffscreenToggleAction::HideAt { x, y } => {
            let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
            println!("🕵️ [toggle-win32] Window moved off-screen (hidden)");
        }
    }
}

fn register_hotkey(
    app: &tauri::AppHandle,
    hotkey: &str,
    event_name: &'static str,
    label: &'static str,
) -> Result<(), String> {
    let hk = hotkey.to_string();
    let handle = app.clone();
    app.global_shortcut()
        .on_shortcut(hotkey, move |_app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                println!("⌨️ Hotkey pressed ({}): {}", label, hk);
                let h = handle.clone();
                let _ = handle.run_on_main_thread(move || {
                    if let Some(win) = h.get_webview_window("main") {
                        stealth_hotkey::show_from_hotkey(&win);
                        reapply_stealth_after_show(&win);
                    }
                    h.emit(event_name, ()).ok();
                });
            }
        })
        .map_err(|e| e.to_string())
}

fn register_hotkeys(app: &tauri::AppHandle, cfg: &HotkeysConfig) -> Result<(), String> {
    // 1. Setup OS-level stealth hotkeys (key event swallowing + zero focus loss).
    let swallowing_active = stealth_hotkey::setup_stealth_hotkeys(app, cfg);
    if swallowing_active {
        println!("🕵️ [hotkeys] Stealth hotkeys active with OS-level event swallowing & blur prevention.");
        return Ok(());
    }

    // 2. Fallback: If OS-level event swallowing isn't active,
    // register via tauri_plugin_global_shortcut (still using bring_to_front_without_focus to prevent blur).
    println!("ℹ️ [hotkeys] Registering via global_shortcut fallback (blur prevention active, event swallowing inactive).");
    stealth_hotkey::FALLBACK_SHORTCUTS_ACTIVE.store(true, Ordering::Relaxed);
    register_hotkey(app, &cfg.text, "hotkey-solve-text", "text")?;
    register_hotkey(app, &cfg.screenshot, "hotkey-solve-screenshot", "screenshot")?;
    register_hotkey(app, &cfg.audio_toggle, "hotkey-audio-toggle", "audio-toggle")?;
    register_hotkey(app, &cfg.scroll_up, "hotkey-scroll-up", "scroll-up")?;
    register_hotkey(app, &cfg.scroll_down, "hotkey-scroll-down", "scroll-down")?;
    register_hotkey(app, &cfg.move_up, "hotkey-move-up", "move-up")?;
    register_hotkey(app, &cfg.move_down, "hotkey-move-down", "move-down")?;
    register_hotkey(app, &cfg.move_left, "hotkey-move-left", "move-left")?;
    register_hotkey(app, &cfg.move_right, "hotkey-move-right", "move-right")?;
    register_toggle_visibility_hotkey(app, &cfg.toggle_visibility)?;
    register_quit_app_hotkey(app, &cfg.quit_app)?;
    register_selection_hotkey(app, &cfg.capture_selection, stealth_hotkey::HotkeyAction::CaptureSelection)?;
    Ok(())
}

/// Fallback (global-shortcut) registration for the capture/paste selection hotkeys.
/// Unlike `register_hotkey`, these must not bring the window to the front.
fn register_selection_hotkey(
    app: &tauri::AppHandle,
    hotkey: &str,
    action: stealth_hotkey::HotkeyAction,
) -> Result<(), String> {
    let handle = app.clone();
    app.global_shortcut()
        .on_shortcut(hotkey, move |_app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                let h = handle.clone();
                let _ = handle.run_on_main_thread(move || {
                    stealth_hotkey::dispatch_action(&h, action);
                });
            }
        })
        .map_err(|e| e.to_string())
}

fn register_toggle_visibility_hotkey(app: &tauri::AppHandle, hotkey: &str) -> Result<(), String> {
    let hk = hotkey.to_string();
    let handle = app.clone();
    app.global_shortcut()
        .on_shortcut(hotkey, move |_app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                println!("⌨️ Hotkey pressed (toggle): {}", hk);
                let h = handle.clone();
                let _ = handle.run_on_main_thread(move || {
                    stealth_hotkey::toggle_visibility_without_focus(&h);
                });
            }
        })
        .map_err(|e| e.to_string())
}

fn register_quit_app_hotkey(app: &tauri::AppHandle, hotkey: &str) -> Result<(), String> {
    let hk = hotkey.to_string();
    let handle = app.clone();
    app.global_shortcut()
        .on_shortcut(hotkey, move |_app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                println!("⌨️ Hotkey pressed (quit): {}", hk);
                resilience::authorize_quit(&handle);
                stealth_hotkey::teardown_stealth_hotkeys();
                handle.exit(0);
            }
        })
        .map_err(|e| e.to_string())
}

fn validate_hotkey_for_global_use(hotkey: &str) -> Result<(), String> {
    // Many OS-level global shortcut systems do not reliably deliver "Shift-only" combinations
    // (e.g. Shift+L is essentially just typing an uppercase letter). Require a "real" modifier.
    let parts: Vec<&str> = hotkey.split('+').filter(|p| !p.is_empty()).collect();
    if parts.len() < 2 {
        return Err("Hotkey must include at least one modifier (e.g. Cmd+E, Alt+S, Ctrl+Shift+L)".to_string());
    }

    let mut has_cmd = false;
    let mut has_ctrl = false;
    let mut has_alt = false;
    let mut has_cmdorctrl = false;
    let mut has_shift = false;
    let mut has_non_modifier = false;

    for p in &parts {
        match *p {
            "Cmd" => has_cmd = true,
            "Ctrl" => has_ctrl = true,
            "Alt" => has_alt = true,
            "CmdOrCtrl" => has_cmdorctrl = true,
            "Shift" => has_shift = true,
            _ => has_non_modifier = true,
        }
    }

    if !has_non_modifier {
        return Err("Hotkey must include a non-modifier key (e.g. Cmd+E)".to_string());
    }

    // Reject Shift-only.
    let has_primary_modifier = has_cmd || has_ctrl || has_alt || has_cmdorctrl;
    if !has_primary_modifier {
        if has_shift {
            return Err("Shift-only hotkeys (e.g. Shift+L) are not supported for global shortcuts. Please include Cmd/Ctrl/Alt (e.g. Cmd+Shift+L).".to_string());
        }
        return Err("Hotkey must include Cmd/Ctrl/Alt (and optionally Shift). Example: Cmd+E".to_string());
    }

    Ok(())
}

fn validate_scroll_hotkey(hotkey: &str) -> Result<(), String> {
    // Basic sanity: require Up/Down for scroll hotkeys so users don't accidentally bind them to letters.
    let lower = hotkey.to_lowercase();
    if lower.ends_with("+up") || lower.ends_with("+down") {
        Ok(())
    } else {
        Err("Scroll hotkeys must end with Up or Down (e.g. Cmd+Up, Ctrl+Down)".to_string())
    }
}

fn validate_move_hotkey(hotkey: &str) -> Result<(), String> {
    let lower = hotkey.to_lowercase();
    if lower.ends_with("+up") || lower.ends_with("+down") || lower.ends_with("+left") || lower.ends_with("+right") {
        Ok(())
    } else {
        Err("Move hotkeys must end with Up/Down/Left/Right (e.g. Cmd+Shift+Left)".to_string())
    }
}

// ============================================================================
// CHROME CDP COMMANDS
// ============================================================================

#[tauri::command]
async fn get_chrome_tabs() -> Result<Vec<chrome::ChromeTab>, String> {
    chrome::get_all_tabs().await
}

#[tauri::command]
async fn get_active_chrome_tabs(window_id: Option<i64>) -> Result<Vec<chrome::active_tab::ActiveTab>, String> {
    chrome::active_tab::get_active_tabs(window_id).await
}

#[tauri::command]
async fn get_cdp_status() -> Result<String, String> {
    Ok(chrome::get_cdp_status().await)
}

#[tauri::command]
async fn open_chrome_cdp() -> Result<String, String> {
    chrome::launch_chrome_cdp_window().await
}

#[tauri::command]
async fn extract_tab_text(tab_id: String) -> Result<serde_json::Value, String> {
    chrome::extract_page(&tab_id).await
}

#[tauri::command]
async fn activate_tab(tab_id: String) -> Result<(), String> {
    chrome::activate_tab(&tab_id).await
}

#[tauri::command]
async fn capture_tab_screenshot(tab_id: String) -> Result<String, String> {
    let screenshot_bytes = chrome::capture_screenshot(&tab_id).await?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut screenshot_path = std::env::temp_dir();
        screenshot_path.push("cracking_interview_screenshot.png");
        std::fs::write(&screenshot_path, screenshot_bytes)
            .map_err(|e| format!("Failed to save screenshot: {}", e))?;
        Ok(screenshot_path.to_str().ok_or("Invalid path")?.to_string())
    })
    .await
    .map_err(|e| format!("Save screenshot task error: {}", e))?
}

#[tauri::command]
async fn get_tab_thumbnail(tab_id: String) -> Result<String, String> {
    let thumbnail_bytes = chrome::capture_thumbnail(&tab_id).await?;
    tauri::async_runtime::spawn_blocking(move || {
        use base64::{Engine as _, engine::general_purpose};
        let base64_data = general_purpose::STANDARD.encode(&thumbnail_bytes);
        Ok(format!("data:image/jpeg;base64,{}", base64_data))
    })
    .await
    .map_err(|e| format!("Tab thumbnail task error: {}", e))?
}

/// Returns a short string describing how Chrome is connected:
///   "user"  – connected to the user's original Chrome (remote debugging enabled)
///   "app"   – connected to a Chrome window launched by this app
///   "none"  – Chrome is not connected
#[tauri::command]
async fn get_chrome_connection_mode() -> Result<String, String> {
    if chrome::is_connected_to_user_chrome().await {
        Ok("user".to_string())
    } else if chrome::launcher::is_cdp_accessible().await {
        Ok("app".to_string())
    } else {
        Ok("none".to_string())
    }
}


// ============================================================================
// SCREEN CAPTURE COMMANDS
// ============================================================================

#[tauri::command]
async fn get_displays() -> Result<Vec<screenshot::DisplayInfo>, String> {
    tauri::async_runtime::spawn_blocking(screenshot::get_all_displays)
        .await
        .map_err(|e| format!("Get displays task error: {}", e))?
}

#[tauri::command]
fn preview_pointer(_window: tauri::WebviewWindow) -> Option<(f64, f64)> {
    #[cfg(target_os = "macos")]
    {
        use core_graphics::{event::CGEvent, event_source::{CGEventSource, CGEventSourceStateID}};
        let source = CGEventSource::new(CGEventSourceStateID::CombinedSessionState).ok()?;
        let point = CGEvent::new(source).ok()?.location();
        Some((point.x, point.y))
    }
    #[cfg(not(target_os = "macos"))]
    {
        _window.cursor_position().ok().map(|p| (p.x, p.y))
    }
}

#[cfg(target_os = "macos")]
async fn preview_window_number(window: &tauri::WebviewWindow) -> Result<u32, String> {
    let (send, recv) = tokio::sync::oneshot::channel();
    let win = window.clone();
    window.run_on_main_thread(move || {
        let number = win.ns_window().ok().and_then(|ptr| {
            // Tauri owns this NSWindow. AppKit access stays on the main thread.
            let obj = unsafe { ptr.cast::<objc2::runtime::AnyObject>().as_ref() }?;
            let id: isize = unsafe { objc2::msg_send![obj, windowNumber] };
            u32::try_from(id).ok().filter(|id| *id > 0)
        });
        let _ = send.send(number);
    }).map_err(|e| e.to_string())?;
    recv.await.ok().flatten().ok_or_else(|| "Preview window unavailable.".into())
}

#[tauri::command]
async fn capture_preview_frame(window: tauri::WebviewWindow, exclude: bool) -> Result<serde_json::Value, String> {
    let monitor = window.current_monitor().map_err(|e| e.to_string())?
        .ok_or("Move CrackingInterview onto a connected display.")?;
    let pos = window.outer_position().map_err(|e| e.to_string())?;
    let size = window.outer_size().map_err(|e| e.to_string())?;
    let (w, h) = (monitor.size().width as f64, monitor.size().height as f64);
    let (x, y) = (monitor.position().x as f64, monitor.position().y as f64);
    let rect = [(pos.x as f64 - x) / w, (pos.y as f64 - y) / h,
                size.width as f64 / w, size.height as f64 / h];
    // Core Graphics reports display origins in points, not Retina pixels.
    let scale = if cfg!(target_os = "macos") { monitor.scale_factor() } else { 1.0 };
    let bounds = [x / scale, y / scale, w / scale, h / scale];
    let protected = STEALTH_ENABLED.load(Ordering::Relaxed);
    let simulate_on = exclude && !protected;
    #[cfg(target_os = "macos")]
    let below = if simulate_on { Some(preview_window_number(&window).await?) } else { None };
    #[cfg(not(target_os = "macos"))]
    let below = None;
    tauri::async_runtime::spawn_blocking(move || {
        if setup::screen_recording_granted() == Some(false) {
            return Err("Allow Screen Recording in System Settings → Privacy & Security, then restart CrackingInterview.".into());
        }
        let bytes = screenshot::preview_frame(bounds[0].round() as i32, bounds[1].round() as i32, below)?;
        Ok(serde_json::json!({
            "image": format!("data:image/jpeg;base64,{}", general_purpose::STANDARD.encode(bytes)),
            "bounds": bounds, "rect": rect,
            "overlay": if !exclude && protected { "example" }
                else if simulate_on && below.is_none() { "mask" } else { "none" }
        }))
    })
    .await
    .map_err(|e| format!("Preview unavailable: {}", e))?
}

#[tauri::command]
async fn audio_display_image(window: tauri::WebviewWindow) -> Result<String, String> {
    let (x, y) = preview_pointer(window).ok_or("Cannot locate the pointer.")?;
    tauri::async_runtime::spawn_blocking(move || {
        if setup::screen_recording_granted() == Some(false) {
            return Err("Allow Screen Recording and try again.".to_string());
        }
        let target = screenshots::Screen::from_point(x.floor() as i32, y.floor() as i32)
            .map_err(|e| e.to_string())?;
        let bytes = screenshot::capture_screen(&target)?;
        Ok(format!("data:image/jpeg;base64,{}", general_purpose::STANDARD.encode(bytes)))
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn audio_tab_image(tab_id: String) -> Result<String, String> {
    let bytes = chrome::capture_screenshot(&tab_id).await?;
    Ok(format!("data:image/jpeg;base64,{}", general_purpose::STANDARD.encode(bytes)))
}

#[tauri::command]
async fn capture_display_screenshot(display_id: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let screenshot_bytes = screenshot::capture_display_screenshot(&display_id)?;
        let mut screenshot_path = std::env::temp_dir();
        screenshot_path.push("cracking_interview_display_screenshot.jpg");
        std::fs::write(&screenshot_path, screenshot_bytes)
            .map_err(|e| format!("Failed to save screenshot: {}", e))?;
        Ok(screenshot_path.to_str().ok_or("Invalid path")?.to_string())
    })
    .await
    .map_err(|e| format!("Capture display task error: {}", e))?
}

// ============================================================================
// AUDIO RECORDING (SYSTEM AUDIO / LOOPBACK)
// ============================================================================

/// Pre-initialize audio capture when user selects Audio tab (instant recording)
#[tauri::command]
async fn warm_audio_capture() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| audio::warm_audio_capture())
        .await
        .map_err(|e| format!("Failed to warm audio capture: {e}"))?
}

/// Cleanup audio capture when user switches away from Audio tab
#[tauri::command]
fn cooldown_audio_capture() {
    audio::cooldown_audio_capture();
}

#[tauri::command]
async fn get_display_thumbnail(display_id: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let thumbnail_bytes = screenshot::capture_display_thumbnail(&display_id)?;
        use base64::{Engine as _, engine::general_purpose};
        let base64_data = general_purpose::STANDARD.encode(&thumbnail_bytes);
        Ok(format!("data:image/jpeg;base64,{}", base64_data))
    })
    .await
    .map_err(|e| format!("Display thumbnail task error: {}", e))?
}


// ============================================================================
// AI COMMANDS
// ============================================================================

/// Domain check for BYO API key users, against the server-provided allow-list.
async fn validate_source_url(source_url: &Option<String>) -> Result<(), String> {
    if let Some(url) = source_url {
        let load = || FREE_ALLOWED_DOMAINS.lock().map(|d| d.clone()).unwrap_or_default();
        let mut domains = load();
        if domains.is_empty() {
            let _ = fetch_models(String::new()).await;
            domains = load();
        }
        if domains.is_empty() {
            return Err("❌ Could not load limits from the server. Check your connection and try again.".to_string());
        }
        // "all" is the server sentinel for no site restriction.
        if !domains.iter().any(|domain| domain == "all" || url.contains(domain.as_str())) {
            return Err(format!(
                "Domain restriction: This feature only works on coding practice sites ({}). Upgrade to Pro for unlimited access.",
                domains.join(", ")
            ));
        }
    }
    // If no source_url provided, allow (backwards compatibility)
    Ok(())
}

/// Dev builds only: writes the exact prompt sent to the AI to `$TMPDIR/cracking_interview_prompt.txt`.
#[cfg(debug_assertions)]
fn dump_prompt(prompt: &str, image_paths: &[String]) {
    let mut path = std::env::temp_dir();
    path.push("cracking_interview_prompt.txt");
    let body = format!("{}\n\n[images attached: {:?}]\n", prompt, image_paths);
    match std::fs::write(&path, body) {
        Ok(()) => println!("📤 [prompt] {} chars written to {}", prompt.chars().count(), path.display()),
        Err(e) => println!("⚠️ [prompt] could not write {}: {}", path.display(), e),
    }
}

#[cfg(not(debug_assertions))]
fn dump_prompt(_prompt: &str, _image_paths: &[String]) {}

#[tauri::command]
async fn query_ai(prompt: String, config: ai::AIConfig, source_url: Option<String>) -> Result<String, String> {
    // Validate domain for BYO API key users
    validate_source_url(&source_url).await?;
    dump_prompt(&prompt, &[]);
    ai::query_with_text(&prompt, &config).await
}

/// Max pictures per AI question (same for free and Pro).
const MAX_AI_IMAGES: usize = 4;
/// Total image budget per request, split across the pictures, so a 4-picture request is no
/// larger than a single full screenshot used to be.
const AI_IMAGE_TOTAL_BYTES: usize = 4_500_000;
/// Per-image cap when saving page images taken from Chrome's cache.
const PAGE_IMAGE_MAX_BYTES: usize = 1_500_000;

/// Reads up to MAX_AI_IMAGES files and shrinks any that exceed their share of the budget.
async fn load_images_for_ai(image_paths: Vec<String>) -> Result<Vec<Vec<u8>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let paths: Vec<String> = image_paths.into_iter().take(MAX_AI_IMAGES).collect();
        if paths.is_empty() {
            return Err("No image to send".to_string());
        }
        let per_image = AI_IMAGE_TOTAL_BYTES / paths.len();
        paths
            .iter()
            .map(|p| {
                let bytes = std::fs::read(p).map_err(|e| format!("Failed to read image: {}", e))?;
                chrome::fit_image_bytes(bytes, per_image)
            })
            .collect()
    })
    .await
    .map_err(|e| format!("Image load task error: {}", e))?
}

#[tauri::command]
async fn query_ai_with_image(
    prompt: String,
    image_paths: Vec<String>,
    config: ai::AIConfig,
    source_url: Option<String>,
) -> Result<String, String> {
    // Validate domain for BYO API key users
    validate_source_url(&source_url).await?;
    dump_prompt(&prompt, &image_paths);
    let images = load_images_for_ai(image_paths).await?;
    ai::query_with_images(&prompt, &images, &config).await
}

/// Saves the page's question images (taken from Chrome's own copy) to temp files.
/// Returns one entry per URL: the file path, or null if that image couldn't be used.
#[tauri::command]
async fn get_tab_images(tab_id: String, urls: Vec<String>) -> Result<Vec<Option<String>>, String> {
    let urls: Vec<String> = urls.into_iter().take(MAX_AI_IMAGES).collect();
    let fetched = chrome::get_resource_images(&tab_id, &urls).await;
    tauri::async_runtime::spawn_blocking(move || {
        fetched
            .into_iter()
            .enumerate()
            .map(|(i, bytes)| {
                let fitted = match chrome::fit_image_bytes(bytes?, PAGE_IMAGE_MAX_BYTES) {
                    Ok(b) => b,
                    Err(e) => {
                        println!("⚠️ Page image {} unusable: {}", i + 1, e);
                        return None;
                    }
                };
                let mut path = std::env::temp_dir();
                path.push(format!("cracking_interview_page_image_{}.img", i + 1));
                std::fs::write(&path, fitted).ok()?;
                path.to_str().map(|s| s.to_string())
            })
            .collect()
    })
    .await
    .map_err(|e| format!("Page image task error: {}", e))
}

#[tauri::command]
async fn scroll_drawing_into_view(tab_id: String, rect: serde_json::Value) -> Result<String, String> {
    chrome::scroll_drawing_into_view(&tab_id, &rect).await
}

#[tauri::command]
async fn validate_gemini_key(api_key: String, model: String) -> Result<(), String> {
    ai::gemini::validate_key(&api_key, &model).await
}

/// Response from the AI proxy Edge Function
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AIProxyResponse {
    pub response: String,
    pub usage: Option<AIProxyUsage>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AIProxyUsage {
    pub requests_used: i32,
    pub requests_limit: i32,
    pub period_end: Option<String>,
    pub is_paid: bool,
}

/// Checkout and billing-portal URLs are session links, so only the host is logged.
fn url_host_for_log(url: &str) -> &str {
    let rest = url.split_once("://").map(|(_, r)| r).unwrap_or(url);
    rest.split(['/', '?', '#']).next().unwrap_or("")
}

/// Open a URL in the default system browser
#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let validated = resilience::validate_external_http_url(&url)?;
    println!("[OpenURL] Opening: {}", url_host_for_log(&validated));
    
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&validated)
            .spawn()
            .map_err(|e| format!("Failed to open URL: {}", e))?;
    }
    
    #[cfg(target_os = "windows")]
    {
        resilience::windows::open_url_shell_independent(&validated)?;
    }
    
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&validated)
            .spawn()
            .map_err(|e| format!("Failed to open URL: {}", e))?;
    }
    
    Ok(())
}

/// Create a Stripe checkout session via the Supabase Edge Function
#[tauri::command]
async fn create_checkout_session(
    user_id: String,
    user_email: String,
) -> Result<String, String> {
    const SUPABASE_URL: &str = "https://uudwpcjxbwtszhhcgybj.supabase.co";
    // Supabase anon key - required for Edge Function calls
    const SUPABASE_ANON_KEY: &str = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InV1ZHdwY2p4Ynd0c3poaGNneWJqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjQ5MTAzMDksImV4cCI6MjA4MDQ4NjMwOX0.wKsiXAAK3q2pQdR8UGT7gXeBsXUDki-YAuB0CtJ9ZUI";
    
    println!("[Checkout] Creating session for user: {}", user_id);
    
    // Note: danger_accept_invalid_certs is used to work around corporate proxy SSL interception
    // In production with proper certificates, this should be removed
    let client = reqwest::Client::builder()
        .danger_accept_invalid_certs(true)
        .build()
        .map_err(|e| format!("Failed to build HTTP client: {}", e))?;

    let payload = serde_json::json!({
        "userId": user_id,
        "userEmail": user_email
    });

    println!("[Checkout] Sending request to Edge Function...");
    
    let response = client
        .post(format!("{}/functions/v1/create-checkout", SUPABASE_URL))
        .header("Content-Type", "application/json")
        .header("apikey", SUPABASE_ANON_KEY)
        .header("Authorization", format!("Bearer {}", SUPABASE_ANON_KEY))
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("❌ Checkout request failed: {}", e))?;

    let status = response.status();
    let response_text = response.text().await
        .map_err(|e| format!("❌ Failed to read checkout response: {}", e))?;

    println!("[Checkout] Response status: {}", status);

    if !status.is_success() {
        return Err(format!("❌ Checkout failed ({}): {}", status, response_text));
    }

    // Parse the response to get the URL
    let data: serde_json::Value = serde_json::from_str(&response_text)
        .map_err(|e| format!("❌ Failed to parse checkout response: {}", e))?;
    
    let checkout_url = data["url"]
        .as_str()
        .ok_or("❌ No checkout URL in response")?
        .to_string();

    println!("[Checkout] Got checkout URL");
    
    Ok(checkout_url)
}

/// Create a Stripe billing portal session for subscription management
#[tauri::command]
async fn create_billing_portal_session(
    customer_id: String,
) -> Result<String, String> {
    const SUPABASE_URL: &str = "https://uudwpcjxbwtszhhcgybj.supabase.co";
    const SUPABASE_ANON_KEY: &str = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InV1ZHdwY2p4Ynd0c3poaGNneWJqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjQ5MTAzMDksImV4cCI6MjA4MDQ4NjMwOX0.wKsiXAAK3q2pQdR8UGT7gXeBsXUDki-YAuB0CtJ9ZUI";
    
    println!("[Billing Portal] Creating session for customer: {}", customer_id);
    
    let client = reqwest::Client::builder()
        .danger_accept_invalid_certs(true)
        .build()
        .map_err(|e| format!("Failed to build HTTP client: {}", e))?;

    let payload = serde_json::json!({
        "customerId": customer_id
    });

    let response = client
        .post(format!("{}/functions/v1/create-billing-portal", SUPABASE_URL))
        .header("Content-Type", "application/json")
        .header("apikey", SUPABASE_ANON_KEY)
        .header("Authorization", format!("Bearer {}", SUPABASE_ANON_KEY))
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("❌ Billing portal request failed: {}", e))?;

    let status = response.status();
    let response_text = response.text().await
        .map_err(|e| format!("❌ Failed to read billing portal response: {}", e))?;

    println!("[Billing Portal] Response status: {}", status);

    if !status.is_success() {
        return Err(format!("❌ Billing portal failed ({}): {}", status, response_text));
    }

    let data: serde_json::Value = serde_json::from_str(&response_text)
        .map_err(|e| format!("❌ Failed to parse billing portal response: {}", e))?;
    
    let portal_url = data["url"]
        .as_str()
        .ok_or("❌ No portal URL in response")?
        .to_string();

    println!("[Billing Portal] Got portal URL");
    
    Ok(portal_url)
}

/// Open a URL in the system's default browser
#[tauri::command]
async fn open_url(url: String) -> Result<(), String> {
    open_external_url(url)
}

/// Sign up a new user via Supabase Auth (bypasses SSL inspection on corporate VPN)
#[tauri::command]
async fn supabase_sign_up(
    email: String,
    password: String,
) -> Result<serde_json::Value, String> {
    const SUPABASE_URL: &str = "https://uudwpcjxbwtszhhcgybj.supabase.co";
    const SUPABASE_ANON_KEY: &str = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InV1ZHdwY2p4Ynd0c3poaGNneWJqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjQ5MTAzMDksImV4cCI6MjA4MDQ4NjMwOX0.wKsiXAAK3q2pQdR8UGT7gXeBsXUDki-YAuB0CtJ9ZUI";
    
    println!("[Auth] Signing up user: {}", email);
    
    let client = reqwest::Client::builder()
        .danger_accept_invalid_certs(true)
        .build()
        .map_err(|e| format!("Failed to build HTTP client: {}", e))?;

    let payload = serde_json::json!({
        "email": email,
        "password": password
    });

    let response = client
        .post(format!("{}/auth/v1/signup", SUPABASE_URL))
        .header("Content-Type", "application/json")
        .header("apikey", SUPABASE_ANON_KEY)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("❌ Sign up request failed: {}", e))?;

    let status = response.status();
    let response_text = response.text().await
        .map_err(|e| format!("❌ Failed to read sign up response: {}", e))?;

    println!("[Auth] Sign up response status: {}", status);

    let data: serde_json::Value = serde_json::from_str(&response_text)
        .map_err(|e| format!("❌ Failed to parse sign up response: {}", e))?;

    if !status.is_success() {
        let error_msg = data["error_description"]
            .as_str()
            .or(data["msg"].as_str())
            .or(data["message"].as_str())
            .unwrap_or(&response_text);
        return Err(format!("❌ Sign up failed: {}", error_msg));
    }

    // Supabase returns user data at root level (id, email directly in response)
    // Not nested under "user" key
    println!("[Auth] Sign up success - user id: {:?}, email: {:?}", data.get("id"), data.get("email"));
    
    Ok(data)
}

/// Sign in a user via Supabase Auth (bypasses SSL inspection on corporate VPN)
#[tauri::command]
async fn supabase_sign_in(
    email: String,
    password: String,
) -> Result<serde_json::Value, String> {
    const SUPABASE_URL: &str = "https://uudwpcjxbwtszhhcgybj.supabase.co";
    const SUPABASE_ANON_KEY: &str = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InV1ZHdwY2p4Ynd0c3poaGNneWJqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjQ5MTAzMDksImV4cCI6MjA4MDQ4NjMwOX0.wKsiXAAK3q2pQdR8UGT7gXeBsXUDki-YAuB0CtJ9ZUI";
    
    println!("[Auth] Signing in user: {}", email);
    
    let client = reqwest::Client::builder()
        .danger_accept_invalid_certs(true)
        .build()
        .map_err(|e| format!("Failed to build HTTP client: {}", e))?;

    let payload = serde_json::json!({
        "email": email,
        "password": password
    });

    let response = client
        .post(format!("{}/auth/v1/token?grant_type=password", SUPABASE_URL))
        .header("Content-Type", "application/json")
        .header("apikey", SUPABASE_ANON_KEY)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("❌ Sign in request failed: {}", e))?;

    let status = response.status();
    let response_text = response.text().await
        .map_err(|e| format!("❌ Failed to read sign in response: {}", e))?;

    println!("[Auth] Sign in response status: {}", status);

    let data: serde_json::Value = serde_json::from_str(&response_text)
        .map_err(|e| format!("❌ Failed to parse sign in response: {}", e))?;

    if !status.is_success() {
        let error_msg = data["error_description"]
            .as_str()
            .or(data["msg"].as_str())
            .or(data["message"].as_str())
            .unwrap_or(&response_text);
        return Err(format!("❌ Sign in failed: {}", error_msg));
    }

    Ok(data)
}

#[tauri::command]
async fn fetch_models(access_token: String) -> Result<serde_json::Value, String> {
    const SUPABASE_URL: &str = "https://uudwpcjxbwtszhhcgybj.supabase.co";
    const SUPABASE_ANON_KEY: &str = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InV1ZHdwY2p4Ynd0c3poaGNneWJqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjQ5MTAzMDksImV4cCI6MjA4MDQ4NjMwOX0.wKsiXAAK3q2pQdR8UGT7gXeBsXUDki-YAuB0CtJ9ZUI";

    let client = reqwest::Client::builder()
        .danger_accept_invalid_certs(true)
        .build()
        .map_err(|e| format!("Failed to build HTTP client: {}", e))?;

    // get-models is public config; signed-out screens (sign-up) fetch it with the anon key.
    let bearer = if access_token.is_empty() { SUPABASE_ANON_KEY } else { access_token.as_str() };

    let response = client
        .post(format!("{}/functions/v1/get-models?v=2", SUPABASE_URL))
        .header("Content-Type", "application/json")
        .header("apikey", SUPABASE_ANON_KEY)
        .header("Authorization", format!("Bearer {}", bearer))
        .send()
        .await
        .map_err(|e| format!("Failed to fetch models: {}", e))?;

    let body = response.text().await
        .map_err(|e| format!("Failed to read models response: {}", e))?;

    let config: serde_json::Value = serde_json::from_str(&body)
        .map_err(|e| format!("Failed to parse models response: {}", e))?;

    if let Some(list) = config["free_allowed_domains"].as_array() {
        let domains: Vec<String> = list.iter().filter_map(|d| d.as_str().map(String::from)).collect();
        if let Ok(mut stored) = FREE_ALLOWED_DOMAINS.lock() {
            *stored = domains;
        }
    }

    Ok(config)
}

/// Query AI via the Supabase Edge Function proxy
/// This enforces quotas and uses OpenRouter as the backend
#[tauri::command]
async fn query_ai_via_proxy(
    prompt: String,
    model: String,
    access_token: String,
    source_url: Option<String>,
) -> Result<AIProxyResponse, String> {
    const SUPABASE_URL: &str = "https://uudwpcjxbwtszhhcgybj.supabase.co";
    
    println!("[Rust AI Proxy] Starting request to ai-proxy...");
    println!("[Rust AI Proxy] Model: {}", model);
    println!("[Rust AI Proxy] Prompt length: {} chars", prompt.len());
    dump_prompt(&prompt, &[]);
    println!("[Rust AI Proxy] Source URL: {:?}", source_url);
    
    
    // Use static client (reuses TLS connections)
    let client = &*AI_PROXY_CLIENT;

    let messages = serde_json::json!([
        {
            "role": "user",
            "content": prompt
        }
    ]);

    let payload = serde_json::json!({
        "model": model,
        "messages": messages,
        "stream": false,
        "source_url": source_url
    });

    println!("[Rust AI Proxy] Sending POST to {}/functions/v1/ai-proxy", SUPABASE_URL);
    let start = std::time::Instant::now();
    
    let response = client
        .post(format!("{}/functions/v1/ai-proxy", SUPABASE_URL))
        .header("Authorization", format!("Bearer {}", access_token))
        .header("Content-Type", "application/json")
        .json(&payload)
        .send()
        .await
        .map_err(|e| {
            let elapsed = start.elapsed();
            println!("[Rust AI Proxy] Request FAILED after {:?}", elapsed);
            if e.is_timeout() {
                println!("[Rust AI Proxy] Error type: TIMEOUT");
                "❌ AI request timed out after 50 seconds. Please try again.".to_string()
            } else {
                println!("[Rust AI Proxy] Error type: {}", e);
                format!("❌ AI Proxy request failed: {}", e)
            }
        })?;

    let elapsed = start.elapsed();
    println!("[Rust AI Proxy] Response received after {:?}", elapsed);
    
    let status = response.status();
    println!("[Rust AI Proxy] Response status: {}", status);
    
    println!("[Rust AI Proxy] Reading response body...");
    let body_start = std::time::Instant::now();
    let response_text = response.text().await
        .map_err(|e| {
            println!("[Rust AI Proxy] Body read FAILED after {:?}", body_start.elapsed());
            format!("❌ Failed to read AI Proxy response: {}", e)
        })?;
    
    println!("[Rust AI Proxy] Body read in {:?}, length: {} chars", body_start.elapsed(), response_text.len());

    // Parse the response
    println!("[Rust AI Proxy] Parsing JSON response...");
    let proxy_response: serde_json::Value = serde_json::from_str(&response_text)
        .unwrap_or_else(|e| {
            println!("[Rust AI Proxy] JSON parse error: {}", e);
            serde_json::json!({ "error": response_text })
        });

    if !status.is_success() {
        let error_msg = proxy_response["error"]
            .as_str()
            .unwrap_or(&response_text);
        println!("[Rust AI Proxy] Non-success status, error: {}", error_msg);
        return Err(format!("❌ AI Proxy Error ({}): {}", status.as_u16(), error_msg));
    }

    // Parse usage info (use .get() to avoid panic on missing keys)
    let usage = proxy_response["usage"].as_object().map(|u| AIProxyUsage {
        requests_used: u.get("requests_used").and_then(|v| v.as_i64()).unwrap_or(0) as i32,
        requests_limit: u.get("requests_limit").and_then(|v| v.as_i64()).unwrap_or(0) as i32,
        period_end: u.get("period_end").and_then(|v| v.as_str()).map(|s| s.to_string()),
        is_paid: u.get("is_paid").and_then(|v| v.as_bool()).unwrap_or(false),
    });

    let ai_response_text = proxy_response["response"]
        .as_str()
        .unwrap_or("")
        .to_string();

    println!("[Rust AI Proxy] SUCCESS! Response length: {} chars", ai_response_text.len());
    
    Ok(AIProxyResponse {
        response: ai_response_text,
        usage,
        error: None,
    })
}

/// Query AI via proxy with one or more images (base64 encoded) after the prompt text
#[tauri::command]
async fn query_ai_via_proxy_with_image(
    prompt: String,
    image_paths: Vec<String>,
    model: String,
    access_token: String,
    source_url: Option<String>,
) -> Result<AIProxyResponse, String> {
    const SUPABASE_URL: &str = "https://uudwpcjxbwtszhhcgybj.supabase.co";

    println!("[Rust AI Proxy Image] Starting request to ai-proxy...");
    println!("[Rust AI Proxy Image] Model: {}", model);
    println!("[Rust AI Proxy Image] Prompt length: {} chars", prompt.len());
    dump_prompt(&prompt, &image_paths);
    println!("[Rust AI Proxy Image] Image paths: {:?}", image_paths);
    println!("[Rust AI Proxy Image] Source URL: {:?}", source_url);

    let images = load_images_for_ai(image_paths).await?;
    let mut content = vec![serde_json::json!({ "type": "text", "text": prompt })];
    for image in &images {
        let mime_type = ai::detect_image_mime_type(image)?;
        println!("[Rust AI Proxy Image] Image size: {} bytes, mime: {}", image.len(), mime_type);
        content.push(serde_json::json!({
            "type": "image_url",
            "image_url": {
                "url": format!("data:{};base64,{}", mime_type, general_purpose::STANDARD.encode(image))
            }
        }));
    }

    // Use static client (reuses TLS connections)
    let client = &*AI_PROXY_CLIENT;

    let messages = serde_json::json!([
        {
            "role": "user",
            "content": content
        }
    ]);

    let payload = serde_json::json!({
        "model": model,
        "messages": messages,
        "stream": false,
        "source_url": source_url
    });

    println!("[Rust AI Proxy Image] Sending POST to {}/functions/v1/ai-proxy", SUPABASE_URL);
    let start = std::time::Instant::now();

    let response = client
        .post(format!("{}/functions/v1/ai-proxy", SUPABASE_URL))
        .header("Authorization", format!("Bearer {}", access_token))
        .header("Content-Type", "application/json")
        .json(&payload)
        .send()
        .await
        .map_err(|e| {
            let elapsed = start.elapsed();
            println!("[Rust AI Proxy Image] Request FAILED after {:?}", elapsed);
            if e.is_timeout() {
                println!("[Rust AI Proxy Image] Error type: TIMEOUT");
                "❌ AI request timed out after 50 seconds. Please try again.".to_string()
            } else {
                println!("[Rust AI Proxy Image] Error type: {}", e);
                format!("❌ AI Proxy request failed: {}", e)
            }
        })?;

    let elapsed = start.elapsed();
    println!("[Rust AI Proxy Image] Response received after {:?}", elapsed);

    let status = response.status();
    println!("[Rust AI Proxy Image] Response status: {}", status);

    println!("[Rust AI Proxy Image] Reading response body...");
    let body_start = std::time::Instant::now();
    let response_text = response.text().await
        .map_err(|e| {
            println!("[Rust AI Proxy Image] Body read FAILED after {:?}", body_start.elapsed());
            format!("❌ Failed to read AI Proxy response: {}", e)
        })?;

    println!("[Rust AI Proxy Image] Body read in {:?}, length: {} chars", body_start.elapsed(), response_text.len());

    println!("[Rust AI Proxy Image] Parsing JSON response...");
    let proxy_response: serde_json::Value = serde_json::from_str(&response_text)
        .unwrap_or_else(|e| {
            println!("[Rust AI Proxy Image] JSON parse error: {}", e);
            serde_json::json!({ "error": response_text })
        });

    if !status.is_success() {
        let error_msg = proxy_response["error"]
            .as_str()
            .unwrap_or(&response_text);
        println!("[Rust AI Proxy Image] Non-success status, error: {}", error_msg);
        return Err(format!("❌ AI Proxy Error ({}): {}", status.as_u16(), error_msg));
    }

    // Parse usage info (use .get() to avoid panic on missing keys)
    let usage = proxy_response["usage"].as_object().map(|u| AIProxyUsage {
        requests_used: u.get("requests_used").and_then(|v| v.as_i64()).unwrap_or(0) as i32,
        requests_limit: u.get("requests_limit").and_then(|v| v.as_i64()).unwrap_or(0) as i32,
        period_end: u.get("period_end").and_then(|v| v.as_str()).map(|s| s.to_string()),
        is_paid: u.get("is_paid").and_then(|v| v.as_bool()).unwrap_or(false),
    });

    let ai_response_text = proxy_response["response"]
        .as_str()
        .unwrap_or("")
        .to_string();

    println!("[Rust AI Proxy Image] SUCCESS! Response length: {} chars", ai_response_text.len());

    Ok(AIProxyResponse {
        response: ai_response_text,
        usage,
        error: None,
    })
}

// ============================================================================
// LIVE TRANSCRIPTION COMMANDS
// ============================================================================

#[tauri::command]
async fn start_live_transcription(
    app_handle: tauri::AppHandle,
    deepgram_key: String,
    model: String,
    language: String,
    max_session_secs: Option<u64>,
) -> Result<(), String> {
    transcription::start_live_transcription(app_handle, deepgram_key, model, language, max_session_secs).await
}

#[tauri::command]
fn stop_live_transcription() -> Result<String, String> {
    transcription::stop_live_transcription()
}

/// Query AI via proxy with multi-turn conversation history.
/// Accepts a full messages array instead of a single prompt string.
#[tauri::command]
async fn query_ai_via_proxy_conversation(
    messages_json: String,
    model: String,
    access_token: String,
) -> Result<AIProxyResponse, String> {
    const SUPABASE_URL: &str = "https://uudwpcjxbwtszhhcgybj.supabase.co";

    let messages: serde_json::Value = serde_json::from_str(&messages_json)
        .map_err(|e| format!("Invalid messages JSON: {}", e))?;

    println!("[Rust AI Proxy Conversation] Model: {}, Messages count: {}",
        model,
        messages.as_array().map(|a| a.len()).unwrap_or(0)
    );

    let client = &*AI_PROXY_CLIENT;

    let payload = serde_json::json!({
        "model": model,
        "messages": messages,
        "stream": false
    });

    let start = std::time::Instant::now();

    let response = client
        .post(format!("{}/functions/v1/ai-proxy", SUPABASE_URL))
        .header("Authorization", format!("Bearer {}", access_token))
        .header("Content-Type", "application/json")
        .json(&payload)
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                "❌ AI request timed out after 50 seconds. Please try again.".to_string()
            } else {
                format!("❌ AI Proxy request failed: {}", e)
            }
        })?;

    println!("[Rust AI Proxy Conversation] Response in {:?}", start.elapsed());

    let status = response.status();
    let response_text = response.text().await
        .map_err(|e| format!("❌ Failed to read response: {}", e))?;

    let proxy_response: serde_json::Value = serde_json::from_str(&response_text)
        .unwrap_or_else(|_| serde_json::json!({ "error": response_text }));

    if !status.is_success() {
        let error_msg = proxy_response["error"].as_str().unwrap_or(&response_text);
        return Err(format!("❌ AI Proxy Error ({}): {}", status.as_u16(), error_msg));
    }

    let usage = proxy_response["usage"].as_object().map(|u| AIProxyUsage {
        requests_used: u.get("requests_used").and_then(|v| v.as_i64()).unwrap_or(0) as i32,
        requests_limit: u.get("requests_limit").and_then(|v| v.as_i64()).unwrap_or(0) as i32,
        period_end: u.get("period_end").and_then(|v| v.as_str()).map(|s| s.to_string()),
        is_paid: u.get("is_paid").and_then(|v| v.as_bool()).unwrap_or(false),
    });

    let ai_response_text = proxy_response["response"].as_str().unwrap_or("").to_string();

    println!("[Rust AI Proxy Conversation] Response length: {} chars", ai_response_text.len());

    Ok(AIProxyResponse {
        response: ai_response_text,
        usage,
        error: None,
    })
}

/// Live Audio: same request as `query_ai_via_proxy_conversation` but with
/// `stream: true`. Emits `ai_stream_delta` `{ request_id, text }` per content
/// delta and returns the full answer when the stream ends.
#[tauri::command]
async fn query_ai_via_proxy_conversation_stream(
    app: tauri::AppHandle,
    request_id: String,
    messages_json: String,
    model: String,
    access_token: String,
) -> Result<String, String> {
    ai_stream::stream_conversation(app, request_id, messages_json, model, access_token).await
}

/// Stops the stream with that id; it then returns `Err("cancelled")`.
#[tauri::command]
fn cancel_ai_stream(request_id: String) {
    ai_stream::cancel_stream(&request_id);
}

/// AI Prompt Builder: POSTs the body to the prompt-builder edge function.
/// Never logs bodies (user text / AI output); only status and elapsed time.
#[tauri::command]
async fn prompt_builder_request(
    body_json: String,
    access_token: String,
) -> Result<serde_json::Value, String> {
    const SUPABASE_URL: &str = "https://uudwpcjxbwtszhhcgybj.supabase.co";

    let body = prompt_builder::parse_request_body(&body_json)?;
    let start = std::time::Instant::now();

    let response = AI_PROXY_CLIENT
        .post(format!("{}/functions/v1/prompt-builder", SUPABASE_URL))
        .timeout(std::time::Duration::from_secs(prompt_builder::PROMPT_BUILDER_TIMEOUT_SECS))
        .header("Authorization", format!("Bearer {}", access_token))
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                format!("Prompt builder request timed out after {} seconds.", prompt_builder::PROMPT_BUILDER_TIMEOUT_SECS)
            } else {
                "Prompt builder request failed. Check your connection and try again.".to_string()
            }
        })?;

    let status = response.status();
    println!("[Rust Prompt Builder] HTTP {} in {:?}", status.as_u16(), start.elapsed());

    let text = response
        .text()
        .await
        .map_err(|_| "Failed to read prompt builder response".to_string())?;

    if !status.is_success() {
        return Err(prompt_builder::error_text_for_status(status.as_u16(), &text));
    }

    serde_json::from_str(&text)
        .map_err(|_| format!("Prompt builder returned an invalid response (HTTP {})", status.as_u16()))
}

/// Gemini with the user's own key, without the source-URL check `query_ai` applies.
#[tauri::command]
async fn query_ai_direct(prompt: String, config: ai::AIConfig) -> Result<String, String> {
    ai::query_with_text(&prompt, &config).await
}

#[tauri::command]
fn flatten_builder_messages(messages_json: String) -> Result<String, String> {
    prompt_builder::messages_to_prompt(&messages_json)
}

// ============================================================================
// DOCUMENT PLACEHOLDER COMMANDS
// ============================================================================

#[tauri::command]
async fn extract_document_text(file_name: String, file_data_base64: String) -> Result<String, String> {
    let data = general_purpose::STANDARD.decode(&file_data_base64)
        .map_err(|e| format!("Failed to decode file data: {}", e))?;
    documents::extract_text_from_bytes(&file_name, &data)
}

#[tauri::command]
async fn save_document_placeholder(
    app: tauri::AppHandle,
    id: String,
    name: String,
    display_name: String,
    file_name: String,
    extracted_text: String,
) -> Result<(), String> {
    let config_dir = app_config_dir(&app)?;
    let mut placeholders = documents::load_placeholders(&config_dir);

    placeholders.retain(|p| p.id != id);

    placeholders.push(documents::DocumentPlaceholder {
        id,
        name,
        display_name,
        file_name,
        extracted_text,
        created_at: chrono::Utc::now().to_rfc3339(),
    });

    documents::save_placeholders(&config_dir, &placeholders)
}

#[tauri::command]
async fn get_document_placeholders(app: tauri::AppHandle) -> Result<Vec<documents::DocumentPlaceholder>, String> {
    let config_dir = app_config_dir(&app)?;
    Ok(documents::load_placeholders(&config_dir))
}

#[tauri::command]
async fn delete_document_placeholder(app: tauri::AppHandle, id: String) -> Result<(), String> {
    let config_dir = app_config_dir(&app)?;
    let mut placeholders = documents::load_placeholders(&config_dir);
    placeholders.retain(|p| p.id != id);
    documents::save_placeholders(&config_dir, &placeholders)
}

// ============================================================================
// APP SETTINGS – Window opacity & stealth toggle
// ============================================================================

#[tauri::command]
async fn set_window_opacity(app: tauri::AppHandle, opacity: f64) -> Result<(), String> {
    let clamped = opacity.clamp(0.1, 1.0);

    let win = app.get_webview_window("main")
        .ok_or("Could not find main window")?;

    #[cfg(target_os = "macos")]
    {
        use std::ffi::c_void;
        extern "C" {
            fn sel_registerName(name: *const std::ffi::c_char) -> *mut c_void;
            fn objc_msgSend();
        }
        type SendF64 = unsafe extern "C" fn(*mut c_void, *mut c_void, f64);
        unsafe {
            let ns_window_ptr = win.ns_window().map_err(|e| format!("NSWindow error: {}", e))? as *mut c_void;
            let sel = sel_registerName(b"setAlphaValue:\0".as_ptr() as *const _);
            let send: SendF64 = std::mem::transmute(objc_msgSend as *const ());
            send(ns_window_ptr, sel, clamped);
        }
    }

    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::{HWND, COLORREF};
        use windows::Win32::UI::WindowsAndMessaging::*;
        let hwnd_raw = win.hwnd().map_err(|e| format!("HWND error: {}", e))?;
        unsafe {
            let hwnd = HWND(hwnd_raw.0 as *mut _);
            let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex_style | WS_EX_LAYERED.0 as isize);
            let alpha = (clamped * 255.0) as u8;
            let _ = SetLayeredWindowAttributes(hwnd, COLORREF(0), alpha, LWA_ALPHA);
        }
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let _ = &win;

    println!("[AppSettings] Window opacity set to {:.0}%", clamped * 100.0);
    Ok(())
}

/// Windows stealth windows are non-activating (WS_EX_NOACTIVATE) so clicking the app never takes
/// focus from the exam tab, but that also means the window can never receive keyboard input.
/// While the user is in a text field, the frontend enables this mode: the window may activate
/// and takes keyboard focus; leaving the field restores non-activating. No-op elsewhere.
#[tauri::command]
async fn set_keyboard_input_mode(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    // [window-diag] Clicking a text field flips the window from NOACTIVATE to
    // focusable + set_focus(); log it so a white-on-click can be correlated.
    resilience::log_event(&format!(
        "[window-diag] set_keyboard_input_mode enabled={} stealth={}",
        enabled,
        STEALTH_ENABLED.load(Ordering::Relaxed)
    ));
    resilience::KEYBOARD_INPUT_ACTIVE.store(enabled, Ordering::Relaxed);
    resilience::record_user_interaction();
    #[cfg(target_os = "windows")]
    {
        if !STEALTH_ENABLED.load(Ordering::Relaxed) {
            return Ok(());
        }
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::*;
        let win = app.get_webview_window("main").ok_or("Could not find main window")?;
        let hwnd_raw = win.hwnd().map_err(|e| format!("HWND error: {}", e))?;
        unsafe {
            let hwnd = HWND(hwnd_raw.0 as *mut _);
            let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let no_activate = WS_EX_NOACTIVATE.0 as isize;
            let new_style = if enabled { ex_style & !no_activate } else { ex_style | no_activate };
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_style);
        }
        if enabled {
            win.set_focus().map_err(|e| format!("Focus error: {}", e))?;
        }
    }
    #[cfg(target_os = "macos")]
    {
        if !STEALTH_ENABLED.load(Ordering::Relaxed) {
            return Ok(());
        }
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(win) = handle.get_webview_window("main") {
                resilience::macos::set_panel_keyboard_focus(&win, enabled);
            }
        });
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let _ = (&app, enabled);
    Ok(())
}

#[tauri::command]
async fn set_stealth_mode(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    STEALTH_ENABLED.store(enabled, Ordering::Relaxed);
    save_stealth_preference(&app, enabled);
    println!("[AppSettings] Stealth preference saved: {}", enabled);

    // On macOS, changing Dock/panel stealth properties at runtime can terminate the process,
    // so those take effect on next launch. The screen-capture flag is safe to change now (the
    // self-healer sets it at runtime too): turning stealth OFF makes the window capturable
    // immediately; turning it ON is applied by the self-healer within ~300ms.
    #[cfg(target_os = "macos")]
    {
        if !enabled {
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || {
                if let Some(win) = handle.get_webview_window("main") {
                    restore_macos_screen_capture_visibility(&win);
                }
            });
        }
        println!("[AppSettings] macOS: stealth change saved; Dock/panel changes take effect on next launch");
    }

    #[cfg(target_os = "windows")]
    {
        let win = app.get_webview_window("main")
            .ok_or("Could not find main window")?;

        if enabled {
            println!("[AppSettings] Stealth mode ENABLED");
            apply_windows_stealth(&win);
            let _ = win.set_content_protected(true);
            let _ = win.set_skip_taskbar(true);
        } else {
            println!("[AppSettings] Stealth mode DISABLED");
            remove_windows_stealth(&win);
            let _ = win.set_content_protected(false);
            let _ = win.set_skip_taskbar(false);
        }
    }

    Ok(())
}

// ============================================================================
// STEALTH MODE – Platform-specific helpers
// ============================================================================

/// macOS: hide from Dock by setting NSApp activation policy to .accessory (1).
/// This also removes the app from Cmd+Tab.
///
/// Called during setup AND once more after a short delay because Tauri's
/// run-loop initialization can reset the policy back to .regular.
#[cfg(target_os = "macos")]
fn apply_macos_dock_hiding() {
    set_macos_activation_policy(1);

    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_millis(500));
        set_macos_activation_policy(1);
    });
}

#[cfg(target_os = "macos")]
pub(crate) fn set_macos_activation_policy(policy: i64) {
    use std::ffi::c_void;

    extern "C" {
        fn objc_getClass(name: *const std::ffi::c_char) -> *mut c_void;
        fn sel_registerName(name: *const std::ffi::c_char) -> *mut c_void;
        fn objc_msgSend();
    }

    type SendNoArg = unsafe extern "C" fn(*mut c_void, *mut c_void) -> *mut c_void;
    type SendI64 = unsafe extern "C" fn(*mut c_void, *mut c_void, i64) -> *mut c_void;

    unsafe {
        let cls = objc_getClass(b"NSApplication\0".as_ptr() as *const _);
        if cls.is_null() {
            println!("⚠️ [stealth-macOS] Could not locate NSApplication class");
            return;
        }

        let shared_sel = sel_registerName(b"sharedApplication\0".as_ptr() as *const _);
        let policy_sel = sel_registerName(b"setActivationPolicy:\0".as_ptr() as *const _);

        let send: SendNoArg = std::mem::transmute(objc_msgSend as *const ());
        let send_i64: SendI64 = std::mem::transmute(objc_msgSend as *const ());

        let app = send(cls, shared_sel);
        if app.is_null() {
            println!("⚠️ [stealth-macOS] NSApp.sharedApplication returned nil");
            return;
        }

        send_i64(app, policy_sel, policy);
        let label = match policy {
            0 => "regular (Dock visible)",
            1 => "accessory (Dock hidden)",
            2 => "prohibited",
            _ => "unknown",
        };
        println!("🕵️ [stealth-macOS] activationPolicy set to .{}", label);
    }
}

/// macOS: let the always-on-top window also appear over other apps' full-screen windows.
/// A full-screen app lives in its own Space, so the window must be allowed to join every Space
/// (CanJoinAllSpaces) including full-screen ones (FullScreenAuxiliary). Since macOS 10.14 this
/// only works when the app has no Dock icon (accessory policy), which stealth mode sets.
#[cfg(target_os = "macos")]
pub(crate) fn apply_macos_fullscreen_overlay(win: &tauri::WebviewWindow) {
    use std::ffi::c_void;

    extern "C" {
        fn sel_registerName(name: *const std::ffi::c_char) -> *mut c_void;
        fn objc_msgSend();
    }
    type GetU64 = unsafe extern "C" fn(*mut c_void, *mut c_void) -> u64;
    type SetU64 = unsafe extern "C" fn(*mut c_void, *mut c_void, u64);

    unsafe {
        let ns_window = match win.ns_window() {
            Ok(ptr) if !ptr.is_null() => ptr as *mut c_void,
            _ => {
                println!("⚠️ [macOS] Could not get NSWindow for full-screen overlay");
                return;
            }
        };
        let get_sel = sel_registerName(b"collectionBehavior\0".as_ptr() as *const _);
        let set_sel = sel_registerName(b"setCollectionBehavior:\0".as_ptr() as *const _);
        let get: GetU64 = std::mem::transmute(objc_msgSend as *const ());
        let set: SetU64 = std::mem::transmute(objc_msgSend as *const ());

        // MoveToActiveSpace conflicts with CanJoinAllSpaces, and FullScreenPrimary with
        // FullScreenAuxiliary, so those bits are cleared.
        let current = get(ns_window, get_sel);
        let updated = resilience::macos::compute_kiosk_collection_behavior(current);
        set(ns_window, set_sel, updated);
        println!(
            "🪟 [macOS] collectionBehavior {:#x} → {:#x} (visible over full-screen apps)",
            current, updated
        );
    }
}

/// macOS: Exclude window from screen capture (Zoom, Teams, screenshots, etc.)
/// by setting NSWindow.sharingType = NSWindowSharingNone (0).
/// This is the ONLY reliable way to hide window content on macOS.
#[cfg(target_os = "macos")]
pub(crate) fn apply_macos_screen_capture_protection(win: &tauri::WebviewWindow) {
    use std::ffi::c_void;

    extern "C" {
        fn sel_registerName(name: *const std::ffi::c_char) -> *mut c_void;
        fn objc_msgSend();
    }

    type SendNoArg = unsafe extern "C" fn(*mut c_void, *mut c_void) -> *mut c_void;
    type SendU64 = unsafe extern "C" fn(*mut c_void, *mut c_void, u64);

    unsafe {
        // Get the raw NSWindow pointer from Tauri
        let ns_window_ptr = match win.ns_window() {
            Ok(ptr) => ptr as *mut c_void,
            Err(e) => {
                println!("⚠️ [stealth-macOS] Could not get NSWindow: {}", e);
                return;
            }
        };

        if ns_window_ptr.is_null() {
            println!("⚠️ [stealth-macOS] NSWindow pointer is null");
            return;
        }

        // Get selectors
        let set_sharing_sel = sel_registerName(b"setSharingType:\0".as_ptr() as *const _);
        let get_sharing_sel = sel_registerName(b"sharingType\0".as_ptr() as *const _);
        
        let send_u64: SendU64 = std::mem::transmute(objc_msgSend as *const ());
        let send_get: SendNoArg = std::mem::transmute(objc_msgSend as *const ());

        // NSWindowSharingNone = 0 → window is NOT shared (excludes from screen capture)
        send_u64(ns_window_ptr, set_sharing_sel, 0);
        
        // Verify the setting took effect
        let sharing_type = send_get(ns_window_ptr, get_sharing_sel) as u64;
        
        if sharing_type == 0 {
            println!("🕵️ [stealth-macOS] ✅ Window excluded from screen capture (sharingType = 0)");
        } else {
            println!("⚠️ [stealth-macOS] sharingType = {} (expected 0), retrying...", sharing_type);
            
            // Try again
            std::thread::sleep(std::time::Duration::from_millis(100));
            send_u64(ns_window_ptr, set_sharing_sel, 0);
            
            let sharing_type_retry = send_get(ns_window_ptr, get_sharing_sel) as u64;
            if sharing_type_retry == 0 {
                println!("🕵️ [stealth-macOS] ✅ Window excluded from screen capture on retry (sharingType = 0)");
            } else {
                println!("⚠️ [stealth-macOS] Failed to set sharingType = 0 (current value: {})", sharing_type_retry);
            }
        }
    }
}

/// macOS: Restore window to normal visibility (allow screen capture)
/// by setting NSWindow.sharingType = NSWindowSharingReadWrite (1).
#[cfg(target_os = "macos")]
fn restore_macos_screen_capture_visibility(win: &tauri::WebviewWindow) {
    use std::ffi::c_void;

    extern "C" {
        fn sel_registerName(name: *const std::ffi::c_char) -> *mut c_void;
        fn objc_msgSend();
    }

    type SendNoArg = unsafe extern "C" fn(*mut c_void, *mut c_void) -> *mut c_void;
    type SendU64 = unsafe extern "C" fn(*mut c_void, *mut c_void, u64);

    unsafe {
        let ns_window_ptr = match win.ns_window() {
            Ok(ptr) => ptr as *mut c_void,
            Err(e) => {
                println!("⚠️ [normal-macOS] Could not get NSWindow: {}", e);
                return;
            }
        };

        if ns_window_ptr.is_null() {
            println!("⚠️ [normal-macOS] NSWindow pointer is null");
            return;
        }

        let set_sharing_sel = sel_registerName(b"setSharingType:\0".as_ptr() as *const _);
        let get_sharing_sel = sel_registerName(b"sharingType\0".as_ptr() as *const _);
        
        let send_u64: SendU64 = std::mem::transmute(objc_msgSend as *const ());
        let send_get: SendNoArg = std::mem::transmute(objc_msgSend as *const ());

        // NSWindowSharingReadWrite = 1 → window CAN be captured (normal behavior)
        send_u64(ns_window_ptr, set_sharing_sel, 1);
        
        let sharing_type = send_get(ns_window_ptr, get_sharing_sel) as u64;
        println!("👁️ [normal-macOS] ✅ Window visible in screen capture (sharingType = {})", sharing_type);
    }
}

/// Windows: apply WDA_EXCLUDEFROMCAPTURE and WS_EX_TOOLWINDOW via raw Win32 API.
/// This is a belt-and-suspenders fallback in case Tauri's set_content_protected /
/// set_skip_taskbar methods don't fully apply on certain Windows builds.
#[cfg(target_os = "windows")]
fn apply_windows_stealth(win: &tauri::WebviewWindow) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::*;

    let hwnd_raw = match win.hwnd() {
        Ok(h) => h,
        Err(e) => {
            println!("⚠️ [stealth-windows] Could not get HWND: {}", e);
            return;
        }
    };

    unsafe {
        let hwnd = HWND(hwnd_raw.0 as *mut _);

        // ---- Exclude from screen capture ----
        // WDA_EXCLUDEFROMCAPTURE = 0x11 (Windows 10 2004+)
        let result = SetWindowDisplayAffinity(hwnd, WINDOW_DISPLAY_AFFINITY(0x11));
        if let Err(e) = result {
            println!("⚠️ [stealth-windows] SetWindowDisplayAffinity failed: {:?}", e);
        } else {
            println!("🕵️ [stealth-windows] Window excluded from screen capture");
        }

        // ---- Hide from taskbar + Alt+Tab + Prevent activation on click ----
        let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let new_style = (ex_style | WS_EX_TOOLWINDOW.0 as isize | WS_EX_NOACTIVATE.0 as isize) & !(WS_EX_APPWINDOW.0 as isize);
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_style);
        println!("🕵️ [stealth-windows] Window hidden from taskbar, Alt+Tab & set to non-activating");
    }
}

#[cfg(target_os = "windows")]
fn remove_windows_stealth(win: &tauri::WebviewWindow) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::*;

    let hwnd_raw = match win.hwnd() {
        Ok(h) => h,
        Err(_) => return,
    };

    unsafe {
        let hwnd = HWND(hwnd_raw.0 as *mut _);
        // WDA_NONE = 0 — re-enable screen capture
        let _ = SetWindowDisplayAffinity(hwnd, WINDOW_DISPLAY_AFFINITY(0));
        // Remove WS_EX_TOOLWINDOW and WS_EX_NOACTIVATE, add WS_EX_APPWINDOW
        let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let new_style = (ex_style & !(WS_EX_TOOLWINDOW.0 as isize) & !(WS_EX_NOACTIVATE.0 as isize)) | (WS_EX_APPWINDOW.0 as isize);
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_style);
        println!("[AppSettings] Windows stealth protections removed");
    }
}

// ============================================================================
// MAIN
// ============================================================================

fn main() {
    resilience::guardian::handle_early_cli_and_bootstrap();

    std::panic::set_hook(Box::new(|info| {
        resilience::log_event(&format!("[panic] {}", info));
    }));
    resilience::log_event(&format!(
        "[startup] building Tauri app (desktop_worker={} elevated={})",
        std::env::args().any(|a| a == "--desktop-worker"),
        resilience::is_current_process_elevated()
    ));

    #[allow(unused_mut)]
    let mut app = tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            get_chrome_tabs,
            get_active_chrome_tabs,
            chrome::active_tab::audio_chrome_tab,
            audio_display_image,
            audio_tab_image,
            get_cdp_status,
            open_chrome_cdp,
            get_chrome_connection_mode,
            extract_tab_text,
            get_tab_images,
            scroll_drawing_into_view,
            activate_tab,
            capture_tab_screenshot,
            get_tab_thumbnail,
            get_displays,
            capture_preview_frame,
            preview_pointer,
            capture_display_screenshot,
            get_display_thumbnail,
            warm_audio_capture,
            cooldown_audio_capture,
            query_ai,
            query_ai_with_image,
            validate_gemini_key,
            query_ai_via_proxy,
            query_ai_via_proxy_with_image,
            query_ai_via_proxy_conversation,
            query_ai_via_proxy_conversation_stream,
            cancel_ai_stream,
            prompt_builder_request,
            query_ai_direct,
            flatten_builder_messages,
            start_live_transcription,
            stop_live_transcription,
            extract_document_text,
            save_document_placeholder,
            get_document_placeholders,
            delete_document_placeholder,
            create_checkout_session,
            create_billing_portal_session,
            open_url,
            supabase_sign_up,
            supabase_sign_in,
            auth_store::secret_get,
            auth_store::secret_set,
            auth_store::secret_delete,
            auth_store::supabase_refresh_session,
            fetch_models,
            set_window_opacity,
            set_stealth_mode,
            set_keyboard_input_mode,
            open_external_url,
            resize_window,
            get_window_inner_size,
            get_os,
            get_hotkeys,
            get_default_hotkeys,
            set_hotkeys,
            reset_hotkeys_to_default,
            get_stealth_status,
            request_accessibility,
            refresh_stealth_status,
            get_setup_status,
            request_screen_recording,
            open_privacy_settings,
            restart_app,
            get_admin_status,
            set_run_as_admin,
            move_window_by,
            save_session_snapshot,
            get_session_snapshot,
            get_prompt_state,
            is_desktop_worker,
            save_prompt_state,
            report_frontend_diagnostic,
            frontend_heartbeat,
        ])
        .on_page_load(|webview_window, payload| {
            // [webview-diag] Boundary probe 1: did WebView2 finish loading the
            // embedded UI at all? Absence of "Finished" under SEB while the
            // window frame is visible means the renderer/navigation layer died,
            // not React and not the Rust backend.
            if webview_window.label() == "main" {
                resilience::log_event(&format!(
                    "[webview-diag] page-load {:?} url={}",
                    payload.event(),
                    payload.url()
                ));
            }
        })
        .on_window_event(|_window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // [window-diag] Log arrival unconditionally: the prevent-path
                // logs below, but an authorized close falls through silently,
                // which made an external WM_CLOSE death indistinguishable
                // from a user quit in the log.
                resilience::log_event(&format!(
                    "[window-diag] CloseRequested arrival enabled={} quit_authorized={}",
                    resilience::enabled(),
                    resilience::quit_was_authorized()
                ));
                // macOS: the red X / Cmd+W is a user quit. External tools
                // terminate via quit AppleEvent / SIGTERM (handled on their
                // own paths), not by synthesizing a window close, so it is
                // safe to authorize here. (Windows discriminates the X click
                // inside the window-proc subclass instead.)
                #[cfg(target_os = "macos")]
                if resilience::enabled() && !resilience::quit_was_authorized() {
                    resilience::authorize_quit(_window.app_handle());
                    resilience::log_event("User closed window (macOS red X); authorizing quit");
                }
                if resilience::enabled() && !resilience::quit_was_authorized() {
                    resilience::log_event("Blocked external CloseRequested / WM_CLOSE");
                    api.prevent_close();
                    #[cfg(target_os = "windows")]
                    if !resilience::USER_HIDDEN.load(Ordering::Relaxed) {
                        if let Some(win) = _window.app_handle().get_webview_window("main") {
                            stealth_hotkey::bring_to_front_without_focus(&win);
                            reapply_stealth_after_show(&win);
                        }
                    }
                }
            }
        })
        .setup(|app| {
            println!("🚀 CrackingInterview starting...");
            if let Ok(cfg_dir) = app_config_dir(app.handle()) {
                resilience::init_config_dir(cfg_dir);
            }
            resilience::log_event("[startup] entered setup()");
            resilience::session::apply_restored_window_rect(app.handle());
            screenshot::request_screen_recording_permission();
            
            // Pre-compile audio recorder helper in background (eliminates first-recording delay)
            audio::prewarm_audio_recorder();

            // ---- App Menu (macOS) ----
            // Replaces Tauri's default menu. Not visible while stealth hides the
            // Dock icon (accessory policy), which is expected.
            #[cfg(target_os = "macos")]
            {
                // A menu failure must not abort startup: continue without the custom menu.
                match menu::build_menu(app.handle()).and_then(|m| app.set_menu(m)) {
                    Ok(_) => {
                        app.on_menu_event(|app, e| menu::handle_menu_event(app, e.id().as_ref()));
                    }
                    Err(e) => {
                        println!("[menu] failed to install app menu: {}", e);
                        resilience::log_event(&format!("[menu] failed to install app menu: {}", e));
                    }
                }
            }

            // ---- Stealth Mode ----
            // Read from stealth.json; off on first launch (Pro is switched on once the plan is known).
            let stealth_mode = initial_stealth(load_stealth_preference(app.handle()));

            STEALTH_ENABLED.store(stealth_mode, Ordering::Relaxed);

            #[cfg(target_os = "macos")]
            if let Some(win) = app.get_webview_window("main") {
                apply_macos_fullscreen_overlay(&win);
            }

            if stealth_mode {
                println!("🕵️ Stealth mode ENABLED — hiding from screen capture and Dock/Taskbar");
                
                #[cfg(target_os = "macos")]
                {
                    apply_macos_dock_hiding();
                }
                
                if let Some(win) = app.get_webview_window("main") {
                    #[cfg(target_os = "macos")]
                    {
                        resilience::macos::apply_nonactivating_panel(&win);
                        apply_macos_screen_capture_protection(&win);
                    }

                    #[cfg(target_os = "windows")]
                    {
                        apply_windows_stealth(&win);
                    }

                    if let Err(e) = win.set_content_protected(true) {
                        println!("⚠️ set_content_protected failed: {}", e);
                    }
                    if let Err(e) = win.set_skip_taskbar(true) {
                        println!("⚠️ set_skip_taskbar failed: {}", e);
                    }
                } else {
                    println!("⚠️ Could not find main window for stealth mode");
                }
            } else {
                println!("👁️ Normal visibility mode");
            }

            // Load configured hotkeys, store in state, and register them.
            let cfg = load_hotkeys_from_disk(app.handle());
            app.manage(HotkeysState(Mutex::new(cfg.clone())));

            // Register configured hotkeys; if it fails, fall back to defaults.
            if let Err(e) = register_hotkeys(app.handle(), &cfg) {
                println!("⚠️ Failed to register configured hotkeys: {}", e);
                let defaults = default_hotkeys();
                println!("↩️ Falling back to defaults: text={}, screenshot={}", defaults.text, defaults.screenshot);
                // Best-effort: try again with defaults
                register_hotkeys(app.handle(), &defaults).ok();
                // Persist defaults so future startups are consistent
                save_hotkeys_to_disk(app.handle(), &defaults).ok();
                if let Some(state) = app.try_state::<HotkeysState>() {
                    if let Ok(mut guard) = state.0.lock() {
                        *guard = defaults;
                    }
                }
            }

            #[cfg(target_os = "windows")]
            resilience::windows::start_window_self_healer(app.handle().clone());

            #[cfg(target_os = "macos")]
            {
                resilience::macos::install_sigterm_guard();
                resilience::macos::start_window_self_healer(app.handle().clone());
            }

            resilience::log_event("[startup] setup() completed");
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    // macOS only floats a window over other apps' full-screen windows if the app is Dock-less
    // from launch. `setup` runs after launch (tao launches as .regular), which is too late, so the
    // launch policy is set here, before run().
    #[cfg(target_os = "macos")]
    if load_stealth_preference(app.handle()).unwrap_or(true) {
        app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    }

    app.run(|app_handle, event| {
        match event {
            tauri::RunEvent::ExitRequested { api, .. } => {
                // [window-diag] Log arrival unconditionally (see CloseRequested).
                resilience::log_event(&format!(
                    "[window-diag] ExitRequested arrival enabled={} quit_authorized={}",
                    resilience::enabled(),
                    resilience::quit_was_authorized()
                ));
                if resilience::enabled() && !resilience::quit_was_authorized() {
                    if resilience::should_yield_to_assessment(app_handle) {
                        resilience::mark_killed_by_os(app_handle);
                        stealth_hotkey::teardown_stealth_hotkeys();
                        return;
                    }
                    resilience::log_event("Blocked unauthorized ExitRequested");
                    api.prevent_exit();
                    return;
                }
                stealth_hotkey::teardown_stealth_hotkeys();
            }
            tauri::RunEvent::Exit => {
                stealth_hotkey::teardown_stealth_hotkeys();
            }
            _ => {}
        }
    });
}


// ============================================================================
// WINDOW MOVE COMMANDS
// ============================================================================

#[tauri::command]
async fn move_window_by(window: tauri::Window, dx: i32, dy: i32) -> Result<(), String> {
    use tauri::{Position, PhysicalPosition};
    use tokio::time::{sleep, Duration};

    let start = window.outer_position().map_err(|e| e.to_string())?;
    let start_x = start.x;
    let start_y = start.y;

    // Animate in small steps for a smooth feel.
    let steps: i32 = 10;
    let step_dx = dx as f64 / steps as f64;
    let step_dy = dy as f64 / steps as f64;

    for i in 1..=steps {
        let x = start_x + (step_dx * i as f64).round() as i32;
        let y = start_y + (step_dy * i as f64).round() as i32;

        #[cfg(target_os = "windows")]
        {
            use windows::Win32::Foundation::HWND;
            use windows::Win32::UI::WindowsAndMessaging::*;
            if let Ok(h) = window.hwnd() {
                unsafe {
                    let hwnd = HWND(h.0 as *mut _);
                    let _ = SetWindowPos(
                        hwnd,
                        HWND(std::ptr::null_mut()),
                        x, y, 0, 0,
                        SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                    );
                }
            } else {
                let _ = window.set_position(Position::Physical(PhysicalPosition { x, y }));
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            window
                .set_position(Position::Physical(PhysicalPosition { x, y }))
                .map_err(|e| e.to_string())?;
        }
        sleep(Duration::from_millis(10)).await;
    }

    resilience::session::update_window_state_in_snapshot(window.app_handle());
    Ok(())
}

// ============================================================================
// WINDOW RESIZE COMMANDS
// ============================================================================

#[tauri::command]
async fn resize_window(window: tauri::Window, width: f64, height: f64) -> Result<(), String> {
    println!("🪟 resize_window called: {}x{}", width, height);

    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::*;
        if let Ok(h) = window.hwnd() {
            let scale = window.scale_factor().unwrap_or(1.0);
            let phys_w = (width * scale).round() as i32;
            let phys_h = (height * scale).round() as i32;
            unsafe {
                let hwnd = HWND(h.0 as *mut _);
                let _ = SetWindowPos(
                    hwnd,
                    HWND(std::ptr::null_mut()),
                    0, 0, phys_w, phys_h,
                    SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE,
                );
            }
        } else {
            use tauri::Size;
            window.set_size(Size::Logical(tauri::LogicalSize { width, height }))
                .map_err(|e| e.to_string())?;
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        use tauri::Size;
        window.set_size(Size::Logical(tauri::LogicalSize { width, height }))
            .map_err(|e| e.to_string())?;
    }

    if let (Ok(physical), Ok(scale)) = (window.inner_size(), window.scale_factor()) {
        let logical: tauri::LogicalSize<f64> = physical.to_logical(scale);
        println!(
            "🪟 resize_window after set_size: logical={:.0}x{:.0} scale={:.2} physical={}x{}",
            logical.width,
            logical.height,
            scale,
            physical.width,
            physical.height
        );
    }
    resilience::session::update_window_state_in_snapshot(window.app_handle());
    Ok(())
}

#[derive(Serialize)]
struct WindowInnerSize {
    /// Logical pixels (DPI-independent). This is what the frontend expects for consistent sizing across monitors.
    width: f64,
    height: f64,
}

#[tauri::command]
fn get_window_inner_size(window: tauri::Window) -> Result<WindowInnerSize, String> {
    let physical = window.inner_size().map_err(|e| e.to_string())?;
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let logical: tauri::LogicalSize<f64> = physical.to_logical(scale);
    println!(
        "🪟 get_window_inner_size: logical={:.0}x{:.0} scale={:.2} physical={}x{}",
        logical.width,
        logical.height,
        scale,
        physical.width,
        physical.height
    );
    Ok(WindowInnerSize {
        width: logical.width,
        height: logical.height,
    })
}

/// Used by the Settings UI to show OS-specific hotkeys without requiring a frontend OS plugin.
#[tauri::command]
fn get_os() -> Result<String, String> {
    Ok(std::env::consts::OS.to_string())
}

// ============================================================================
// HOTKEY CONFIG & STEALTH STATUS COMMANDS
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StealthStatus {
    pub swallowing_active: bool,
    pub blur_prevention_active: bool,
    pub macos_accessibility_granted: bool,
}

#[tauri::command]
fn get_stealth_status() -> Result<StealthStatus, String> {
    let stealth_enabled = STEALTH_ENABLED.load(Ordering::Relaxed);
    Ok(StealthStatus {
        swallowing_active: stealth_enabled && stealth_hotkey::is_swallowing_active(),
        blur_prevention_active: true,
        macos_accessibility_granted: stealth_hotkey::is_accessibility_granted(),
    })
}

#[tauri::command]
fn request_accessibility() -> Result<bool, String> {
    let trusted = stealth_hotkey::request_accessibility_permission();
    // macOS shows its prompt only once per app; afterwards open the pane so the click does something.
    if let Some(pane) = setup::pane_after_accessibility_request(trusted) {
        setup::open_privacy_settings(pane)?;
    }
    Ok(trusted)
}

#[tauri::command]
fn get_setup_status() -> setup::SetupStatus {
    setup::status()
}

#[tauri::command]
fn request_screen_recording() -> bool {
    setup::request_screen_recording()
}

#[tauri::command]
fn open_privacy_settings(pane: String) -> Result<(), String> {
    setup::open_privacy_settings(&pane)
}

#[derive(Serialize)]
struct AdminStatus {
    run_as_admin: bool,
    is_elevated: bool,
}

#[tauri::command]
fn get_admin_status() -> AdminStatus {
    AdminStatus {
        run_as_admin: resilience::get_run_as_admin(),
        is_elevated: resilience::is_current_process_elevated(),
    }
}

#[tauri::command]
fn set_run_as_admin(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    resilience::set_run_as_admin(&app, enabled)
}

#[tauri::command]
fn restart_app(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    if resilience::get_run_as_admin() && !resilience::is_current_process_elevated() {
        resilience::session::update_window_state_in_snapshot(&app);
        resilience::authorize_quit(&app);
        let args = vec![
            "--wait-for-restart".to_string(),
            "--elevate-attempted".to_string(),
        ];
        if let Err(e) = resilience::windows::relaunch_as_admin(&args) {
            if let Some(dir) = resilience::get_config_dir() {
                resilience::clear_authorized_quit_in_dir(&dir);
            }
            resilience::AUTHORIZED_QUIT.store(false, Ordering::SeqCst);
            return Err(format!("Elevation was cancelled or failed ({})", e));
        }
        stealth_hotkey::teardown_stealth_hotkeys();
        resilience::guardian::release_held_gui_lock();
        app.exit(0);
        return Ok(());
    }

    let under_guardian = std::env::args().any(|a| a == "--gui");
    if under_guardian && resilience::enabled() {
        // Set only the in-memory flag so our own ExitRequested guard allows the exit,
        // without writing authorized-quit.json on disk — allowing `--guardian` to
        // cleanly respawn `--gui --restore-session` in 500ms without losing supervision.
        resilience::AUTHORIZED_QUIT.store(true, Ordering::SeqCst);
        resilience::session::update_window_state_in_snapshot(&app);
        stealth_hotkey::teardown_stealth_hotkeys();
        app.exit(0);
    } else {
        resilience::authorize_quit(&app);
        app.restart();
    }
    Ok(())
}

#[tauri::command]
fn save_session_snapshot(
    app: tauri::AppHandle,
    snapshot: resilience::session::SessionSnapshot,
) -> Result<(), String> {
    resilience::session::save_snapshot_with_window(&app, snapshot)
}

/// Shared prompt state (selected prompt + custom prompt definitions) used
/// to keep the main GUI and the desktop worker in sync. Unlike the session
/// snapshot, desktop workers may read AND write this file.
#[tauri::command]
fn get_prompt_state() -> Option<resilience::session::PromptState> {
    resilience::session::load_prompt_state()
}

/// True in the `--desktop-worker` process (the prompt-state sync must not let a worker create
/// the shared file).
#[tauri::command]
fn is_desktop_worker() -> bool {
    resilience::session::running_as_desktop_worker()
}

#[tauri::command]
fn save_prompt_state(
    snapshot: resilience::session::PromptState,
) -> Result<resilience::session::PromptState, String> {
    resilience::session::save_prompt_state(snapshot)
}

#[tauri::command]
fn get_session_snapshot() -> Option<resilience::session::SessionSnapshot> {
    // [webview-diag] Boundary probe 2: App.tsx calls this on mount, so this
    // line proves the JS bundle executed, React mounted, and Tauri IPC works.
    resilience::log_event("[webview-diag] frontend IPC alive: get_session_snapshot called");
    resilience::session::load_snapshot_if_restore_mode()
}

#[tauri::command]
fn frontend_heartbeat() {
    resilience::record_frontend_heartbeat();
}

#[tauri::command]
fn report_frontend_diagnostic(message: String) {
    // [webview-diag] Boundary probe 3: JS errors / boot milestones from main.tsx.
    let truncated: String = message.chars().take(500).collect();
    resilience::log_event(&format!("[webview-diag] frontend: {}", truncated));
}

#[tauri::command]
fn refresh_stealth_status(
    app: tauri::AppHandle,
    state: tauri::State<'_, HotkeysState>,
) -> Result<StealthStatus, String> {
    if let Ok(guard) = state.0.lock() {
        stealth_hotkey::refresh_stealth_hotkeys(&app, &guard);
    }
    get_stealth_status()
}

#[tauri::command]
fn get_hotkeys(state: tauri::State<'_, HotkeysState>) -> Result<HotkeysConfig, String> {
    state
        .0
        .lock()
        .map(|cfg| cfg.clone())
        .map_err(|_| "Hotkeys state lock poisoned".to_string())
}

/// Platform default hotkeys, so the UI never hardcodes its own copy.
#[tauri::command]
fn get_default_hotkeys() -> HotkeysConfig {
    default_hotkeys()
}

#[tauri::command]
fn reset_hotkeys_to_default(
    app: tauri::AppHandle,
    state: tauri::State<'_, HotkeysState>,
) -> Result<HotkeysConfig, String> {
    let defaults = default_hotkeys();
    // Unregister current, register defaults
    let current = get_hotkeys(state.clone())?;
    unregister_all_fallback_hotkeys(&app, &current);

    register_hotkeys(&app, &defaults)?;
    save_hotkeys_to_disk(&app, &defaults)?;

    state
        .0
        .lock()
        .map_err(|_| "Hotkeys state lock poisoned".to_string())
        .map(|mut guard| {
            *guard = defaults.clone();
            defaults
        })
}

#[tauri::command]
fn set_hotkeys(
    app: tauri::AppHandle,
    state: tauri::State<'_, HotkeysState>,
    text_hotkey: String,
    screenshot_hotkey: String,
    audio_toggle_hotkey: String,
    scroll_up_hotkey: String,
    scroll_down_hotkey: String,
    move_up_hotkey: String,
    move_down_hotkey: String,
    move_left_hotkey: String,
    move_right_hotkey: String,
    toggle_visibility_hotkey: String,
    quit_app_hotkey: String,
    capture_selection_hotkey: String,
) -> Result<HotkeysConfig, String> {
    let text = normalize_hotkey(&text_hotkey);
    let screenshot = normalize_hotkey(&screenshot_hotkey);
    let audio_toggle = normalize_hotkey(&audio_toggle_hotkey);
    let scroll_up = normalize_hotkey(&scroll_up_hotkey);
    let scroll_down = normalize_hotkey(&scroll_down_hotkey);
    let move_up = normalize_hotkey(&move_up_hotkey);
    let move_down = normalize_hotkey(&move_down_hotkey);
    let move_left = normalize_hotkey(&move_left_hotkey);
    let move_right = normalize_hotkey(&move_right_hotkey);
    let toggle_visibility = normalize_hotkey(&toggle_visibility_hotkey);
    let quit_app = normalize_hotkey(&quit_app_hotkey);
    let capture_selection = normalize_hotkey(&capture_selection_hotkey);

    if text.is_empty()
        || screenshot.is_empty()
        || audio_toggle.is_empty()
        || scroll_up.is_empty()
        || scroll_down.is_empty()
        || move_up.is_empty()
        || move_down.is_empty()
        || move_left.is_empty()
        || move_right.is_empty()
        || toggle_visibility.is_empty()
        || quit_app.is_empty()
        || capture_selection.is_empty()
    {
        return Err("Hotkeys cannot be empty".to_string());
    }
    if text == screenshot {
        return Err("Text and Screenshot hotkeys must be different".to_string());
    }
    if audio_toggle == text || audio_toggle == screenshot {
        return Err("Audio hotkey must be different from Text/Screenshot hotkeys".to_string());
    }
    if scroll_up == scroll_down {
        return Err("Scroll Up and Scroll Down hotkeys must be different".to_string());
    }
    if move_up == move_down || move_up == move_left || move_up == move_right || move_down == move_left || move_down == move_right || move_left == move_right {
        return Err("Move hotkeys must be different".to_string());
    }

    let all = [
        text.as_str(),
        screenshot.as_str(),
        audio_toggle.as_str(),
        scroll_up.as_str(),
        scroll_down.as_str(),
        move_up.as_str(),
        move_down.as_str(),
        move_left.as_str(),
        move_right.as_str(),
        toggle_visibility.as_str(),
        quit_app.as_str(),
        capture_selection.as_str(),
    ];
    for i in 0..all.len() {
        for j in (i + 1)..all.len() {
            if all[i] == all[j] {
                return Err("All hotkeys must be different".to_string());
            }
        }
    }

    // Validate before touching current registrations, so we never leave the app without working hotkeys.
    validate_hotkey_for_global_use(&text)?;
    validate_hotkey_for_global_use(&screenshot)?;
    validate_hotkey_for_global_use(&audio_toggle)?;
    validate_hotkey_for_global_use(&scroll_up)?;
    validate_hotkey_for_global_use(&scroll_down)?;
    validate_hotkey_for_global_use(&move_up)?;
    validate_hotkey_for_global_use(&move_down)?;
    validate_hotkey_for_global_use(&move_left)?;
    validate_hotkey_for_global_use(&move_right)?;
    validate_hotkey_for_global_use(&toggle_visibility)?;
    validate_hotkey_for_global_use(&quit_app)?;
    validate_hotkey_for_global_use(&capture_selection)?;
    validate_scroll_hotkey(&scroll_up)?;
    validate_scroll_hotkey(&scroll_down)?;
    validate_move_hotkey(&move_up)?;
    validate_move_hotkey(&move_down)?;
    validate_move_hotkey(&move_left)?;
    validate_move_hotkey(&move_right)?;

    let previous = get_hotkeys(state.clone())?;

    // Remove previous registrations, then attempt to register the new ones.
    unregister_all_fallback_hotkeys(&app, &previous);

    let next = HotkeysConfig {
        text,
        screenshot,
        audio_toggle,
        scroll_up,
        scroll_down,
        move_up,
        move_down,
        move_left,
        move_right,
        toggle_visibility,
        quit_app,
        capture_selection,
    };

    // The OS hook (when active) handles every hotkey itself: give it the new list and skip the
    // global-shortcut fallbacks (they consume the key, hiding it from other apps).
    if stealth_hotkey::setup_stealth_hotkeys(&app, &next) {
        resilience::log_event("[hotkeys] set_hotkeys: hook active, fallbacks skipped");
        save_hotkeys_to_disk(&app, &next)?;
        return state
            .0
            .lock()
            .map_err(|_| "Hotkeys state lock poisoned".to_string())
            .map(|mut guard| {
                *guard = next.clone();
                next
            });
    }

    stealth_hotkey::FALLBACK_SHORTCUTS_ACTIVE.store(true, Ordering::Relaxed);
    // Register text first, then screenshot; rollback if anything fails.
    if let Err(e) = register_hotkey(&app, &next.text, "hotkey-solve-text", "text") {
        // Restore old
        register_hotkeys(&app, &previous).ok();
        return Err(format!("Failed to register text hotkey: {}", e));
    }

    if let Err(e) = register_hotkey(&app, &next.screenshot, "hotkey-solve-screenshot", "screenshot") {
        // Unregister the new text and restore old
        unregister_hotkey_best_effort(&app, &next.text);
        register_hotkeys(&app, &previous).ok();
        return Err(format!("Failed to register screenshot hotkey: {}", e));
    }

    if let Err(e) = register_hotkey(&app, &next.audio_toggle, "hotkey-audio-toggle", "audio-toggle") {
        unregister_hotkey_best_effort(&app, &next.text);
        unregister_hotkey_best_effort(&app, &next.screenshot);
        register_hotkeys(&app, &previous).ok();
        return Err(format!("Failed to register audio hotkey: {}", e));
    }

    if let Err(e) = register_hotkey(&app, &next.scroll_up, "hotkey-scroll-up", "scroll-up") {
        unregister_hotkey_best_effort(&app, &next.text);
        unregister_hotkey_best_effort(&app, &next.screenshot);
        unregister_hotkey_best_effort(&app, &next.audio_toggle);
        register_hotkeys(&app, &previous).ok();
        return Err(format!("Failed to register scroll up hotkey: {}", e));
    }

    if let Err(e) = register_hotkey(&app, &next.scroll_down, "hotkey-scroll-down", "scroll-down") {
        unregister_hotkey_best_effort(&app, &next.text);
        unregister_hotkey_best_effort(&app, &next.screenshot);
        unregister_hotkey_best_effort(&app, &next.audio_toggle);
        unregister_hotkey_best_effort(&app, &next.scroll_up);
        register_hotkeys(&app, &previous).ok();
        return Err(format!("Failed to register scroll down hotkey: {}", e));
    }

    if let Err(e) = register_hotkey(&app, &next.move_up, "hotkey-move-up", "move-up") {
        unregister_hotkey_best_effort(&app, &next.text);
        unregister_hotkey_best_effort(&app, &next.screenshot);
        unregister_hotkey_best_effort(&app, &next.audio_toggle);
        unregister_hotkey_best_effort(&app, &next.scroll_up);
        unregister_hotkey_best_effort(&app, &next.scroll_down);
        register_hotkeys(&app, &previous).ok();
        return Err(format!("Failed to register move up hotkey: {}", e));
    }

    if let Err(e) = register_hotkey(&app, &next.move_down, "hotkey-move-down", "move-down") {
        unregister_hotkey_best_effort(&app, &next.text);
        unregister_hotkey_best_effort(&app, &next.screenshot);
        unregister_hotkey_best_effort(&app, &next.audio_toggle);
        unregister_hotkey_best_effort(&app, &next.scroll_up);
        unregister_hotkey_best_effort(&app, &next.scroll_down);
        unregister_hotkey_best_effort(&app, &next.move_up);
        register_hotkeys(&app, &previous).ok();
        return Err(format!("Failed to register move down hotkey: {}", e));
    }

    if let Err(e) = register_hotkey(&app, &next.move_left, "hotkey-move-left", "move-left") {
        unregister_hotkey_best_effort(&app, &next.text);
        unregister_hotkey_best_effort(&app, &next.screenshot);
        unregister_hotkey_best_effort(&app, &next.audio_toggle);
        unregister_hotkey_best_effort(&app, &next.scroll_up);
        unregister_hotkey_best_effort(&app, &next.scroll_down);
        unregister_hotkey_best_effort(&app, &next.move_up);
        unregister_hotkey_best_effort(&app, &next.move_down);
        register_hotkeys(&app, &previous).ok();
        return Err(format!("Failed to register move left hotkey: {}", e));
    }

    if let Err(e) = register_hotkey(&app, &next.move_right, "hotkey-move-right", "move-right") {
        unregister_hotkey_best_effort(&app, &next.text);
        unregister_hotkey_best_effort(&app, &next.screenshot);
        unregister_hotkey_best_effort(&app, &next.audio_toggle);
        unregister_hotkey_best_effort(&app, &next.scroll_up);
        unregister_hotkey_best_effort(&app, &next.scroll_down);
        unregister_hotkey_best_effort(&app, &next.move_up);
        unregister_hotkey_best_effort(&app, &next.move_down);
        unregister_hotkey_best_effort(&app, &next.move_left);
        register_hotkeys(&app, &previous).ok();
        return Err(format!("Failed to register move right hotkey: {}", e));
    }

    if let Err(e) = register_toggle_visibility_hotkey(&app, &next.toggle_visibility) {
        unregister_hotkey_best_effort(&app, &next.text);
        unregister_hotkey_best_effort(&app, &next.screenshot);
        unregister_hotkey_best_effort(&app, &next.audio_toggle);
        unregister_hotkey_best_effort(&app, &next.scroll_up);
        unregister_hotkey_best_effort(&app, &next.scroll_down);
        unregister_hotkey_best_effort(&app, &next.move_up);
        unregister_hotkey_best_effort(&app, &next.move_down);
        unregister_hotkey_best_effort(&app, &next.move_left);
        unregister_hotkey_best_effort(&app, &next.move_right);
        register_hotkeys(&app, &previous).ok();
        return Err(format!("Failed to register toggle hotkey: {}", e));
    }

    if let Err(e) = register_quit_app_hotkey(&app, &next.quit_app) {
        unregister_hotkey_best_effort(&app, &next.text);
        unregister_hotkey_best_effort(&app, &next.screenshot);
        unregister_hotkey_best_effort(&app, &next.audio_toggle);
        unregister_hotkey_best_effort(&app, &next.scroll_up);
        unregister_hotkey_best_effort(&app, &next.scroll_down);
        unregister_hotkey_best_effort(&app, &next.move_up);
        unregister_hotkey_best_effort(&app, &next.move_down);
        unregister_hotkey_best_effort(&app, &next.move_left);
        unregister_hotkey_best_effort(&app, &next.move_right);
        unregister_hotkey_best_effort(&app, &next.toggle_visibility);
        register_hotkeys(&app, &previous).ok();
        return Err(format!("Failed to register quit hotkey: {}", e));
    }

    if let Err(e) = register_selection_hotkey(&app, &next.capture_selection, stealth_hotkey::HotkeyAction::CaptureSelection) {
        unregister_all_fallback_hotkeys(&app, &next);
        register_hotkeys(&app, &previous).ok();
        return Err(format!("Failed to register capture selection hotkey: {}", e));
    }

    save_hotkeys_to_disk(&app, &next)?;

    state
        .0
        .lock()
        .map_err(|_| "Hotkeys state lock poisoned".to_string())
        .map(|mut guard| {
            *guard = next.clone();
            next
        })
}
