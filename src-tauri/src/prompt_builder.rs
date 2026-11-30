//! Pure helpers for the AI Prompt Builder commands (see main.rs wrappers).
//! Nothing here logs: request/response bodies contain the user's text and AI output.

/// Whole-request timeout of `prompt_builder_request`. It MUST stay above the edge function's own
/// model-call timeout (40 s, `API_TIMEOUT_MS` in supabase/functions/prompt-builder/index.ts) so the
/// server always answers (or errors WITH `session_id`/`calls_used`) before the client gives up;
/// otherwise a client timeout could hide a charged session and "Try again" would charge twice.
pub const PROMPT_BUILDER_TIMEOUT_SECS: u64 = 80;

/// Parses the request body and requires a JSON object.
pub fn parse_request_body(body_json: &str) -> Result<serde_json::Value, String> {
    let v: serde_json::Value =
        serde_json::from_str(body_json).map_err(|_| "Invalid request JSON".to_string())?;
    if v.is_object() {
        Ok(v)
    } else {
        Err("Request body must be a JSON object".to_string())
    }
}

/// Text returned to the frontend for a non-2xx response: the raw JSON body when it parses
/// (the frontend reads `code`, `session_id`, `calls_used`), otherwise a readable message.
/// The non-JSON body itself is deliberately not echoed.
pub fn error_text_for_status(status: u16, body: &str) -> String {
    if serde_json::from_str::<serde_json::Value>(body).is_ok() {
        body.to_string()
    } else {
        format!("Prompt builder request failed (HTTP {})", status)
    }
}

/// Flattens `[{role, content}, ...]` into one prompt: system messages first, then user
/// messages, each joined by blank lines. Other roles and non-string content are ignored.
pub fn messages_to_prompt(messages_json: &str) -> Result<String, String> {
    let v: serde_json::Value =
        serde_json::from_str(messages_json).map_err(|_| "Invalid messages JSON".to_string())?;
    let arr = v.as_array().ok_or_else(|| "Messages must be a JSON array".to_string())?;
    let collect = |role: &str| -> Vec<String> {
        arr.iter()
            .filter(|m| m.get("role").and_then(|r| r.as_str()) == Some(role))
            .filter_map(|m| m.get("content").and_then(|c| c.as_str()))
            .map(|c| c.trim())
            .filter(|c| !c.is_empty())
            .map(|c| c.to_string())
            .collect()
    };
    let mut parts = collect("system");
    parts.extend(collect("user"));
    if parts.is_empty() {
        return Err("No usable messages".to_string());
    }
    Ok(parts.join("\n\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn messages_to_prompt_puts_system_before_user() {
        let json = r#"[{"role":"user","content":"U1"},{"role":"system","content":"S1"},{"role":"system","content":"S2"},{"role":"user","content":"U2"}]"#;
        assert_eq!(messages_to_prompt(json).unwrap(), "S1\n\nS2\n\nU1\n\nU2");
    }

    #[test]
    fn messages_to_prompt_rejects_invalid_json() {
        assert!(messages_to_prompt("not json").is_err());
        assert!(messages_to_prompt("{\"role\":\"user\"}").is_err());
    }

    #[test]
    fn messages_to_prompt_ignores_unknown_roles_safely() {
        let json = r#"[{"role":"assistant","content":"A"},{"role":"tool","content":"T"},{"role":"user","content":5},{"content":"x"},"junk",{"role":"user","content":"U"}]"#;
        assert_eq!(messages_to_prompt(json).unwrap(), "U");
        assert!(messages_to_prompt(r#"[{"role":"assistant","content":"A"}]"#).is_err());
        assert!(messages_to_prompt("[]").is_err());
        assert!(messages_to_prompt(r#"[{"role":"user","content":"  "}]"#).is_err());
    }

    #[test]
    fn error_text_for_status_returns_raw_json_body() {
        let body = r#"{"error":"x","code":"limit","session_id":"s","calls_used":3}"#;
        assert_eq!(error_text_for_status(429, body), body);
    }

    #[test]
    fn error_text_for_status_plain_message_for_non_json() {
        let t = error_text_for_status(502, "<html>Bad gateway</html>");
        assert!(t.contains("502"));
        assert!(!t.contains("<html>"));
        assert!(error_text_for_status(500, "").contains("500"));
    }

    #[test]
    fn client_timeout_exceeds_server_model_timeout() {
        // prompt-builder/index.ts calls the model with a 40 s timeout.
        assert!(PROMPT_BUILDER_TIMEOUT_SECS > 40);
    }

    #[test]
    fn parse_request_body_requires_object() {
        assert!(parse_request_body("{\"action\":\"questions\"}").is_ok());
        assert!(parse_request_body("[1]").is_err());
        assert!(parse_request_body("nope").is_err());
    }
}
