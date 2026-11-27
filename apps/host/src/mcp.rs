use std::collections::{HashMap, VecDeque};
use std::convert::Infallible;
use std::io::{self, BufRead, Write};
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::task::{Context, Poll};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::body::Bytes;
use axum::extract::State;
use axum::http::header::{ACCEPT, CONTENT_TYPE};
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use caishen_core::{Book, Uuid};
use caishen_mcp::{
    read_bounded_line, serve_stdio, McpBackend, McpBackendError, McpCallResult, McpServer,
    RemoteMcpBackend, ERR_PARSE_ERROR, MAX_STDIO_LINE_BYTES,
};
use caishen_remote::{Certificate, Client, SecretString, MAX_RESPONSE_BYTES};
use futures_core::Stream;
use serde_json::{json, Value};
use tokio::sync::watch;
use zeroize::{Zeroize, Zeroizing};

use crate::config::{
    open_or_create_and_migrate, HostConfig, McpLocalConfig, McpRemoteConfig, MAX_SECRET_FILE_BYTES,
};
use crate::rpc::{dispatch_rpc, RpcError};
use crate::server::{validate_backup_root_and_dest, HostState, UndoLedger};

/// Standard MCP Streamable HTTP session identifier header.
pub const HEADER_MCP_SESSION_ID: &str = "mcp-session-id";

/// Maximum concurrent MCP HTTP sessions retained per `caishen host` instance.
pub const MAX_MCP_SESSIONS: usize = 256;

fn map_rpc_error(err: RpcError) -> McpBackendError {
    let msg = err.detail.unwrap_or_else(|| err.code.clone());
    McpBackendError::new(err.status, err.code, msg)
}

/// [`McpBackend`] backed directly by an open encrypted [`Book`] and [`UndoLedger`].
pub struct HostMcpBackend {
    book: Arc<RwLock<Book>>,
    undo_ledger: Arc<UndoLedger>,
    backup_dir: Option<PathBuf>,
    backup_seq: Arc<AtomicU64>,
    allow_local_import_path: bool,
}

impl HostMcpBackend {
    pub fn new(
        book: Arc<RwLock<Book>>,
        undo_ledger: Arc<UndoLedger>,
        backup_dir: Option<PathBuf>,
        backup_seq: Arc<AtomicU64>,
        allow_local_import_path: bool,
    ) -> Self {
        Self {
            book,
            undo_ledger,
            backup_dir,
            backup_seq,
            allow_local_import_path,
        }
    }
}

impl McpBackend for HostMcpBackend {
    fn call_rpc(&self, method: &str, params: Value) -> Result<McpCallResult, McpBackendError> {
        let (value, undo_token) =
            dispatch_rpc(&self.book, &self.undo_ledger, method, params).map_err(map_rpc_error)?;
        Ok(McpCallResult { value, undo_token })
    }

    fn request_backup(&self) -> Result<Value, McpBackendError> {
        let Some(ref backup_root) = self.backup_dir else {
            return Err(McpBackendError::new(
                503,
                "backup_dir_not_configured",
                "backup directory is not configured on this host/session",
            ));
        };
        let ts_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let seq = self.backup_seq.fetch_add(1, Ordering::Relaxed);
        let backup_name = format!("backup-{ts_ms}-{seq}");
        let dest =
            validate_backup_root_and_dest(backup_root, &backup_name).map_err(map_rpc_error)?;
        let book = self.book.read().expect("book lock poisoned");
        let report = book
            .backup_to_shared(&dest)
            .map_err(|e| map_rpc_error(RpcError::from_book(e)))?;
        Ok(json!({
            "backup_name": backup_name,
            "dest_path": dest.to_string_lossy(),
            "files_copied": report.files_copied,
            "bytes_copied": report.bytes_copied,
        }))
    }

    fn compact(&self) -> Result<Value, McpBackendError> {
        let book = self.book.read().expect("book lock poisoned");
        let (compacted, skipped) = book
            .compact_for_maintenance()
            .map_err(|e| map_rpc_error(RpcError::from_book(e)))?;
        Ok(json!({ "compacted": compacted, "skipped": skipped }))
    }

    fn preview_import(&self, params: Value) -> Result<Value, McpBackendError> {
        if let Some(path_str) = params.get("path").and_then(Value::as_str) {
            if !self.allow_local_import_path {
                return Err(McpBackendError::bad_request(
                    "local_path_forbidden",
                    "hosted MCP sessions do not read server paths; pass bytes_base64 and extension instead",
                ));
            }
            let trimmed = path_str.trim();
            if trimmed.is_empty() {
                return Err(McpBackendError::bad_request(
                    "invalid_params",
                    "path must be non-empty",
                ));
            }
            let book = self.book.read().expect("book lock poisoned");
            let plan = book
                .preview_import(Path::new(trimmed))
                .map_err(|e| map_rpc_error(RpcError::from_book(e)))?;
            return serde_json::to_value(plan.redacted())
                .map_err(|e| McpBackendError::internal(e.to_string()));
        }
        self.call_rpc("preview_import", params).map(|r| r.value)
    }
}

struct McpSessionEntry {
    server: Arc<McpServer<HostMcpBackend>>,
    close_tx: watch::Sender<bool>,
}

/// Bounded registry of active Streamable HTTP MCP sessions on `caishen host`.
pub struct McpSessionRegistry {
    backend: Arc<HostMcpBackend>,
    stateless_server: Arc<McpServer<HostMcpBackend>>,
    sessions: Mutex<HashMap<String, McpSessionEntry>>,
    order: Mutex<VecDeque<String>>,
}

impl McpSessionRegistry {
    pub fn new(backend: Arc<HostMcpBackend>) -> Self {
        let stateless_server = Arc::new(McpServer::new(Arc::clone(&backend)));
        Self {
            backend,
            stateless_server,
            sessions: Mutex::new(HashMap::new()),
            order: Mutex::new(VecDeque::new()),
        }
    }

    pub fn create_session(&self) -> (String, Arc<McpServer<HostMcpBackend>>) {
        let id = Uuid::new_v4().to_string();
        let server = Arc::new(McpServer::new(Arc::clone(&self.backend)));
        let (close_tx, _) = watch::channel(false);

        let mut sessions = self.sessions.lock().expect("mcp sessions lock poisoned");
        let mut order = self.order.lock().expect("mcp session order lock poisoned");
        while sessions.len() >= MAX_MCP_SESSIONS {
            if let Some(oldest) = order.pop_front() {
                if let Some(evicted) = sessions.remove(&oldest) {
                    let _ = evicted.close_tx.send(true);
                }
            } else {
                break;
            }
        }
        sessions.insert(
            id.clone(),
            McpSessionEntry {
                server: Arc::clone(&server),
                close_tx,
            },
        );
        order.push_back(id.clone());
        (id, server)
    }

    pub fn get_server(&self, session_id: &str) -> Option<Arc<McpServer<HostMcpBackend>>> {
        self.sessions
            .lock()
            .expect("mcp sessions lock poisoned")
            .get(session_id)
            .map(|e| Arc::clone(&e.server))
    }

    pub fn subscribe_close(&self, session_id: &str) -> Option<watch::Receiver<bool>> {
        self.sessions
            .lock()
            .expect("mcp sessions lock poisoned")
            .get(session_id)
            .map(|e| e.close_tx.subscribe())
    }

    pub fn remove_session(&self, session_id: &str) -> bool {
        let removed = self
            .sessions
            .lock()
            .expect("mcp sessions lock poisoned")
            .remove(session_id);
        let mut order = self.order.lock().expect("mcp session order lock poisoned");
        if let Some(pos) = order.iter().position(|s| s == session_id) {
            order.remove(pos);
        }
        if let Some(entry) = removed {
            let _ = entry.close_tx.send(true);
            true
        } else {
            false
        }
    }

    pub fn stateless(&self) -> Arc<McpServer<HostMcpBackend>> {
        Arc::clone(&self.stateless_server)
    }

    pub fn close_all(&self) {
        let mut sessions = self.sessions.lock().expect("mcp sessions lock poisoned");
        for (_, entry) in sessions.drain() {
            let _ = entry.close_tx.send(true);
        }
        self.order
            .lock()
            .expect("mcp session order lock poisoned")
            .clear();
    }
}

fn header_session_id(headers: &HeaderMap) -> Option<String> {
    headers
        .get(HEADER_MCP_SESSION_ID)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn is_initialize_payload(val: &Value) -> bool {
    match val {
        Value::Object(map) => map.get("method").and_then(Value::as_str) == Some("initialize"),
        Value::Array(items) => items
            .iter()
            .any(|v| v.get("method").and_then(Value::as_str) == Some("initialize")),
        _ => false,
    }
}

fn wants_sse_only(headers: &HeaderMap) -> bool {
    let Some(accept) = headers.get(ACCEPT).and_then(|v| v.to_str().ok()) else {
        return false;
    };
    let lower = accept.to_ascii_lowercase();
    lower.contains("text/event-stream")
        && !lower.contains("application/json")
        && !lower.contains("*/*")
}

fn attach_session_header(resp: &mut Response, session_id: Option<&str>) {
    if let Some(sid) = session_id {
        if let Ok(val) = HeaderValue::from_str(sid) {
            resp.headers_mut()
                .insert(HeaderName::from_static(HEADER_MCP_SESSION_ID), val);
        }
    }
}

/// Handles Streamable HTTP `POST /mcp` (JSON-RPC 2.0 request, notification, or batch).
///
/// Always guarded by `require_bearer_auth` middleware on `caishen host`.
pub async fn handle_mcp_post(
    State(state): State<Arc<HostState>>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let payload: Value = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(_) => {
            return (
                StatusCode::BAD_REQUEST,
                axum::Json(json!({
                    "jsonrpc": "2.0",
                    "id": Value::Null,
                    "error": {
                        "code": ERR_PARSE_ERROR,
                        "message": "invalid JSON-RPC payload"
                    }
                })),
            )
                .into_response();
        }
    };

    let incoming_sid = header_session_id(&headers);
    let registry = state.mcp_sessions();
    let (session_id_out, server) = if is_initialize_payload(&payload) {
        let (sid, srv) = registry.create_session();
        (Some(sid), srv)
    } else if let Some(sid) = incoming_sid {
        let Some(srv) = registry.get_server(&sid) else {
            return (
                StatusCode::NOT_FOUND,
                axum::Json(json!({ "code": "mcp_session_not_found" })),
            )
                .into_response();
        };
        (Some(sid), srv)
    } else {
        (None, registry.stateless())
    };

    let sse_only = wants_sse_only(&headers);
    let result = tokio::task::spawn_blocking(move || server.handle_value(payload)).await;
    let reply_opt = match result {
        Ok(v) => v,
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                axum::Json(json!({
                    "jsonrpc": "2.0",
                    "id": Value::Null,
                    "error": { "code": -32603, "message": "internal MCP worker error" }
                })),
            )
                .into_response();
        }
    };

    let mut resp = match reply_opt {
        None => StatusCode::ACCEPTED.into_response(),
        Some(reply_json) if sse_only => {
            let encoded = serde_json::to_string(&reply_json).unwrap_or_else(|_| "{}".to_string());
            let sse_body = format!("event: message\ndata: {encoded}\n\n");
            let mut r = (StatusCode::OK, sse_body).into_response();
            r.headers_mut().insert(
                CONTENT_TYPE,
                HeaderValue::from_static("text/event-stream; charset=utf-8"),
            );
            r.headers_mut().insert(
                HeaderName::from_static("x-accel-buffering"),
                HeaderValue::from_static("no"),
            );
            r
        }
        Some(reply_json) => (StatusCode::OK, axum::Json(reply_json)).into_response(),
    };

    attach_session_header(&mut resp, session_id_out.as_deref());
    resp
}

struct McpSseStream {
    sent_ready: bool,
    close_rx: Option<watch::Receiver<bool>>,
    wait_fut: Option<Pin<Box<dyn std::future::Future<Output = bool> + Send>>>,
}

impl Stream for McpSseStream {
    type Item = Result<Event, Infallible>;

    fn poll_next(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let this = self.get_mut();
        if !this.sent_ready {
            this.sent_ready = true;
            return Poll::Ready(Some(Ok(Event::default().comment("caishen-mcp-ready"))));
        }
        if this.wait_fut.is_none() {
            if let Some(mut rx) = this.close_rx.take() {
                this.wait_fut = Some(Box::pin(async move {
                    if *rx.borrow() {
                        return true;
                    }
                    while rx.changed().await.is_ok() {
                        if *rx.borrow() {
                            return true;
                        }
                    }
                    true
                }));
            } else {
                this.wait_fut = Some(Box::pin(async {
                    std::future::pending::<()>().await;
                    true
                }));
            }
        }
        if let Some(fut) = this.wait_fut.as_mut() {
            match fut.as_mut().poll(cx) {
                Poll::Ready(_) => Poll::Ready(None),
                Poll::Pending => Poll::Pending,
            }
        } else {
            Poll::Ready(None)
        }
    }
}

/// Handles Streamable HTTP `GET /mcp` SSE readiness stream.
///
/// Always guarded by `require_bearer_auth` middleware on `caishen host`.
pub async fn handle_mcp_get(
    State(state): State<Arc<HostState>>,
    headers: HeaderMap,
) -> Response {
    let incoming_sid = header_session_id(&headers);
    let close_rx = if let Some(ref sid) = incoming_sid {
        let Some(rx) = state.mcp_sessions().subscribe_close(sid) else {
            return (
                StatusCode::NOT_FOUND,
                axum::Json(json!({ "code": "mcp_session_not_found" })),
            )
                .into_response();
        };
        Some(rx)
    } else {
        None
    };

    let stream = McpSseStream {
        sent_ready: false,
        close_rx,
        wait_fut: None,
    };
    let mut resp = Sse::new(stream)
        .keep_alive(KeepAlive::new().interval(Duration::from_secs(30)).text("keepalive"))
        .into_response();
    resp.headers_mut().insert(
        HeaderName::from_static("x-accel-buffering"),
        HeaderValue::from_static("no"),
    );
    attach_session_header(&mut resp, incoming_sid.as_deref());
    resp
}

/// Handles Streamable HTTP `DELETE /mcp` session termination.
///
/// Always guarded by `require_bearer_auth` middleware on `caishen host`.
pub async fn handle_mcp_delete(
    State(state): State<Arc<HostState>>,
    headers: HeaderMap,
) -> Response {
    if let Some(sid) = header_session_id(&headers) {
        if !state.mcp_sessions().remove_session(&sid) {
            return (
                StatusCode::NOT_FOUND,
                axum::Json(json!({ "code": "mcp_session_not_found" })),
            )
                .into_response();
        }
    }
    StatusCode::NO_CONTENT.into_response()
}

/// Runs `caishen mcp --book <dir>` over stdin/stdout with diagnostics strictly on stderr.
pub fn run_mcp_local_stdio(
    cfg: McpLocalConfig,
    passphrase: Zeroizing<String>,
) -> Result<(), String> {
    let host_cfg = HostConfig {
        book_dir: cfg.book_dir,
        backup_dir: cfg.backup_dir.clone(),
        bind_addr: "127.0.0.1:0".parse().expect("loopback socket addr"),
        time_zone: cfg.time_zone,
        fail_migrate_for_test: false,
    };
    let book = open_or_create_and_migrate(&host_cfg, passphrase)?;
    let book_lock = Arc::new(RwLock::new(book));
    let undo_ledger = Arc::new(UndoLedger::new());
    let backend = Arc::new(HostMcpBackend::new(
        Arc::clone(&book_lock),
        undo_ledger,
        cfg.backup_dir,
        Arc::new(AtomicU64::new(1)),
        true,
    ));
    let server = McpServer::new(backend);

    let stdin = io::stdin();
    let stdout = io::stdout();
    let res = serve_stdio(&server, stdin.lock(), stdout.lock())
        .map_err(|e| format!("stdio transport error: {e}"));

    if let Ok(mut b) = book_lock.write() {
        b.lock();
    }
    res
}

fn read_bounded_cert_file(path: &Path) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let file =
        std::fs::File::open(path).map_err(|e| format!("unable to open cert file: {e}"))?;
    let meta = file
        .metadata()
        .map_err(|e| format!("unable to stat cert file: {e}"))?;
    if meta.is_dir() {
        return Err("cert file path points to a directory".to_string());
    }
    let mut bytes = Vec::new();
    file.take((MAX_SECRET_FILE_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("unable to read cert file: {e}"))?;
    if bytes.len() > MAX_SECRET_FILE_BYTES {
        return Err(format!(
            "cert file exceeds maximum size of {MAX_SECRET_FILE_BYTES} bytes"
        ));
    }
    if bytes.is_empty() {
        return Err("cert file is empty".to_string());
    }
    Ok(bytes)
}

/// Runs `caishen mcp --url <https://...>` over stdin/stdout forwarding securely over TLS.
///
/// - When `cert_file` (`--cert-file` or `CAISHEN_CERT_FILE`) is supplied, connects using pinned-cert
///   [`caishen_remote::Client`] + [`RemoteMcpBackend`].
/// - Otherwise connects over HTTPS (TLS 1.2+, webpki root CAs, zero redirects) directly to the
///   remote `/mcp` Streamable HTTP endpoint with Bearer authentication.
pub fn run_mcp_remote_stdio(
    cfg: McpRemoteConfig,
    token: Zeroizing<String>,
) -> Result<(), String> {
    if let Some(cert_path) = cfg.cert_file {
        let cert_bytes = read_bounded_cert_file(&cert_path)?;
        let cert = Certificate(cert_bytes);
        let secret = SecretString::new(token.as_str());
        drop(token);
        let client = Client::connect(&cfg.url, secret, &cert)
            .map_err(|e| format!("remote TLS connection failed: {e}"))?;
        let backend = Arc::new(RemoteMcpBackend::new(client));
        let server = McpServer::new(backend);
        let stdin = io::stdin();
        let stdout = io::stdout();
        return serve_stdio(&server, stdin.lock(), stdout.lock())
            .map_err(|e| format!("stdio transport error: {e}"));
    }

    // Public CA-signed HTTPS `/mcp` proxy bridge over stdio.
    let parsed = reqwest::Url::parse(cfg.url.trim())
        .map_err(|_| "invalid https endpoint URL".to_string())?;
    if parsed.scheme() != "https" || parsed.host_str().is_none() {
        return Err("caishen mcp --url requires an https:// endpoint".to_string());
    }
    if !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
    {
        return Err("endpoint URL must not contain credentials, query, or fragment".to_string());
    }
    let mcp_url = if parsed.path().ends_with("/mcp") {
        parsed
    } else {
        let mut base = parsed;
        let base_path = base.path().trim_end_matches('/');
        let joined = format!("{base_path}/mcp");
        base.set_path(&joined);
        base
    };

    let auth_raw = Zeroizing::new(format!("Bearer {}", token.as_str()));
    drop(token);
    let mut auth_header =
        HeaderValue::from_str(&auth_raw).map_err(|_| "invalid bearer token characters".to_string())?;
    auth_header.set_sensitive(true);
    drop(auth_raw);

    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| format!("runtime error: {e}"))?;

    let http = reqwest::Client::builder()
        .min_tls_version(reqwest::tls::Version::TLS_1_2)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| format!("TLS client init failed: {e}"))?;

    let stdin = io::stdin();
    let stdout = io::stdout();
    proxy_stdio_to_remote_mcp(&rt, &http, &mcp_url, &auth_header, stdin.lock(), stdout.lock())
        .map_err(|e| format!("remote MCP stdio bridge error: {e}"))
}

fn proxy_stdio_to_remote_mcp<R: BufRead, W: Write>(
    rt: &tokio::runtime::Runtime,
    http: &reqwest::Client,
    mcp_url: &reqwest::Url,
    auth_header: &HeaderValue,
    mut reader: R,
    mut writer: W,
) -> io::Result<()> {
    let mut session_id: Option<String> = None;
    let mut raw_buf = Vec::with_capacity(4096);
    while let Some(overflow) = read_bounded_line(&mut reader, &mut raw_buf, MAX_STDIO_LINE_BYTES)? {
        if overflow {
            let err_line = json!({
                "jsonrpc": "2.0",
                "id": Value::Null,
                "error": {
                    "code": -32600,
                    "message": format!("request frame exceeds maximum size of {MAX_STDIO_LINE_BYTES} bytes")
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
                let err_line = json!({
                    "jsonrpc": "2.0",
                    "id": Value::Null,
                    "error": { "code": ERR_PARSE_ERROR, "message": "request frame is not valid UTF-8" }
                });
                serde_json::to_writer(&mut writer, &err_line)?;
                writer.write_all(b"\n")?;
                writer.flush()?;
                continue;
            }
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            line.zeroize();
            continue;
        }
        let payload_bytes = Zeroizing::new(trimmed.as_bytes().to_vec());
        line.zeroize();

        let resp_res = rt.block_on(async {
            let mut req = http
                .post(mcp_url.clone())
                .header(reqwest::header::AUTHORIZATION, auth_header.clone())
                .header(
                    reqwest::header::CONTENT_TYPE,
                    HeaderValue::from_static("application/json"),
                )
                .header(
                    reqwest::header::ACCEPT,
                    HeaderValue::from_static("application/json"),
                );
            if let Some(ref sid) = session_id {
                req = req.header(HEADER_MCP_SESSION_ID, sid.as_str());
            }
            let resp = req
                .body(payload_bytes.to_vec())
                .send()
                .await
                .map_err(|e| format!("remote request failed: {e}"))?;
            let status = resp.status();
            let new_sid = resp
                .headers()
                .get(HEADER_MCP_SESSION_ID)
                .and_then(|v| v.to_str().ok())
                .map(str::to_string);
            if status == StatusCode::ACCEPTED || status == StatusCode::NO_CONTENT {
                return Ok::<_, String>((new_sid, None));
            }
            if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
                return Err("remote MCP server rejected bearer token".to_string());
            }
            let mut body_buf = Zeroizing::new(Vec::new());
            let mut resp = resp;
            while let Some(chunk) = resp
                .chunk()
                .await
                .map_err(|e| format!("failed reading remote response: {e}"))?
            {
                if body_buf.len().saturating_add(chunk.len()) > MAX_RESPONSE_BYTES {
                    return Err("remote MCP response exceeds size limit".to_string());
                }
                body_buf.extend_from_slice(&chunk);
            }
            if !status.is_success() {
                return Err(format!("remote MCP HTTP status {}", status.as_u16()));
            }
            Ok((new_sid, Some(body_buf)))
        });

        match resp_res {
            Ok((new_sid, maybe_body)) => {
                if let Some(sid) = new_sid {
                    session_id = Some(sid);
                }
                if let Some(body) = maybe_body {
                    let s = String::from_utf8_lossy(&body);
                    let single_line = s.trim();
                    if !single_line.is_empty() {
                        writer.write_all(single_line.as_bytes())?;
                        writer.write_all(b"\n")?;
                        writer.flush()?;
                    }
                }
            }
            Err(msg) => {
                let err_line = json!({
                    "jsonrpc": "2.0",
                    "id": Value::Null,
                    "error": { "code": -32603, "message": msg }
                });
                serde_json::to_writer(&mut writer, &err_line)?;
                writer.write_all(b"\n")?;
                writer.flush()?;
            }
        }
    }
    raw_buf.zeroize();

    if let Some(sid) = session_id {
        rt.block_on(async {
            let _ = http
                .delete(mcp_url.clone())
                .header(reqwest::header::AUTHORIZATION, auth_header.clone())
                .header(HEADER_MCP_SESSION_ID, sid)
                .send()
                .await;
        });
    }
    Ok(())
}
