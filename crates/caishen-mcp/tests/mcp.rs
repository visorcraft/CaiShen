use std::collections::HashSet;
use std::io::Cursor;
use std::path::Path;
use std::sync::atomic::AtomicU64;
use std::sync::{Arc, RwLock};

use caishen_core::{book_schema, encode_base64, Book, Date};
use caishen_host::{HostMcpBackend, UndoLedger};
use caishen_mcp::{
    serve_stdio, zeroize_secret_json_fields, McpCallContext, McpPermissions, McpServer,
    ToolsetProfile, CORE_TOOL_COUNT, DAILY_TOOL_COUNT, ERR_INVALID_PARAMS, ERR_PARSE_ERROR,
    ERR_RESOURCE_NOT_FOUND, PROMPT_COUNT, READONLY_TOOL_COUNT, RESOURCE_TEMPLATE_COUNT,
    STATIC_RESOURCE_COUNT,
};
use serde_json::{json, Value};

fn setup_mcp_server_with(
    toolset: ToolsetProfile,
    perms: McpPermissions,
) -> (tempfile::TempDir, McpServer<HostMcpBackend>) {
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
    (tmp, McpServer::with_config(backend, toolset, perms))
}

fn rpc_ctx(
    server: &McpServer<HostMcpBackend>,
    id: i64,
    method: &str,
    params: Value,
    ctx: &McpCallContext,
) -> Value {
    let req = json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": method,
        "params": params,
    });
    server
        .handle_value_with_context(req, ctx)
        .expect("JSON-RPC request must yield a response")
}

fn rpc(server: &McpServer<HostMcpBackend>, id: i64, method: &str, params: Value) -> Value {
    rpc_ctx(
        server,
        id,
        method,
        params,
        &McpCallContext {
            actor_token_id: Some("test-actor".to_string()),
            mcp_session_id: Some("test-session".to_string()),
            progress_token: None,
        },
    )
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

fn call_tool_err(
    server: &McpServer<HostMcpBackend>,
    id: i64,
    name: &str,
    arguments: Value,
) -> (String, String) {
    let resp = rpc(
        server,
        id,
        "tools/call",
        json!({ "name": name, "arguments": arguments }),
    );
    assert!(
        resp.get("error").is_none(),
        "expected tool isError=true rather than JSON-RPC error: {resp}"
    );
    let result = resp.get("result").expect("missing result");
    assert_eq!(
        result.get("isError").and_then(Value::as_bool),
        Some(true),
        "expected isError=true for {name}, got: {result}"
    );
    let code = result["structuredContent"]["error"]["code"]
        .as_str()
        .unwrap_or("")
        .to_string();
    let msg = result["structuredContent"]["error"]["message"]
        .as_str()
        .unwrap_or("")
        .to_string();
    (code, msg)
}

// Minimal pure-Rust stored-ZIP builder for authentic .xlsx import tests.
fn crc32_ieee(bytes: &[u8]) -> u32 {
    let mut crc: u32 = 0xFFFF_FFFF;
    for &b in bytes {
        crc ^= u32::from(b);
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    !crc
}

fn write_stored_zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::new();
    let mut central: Vec<u8> = Vec::new();
    for &(name, data) in entries {
        let name_bytes = name.as_bytes();
        let crc = crc32_ieee(data);
        let size = data.len() as u32;
        let offset = out.len() as u32;
        out.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        out.extend_from_slice(&20u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&crc.to_le_bytes());
        out.extend_from_slice(&size.to_le_bytes());
        out.extend_from_slice(&size.to_le_bytes());
        out.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(name_bytes);
        out.extend_from_slice(data);

        central.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&crc.to_le_bytes());
        central.extend_from_slice(&size.to_le_bytes());
        central.extend_from_slice(&size.to_le_bytes());
        central.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u32.to_le_bytes());
        central.extend_from_slice(&offset.to_le_bytes());
        central.extend_from_slice(name_bytes);
    }
    let cd_offset = out.len() as u32;
    let cd_size = central.len() as u32;
    out.extend_from_slice(&central);
    out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
    out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
    out.extend_from_slice(&cd_size.to_le_bytes());
    out.extend_from_slice(&cd_offset.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out
}

fn build_xlsx_bytes(sheets: &[(&str, Vec<Vec<&str>>)]) -> Vec<u8> {
    let mut content_types = String::from(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>"#,
    );
    let mut workbook_sheets = String::new();
    let mut wb_rels = String::from(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>"#,
    );
    let mut sheet_xmls: Vec<(String, Vec<u8>)> = Vec::new();
    for (idx, (name, rows)) in sheets.iter().enumerate() {
        let num = idx + 1;
        content_types.push_str(&format!(
            r#"<Override PartName="/xl/worksheets/sheet{num}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>"#
        ));
        workbook_sheets.push_str(&format!(
            r#"<sheet name="{name}" sheetId="{num}" r:id="rId{num}"/>"#
        ));
        wb_rels.push_str(&format!(
            r#"<Relationship Id="rId{num}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{num}.xml"/>"#
        ));
        let mut sheet = String::from(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>"#,
        );
        for (r_idx, row) in rows.iter().enumerate() {
            let r_num = r_idx + 1;
            sheet.push_str(&format!(r#"<row r="{r_num}">"#));
            for (c_idx, val) in row.iter().enumerate() {
                let col = (b'A' + c_idx as u8) as char;
                sheet.push_str(&format!(
                    r#"<c r="{col}{r_num}" t="inlineStr"><is><t>{val}</t></is></c>"#
                ));
            }
            sheet.push_str("</row>");
        }
        sheet.push_str("</sheetData></worksheet>");
        sheet_xmls.push((format!("xl/worksheets/sheet{num}.xml"), sheet.into_bytes()));
    }
    content_types.push_str("</Types>");
    wb_rels.push_str("</Relationships>");
    let root_rels = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#;
    let workbook = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr date1904="0"/><sheets>{workbook_sheets}</sheets></workbook>"#
    );
    let styles = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font/></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs></styleSheet>"#;

    let mut entries: Vec<(&str, &[u8])> = vec![
        ("[Content_Types].xml", content_types.as_bytes()),
        ("_rels/.rels", root_rels.as_bytes()),
        ("xl/workbook.xml", workbook.as_bytes()),
        ("xl/_rels/workbook.xml.rels", wb_rels.as_bytes()),
        ("xl/styles.xml", styles.as_bytes()),
    ];
    for (p, b) in &sheet_xmls {
        entries.push((p.as_str(), b.as_slice()));
    }
    write_stored_zip(&entries)
}

#[test]
fn consolidated_catalog_safe_scopes_toolsets_resources_prompts_and_completions() {
    // 1. Safe-by-default server (`ledger:read + ledger:write`, secrets/delete/admin OFF).
    {
        let (_tmp, safe_server) =
            setup_mcp_server_with(ToolsetProfile::Core, McpPermissions::default_safe());

        let init = rpc(
            &safe_server,
            1,
            "initialize",
            json!({ "protocolVersion": "2025-03-26", "capabilities": {} }),
        );
        assert_eq!(init["result"]["protocolVersion"], json!("2025-03-26"));
        assert_eq!(init["result"]["capabilities"]["tools"]["listChanged"], json!(true));
        assert!(init["result"]["capabilities"]["completions"].is_object());

        // Live tools/list payload under safe defaults: 37 tools (reveal_secret hidden!), <30 KiB!
        let list_safe = rpc(&safe_server, 2, "tools/list", json!({}));
        let compact_safe = serde_json::to_string(&list_safe["result"]).unwrap();
        assert!(
            compact_safe.len() < 30_000,
            "tools/list payload exceeded 30 KiB: {} bytes",
            compact_safe.len()
        );
        let safe_tools = list_safe["result"]["tools"].as_array().unwrap();
        assert_eq!(safe_tools.len(), CORE_TOOL_COUNT - 1);
        let safe_names: HashSet<&str> = safe_tools
            .iter()
            .filter_map(|t| t["name"].as_str())
            .collect();
        assert!(!safe_names.contains("reveal_secret"));
        for t in safe_tools {
            assert!(t["title"].as_str().is_some_and(|s| !s.is_empty()));
            assert!(t["outputSchema"].is_object());
            assert!(t["annotations"].is_object());
            // No destructive action may be listed when ledger:delete is off!
            assert_eq!(t["annotations"]["destructiveHint"], json!(false));
            if let Some(actions) = t["inputSchema"]["properties"]["action"]["enum"].as_array() {
                for a in actions {
                    assert!(
                        !a.as_str().unwrap_or("").starts_with("delete"),
                        "delete action {a} leaked into safe tools/list on {}",
                        t["name"]
                    );
                    assert_ne!(
                        a.as_str(),
                        Some("move_secret_note_to_notes"),
                        "move_secret_note_to_notes leaked into safe tools/list!"
                    );
                }
            }
        }

        // Calling reveal_secret, move_secret_note_to_notes, delete, or admin backup under default safe scopes MUST be blocked!
        let (sec_code, sec_msg) = call_tool_err(
            &safe_server,
            3,
            "reveal_secret",
            json!({ "entity": "account", "id": 1, "field": "secret_note" }),
        );
        assert_eq!(sec_code, "scope_denied_secrets");
        assert!(sec_msg.contains("ledger:secrets") && sec_msg.contains("--allow-secrets"));

        let (move_sec_code, move_sec_msg) = call_tool_err(
            &safe_server,
            31,
            "manage_accounts",
            json!({ "action": "move_secret_note_to_notes", "account_id": 1 }),
        );
        assert_eq!(move_sec_code, "scope_denied_secrets");
        assert!(move_sec_msg.contains("ledger:secrets"));

        let (del_code, del_msg) = call_tool_err(
            &safe_server,
            4,
            "manage_people",
            json!({ "action": "delete", "id": 1 }),
        );
        assert_eq!(del_code, "scope_denied_delete");
        assert!(del_msg.contains("ledger:delete") && del_msg.contains("--allow-delete"));

        let (adm_code, adm_msg) = call_tool_err(
            &safe_server,
            5,
            "manage_book",
            json!({ "action": "backup" }),
        );
        assert_eq!(adm_code, "scope_denied_admin");
        assert!(adm_msg.contains("ledger:admin") && adm_msg.contains("--allow-admin"));

        // Dynamic toolset switching via `enable_toolset` emits `notifications/tools/list_changed`!
        let switched = call_tool(
            &safe_server,
            6,
            "enable_toolset",
            json!({ "toolset": "daily" }),
        );
        assert_eq!(switched["toolset"], json!("daily"));
        assert_eq!(switched["tool_count"], json!(DAILY_TOOL_COUNT));
        let notifs = safe_server.take_pending_notifications();
        assert_eq!(notifs.len(), 1);
        assert_eq!(notifs[0]["method"], json!("notifications/tools/list_changed"));
    }

    // 2. Readonly profile & permissions strictly hide and reject all writes!
    {
        let (_tmp_ro, ro_server) =
            setup_mcp_server_with(ToolsetProfile::Readonly, McpPermissions::readonly());
        let ro_list = rpc(&ro_server, 1, "tools/list", json!({}));
        let ro_tools = ro_list["result"]["tools"].as_array().unwrap();
        assert_eq!(ro_tools.len(), READONLY_TOOL_COUNT);
        for t in ro_tools {
            assert_eq!(t["annotations"]["readOnlyHint"], json!(true));
        }
        let (wr_code, _) = call_tool_err(
            &ro_server,
            2,
            "manage_people",
            json!({ "action": "create", "legal_name": "X", "preferred_name": "X", "kind": "adult" }),
        );
        assert_eq!(wr_code, "scope_denied_write");
        let (bal_wr_code, _) = call_tool_err(
            &ro_server,
            3,
            "set_account_balance",
            json!({ "account_id": 1, "amount_minor": 100 }),
        );
        assert_eq!(bal_wr_code, "scope_denied_write");
    }

    // 2b. Secrets-only permissions (NO ledger:read, NO ledger:write) MUST NOT bypass read/write gates!
    {
        let mut secrets_only = McpPermissions::readonly();
        secrets_only.read = false;
        secrets_only.secrets = true;
        let (_tmp_so, so_server) = setup_mcp_server_with(ToolsetProfile::Core, secrets_only);
        let (exp_code, _) = call_tool_err(
            &so_server,
            1,
            "export_data",
            json!({ "action": "export_csv", "register": "account", "include_secrets": true }),
        );
        assert_eq!(exp_code, "scope_denied_read");
        let (move_code, _) = call_tool_err(
            &so_server,
            2,
            "manage_accounts",
            json!({ "action": "move_secret_note_to_notes", "account_id": 1 }),
        );
        assert_eq!(move_code, "scope_denied_write");
    }

    // 3. Full access server: verify 38 tools (<30 KiB), 12 static + 12 dynamic resources, 12 prompts, completions!
    let (_tmp_full, server) =
        setup_mcp_server_with(ToolsetProfile::Core, McpPermissions::full_access());
    let list_full = rpc(&server, 1, "tools/list", json!({}));
    let compact_full = serde_json::to_string(&list_full["result"]).unwrap();
    assert!(
        compact_full.len() < 30_000,
        "full tools/list exceeded 30 KiB: {} bytes",
        compact_full.len()
    );
    assert_eq!(
        list_full["result"]["tools"].as_array().unwrap().len(),
        CORE_TOOL_COUNT
    );

    // Seed entities to exercise ALL 12 dynamic resourceTemplates + completions!
    let person = call_tool(
        &server,
        2,
        "manage_people",
        json!({ "action": "create", "legal_name": "Alice Nguyen", "preferred_name": "Alice", "kind": "adult" }),
    );
    let pid = person["id"].as_i64().unwrap();
    let acct = call_tool(
        &server,
        3,
        "manage_accounts",
        json!({ "action": "create", "name": "Primary Checking", "kind": "checking", "primary_owner_id": pid, "currency": "USD" }),
    );
    let aid = acct["id"].as_i64().unwrap();
    let _ = call_tool(
        &server,
        4,
        "set_account_balance",
        json!({ "account_id": aid, "amount_input": "$2,000.00" }),
    );
    let prop = call_tool(
        &server,
        5,
        "manage_loans_properties",
        json!({ "action": "create_property", "nickname": "Maple Home", "kind": "primary_residence", "primary_owner_id": pid }),
    );
    let prop_id = prop["id"].as_i64().unwrap();
    let pol = call_tool(
        &server,
        6,
        "manage_policies",
        json!({ "action": "create", "policy_type": "home", "carrier_name": "Acme Ins", "primary_owner_id": pid }),
    );
    let pol_id = pol["id"].as_i64().unwrap();
    let veh = call_tool(
        &server,
        7,
        "manage_vehicles",
        json!({ "action": "create", "nickname": "CR-V", "owner_person_id": pid }),
    );
    let veh_id = veh["id"].as_i64().unwrap();
    let ty = call_tool(
        &server,
        8,
        "manage_tax",
        json!({ "action": "create_year", "year": 2026, "label": "2026 Fed", "seed_us_quarterly": true }),
    );
    let ty_id = ty["id"].as_i64().unwrap();
    let loy = call_tool(
        &server,
        9,
        "manage_loyalty",
        json!({ "action": "create", "name": "Chase UR", "kind": "card_program", "unit": "points", "primary_owner_id": pid }),
    );
    let loy_id = loy["id"].as_i64().unwrap();
    let att = call_tool(
        &server,
        10,
        "manage_attachments",
        json!({
            "action": "upload",
            "record_table": "account",
            "record_id": aid,
            "filename": "notes.txt",
            "mime_type": "text/plain",
            "bytes_base64": encode_base64(b"hello ledger attachment")
        }),
    );
    let att_id = att["id"].as_i64().unwrap();
    let _ = call_tool(&server, 11, "manage_snapshots", json!({ "action": "snapshot_now" }));

    // Static resources (12)
    let res_list = rpc(&server, 20, "resources/list", json!({}));
    let static_res = res_list["result"]["resources"].as_array().unwrap();
    assert_eq!(static_res.len(), STATIC_RESOURCE_COUNT);
    for (i, r) in static_res.iter().enumerate() {
        let uri = r["uri"].as_str().unwrap();
        let read = rpc(&server, 100 + i as i64, "resources/read", json!({ "uri": uri }));
        assert!(read.get("error").is_none(), "static resource {uri} failed: {read}");
    }

    // Dynamic resourceTemplates (12)
    let tmpl_list = rpc(&server, 21, "resources/templates/list", json!({}));
    assert_eq!(
        tmpl_list["result"]["resourceTemplates"].as_array().unwrap().len(),
        RESOURCE_TEMPLATE_COUNT
    );
    let dynamic_uris = [
        format!("caishen://accounts/{aid}"),
        format!("caishen://accounts/{aid}/observations"),
        format!("caishen://people/{pid}"),
        format!("caishen://properties/{prop_id}"),
        format!("caishen://policies/{pol_id}"),
        format!("caishen://vehicles/{veh_id}"),
        "caishen://budget/2026/6".to_string(),
        "caishen://contributions/2026".to_string(),
        format!("caishen://tax/{ty_id}"),
        format!("caishen://loyalty/{loy_id}"),
        "caishen://snapshots/2026-06-15".to_string(),
        format!("caishen://attachments/{att_id}"),
    ];
    for (i, uri) in dynamic_uris.iter().enumerate() {
        let read = rpc(&server, 200 + i as i64, "resources/read", json!({ "uri": uri }));
        assert!(read.get("error").is_none(), "dynamic resource {uri} failed: {read}");
    }
    let att_read = rpc(
        &server,
        220,
        "resources/read",
        json!({ "uri": format!("caishen://attachments/{att_id}") }),
    );
    assert_eq!(
        att_read["result"]["contents"][0]["text"],
        json!("hello ledger attachment")
    );

    let bad_uri = rpc(
        &server,
        221,
        "resources/read",
        json!({ "uri": "caishen://nonexistent/1" }),
    );
    assert_eq!(bad_uri["error"]["code"], json!(ERR_RESOURCE_NOT_FOUND));

    // All 12 prompts
    let prompts_list = rpc(&server, 22, "prompts/list", json!({}));
    let prompts = prompts_list["result"]["prompts"].as_array().unwrap();
    assert_eq!(prompts.len(), PROMPT_COUNT);
    for (i, p) in prompts.iter().enumerate() {
        let pname = p["name"].as_str().unwrap();
        let got = rpc(
            &server,
            300 + i as i64,
            "prompts/get",
            json!({ "name": pname, "arguments": { "account_name": "Checking", "person_name": "Alice", "tax_year": "2026", "currency": "USD", "register": "account" } }),
        );
        assert!(got.get("error").is_none(), "prompt {pname} failed: {got}");
        assert!(got["result"]["messages"][0]["content"]["text"]
            .as_str()
            .is_some_and(|s| !s.is_empty()));
    }

    // completion/complete for account_name, person_name, register, tax_year, currency!
    for (arg_name, prefix, expected_hit) in [
        ("account_name", "check", "Primary Checking"),
        ("person_name", "ali", "Alice"),
        ("register", "acc", "account"),
        ("tax_year", "2026", "2026"),
        ("currency", "US", "USD"),
    ] {
        let comp = rpc(
            &server,
            400,
            "completion/complete",
            json!({
                "ref": { "type": "ref/prompt", "name": "account_balance_lookup" },
                "argument": { "name": arg_name, "value": prefix }
            }),
        );
        let vals: Vec<&str> = comp["result"]["completion"]["values"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert!(
            vals.contains(&expected_hit),
            "completion for {arg_name}('{prefix}') missing '{expected_hit}'; got {vals:?}"
        );
    }
}

#[test]
fn credit_card_bank_brokerage_signup_bonuses_notes_school_courses_multi_job_401k_and_audit() {
    let (_tmp, server) =
        setup_mcp_server_with(ToolsetProfile::Core, McpPermissions::full_access());

    let p1 = call_tool(
        &server,
        1,
        "manage_people",
        json!({ "action": "create", "legal_name": "Jordan Patel", "preferred_name": "Jordan", "kind": "adult" }),
    );
    let pid = p1["id"].as_i64().unwrap();
    let child = call_tool(
        &server,
        2,
        "manage_people",
        json!({ "action": "create", "legal_name": "Maya Patel", "preferred_name": "Maya", "kind": "minor" }),
    );
    let child_id = child["id"].as_i64().unwrap();

    // Update person with secret dob/tax_id -> redacted in get_person, revealed via reveal_secret!
    let updated_p = call_tool(
        &server,
        3,
        "manage_people",
        json!({ "action": "update", "id": pid, "dob": "1988-05-12", "tax_id": "999-00-1234", "tax_id_kind": "ssn" }),
    );
    assert_eq!(updated_p["has_dob"], json!(true));
    assert_eq!(updated_p["has_tax_id"], json!(true));
    assert!(updated_p.get("tax_id").is_none());
    let rev_ssn = call_tool(
        &server,
        4,
        "reveal_secret",
        json!({ "entity": "person", "id": pid, "field": "tax_id" }),
    );
    assert_eq!(rev_ssn["value"], json!("999-00-1234"));

    // 1. Credit Card Sign-Up Bonus + First-Class Notes!
    let card = call_tool(
        &server,
        5,
        "manage_accounts",
        json!({ "action": "create", "name": "Sapphire Preferred", "kind": "credit_card", "primary_owner_id": pid, "currency": "USD", "credit_limit_input": "$15,000" }),
    );
    let card_id = card["id"].as_i64().unwrap();
    let noted = call_tool(
        &server,
        6,
        "manage_accounts",
        json!({ "action": "update_notes", "account_id": card_id, "notes": "Downgrade before AF renews in June 2027" }),
    );
    assert_eq!(
        noted["notes"],
        json!("Downgrade before AF renews in June 2027")
    );
    // Secret note -> move_secret_note_to_notes works under opt-in ledger:secrets + ledger:write and is audited!
    let _ = call_tool(
        &server,
        61,
        "manage_accounts",
        json!({ "action": "set_secret_note", "account_id": card_id, "secret_note": "moved-secret-pin-4242" }),
    );
    let moved = call_tool(
        &server,
        62,
        "manage_accounts",
        json!({ "action": "move_secret_note_to_notes", "account_id": card_id }),
    );
    assert!(moved["notes"]
        .as_str()
        .unwrap_or("")
        .contains("moved-secret-pin-4242"));
    let card_sub = call_tool(
        &server,
        7,
        "manage_signup_bonuses",
        json!({
            "action": "create",
            "account_id": card_id,
            "title": "75k UR after $4k spend",
            "started_on": "2026-06-01",
            "window_days": 90,
            "reward_kind": "points",
            "reward_points": 75000,
            "reward_unit": "Chase UR points",
            "requirements": [
                { "kind": "spend", "target_amount_input": "$4,000.00", "currency_code": "USD" }
            ]
        }),
    );
    assert_eq!(card_sub["status"], json!("active"));
    assert_eq!(card_sub["reward_points"], json!(75000));

    // 2. Bank Account Multi-Requirement SUB (20 debit txns in 60d AND $5,000 direct deposit in 90d -> $500)!
    let bank = call_tool(
        &server,
        8,
        "manage_accounts",
        json!({ "action": "create", "name": "Premier Checking", "kind": "checking", "primary_owner_id": pid, "currency": "USD" }),
    );
    let bank_id = bank["id"].as_i64().unwrap();
    let bank_sub = call_tool(
        &server,
        9,
        "manage_signup_bonuses",
        json!({
            "action": "create",
            "account_id": bank_id,
            "title": "$500 Checking Welcome Bonus",
            "started_on": "2026-06-01",
            "window_days": 90,
            "reward_kind": "cash",
            "reward_cash_input": "$500.00",
            "reward_currency": "USD",
            "requirements": [
                { "kind": "debit_transactions", "label": "20 debit purchases", "target_count": 20, "window_days": 60 },
                { "kind": "direct_deposit", "label": "$5,000 direct deposit", "target_amount_input": "$5,000.00", "currency_code": "USD", "window_days": 90 }
            ]
        }),
    );
    assert_eq!(bank_sub["requirements"].as_array().unwrap().len(), 2);
    let req1_id = bank_sub["requirements"][0]["id"].as_i64().unwrap();
    let req2_id = bank_sub["requirements"][1]["id"].as_i64().unwrap();
    let p1_sub = call_tool(
        &server,
        10,
        "manage_signup_bonuses",
        json!({ "action": "update_progress", "requirement_id": req1_id, "current_count": 20 }),
    );
    assert_eq!(p1_sub["status"], json!("active"));
    let p2_sub = call_tool(
        &server,
        11,
        "manage_signup_bonuses",
        json!({ "action": "update_progress", "requirement_id": req2_id, "current_amount_input": "$5,000.00" }),
    );
    assert_eq!(p2_sub["all_requirements_met"], json!(true));
    assert_eq!(p2_sub["status"], json!("met"));

    // 3. Brokerage SUB!
    let brok = call_tool(
        &server,
        12,
        "manage_accounts",
        json!({ "action": "create", "name": "Fidelity Brokerage", "kind": "brokerage", "primary_owner_id": pid, "currency": "USD" }),
    );
    let brok_id = brok["id"].as_i64().unwrap();
    let brok_sub = call_tool(
        &server,
        13,
        "manage_signup_bonuses",
        json!({
            "action": "create",
            "account_id": brok_id,
            "title": "Transfer $50k get $300",
            "started_on": "2026-06-10",
            "window_days": 60,
            "reward_kind": "cash",
            "reward_cash_minor": 30_000,
            "reward_currency": "USD",
            "requirements": [
                { "kind": "deposit_amount", "target_amount_minor": 5_000_000, "currency_code": "USD" },
                { "kind": "hold_balance", "target_count": 90, "unit_label": "days" }
            ]
        }),
    );
    assert_eq!(brok_sub["account_kind"], json!("brokerage"));

    // 4. School / Courses & Academic Funding + encrypted portal_password reveal!
    let edu_prof = call_tool(
        &server,
        14,
        "manage_education",
        json!({
            "action": "create_profile",
            "person_id": child_id,
            "school_name": "Westlake Prep Academy",
            "student_id": "WP-4421",
            "current_grade": "10th Grade",
            "portal_url": "https://portal.westlake.example.invalid",
            "portal_username": "maya.patel",
            "portal_password": "edu-portal-secret-77"
        }),
    );
    let edu_prof_id = edu_prof["id"].as_i64().unwrap();
    assert_eq!(edu_prof["has_portal_password"], json!(true));
    assert!(edu_prof.get("portal_password").is_none());

    let rev_edu = call_tool(
        &server,
        15,
        "reveal_secret",
        json!({ "entity": "education_profile", "id": edu_prof_id, "field": "portal_password" }),
    );
    assert_eq!(rev_edu["value"], json!("edu-portal-secret-77"));

    let _course = call_tool(
        &server,
        16,
        "manage_education",
        json!({
            "action": "create_course",
            "person_id": child_id,
            "profile_id": edu_prof_id,
            "grade_or_term": "Fall 2026",
            "subject": "Mathematics",
            "course_name": "AP Calculus AB",
            "status": "in_progress",
            "estimated_completion_on": "2026-12-18"
        }),
    );
    let _fund = call_tool(
        &server,
        17,
        "manage_education",
        json!({
            "action": "create_funding",
            "person_id": child_id,
            "recorded_on": "2026-06-15",
            "kind": "scholarship",
            "title": "STEM Merit Scholarship",
            "amount_input": "$2,500.00",
            "currency_code": "USD"
        }),
    );
    let edu_ov = call_tool(
        &server,
        18,
        "manage_education",
        json!({ "action": "overview", "person_id": child_id }),
    );
    assert_eq!(edu_ov["profiles"].as_array().unwrap().len(), 1);
    assert_eq!(edu_ov["courses"].as_array().unwrap().len(), 1);
    assert_eq!(edu_ov["funding"].as_array().unwrap().len(), 1);

    // 5. Multi-Job Employment + Shared Custom 401k Limit!
    let _job1 = call_tool(
        &server,
        19,
        "manage_budget",
        json!({
            "action": "create_employment",
            "person_id": pid,
            "employer_name": "Acme Robotics",
            "hired_on": "2024-01-15",
            "pay_basis": "net",
            "pay_amount_input": "$3,800",
            "pay_cadence": "biweekly"
        }),
    );
    let _job2 = call_tool(
        &server,
        20,
        "manage_budget",
        json!({
            "action": "create_employment",
            "person_id": pid,
            "employer_name": "Weekend Advisory LLC",
            "hired_on": "2025-03-01",
            "pay_basis": "gross",
            "pay_amount_input": "$2,500",
            "pay_cadence": "monthly"
        }),
    );
    let emps = call_tool(
        &server,
        21,
        "manage_budget",
        json!({ "action": "list_employments" }),
    );
    assert_eq!(emps["count"], json!(2));

    let subtypes = call_tool(
        &server,
        22,
        "manage_retirement_benefits",
        json!({ "action": "list_subtypes", "account_kind": "retirement" }),
    );
    let k401_id = subtypes["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["code"].as_str() == Some("401k"))
        .unwrap()["id"]
        .as_i64()
        .unwrap();
    let lim = call_tool(
        &server,
        23,
        "manage_contributions",
        json!({
            "action": "upsert_limit",
            "person_id": pid,
            "subtype_id": k401_id,
            "tax_year": 2026,
            "limit_amount_input": "$23,500.00"
        }),
    );
    assert_eq!(lim["limit_amount"], json!(2_350_000));

    // 6. Institutions, Logins & Login Secrets (redacted in lists, plaintext ONLY via reveal_secret)!
    let inst = call_tool(
        &server,
        24,
        "manage_logins",
        json!({ "action": "upsert_institution", "name": "Chase Bank" }),
    );
    let inst_id = inst["id"].as_i64().unwrap();
    let login = call_tool(
        &server,
        25,
        "manage_logins",
        json!({
            "action": "upsert_login",
            "institution_id": inst_id,
            "person_id": pid,
            "username": "jordan.chase",
            "password": "login-super-secret-88",
            "url": "https://chase.example.invalid"
        }),
    );
    let login_id = login["id"].as_i64().unwrap();
    assert_eq!(login["has_password"], json!(true));
    assert!(login.get("password").is_none());
    let lsec = call_tool(
        &server,
        26,
        "manage_logins",
        json!({ "action": "set_login_secret", "login_id": login_id, "label": "Phone PIN", "secret": "8844" }),
    );
    let lsec_id = lsec["id"].as_i64().unwrap();
    assert_eq!(
        call_tool(&server, 27, "reveal_secret", json!({ "entity": "login_secret", "id": lsec_id, "field": "secret" }))["value"],
        json!("8844")
    );

    // 7. Audit log recorded EVERY write & reveal_secret with ZERO secret leakage!
    let audit = call_tool(
        &server,
        28,
        "manage_book",
        json!({ "action": "audit_log", "limit": 100 }),
    );
    let audit_str = serde_json::to_string(&audit).unwrap();
    let entries = audit["items"].as_array().unwrap();
    assert!(entries.len() >= 10, "expected >=10 audit entries, got {}", entries.len());
    assert!(entries.iter().any(|e| e["action"] == "reveal_secret"));
    assert!(entries
        .iter()
        .any(|e| e["tool_name"] == "manage_accounts" && e["action"] == "reveal_secret"));
    assert!(entries.iter().any(|e| e["actor_token_id"] == "test-actor"));
    for secret_val in [
        "999-00-1234",
        "edu-portal-secret-77",
        "login-super-secret-88",
        "8844",
        "moved-secret-pin-4242",
    ] {
        assert!(
            !audit_str.contains(secret_val),
            "SECRET '{secret_val}' LEAKED INTO AUDIT LOG!"
        );
    }

    // 8. Destructive deletes work once ledger:delete is opted in!
    let _ = call_tool(
        &server,
        29,
        "manage_signup_bonuses",
        json!({ "action": "delete", "bonus_id": brok_sub["id"] }),
    );
}

#[test]
fn composite_ops_native_attachments_local_paths_lifecycle_and_stateful_import() {
    let mut perms = McpPermissions::full_access();
    perms.allow_local_paths = true;
    let (tmp, server) = setup_mcp_server_with(ToolsetProfile::Core, perms);

    // 1. Atomic onboard_household!
    let onboard = call_tool(
        &server,
        1,
        "onboard_household",
        json!({
            "people": [
                { "legal_name": "Sam Lee", "preferred_name": "Sam", "kind": "adult" }
            ],
            "accounts": [
                { "name": "Everyday Checking", "kind": "checking", "owner_indices": [0], "currency": "USD", "initial_balance_input": "$3,000.00" },
                { "name": "High Yield Savings", "kind": "savings", "owner_indices": [0], "currency": "USD", "initial_balance_input": "$12,000.00" }
            ],
            "create_initial_snapshot": true
        }),
    );
    let acc1 = onboard["accounts"][0]["id"].as_i64().unwrap();
    let acc2 = onboard["accounts"][1]["id"].as_i64().unwrap();

    // 2. batch_update_balances + household_briefing + monthly_reconciliation_report + parse_money_input(currency_code)!
    let batch = call_tool(
        &server,
        2,
        "batch_update_balances",
        json!({
            "items": [
                { "account_id": acc1, "amount_input": "$3,500.00" },
                { "account_id": acc2, "confirm_unchanged": true }
            ]
        }),
    );
    assert_eq!(batch["applied_count"], json!(1));
    assert_eq!(batch["confirmed_count"], json!(1));

    let briefing = call_tool(&server, 3, "household_briefing", json!({}));
    assert_eq!(briefing["live_net_worth"]["total_minor"], json!(1_550_000));

    let recon = call_tool(&server, 4, "monthly_reconciliation_report", json!({}));
    assert!(recon.get("healthy").is_some());

    let parsed_jpy = call_tool(
        &server,
        5,
        "parse_money_input",
        json!({ "input": "¥1,500", "currency_code": "JPY" }),
    );
    assert_eq!(parsed_jpy["minor"], json!("1500"));
    assert_eq!(parsed_jpy["scale"], json!(0));

    // 3. list_undo_history + undo_edit!
    let _ = call_tool(
        &server,
        6,
        "set_account_balance",
        json!({ "account_id": acc1, "amount_minor": 999_999 }),
    );
    let hist = call_tool(&server, 7, "list_undo_history", json!({}));
    assert!(!hist["items"].as_array().unwrap().is_empty());
    let undone = call_tool(&server, 8, "undo_edit", json!({}));
    assert_eq!(undone["outcome"]["Undone"]["balance_minor"], json!(350_000));

    // 4. Native MCP attachments: image block, text preview, binary resource_link (ZERO double-base64!)
    let png_stub = b"\x89PNG\r\n\x1a\nstub-image-bytes";
    let img_att = call_tool(
        &server,
        9,
        "manage_attachments",
        json!({
            "action": "upload",
            "record_table": "account",
            "record_id": acc1,
            "filename": "card.png",
            "mime_type": "image/png",
            "bytes_base64": encode_base64(png_stub)
        }),
    );
    let img_read = rpc(
        &server,
        10,
        "tools/call",
        json!({
            "name": "manage_attachments",
            "arguments": { "action": "read", "attachment_id": img_att["id"] }
        }),
    );
    assert_eq!(img_read["result"]["content"][0]["type"], json!("image"));
    assert_eq!(
        img_read["result"]["structuredContent"]["delivery"],
        json!("native_image_block")
    );
    assert!(img_read["result"]["structuredContent"].get("bytes_base64").is_none());

    let pdf_stub = vec![b'P'; 4096];
    let pdf_att = call_tool(
        &server,
        11,
        "manage_attachments",
        json!({
            "action": "upload",
            "record_table": "account",
            "record_id": acc1,
            "filename": "statement.pdf",
            "mime_type": "application/pdf",
            "bytes_base64": encode_base64(&pdf_stub)
        }),
    );
    let pdf_read = rpc(
        &server,
        12,
        "tools/call",
        json!({
            "name": "manage_attachments",
            "arguments": { "action": "read", "attachment_id": pdf_att["id"] }
        }),
    );
    assert_eq!(
        pdf_read["result"]["content"][0]["type"],
        json!("resource_link")
    );
    assert!(pdf_read["result"]["structuredContent"].get("bytes_base64").is_none());

    // Local-path atomic 0o600 CSV export!
    let csv_out = tmp.path().join("accounts-export.csv");
    let exp = call_tool(
        &server,
        13,
        "export_data",
        json!({
            "action": "export_csv",
            "register": "account",
            "output_path": csv_out.to_str().unwrap()
        }),
    );
    assert_eq!(exp["saved_path"], json!(csv_out.to_str().unwrap()));
    assert!(std::fs::read_to_string(&csv_out)
        .unwrap()
        .contains("Everyday Checking"));

    // 5. Local-stdio book lifecycle (rejects inline passphrase, supports file-based backup/verify)!
    {
        let (inline_err, _) = call_tool_err(
            &server,
            14,
            "manage_book",
            json!({ "action": "open_book", "book_dir": "/tmp/x", "passphrase": "inline-forbidden" }),
        );
        assert_eq!(inline_err, "plaintext_passphrase_forbidden");

        let pass_file = tmp.path().join("book-pass.txt");
        std::fs::write(&pass_file, "test-mcp-passphrase-99\n").unwrap();
        let bkp = call_tool(&server, 15, "manage_book", json!({ "action": "backup" }));
        let bkp_name = bkp["backup_name"].as_str().unwrap();
        let verified = call_tool(
            &server,
            16,
            "manage_book",
            json!({
                "action": "verify_backup",
                "backup_name": bkp_name,
                "passphrase_file": pass_file.to_str().unwrap()
            }),
        );
        assert_eq!(verified["valid"], json!(true));
        let listed_bkps = call_tool(&server, 17, "manage_book", json!({ "action": "list_backups" }));
        assert_eq!(listed_bkps["backups"].as_array().unwrap().len(), 1);
        let health = call_tool(&server, 18, "manage_book", json!({ "action": "health_check" }));
        assert_eq!(health["healthy"], json!(true));
        let never_lock = call_tool(
            &server,
            19,
            "manage_book",
            json!({ "action": "update_settings", "idle_minutes": 0 }),
        );
        assert_eq!(never_lock["idle_minutes"], json!(0));
        let status_never = call_tool(&server, 20, "manage_book", json!({ "action": "status" }));
        assert_eq!(status_never["book_status"]["idle_minutes"], json!(0));
        let (bad_neg, _) = call_tool_err(
            &server,
            21,
            "manage_book",
            json!({ "action": "update_settings", "idle_minutes": -1 }),
        );
        assert!(!bad_neg.is_empty());
        let (bad_high, _) = call_tool_err(
            &server,
            22,
            "manage_book",
            json!({ "action": "update_settings", "idle_minutes": 1441 }),
        );
        assert!(!bad_high.is_empty());
        let _ = Path::new(bkp_name);
    }
    drop(server);
    drop(tmp);

    // 6. Stateful zeroized spreadsheet import (`preview` -> `resolve` -> `commit` -> `list_reports`)
    //    preserving secrets AND raw_balance across server-side session!
    let (_tmp_imp, imp_server) =
        setup_mcp_server_with(ToolsetProfile::Core, McpPermissions::full_access());
    let xlsx_bytes = build_xlsx_bytes(&[(
        "Cash",
        vec![
            vec!["Bank Name", "Primary", "Currency", "Balance", "Login", "Password"],
            vec!["ETH Vault", "Alex", "ETH", "1.50000000", "alex.eth", "vault-secret-pw-99"],
        ],
    )]);
    let preview = call_tool(
        &imp_server,
        1,
        "manage_import",
        json!({
            "action": "preview",
            "extension": "xlsx",
            "bytes_base64": encode_base64(&xlsx_bytes)
        }),
    );
    let plan_id = preview["plan_id"].as_str().unwrap().to_string();
    assert_eq!(preview["counts"]["needs_currency_scale"], json!(1));
    // Preview MUST NOT expose the plaintext password!
    assert!(!serde_json::to_string(&preview)
        .unwrap()
        .contains("vault-secret-pw-99"));

    let resolved = call_tool(
        &imp_server,
        2,
        "manage_import",
        json!({
            "action": "resolve",
            "plan_id": plan_id,
            "resolutions": [
                { "op": "set_currency_scale", "currency": "ETH", "scale": 8 }
            ]
        }),
    );
    assert_eq!(resolved["ready_to_commit"], json!(true));

    let committed = call_tool(
        &imp_server,
        3,
        "manage_import",
        json!({ "action": "commit", "plan_id": plan_id }),
    );
    assert_eq!(committed["rows_imported"], json!(1));

    // Verify both the re-parsed raw_balance (150_000_000) AND the preserved secret login_password survived!
    let bals = call_tool(&imp_server, 4, "get_account_balance", json!({ "name": "ETH" }));
    assert_eq!(bals["accounts"][0]["balance_minor"], json!(150_000_000));
    let logins = call_tool(&imp_server, 5, "manage_logins", json!({ "action": "list_logins" }));
    let lid = logins["items"][0]["id"].as_i64().unwrap();
    let rev_pw = call_tool(
        &imp_server,
        6,
        "reveal_secret",
        json!({ "entity": "login", "id": lid, "field": "password" }),
    );
    assert_eq!(rev_pw["value"], json!("vault-secret-pw-99"));

    let reports = call_tool(&imp_server, 7, "manage_import", json!({ "action": "list_reports" }));
    assert_eq!(reports["count"], json!(1));
}

#[test]
fn stdio_transport_framing_list_changed_and_secret_zeroization() {
    let (_tmp, server) =
        setup_mcp_server_with(ToolsetProfile::Core, McpPermissions::default_safe());

    let input = concat!(
        "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"2025-03-26\"}}\n",
        "{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n",
        "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/call\",\"params\":{\"name\":\"enable_toolset\",\"arguments\":{\"toolset\":\"daily\"}}}\n",
        "[{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"ping\"},{\"jsonrpc\":\"2.0\",\"method\":\"notifications/cancelled\"}]\n",
        "not-valid-json\n"
    );
    let mut out = Vec::new();
    serve_stdio(&server, Cursor::new(input.as_bytes()), &mut out).unwrap();

    let text = String::from_utf8(out).unwrap();
    let lines: Vec<&str> = text.lines().collect();
    // 1 initialize + 1 enable_toolset response + 1 notifications/tools/list_changed + 1 batch + 1 parse error = 5 lines!
    assert_eq!(lines.len(), 5, "unexpected stdio output:\n{text}");

    let r1: Value = serde_json::from_str(lines[0]).unwrap();
    assert_eq!(r1["id"], json!(1));
    let r2: Value = serde_json::from_str(lines[1]).unwrap();
    assert_eq!(r2["id"], json!(2));
    let notif: Value = serde_json::from_str(lines[2]).unwrap();
    assert_eq!(notif["method"], json!("notifications/tools/list_changed"));
    let r3: Value = serde_json::from_str(lines[3]).unwrap();
    assert!(r3.is_array());
    let r4: Value = serde_json::from_str(lines[4]).unwrap();
    assert_eq!(r4["error"]["code"], json!(ERR_PARSE_ERROR));

    // Unknown tool returns JSON-RPC -32602.
    let unknown = rpc(
        &server,
        9,
        "tools/call",
        json!({ "name": "nonexistent_legacy_tool", "arguments": {} }),
    );
    assert_eq!(unknown["error"]["code"], json!(ERR_INVALID_PARAMS));

    let mut secret_payload = json!({
        "name": "ok",
        "password": "p1",
        "login_password": "p2",
        "portal_password": "p3",
        "secret": "s1",
        "dob": "1990-01-01",
        "tax_id": "123-45-6789",
        "bytes_base64": "QUJD",
        "nested": { "cvv": "999", "token": "tok-123" }
    });
    zeroize_secret_json_fields(&mut secret_payload);
    assert_eq!(secret_payload["name"], json!("ok"));
    for k in [
        "password",
        "login_password",
        "portal_password",
        "secret",
        "dob",
        "tax_id",
        "bytes_base64",
    ] {
        assert_eq!(secret_payload[k], json!(""), "expected {k} zeroized");
    }
    assert_eq!(secret_payload["nested"]["cvv"], json!(""));
    assert_eq!(secret_payload["nested"]["token"], json!(""));
}

#[test]
fn mcp_include_closed_schema_and_filtering_across_all_register_tools() {
    let (_tmp, server) =
        setup_mcp_server_with(ToolsetProfile::Core, McpPermissions::full_access());

    // 1. Verify tools/list inputSchema exposes `include_closed` on all 5 register tools!
    let listed = rpc(&server, 1, "tools/list", json!({}));
    let tools = listed["result"]["tools"].as_array().unwrap();
    for tool_name in [
        "manage_accounts",
        "manage_cards_cash",
        "manage_investments_quotes",
        "manage_retirement_benefits",
        "manage_loans_properties",
    ] {
        let def = tools
            .iter()
            .find(|t| t["name"].as_str() == Some(tool_name))
            .unwrap_or_else(|| panic!("missing tool {tool_name}"));
        assert_eq!(
            def["inputSchema"]["properties"]["include_closed"]["type"].as_str(),
            Some("boolean"),
            "{tool_name} must advertise include_closed boolean property"
        );
    }

    // 2. Create 1 open + 1 closed record in every register category.
    let person = call_tool(
        &server,
        2,
        "manage_people",
        json!({
            "action": "create",
            "legal_name": "MCP Status Owner",
            "preferred_name": "Owner",
            "kind": "adult"
        }),
    );
    let pid = person["id"].as_i64().unwrap();

    let mut next_id = 10;
    let mut create_and_maybe_close = |name: &str,
                                      kind: &str,
                                      credit_limit: Option<i64>,
                                      bal_minor: i64,
                                      close: bool| {
        let mut args = json!({
            "action": "create",
            "name": name,
            "kind": kind,
            "primary_owner_id": pid,
            "currency": "USD"
        });
        if let Some(lim) = credit_limit {
            args["credit_limit"] = json!(lim);
        }
        let acc = call_tool(&server, next_id, "manage_accounts", args);
        next_id += 1;
        let aid = acc["id"].as_i64().unwrap();
        call_tool(
            &server,
            next_id,
            "set_account_balance",
            json!({ "account_id": aid, "amount_minor": bal_minor, "as_of": "2026-06-01" }),
        );
        next_id += 1;
        if close {
            call_tool(
                &server,
                next_id,
                "manage_accounts",
                json!({ "action": "close", "account_id": aid, "closed_on": "2026-06-15" }),
            );
            next_id += 1;
        }
        aid
    };

    create_and_maybe_close("Open Card", "credit_card", Some(500_000), 100_000, false);
    create_and_maybe_close("Closed Card", "credit_card", Some(2_000_000), 0, true);
    create_and_maybe_close("Open Checking", "checking", None, 250_000, false);
    create_and_maybe_close("Closed Savings", "savings", None, 900_000, true);
    create_and_maybe_close("Open Brokerage", "brokerage", None, 1_500_000, false);
    create_and_maybe_close("Closed Brokerage", "brokerage", None, 700_000, true);
    create_and_maybe_close("Open 401k", "retirement", None, 4_000_000, false);
    create_and_maybe_close("Closed IRA", "retirement", None, 800_000, true);
    create_and_maybe_close("Open Mortgage", "loan", None, 10_000_000, false);
    create_and_maybe_close("Closed Auto Loan", "loan", None, 0, true);

    let open_prop = call_tool(
        &server,
        next_id,
        "manage_loans_properties",
        json!({
            "action": "create_property",
            "nickname": "Open House",
            "kind": "primary_residence",
            "primary_owner_id": pid
        }),
    );
    next_id += 1;
    call_tool(
        &server,
        next_id,
        "manage_loans_properties",
        json!({
            "action": "save_property_value",
            "property_id": open_prop["id"],
            "amount": 45_000_000,
            "as_of": "2026-06-01"
        }),
    );
    next_id += 1;
    let closed_prop = call_tool(
        &server,
        next_id,
        "manage_loans_properties",
        json!({
            "action": "create_property",
            "nickname": "Sold House",
            "kind": "rental",
            "primary_owner_id": pid,
            "closed_on": "2026-05-01"
        }),
    );
    next_id += 1;
    call_tool(
        &server,
        next_id,
        "manage_loans_properties",
        json!({
            "action": "save_property_value",
            "property_id": closed_prop["id"],
            "amount": 30_000_000,
            "as_of": "2026-04-01"
        }),
    );
    next_id += 1;

    // 3. Exercise every register tool with omitted, null, false, and true `include_closed`!
    for (tool, action, open_n, all_n) in [
        ("manage_accounts", "list", 5usize, 10usize),
        ("manage_cards_cash", "list_cards", 1, 2),
        ("manage_cards_cash", "list_cash", 1, 2),
        ("manage_investments_quotes", "list_investments", 1, 2),
        ("manage_retirement_benefits", "list_accounts", 1, 2),
        ("manage_loans_properties", "list_loans", 1, 2),
        ("manage_loans_properties", "list_properties", 1, 2),
    ] {
        let def = call_tool(&server, next_id, tool, json!({ "action": action }));
        next_id += 1;
        let null_arg = call_tool(
            &server,
            next_id,
            tool,
            json!({ "action": action, "include_closed": null }),
        );
        next_id += 1;
        let only_open = call_tool(
            &server,
            next_id,
            tool,
            json!({ "action": action, "include_closed": false }),
        );
        next_id += 1;
        let with_closed = call_tool(
            &server,
            next_id,
            tool,
            json!({ "action": action, "include_closed": true }),
        );
        next_id += 1;

        assert_eq!(def["rows"].as_array().unwrap().len(), open_n, "{tool}:{action} omitted");
        assert_eq!(null_arg["rows"].as_array().unwrap().len(), open_n, "{tool}:{action} null");
        assert_eq!(only_open["rows"].as_array().unwrap().len(), open_n, "{tool}:{action} false");
        assert_eq!(with_closed["rows"].as_array().unwrap().len(), all_n, "{tool}:{action} true");
        assert_eq!(def["footer"], with_closed["footer"], "{tool}:{action} footer must be invariant");
    }

    // Confirm closed credit card never inflates open-card credit limit or utilization!
    let cards_all = call_tool(
        &server,
        next_id,
        "manage_cards_cash",
        json!({ "action": "list_cards", "include_closed": true }),
    );
    assert_eq!(cards_all["footer"]["credit_limit_total_minor"], json!(500_000));
    assert_eq!(cards_all["footer"]["open_card_balance_total_minor"], json!(100_000));

    // 4. Verify manage_snapshots(action: "insert_imported") accepts snake_case & PascalCase buckets
    //    after MCP bucket normalization!
    let imported = call_tool(
        &server,
        next_id + 1,
        "manage_snapshots",
        json!({
            "action": "insert_imported",
            "as_of": "2026-01-31",
            "include_entities": false,
            "recorded_total": 2_500_000,
            "components": [
                { "bucket": "cash", "amount_minor": 500_000 },
                { "bucket": "invested", "amount_minor": 1_000_000 },
                { "bucket": "RealEstate", "amount_minor": 1_000_000 }
            ]
        }),
    );
    assert_eq!(imported["total_minor"], json!(2_500_000));
    assert_eq!(imported["origin"], json!("Imported"));
}
