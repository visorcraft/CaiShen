use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};

use axum::extract::{Path as AxumPath, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use caishen_core::{about_info, BalanceEdit, Book, Date, SaveBalance, Uuid, SCHEMA_VERSION};
use serde::Deserialize;
use serde_json::{json, Value};
use subtle::ConstantTimeEq;
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use zeroize::Zeroizing;

use crate::config::{
    open_or_create_and_migrate, validate_loopback_bind, HostConfig, LoadedSecrets, ENV_PASSPHRASE,
    ENV_TOKEN,
};
use crate::rpc::{dispatch_rpc, is_mutating_rpc, RpcError};

pub const HEADER_SCHEMA_VERSION: &str = "x-caishen-schema-version";

pub struct HostState {
    book: Arc<RwLock<Book>>,
    token: Zeroizing<Vec<u8>>,
    backup_dir: Option<PathBuf>,
    backup_seq: AtomicU64,
}

impl HostState {
    fn verify_bearer(&self, headers: &HeaderMap) -> bool {
        let Some(raw) = headers
            .get(axum::http::header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
        else {
            return false;
        };
        let Some(provided) = raw.strip_prefix("Bearer ") else {
            return false;
        };
        let a = provided.as_bytes();
        let b = self.token.as_slice();
        if a.len() != b.len() || a.is_empty() {
            return false;
        }
        bool::from(a.ct_eq(b))
    }
}

fn check_schema_version(headers: &HeaderMap) -> Option<Response> {
    let raw = headers
        .get(HEADER_SCHEMA_VERSION)
        .and_then(|v| v.to_str().ok())?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let client_version: i64 = match trimmed.parse() {
        Ok(v) => v,
        Err(_) => {
            return Some(
                (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "code": "invalid_schema_version_header" })),
                )
                    .into_response(),
            );
        }
    };
    if client_version != SCHEMA_VERSION {
        let upgrade_side = if client_version < SCHEMA_VERSION {
            "client"
        } else {
            "server"
        };
        return Some(
            (
                StatusCode::CONFLICT,
                Json(json!({
                    "code": "schema_mismatch",
                    "client_version": client_version,
                    "book_version": SCHEMA_VERSION,
                    "upgrade_side": upgrade_side,
                })),
            )
                .into_response(),
        );
    }
    None
}

fn unauthorized() -> Response {
    (StatusCode::UNAUTHORIZED, Json(json!({ "code": "unauthorized" }))).into_response()
}

/// Strict command envelope forbidding client-supplied snapshot rows (`SPEC.md` §5, `PLAN.md` Task 11).
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct SaveBalancePayload {
    account_id: i64,
    expected_version: i64,
    idempotency_key: Uuid,
    edit: BalanceEdit,
}

async fn handle_health() -> impl IntoResponse {
    (StatusCode::OK, Json(json!({ "ok": true })))
}

async fn handle_status(State(state): State<Arc<HostState>>, headers: HeaderMap) -> Response {
    if !state.verify_bearer(&headers) {
        return unauthorized();
    }
    let book_lock = Arc::clone(&state.book);
    let res = tokio::task::spawn_blocking(move || {
        let book = book_lock.read().expect("book lock poisoned");
        let settings = book.settings()?;
        let today = book.today()?;
        Ok::<_, caishen_core::BookError>((settings, today))
    })
    .await;

    let env_secrets_cleared =
        std::env::var(ENV_PASSPHRASE).is_err() && std::env::var(ENV_TOKEN).is_err();

    match res {
        Ok(Ok((settings, today))) => (
            StatusCode::OK,
            Json(json!({
                "schema_version": SCHEMA_VERSION,
                "book_status": settings,
                "about_info": about_info(),
                "env_secrets_cleared": env_secrets_cleared,
                "today": today.to_string(),
            })),
        )
            .into_response(),
        Ok(Err(err)) => {
            let rpc = RpcError::from_book(err);
            let status = StatusCode::from_u16(rpc.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
            (status, Json(rpc.to_json())).into_response()
        }
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "code": "internal" })),
        )
            .into_response(),
    }
}

async fn handle_save_balance(
    State(state): State<Arc<HostState>>,
    headers: HeaderMap,
    Json(payload): Json<SaveBalancePayload>,
) -> Response {
    if !state.verify_bearer(&headers) {
        return unauthorized();
    }
    if let Some(resp) = check_schema_version(&headers) {
        return resp;
    }

    let cmd = SaveBalance {
        account_id: payload.account_id,
        expected_version: payload.expected_version,
        idempotency_key: payload.idempotency_key,
        edit: payload.edit,
    };
    let book_lock = Arc::clone(&state.book);
    let res = tokio::task::spawn_blocking(move || {
        let book = book_lock.read().expect("book lock poisoned");
        book.save_balance_shared(cmd)
    })
    .await;

    match res {
        Ok(Ok(outcome)) => (StatusCode::OK, Json(outcome)).into_response(),
        Ok(Err(err)) => {
            let rpc = RpcError::from_book(err);
            let status = StatusCode::from_u16(rpc.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
            (status, Json(rpc.to_json())).into_response()
        }
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "code": "internal" })),
        )
            .into_response(),
    }
}

async fn handle_backup(
    State(state): State<Arc<HostState>>,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> Response {
    if !state.verify_bearer(&headers) {
        return unauthorized();
    }
    if let Some(resp) = check_schema_version(&headers) {
        return resp;
    }

    // Hosted backup NEVER accepts a destination path from the client (`SPEC.md` §19, `PLAN.md` Task 11).
    if !body.is_empty() {
        let parsed: Result<Value, _> = serde_json::from_slice(&body);
        match parsed {
            Ok(Value::Null) => {}
            Ok(Value::Object(map)) if map.is_empty() => {}
            _ => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({
                        "code": "client_backup_path_forbidden",
                        "detail": "backup command accepts no client parameters; destination is configured on the host"
                    })),
                )
                    .into_response();
            }
        }
    }

    let Some(ref backup_root) = state.backup_dir else {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({ "code": "backup_dir_not_configured" })),
        )
            .into_response();
    };

    let ts_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let seq = state.backup_seq.fetch_add(1, Ordering::Relaxed);
    let backup_name = format!("backup-{ts_ms}-{seq}");
    let dest = backup_root.join(&backup_name);

    let book_lock = Arc::clone(&state.book);
    let dest_clone = dest.clone();
    let res = tokio::task::spawn_blocking(move || {
        let book = book_lock.read().expect("book lock poisoned");
        book.backup_to_shared(&dest_clone)
    })
    .await;

    match res {
        Ok(Ok(report)) => (
            StatusCode::OK,
            Json(json!({
                "backup_name": backup_name,
                "dest_path": dest.to_string_lossy(),
                "files_copied": report.files_copied,
                "bytes_copied": report.bytes_copied,
            })),
        )
            .into_response(),
        Ok(Err(err)) => {
            let rpc = RpcError::from_book(err);
            let status = StatusCode::from_u16(rpc.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
            (status, Json(rpc.to_json())).into_response()
        }
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "code": "internal" })),
        )
            .into_response(),
    }
}

async fn handle_compact(State(state): State<Arc<HostState>>, headers: HeaderMap) -> Response {
    if !state.verify_bearer(&headers) {
        return unauthorized();
    }
    if let Some(resp) = check_schema_version(&headers) {
        return resp;
    }

    let book_lock = Arc::clone(&state.book);
    let res = tokio::task::spawn_blocking(move || {
        let book = book_lock.read().expect("book lock poisoned");
        book.compact_for_maintenance()
    })
    .await;

    match res {
        Ok(Ok((compacted, skipped))) => (
            StatusCode::OK,
            Json(json!({ "compacted": compacted, "skipped": skipped })),
        )
            .into_response(),
        Ok(Err(err)) => {
            let rpc = RpcError::from_book(err);
            let status = StatusCode::from_u16(rpc.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
            (status, Json(rpc.to_json())).into_response()
        }
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "code": "internal" })),
        )
            .into_response(),
    }
}

async fn handle_rpc(
    State(state): State<Arc<HostState>>,
    headers: HeaderMap,
    AxumPath(method): AxumPath<String>,
    body: axum::body::Bytes,
) -> Response {
    if !state.verify_bearer(&headers) {
        return unauthorized();
    }
    if is_mutating_rpc(&method) {
        if let Some(resp) = check_schema_version(&headers) {
            return resp;
        }
    }

    let params: Value = if body.is_empty() {
        Value::Null
    } else {
        match serde_json::from_slice(&body) {
            Ok(v) => v,
            Err(e) => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "code": "invalid_json", "detail": e.to_string() })),
                )
                    .into_response();
            }
        }
    };

    let book_lock = Arc::clone(&state.book);
    let res = tokio::task::spawn_blocking(move || dispatch_rpc(&book_lock, &method, params)).await;

    match res {
        Ok(Ok(val)) => (StatusCode::OK, Json(val)).into_response(),
        Ok(Err(rpc)) => {
            let status = StatusCode::from_u16(rpc.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
            (status, Json(rpc.to_json())).into_response()
        }
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "code": "internal" })),
        )
            .into_response(),
    }
}

pub fn build_router(state: Arc<HostState>) -> Router {
    Router::new()
        .route("/api/v1/health", get(handle_health))
        .route("/api/v1/status", get(handle_status))
        .route("/api/v1/commands/save_balance", post(handle_save_balance))
        .route("/api/v1/commands/backup", post(handle_backup))
        .route("/api/v1/commands/compact", post(handle_compact))
        .route("/api/v1/rpc/{method}", post(handle_rpc))
        .with_state(state)
}

/// Running host server handle returned by [`run_host_for_test`].
pub struct HostServerHandle {
    addr: SocketAddr,
    book: Arc<RwLock<Book>>,
    shutdown_tx: Option<oneshot::Sender<()>>,
    join: Option<tokio::task::JoinHandle<()>>,
}

impl HostServerHandle {
    pub fn addr(&self) -> SocketAddr {
        self.addr
    }

    pub fn book(&self) -> &Arc<RwLock<Book>> {
        &self.book
    }

    pub async fn shutdown(mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
        if let Some(join) = self.join.take() {
            let _ = join.await;
        }
        if let Ok(mut book) = self.book.write() {
            book.lock();
        }
    }
}

/// Starts `caishen host` on `127.0.0.1` for headless multi-threaded integration tests.
pub async fn run_host_for_test(
    cfg: HostConfig,
    passphrase: &str,
    token: &str,
    today_override: Option<Date>,
) -> Result<HostServerHandle, String> {
    let bind_addr = validate_loopback_bind(cfg.bind_addr)?;
    let secrets = LoadedSecrets::from_raw(passphrase, token)?;
    let (pass_z, tok_z) = secrets.into_parts();
    let mut book = open_or_create_and_migrate(&cfg, pass_z)?;
    book.set_today_override(today_override);

    let book = Arc::new(RwLock::new(book));
    let state = Arc::new(HostState {
        book: Arc::clone(&book),
        token: tok_z,
        backup_dir: cfg.backup_dir.clone(),
        backup_seq: AtomicU64::new(1),
    });

    let listener = TcpListener::bind(bind_addr)
        .await
        .map_err(|e| format!("bind {bind_addr} failed: {e}"))?;
    let local_addr = listener.local_addr().map_err(|e| e.to_string())?;
    let router = build_router(state);

    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
    let join = tokio::spawn(async move {
        let _ = axum::serve(listener, router)
            .with_graceful_shutdown(async move {
                let _ = shutdown_rx.await;
            })
            .await;
    });

    Ok(HostServerHandle {
        addr: local_addr,
        book,
        shutdown_tx: Some(shutdown_tx),
        join: Some(join),
    })
}

/// Serves an already-opened, already-migrated [`Book`] on `127.0.0.1` until SIGINT/SIGTERM.
pub async fn serve_book(
    cfg: HostConfig,
    book: Book,
    token: Zeroizing<Vec<u8>>,
) -> Result<(), String> {
    let bind_addr = validate_loopback_bind(cfg.bind_addr)?;
    let book = Arc::new(RwLock::new(book));
    let state = Arc::new(HostState {
        book: Arc::clone(&book),
        token,
        backup_dir: cfg.backup_dir.clone(),
        backup_seq: AtomicU64::new(1),
    });

    let listener = TcpListener::bind(bind_addr)
        .await
        .map_err(|e| format!("bind {bind_addr} failed: {e}"))?;
    let actual_addr = listener.local_addr().map_err(|e| e.to_string())?;
    eprintln!("caishen host listening on http://{actual_addr} (loopback only)");

    let router = build_router(state);
    axum::serve(listener, router)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .map_err(|e| format!("server error: {e}"))?;

    if let Ok(mut b) = book.write() {
        b.lock();
    }
    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sig) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            sig.recv().await;
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
}
