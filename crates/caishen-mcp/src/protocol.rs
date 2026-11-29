use std::ops::{Deref, DerefMut};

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

    pub fn into_value(self) -> Value {
        let mut response = Map::from_iter([
            ("jsonrpc".into(), Value::String(self.jsonrpc.into())),
            ("id".into(), self.id),
        ]);
        if let Some(result) = self.result {
            response.insert("result".into(), result);
        }
        if let Some(error) = self.error {
            let mut fields = Map::from_iter([
                ("code".into(), Value::from(error.code)),
                ("message".into(), Value::String(error.message)),
            ]);
            if let Some(data) = error.data {
                fields.insert("data".into(), data);
            }
            response.insert("error".into(), Value::Object(fields));
        }
        Value::Object(response)
    }
}

/// Owns an MCP JSON payload and zeroizes its secret fields on drop.
pub struct ZeroizeJsonGuard(pub Value);

impl Deref for ZeroizeJsonGuard {
    type Target = Value;

    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

impl DerefMut for ZeroizeJsonGuard {
    fn deref_mut(&mut self) -> &mut Self::Target {
        &mut self.0
    }
}

impl Drop for ZeroizeJsonGuard {
    fn drop(&mut self) {
        zeroize_secret_json_fields(&mut self.0);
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
                        | "text"
                        | "blob"
                        | "data"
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
    tool_result(vec![text_content(text)], structured, false)
}

/// Builds a successful MCP `tools/call` response with explicit MCP content blocks (such as native
/// `image` blocks or `resource_link` references) paired with concise metadata `structuredContent`.
pub fn tool_ok_with_content(content: Vec<Value>, structured: Value) -> Value {
    tool_result(content, ensure_structured_object(structured, None), false)
}

/// Builds a sanitized MCP `tools/call` error result (`isError: true`).
pub fn tool_error(code: &str, message: &str) -> Value {
    let structured = json!({
        "error": {
            "code": code,
            "message": message
        }
    });
    let text =
        serde_json::to_string_pretty(&structured).unwrap_or_else(|_| format!("{code}: {message}"));
    tool_result(vec![text_content(text)], structured, true)
}

fn text_content(text: String) -> Value {
    Value::Object(Map::from_iter([
        ("type".into(), Value::String("text".into())),
        ("text".into(), Value::String(text)),
    ]))
}

fn tool_result(content: Vec<Value>, structured: Value, is_error: bool) -> Value {
    Value::Object(Map::from_iter([
        ("content".into(), Value::Array(content)),
        ("structuredContent".into(), structured),
        ("isError".into(), Value::Bool(is_error)),
    ]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zeroization_wipes_tool_and_resource_content() {
        let mut response = json!([
            {
                "content": [
                    { "type": "text", "text": "qa-verify-text" },
                    { "type": "image", "data": "qa-verify-image" }
                ],
                "structuredContent": {
                    "bytes_base64": "qa-verify-bytes",
                    "csv": "qa-verify-csv",
                    "items": [{ "secret_note": "qa-verify-note" }]
                }
            },
            {
                "contents": [
                    { "uri": "caishen://qa-verify-text", "text": "qa-verify-text" },
                    { "uri": "caishen://qa-verify-blob", "blob": "qa-verify-blob" }
                ]
            }
        ]);

        zeroize_secret_json_fields(&mut response);

        for field in [
            "/0/content/0/text",
            "/0/content/1/data",
            "/0/structuredContent/bytes_base64",
            "/0/structuredContent/csv",
            "/0/structuredContent/items/0/secret_note",
            "/1/contents/0/text",
            "/1/contents/1/blob",
        ] {
            assert_eq!(response.pointer(field).and_then(Value::as_str), Some(""));
        }
        assert_eq!(response[0]["content"][1]["type"], "image");
        assert_eq!(
            response[1]["contents"][1]["uri"],
            "caishen://qa-verify-blob"
        );
    }

    #[test]
    fn owned_response_serialization_matches_borrowed_envelope() {
        for response in [
            JsonRpcResponse::ok(json!(1), json!({ "text": "qa-verify-text" })),
            JsonRpcResponse::err(Value::Null, ERR_INVALID_REQUEST, "invalid", None),
            JsonRpcResponse::err(
                json!(2),
                ERR_INVALID_PARAMS,
                "invalid",
                Some(json!("details")),
            ),
        ] {
            let expected = response.to_value();
            assert_eq!(response.into_value(), expected);
        }
    }
}
