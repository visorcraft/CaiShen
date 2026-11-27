use std::io::{self, BufRead, Write};

use zeroize::Zeroize;

use crate::backend::McpBackend;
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
    let mut raw_buf = Vec::with_capacity(4096);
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

        let mut line = match String::from_utf8(std::mem::take(&mut raw_buf)) {
            Ok(s) => s,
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
        if !trimmed.is_empty() {
            if let Some(reply) = server.handle_str(trimmed) {
                writer.write_all(reply.as_bytes())?;
                writer.write_all(b"\n")?;
                for notif in server.take_pending_notifications() {
                    serde_json::to_writer(&mut writer, &notif)?;
                    writer.write_all(b"\n")?;
                }
                writer.flush()?;
            }
        }
        line.zeroize();
    }
    raw_buf.zeroize();
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    use super::*;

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
