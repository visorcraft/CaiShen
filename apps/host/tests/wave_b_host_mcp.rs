use std::fs;
use std::net::{IpAddr, Ipv4Addr};
use std::time::Duration;

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use caishen_core::{Book, Date, SCHEMA_VERSION};
use caishen_host::{
    run_host_with_options_for_test, sha256_bytes, sha256_hex, HostConfig, HostRuntimeOptions,
    OAuthConfig, OAuthState, ProxyTrustPolicy, RateLimitConfig, HEADER_CAISHEN_TOOLSETS,
    HEADER_LAST_EVENT_ID, HEADER_MCP_PROTOCOL_VERSION, HEADER_MCP_SESSION_ID,
    HEADER_SCHEMA_VERSION,
};
use caishen_mcp::{
    action_required_scope, find_tool, McpScope, CORE_TOOL_COUNT, DAILY_TOOL_COUNT,
    READONLY_TOOL_COUNT,
};
use serde_json::{json, Value};

const ISSUER: &str = "https://ledger.example.invalid";
const PROTECTED_RESOURCE: &str = "/.well-known/oauth-protected-resource";
const BOOK_PASSPHRASE: &str = "qa-verify-book-passphrase";
const ADMIN_SECRET: &str = "qa-verify-oauth-admin-secret";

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

fn rpc_request(id: u64, method: &str, params: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params })
}

fn tool_call(id: u64, tool: &str, arguments: Value) -> Value {
    rpc_request(
        id,
        "tools/call",
        json!({ "name": tool, "arguments": arguments }),
    )
}

async fn expect_json(response: reqwest::Response, status: u16) -> Value {
    let actual_status = response.status().as_u16();
    let body = response.text().await.unwrap();
    assert_eq!(actual_status, status, "{body}");
    serde_json::from_str(&body).unwrap()
}

fn assert_throttled(response: &reqwest::Response) {
    assert_eq!(response.status().as_u16(), 429);
    let retry_after = response.headers()["retry-after"].to_str().unwrap();
    assert!(retry_after.parse::<u64>().unwrap() > 0);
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
    let tok_no_rpc = "qa-verify-token-no-rpc";
    let tok_rpc = "qa-verify-token-rpc";
    let tok_expired = "token-expired-4444";
    let tok_reloaded = "token-reloaded-5555";

    let initial_tokens = json!([
        {
            "id": "qa-verify-safe",
            "sha256_hex": sha256_hex(tok_safe.as_bytes()),
            "allowed_toolsets": ["readonly", "core"]
        },
        {
            "id": "qa-verify-readonly",
            "sha256_hex": sha256_hex(tok_ro.as_bytes()),
            "scopes": ["ledger:read"],
            "allowed_toolsets": ["readonly"]
        },
        {
            "id": "qa-verify-privileged",
            "sha256_hex": sha256_hex(tok_priv.as_bytes()),
            "scopes": ["ledger:read", "ledger:write", "ledger:delete", "ledger:secrets", "ledger:admin"]
        },
        {
            "id": "qa-verify-expired",
            "sha256_hex": sha256_hex(tok_expired.as_bytes()),
            "expires_at": "2020-01-01T00:00:00Z"
        },
        {
            "id": "qa-verify-no-rpc",
            "sha256_hex": sha256_hex(tok_no_rpc.as_bytes()),
            "scopes": ["ledger:read"],
            "allow_rpc": false
        },
        {
            "id": "qa-verify-rpc",
            "sha256_hex": sha256_hex(tok_rpc.as_bytes()),
            "allow_rpc": true
        }
    ]);
    fs::write(
        &tokens_path,
        serde_json::to_string_pretty(&initial_tokens).unwrap(),
    )
    .unwrap();

    let options = HostRuntimeOptions {
        tokens_file: Some(tokens_path.clone()),
        rate_limit: RateLimitConfig {
            reveal_secret_per_min: 2,
            ..Default::default()
        },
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
                "arguments": { "action": "create", "legal_name": "qa-verify-person", "preferred_name": "qa-verify-owner", "kind": "adult" }
            }
        }),
    )
    .await
    .json()
    .await
    .unwrap();
    assert_eq!(created_p["result"]["isError"], json!(false));
    let pid = created_p["result"]["structuredContent"]["id"]
        .as_i64()
        .unwrap();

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

    for token in [tok_safe, tok_no_rpc] {
        let ping = expect_json(
            mcp_post(
                &client,
                &mcp_url,
                token,
                None,
                rpc_request(20, "ping", json!({})),
            )
            .await,
            200,
        )
        .await;
        assert!(ping.get("result").is_some());
        let status = client
            .get(format!("{base}/api/v1/status"))
            .bearer_auth(token)
            .send()
            .await
            .unwrap();
        assert_eq!(status.status().as_u16(), 200);
        for path in ["/api/v1/rpc/list_people", "/api/v1/commands/compact"] {
            let denied = expect_json(
                client
                    .post(format!("{base}{path}"))
                    .bearer_auth(token)
                    .header(HEADER_SCHEMA_VERSION, SCHEMA_VERSION.to_string())
                    .json(&json!({}))
                    .send()
                    .await
                    .unwrap(),
                403,
            )
            .await;
            assert_eq!(denied["code"], "mcp_token_rpc_forbidden", "{path}");
        }
    }

    let rpc = |method: &str| {
        client
            .post(format!("{base}/api/v1/rpc/{method}"))
            .bearer_auth(tok_rpc)
    };
    let people = expect_json(
        rpc("list_people")
            .header(HEADER_SCHEMA_VERSION, SCHEMA_VERSION.to_string())
            .json(&json!({}))
            .send()
            .await
            .unwrap(),
        200,
    )
    .await;
    assert_eq!(people[0]["id"], pid);
    let person = json!({ "legal_name": "qa-verify-rpc-person", "preferred_name": "qa-verify-rpc-owner", "kind": "adult" });
    let missing_schema = expect_json(
        rpc("create_person").json(&person).send().await.unwrap(),
        400,
    )
    .await;
    assert_eq!(missing_schema["code"], "missing_schema_version_header");
    let created = expect_json(
        rpc("create_person")
            .header(HEADER_SCHEMA_VERSION, SCHEMA_VERSION.to_string())
            .json(&person)
            .send()
            .await
            .unwrap(),
        200,
    )
    .await;
    assert_eq!(created["legal_name"], person["legal_name"]);

    for (tok, path, body) in [
        (
            tok_safe,
            "/api/v1/rpc/export_csv",
            json!({ "register": "account", "include_secrets": true }),
        ),
        (
            tok_safe,
            "/api/v1/rpc/reveal_secret",
            json!({ "entity": "account", "id": aid, "field": "secret_note" }),
        ),
        (
            tok_safe,
            "/api/v1/rpc/move_secret_note_to_notes",
            json!({ "account_id": aid }),
        ),
        (
            tok_priv,
            "/api/v1/rpc/reveal_secret",
            json!({ "entity": "account", "id": aid, "field": "secret_note" }),
        ),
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
                    "passphrase_file": "qa-verify-passphrase.txt"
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

    let full_catalog = expect_json(
        mcp_post(
            &client,
            &mcp_url,
            tok_priv,
            None,
            rpc_request(21, "tools/list", json!({})),
        )
        .await,
        200,
    )
    .await;
    let full_tools = full_catalog["result"]["tools"].as_array().unwrap();
    assert_eq!(full_tools.len(), CORE_TOOL_COUNT);
    for tool in full_tools {
        let properties = &tool["inputSchema"]["properties"];
        for key in [
            "local_path",
            "output_path",
            "path",
            "book_dir",
            "passphrase_file",
        ] {
            assert!(
                properties.get(key).is_none(),
                "{} advertises {key}",
                tool["name"]
            );
        }
        if let Some(actions) = properties["action"]["enum"].as_array() {
            for action in [
                "verify_backup",
                "list_recent_books",
                "open_book",
                "create_book",
                "lock_book",
                "rekey_book",
            ] {
                assert!(
                    !actions.contains(&json!(action)),
                    "{} advertises {action}",
                    tool["name"]
                );
            }
        }
    }
    let lock = expect_json(
        mcp_post(
            &client,
            &mcp_url,
            tok_priv,
            None,
            tool_call(22, "manage_book", json!({"action": "lock_book"})),
        )
        .await,
        200,
    )
    .await;
    assert_eq!(
        lock["result"]["structuredContent"]["error"]["code"],
        "local_stdio_only"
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

    let list = rpc_request(1, "tools/list", json!({}));
    let switch = tool_call(2, "enable_toolset", json!({"toolset": "core"}));
    let readonly = |token: &str| {
        client
            .post(&mcp_url)
            .bearer_auth(token)
            .header(HEADER_CAISHEN_TOOLSETS, "readonly")
    };
    let catalog = expect_json(readonly(tok_safe).json(&list).send().await.unwrap(), 200).await;
    let tools = catalog["result"]["tools"].as_array().unwrap();
    assert_eq!(tools.len(), 14);
    // Compare action lists with the catalog available to a read-only token.
    assert_eq!(catalog["result"]["tools"], list_ro["result"]["tools"]);
    for tool in tools {
        assert_eq!(
            tool["annotations"]["readOnlyHint"], true,
            "{}",
            tool["name"]
        );
        if let Some(actions) = tool["inputSchema"]["properties"]["action"]["enum"].as_array() {
            let definition = find_tool(tool["name"].as_str().unwrap()).unwrap();
            for action in actions {
                assert_eq!(
                    action_required_scope(definition, action.as_str().unwrap()),
                    Some(McpScope::LedgerRead),
                    "{} advertises {action}",
                    tool["name"]
                );
            }
        }
    }
    let created = expect_json(
        readonly(tok_safe)
            .json(&tool_call(
                3,
                "manage_people",
                json!({"action": "create", "legal_name": "qa-verify-blocked", "kind": "adult"}),
            ))
            .send()
            .await
            .unwrap(),
        200,
    )
    .await;
    assert_eq!(
        created["result"]["structuredContent"]["error"]["code"],
        "action_not_in_toolset"
    );

    let session = readonly(tok_safe)
        .json(&rpc_request(
            4,
            "initialize",
            json!({"protocolVersion": "2025-03-26"}),
        ))
        .send()
        .await
        .unwrap();
    assert_eq!(session.status().as_u16(), 200);
    let sid = session.headers()[HEADER_MCP_SESSION_ID].to_str().unwrap();
    let switched = expect_json(
        mcp_post(&client, &mcp_url, tok_safe, Some(sid), switch.clone()).await,
        200,
    )
    .await;
    assert_eq!(switched["result"]["isError"], false);
    let core = expect_json(
        mcp_post(&client, &mcp_url, tok_safe, Some(sid), list).await,
        200,
    )
    .await;
    assert_eq!(core["result"]["tools"], list_safe["result"]["tools"]);
    let forbidden = expect_json(readonly(tok_ro).json(&switch).send().await.unwrap(), 200).await;
    assert_eq!(
        forbidden["result"]["structuredContent"]["error"]["code"],
        "toolset_forbidden"
    );

    let reveal = |id| {
        tool_call(
            id,
            "reveal_secret",
            json!({
                "entity": "account", "id": aid, "field": "secret_note"
            }),
        )
    };
    let oversized = Value::Array((1..=65).map(reveal).collect());
    let rejected = expect_json(
        mcp_post(&client, &mcp_url, tok_priv, None, oversized).await,
        400,
    )
    .await;
    assert_eq!(rejected["jsonrpc"], "2.0");
    assert_eq!(rejected["id"], Value::Null);
    assert_eq!(rejected["error"]["code"], -32600);

    let pings = Value::Array(
        (1..=64)
            .map(|id| rpc_request(id, "ping", json!({})))
            .collect(),
    );
    let replies = expect_json(
        mcp_post(&client, &mcp_url, tok_priv, None, pings).await,
        200,
    )
    .await;
    let replies = replies.as_array().unwrap();
    assert_eq!(replies.len(), 64);
    for id in 1..=64 {
        assert!(replies
            .iter()
            .any(|reply| reply["id"] == id && reply["result"] == json!({})));
    }

    let attachment = "qa-verify-attachment payload";
    let uploaded = expect_json(
        mcp_post(
            &client,
            &mcp_url,
            tok_safe,
            None,
            tool_call(
                5,
                "manage_attachments",
                json!({
                    "action": "upload", "record_table": "account", "record_id": aid,
                    "filename": "qa-verify-attachment.txt", "mime_type": "text/plain",
                    "bytes_base64": caishen_core::encode_base64(attachment.as_bytes()),
                }),
            ),
        )
        .await,
        200,
    )
    .await;
    assert_eq!(uploaded["result"]["isError"], false, "{uploaded}");
    let attachment_id = uploaded["result"]["structuredContent"]["id"]
        .as_i64()
        .unwrap();
    let read = tool_call(
        7,
        "manage_attachments",
        json!({"action": "read", "attachment_id": attachment_id}),
    );

    // Exercise both response encodings while spending exactly two reveal_secret requests.
    for accept in ["application/json", "text/event-stream"] {
        for request in [reveal(6), read.clone()] {
            let id = request["id"].clone();
            let response = client
                .post(&mcp_url)
                .bearer_auth(tok_priv)
                .header("Accept", accept)
                .json(&request)
                .send()
                .await
                .unwrap();
            assert_eq!(response.status().as_u16(), 200);
            assert_eq!(
                response.headers()["content-type"]
                    .to_str()
                    .unwrap()
                    .split(';')
                    .next(),
                Some(accept)
            );
            let body = response.text().await.unwrap();
            let payload = if accept == "text/event-stream" {
                assert!(body.starts_with("event: message\n"));
                body.lines()
                    .find_map(|line| line.strip_prefix("data: "))
                    .unwrap()
            } else {
                &body
            };
            let reply: Value = serde_json::from_str(payload).unwrap();
            assert_eq!(reply["id"], id);
            assert_eq!(reply["result"]["isError"], false, "{reply}");
            if id == 6 {
                assert_eq!(
                    reply["result"]["structuredContent"]["value"],
                    "host-secret-pin-555"
                );
            } else {
                assert_eq!(
                    reply["result"]["structuredContent"]["delivery"],
                    "text_preview"
                );
                assert_eq!(reply["result"]["content"][0]["text"], attachment);
            }
        }
    }
    assert_throttled(&mcp_post(&client, &mcp_url, tok_priv, None, reveal(8)).await);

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
    assert!(audit_str.contains("qa-verify-safe"));
    assert!(audit_str.contains("qa-verify-privileged"));

    // 5. Hot-reload CAISHEN_TOKENS_FILE picks up newly added token!
    let updated_tokens = json!([
        {
            "id": "qa-verify-reloaded",
            "sha256_hex": sha256_hex(tok_reloaded.as_bytes()),
            "scopes": ["ledger:read"]
        }
    ]);
    fs::write(
        &tokens_path,
        serde_json::to_string_pretty(&updated_tokens).unwrap(),
    )
    .unwrap();
    assert_eq!(handle.token_registry().reload_tokens_file().unwrap(), 1);

    let mut duplicate_tokens = initial_tokens;
    duplicate_tokens[1]["sha256_hex"] = duplicate_tokens[0]["sha256_hex"].clone();
    fs::write(&tokens_path, duplicate_tokens.to_string()).unwrap();
    let error = handle.token_registry().reload_tokens_file().unwrap_err();
    assert!(error.contains("duplicate sha256_hex"), "{error}");

    let reloaded_ok = mcp_post(
        &client,
        &mcp_url,
        tok_reloaded,
        None,
        json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" }),
    )
    .await;
    assert_eq!(reloaded_ok.status().as_u16(), 200);
    let old = mcp_post(
        &client,
        &mcp_url,
        tok_safe,
        None,
        rpc_request(1, "ping", json!({})),
    )
    .await;
    assert_eq!(old.status().as_u16(), 401);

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
            oauth_authorize_fail_burst: 2,
            oauth_authorize_fail_refill_secs: 60,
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
        www.contains("resource_metadata=\"https://ledger.example.invalid/.well-known/oauth-protected-resource/mcp\""),
        "unexpected WWW-Authenticate: {www}"
    );

    // 2. RFC 9728 & RFC 8414 discovery endpoints!

    for suffix in ["", "/mcp"] {
        let prm = expect_json(
            client
                .get(format!("{base}{PROTECTED_RESOURCE}{suffix}"))
                .send()
                .await
                .unwrap(),
            200,
        )
        .await;
        assert_eq!(prm["resource"], format!("{ISSUER}/mcp"));
    }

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
    let redirect_uri = "https://client.example.com/callback";
    let dcr: Value = client
        .post(format!("{base}/oauth/register"))
        .json(&json!({
            "client_name": "qa-verify-oauth-client",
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
        csp.contains("form-action 'self' https://client.example.com"),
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
        auth_post2
            .headers()
            .get("location")
            .unwrap()
            .to_str()
            .unwrap(),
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
                "arguments": { "action": "create", "legal_name": "qa-verify-oauth-person", "preferred_name": "qa-verify-oauth-owner", "kind": "adult" }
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
    assert!(
        actor.starts_with("oauth:"),
        "expected oauth actor_token_id, got {actor}"
    );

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
    assert_eq!(
        statuses,
        vec![401, 401, 429],
        "expected OAuth brute-force 429 throttle"
    );
    assert!(
        saw_retry_after,
        "expected Retry-After header on OAuth 429 response"
    );

    handle.shutdown().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn origin_cors_ttl_sessions_sse_last_event_id_and_rate_limiting() {
    let tmp = tempfile::tempdir().unwrap();
    let tok = "hardening-test-token-1234";
    let options = HostRuntimeOptions {
        allowed_origins: vec!["https://client.example.com".to_string()],
        session_ttl_secs: 1,
        rate_limit: RateLimitConfig {
            auth_fail_burst: 3,
            auth_fail_refill_secs: 60,
            reveal_secret_per_min: 2,
            export_csv_per_min: 2,
            ..Default::default()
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
        .header("Origin", "https://other.example.com")
        .header("Authorization", format!("Bearer {tok}"))
        .json(&json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_orig.status().as_u16(), 403);

    let preflight = client
        .request(reqwest::Method::OPTIONS, &mcp_url)
        .header("Origin", "https://client.example.com")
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
        "https://client.example.com"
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
        .header("Origin", "https://client.example.com")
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
        if let Ok(Some(chunk)) = tokio::time::timeout(Duration::from_millis(250), sse_get.chunk())
            .await
            .unwrap_or(Ok(None))
        {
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
            .header("X-Forwarded-For", format!("198.51.100.{}", 70 + i))
            .header("X-Real-IP", format!("198.51.100.{}", 80 + i))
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
            "params": { "name": "manage_people", "arguments": { "action": "create", "legal_name": "qa-verify-personal-owner", "preferred_name": "qa-verify-personal", "kind": "adult" } }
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
        json!({ "legal_name": "qa-verify-rpc-tester", "preferred_name": "qa-verify-tester", "kind": "adult", "color": null, "relationship": null }),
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

fn book_alias(alias: &str, book_dir: &std::path::Path, passphrase_file: &std::path::Path) -> Value {
    json!({ "alias": alias, "book_dir": book_dir, "passphrase_file": passphrase_file })
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn oauth_protected_resources_match_hosted_aliases_and_issuer_path() {
    let tmp = tempfile::tempdir().unwrap();
    let passphrase_file = tmp.path().join("qa-verify-passphrase.txt");
    fs::write(&passphrase_file, BOOK_PASSPHRASE).unwrap();
    let admin_file = tmp.path().join("qa-verify-admin.txt");
    fs::write(&admin_file, ADMIN_SECRET).unwrap();
    let books_config = tmp.path().join("books.json");
    let aliases = ["household", "_corp", "-side"].map(|alias| {
        book_alias(
            alias,
            &tmp.path().join(format!("qa-verify-{alias}")),
            &passphrase_file,
        )
    });
    fs::write(&books_config, json!(aliases).to_string()).unwrap();
    let client = reqwest::Client::new();

    for issuer_path in [Some(""), Some("/caishen"), None] {
        let options = HostRuntimeOptions {
            books_config: Some(books_config.clone()),
            oauth_issuer: issuer_path.map(|path| format!("{ISSUER}{path}")),
            oauth_admin_secret_file: issuer_path.map(|_| admin_file.clone()),
            ..Default::default()
        };
        let handle = run_host_with_options_for_test(
            loopback_host_cfg(&tmp, "qa-verify-primary"),
            options,
            BOOK_PASSPHRASE,
            Some("qa-verify-host-token"),
            None,
        )
        .await
        .unwrap();
        let base = format!("http://{}", handle.addr());

        if let Some(path) = issuer_path {
            for (route, suffix) in [
                ("/mcp", "/mcp"),
                ("/books/household/mcp", "/books/household/mcp"),
                ("/books/_corp/mcp", "/books/_corp/mcp"),
                ("/books/-side/mcp", "/books/-side/mcp"),
                ("/books/unknown-alias/mcp", ""),
            ] {
                let response = client
                    .post(format!("{base}{route}"))
                    .json(&rpc_request(1, "ping", json!({})))
                    .send()
                    .await
                    .unwrap();
                assert_eq!(response.status().as_u16(), 401, "{route}");
                let expected = format!(
                    "Bearer resource_metadata=\"{ISSUER}{PROTECTED_RESOURCE}{path}{suffix}\""
                );
                assert_eq!(
                    response.headers()["www-authenticate"].to_str().unwrap(),
                    expected,
                    "{route}"
                );
            }

            for (suffix, resource) in [
                (String::new(), "/mcp"),
                (format!("{path}/mcp"), "/mcp"),
                (
                    format!("{path}/books/household/mcp"),
                    "/books/household/mcp",
                ),
                (format!("{path}/books/_corp/mcp"), "/books/_corp/mcp"),
                (format!("{path}/books/-side/mcp"), "/books/-side/mcp"),
            ] {
                let response = client
                    .get(format!("{base}{PROTECTED_RESOURCE}{suffix}"))
                    .send()
                    .await
                    .unwrap();
                let metadata = expect_json(response, 200).await;
                assert_eq!(metadata["resource"], format!("{ISSUER}{path}{resource}"));
            }

            for suffix in [
                "/books/unknown/mcp",
                "/mcp/",
                "/books/household/extra",
                "/books/a%2Fb/mcp",
            ] {
                let response = client
                    .get(format!("{base}{PROTECTED_RESOURCE}{path}{suffix}"))
                    .send()
                    .await
                    .unwrap();
                assert_eq!(response.status().as_u16(), 404, "{suffix}");
            }
        } else {
            for suffix in ["", "/mcp", "/books/household/mcp"] {
                let response = client
                    .get(format!("{base}{PROTECTED_RESOURCE}{suffix}"))
                    .send()
                    .await
                    .unwrap();
                assert_eq!(response.status().as_u16(), 404, "{suffix}");
            }
        }
        handle.shutdown().await;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn x_real_ip_canonicalizes_and_uses_loopback_for_ambiguous_headers() {
    let tmp = tempfile::tempdir().unwrap();
    let options = HostRuntimeOptions {
        proxy_trust: ProxyTrustPolicy::XRealIp,
        rate_limit: RateLimitConfig {
            auth_fail_burst: 1,
            auth_fail_refill_secs: 60,
            ..Default::default()
        },
        ..Default::default()
    };
    let handle = run_host_with_options_for_test(
        loopback_host_cfg(&tmp, "qa-verify-real-ip"),
        options,
        BOOK_PASSPHRASE,
        Some("qa-verify-host-token"),
        None,
    )
    .await
    .unwrap();
    let client = reqwest::Client::new();
    let request = || client.post(format!("http://{}/mcp", handle.addr()));
    for ip in ["198.51.100.10", "198.51.100.11"] {
        let response = request().header("X-Real-IP", ip).send().await.unwrap();
        assert_eq!(response.status().as_u16(), 401, "{ip}");
    }
    let mapped = request()
        .header("X-Real-IP", "::ffff:198.51.100.10")
        .send()
        .await
        .unwrap();
    assert_throttled(&mapped);

    let duplicate = request()
        .header("X-Real-IP", "198.51.100.10")
        .header("X-Real-IP", "198.51.100.11")
        .send()
        .await
        .unwrap();
    assert_eq!(duplicate.status().as_u16(), 401);
    let malformed = request()
        .header("X-Real-IP", "garbage")
        .send()
        .await
        .unwrap();
    assert_throttled(&malformed);
    assert_throttled(&request().send().await.unwrap());
    handle.shutdown().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn forwarded_for_uses_rightmost_ip_and_rejects_malformed_rightmost() {
    let tmp = tempfile::tempdir().unwrap();
    let options = HostRuntimeOptions {
        proxy_trust: ProxyTrustPolicy::XForwardedForRightmost,
        rate_limit: RateLimitConfig {
            auth_fail_burst: 1,
            auth_fail_refill_secs: 60,
            ..Default::default()
        },
        ..Default::default()
    };
    let handle = run_host_with_options_for_test(
        loopback_host_cfg(&tmp, "qa-verify-forwarded-for"),
        options,
        BOOK_PASSPHRASE,
        Some("qa-verify-host-token"),
        None,
    )
    .await
    .unwrap();
    let client = reqwest::Client::new();
    let request = || client.post(format!("http://{}/mcp", handle.addr()));
    for forwarded in ["1.2.3.4, 198.51.100.20", "1.2.3.4, 198.51.100.21"] {
        let response = request()
            .header("X-Forwarded-For", forwarded)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status().as_u16(), 401, "{forwarded}");
    }
    let same_rightmost = request()
        .header("X-Forwarded-For", "9.8.7.6, 198.51.100.20")
        .send()
        .await
        .unwrap();
    assert_throttled(&same_rightmost);

    let malformed = request()
        .header("X-Forwarded-For", "198.51.100.20, garbage")
        .send()
        .await
        .unwrap();
    assert_eq!(malformed.status().as_u16(), 401);
    assert_throttled(&request().send().await.unwrap());
    handle.shutdown().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn oauth_endpoint_budgets_are_per_ip_and_tokens_have_configured_ttl() {
    let tmp = tempfile::tempdir().unwrap();
    let admin_file = tmp.path().join("qa-verify-admin.txt");
    fs::write(&admin_file, ADMIN_SECRET).unwrap();
    let options = HostRuntimeOptions {
        oauth_issuer: Some(ISSUER.to_string()),
        oauth_admin_secret_file: Some(admin_file),
        oauth_token_ttl_secs: 900,
        proxy_trust: ProxyTrustPolicy::XRealIp,
        rate_limit: RateLimitConfig {
            oauth_authorize_fail_burst: 1,
            oauth_authorize_fail_refill_secs: 60,
            oauth_register_per_min: 1,
            oauth_token_per_min: 1,
            ..Default::default()
        },
        ..Default::default()
    };
    let handle = run_host_with_options_for_test(
        loopback_host_cfg(&tmp, "qa-verify-oauth-limits"),
        options,
        BOOK_PASSPHRASE,
        None,
        None,
    )
    .await
    .unwrap();
    let base = format!("http://{}", handle.addr());
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .unwrap();
    let post = |endpoint: &str, ip: &str| {
        client
            .post(format!("{base}/oauth/{endpoint}"))
            .header("X-Real-IP", ip)
    };
    let redirect_uri = "https://client.example.com/callback";
    let verifier = "qa-verify-s256-code-verifier-for-per-ip-oauth-tests-0123456789";
    let challenge = URL_SAFE_NO_PAD.encode(sha256_bytes(verifier.as_bytes()));
    let scopes = [
        "ledger:read",
        "ledger:write",
        "ledger:delete",
        "ledger:secrets",
        "ledger:admin",
    ];

    for (ip_a, ip_b) in [
        ("198.51.100.10", "198.51.100.11"),
        ("198.51.100.30", "198.51.100.31"),
    ] {
        let registration = json!({
            "client_name": "qa-verify-oauth-limits",
            "redirect_uris": [redirect_uri],
        });
        let registered = post("register", ip_a)
            .json(&registration)
            .send()
            .await
            .unwrap();
        assert_eq!(registered.status().as_u16(), 201);
        let limited = post("register", ip_a)
            .header("Content-Type", "application/json")
            .body("{")
            .send()
            .await
            .unwrap();
        assert_throttled(&limited);
        let registered = expect_json(
            post("register", ip_b)
                .json(&registration)
                .send()
                .await
                .unwrap(),
            201,
        )
        .await;
        let client_id = registered["client_id"].as_str().unwrap();

        let authorize = |ip: &str, secret: &str| {
            let ip = ip.to_owned();
            let secret = secret.to_owned();
            let challenge = &challenge;
            let base = &base;
            let client = &client;
            let post = &post;
            async move {
                let consent = client
                    .get(format!("{base}/oauth/authorize"))
                    .header("X-Real-IP", &ip)
                    .query(&[
                        ("response_type", "code"),
                        ("client_id", client_id),
                        ("redirect_uri", redirect_uri),
                        ("code_challenge", challenge.as_str()),
                        ("code_challenge_method", "S256"),
                    ])
                    .send()
                    .await
                    .unwrap();
                assert_eq!(consent.status().as_u16(), 200);
                let html = consent.text().await.unwrap();
                let csrf = html
                    .split_once(r#"name="csrf_token" value=""#)
                    .unwrap()
                    .1
                    .split_once('"')
                    .unwrap()
                    .0;
                post("authorize", &ip)
                    .form(&[
                        ("csrf_token", csrf),
                        ("client_id", client_id),
                        ("redirect_uri", redirect_uri),
                        ("code_challenge", challenge.as_str()),
                        ("code_challenge_method", "S256"),
                        ("scope", &scopes.join(" ")),
                        ("admin_secret", &secret),
                    ])
                    .send()
                    .await
                    .unwrap()
            }
        };
        let bad_admin = authorize(ip_a, "qa-verify-wrong-admin-secret").await;
        assert_eq!(bad_admin.status().as_u16(), 401);
        let limited = authorize(ip_a, "qa-verify-wrong-admin-secret").await;
        assert_throttled(&limited);
        let approved = authorize(ip_b, ADMIN_SECRET).await;
        assert_eq!(approved.status().as_u16(), 302);
        let redirect =
            reqwest::Url::parse(approved.headers()["location"].to_str().unwrap()).unwrap();
        let code = redirect
            .query_pairs()
            .find(|(key, _)| key == "code")
            .unwrap()
            .1;

        let first_token_attempt = post("token", ip_a).json(&json!({})).send().await.unwrap();
        assert_eq!(first_token_attempt.status().as_u16(), 400);
        let exchange = json!({
            "grant_type": "authorization_code",
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "code": code,
            "code_verifier": verifier,
        });
        let limited = post("token", ip_a).json(&exchange).send().await.unwrap();
        assert_throttled(&limited);
        let issued = expect_json(
            post("token", ip_b).json(&exchange).send().await.unwrap(),
            200,
        )
        .await;
        assert_eq!(issued["expires_in"], 900);
        let granted: Vec<_> = issued["scope"]
            .as_str()
            .unwrap()
            .split_whitespace()
            .collect();
        assert_eq!(granted.len(), scopes.len());
        assert!(scopes.iter().all(|scope| granted.contains(scope)));

        let access_token = issued["access_token"].as_str().unwrap();
        let ping = expect_json(
            mcp_post(
                &client,
                &format!("{base}/mcp"),
                access_token,
                None,
                rpc_request(1, "ping", json!({})),
            )
            .await,
            200,
        )
        .await;
        assert_eq!(ping["result"], json!({}));
        let denied = expect_json(
            client
                .post(format!("{base}/api/v1/rpc/list_people"))
                .bearer_auth(access_token)
                .header(HEADER_SCHEMA_VERSION, SCHEMA_VERSION.to_string())
                .json(&json!({}))
                .send()
                .await
                .unwrap(),
            403,
        )
        .await;
        assert_eq!(denied["code"], "mcp_token_rpc_forbidden");
    }

    handle.shutdown().await;
}

#[test]
fn oauth_token_ttl_bounds_are_inclusive() {
    for ttl in [59, 60, 86_400, 86_401] {
        let state = OAuthState::new(OAuthConfig {
            issuer: ISSUER.to_string(),
            admin_secret: ADMIN_SECRET.as_bytes().to_vec().into(),
            token_ttl_secs: ttl,
        });
        if matches!(ttl, 60 | 86_400) {
            assert!(state.is_ok(), "TTL {ttl}");
        } else {
            let Err(error) = state else {
                panic!("accepted TTL {ttl}")
            };
            assert!(error.contains("OAuth token TTL must be between"), "{error}");
        }
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn book_alias_preflight_rejects_collisions_before_creating_primary() {
    let tmp = tempfile::tempdir().unwrap();
    let cfg_path = tmp.path().join("books.json");
    let primary = tmp.path().join("qa-verify-primary");
    let first = tmp.path().join("qa-verify-first");
    let second = tmp.path().join("qa-verify-second");
    let passphrase = tmp.path().join("qa-verify-passphrase.txt");
    fs::write(&passphrase, BOOK_PASSPHRASE).unwrap();

    for (entries, expected_error) in [
        (
            vec![
                book_alias("household", &first, &passphrase),
                book_alias(" household ", &second, &passphrase),
            ],
            "duplicate book alias 'household'",
        ),
        (
            vec![book_alias("household", &primary.join("."), &passphrase)],
            "primary/alias path collision",
        ),
        (
            vec![
                book_alias("household", &first, &passphrase),
                book_alias("_corp", &first.join("."), &passphrase),
            ],
            "alias/alias path collision",
        ),
    ] {
        fs::write(&cfg_path, json!(entries).to_string()).unwrap();
        let options = HostRuntimeOptions {
            books_config: Some(cfg_path.clone()),
            ..Default::default()
        };
        let result = run_host_with_options_for_test(
            loopback_host_cfg(&tmp, "qa-verify-primary"),
            options,
            BOOK_PASSPHRASE,
            Some("qa-verify-host-token"),
            None,
        )
        .await;
        let Err(error) = result else {
            panic!("host accepted {expected_error}")
        };
        assert!(error.contains(expected_error), "{error}");
        assert!(!primary.exists());
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn failed_alias_startup_releases_primary_and_previously_opened_books() {
    let tmp = tempfile::tempdir().unwrap();
    let cfg_path = tmp.path().join("books.json");
    let first = tmp.path().join("qa-verify-first");
    let valid_passphrase = tmp.path().join("qa-verify-passphrase.txt");
    let missing_passphrase = tmp.path().join("qa-verify-missing-passphrase.txt");
    fs::write(&valid_passphrase, BOOK_PASSPHRASE).unwrap();
    let entries = [
        book_alias("household", &first, &valid_passphrase),
        book_alias(
            "_corp",
            &tmp.path().join("qa-verify-second"),
            &missing_passphrase,
        ),
    ];
    fs::write(&cfg_path, json!(entries).to_string()).unwrap();
    let cfg = loopback_host_cfg(&tmp, "qa-verify-primary");
    let primary = cfg.book_dir.clone();
    let options = HostRuntimeOptions {
        books_config: Some(cfg_path),
        ..Default::default()
    };

    let result = run_host_with_options_for_test(
        cfg,
        options,
        BOOK_PASSPHRASE,
        Some("qa-verify-host-token"),
        None,
    )
    .await;
    let Err(error) = result else {
        panic!("host accepted a missing alias passphrase file")
    };
    assert!(error.contains("book '_corp' passphrase"), "{error}");
    for path in [&primary, &first] {
        let book = Book::open(path, BOOK_PASSPHRASE)
            .unwrap_or_else(|error| panic!("failed to reopen {}: {error}", path.display()));
        book.close().unwrap();
    }
}
