use std::io::Cursor;
use std::sync::atomic::AtomicU64;
use std::sync::{Arc, RwLock};

use caishen_core::{book_schema, Book, Date, MCP_PROMPT_COUNT, MCP_RESOURCE_COUNT, MCP_TOOL_COUNT};
use caishen_host::{HostMcpBackend, UndoLedger};
use caishen_mcp::{
    serve_stdio, zeroize_secret_json_fields, McpServer, ERR_INVALID_PARAMS, ERR_PARSE_ERROR,
    ERR_RESOURCE_NOT_FOUND,
};
use serde_json::{json, Value};

fn setup_mcp_server() -> (tempfile::TempDir, McpServer<HostMcpBackend>) {
    let tmp = tempfile::tempdir().unwrap();
    let book_dir = tmp.path().join("book");
    let backup_dir = tmp.path().join("backups");
    std::fs::create_dir_all(&backup_dir).unwrap();

    let mut book = Book::create(
        &book_dir,
        &book_schema(),
        "test-mcp-passphrase-99",
        "test-mcp-passphrase-99",
        true,
        "UTC",
    )
    .unwrap();
    book.migrate().unwrap();
    book.set_today_override(Some(Date::from_ymd(2026, 6, 15)));

    let backend = Arc::new(HostMcpBackend::new(
        Arc::new(RwLock::new(book)),
        Arc::new(UndoLedger::new()),
        Some(backup_dir),
        Arc::new(AtomicU64::new(1)),
        true,
    ));
    (tmp, McpServer::new(backend))
}

fn rpc(server: &McpServer<HostMcpBackend>, id: i64, method: &str, params: Value) -> Value {
    let req = json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": method,
        "params": params,
    });
    server
        .handle_value(req)
        .expect("JSON-RPC request must yield a response")
}

fn call_tool(server: &McpServer<HostMcpBackend>, id: i64, name: &str, arguments: Value) -> Value {
    let resp = rpc(
        server,
        id,
        "tools/call",
        json!({ "name": name, "arguments": arguments }),
    );
    assert!(
        resp.get("error").is_none(),
        "unexpected JSON-RPC error calling {name}: {resp}"
    );
    let result = resp.get("result").expect("missing result");
    assert_eq!(
        result.get("isError").and_then(Value::as_bool),
        Some(false),
        "tool {name} returned isError=true: {result}"
    );
    result
        .get("structuredContent")
        .expect("missing structuredContent")
        .clone()
}

#[test]
fn lifecycle_catalog_resources_and_prompts_cover_all_caishen_surfaces() {
    let (_tmp, server) = setup_mcp_server();

    // 1. Initialize negotiation for both 2025-03-26 and 2024-11-05.
    let init_2025 = rpc(
        &server,
        1,
        "initialize",
        json!({
            "protocolVersion": "2025-03-26",
            "capabilities": {},
            "clientInfo": { "name": "test-client", "version": "1.0" }
        }),
    );
    assert_eq!(
        init_2025["result"]["protocolVersion"].as_str(),
        Some("2025-03-26")
    );
    assert_eq!(
        init_2025["result"]["serverInfo"]["name"].as_str(),
        Some("caishen")
    );
    assert!(init_2025["result"]["capabilities"]["tools"].is_object());
    assert!(init_2025["result"]["capabilities"]["resources"].is_object());
    assert!(init_2025["result"]["capabilities"]["prompts"].is_object());

    let init_2024 = rpc(
        &server,
        2,
        "initialize",
        json!({ "protocolVersion": "2024-11-05" }),
    );
    assert_eq!(
        init_2024["result"]["protocolVersion"].as_str(),
        Some("2024-11-05")
    );

    // 2. Notification produces no response; ping returns empty object.
    assert!(server
        .handle_value(json!({
            "jsonrpc": "2.0",
            "method": "notifications/initialized"
        }))
        .is_none());
    let pong = rpc(&server, 3, "ping", json!({}));
    assert_eq!(pong["result"], json!({}));

    // 3. tools/list exposes all 169 tools including every CaiShen RPC + ergonomic tools.
    let tools_resp = rpc(&server, 4, "tools/list", json!({}));
    let tools = tools_resp["result"]["tools"]
        .as_array()
        .expect("tools array");
    assert_eq!(tools.len(), MCP_TOOL_COUNT);
    let names: std::collections::HashSet<&str> = tools
        .iter()
        .filter_map(|t| t["name"].as_str())
        .collect();
    for required in [
        "get_account_balance",
        "set_account_balance",
        "confirm_account_unchanged",
        "get_book_status",
        "get_net_worth",
        "get_budget",
        "get_contributions",
        "undo_last_edit",
        "request_backup",
        "compact_book",
        "preview_import",
        "commit_import",
        "list_import_reports",
        "create_person",
        "create_account",
        "save_balance",
        "needs_review_view",
        "search_book",
        "reveal_secret",
        "create_property",
        "create_vehicle",
        "create_policy",
        "create_budget_line",
        "create_employment",
        "create_service",
        "create_tax_year",
        "create_loyalty_program",
        "create_identity_document",
        "add_credit_score",
        "get_agenda",
        "create_custom_column_def",
        "add_attachment",
        "export_csv",
    ] {
        assert!(names.contains(required), "missing MCP tool '{required}'");
    }

    // 4. resources/list and resources/read for all 12 URIs.
    let res_list = rpc(&server, 5, "resources/list", json!({}));
    let resources = res_list["result"]["resources"]
        .as_array()
        .expect("resources array");
    assert_eq!(resources.len(), MCP_RESOURCE_COUNT);
    for (idx, r) in resources.iter().enumerate() {
        let uri = r["uri"].as_str().unwrap();
        let read_resp = rpc(&server, 100 + idx as i64, "resources/read", json!({ "uri": uri }));
        assert!(
            read_resp.get("error").is_none(),
            "resource {uri} failed: {read_resp}"
        );
        let text = read_resp["result"]["contents"][0]["text"]
            .as_str()
            .expect("resource text");
        let parsed: Value = serde_json::from_str(text).expect("resource JSON text");
        assert!(parsed.is_object() || parsed.is_array());
    }
    let bad_uri = rpc(
        &server,
        150,
        "resources/read",
        json!({ "uri": "caishen://does-not-exist" }),
    );
    assert_eq!(bad_uri["error"]["code"].as_i64(), Some(ERR_RESOURCE_NOT_FOUND));

    // 5. prompts/list and prompts/get for all 5 prompts.
    let prompts_list = rpc(&server, 6, "prompts/list", json!({}));
    let prompts = prompts_list["result"]["prompts"]
        .as_array()
        .expect("prompts array");
    assert_eq!(prompts.len(), MCP_PROMPT_COUNT);
    for (idx, p) in prompts.iter().enumerate() {
        let pname = p["name"].as_str().unwrap();
        let got = rpc(
            &server,
            200 + idx as i64,
            "prompts/get",
            json!({ "name": pname, "arguments": { "account_name": "Checking", "person_name": "Alice" } }),
        );
        assert!(got.get("error").is_none(), "prompt {pname} failed: {got}");
        assert!(
            got["result"]["messages"][0]["content"]["text"]
                .as_str()
                .is_some_and(|s| !s.is_empty()),
            "prompt {pname} returned empty message"
        );
    }
}

#[test]
fn full_domain_tools_balance_lookup_mutations_undo_export_and_backup() {
    let (_tmp, server) = setup_mcp_server();

    // Book status & create person.
    let status = call_tool(&server, 1, "get_book_status", json!({}));
    assert_eq!(status["today"].as_str(), Some("2026-06-15"));
    assert_eq!(status["about_info"]["product_name"].as_str(), Some("CaiShen"));

    let person = call_tool(
        &server,
        2,
        "create_person",
        json!({
            "legal_name": "Alice Nguyen",
            "preferred_name": "Alice",
            "kind": "adult",
            "color": "#2563eb",
            "relationship": "self"
        }),
    );
    let person_id = person["id"].as_i64().unwrap();

    // Create checking account with a secret note.
    let account = call_tool(
        &server,
        3,
        "create_account",
        json!({
            "name": "Primary Checking",
            "kind": "checking",
            "subtype": null,
            "primary_owner_id": person_id,
            "additional_owner_ids": [],
            "currency": "USD",
            "bucket": null,
            "credit_limit": null,
            "annual_fee": null,
            "due_day": null,
            "statement_close_day": null,
            "login_url": "https://bank.example.invalid",
            "login_username": "alice",
            "notes": "Main household checking",
            "secret_note": "branch-pin-4321",
            "last4": "4242",
            "business": false
        }),
    );
    let account_id = account["id"].as_i64().unwrap();

    // Update balance with formatted money string via ergonomic tool.
    let saved = call_tool(
        &server,
        4,
        "set_account_balance",
        json!({
            "account_id": account_id,
            "amount_input": "$1,234.56"
        }),
    );
    assert_eq!(saved["row"]["balance_minor"].as_i64(), Some(123_456));
    assert!(saved["undo_token"].as_str().is_some());

    // Query balance by name substring -> instant formatted + exact integer answer!
    let bal = call_tool(
        &server,
        5,
        "get_account_balance",
        json!({ "name": "checking" }),
    );
    assert_eq!(bal["count"].as_u64(), Some(1));
    assert_eq!(bal["accounts"][0]["balance_minor"].as_i64(), Some(123_456));
    assert_eq!(
        bal["accounts"][0]["balance_formatted"].as_str(),
        Some("USD 1234.56")
    );

    // Second update + undo_last_edit restores 123_456!
    let saved2 = call_tool(
        &server,
        6,
        "set_account_balance",
        json!({
            "account_id": account_id,
            "amount_minor": 500_000
        }),
    );
    assert_eq!(saved2["row"]["balance_minor"].as_i64(), Some(500_000));

    let undone = call_tool(&server, 7, "undo_last_edit", json!({}));
    assert_eq!(
        undone["outcome"]["Undone"]["balance_minor"].as_i64(),
        Some(123_456)
    );

    // Confirm unchanged works cleanly.
    let confirmed = call_tool(
        &server,
        8,
        "confirm_account_unchanged",
        json!({ "account_id": account_id }),
    );
    assert_eq!(confirmed["outcome"], json!("Confirmed"));

    // Reveal secret & update account notes.
    let secret = call_tool(
        &server,
        9,
        "reveal_secret",
        json!({ "entity": "account", "id": account_id, "field": "secret_note" }),
    );
    assert_eq!(secret["value"].as_str(), Some("branch-pin-4321"));

    let noted = call_tool(
        &server,
        10,
        "update_account_notes",
        json!({ "account_id": account_id, "notes": "Updated via MCP" }),
    );
    assert_eq!(noted["notes"].as_str(), Some("Updated via MCP"));

    // Create property, vehicle, policy, loyalty, budget line, tax year, identity doc, credit score.
    let prop = call_tool(
        &server,
        11,
        "create_property",
        json!({
            "nickname": "Oak House",
            "kind": "primary_residence",
            "primary_owner_id": person_id,
            "additional_owner_ids": []
        }),
    );
    let prop_id = prop["id"].as_i64().unwrap();
    let prop_ver = prop["version"].as_i64().unwrap();
    let prop_val = call_tool(
        &server,
        12,
        "save_property_value",
        json!({
            "property_id": prop_id,
            "expected_version": prop_ver,
            "amount": 45_000_000,
            "as_of": "2026-06-15"
        }),
    );
    assert_eq!(prop_val["value_minor"].as_i64(), Some(45_000_000));

    let veh = call_tool(
        &server,
        13,
        "create_vehicle",
        json!({
            "nickname": "Civic",
            "year": 2023,
            "make": "Honda",
            "model": "Civic",
            "owner_person_id": person_id
        }),
    );
    let veh_id = veh["id"].as_i64().unwrap();
    let odom = call_tool(
        &server,
        14,
        "add_vehicle_odometer",
        json!({ "vehicle_id": veh_id, "miles": 18_500, "as_of": "2026-06-15" }),
    );
    assert_eq!(odom["miles"].as_i64(), Some(18_500));

    let loyalty = call_tool(
        &server,
        15,
        "create_loyalty_program",
        json!({
            "name": "Chase Ultimate Rewards",
            "kind": "card_program",
            "unit": "points",
            "primary_owner_id": person_id,
            "additional_owner_ids": [],
            "linked_account_ids": []
        }),
    );
    let loy_id = loyalty["id"].as_i64().unwrap();
    let loy_ver = loyalty["version"].as_i64().unwrap();
    let loy_bal = call_tool(
        &server,
        16,
        "save_loyalty_balance",
        json!({ "program_id": loy_id, "expected_version": loy_ver, "balance": 85_000 }),
    );
    assert_eq!(loy_bal["balance"].as_i64(), Some(85_000));

    let _bline = call_tool(
        &server,
        17,
        "create_budget_line",
        json!({
            "name": "Fiber Internet",
            "amount": 7_500,
            "amount_kind": "fixed",
            "cadence": "monthly",
            "autopay": true,
            "category": "utilities",
            "included": true,
            "linked_policy_ids": []
        }),
    );
    let budget = call_tool(&server, 18, "get_budget", json!({}));
    assert_eq!(budget["lines"].as_array().unwrap().len(), 1);

    let _tax = call_tool(
        &server,
        19,
        "create_tax_year",
        json!({ "year": 2026, "person_id": null, "label": "2026 Federal", "seed_us_quarterly": true }),
    );
    let tax_years = call_tool(&server, 20, "list_tax_years", json!({}));
    assert_eq!(tax_years["count"].as_u64(), Some(1));

    let _score = call_tool(
        &server,
        21,
        "add_credit_score",
        json!({
            "person_id": person_id,
            "bureau": "Equifax",
            "score": 790,
            "recorded_on": "2026-06-15"
        }),
    );
    let latest_scores = call_tool(&server, 22, "list_latest_credit_scores", json!({}));
    assert_eq!(latest_scores["items"][0]["score"].as_i64(), Some(790));

    // Search, Net Worth, Snapshot, Agenda, CSV Export, Backup & Compaction.
    let hits = call_tool(&server, 23, "search_book", json!({ "query": "Oak House" }));
    assert!(hits["count"].as_u64().unwrap() >= 1);

    let _snap = call_tool(&server, 24, "snapshot_now", json!({}));
    let nw = call_tool(&server, 25, "get_net_worth", json!({}));
    assert_eq!(
        nw["live"]["total_minor"].as_i64(),
        Some(123_456 + 45_000_000)
    );
    assert_eq!(
        nw["live_net_worth_formatted"].as_str(),
        Some("USD 451234.56")
    );

    let agenda = call_tool(&server, 26, "get_agenda", json!({}));
    assert_eq!(
        agenda["as_of"],
        json!({ "year": 2026, "month": 6, "day": 15 })
    );

    let csv = call_tool(
        &server,
        27,
        "export_csv",
        json!({ "register": "account", "include_secrets": false }),
    );
    assert!(csv["csv"].as_str().unwrap().contains("Primary Checking"));
    assert!(!csv["csv"].as_str().unwrap().contains("branch-pin-4321"));

    let backup = call_tool(&server, 28, "request_backup", json!({}));
    assert!(backup["files_copied"].as_u64().unwrap() > 0);

    let compact = call_tool(&server, 29, "compact_book", json!({}));
    assert!(compact.get("compacted").is_some());

    // Error mapping: unknown tool -> JSON-RPC -32602; bad params -> isError: true.
    let unknown_tool = rpc(
        &server,
        30,
        "tools/call",
        json!({ "name": "nonexistent_tool", "arguments": {} }),
    );
    assert_eq!(unknown_tool["error"]["code"].as_i64(), Some(ERR_INVALID_PARAMS));

    let bad_call = rpc(
        &server,
        31,
        "tools/call",
        json!({ "name": "create_person", "arguments": { "legal_name": "" } }),
    );
    assert_eq!(bad_call["result"]["isError"].as_bool(), Some(true));
}

#[test]
fn stdio_transport_framing_batch_notifications_and_secret_zeroization() {
    let (_tmp, server) = setup_mcp_server();

    let input = concat!(
        "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"2025-03-26\"}}\n",
        "{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n",
        "[{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"ping\"},{\"jsonrpc\":\"2.0\",\"method\":\"notifications/cancelled\"}]\n",
        "not-valid-json\n"
    );
    let mut out = Vec::new();
    serve_stdio(&server, Cursor::new(input.as_bytes()), &mut out).unwrap();

    let text = String::from_utf8(out).unwrap();
    let lines: Vec<&str> = text.lines().collect();
    // 1 initialize + 0 for notification + 1 batch array + 1 parse error = 3 lines!
    assert_eq!(lines.len(), 3, "unexpected stdio output:\n{text}");

    let r1: Value = serde_json::from_str(lines[0]).unwrap();
    assert_eq!(r1["id"], json!(1));
    assert_eq!(r1["result"]["serverInfo"]["name"], json!("caishen"));

    let r2: Value = serde_json::from_str(lines[1]).unwrap();
    assert!(r2.is_array());
    assert_eq!(r2.as_array().unwrap().len(), 1);
    assert_eq!(r2[0]["id"], json!(2));
    assert_eq!(r2[0]["result"], json!({}));

    let r3: Value = serde_json::from_str(lines[2]).unwrap();
    assert_eq!(r3["error"]["code"].as_i64(), Some(ERR_PARSE_ERROR));

    let mut secret_payload = json!({
        "name": "ok",
        "secret_note": "sensitive-note",
        "nested": { "cvv": "999", "token": "tok-123" }
    });
    zeroize_secret_json_fields(&mut secret_payload);
    assert_eq!(secret_payload["name"], json!("ok"));
    assert_eq!(secret_payload["secret_note"], json!(""));
    assert_eq!(secret_payload["nested"]["cvv"], json!(""));
    assert_eq!(secret_payload["nested"]["token"], json!(""));
}
