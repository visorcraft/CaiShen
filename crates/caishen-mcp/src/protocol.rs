use caishen_core::{Uuid, MCP_PROTOCOL_VERSION, MCP_SUPPORTED_PROTOCOL_VERSIONS};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use zeroize::Zeroize;

pub const ERR_PARSE_ERROR: i64 = -32700;
pub const ERR_INVALID_REQUEST: i64 = -32600;
pub const ERR_METHOD_NOT_FOUND: i64 = -32601;
pub const ERR_INVALID_PARAMS: i64 = -32602;
pub const ERR_INTERNAL_ERROR: i64 = -32603;
pub const ERR_RESOURCE_NOT_FOUND: i64 = -32002;

/// Negotiates an MCP protocol revision during `initialize`.
///
/// Supports `2025-03-26` (default) and `2024-11-05`.
pub fn negotiate_protocol_version(requested: Option<&str>) -> &'static str {
    if let Some(req) = requested {
        for &ver in MCP_SUPPORTED_PROTOCOL_VERSIONS {
            if req == ver {
                return ver;
            }
        }
    }
    MCP_PROTOCOL_VERSION
}

/// Incoming JSON-RPC 2.0 request or notification.
#[derive(Debug, Clone, Deserialize)]
pub struct JsonRpcRequest {
    pub jsonrpc: String,
    #[serde(default)]
    pub id: Option<Value>,
    pub method: String,
    #[serde(default)]
    pub params: Option<Value>,
}

/// Outgoing JSON-RPC 2.0 error payload.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct JsonRpcError {
    pub code: i64,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
}

/// Outgoing JSON-RPC 2.0 response envelope.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct JsonRpcResponse {
    pub jsonrpc: &'static str,
    pub id: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<JsonRpcError>,
}

impl JsonRpcResponse {
    pub fn ok(id: Value, result: Value) -> Self {
        Self {
            jsonrpc: "2.0",
            id,
            result: Some(result),
            error: None,
        }
    }

    pub fn err(id: Value, code: i64, message: impl Into<String>, data: Option<Value>) -> Self {
        Self {
            jsonrpc: "2.0",
            id,
            result: None,
            error: Some(JsonRpcError {
                code,
                message: message.into(),
                data,
            }),
        }
    }

    pub fn to_value(&self) -> Value {
        serde_json::to_value(self).unwrap_or_else(|_| {
            json!({
                "jsonrpc": "2.0",
                "id": Value::Null,
                "error": { "code": ERR_INTERNAL_ERROR, "message": "failed to serialize response" }
            })
        })
    }
}

/// Recursively zeroizes all known secret string fields in an MCP JSON payload so plaintext
/// credentials, PII, or binary attachment payloads do not linger in freed heap buffers.
pub fn zeroize_secret_json_fields(val: &mut Value) {
    match val {
        Value::Object(map) => {
            for (k, v) in map.iter_mut() {
                if matches!(
                    k.as_str(),
                    "secret_note"
                        | "policy_number"
                        | "vin"
                        | "full_number"
                        | "expiration"
                        | "cvv"
                        | "pin"
                        | "account_number"
                        | "member_number"
                        | "confirmation_number"
                        | "eft_number"
                        | "document_number"
                        | "passphrase"
                        | "old_passphrase"
                        | "new_passphrase"
                        | "confirmed"
                        | "token"
                        | "password"
                        | "login_password"
                        | "portal_password"
                        | "secret"
                        | "dob"
                        | "tax_id"
                        | "value"
                        | "csv"
                        | "bytes_base64"
                        | "admin_secret"
                        | "code_verifier"
                ) {
                    if let Value::String(s) = v {
                        s.zeroize();
                        continue;
                    }
                }
                zeroize_secret_json_fields(v);
            }
        }
        Value::Array(items) => {
            for item in items.iter_mut() {
                zeroize_secret_json_fields(item);
            }
        }
        _ => {}
    }
}

/// Ensures `structuredContent` is always a JSON object per MCP 2025-03-26 specification.
pub fn ensure_structured_object(val: Value, undo_token: Option<Uuid>) -> Value {
    let mut map = match val {
        Value::Object(m) => m,
        Value::Array(items) => {
            let mut m = Map::new();
            m.insert("count".to_string(), Value::from(items.len()));
            m.insert("items".to_string(), Value::Array(items));
            m
        }
        Value::Null => {
            let mut m = Map::new();
            m.insert("ok".to_string(), Value::Bool(true));
            m
        }
        primitive => {
            let mut m = Map::new();
            m.insert("result".to_string(), primitive);
            m
        }
    };
    if let Some(tok) = undo_token {
        map.insert("undo_token".to_string(), Value::String(tok.to_string()));
    }
    Value::Object(map)
}

/// Builds a successful MCP `tools/call` response containing both human-readable JSON text content
/// and a valid `structuredContent` object.
pub fn tool_ok(val: Value, undo_token: Option<Uuid>) -> Value {
    let structured = ensure_structured_object(val, undo_token);
    let text = serde_json::to_string_pretty(&structured).unwrap_or_else(|_| "{}".to_string());
    json!({
        "content": [
            {
                "type": "text",
                "text": text
            }
        ],
        "structuredContent": structured,
        "isError": false
    })
}

/// Builds a successful MCP `tools/call` response with explicit MCP content blocks (such as native
/// `image` blocks or `resource_link` references) paired with concise metadata `structuredContent`.
pub fn tool_ok_with_content(content: Vec<Value>, structured: Value) -> Value {
    let structured = ensure_structured_object(structured, None);
    json!({
        "content": content,
        "structuredContent": structured,
        "isError": false
    })
}

/// Builds a sanitized MCP `tools/call` error result (`isError: true`).
pub fn tool_error(code: &str, message: &str) -> Value {
    let structured = json!({
        "error": {
            "code": code,
            "message": message
        }
    });
    let text = serde_json::to_string_pretty(&structured)
        .unwrap_or_else(|_| format!("{code}: {message}"));
    json!({
        "content": [
            {
                "type": "text",
                "text": text
            }
        ],
        "structuredContent": structured,
        "isError": true
    })
}
