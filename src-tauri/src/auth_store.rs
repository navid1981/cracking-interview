//! OS secret store (macOS Keychain / Windows Credential Manager) for the Supabase refresh
//! token, plus a VPN-safe session refresh. Never logs secret values.

const SERVICE: &str = "com.crackinginterview.app";
const REFRESH_TOKEN_NAME: &str = "supabase_refresh_token";
pub const SUPABASE_URL: &str = "https://uudwpcjxbwtszhhcgybj.supabase.co";
pub const SUPABASE_ANON_KEY: &str = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InV1ZHdwY2p4Ynd0c3poaGNneWJqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjQ5MTAzMDksImV4cCI6MjA4MDQ4NjMwOX0.wKsiXAAK3q2pQdR8UGT7gXeBsXUDki-YAuB0CtJ9ZUI";

/// Only these secret names may be read or written from the WebView.
pub fn check_secret_name(name: &str) -> Result<&'static str, String> {
    match name {
        REFRESH_TOKEN_NAME => Ok(REFRESH_TOKEN_NAME),
        _ => Err("unknown secret".into()),
    }
}

fn entry(name: &str) -> Result<keyring::Entry, String> {
    let name = check_secret_name(name)?;
    keyring::Entry::new(SERVICE, name).map_err(|e| format!("secret store unavailable: {e}"))
}

#[tauri::command]
pub fn secret_get(name: String) -> Result<Option<String>, String> {
    match entry(&name)?.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!("secret read failed: {e}")),
    }
}

#[tauri::command]
pub fn secret_set(name: String, value: String) -> Result<(), String> {
    entry(&name)?
        .set_password(&value)
        .map_err(|e| format!("secret write failed: {e}"))
}

#[tauri::command]
pub fn secret_delete(name: String) -> Result<(), String> {
    match entry(&name)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("secret delete failed: {e}")),
    }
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

/// True when an HTTP error text (with its source chain) is a TLS certificate failure.
pub fn is_cert_error_text(text: &str) -> bool {
    let t = text.to_lowercase();
    t.contains("certificate") || t.contains("unknownissuer") || t.contains("self signed") || t.contains("self-signed")
}

fn error_chain_text(e: &reqwest::Error) -> String {
    let mut text = e.to_string();
    let mut source = std::error::Error::source(e);
    while let Some(s) = source {
        text.push_str(": ");
        text.push_str(&s.to_string());
        source = s.source();
    }
    text
}

/// POSTs JSON to Supabase Auth with full certificate checks (OS trust store). Only when that
/// fails with a certificate error (corporate VPN SSL inspection) is the request retried with
/// certificate checks off. Error = the request error text (never contains the body).
pub async fn auth_post(
    url: &str,
    body: &serde_json::Value,
    timeout: Option<std::time::Duration>,
) -> Result<reqwest::Response, String> {
    let build = |insecure: bool| {
        let mut b = reqwest::Client::builder().danger_accept_invalid_certs(insecure);
        if let Some(t) = timeout {
            b = b.timeout(t);
        }
        b.build().map_err(|e| format!("Failed to build HTTP client: {e}"))
    };
    let send = |client: reqwest::Client| {
        client
            .post(url)
            .header("Content-Type", "application/json")
            .header("apikey", SUPABASE_ANON_KEY)
            .json(body)
            .send()
    };
    match send(build(false)?).await {
        Ok(r) => Ok(r),
        Err(e) if is_cert_error_text(&error_chain_text(&e)) => {
            println!("[Auth] TLS certificate not trusted; retrying without certificate checks (SSL inspection)");
            send(build(true)?).await.map_err(|e| error_chain_text(&e))
        }
        Err(e) => Err(error_chain_text(&e)),
    }
}

/// Exchanges a refresh token for a new session (same JSON shape as `supabase_sign_in`).
/// Err("invalid_grant") when the token is no longer valid.
#[tauri::command]
pub async fn supabase_refresh_session(refresh_token: String) -> Result<serde_json::Value, String> {
    let response = auth_post(
        &format!("{SUPABASE_URL}/auth/v1/token?grant_type=refresh_token"),
        &serde_json::json!({ "refresh_token": refresh_token }),
        Some(std::time::Duration::from_secs(15)),
    )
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

    #[test]
    fn secret_name_allowlist() {
        assert_eq!(check_secret_name("supabase_refresh_token"), Ok("supabase_refresh_token"));
        for bad in ["", "other", "gemini_api_key", "supabase_refresh_token "] {
            assert!(check_secret_name(bad).is_err(), "{bad:?} must be rejected");
        }
    }

    #[test]
    fn cert_errors_are_recognised() {
        for msg in [
            "error sending request: client error (Connect): invalid peer certificate: UnknownIssuer",
            "error trying to connect: The certificate was not trusted.",
            "SSL certificate problem: self signed certificate in certificate chain",
            "invalid peer certificate: BadSignature",
        ] {
            assert!(is_cert_error_text(msg), "{msg:?} should be a certificate error");
        }
        for msg in ["dns error: failed to lookup address", "operation timed out", "connection refused", ""] {
            assert!(!is_cert_error_text(msg), "{msg:?} is not a certificate error");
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
