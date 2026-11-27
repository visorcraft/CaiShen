use std::fs;
use std::net::{IpAddr, Ipv4Addr};
use std::time::Duration;

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use caishen_core::{Date, SCHEMA_VERSION};
use caishen_host::{
    run_host_with_options_for_test, sha256_bytes, sha256_hex, HostConfig, HostRuntimeOptions,
    RateLimitConfig, HEADER_CAISHEN_TOOLSETS, HEADER_LAST_EVENT_ID, HEADER_MCP_PROTOCOL_VERSION,
    HEADER_MCP_SESSION_ID, HEADER_SCHEMA_VERSION,
};
use caishen_mcp::{CORE_TOOL_COUNT, DAILY_TOOL_COUNT, READONLY_TOOL_COUNT};
use serde_json::{json, Value};

fn loopback_host_cfg(tmp: &tempfile::TempDir, name: &str) -> HostConfig {
    let backup_dir = tmp.path().join(format!("{name}-backups"));
    fs::create_dir_all(&backup_dir).unwrap();
    HostConfig {
        book_dir: tmp.path().join(name),
        backup_dir: Some(backup_dir),
        bind_addr: (IpAddr::V4(Ipv4Addr::LOCALHOST), 0).into(),
        time_zone: "UTC".to_string(),
        fail_migrate_for_test: false,
    }
}

async fn mcp_post(
    client: &reqwest::Client,
    url: &str,
    token: &str,
    session_id: Option<&str>,
    body: Value,
) -> reqwest::Response {
    let mut req = client
        .post(url)
        .header("Authorization", format!("Bearer {token}"))
        .json(&body);
    if let Some(sid) = session_id {
        req = req.header(HEADER_MCP_SESSION_ID, sid);
    }
    req.send().await.unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn multi_token_scopes_expiry_toolsets_and_hot_reload() {
    let tmp = tempfile::tempdir().unwrap();
    let tokens_path = tmp.path().join("tokens.json");

    let tok_safe = "token-safe-default-1111";
    let tok_ro = "token-readonly-only-2222";
    let tok_priv = "token-privileged-optin-3333";
    let tok_expired = "token-expired-4444";
    let tok_reloaded = "token-reloaded-5555";

    let initial_tokens = json!([
        {
            "id": "ai-safe",
            "sha256_hex": sha256_hex(tok_safe.as_bytes())
        },
        {
            "id": "ai-readonly",
            "sha256_hex": sha256_hex(tok_ro.as_bytes()),
            "scopes": ["ledger:read"],
            "allowed_toolsets": ["readonly"]
        },
        {
            "id": "ai-privileged",
            "sha256_hex": sha256_hex(tok_priv.as_bytes()),
            "scopes": ["ledger:read", "ledger:write", "ledger:delete", "ledger:secrets", "ledger:admin"]
        },
        {
            "id": "ai-expired",
            "sha256_hex": sha256_hex(tok_expired.as_bytes()),
            "expires_at": "2020-01-01T00:00:00Z"
        }
    ]);
    fs::write(&tokens_path, serde_json::to_string_pretty(&initial_tokens).unwrap()).unwrap();

    let options = HostRuntimeOptions {
        tokens_file: Some(tokens_path.clone()),
        ..Default::default()
    };
    let handle = run_host_with_options_for_test(
        loopback_host_cfg(&tmp, "multi-token-book"),
        options,
        "multi-token-pass-1234",
        None,
        Some(Date::from_ymd(2026, 6, 15)),
    )
    .await
    .unwrap();
    let base = format!("http://{}", handle.addr());
    let mcp_url = format!("{base}/mcp");
    let client = reqwest::Client::new();

    // 1. Expired token -> 401!
    let exp_resp = mcp_post(
        &client,
        &mcp_url,
        tok_expired,
        None,
        json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" }),
    )
    .await;
    assert_eq!(exp_resp.status().as_u16(), 401);

    // 2. Default-safe token (omitted scopes -> ledger:read + ledger:write ONLY):
    //    can create person/account, CANNOT reveal_secret or delete!
    let init_safe = mcp_post(
        &client,
        &mcp_url,
        tok_safe,
        None,
        json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-03-26" } }),
    )
    .await;
    assert_eq!(init_safe.status().as_u16(), 200);
    let sid_safe = init_safe
        .headers()
        .get(HEADER_MCP_SESSION_ID)
        .unwrap()
        .to_str()
        .unwrap()
        .to_string();

    let list_safe: Value = mcp_post(
        &client,
        &mcp_url,
        tok_safe,
        Some(&sid_safe),
        json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {} }),
    )
    .await
    .json()
    .await
    .unwrap();
    assert_eq!(
        list_safe["result"]["tools"].as_array().unwrap().len(),
        CORE_TOOL_COUNT - 1
    );

    let created_p: Value = mcp_post(
        &client,
        &mcp_url,
        tok_safe,
        Some(&sid_safe),
        json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {
                "name": "manage_people",
                "arguments": { "action": "create", "legal_name": "Kim Park", "preferred_name": "Kim", "kind": "adult" }
            }
        }),
    )
    .await
    .json()
    .await
    .unwrap();
    assert_eq!(created_p["result"]["isError"], json!(false));
    let pid = created_p["result"]["structuredContent"]["id"].as_i64().unwrap();

    let acc: Value = mcp_post(
        &client,
        &mcp_url,
        tok_safe,
        Some(&sid_safe),
        json!({
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": {
                "name": "manage_accounts",
                "arguments": { "action": "create", "name": "Vault", "kind": "checking", "primary_owner_id": pid, "currency": "USD", "secret_note": "host-secret-pin-555" }
            }
        }),
    )
    .await
    .json()
    .await
    .unwrap();
    let aid = acc["result"]["structuredContent"]["id"].as_i64().unwrap();

    // Blocked: reveal_secret & delete on default-safe token!
    let sec_blocked: Value = mcp_post(
        &client,
        &mcp_url,
        tok_safe,
        Some(&sid_safe),
        json!({
            "jsonrpc": "2.0",
            "id": 5,
            "method": "tools/call",
            "params": { "name": "reveal_secret", "arguments": { "entity": "account", "id": aid, "field": "secret_note" } }
        }),
    )
    .await
    .json()
    .await
    .unwrap();
    assert_eq!(sec_blocked["result"]["isError"], json!(true));
    assert_eq!(
        sec_blocked["result"]["structuredContent"]["error"]["code"],
        json!("scope_denied_secrets")
    );

    let del_blocked: Value = mcp_post(
        &client,
        &mcp_url,
        tok_safe,
        Some(&sid_safe),
        json!({
            "jsonrpc": "2.0",
            "id": 6,
            "method": "tools/call",
            "params": { "name": "manage_accounts", "arguments": { "action": "delete", "account_id": aid } }
        }),
    )
    .await
    .json()
    .await
    .unwrap();
    assert_eq!(del_blocked["result"]["isError"], json!(true));
    assert_eq!(
        del_blocked["result"]["structuredContent"]["error"]["code"],
        json!("scope_denied_delete")
    );

    // Session isolation: another token CANNOT hijack sid_safe -> 403!
    let hijack = mcp_post(
        &client,
        &mcp_url,
        tok_priv,
        Some(&sid_safe),
        json!({ "jsonrpc": "2.0", "id": 7, "method": "ping" }),
    )
    .await;
    assert_eq!(hijack.status().as_u16(), 403);

    // Direct /api/v1/rpc/* and /api/v1/commands/* MUST reject non-legacy scoped tokens with 403
    // (preventing bypass of MCP scopes, rate limits, toolsets, and audit logging), while /api/v1/status works!
    let status_ok = client
        .get(format!("{base}/api/v1/status"))
        .header("Authorization", format!("Bearer {tok_safe}"))
        .send()
        .await
        .unwrap();
    assert_eq!(status_ok.status().as_u16(), 200);

    for (tok, path, body) in [
        (tok_safe, "/api/v1/rpc/export_csv", json!({ "register": "account", "include_secrets": true })),
        (tok_safe, "/api/v1/rpc/reveal_secret", json!({ "entity": "account", "id": aid, "field": "secret_note" })),
        (tok_safe, "/api/v1/rpc/move_secret_note_to_notes", json!({ "account_id": aid })),
        (tok_priv, "/api/v1/rpc/reveal_secret", json!({ "entity": "account", "id": aid, "field": "secret_note" })),
        (tok_priv, "/api/v1/commands/backup", json!({})),
    ] {
        let resp = client
            .post(format!("{base}{path}"))
            .header("Authorization", format!("Bearer {tok}"))
            .header("X-Caishen-Schema-Version", SCHEMA_VERSION.to_string())
            .json(&body)
            .send()
            .await
            .unwrap();
        assert_eq!(
            resp.status().as_u16(),
            403,
            "expected 403 for scoped token on {path}, got {}",
            resp.status()
        );
    }

    // Hosted HTTP verify_backup MUST fail closed with local_stdio_only even for a ledger:admin token!
    let hosted_verify: Value = mcp_post(
        &client,
        &mcp_url,
        tok_priv,
        None,
        json!({
            "jsonrpc": "2.0",
            "id": 77,
            "method": "tools/call",
            "params": {
                "name": "manage_book",
                "arguments": {
                    "action": "verify_backup",
                    "backup_name": "backup-1",
                    "passphrase_file": "/etc/hostname"
                }
            }
        }),
    )
    .await
    .json()
    .await
    .unwrap();
    assert_eq!(hosted_verify["result"]["isError"], json!(true));
    assert_eq!(
        hosted_verify["result"]["structuredContent"]["error"]["code"],
        json!("local_stdio_only")
    );

    // 3. Readonly token with allowed_toolsets=["readonly"] rejects X-Caishen-Toolsets: core!
    let bad_ts = client
        .post(&mcp_url)
        .header("Authorization", format!("Bearer {tok_ro}"))
        .header(HEADER_CAISHEN_TOOLSETS, "core")
        .json(&json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {} }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_ts.status().as_u16(), 403);

    let list_ro: Value = mcp_post(
        &client,
        &mcp_url,
        tok_ro,
        None,
        json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {} }),
    )
    .await
    .json()
    .await
    .unwrap();
    assert_eq!(
        list_ro["result"]["tools"].as_array().unwrap().len(),
        READONLY_TOOL_COUNT
    );

    // 4. Privileged opt-in token succeeds on reveal_secret AND records audit_log without secret value!
    let rev_ok: Value = mcp_post(
        &client,
        &mcp_url,
        tok_priv,
        None,
        json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": { "name": "reveal_secret", "arguments": { "entity": "account", "id": aid, "field": "secret_note" } }
        }),
    )
    .await
    .json()
    .await
    .unwrap();
    assert_eq!(rev_ok["result"]["isError"], json!(false));
    assert_eq!(
        rev_ok["result"]["structuredContent"]["value"],
        json!("host-secret-pin-555")
    );

    let audit: Value = mcp_post(
        &client,
        &mcp_url,
        tok_priv,
        None,
        json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": { "name": "manage_book", "arguments": { "action": "audit_log", "limit": 50 } }
        }),
    )
    .await
    .json()
    .await
    .unwrap();
    let audit_str = serde_json::to_string(&audit).unwrap();
    assert!(!audit_str.contains("host-secret-pin-555"));
    assert!(audit_str.contains("ai-safe"));
    assert!(audit_str.contains("ai-privileged"));

    // 5. Hot-reload CAISHEN_TOKENS_FILE picks up newly added token!
    let updated_tokens = json!([
        {
            "id": "ai-reloaded",
            "sha256_hex": sha256_hex(tok_reloaded.as_bytes()),
            "scopes": ["ledger:read"]
        }
    ]);
    fs::write(&tokens_path, serde_json::to_string_pretty(&updated_tokens).unwrap()).unwrap();
    assert_eq!(handle.token_registry().reload_tokens_file().unwrap(), 1);

    let reloaded_ok = mcp_post(
        &client,
        &mcp_url,
        tok_reloaded,
        None,
        json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" }),
    )
    .await;
    assert_eq!(reloaded_ok.status().as_u16(), 200);

    handle.shutdown().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn oauth_2_1_pkce_full_flow_consent_checkboxes_and_scoped_mcp() {
    let tmp = tempfile::tempdir().unwrap();
    let admin_secret_file = tmp.path().join("oauth-admin.txt");
    let admin_secret = "oauth-admin-consent-secret-9988";
    fs::write(&admin_secret_file, format!("{admin_secret}\n")).unwrap();

    // Start host with OAuth 2.1 enabled (issuer set to local test URL).
    let options = HostRuntimeOptions {
        oauth_issuer: Some("https://ledger.example.invalid".to_string()),
        oauth_admin_secret_file: Some(admin_secret_file),
        rate_limit: RateLimitConfig {
            auth_fail_burst: 2,
            auth_fail_refill_secs: 60,
            ..Default::default()
        },
        ..Default::default()
    };
    let handle = run_host_with_options_for_test(
        loopback_host_cfg(&tmp, "oauth-book"),
        options,
        "oauth-book-pass-1234",
        None,
        Some(Date::from_ymd(2026, 6, 15)),
    )
    .await
    .unwrap();
    let base = format!("http://{}", handle.addr());
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .unwrap();

    // 1. Unauthenticated /mcp returns 401 with WWW-Authenticate resource_metadata!
    let unauth = client
        .post(format!("{base}/mcp"))
        .json(&json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" }))
        .send()
        .await
        .unwrap();
    assert_eq!(unauth.status().as_u16(), 401);
    let www = unauth
        .headers()
        .get("www-authenticate")
        .unwrap()
        .to_str()
        .unwrap();
    assert!(
        www.contains("resource_metadata=\"https://ledger.example.invalid/.well-known/oauth-protected-resource\""),
        "unexpected WWW-Authenticate: {www}"
    );

    // 2. RFC 9728 & RFC 8414 discovery endpoints!
    let prm: Value = client
        .get(format!("{base}/.well-known/oauth-protected-resource"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(prm["resource"], json!("https://ledger.example.invalid/mcp"));

    let asm: Value = client
        .get(format!("{base}/.well-known/oauth-authorization-server"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(asm["code_challenge_methods_supported"], json!(["S256"]));

    // 3. RFC 7591 Dynamic Client Registration!
    let redirect_uri = "https://client.example.invalid/callback";
    let dcr: Value = client
        .post(format!("{base}/oauth/register"))
        .json(&json!({
            "client_name": "Test AI Connector",
            "redirect_uris": [redirect_uri]
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let client_id = dcr["client_id"].as_str().unwrap().to_string();

    // 4. GET /oauth/authorize: reject non-S256 PKCE, render consent HTML with safe checkbox defaults!
    let code_verifier = "test-pkce-code-verifier-with-more-than-43-characters-0123456789";
    let code_challenge = URL_SAFE_NO_PAD.encode(sha256_bytes(code_verifier.as_bytes()));

    let bad_pkce = client
        .get(format!(
            "{base}/oauth/authorize?response_type=code&client_id={client_id}&redirect_uri={redirect_uri}&code_challenge={code_challenge}&code_challenge_method=plain"
        ))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_pkce.status().as_u16(), 400);

    let auth_get = client
        .get(format!(
            "{base}/oauth/authorize?response_type=code&client_id={client_id}&redirect_uri={redirect_uri}&code_challenge={code_challenge}&code_challenge_method=S256&state=xyz"
        ))
        .send()
        .await
        .unwrap();
    assert_eq!(auth_get.status().as_u16(), 200);
    // Consent page CSP MUST include the validated redirect_uri origin in form-action so browser 302 redirect succeeds!
    let csp = auth_get
        .headers()
        .get("content-security-policy")
        .unwrap()
        .to_str()
        .unwrap();
    assert!(
        csp.contains("form-action 'self' https://client.example.invalid"),
        "expected validated redirect origin in CSP form-action, got: {csp}"
    );
    let html = auth_get.text().await.unwrap();
    // Verify safe defaults on consent HTML: read+write checked; delete/secrets/admin UNCHECKED!
    assert!(html.contains(r#"value="ledger:read" checked"#));
    assert!(html.contains(r#"value="ledger:write" checked"#));
    assert!(!html.contains(r#"value="ledger:secrets" checked"#));
    assert!(!html.contains(r#"value="ledger:delete" checked"#));
    assert!(!html.contains(r#"value="ledger:admin" checked"#));

    // Extract CSRF token from hidden input
    let csrf_marker = r#"name="csrf_token" value=""#;
    let csrf_start = html.find(csrf_marker).unwrap() + csrf_marker.len();
    let csrf_end = html[csrf_start..].find('"').unwrap() + csrf_start;
    let csrf_token = &html[csrf_start..csrf_end];

    // 5. POST /oauth/authorize approves default scopes (ledger:read + ledger:write) -> 302 with code!
    let form_body = format!(
        "csrf_token={csrf_token}&client_id={client_id}&redirect_uri={redirect_uri}&code_challenge={code_challenge}&code_challenge_method=S256&state=xyz&scope=ledger:read&scope=ledger:write&admin_secret={admin_secret}"
    );
    let auth_post = client
        .post(format!("{base}/oauth/authorize"))
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(form_body)
        .send()
        .await
        .unwrap();
    assert_eq!(auth_post.status().as_u16(), 302);
    let location = auth_post
        .headers()
        .get("location")
        .unwrap()
        .to_str()
        .unwrap();
    let parsed_loc = reqwest::Url::parse(location).unwrap();
    let code = parsed_loc
        .query_pairs()
        .find(|(k, _)| k == "code")
        .unwrap()
        .1
        .to_string();

    // 6. POST /oauth/token with WRONG verifier fails; valid S256 verifier issues scoped Bearer token!
    let bad_tok = client
        .post(format!("{base}/oauth/token"))
        .json(&json!({
            "grant_type": "authorization_code",
            "code": &code,
            "client_id": &client_id,
            "redirect_uri": redirect_uri,
            "code_verifier": "wrong-verifier-with-enough-length-for-validation-000000000000"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_tok.status().as_u16(), 400);

    // Note: single-use code was burned on failed attempt -> request fresh code & exchange cleanly!
    let auth_get2 = client
        .get(format!(
            "{base}/oauth/authorize?response_type=code&client_id={client_id}&redirect_uri={redirect_uri}&code_challenge={code_challenge}&code_challenge_method=S256"
        ))
        .send()
        .await
        .unwrap()
        .text()
        .await
        .unwrap();
    let c2_start = auth_get2.find(csrf_marker).unwrap() + csrf_marker.len();
    let c2_end = auth_get2[c2_start..].find('"').unwrap() + c2_start;
    let csrf2 = &auth_get2[c2_start..c2_end];
    let auth_post2 = client
        .post(format!("{base}/oauth/authorize"))
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(format!(
            "csrf_token={csrf2}&client_id={client_id}&redirect_uri={redirect_uri}&code_challenge={code_challenge}&code_challenge_method=S256&scope=ledger:read&scope=ledger:write&admin_secret={admin_secret}"
        ))
        .send()
        .await
        .unwrap();
    let loc2 = reqwest::Url::parse(
        auth_post2.headers().get("location").unwrap().to_str().unwrap(),
    )
    .unwrap();
    let code2 = loc2
        .query_pairs()
        .find(|(k, _)| k == "code")
        .unwrap()
        .1
        .to_string();

    let tok_resp = client
        .post(format!("{base}/oauth/token"))
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(format!(
            "grant_type=authorization_code&code={code2}&client_id={client_id}&redirect_uri={redirect_uri}&code_verifier={code_verifier}"
        ))
        .send()
        .await
        .unwrap();
    assert_eq!(tok_resp.status().as_u16(), 200);
    let tok_json: Value = tok_resp.json().await.unwrap();
    let access_token = tok_json["access_token"].as_str().unwrap().to_string();
    assert_eq!(tok_json["token_type"], json!("Bearer"));

    // 7. Call /mcp using OAuth token -> read+write works, reveal_secret & delete blocked, audited under oauth:*!
    let created: Value = mcp_post(
        &client,
        &format!("{base}/mcp"),
        &access_token,
        None,
        json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {
                "name": "manage_people",
                "arguments": { "action": "create", "legal_name": "OAuth User", "preferred_name": "OAuth", "kind": "adult" }
            }
        }),
    )
    .await
    .json()
    .await
    .unwrap();
    assert_eq!(created["result"]["isError"], json!(false));

    let blocked_sec: Value = mcp_post(
        &client,
        &format!("{base}/mcp"),
        &access_token,
        None,
        json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": { "name": "reveal_secret", "arguments": { "entity": "person", "id": 1, "field": "tax_id" } }
        }),
    )
    .await
    .json()
    .await
    .unwrap();
    assert_eq!(blocked_sec["result"]["isError"], json!(true));
    assert_eq!(
        blocked_sec["result"]["structuredContent"]["error"]["code"],
        json!("scope_denied_secrets")
    );

    let audit: Value = mcp_post(
        &client,
        &format!("{base}/mcp"),
        &access_token,
        None,
        json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": { "name": "manage_book", "arguments": { "action": "audit_log" } }
        }),
    )
    .await
    .json()
    .await
    .unwrap();
    let actor = audit["result"]["structuredContent"]["items"][0]["actor_token_id"]
        .as_str()
        .unwrap();
    assert!(actor.starts_with("oauth:"), "expected oauth actor_token_id, got {actor}");

    // OAuth bearer token MUST get 403 on direct /api/v1/rpc/* routes!
    let oauth_rpc_denied = client
        .post(format!("{base}/api/v1/rpc/export_csv"))
        .header("Authorization", format!("Bearer {access_token}"))
        .json(&json!({ "register": "account", "include_secrets": true }))
        .send()
        .await
        .unwrap();
    assert_eq!(oauth_rpc_denied.status().as_u16(), 403);

    // 8. POST /oauth/authorize rate-limits repeated failed admin_secret guesses (401 -> 429 + Retry-After)!
    let mut statuses = Vec::new();
    let mut saw_retry_after = false;
    for _ in 0..3 {
        let g = client
            .get(format!(
                "{base}/oauth/authorize?response_type=code&client_id={client_id}&redirect_uri={redirect_uri}&code_challenge={code_challenge}&code_challenge_method=S256"
            ))
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap();
        let cs = g.find(csrf_marker).unwrap() + csrf_marker.len();
        let ce = g[cs..].find('"').unwrap() + cs;
        let nonce = &g[cs..ce];
        let bad = client
            .post(format!("{base}/oauth/authorize"))
            .header("Content-Type", "application/x-www-form-urlencoded")
            .body(format!(
                "csrf_token={nonce}&client_id={client_id}&redirect_uri={redirect_uri}&code_challenge={code_challenge}&code_challenge_method=S256&scope=ledger:read&admin_secret=wrong-secret"
            ))
            .send()
            .await
            .unwrap();
        if bad.status().as_u16() == 429 && bad.headers().contains_key("retry-after") {
            saw_retry_after = true;
        }
        statuses.push(bad.status().as_u16());
    }
    assert_eq!(statuses, vec![401, 401, 429], "expected OAuth brute-force 429 throttle");
    assert!(saw_retry_after, "expected Retry-After header on OAuth 429 response");

    handle.shutdown().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn origin_cors_ttl_sessions_sse_last_event_id_and_rate_limiting() {
    let tmp = tempfile::tempdir().unwrap();
    let tok = "hardening-test-token-1234";
    let options = HostRuntimeOptions {
        allowed_origins: vec!["https://assistant.example".to_string()],
        session_ttl_secs: 1,
        rate_limit: RateLimitConfig {
            auth_fail_burst: 3,
            auth_fail_refill_secs: 60,
            reveal_secret_per_min: 2,
            export_csv_per_min: 2,
        },
        ..Default::default()
    };
    let handle = run_host_with_options_for_test(
        loopback_host_cfg(&tmp, "hardening-book"),
        options,
        "hardening-pass-1234",
        Some(tok),
        Some(Date::from_ymd(2026, 6, 15)),
    )
    .await
    .unwrap();
    let base = format!("http://{}", handle.addr());
    let mcp_url = format!("{base}/mcp");
    let client = reqwest::Client::new();

    // 1. Mismatched Origin -> 403; allowed Origin -> 204 CORS preflight with exposed MCP headers!
    let bad_orig = client
        .post(&mcp_url)
        .header("Origin", "https://evil.example.invalid")
        .header("Authorization", format!("Bearer {tok}"))
        .json(&json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_orig.status().as_u16(), 403);

    let preflight = client
        .request(reqwest::Method::OPTIONS, &mcp_url)
        .header("Origin", "https://assistant.example")
        .send()
        .await
        .unwrap();
    assert_eq!(preflight.status().as_u16(), 204);
    assert_eq!(
        preflight
            .headers()
            .get("access-control-allow-origin")
            .unwrap()
            .to_str()
            .unwrap(),
        "https://assistant.example"
    );
    let expose = preflight
        .headers()
        .get("access-control-expose-headers")
        .unwrap()
        .to_str()
        .unwrap();
    assert!(expose.contains("Mcp-Session-Id") && expose.contains("Mcp-Protocol-Version"));

    // 2. Mcp-Protocol-Version validation & echo + SSE id: framing + Last-Event-ID replay!
    let bad_pv = client
        .post(&mcp_url)
        .header("Authorization", format!("Bearer {tok}"))
        .header(HEADER_MCP_PROTOCOL_VERSION, "1999-01-01")
        .json(&json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_pv.status().as_u16(), 400);

    let init = client
        .post(&mcp_url)
        .header("Authorization", format!("Bearer {tok}"))
        .header("Origin", "https://assistant.example")
        .header(HEADER_CAISHEN_TOOLSETS, "daily")
        .json(&json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-03-26" } }))
        .send()
        .await
        .unwrap();
    assert_eq!(init.status().as_u16(), 200);
    assert_eq!(
        init.headers()
            .get(HEADER_MCP_PROTOCOL_VERSION)
            .unwrap()
            .to_str()
            .unwrap(),
        "2025-03-26"
    );
    let sid = init
        .headers()
        .get(HEADER_MCP_SESSION_ID)
        .unwrap()
        .to_str()
        .unwrap()
        .to_string();

    // Daily toolset honored via X-Caishen-Toolsets header!
    let daily_list: Value = mcp_post(
        &client,
        &mcp_url,
        tok,
        Some(&sid),
        json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {} }),
    )
    .await
    .json()
    .await
    .unwrap();
    assert_eq!(
        daily_list["result"]["tools"].as_array().unwrap().len(),
        DAILY_TOOL_COUNT
    );

    // Call enable_toolset with Accept: text/event-stream to verify id: frames on BOTH pending
    // notification AND reply, then open GET /mcp with Last-Event-ID: 0 and verify replay!
    let sse_post = client
        .post(&mcp_url)
        .header("Authorization", format!("Bearer {tok}"))
        .header(HEADER_MCP_SESSION_ID, &sid)
        .header("Accept", "text/event-stream")
        .json(&json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": { "name": "enable_toolset", "arguments": { "toolset": "core" } }
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(sse_post.status().as_u16(), 200);
    let sse_post_body = sse_post.text().await.unwrap();
    assert!(
        sse_post_body.contains("id: 1\nevent: message")
            && sse_post_body.contains("notifications/tools/list_changed")
            && sse_post_body.contains("id: 2\nevent: message"),
        "expected id: frames on both pending notification and reply in SSE POST response, got: {sse_post_body}"
    );

    let mut sse_get = client
        .get(&mcp_url)
        .header("Authorization", format!("Bearer {tok}"))
        .header(HEADER_MCP_SESSION_ID, &sid)
        .header(HEADER_LAST_EVENT_ID, "0")
        .send()
        .await
        .unwrap();
    assert_eq!(sse_get.status().as_u16(), 200);
    let mut collected = String::new();
    for _ in 0..4 {
        if let Ok(Some(chunk)) = tokio::time::timeout(Duration::from_millis(250), sse_get.chunk()).await.unwrap_or(Ok(None)) {
            collected.push_str(&String::from_utf8_lossy(&chunk));
            if collected.contains("notifications/tools/list_changed") {
                break;
            }
        }
    }
    assert!(
        collected.contains("id: 1") && collected.contains("notifications/tools/list_changed"),
        "expected SSE replay with id: 1 and list_changed, got: {collected}"
    );
    drop(sse_get);

    // 3. Idle TTL expiration: wait >1s -> session expires -> 404!
    tokio::time::sleep(Duration::from_millis(1200)).await;
    let expired_session = mcp_post(
        &client,
        &mcp_url,
        tok,
        Some(&sid),
        json!({ "jsonrpc": "2.0", "id": 4, "method": "ping" }),
    )
    .await;
    assert_eq!(expired_session.status().as_u16(), 404);

    // 4. Rate limiter: reveal_secret cap (2/min -> 3rd returns 429) AND auth failure burst (3 -> 4th returns 429)!
    for i in 0..3 {
        let r = mcp_post(
            &client,
            &mcp_url,
            tok,
            None,
            json!({
                "jsonrpc": "2.0",
                "id": 10 + i,
                "method": "tools/call",
                "params": { "name": "reveal_secret", "arguments": { "entity": "account", "id": 1, "field": "secret_note" } }
            }),
        )
        .await;
        if i < 2 {
            assert_eq!(r.status().as_u16(), 200);
        } else {
            assert_eq!(r.status().as_u16(), 429);
            assert!(r.headers().get("retry-after").is_some());
        }
    }

    for i in 0..4 {
        let bad = client
            .post(&mcp_url)
            .header("X-Forwarded-For", "198.51.100.77")
            .header("Authorization", "Bearer wrong-token")
            .json(&json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" }))
            .send()
            .await
            .unwrap();
        if i < 3 {
            assert_eq!(bad.status().as_u16(), 401);
        } else {
            assert_eq!(bad.status().as_u16(), 429);
            assert!(bad.headers().get("retry-after").is_some());
        }
    }

    handle.shutdown().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn multi_book_alias_routing_and_wave_b_host_rpc_parity() {
    let tmp = tempfile::tempdir().unwrap();
    let pass_a = tmp.path().join("pass-a.txt");
    let pass_b = tmp.path().join("pass-b.txt");
    fs::write(&pass_a, "personal-book-pass-1234\n").unwrap();
    fs::write(&pass_b, "business-book-pass-5678\n").unwrap();

    let books_cfg = tmp.path().join("books.json");
    fs::write(
        &books_cfg,
        serde_json::to_string_pretty(&json!([
            {
                "alias": "personal",
                "book_dir": tmp.path().join("book-personal"),
                "passphrase_file": pass_a,
                "time_zone": "UTC"
            },
            {
                "alias": "business",
                "book_dir": tmp.path().join("book-business"),
                "passphrase_file": pass_b,
                "time_zone": "UTC"
            }
        ]))
        .unwrap(),
    )
    .unwrap();

    let tok = "multibook-host-token-1234";
    let options = HostRuntimeOptions {
        books_config: Some(books_cfg),
        ..Default::default()
    };
    let handle = run_host_with_options_for_test(
        loopback_host_cfg(&tmp, "primary-book"),
        options,
        "primary-pass-1234",
        Some(tok),
        Some(Date::from_ymd(2026, 6, 15)),
    )
    .await
    .unwrap();
    let base = format!("http://{}", handle.addr());
    let client = reqwest::Client::new();

    // Create distinct people in /books/personal/mcp vs /books/business/mcp and verify isolation!
    let _ = mcp_post(
        &client,
        &format!("{base}/books/personal/mcp"),
        tok,
        None,
        json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": { "name": "manage_people", "arguments": { "action": "create", "legal_name": "Personal Owner", "preferred_name": "Personal", "kind": "adult" } }
        }),
    )
    .await;
    let biz_people: Value = mcp_post(
        &client,
        &format!("{base}/books/business/mcp"),
        tok,
        None,
        json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": { "name": "manage_people", "arguments": { "action": "list" } }
        }),
    )
    .await
    .json()
    .await
    .unwrap();
    assert_eq!(biz_people["result"]["structuredContent"]["count"], json!(0));

    let unknown_alias = mcp_post(
        &client,
        &format!("{base}/books/nonexistent/mcp"),
        tok,
        None,
        json!({ "jsonrpc": "2.0", "id": 3, "method": "ping" }),
    )
    .await;
    assert_eq!(unknown_alias.status().as_u16(), 404);

    // Smoke-test Wave B shared Host RPCs over /api/v1/rpc/* directly (verifying desktop/mobile wire contract).
    let rpc_post = |method: &str, body: Value| {
        let url = format!("{base}/api/v1/rpc/{method}");
        client
            .post(url)
            .header("Authorization", format!("Bearer {tok}"))
            .header(HEADER_SCHEMA_VERSION, SCHEMA_VERSION.to_string())
            .json(&body)
            .send()
    };

    let p: Value = rpc_post(
        "create_person",
        json!({ "legal_name": "RPC Tester", "preferred_name": "Tester", "kind": "adult", "color": null, "relationship": null }),
    )
    .await
    .unwrap()
    .json()
    .await
    .unwrap();
    let pid = p["id"].as_i64().unwrap();

    let acc: Value = rpc_post(
        "create_account",
        json!({
            "name": "RPC Card",
            "kind": "credit_card",
            "subtype": null,
            "primary_owner_id": pid,
            "additional_owner_ids": [],
            "currency": "USD",
            "bucket": null,
            "credit_limit": 500_000,
            "annual_fee": 0,
            "due_day": null,
            "statement_close_day": null,
            "login_url": null,
            "login_username": null,
            "notes": null,
            "secret_note": null,
            "last4": null,
            "business": false
        }),
    )
    .await
    .unwrap()
    .json()
    .await
    .unwrap();
    let aid = acc["id"].as_i64().unwrap();

    let noted: Value = rpc_post(
        "update_account_notes",
        json!({ "account_id": aid, "notes": "Card note via RPC", "expected_version": acc["version"] }),
    )
    .await
    .unwrap()
    .json()
    .await
    .unwrap();
    assert_eq!(noted["notes"], json!("Card note via RPC"));

    let sub: Value = rpc_post(
        "create_signup_bonus",
        json!({
            "input": {
                "account_id": aid,
                "title": "RPC Bonus",
                "started_on": "2026-06-01",
                "window_days": 90,
                "reward_kind": "cash",
                "reward_cash_minor": 20_000,
                "reward_currency": "USD",
                "requirements": [{ "kind": "spend", "target_amount_minor": 100_000, "currency_code": "USD" }]
            }
        }),
    )
    .await
    .unwrap()
    .json()
    .await
    .unwrap();
    assert_eq!(sub["title"], json!("RPC Bonus"));

    let health: Value = rpc_post("book_health_check", json!({}))
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(health["healthy"], json!(true));

    let mcp_info: Value = rpc_post("get_mcp_info", json!({}))
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(mcp_info["tool_count"], json!(CORE_TOOL_COUNT));

    handle.shutdown().await;
}
