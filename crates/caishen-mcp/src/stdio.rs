use std::io::{self, BufRead, Write};

use serde_json::Value;
use zeroize::{Zeroize, Zeroizing};

use crate::backend::McpBackend;
use crate::protocol::ZeroizeJsonGuard;
use crate::server::McpServer;

/// Maximum bytes accepted for a single JSON-RPC line over stdio (16 MiB, covering 10 MiB base64 attachments).
pub const MAX_STDIO_LINE_BYTES: usize = 16 * 1024 * 1024;

/// Reads one newline-delimited frame from `reader` without ever buffering more than `max_bytes`.
///
/// Returns `Ok(None)` at clean EOF, `Ok(Some(false))` for a complete line within `max_bytes`, or
/// `Ok(Some(true))` if the line exceeded `max_bytes` (the oversized line is drained and `buf` is
/// zeroized and cleared).
pub fn read_bounded_line<R: BufRead>(
    reader: &mut R,
    buf: &mut Vec<u8>,
    max_bytes: usize,
) -> io::Result<Option<bool>> {
    buf.clear();
    let mut overflow = false;
    loop {
        let available = reader.fill_buf()?;
        if available.is_empty() {
            if buf.is_empty() && !overflow {
                return Ok(None);
            }
            return Ok(Some(overflow));
        }
        if let Some(pos) = available.iter().position(|&b| b == b'\n') {
            let chunk = &available[..=pos];
            if !overflow {
                if buf.len().saturating_add(chunk.len()) > max_bytes {
                    overflow = true;
                    buf.zeroize();
                    buf.clear();
                } else {
                    buf.extend_from_slice(chunk);
                }
            }
            reader.consume(pos + 1);
            return Ok(Some(overflow));
        }
        let len = available.len();
        if !overflow {
            if buf.len().saturating_add(len) > max_bytes {
                overflow = true;
                buf.zeroize();
                buf.clear();
            } else {
                buf.extend_from_slice(available);
            }
        }
        reader.consume(len);
    }
}

/// Runs a newline-delimited JSON-RPC 2.0 MCP loop over `reader` (stdin) and `writer` (stdout).
///
/// Diagnostics are never written to `writer`; incoming notifications emit no output line; server
/// notifications (such as `notifications/tools/list_changed`) are flushed cleanly after replies;
/// incoming line buffers are zeroized after each message is processed.
pub fn serve_stdio<B: McpBackend, R: BufRead, W: Write>(
    server: &McpServer<B>,
    mut reader: R,
    mut writer: W,
) -> io::Result<()> {
    let mut raw_buf = Zeroizing::new(Vec::with_capacity(4096));
    while let Some(overflow) = read_bounded_line(&mut reader, &mut raw_buf, MAX_STDIO_LINE_BYTES)? {
        if overflow {
            let err_line = serde_json::json!({
                "jsonrpc": "2.0",
                "id": serde_json::Value::Null,
                "error": {
                    "code": crate::protocol::ERR_INVALID_REQUEST,
                    "message": format!("JSON-RPC frame exceeds maximum size of {MAX_STDIO_LINE_BYTES} bytes")
                }
            });
            serde_json::to_writer(&mut writer, &err_line)?;
            writer.write_all(b"\n")?;
            writer.flush()?;
            continue;
        }

        let line = match String::from_utf8(std::mem::take(&mut *raw_buf)) {
            Ok(s) => Zeroizing::new(s),
            Err(err) => {
                let mut bad_bytes = err.into_bytes();
                bad_bytes.zeroize();
                let err_line = serde_json::json!({
                    "jsonrpc": "2.0",
                    "id": serde_json::Value::Null,
                    "error": {
                        "code": crate::protocol::ERR_PARSE_ERROR,
                        "message": "request frame is not valid UTF-8"
                    }
                });
                serde_json::to_writer(&mut writer, &err_line)?;
                writer.write_all(b"\n")?;
                writer.flush()?;
                continue;
            }
        };

        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(reply) = server.handle_str_zeroizing(trimmed) {
            writer.write_all(reply.as_bytes())?;
            writer.write_all(b"\n")?;
            let notifications = ZeroizeJsonGuard(Value::Array(server.take_pending_notifications()));
            for notif in notifications
                .as_array()
                .expect("notifications are an array")
            {
                serde_json::to_writer(&mut writer, notif)?;
                writer.write_all(b"\n")?;
            }
            writer.flush()?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;
    use std::sync::Arc;

    use serde_json::json;

    use super::*;
    use crate::{McpBackendError, McpCallResult, ERR_INVALID_REQUEST, MAX_JSONRPC_BATCH_SIZE};

    struct UnusedBackend;

    impl McpBackend for UnusedBackend {
        fn call_rpc(&self, method: &str, _params: Value) -> Result<McpCallResult, McpBackendError> {
            panic!("unexpected backend call: {method}")
        }

        fn request_backup(&self) -> Result<Value, McpBackendError> {
            panic!("unexpected backup request")
        }

        fn compact(&self) -> Result<Value, McpBackendError> {
            panic!("unexpected compaction request")
        }
    }

    struct FailingWriter {
        fail_on_write: bool,
    }

    impl Write for FailingWriter {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            if self.fail_on_write {
                return Err(io::ErrorKind::BrokenPipe.into());
            }
            Ok(buf.len())
        }

        fn flush(&mut self) -> io::Result<()> {
            Err(io::ErrorKind::BrokenPipe.into())
        }
    }

    #[test]
    fn stdio_propagates_writer_failures_and_skips_notification_only_frames() {
        let server = McpServer::new(Arc::new(UnusedBackend));
        let notifications =
            br#"[{"jsonrpc":"2.0","method":"ping"},{"jsonrpc":"2.0","id":null,"method":"ping"}]"#;
        let request = br#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#;

        for fail_on_write in [true, false] {
            serve_stdio(&server, &notifications[..], FailingWriter { fail_on_write }).unwrap();
            let error =
                serve_stdio(&server, &request[..], FailingWriter { fail_on_write }).unwrap_err();
            assert_eq!(error.kind(), io::ErrorKind::BrokenPipe);
        }
    }

    #[test]
    fn batch_cap_rejects_oversized_requests_before_processing() {
        let server = McpServer::new(Arc::new(UnusedBackend));
        let notification = json!({ "jsonrpc": "2.0", "method": "ping" });
        let mut batch = vec![notification; MAX_JSONRPC_BATCH_SIZE];
        batch[0]["id"] = json!(1);
        batch[MAX_JSONRPC_BATCH_SIZE - 1]["id"] = json!(2);
        let reply = server.handle_value(Value::Array(batch.clone())).unwrap();
        assert_eq!(reply.as_array().unwrap().len(), 2);
        assert_eq!(reply[0]["id"], 1);
        assert_eq!(reply[1]["id"], 2);

        batch[0] = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": { "name": "enable_toolset", "arguments": { "toolset": "daily" } }
        });
        batch.push(json!({ "jsonrpc": "2.0", "method": "ping" }));
        let reply = server.handle_value(Value::Array(batch.clone())).unwrap();
        assert_eq!(reply["error"]["code"], ERR_INVALID_REQUEST);
        assert!(server.take_pending_notifications().is_empty());

        for item in &mut batch {
            item.as_object_mut().unwrap().remove("id");
        }
        let reply = server.handle_value(Value::Array(batch)).unwrap();
        assert_eq!(reply["error"]["code"], ERR_INVALID_REQUEST);
    }

    #[test]
    fn read_bounded_line_enforces_cap_and_drains_oversized_frames() {
        let input = b"short\n0123456789abcdef\nok\n";
        let mut reader = Cursor::new(&input[..]);
        let mut buf = Vec::new();

        assert_eq!(
            read_bounded_line(&mut reader, &mut buf, 10).unwrap(),
            Some(false)
        );
        assert_eq!(buf, b"short\n");

        assert_eq!(
            read_bounded_line(&mut reader, &mut buf, 10).unwrap(),
            Some(true)
        );
        assert!(buf.is_empty());

        assert_eq!(
            read_bounded_line(&mut reader, &mut buf, 10).unwrap(),
            Some(false)
        );
        assert_eq!(buf, b"ok\n");

        assert_eq!(read_bounded_line(&mut reader, &mut buf, 10).unwrap(), None);
    }
}
