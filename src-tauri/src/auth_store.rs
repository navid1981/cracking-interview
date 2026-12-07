//! "Keep me signed in" store for the Supabase refresh token, plus a VPN-safe session refresh.
//! The token lives in `session-token.json` in the app's config dir (owner-only permissions).
//! Not the OS keychain: on macOS it prompted after every unsigned rebuild, and forever after
//! "Deny" (user decision). The password is never stored. Never logs secret values.

use std::path::Path;
use tauri::Manager;

const REFRESH_TOKEN_NAME: &str = "supabase_refresh_token";
const TOKEN_FILE: &str = "session-token.json";
const SUPABASE_URL: &str = "https://uudwpcjxbwtszhhcgybj.supabase.co";
const SUPABASE_ANON_KEY: &str = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InV1ZHdwY2p4Ynd0c3poaGNneWJqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjQ5MTAzMDksImV4cCI6MjA4MDQ4NjMwOX0.wKsiXAAK3q2pQdR8UGT7gXeBsXUDki-YAuB0CtJ9ZUI";

/// Only these secret names may be read or written from the WebView.
pub fn check_secret_name(name: &str) -> Result<&'static str, String> {
    match name {
        REFRESH_TOKEN_NAME => Ok(REFRESH_TOKEN_NAME),
        _ => Err("unknown secret".into()),
    }
}

fn read_map(dir: &Path) -> serde_json::Map<String, serde_json::Value> {
    std::fs::read_to_string(dir.join(TOKEN_FILE))
        .ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

/// Writes atomically (temp file + rename) with owner-only permissions on Unix.
fn write_map(dir: &Path, map: &serde_json::Map<String, serde_json::Value>) -> Result<(), String> {
    use std::io::Write;
    std::fs::create_dir_all(dir).map_err(|e| format!("session store unavailable: {e}"))?;
    let tmp = dir.join(format!("{TOKEN_FILE}.tmp"));
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(&tmp).map_err(|e| format!("session write failed: {e}"))?;
    f.write_all(serde_json::Value::Object(map.clone()).to_string().as_bytes())
        .map_err(|e| format!("session write failed: {e}"))?;
    drop(f);
    std::fs::rename(&tmp, dir.join(TOKEN_FILE)).map_err(|e| format!("session write failed: {e}"))
}

pub fn read_secret_in(dir: &Path, name: &str) -> Result<Option<String>, String> {
    let name = check_secret_name(name)?;
    Ok(read_map(dir).get(name).and_then(|v| v.as_str()).map(str::to_string))
}

pub fn write_secret_in(dir: &Path, name: &str, value: &str) -> Result<(), String> {
    let name = check_secret_name(name)?;
    let mut map = read_map(dir);
    map.insert(name.to_string(), serde_json::Value::String(value.to_string()));
    write_map(dir, &map)
}

pub fn delete_secret_in(dir: &Path, name: &str) -> Result<(), String> {
    let name = check_secret_name(name)?;
    let mut map = read_map(dir);
    if map.remove(name).is_none() {
        return Ok(());
    }
    if map.is_empty() {
        return match std::fs::remove_file(dir.join(TOKEN_FILE)) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(format!("session delete failed: {e}")),
        };
    }
    write_map(dir, &map)
}

fn store_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    app.path().app_config_dir().map_err(|e| format!("session store unavailable: {e}"))
}

#[tauri::command]
pub fn secret_get(app: tauri::AppHandle, name: String) -> Result<Option<String>, String> {
    read_secret_in(&store_dir(&app)?, &name)
}

#[tauri::command]
pub fn secret_set(app: tauri::AppHandle, name: String, value: String) -> Result<(), String> {
    write_secret_in(&store_dir(&app)?, &name, &value)
}

#[tauri::command]
pub fn secret_delete(app: tauri::AppHandle, name: String) -> Result<(), String> {
    delete_secret_in(&store_dir(&app)?, &name)
}

#[derive(Debug, PartialEq, Eq)]
pub enum RefreshError {
    Invalid,
    Other(String),
}

/// None = success. 400/401 = the refresh token is invalid, expired or already used.
pub fn classify_refresh_status(status: u16) -> Option<RefreshError> {
    match status {
        200..=299 => None,
        400 | 401 => Some(RefreshError::Invalid),
        s => Some(RefreshError::Other(format!("HTTP {s}"))),
    }
}

/// Exchanges a refresh token for a new session (same JSON shape as `supabase_sign_in`).
/// Err("invalid_grant") when the token is no longer valid.
#[tauri::command]
pub async fn supabase_refresh_session(refresh_token: String) -> Result<serde_json::Value, String> {
    // Same client options as `supabase_sign_in` (corporate VPN SSL inspection).
    let client = reqwest::Client::builder()
        .danger_accept_invalid_certs(true)
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| format!("❌ Session refresh failed: {e}"))?;
    let response = client
        .post(format!("{SUPABASE_URL}/auth/v1/token?grant_type=refresh_token"))
        .header("Content-Type", "application/json")
        .header("apikey", SUPABASE_ANON_KEY)
        .json(&serde_json::json!({ "refresh_token": refresh_token }))
        .send()
        .await
        .map_err(|e| format!("❌ Session refresh failed: {e}"))?;
    let status = response.status().as_u16();
    println!("[Auth] Session refresh status: {status}");
    match classify_refresh_status(status) {
        Some(RefreshError::Invalid) => return Err("invalid_grant".into()),
        Some(RefreshError::Other(m)) => return Err(format!("❌ Session refresh failed: {m}")),
        None => {}
    }
    response
        .json::<serde_json::Value>()
        .await
        .map_err(|e| format!("❌ Session refresh failed: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("ci-auth-store-{}-{}", tag, std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn file_store_round_trip() {
        let dir = temp_dir("rt");
        assert_eq!(read_secret_in(&dir, "supabase_refresh_token"), Ok(None));
        write_secret_in(&dir, "supabase_refresh_token", "tok1").unwrap();
        assert_eq!(read_secret_in(&dir, "supabase_refresh_token"), Ok(Some("tok1".to_string())));
        write_secret_in(&dir, "supabase_refresh_token", "tok2").unwrap();
        assert_eq!(read_secret_in(&dir, "supabase_refresh_token"), Ok(Some("tok2".to_string())));
        delete_secret_in(&dir, "supabase_refresh_token").unwrap();
        assert_eq!(read_secret_in(&dir, "supabase_refresh_token"), Ok(None));
        delete_secret_in(&dir, "supabase_refresh_token").unwrap(); // absent = Ok
        assert!(write_secret_in(&dir, "other", "x").is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn file_store_is_private_to_the_user() {
        use std::os::unix::fs::PermissionsExt;
        let dir = temp_dir("perm");
        write_secret_in(&dir, "supabase_refresh_token", "tok").unwrap();
        let mode = std::fs::metadata(dir.join("session-token.json")).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn secret_name_allowlist() {
        assert_eq!(check_secret_name("supabase_refresh_token"), Ok("supabase_refresh_token"));
        for bad in ["", "other", "gemini_api_key", "supabase_refresh_token "] {
            assert!(check_secret_name(bad).is_err(), "{bad:?} must be rejected");
        }
    }

    #[test]
    fn classify_refresh_status_maps_codes() {
        assert_eq!(classify_refresh_status(200), None);
        assert_eq!(classify_refresh_status(400), Some(RefreshError::Invalid));
        assert_eq!(classify_refresh_status(401), Some(RefreshError::Invalid));
        assert!(matches!(classify_refresh_status(500), Some(RefreshError::Other(_))));
        assert!(matches!(classify_refresh_status(429), Some(RefreshError::Other(_))));
    }
}
