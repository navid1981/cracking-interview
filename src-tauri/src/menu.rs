//! macOS application menu: About, Check for Updates, Settings, Help links and
//! a Quit item that goes through the authorized-quit path.

pub const GUIDE_URL: &str = "https://crackinginterview.org/guide";
pub const SUPPORT_EMAIL: &str = "support@crackinginterview.org";

#[derive(Debug, PartialEq)]
pub enum MenuAction {
    CheckUpdates,
    OpenSettings,
    OpenHotkeys,
    OpenGuide,
    ContactSupport,
    Quit,
}

/// Map a custom menu item id to its action. Predefined items (Hide, Copy, ...)
/// are handled natively by AppKit and never reach this mapping meaningfully.
pub fn action_for_id(id: &str) -> Option<MenuAction> {
    match id {
        "check-updates" => Some(MenuAction::CheckUpdates),
        "open-settings" => Some(MenuAction::OpenSettings),
        "open-hotkeys" => Some(MenuAction::OpenHotkeys),
        "open-guide" => Some(MenuAction::OpenGuide),
        "contact-support" => Some(MenuAction::ContactSupport),
        "quit" => Some(MenuAction::Quit),
        _ => None,
    }
}

#[cfg(target_os = "macos")]
pub fn build_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{AboutMetadata, MenuBuilder, MenuItemBuilder, SubmenuBuilder};

    // macOS's About panel ignores `website`, `website_label` and `comments`
    // (Tauri/muda document them as unsupported there); `credits` is what shows.
    // They are still set so the metadata is complete on any platform.
    let about = AboutMetadata {
        name: Some("CrackingInterview".to_string()),
        version: Some(app.package_info().version.to_string()),
        website: Some("https://crackinginterview.org".to_string()),
        website_label: Some("crackinginterview.org".to_string()),
        copyright: Some("© CrackingInterview".to_string()),
        credits: Some(format!("Support: {}", SUPPORT_EMAIL)),
        comments: Some(format!("Support: {}", SUPPORT_EMAIL)),
        ..Default::default()
    };

    let check_updates =
        MenuItemBuilder::with_id("check-updates", "Check for Updates…").build(app)?;
    let settings = MenuItemBuilder::with_id("open-settings", "Settings…")
        .accelerator("CmdOrCtrl+,")
        .build(app)?;
    let quit = MenuItemBuilder::with_id("quit", "Quit CrackingInterview")
        .accelerator("CmdOrCtrl+Q")
        .build(app)?;

    let app_menu = SubmenuBuilder::new(app, "CrackingInterview")
        .about_with_text("About CrackingInterview", Some(about))
        .separator()
        .item(&check_updates)
        .item(&settings)
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .item(&quit)
        .build()?;

    let edit_menu = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;

    let window_menu = SubmenuBuilder::new(app, "Window")
        .minimize()
        .maximize_with_text("Zoom")
        .build()?;

    let help_menu = SubmenuBuilder::new(app, "Help")
        .text("open-guide", "CrackingInterview Guide")
        .text("open-hotkeys", "Keyboard Shortcuts")
        .text("contact-support", "Contact Support")
        .build()?;

    MenuBuilder::new(app)
        .items(&[&app_menu, &edit_menu, &window_menu, &help_menu])
        .build()
}

/// Dispatch a menu click. Runs on the main thread (Tauri menu event handler).
pub fn handle_menu_event(app: &tauri::AppHandle, id: &str) {
    use tauri::Emitter;

    let Some(action) = action_for_id(id) else {
        return;
    };
    match action {
        MenuAction::CheckUpdates => {
            let _ = app.emit("menu-check-updates", ());
        }
        MenuAction::OpenSettings => {
            let _ = app.emit("menu-open-settings", "models");
        }
        MenuAction::OpenHotkeys => {
            let _ = app.emit("menu-open-settings", "hotkeys");
        }
        MenuAction::OpenGuide => {
            if let Err(e) = crate::open_external_url(GUIDE_URL.to_string()) {
                crate::resilience::log_event(&format!("[menu] open guide failed: {}", e));
            }
        }
        MenuAction::ContactSupport => {
            if let Err(e) = open_mailto() {
                crate::resilience::log_event(&format!("[menu] open mailto failed: {}", e));
            }
        }
        MenuAction::Quit => crate::stealth_hotkey::dispatch_quit(app),
    }
}

/// The support mailto URL (constant address, no user input).
pub fn support_mailto_url() -> String {
    format!("mailto:{}", SUPPORT_EMAIL)
}

/// Open the support mailto link with the OS handler. `open_external_url` only
/// accepts http(s), so mailto goes straight to the OS opener. Shared by the
/// macOS menu and the `open_support_email` command (Settings, all platforms).
pub fn open_mailto() -> Result<(), String> {
    let url = support_mailto_url();
    #[cfg(target_os = "macos")]
    let mut cmd = std::process::Command::new("open");
    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = std::process::Command::new("cmd");
        c.args(["/C", "start", ""]);
        {
            use std::os::windows::process::CommandExt;
            c.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }
        c
    };
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let mut cmd = std::process::Command::new("xdg-open");
    cmd.arg(&url)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Failed to open email client: {}", e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn action_for_id_maps_all_ids() {
        assert_eq!(action_for_id("check-updates"), Some(MenuAction::CheckUpdates));
        assert_eq!(action_for_id("open-settings"), Some(MenuAction::OpenSettings));
        assert_eq!(action_for_id("open-hotkeys"), Some(MenuAction::OpenHotkeys));
        assert_eq!(action_for_id("open-guide"), Some(MenuAction::OpenGuide));
        assert_eq!(action_for_id("contact-support"), Some(MenuAction::ContactSupport));
        assert_eq!(action_for_id("quit"), Some(MenuAction::Quit));
        assert_eq!(action_for_id("unknown"), None);
        assert_eq!(action_for_id(""), None);
    }

    #[test]
    fn support_mailto_url_is_constant_mailto() {
        assert_eq!(support_mailto_url(), "mailto:support@crackinginterview.org");
    }
}
