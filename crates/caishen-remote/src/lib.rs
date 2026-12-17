use std::collections::{HashMap, VecDeque};
use std::error::Error;
use std::fmt;
use std::sync::{mpsc, Arc, Mutex, OnceLock, RwLock};
use std::time::Duration;

use caishen_core::{
    AboutInfo, BookError, BookSettingsSummary, ConstraintKind, CurrencyRecord, MoneyError,
    PassphraseReject, SaveBalance, SaveOutcome, Uuid, MAX_UNDO_HISTORY, SCHEMA_VERSION,
};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use zeroize::Zeroizing;

pub mod gateway;
mod gateway_ext;
mod gateway_wave_b;
pub mod notifications;
pub mod settings;

pub use notifications::{
    notification_state_path_for_settings, AgendaNotificationStore, AGENDA_NOTIFICATIONS_FILENAME,
    AGENDA_NOTIFICATION_STATE_VERSION, AGENDA_SUMMARY_ITEM_KEY,
    MAX_INDIVIDUAL_NOTIFICATIONS_PER_SYNC, MAX_NOTIFICATION_STATE_BYTES,
    MAX_PERSISTED_NOTIFIED_KEYS,
};

pub const HEADER_SCHEMA_VERSION: &str = "X-Caishen-Schema-Version";
pub const HEADER_UNDO_TOKEN: &str = "X-Caishen-Undo-Token";

/// Retire idle connections before nginx's 30-second keepalive timeout.
pub const POOL_IDLE_TIMEOUT: Duration = Duration::from_secs(15);
/// Maximum response body size read for normal RPC payloads (16 MiB; covers 4 MiB base64 attachments).
pub const MAX_RESPONSE_BYTES: usize = 16 * 1024 * 1024;
/// Maximum response body size read for status / save_balance / backup endpoints (1 MiB).
pub const MAX_STATUS_RESPONSE_BYTES: usize = 1024 * 1024;
/// Maximum response body size read for non-2xx error responses (64 KiB).
pub const MAX_ERROR_RESPONSE_BYTES: usize = 64 * 1024;
/// Maximum decoded byte size accepted for uploaded attachments (10 MiB).
pub const MAX_ATTACHMENT_DECODED_BYTES: usize = 10 * 1024 * 1024;

/// Connection bearer token wrapper that redacts its value in `Debug` output and zeroizes on drop.
#[derive(Clone, PartialEq, Eq)]
pub struct SecretString(Zeroizing<String>);

impl SecretString {
    pub fn new(value: impl Into<String>) -> Self {
        Self(Zeroizing::new(value.into()))
    }

    pub fn expose_secret(&self) -> &str {
        self.0.as_str()
    }

    pub fn is_empty(&self) -> bool {
        self.0.trim().is_empty()
    }
}

impl fmt::Debug for SecretString {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SecretString([REDACTED])")
    }
}

/// User-accepted TLS certificate (PEM or DER bytes) pinned by the remote client.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Certificate(pub Vec<u8>);

impl Certificate {
    pub fn from_pem(pem: &str) -> Self {
        Self(pem.as_bytes().to_vec())
    }

    pub fn from_der(der: Vec<u8>) -> Self {
        Self(der)
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    fn to_reqwest_certs(&self) -> Result<Vec<reqwest::Certificate>> {
        if self.0.iter().all(|b| b.is_ascii_whitespace()) {
            return Err(RemoteError::UntrustedCertificate);
        }
        let is_pem = self
            .0
            .windows(b"BEGIN CERTIFICATE".len())
            .any(|w| w == b"BEGIN CERTIFICATE");
        if is_pem {
            let certs = reqwest::Certificate::from_pem_bundle(&self.0)
                .map_err(|_| RemoteError::UntrustedCertificate)?;
            if certs.is_empty() {
                return Err(RemoteError::UntrustedCertificate);
            }
            Ok(certs)
        } else {
            let cert = reqwest::Certificate::from_der(&self.0)
                .map_err(|_| RemoteError::UntrustedCertificate)?;
            Ok(vec![cert])
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TlsTrust<'a> {
    /// Trust only the caller-supplied pinned certificate(s) in a PEM bundle or DER.
    Pinned(&'a Certificate),
    /// Trust the compiled-in Mozilla roots and optional extra pinned roots.
    PublicWebPki {
        extra_roots: Option<&'a Certificate>,
    },
}

/// Compiled-in Mozilla root certificates for `TlsTrust::PublicWebPki`.
///
/// Hosted connections deliberately never consult the host OS trust store, so an enterprise or
/// locally installed CA cannot intercept ledger traffic. Fails closed if any bundled root
/// cannot be parsed, rather than silently shrinking the trusted set.
fn bundled_public_roots() -> Result<Vec<reqwest::Certificate>> {
    let mut roots = Vec::with_capacity(webpki_root_certs::TLS_SERVER_ROOT_CERTS.len());
    for der in webpki_root_certs::TLS_SERVER_ROOT_CERTS {
        roots.push(
            reqwest::Certificate::from_der(der.as_ref())
                .map_err(|_| RemoteError::UntrustedCertificate)?,
        );
    }
    Ok(roots)
}

impl<'a> TlsTrust<'a> {
    pub fn from_certificate(cert: &'a Certificate, trust_public_roots: bool) -> Self {
        if trust_public_roots {
            let extra_roots = if cert.0.iter().all(|b| b.is_ascii_whitespace()) {
                None
            } else {
                Some(cert)
            };
            Self::PublicWebPki { extra_roots }
        } else {
            Self::Pinned(cert)
        }
    }
}

/// Side that must upgrade when client and server schema versions diverge.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UpgradeSide {
    Client,
    Server,
}

/// Schema version mismatch metadata returned on connect and enforced on every edit.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct SchemaMismatchInfo {
    pub client_version: i64,
    pub book_version: i64,
    pub upgrade_side: UpgradeSide,
}

/// Status payload returned by `GET /api/v1/status` on `caishen host`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HostStatus {
    pub schema_version: i64,
    pub book_status: BookSettingsSummary,
    pub about_info: AboutInfo,
    #[serde(default)]
    pub env_secrets_cleared: bool,
    #[serde(default)]
    pub today: Option<String>,
}

/// Structured errors returned by [`Client`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum RemoteError {
    InsecureScheme,
    UntrustedCertificate,
    RedirectRefused,
    Unauthorized,
    RateLimited {
        retry_after_secs: Option<u64>,
    },
    Disconnected,
    SchemaMismatch {
        client_version: i64,
        book_version: i64,
        upgrade_side: UpgradeSide,
    },
    Book(BookError),
    Transport(String),
}

impl fmt::Display for RemoteError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            RemoteError::InsecureScheme => write!(f, "endpoint URL must use https"),
            RemoteError::UntrustedCertificate => write!(f, "server certificate is not accepted"),
            RemoteError::RedirectRefused => write!(f, "HTTP redirects are refused"),
            RemoteError::Unauthorized => write!(f, "connection bearer token rejected"),
            RemoteError::RateLimited { retry_after_secs } => match retry_after_secs {
                Some(secs) => write!(f, "rate limited; retry after {secs}s"),
                None => write!(f, "rate limited; try again later"),
            },
            RemoteError::Disconnected => write!(f, "no route to household server"),
            RemoteError::SchemaMismatch {
                client_version,
                book_version,
                upgrade_side,
            } => write!(
                f,
                "schema mismatch (client v{client_version}, book v{book_version}; upgrade {upgrade_side:?})"
            ),
            RemoteError::Book(err) => write!(f, "{err}"),
            RemoteError::Transport(detail) => write!(f, "{detail}"),
        }
    }
}

impl Error for RemoteError {}

impl From<BookError> for RemoteError {
    fn from(value: BookError) -> Self {
        RemoteError::Book(value)
    }
}

/// Result alias for remote client operations.
pub type Result<T> = std::result::Result<T, RemoteError>;

/// Dedicated background Tokio runtime thread so synchronous [`Client`] methods never panic when
/// called from either plain OS threads (Tauri commands) or active Tokio runtime workers (tests).
fn io_runtime_handle() -> &'static tokio::runtime::Handle {
    static HANDLE: OnceLock<tokio::runtime::Handle> = OnceLock::new();
    HANDLE.get_or_init(|| {
        let (tx, rx) = mpsc::channel();
        std::thread::Builder::new()
            .name("caishen-remote-io".to_string())
            .spawn(move || {
                let rt = tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build()
                    .expect("caishen-remote io runtime");
                let _ = tx.send(rt.handle().clone());
                rt.block_on(std::future::pending::<()>());
            })
            .expect("spawn caishen-remote io thread");
        rx.recv().expect("receive caishen-remote io handle")
    })
}

fn run_io<F, T>(fut: F) -> Result<T>
where
    F: std::future::Future<Output = Result<T>> + Send + 'static,
    T: Send + 'static,
{
    let (tx, rx) = mpsc::channel();
    io_runtime_handle().spawn(async move {
        let res = fut.await;
        let _ = tx.send(res);
    });
    rx.recv().map_err(|_| RemoteError::Disconnected)?
}

/// Parses user-entered money text (with optional currency symbol before or after a single sign,
/// spaces, and thousands commas) into exact `i64` minor units using checked integer arithmetic.
///
/// Rejects double signs (`"--100"`, `"-$-100"`), repeated currency symbols (`"$$10"`), invalid
/// scales (`> MAX_CURRENCY_SCALE`), excess fractional digits, and integer overflow.
pub fn parse_user_money_input(raw: &str, scale: u32) -> std::result::Result<i64, MoneyError> {
    if scale > caishen_core::MAX_CURRENCY_SCALE {
        return Err(MoneyError::BadRatio);
    }
    let mut s = raw.trim();
    if s.is_empty() {
        return Err(MoneyError::BadRatio);
    }
    let mut sign: Option<char> = None;
    if let Some(rest) = s.strip_prefix('-') {
        sign = Some('-');
        s = rest.trim_start();
    } else if let Some(rest) = s.strip_prefix('+') {
        sign = Some('+');
        s = rest.trim_start();
    }
    if let Some(rest) = s.strip_prefix(['$', '€', '£', '¥', '฿']) {
        s = rest.trim_start();
        if sign.is_none() {
            if let Some(r) = s.strip_prefix('-') {
                sign = Some('-');
                s = r.trim_start();
            } else if let Some(r) = s.strip_prefix('+') {
                sign = Some('+');
                s = r.trim_start();
            }
        }
    }
    if s.is_empty() || s.starts_with(['-', '+', '$', '€', '£', '¥', '฿']) {
        return Err(MoneyError::BadRatio);
    }
    if !s.contains([',', ' ']) {
        if sign == Some('-') {
            let mut buf = String::with_capacity(1 + s.len());
            buf.push('-');
            buf.push_str(s);
            return caishen_core::parse_minor_units(&buf, scale);
        }
        return caishen_core::parse_minor_units(s, scale);
    }
    let mut cleaned = String::with_capacity(s.len() + 1);
    if sign == Some('-') {
        cleaned.push('-');
    }
    for ch in s.chars() {
        if ch != ',' && ch != ' ' {
            cleaned.push(ch);
        }
    }
    caishen_core::parse_minor_units(&cleaned, scale)
}

/// Validates that a base64-encoded payload's decoded byte upper bound fits within
/// `max_decoded_bytes` without allocating a decoded buffer.
pub fn validate_base64_decoded_limit(
    encoded: &str,
    max_decoded_bytes: usize,
) -> std::result::Result<(), &'static str> {
    let mut non_ws = 0usize;
    let mut padding = 0usize;
    for b in encoded.bytes() {
        if b.is_ascii_whitespace() {
            continue;
        }
        non_ws += 1;
        if b == b'=' {
            padding += 1;
        }
    }
    let rem = non_ws % 4;
    let decoded_bound = if rem == 0 {
        (non_ws / 4)
            .saturating_mul(3)
            .saturating_sub(padding.min(2))
    } else {
        let extra = if rem >= 2 { rem - 1 } else { 0 };
        (non_ws / 4).saturating_mul(3).saturating_add(extra)
    };
    if decoded_bound > max_decoded_bytes {
        return Err("attachment_too_large");
    }
    Ok(())
}

/// Validates an external login or pinned link URL before handing it to the OS browser opener.
///
/// Requires `http://` or `https://` with a non-empty host, rejects control characters, and
/// rejects embedded userinfo (`username`/`password`) to prevent credential phishing/confusion.
pub fn validate_external_url(raw: &str) -> std::result::Result<String, &'static str> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(char::is_control) {
        return Err("invalid_url");
    }
    let parsed = url::Url::parse(trimmed).map_err(|_| "invalid_url")?;
    if !matches!(parsed.scheme(), "https" | "http") || parsed.host_str().is_none() {
        return Err("invalid_url");
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("invalid_url");
    }
    Ok(trimmed.to_string())
}

/// Validates and normalizes the remote endpoint URL.
///
/// Requires `https://` with a host and strictly rejects embedded userinfo (`username`/`password`),
/// `?query`, and `#fragment`.
fn validate_https_url(raw: &str) -> Result<(url::Url, String)> {
    let trimmed = raw.trim();
    let parsed = url::Url::parse(trimmed).map_err(|_| RemoteError::InsecureScheme)?;
    if parsed.scheme() != "https" || parsed.host_str().is_none() {
        return Err(RemoteError::InsecureScheme);
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(RemoteError::Transport(
            "endpoint URL must not contain credentials".to_string(),
        ));
    }
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return Err(RemoteError::Transport(
            "endpoint URL must not contain query or fragment".to_string(),
        ));
    }
    let display_url = parsed.as_str().trim_end_matches('/').to_string();
    let mut base_dir = parsed;
    if !base_dir.path().ends_with('/') {
        let normalized_path = format!("{}/", base_dir.path());
        base_dir.set_path(&normalized_path);
    }
    Ok((base_dir, display_url))
}

fn join_endpoint(base_dir: &url::Url, rel_path: &str) -> Result<url::Url> {
    base_dir
        .join(rel_path)
        .map_err(|e| RemoteError::Transport(format!("invalid endpoint path: {e}")))
}

fn build_auth_header(token: &SecretString) -> Result<reqwest::header::HeaderValue> {
    let raw = Zeroizing::new(format!("Bearer {}", token.expose_secret()));
    let mut val =
        reqwest::header::HeaderValue::from_str(&raw).map_err(|_| RemoteError::Unauthorized)?;
    val.set_sensitive(true);
    Ok(val)
}

fn parse_undo_token_header(headers: &reqwest::header::HeaderMap) -> Option<Uuid> {
    headers
        .get(HEADER_UNDO_TOKEN)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| Uuid::parse_str(s.trim()).ok())
}

fn parse_delay_seconds(value: &str) -> Option<u64> {
    let trimmed = value.trim();
    if trimmed.is_empty() || !trimmed.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    trimmed.parse().ok()
}

fn parse_retry_after_header(headers: &reqwest::header::HeaderMap) -> Option<u64> {
    let value = headers.get(reqwest::header::RETRY_AFTER)?;
    if value.len() > 128 {
        return None;
    }
    parse_delay_seconds(value.to_str().ok()?)
}

fn parse_retry_after_json(body: &[u8]) -> Option<u64> {
    let value: Value = serde_json::from_slice(body).ok()?;
    match value
        .get("retry_after_secs")
        .or_else(|| value.get("retry_after"))?
    {
        Value::Number(number) => number.as_u64(),
        Value::String(delay) if delay.len() <= 32 => parse_delay_seconds(delay),
        _ => None,
    }
}

type CheckedResponse = (Zeroizing<Vec<u8>>, Option<Uuid>);

// Only request and successful-response body errors can be retried.
enum RequestError {
    RetryCandidate(reqwest::Error),
    Terminal(RemoteError),
}

impl RequestError {
    fn into_remote(self) -> RemoteError {
        match self {
            Self::RetryCandidate(err) => classify_reqwest_error(&err),
            Self::Terminal(err) => err,
        }
    }
}

async fn read_bounded_body(
    mut resp: reqwest::Response,
    max_bytes: usize,
) -> std::result::Result<Zeroizing<Vec<u8>>, RequestError> {
    let over_limit = || {
        RequestError::Terminal(RemoteError::Transport(format!(
            "response body exceeds limit of {max_bytes} bytes"
        )))
    };
    let initial_cap = if let Some(len) = resp.content_length() {
        if len > max_bytes as u64 {
            return Err(over_limit());
        }
        (len as usize).min(64 * 1024).min(max_bytes)
    } else {
        0
    };
    let mut buf = Zeroizing::new(Vec::with_capacity(initial_cap));
    while let Some(chunk) = resp.chunk().await.map_err(RequestError::RetryCandidate)? {
        let new_len = buf.len().saturating_add(chunk.len());
        if new_len > max_bytes {
            return Err(over_limit());
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(buf)
}

/// Inspects status BEFORE reading the body (immediately rejecting 3xx/401/403 with zero reads),
/// and applies strict byte caps on both error and success responses while wrapping response bytes
/// in `Zeroizing<Vec<u8>>` so revealed secrets and opt-in CSV exports are wiped after decoding.
async fn read_checked_response(
    resp: reqwest::Response,
    max_ok_bytes: usize,
) -> std::result::Result<CheckedResponse, RequestError> {
    let status = resp.status();
    let code_u16 = status.as_u16();
    if (300..400).contains(&code_u16) {
        return Err(RequestError::Terminal(RemoteError::RedirectRefused));
    }
    if code_u16 == 401 || code_u16 == 403 {
        return Err(RequestError::Terminal(RemoteError::Unauthorized));
    }
    if code_u16 == 429 {
        if let Some(secs) = parse_retry_after_header(resp.headers()) {
            return Err(RequestError::Terminal(RemoteError::RateLimited {
                retry_after_secs: Some(secs),
            }));
        }
        let err = match read_bounded_body(resp, MAX_ERROR_RESPONSE_BYTES).await {
            Ok(bytes) => parse_error_response(status, &bytes),
            Err(_) => RemoteError::RateLimited {
                retry_after_secs: None,
            },
        };
        return Err(RequestError::Terminal(err));
    }
    let undo_token = parse_undo_token_header(resp.headers());
    if !status.is_success() {
        let err = match read_bounded_body(resp, MAX_ERROR_RESPONSE_BYTES).await {
            Ok(bytes) => parse_error_response(status, &bytes),
            Err(err) => err.into_remote(),
        };
        return Err(RequestError::Terminal(err));
    }
    let bytes = read_bounded_body(resp, max_ok_bytes).await?;
    Ok((bytes, undo_token))
}

const TLS_CLOSE_NOTIFY_EOF: &str = "peer closed connection without sending tls close_notify";

fn reqwest_error_sources(err: &reqwest::Error) -> impl Iterator<Item = &(dyn Error + 'static)> {
    std::iter::successors(err.source(), |&source| source.source())
}

fn is_tls_error(lower: &str) -> bool {
    let lower = lower
        .replace(
            concat!(
                "peer closed connection without sending tls close_notify: ",
                "https://docs.rs/rustls/latest/rustls/manual/_03_howto/index.html#unexpected-eof",
            ),
            "",
        )
        .replace(TLS_CLOSE_NOTIFY_EOF, "");
    lower.contains("certificate")
        || lower.contains("unknownissuer")
        || lower.contains("unknown issuer")
        || lower.contains("badcertificate")
        || lower.contains("invalid peer")
        || lower.contains("certnotvalid")
        || lower.contains("notvalidforname")
        || lower.contains("handshake")
        || lower.contains("tls")
        || lower.contains("ssl")
        || lower.contains("webpki")
}

fn is_connection_reset(lower: &str) -> bool {
    lower.contains(TLS_CLOSE_NOTIFY_EOF)
        || lower.contains("broken pipe")
        || lower.contains("connection reset")
        || lower.contains("connection closed before message completed")
        || lower.contains("incomplete message")
}

fn is_transient_connection_reset_error(err: &reqwest::Error) -> bool {
    if err.is_connect() || err.is_timeout() {
        return false;
    }
    let mut reset = false;
    for source in reqwest_error_sources(err) {
        let lower = source.to_string().to_ascii_lowercase();
        if is_tls_error(&lower) {
            return false;
        }
        reset |= is_connection_reset(&lower)
            || source.downcast_ref::<std::io::Error>().is_some_and(|io| {
                use std::io::ErrorKind::*;
                matches!(
                    io.kind(),
                    ConnectionReset | BrokenPipe | ConnectionAborted | UnexpectedEof
                )
            });
    }
    reset
}

fn classify_reqwest_error(err: &reqwest::Error) -> RemoteError {
    // The outer reqwest error includes the request URL, which is irrelevant to classification.
    let sources: Vec<_> = reqwest_error_sources(err)
        .map(ToString::to_string)
        .collect();
    let lower = sources.join(" | ").to_ascii_lowercase();
    if is_tls_error(&lower) {
        return RemoteError::UntrustedCertificate;
    }

    if err.is_connect()
        || err.is_timeout()
        || lower.contains("connection refused")
        || lower.contains("network is unreachable")
        || lower.contains("no route to host")
        || lower.contains("dns error")
        || lower.contains("failed to lookup address")
        || lower.contains("tcp connect error")
        || is_connection_reset(&lower)
        || is_transient_connection_reset_error(err)
    {
        return RemoteError::Disconnected;
    }

    let mut chain = err.to_string();
    for source in sources {
        chain.push_str(" | ");
        chain.push_str(&source);
    }
    RemoteError::Transport(chain)
}

fn parse_error_response(status: reqwest::StatusCode, body: &[u8]) -> RemoteError {
    parse_error_response_with_headers(status, &reqwest::header::HeaderMap::new(), body)
}

fn parse_error_response_with_headers(
    status: reqwest::StatusCode,
    headers: &reqwest::header::HeaderMap,
    body: &[u8],
) -> RemoteError {
    if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
        return RemoteError::RateLimited {
            retry_after_secs: parse_retry_after_header(headers)
                .or_else(|| parse_retry_after_json(body)),
        };
    }
    let code_u16 = status.as_u16();
    if (300..400).contains(&code_u16) {
        return RemoteError::RedirectRefused;
    }
    if code_u16 == 401 || code_u16 == 403 {
        return RemoteError::Unauthorized;
    }

    if let Ok(val) = serde_json::from_slice::<Value>(body) {
        let code = val.get("code").and_then(Value::as_str).unwrap_or("");
        let detail = val
            .get("detail")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);

        if code == "schema_mismatch" {
            let client_version = val
                .get("client_version")
                .and_then(Value::as_i64)
                .unwrap_or(SCHEMA_VERSION);
            let book_version = val
                .get("book_version")
                .and_then(Value::as_i64)
                .unwrap_or(SCHEMA_VERSION);
            let upgrade_side = match val.get("upgrade_side").and_then(Value::as_str) {
                Some("server") => UpgradeSide::Server,
                Some("client") => UpgradeSide::Client,
                _ if client_version < book_version => UpgradeSide::Client,
                _ => UpgradeSide::Server,
            };
            return RemoteError::SchemaMismatch {
                client_version,
                book_version,
                upgrade_side,
            };
        }

        let book_err = match code {
            "passphrase_empty" => Some(BookError::Passphrase(PassphraseReject::Empty)),
            "passphrase_too_short" => Some(BookError::Passphrase(PassphraseReject::TooShort)),
            "passphrase_mismatch" => Some(BookError::Passphrase(PassphraseReject::Mismatch)),
            "passphrase_invalid" => {
                let d = detail.as_deref().unwrap_or("").to_ascii_lowercase();
                let reject = if d.contains("empty") {
                    PassphraseReject::Empty
                } else if d.contains("match") {
                    PassphraseReject::Mismatch
                } else {
                    PassphraseReject::TooShort
                };
                Some(BookError::Passphrase(reject))
            }
            "loss_not_acknowledged" => Some(BookError::LossNotAcknowledged),
            "wrong_passphrase" => Some(BookError::WrongPassphrase),
            "locked" => Some(BookError::Locked),
            "book_busy" => Some(BookError::BookBusy),
            "conflict" => Some(BookError::Conflict),
            "person_in_use" => Some(BookError::PersonInUse),
            "secret_field_not_filterable" => Some(BookError::SecretFieldNotFilterable),
            "invalid_constraint" => {
                let kind = match detail.as_deref() {
                    Some("Duplicate") => ConstraintKind::Duplicate,
                    Some("ForeignKey") => ConstraintKind::ForeignKey,
                    Some("Restrict") => ConstraintKind::Restrict,
                    _ => ConstraintKind::Validation,
                };
                Some(BookError::InvalidConstraint(kind))
            }
            "attachment_too_large" => Some(BookError::InvalidConstraint(ConstraintKind::Validation)),
            "migration" => Some(BookError::Migration(detail.clone().unwrap_or_default())),
            "money_overflow" => Some(BookError::Money(MoneyError::Overflow)),
            "bad_ratio" => Some(BookError::Money(MoneyError::BadRatio)),
            "import_blocked_unclassified" => Some(BookError::ImportBlockedUnclassified),
            "import_blocked_conflict" => Some(BookError::ImportBlockedConflict),
            "import_already_populated" => Some(BookError::ImportAlreadyPopulated),
            "import_parse" => Some(BookError::ImportParse(detail.clone().unwrap_or_default())),
            "secrets_export_confirmation_required" => {
                Some(BookError::Other("secrets_export_confirmation_required".to_string()))
            }
            "not_found" => Some(BookError::Other(
                detail
                    .clone()
                    .unwrap_or_else(|| "record not found".to_string()),
            )),
            _ => None,
        };
        if let Some(err) = book_err {
            return RemoteError::Book(err);
        }
        return RemoteError::Transport(format!(
            "HTTP {code_u16}: {code}{}",
            detail.map(|d| format!(" ({d})")).unwrap_or_default()
        ));
    }

    RemoteError::Transport(format!("HTTP {code_u16}"))
}

/// Returns `true` if the named host RPC method mutates book state.
pub fn is_mutating_rpc(method: &str) -> bool {
    !matches!(
        method,
        "get_about_info"
            | "get_license_text"
            | "get_mcp_info"
            | "book_status"
            | "book_health_check"
            | "list_audit_log"
            | "list_people"
            | "get_person"
            | "list_accounts"
            | "accounts_view"
            | "get_account"
            | "list_balance_observations"
            | "list_signup_bonuses"
            | "get_signup_bonus"
            | "get_education_overview"
            | "list_education_profiles"
            | "list_education_courses"
            | "list_education_funding"
            | "list_institutions"
            | "list_logins"
            | "get_login"
            | "list_login_secrets"
            | "needs_review"
            | "needs_review_view"
            | "nav_counts"
            | "footer"
            | "parse_money_input"
            | "search_book"
            | "reveal_secret"
            | "list_currencies"
            | "list_quotes"
            | "list_investments"
            | "investments_view"
            | "list_account_subtypes"
            | "list_retirement_and_education"
            | "retirement_education_view"
            | "list_benefits_records"
            | "list_loans"
            | "loans_view"
            | "list_properties"
            | "properties_view"
            | "list_property_values"
            | "live_net_worth"
            | "live_net_worth_as_of"
            | "net_worth_overview"
            | "list_snapshots"
            | "snapshot_on"
            | "today"
            | "list_policies"
            | "list_policy_cash_values"
            | "list_vehicles"
            | "list_vehicle_odometers"
            | "list_vehicle_values"
            | "list_cards"
            | "cards_view"
            | "list_cash_accounts"
            | "cash_accounts_view"
            | "get_budget_view"
            | "list_services"
            | "contributions_overview"
            | "list_tax_years"
            | "get_tax_year"
            | "list_pinned_links"
            | "list_loyalty_programs"
            | "get_loyalty_program"
            | "list_loyalty_activities"
            | "list_loyalty_observations"
            | "list_identity_documents"
            | "list_credit_scores"
            | "list_latest_credit_scores"
            | "get_agenda"
            | "get_agenda_settings"
            | "list_custom_column_defs"
            | "list_custom_column_values"
            | "list_attachments_meta"
            | "read_attachment_bytes"
            | "exportable_registers"
            | "export_csv"
            | "list_import_reports"
            | "preview_import"
            | "household_briefing"
            | "monthly_reconciliation_report"
            | "list_backups"
            | "verify_backup"
    )
}

/// Returns whether a host RPC is an ordinary read eligible for a connection reset retry.
pub fn is_retryable_read_rpc(method: &str) -> bool {
    matches!(
        method,
        "get_about_info"
            | "get_license_text"
            | "get_mcp_info"
            | "book_status"
            | "book_health_check"
            | "list_audit_log"
            | "list_people"
            | "get_person"
            | "list_accounts"
            | "accounts_view"
            | "get_account"
            | "list_balance_observations"
            | "list_signup_bonuses"
            | "get_signup_bonus"
            | "get_education_overview"
            | "list_education_profiles"
            | "list_education_courses"
            | "list_education_funding"
            | "list_institutions"
            | "list_logins"
            | "get_login"
            | "needs_review"
            | "needs_review_view"
            | "nav_counts"
            | "footer"
            | "parse_money_input"
            | "search_book"
            | "list_currencies"
            | "list_quotes"
            | "list_investments"
            | "investments_view"
            | "list_account_subtypes"
            | "list_retirement_and_education"
            | "retirement_education_view"
            | "list_benefits_records"
            | "list_loans"
            | "loans_view"
            | "list_properties"
            | "properties_view"
            | "list_property_values"
            | "live_net_worth"
            | "live_net_worth_as_of"
            | "net_worth_overview"
            | "list_snapshots"
            | "snapshot_on"
            | "today"
            | "list_policies"
            | "list_policy_cash_values"
            | "list_vehicles"
            | "list_vehicle_odometers"
            | "list_vehicle_values"
            | "list_cards"
            | "cards_view"
            | "list_cash_accounts"
            | "cash_accounts_view"
            | "get_budget_view"
            | "list_services"
            | "contributions_overview"
            | "list_tax_years"
            | "get_tax_year"
            | "list_pinned_links"
            | "list_loyalty_programs"
            | "get_loyalty_program"
            | "list_loyalty_activities"
            | "list_loyalty_observations"
            | "list_identity_documents"
            | "list_credit_scores"
            | "list_latest_credit_scores"
            | "get_agenda"
            | "get_agenda_settings"
            | "list_custom_column_defs"
            | "list_custom_column_values"
            | "list_attachments_meta"
            | "exportable_registers"
            | "list_import_reports"
            | "household_briefing"
            | "monthly_reconciliation_report"
            | "list_backups"
    )
}

/// HTTPS client for `caishen host`.
///
/// Links `caishen-core` with `default-features = false` (no `engine`, no `mongreldb-core`,
/// no `mongreldb-query`). Enforces `https://` only, zero redirects, pinned certificates or explicit
/// WebPKI trust, bearer-token authentication, bounded response reads,
/// opaque server-issued undo tokens, and schema-version edit gating.
#[derive(Clone)]
pub struct Client {
    base_dir: url::Url,
    base_url: String,
    token: SecretString,
    http: reqwest::Client,
    client_schema_version: i64,
    schema_mismatch: Option<SchemaMismatchInfo>,
    cached_status: Arc<RwLock<HostStatus>>,
    undo_tokens: Arc<Mutex<VecDeque<Uuid>>>,
    currency_scales: Arc<RwLock<Option<HashMap<String, u32>>>>,
}

impl fmt::Debug for Client {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Client")
            .field("base_url", &self.base_url)
            .field("token", &self.token)
            .field("client_schema_version", &self.client_schema_version)
            .field("schema_mismatch", &self.schema_mismatch)
            .finish()
    }
}

impl Client {
    /// Connects to a `caishen host` HTTPS endpoint using a bearer token and user-accepted TLS
    /// certificate.
    ///
    /// Rejects non-`https://` URLs, userinfo/query/fragment components, disables HTTP redirects,
    /// trusts ONLY `trusted`, and never accepts or transmits the book passphrase. A schema-version
    /// mismatch still connects, records [`SchemaMismatchInfo`], and refuses every edit.
    pub fn connect(url: &str, token: SecretString, trusted: &Certificate) -> Result<Self> {
        Self::connect_with_schema_version(url, token, trusted, SCHEMA_VERSION)
    }

    /// Connects with an explicit client schema version (used by tests verifying client/server
    /// version mismatch detection and upgrade-side reporting).
    pub fn connect_with_schema_version(
        url: &str,
        token: SecretString,
        trusted: &Certificate,
        client_schema_version: i64,
    ) -> Result<Self> {
        Self::connect_with_trust_and_schema_version(
            url,
            token,
            TlsTrust::Pinned(trusted),
            client_schema_version,
        )
    }

    pub fn connect_with_trust(url: &str, token: SecretString, trust: TlsTrust<'_>) -> Result<Self> {
        Self::connect_with_trust_and_schema_version(url, token, trust, SCHEMA_VERSION)
    }

    pub fn connect_with_trust_and_schema_version(
        url: &str,
        token: SecretString,
        trust: TlsTrust<'_>,
        client_schema_version: i64,
    ) -> Result<Self> {
        let (base_dir, base_url) = validate_https_url(url)?;
        if token.is_empty()
            || token
                .expose_secret()
                .bytes()
                .any(|b| b < 0x20 || b == 0x7f)
        {
            return Err(RemoteError::Unauthorized);
        }
        let roots = match trust {
            TlsTrust::Pinned(cert) => cert.to_reqwest_certs()?,
            TlsTrust::PublicWebPki { extra_roots } => {
                let mut roots = bundled_public_roots()?;
                if let Some(cert) = extra_roots {
                    roots.extend(cert.to_reqwest_certs()?);
                }
                roots
            }
        };
        let endpoint = join_endpoint(&base_dir, "api/v1/status")?;
        let auth = build_auth_header(&token)?;
        let schema_ver = client_schema_version.to_string();

        // Build `reqwest::Client` inside the dedicated `caishen-remote-io` runtime so Hyper's
        // executor, DNS resolver, and `pool_idle_timeout` timer never bind to a caller runtime
        // (such as Tauri's `spawn_blocking` pool) across lock/reconnect cycles.
        let (http, status) = run_io(async move {
            let builder = reqwest::Client::builder()
                .tls_backend_rustls()
                .tls_version_min(reqwest::tls::Version::TLS_1_2)
                .redirect(reqwest::redirect::Policy::none())
                .pool_idle_timeout(POOL_IDLE_TIMEOUT)
                .connect_timeout(Duration::from_secs(10))
                .timeout(Duration::from_secs(60))
                .retry(reqwest::retry::never())
                // Trust ONLY the roots computed above: the accepted certificate for pinned
                // trust, or the compiled-in Mozilla roots plus accepted extra roots for public
                // trust. The host OS trust store is never consulted.
                .tls_certs_only(roots);
            let http = builder
                .build()
                .map_err(|_| RemoteError::UntrustedCertificate)?;
            let request = http
                .get(endpoint)
                .header(reqwest::header::AUTHORIZATION, auth)
                .header(HEADER_SCHEMA_VERSION, schema_ver);
            let (bytes, _) = send_checked_request(request, MAX_STATUS_RESPONSE_BYTES, true).await?;
            let status: HostStatus = serde_json::from_slice(&bytes)
                .map_err(|e| RemoteError::Transport(format!("invalid status response: {e}")))?;
            Ok((http, status))
        })?;
        let schema_mismatch = if status.schema_version != client_schema_version {
            let upgrade_side = if client_schema_version < status.schema_version {
                UpgradeSide::Client
            } else {
                UpgradeSide::Server
            };
            Some(SchemaMismatchInfo {
                client_version: client_schema_version,
                book_version: status.schema_version,
                upgrade_side,
            })
        } else {
            None
        };

        Ok(Self {
            base_dir,
            base_url,
            token,
            http,
            client_schema_version,
            schema_mismatch,
            cached_status: Arc::new(RwLock::new(status)),
            undo_tokens: Arc::new(Mutex::new(VecDeque::with_capacity(MAX_UNDO_HISTORY))),
            currency_scales: Arc::new(RwLock::new(None)),
        })
    }

    pub fn url(&self) -> &str {
        &self.base_url
    }

    pub fn schema_mismatch(&self) -> Option<SchemaMismatchInfo> {
        self.schema_mismatch
    }

    pub fn cached_status(&self) -> HostStatus {
        self.cached_status
            .read()
            .expect("cached status lock poisoned")
            .clone()
    }

    /// Updates the cached book settings summary in place after `update_book_settings`.
    pub fn update_cached_book_status(&self, summary: BookSettingsSummary) {
        let mut guard = self
            .cached_status
            .write()
            .expect("cached status lock poisoned");
        guard.book_status = summary;
    }

    /// Updates the cached `include_entities` flag in place after `set_include_entities`.
    pub fn update_cached_include_entities(&self, include: bool) {
        let mut guard = self
            .cached_status
            .write()
            .expect("cached status lock poisoned");
        guard.book_status.include_entities = include;
    }

    /// Fetches fresh host status and replaces the client-side cached status snapshot.
    pub fn refresh_cached_status(&self) -> Result<HostStatus> {
        let fresh = self.status()?;
        let mut guard = self
            .cached_status
            .write()
            .expect("cached status lock poisoned");
        *guard = fresh.clone();
        Ok(fresh)
    }

    /// Populates the client-side `currency -> scale` cache from a fetched currency list.
    pub fn cache_currency_scales(&self, currencies: &[CurrencyRecord]) {
        let mut map = HashMap::with_capacity(currencies.len());
        for c in currencies {
            map.insert(c.code.to_ascii_uppercase(), c.scale);
        }
        let mut guard = self
            .currency_scales
            .write()
            .expect("currency scale cache lock poisoned");
        *guard = Some(map);
    }

    /// Invalidates the cached `currency -> scale` map (called after `upsert_currency`).
    pub fn invalidate_currency_scales(&self) {
        let mut guard = self
            .currency_scales
            .write()
            .expect("currency scale cache lock poisoned");
        *guard = None;
    }

    /// Resolves a currency's decimal scale from the client-side cache, fetching `list_currencies`
    /// over HTTPS only on cache miss (eliminating a blocking RTT on every paste/commit while
    /// still refreshing if another client or import adds a new currency).
    pub fn currency_scale(&self, code: &str) -> Result<u32> {
        let key = code.trim().to_ascii_uppercase();
        if let Some(ref map) = *self
            .currency_scales
            .read()
            .expect("currency scale cache lock poisoned")
        {
            if let Some(&scale) = map.get(&key) {
                return Ok(scale);
            }
        }
        let currencies: Vec<CurrencyRecord> = self.rpc("list_currencies", Value::Null)?;
        let scale = currencies
            .iter()
            .find(|c| c.code.eq_ignore_ascii_case(&key))
            .map(|c| c.scale)
            .unwrap_or(2);
        self.cache_currency_scales(&currencies);
        Ok(scale)
    }

    /// Records a server-issued opaque undo token in this client session's bounded stack.
    pub fn record_undo_token(&self, token: Uuid) {
        let mut guard = self.undo_tokens.lock().expect("undo tokens lock poisoned");
        while guard.len() >= MAX_UNDO_HISTORY {
            guard.pop_front();
        }
        guard.push_back(token);
    }

    /// Peeks the most recently recorded server-issued undo token without removing it.
    pub fn peek_undo_token(&self) -> Option<Uuid> {
        self.undo_tokens
            .lock()
            .expect("undo tokens lock poisoned")
            .back()
            .copied()
    }

    /// Removes a specific server-issued undo token from this session stack.
    pub fn remove_undo_token(&self, token: Uuid) {
        let mut guard = self.undo_tokens.lock().expect("undo tokens lock poisoned");
        if let Some(pos) = guard.iter().rposition(|t| *t == token) {
            guard.remove(pos);
        }
    }

    /// Fetches fresh status from `GET /api/v1/status` on the connected host.
    pub fn status(&self) -> Result<HostStatus> {
        fetch_status(
            &self.http,
            &self.base_dir,
            &self.token,
            self.client_schema_version,
        )
    }

    fn require_matching_schema(&self) -> Result<()> {
        if let Some(m) = self.schema_mismatch {
            return Err(RemoteError::SchemaMismatch {
                client_version: m.client_version,
                book_version: m.book_version,
                upgrade_side: m.upgrade_side,
            });
        }
        Ok(())
    }

    fn post_authenticated_raw(
        &self,
        rel_path: &str,
        body: Option<Zeroizing<Vec<u8>>>,
        max_response_bytes: usize,
        allow_retry: bool,
    ) -> Result<CheckedResponse> {
        let endpoint = join_endpoint(&self.base_dir, rel_path)?;
        let http = self.http.clone();
        let auth = build_auth_header(&self.token)?;
        let schema_ver = self.client_schema_version.to_string();

        run_io(async move {
            let mut req = http
                .post(endpoint)
                .header(reqwest::header::AUTHORIZATION, auth)
                .header(HEADER_SCHEMA_VERSION, schema_ver);
            if let Some(mut payload) = body {
                let raw = std::mem::take(&mut *payload);
                req = req
                    .header(
                        reqwest::header::CONTENT_TYPE,
                        reqwest::header::HeaderValue::from_static("application/json"),
                    )
                    .body(raw);
            }
            send_checked_request(req, max_response_bytes, allow_retry).await
        })
    }

    /// Sends a [`SaveBalance`] command to `caishen host`, returning both the [`SaveOutcome`] and
    /// any server-issued opaque `undo_token` (also recorded in this client session).
    pub fn save_balance_with_undo(&self, cmd: SaveBalance) -> Result<(SaveOutcome, Option<Uuid>)> {
        self.require_matching_schema()?;
        let encoded = Zeroizing::new(serde_json::to_vec(&cmd).map_err(|e| {
            RemoteError::Transport(format!("failed to serialize save_balance command: {e}"))
        })?);
        let (bytes, undo_token) = self.post_authenticated_raw(
            "api/v1/commands/save_balance",
            Some(encoded),
            MAX_STATUS_RESPONSE_BYTES,
            false,
        )?;

        let outcome: SaveOutcome = serde_json::from_slice(&bytes)
            .map_err(|e| RemoteError::Transport(format!("invalid save_balance response: {e}")))?;
        if let Some(tok) = undo_token {
            self.record_undo_token(tok);
        }
        Ok((outcome, undo_token))
    }

    /// Sends a [`SaveBalance`] command to `caishen host`. The client never computes or transmits
    /// snapshot rows.
    pub fn save_balance(&self, cmd: SaveBalance) -> Result<SaveOutcome> {
        let (outcome, _) = self.save_balance_with_undo(cmd)?;
        Ok(outcome)
    }

    /// Asks the host to write an encrypted backup into its configured server backup directory.
    /// Takes no path parameter.
    pub fn request_backup(&self) -> Result<()> {
        self.require_matching_schema()?;
        let _ = self.post_authenticated_raw(
            "api/v1/commands/backup",
            None,
            MAX_STATUS_RESPONSE_BYTES,
            false,
        )?;
        Ok(())
    }

    /// Asks the host to run maintenance compaction on the open encrypted book.
    pub fn request_compact(&self) -> Result<Value> {
        self.require_matching_schema()?;
        let (bytes, _) = self.post_authenticated_raw(
            "api/v1/commands/compact",
            None,
            MAX_STATUS_RESPONSE_BYTES,
            false,
        )?;
        serde_json::from_slice(&bytes)
            .map_err(|e| RemoteError::Transport(format!("invalid compact response: {e}")))
    }

    fn rpc_raw_with_undo<T: DeserializeOwned>(
        &self,
        method: &str,
        body: Option<Zeroizing<Vec<u8>>>,
    ) -> Result<(T, Option<Uuid>)> {
        if method.is_empty()
            || !method
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_')
        {
            return Err(RemoteError::Transport(format!(
                "invalid RPC method name: {method}"
            )));
        }
        if is_mutating_rpc(method) {
            self.require_matching_schema()?;
        }
        let (bytes, undo_token) = self.post_authenticated_raw(
            &format!("api/v1/rpc/{method}"),
            body,
            MAX_RESPONSE_BYTES,
            is_retryable_read_rpc(method),
        )?;

        if let Some(tok) = undo_token {
            self.record_undo_token(tok);
        }
        if matches!(
            method,
            "upsert_currency" | "delete_currency" | "commit_import" | "update_book_settings"
        ) {
            self.invalidate_currency_scales();
        }

        let parsed = if bytes.is_empty() {
            serde_json::from_value(Value::Null)
                .map_err(|e| RemoteError::Transport(format!("empty RPC response: {e}")))?
        } else {
            serde_json::from_slice(&bytes)
                .map_err(|e| RemoteError::Transport(format!("invalid RPC response: {e}")))?
        };
        Ok((parsed, undo_token))
    }

    /// Calls an authenticated host RPC method at `POST /api/v1/rpc/{method}` serializing `params`
    /// in a single pass directly to JSON bytes (avoiding an intermediate `serde_json::Value` DOM)
    /// and returning any server-issued opaque `undo_token` header alongside the decoded payload.
    pub fn rpc_typed_with_undo<P: Serialize + ?Sized, T: DeserializeOwned>(
        &self,
        method: &str,
        params: &P,
    ) -> Result<(T, Option<Uuid>)> {
        let encoded = Zeroizing::new(serde_json::to_vec(params).map_err(|e| {
            RemoteError::Transport(format!("failed to serialize RPC params for {method}: {e}"))
        })?);
        self.rpc_raw_with_undo(method, Some(encoded))
    }

    /// Calls an authenticated host RPC method at `POST /api/v1/rpc/{method}` serializing `params`
    /// in a single pass directly to JSON bytes.
    pub fn rpc_typed<P: Serialize + ?Sized, T: DeserializeOwned>(
        &self,
        method: &str,
        params: &P,
    ) -> Result<T> {
        let (parsed, _) = self.rpc_typed_with_undo(method, params)?;
        Ok(parsed)
    }

    /// Calls an authenticated host RPC method at `POST /api/v1/rpc/{method}` and returns any
    /// server-issued opaque `undo_token` header alongside the decoded payload.
    pub fn rpc_with_undo<T: DeserializeOwned>(
        &self,
        method: &str,
        params: Value,
    ) -> Result<(T, Option<Uuid>)> {
        if params.is_null() {
            self.rpc_raw_with_undo(method, None)
        } else {
            self.rpc_typed_with_undo(method, &params)
        }
    }

    /// Calls an authenticated host RPC method at `POST /api/v1/rpc/{method}`.
    pub fn rpc<T: DeserializeOwned>(&self, method: &str, params: Value) -> Result<T> {
        let (parsed, _) = self.rpc_with_undo(method, params)?;
        Ok(parsed)
    }
}

async fn send_checked_request(
    mut request: reqwest::RequestBuilder,
    max_response_bytes: usize,
    allow_retry: bool,
) -> Result<CheckedResponse> {
    let mut retry = if allow_retry {
        request.try_clone()
    } else {
        None
    };
    loop {
        let result = match request.send().await {
            Ok(resp) => read_checked_response(resp, max_response_bytes).await,
            Err(err) => Err(RequestError::RetryCandidate(err)),
        };
        match result {
            Err(RequestError::RetryCandidate(ref err))
                if retry.is_some() && is_transient_connection_reset_error(err) =>
            {
                request = retry.take().expect("retry request is available");
            }
            _ => return result.map_err(RequestError::into_remote),
        }
    }
}

fn fetch_status(
    http: &reqwest::Client,
    base_dir: &url::Url,
    token: &SecretString,
    client_schema_version: i64,
) -> Result<HostStatus> {
    let endpoint = join_endpoint(base_dir, "api/v1/status")?;
    let http = http.clone();
    let auth = build_auth_header(token)?;
    let schema_ver = client_schema_version.to_string();

    run_io(async move {
        let request = http
            .get(endpoint)
            .header(reqwest::header::AUTHORIZATION, auth)
            .header(HEADER_SCHEMA_VERSION, schema_ver);
        let (bytes, _) = send_checked_request(request, MAX_STATUS_RESPONSE_BYTES, true).await?;
        serde_json::from_slice(&bytes)
            .map_err(|e| RemoteError::Transport(format!("invalid status response: {e}")))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Guard the bounded-trust invariant: public-root connections trust the compiled-in Mozilla
    /// roots and never the host OS trust store, and a parse failure must fail closed rather than
    /// silently shrink the trusted set.
    #[test]
    fn bundled_public_roots_load_every_compiled_in_mozilla_root() {
        let roots = bundled_public_roots().expect("bundled Mozilla roots parse");
        assert_eq!(
            roots.len(),
            webpki_root_certs::TLS_SERVER_ROOT_CERTS.len(),
            "every compiled-in Mozilla root must be trusted"
        );
        assert!(roots.len() > 100, "unexpectedly small Mozilla root set");
    }

    #[test]
    fn secret_redaction_and_url_validation() {
        let token = SecretString::new("qa-verify-bearer-token");
        assert_eq!(format!("{token:?}"), "SecretString([REDACTED])");

        let auth = build_auth_header(&token).unwrap();
        assert!(auth.is_sensitive(), "Authorization header must be marked sensitive");

        let cert = Certificate::from_pem("invalid-pem");
        assert_eq!(
            Client::connect("http://127.0.0.1:8443", token.clone(), &cert).err(),
            Some(RemoteError::InsecureScheme)
        );
        // L5: Reject userinfo, query, and fragment in endpoint URLs.
        assert!(matches!(
            Client::connect("https://user:pass@127.0.0.1:8443", token.clone(), &cert).err(),
            Some(RemoteError::Transport(_))
        ));
        assert!(matches!(
            Client::connect("https://user@127.0.0.1:8443", token.clone(), &cert).err(),
            Some(RemoteError::Transport(_))
        ));
        assert!(matches!(
            Client::connect("https://127.0.0.1:8443?foo=bar", token.clone(), &cert).err(),
            Some(RemoteError::Transport(_))
        ));
        assert!(matches!(
            Client::connect("https://127.0.0.1:8443#frag", token.clone(), &cert).err(),
            Some(RemoteError::Transport(_))
        ));
        assert_eq!(
            Client::connect("https://127.0.0.1:8443", SecretString::new("   "), &cert).err(),
            Some(RemoteError::Unauthorized)
        );
        assert_eq!(
            Client::connect("https://127.0.0.1:8443", SecretString::new("bad\r\ntok"), &cert).err(),
            Some(RemoteError::Unauthorized)
        );
        assert_eq!(
            Client::connect("https://127.0.0.1:8443", token, &cert).err(),
            Some(RemoteError::UntrustedCertificate)
        );

        let (base_dir, display) = validate_https_url("https://127.0.0.1:8443/subpath/").unwrap();
        assert_eq!(display, "https://127.0.0.1:8443/subpath");
        assert_eq!(
            join_endpoint(&base_dir, "api/v1/status").unwrap().as_str(),
            "https://127.0.0.1:8443/subpath/api/v1/status"
        );
    }

    #[test]
    fn external_url_validation_hardens_scheme_host_and_credentials() {
        assert_eq!(
            validate_external_url(" https://bank.invalid/login ").unwrap(),
            "https://bank.invalid/login"
        );
        assert_eq!(
            validate_external_url("http://localhost:8080/portal").unwrap(),
            "http://localhost:8080/portal"
        );
        for bad in [
            "",
            "   ",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "ftp://example.invalid/file",
            "https://user:pass@bank.invalid/login",
            "https://user@bank.invalid/login",
            "https://bank.invalid/login\r\nX-Injected: 1",
            "https://:8080",
            "https://?query=only",
            "https://#frag",
        ] {
            assert_eq!(
                validate_external_url(bad),
                Err("invalid_url"),
                "expected invalid_url for {bad:?}"
            );
        }
    }

    #[test]
    fn remote_and_host_is_mutating_rpc_stay_in_exact_parity() {
        let methods = [
            "get_about_info",
            "book_status",
            "today",
            "snapshot_on",
            "list_people",
            "list_accounts",
            "accounts_view",
            "needs_review",
            "needs_review_view",
            "nav_counts",
            "footer",
            "parse_money_input",
            "search_book",
            "reveal_secret",
            "list_currencies",
            "list_quotes",
            "list_investments",
            "investments_view",
            "list_account_subtypes",
            "list_retirement_and_education",
            "retirement_education_view",
            "list_benefits_records",
            "list_loans",
            "loans_view",
            "list_properties",
            "properties_view",
            "live_net_worth",
            "net_worth_overview",
            "list_snapshots",
            "list_policies",
            "list_vehicles",
            "list_cards",
            "cards_view",
            "list_cash_accounts",
            "cash_accounts_view",
            "get_budget_view",
            "list_services",
            "contributions_overview",
            "list_tax_years",
            "get_tax_year",
            "list_pinned_links",
            "list_loyalty_programs",
            "list_loyalty_activities",
            "list_identity_documents",
            "list_credit_scores",
            "list_latest_credit_scores",
            "get_agenda",
            "get_agenda_settings",
            "list_custom_column_defs",
            "list_custom_column_values",
            "list_attachments_meta",
            "read_attachment_bytes",
            "exportable_registers",
            "export_csv",
            "get_account",
            "get_loyalty_program",
            "list_import_reports",
            "preview_import",
            "get_license_text",
            "get_mcp_info",
            "book_health_check",
            "list_audit_log",
            "get_person",
            "list_balance_observations",
            "list_signup_bonuses",
            "get_signup_bonus",
            "get_education_overview",
            "list_education_profiles",
            "list_education_courses",
            "list_education_funding",
            "list_institutions",
            "list_logins",
            "get_login",
            "list_property_values",
            "live_net_worth_as_of",
            "list_policy_cash_values",
            "list_vehicle_odometers",
            "list_vehicle_values",
            "list_loyalty_observations",
            "household_briefing",
            "monthly_reconciliation_report",
            "list_backups",
            "list_login_secrets",
            "verify_backup",
            // Representative mutating and unknown methods:
            "create_person",
            "create_account",
            "save_balance",
            "save_balance_full",
            "request_backup",
            "request_compact",
            "undo_edit",
            "undo_edit_full",
            "update_account_notes",
            "move_secret_note_to_notes",
            "delete_secret_note",
            "commit_import",
            "upsert_currency",
            "add_attachment",
            "delete_attachment",
            "set_custom_column_value",
            "update_agenda_settings",
            "property_footer",
            "nonexistent_rpc",
        ];
        for method in methods {
            assert_eq!(
                is_mutating_rpc(method),
                caishen_host::rpc::is_mutating_rpc(method),
                "is_mutating_rpc drift detected for method '{method}'"
            );
            let excluded = matches!(
                method,
                "reveal_secret"
                    | "export_csv"
                    | "list_login_secrets"
                    | "read_attachment_bytes"
                    | "preview_import"
                    | "verify_backup"
            );
            assert_eq!(
                is_retryable_read_rpc(method),
                !is_mutating_rpc(method) && !excluded,
                "incorrect retry eligibility for '{method}'"
            );
        }
    }

    #[test]
    fn shared_agenda_notification_formatter_supports_defaults_and_localized_overrides() {
        use caishen_core::{AgendaItem, AgendaKind, Date};

        let item = AgendaItem {
            item_key: "warranty_miles:7".to_string(),
            kind: AgendaKind::WarrantyMileage,
            title: "Civic Powertrain".to_string(),
            subtitle: Some("2022 Honda Civic".to_string()),
            source_table: "vehicle_warranty".to_string(),
            source_id: 7,
            person_id: Some(1),
            person_name: Some("Alex".to_string()),
            owner_ids: vec![1],
            due_on: Some(Date::from_ymd(2026, 12, 31)),
            days_remaining: Some(30),
            remaining_miles: Some(450),
            mileage_cap: Some(60_000),
            current_odometer_miles: Some(59_550),
            percent_used_bps: None,
            amount_minor: None,
            currency: None,
            overdue: false,
        };
        let (title, body) = gateway::format_agenda_notification_text(&item, None);
        assert_eq!(title, "Warranty mileage: Civic Powertrain");
        assert!(body.contains("2022 Honda Civic"));
        assert!(body.contains("Due 2026-12-31"));
        assert!(body.contains("450 mi remaining"));

        let mut custom = HashMap::new();
        custom.insert("item_title:warranty_miles:7".to_string(), "Custom Title".to_string());
        custom.insert("item_body:warranty_miles:7".to_string(), "Custom Body".to_string());
        let (t2, b2) = gateway::format_agenda_notification_text(&item, Some(&custom));
        assert_eq!(t2, "Custom Title");
        assert_eq!(b2, "Custom Body");
    }

    #[test]
    fn to_ipc_value_returns_structured_error_instead_of_panicking() {
        struct FailingSerialize;
        impl Serialize for FailingSerialize {
            fn serialize<S: serde::Serializer>(&self, _serializer: S) -> std::result::Result<S::Ok, S::Error> {
                Err(serde::ser::Error::custom("injected serialize error"))
            }
        }
        let err = gateway::to_ipc_value(FailingSerialize).unwrap_err();
        assert_eq!(err.code, "internal");
        assert!(err
            .details
            .as_ref()
            .and_then(|d| d.get("detail"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .contains("injected serialize error"));
    }

    #[test]
    fn parse_user_money_input_handles_currency_signs_commas_and_rejects_double_signs() {
        assert_eq!(parse_user_money_input("1000.00", 2).unwrap(), 100_000);
        assert_eq!(parse_user_money_input("-1000.00", 2).unwrap(), -100_000);
        assert_eq!(parse_user_money_input("$1,234.56", 2).unwrap(), 123_456);
        assert_eq!(parse_user_money_input("-$1,234.56", 2).unwrap(), -123_456);
        assert_eq!(parse_user_money_input("$-1,234.56", 2).unwrap(), -123_456);
        assert_eq!(parse_user_money_input("+฿10,000", 2).unwrap(), 1_000_000);
        assert_eq!(parse_user_money_input(" 2.00000000 ", 8).unwrap(), 200_000_000);
        assert_eq!(parse_user_money_input("-0.00", 2).unwrap(), 0);

        for bad in ["", "   ", "$", "-", "--100", "-$-100", "$-+100", "$$10", "1.234"] {
            assert_eq!(
                parse_user_money_input(bad, 2),
                Err(MoneyError::BadRatio),
                "expected BadRatio for {bad:?}"
            );
        }
        assert_eq!(
            parse_user_money_input("999999999999999999999999999", 2),
            Err(MoneyError::Overflow)
        );
        assert_eq!(
            parse_user_money_input("10", caishen_core::MAX_CURRENCY_SCALE + 1),
            Err(MoneyError::BadRatio)
        );
    }

    #[test]
    fn remote_and_host_money_parsers_stay_in_exact_parity() {
        let samples = [
            ("0", 2),
            ("1234.56", 2),
            ("$1,234.56", 2),
            ("-$1,234.56", 2),
            ("$-1,234.56", 2),
            ("+€ 2 500.5", 2),
            ("£-0.05", 2),
            ("¥1,000", 0),
            ("฿ 100.00", 2),
            ("", 2),
            ("   ", 2),
            ("$", 2),
            ("-", 2),
            ("--100", 2),
            ("-$-100", 2),
            ("$-+100", 2),
            ("$$10", 2),
            ("1.234", 2),
            ("999999999999999999999999999", 2),
            ("10", caishen_core::MAX_CURRENCY_SCALE + 1),
        ];
        for (raw, scale) in samples {
            assert_eq!(
                parse_user_money_input(raw, scale),
                caishen_host::rpc::parse_host_money_input(raw, scale),
                "money parser drift for raw={raw:?}, scale={scale}"
            );
        }
    }

    #[test]
    fn validate_base64_decoded_limit_enforces_exact_upper_bound() {
        assert!(validate_base64_decoded_limit("QUJD", 3).is_ok());
        assert!(validate_base64_decoded_limit("QQ==", 1).is_ok());
        assert_eq!(
            validate_base64_decoded_limit("QUI=", 1),
            Err("attachment_too_large")
        );
        assert_eq!(
            validate_base64_decoded_limit(&"=".repeat(16), 6),
            Err("attachment_too_large")
        );
    }

    #[test]
    fn shared_agenda_dispatcher_dedups_rolls_back_errors_and_fences_session_lock() {
        use std::sync::atomic::{AtomicBool, Ordering};
        use caishen_core::{AgendaItem, AgendaKind, AgendaSettings, AgendaView, Date};

        let make_item = |key: &str| AgendaItem {
            item_key: key.to_string(),
            kind: AgendaKind::PolicyRenewal,
            title: key.to_string(),
            subtitle: None,
            source_table: "policy".to_string(),
            source_id: 1,
            person_id: None,
            person_name: None,
            owner_ids: vec![],
            due_on: Some(Date::from_ymd(2026, 7, 1)),
            days_remaining: Some(10),
            remaining_miles: None,
            mileage_cap: None,
            current_odometer_miles: None,
            percent_used_bps: None,
            amount_minor: None,
            currency: None,
            overdue: false,
        };

        let mut view = AgendaView {
            as_of: Date::from_ymd(2026, 6, 21),
            settings: AgendaSettings {
                document_expiry_days: 60,
                policy_renewal_days: 30,
                warranty_days: 30,
                warranty_miles: 500,
                promo_rate_days: 30,
                signup_bonus_days: 30,
                annual_fee_days: 30,
                tax_installment_days: 30,
                rate_lock_days: 30,
                manual_premium_days: 14,
                notifications_enabled: false,
                version: 1,
            },
            items: vec![make_item("a"), make_item("b"), make_item("c")],
        };

        let store = Mutex::new(AgendaNotificationStore::in_memory());
        let scope = "local:/tmp/qa-verify-dispatcher-book";

        // Disabled notifications dispatch nothing and leave store untouched.
        let disabled = gateway::dispatch_agenda_notifications(
            &view,
            scope,
            &store,
            None,
            || true,
            |_, _, _| panic!("must not send when disabled"),
        );
        assert!(!disabled.notifications_enabled);
        assert_eq!(disabled.evaluated_count, 3);
        assert_eq!(disabled.dispatched_count, 0);
        assert!(store.lock().unwrap().is_empty());

        view.settings.notifications_enabled = true;
        // "a" succeeds, "b" fails (rolled back), "c" locks mid-send (rolled back).
        let session_active = AtomicBool::new(true);
        let first = gateway::dispatch_agenda_notifications(
            &view,
            scope,
            &store,
            None,
            || session_active.load(Ordering::SeqCst),
            |key, _, _| match key {
                "a" => Ok(()),
                "b" => Err("transient failure".to_string()),
                "c" => {
                    session_active.store(false, Ordering::SeqCst);
                    Ok(())
                }
                _ => Ok(()),
            },
        );
        assert_eq!(first.dispatched_keys, vec!["a".to_string()]);
        assert_eq!(first.dispatched_count, 1);

        // Retry with active session: "a" is deduplicated, "b" and "c" were rolled back and now send!
        session_active.store(true, Ordering::SeqCst);
        let second = gateway::dispatch_agenda_notifications(
            &view,
            scope,
            &store,
            None,
            || session_active.load(Ordering::SeqCst),
            |_, _, _| Ok(()),
        );
        assert_eq!(
            second.dispatched_keys,
            vec!["b".to_string(), "c".to_string()]
        );
        assert_eq!(second.dispatched_count, 2);

        // Third sync dispatches nothing.
        let third = gateway::dispatch_agenda_notifications(
            &view,
            scope,
            &store,
            None,
            || true,
            |_, _, _| panic!("already notified items must not re-dispatch"),
        );
        assert_eq!(third.dispatched_count, 0);
        assert!(third.dispatched_keys.is_empty());
    }

    #[test]
    fn agenda_notification_store_persists_privately_handles_transitions_and_isolates_books() {
        use std::fs;
        use caishen_core::{AgendaItem, AgendaKind, AgendaSettings, AgendaView, Date};

        let tmp = tempfile::tempdir().unwrap();
        let settings_path = tmp.path().join("settings.json");
        let notif_path = notification_state_path_for_settings(&settings_path);
        assert_eq!(notif_path, tmp.path().join(AGENDA_NOTIFICATIONS_FILENAME));

        let mut item = AgendaItem {
            item_key: "document_expiration:42".to_string(),
            kind: AgendaKind::DocumentExpiration,
            title: "qa-verify-sensitive-passport-title".to_string(),
            subtitle: Some("qa-verify-person".to_string()),
            source_table: "identity_document".to_string(),
            source_id: 42,
            person_id: Some(1),
            person_name: Some("qa-verify-person".to_string()),
            owner_ids: vec![1],
            due_on: Some(Date::from_ymd(2026, 7, 15)),
            days_remaining: Some(14),
            remaining_miles: None,
            mileage_cap: None,
            current_odometer_miles: Some(12345),
            percent_used_bps: None,
            amount_minor: Some(987654),
            currency: Some("USD".to_string()),
            overdue: false,
        };

        let make_view = |items: Vec<AgendaItem>| AgendaView {
            as_of: Date::from_ymd(2026, 7, 1),
            settings: AgendaSettings {
                document_expiry_days: 60,
                policy_renewal_days: 30,
                warranty_days: 30,
                warranty_miles: 500,
                promo_rate_days: 30,
                signup_bonus_days: 30,
                annual_fee_days: 30,
                tax_installment_days: 30,
                rate_lock_days: 30,
                manual_premium_days: 14,
                notifications_enabled: true,
                version: 1,
            },
            items,
        };

        let scope_a = "local:/tmp/qa-verify-book-alpha/CaiShen";
        let scope_b = "hosted:https://qa-verify-beta.example.com";

        let store = Mutex::new(AgendaNotificationStore::load_for_settings_path(&settings_path));
        let mut sent = Vec::new();
        let first = gateway::dispatch_agenda_notifications(
            &make_view(vec![item.clone()]),
            scope_a,
            &store,
            None,
            || true,
            |k, t, b| {
                sent.push((k.to_string(), t.to_string(), b.to_string()));
                Ok(())
            },
        );
        assert_eq!(first.dispatched_count, 1);
        assert_eq!(sent.len(), 1);
        assert!(notif_path.exists());

        // Verify Unix 0o600 permissions and zero plaintext leakage on disk.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&notif_path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }
        let raw_on_disk = fs::read_to_string(&notif_path).unwrap();
        for forbidden in [
            "qa-verify-book-alpha",
            "qa-verify-sensitive-passport-title",
            "document_expiration:42",
            "2026-07-15",
            "987654",
            "qa-verify-person",
        ] {
            assert!(
                !raw_on_disk.contains(forbidden),
                "agenda_notifications.json must never leak {forbidden:?}"
            );
        }
        let parsed_json: Value = serde_json::from_str(&raw_on_disk).unwrap();
        assert_eq!(parsed_json["version"].as_u64(), Some(1));
        assert!(Uuid::parse_str(parsed_json["salt"].as_str().unwrap()).is_ok());
        let hashes = parsed_json["notified"].as_array().unwrap();
        assert_eq!(hashes.len(), 1);
        assert_eq!(hashes[0].as_str().unwrap().len(), 64);

        // Simulate app restart + next day (days_remaining & current_odometer_miles changed): 0 duplicates!
        let reloaded = Mutex::new(AgendaNotificationStore::load_for_settings_path(&settings_path));
        let mut next_day_item = item.clone();
        next_day_item.days_remaining = Some(13);
        next_day_item.current_odometer_miles = Some(12500);
        let after_restart = gateway::dispatch_agenda_notifications(
            &make_view(vec![next_day_item]),
            scope_a,
            &reloaded,
            None,
            || true,
            |_, _, _| panic!("restarted store must deduplicate unchanged item across days"),
        );
        assert_eq!(after_restart.dispatched_count, 0);

        // Different book_scope on same device is isolated and notifies once!
        let other_book = gateway::dispatch_agenda_notifications(
            &make_view(vec![item.clone()]),
            scope_b,
            &reloaded,
            None,
            || true,
            |_, _, _| Ok(()),
        );
        assert_eq!(other_book.dispatched_count, 1);

        // Upcoming -> overdue transition notifies once, then deduplicates on reload!
        item.overdue = true;
        let became_overdue = gateway::dispatch_agenda_notifications(
            &make_view(vec![item.clone()]),
            scope_a,
            &reloaded,
            None,
            || true,
            |_, _, _| Ok(()),
        );
        assert_eq!(became_overdue.dispatched_count, 1);
        let reloaded2 = Mutex::new(AgendaNotificationStore::load_for_settings_path(&settings_path));
        let overdue_again = gateway::dispatch_agenda_notifications(
            &make_view(vec![item.clone()]),
            scope_a,
            &reloaded2,
            None,
            || true,
            |_, _, _| panic!("overdue item already notified must not re-fire"),
        );
        assert_eq!(overdue_again.dispatched_count, 0);

        // Due date change notifies once, then deduplicates!
        item.due_on = Some(Date::from_ymd(2026, 8, 1));
        item.overdue = false;
        let date_changed = gateway::dispatch_agenda_notifications(
            &make_view(vec![item.clone()]),
            scope_a,
            &reloaded2,
            None,
            || true,
            |_, _, _| Ok(()),
        );
        assert_eq!(date_changed.dispatched_count, 1);

        // percent_used_bps and mileage_cap changes notify once!
        item.percent_used_bps = Some(9000);
        assert_eq!(
            gateway::dispatch_agenda_notifications(
                &make_view(vec![item.clone()]),
                scope_a,
                &reloaded2,
                None,
                || true,
                |_, _, _| Ok(()),
            )
            .dispatched_count,
            1
        );
        item.mileage_cap = Some(36000);
        assert_eq!(
            gateway::dispatch_agenda_notifications(
                &make_view(vec![item.clone()]),
                scope_a,
                &reloaded2,
                None,
                || true,
                |_, _, _| Ok(()),
            )
            .dispatched_count,
            1
        );
    }

    #[test]
    fn agenda_dispatcher_coalesces_bursts_above_three_and_rolls_back_on_error_or_lock() {
        use std::sync::atomic::{AtomicBool, Ordering};
        use caishen_core::{AgendaItem, AgendaKind, AgendaSettings, AgendaView, Date};

        let tmp = tempfile::tempdir().unwrap();
        let settings_path = tmp.path().join("settings.json");
        let notif_path = notification_state_path_for_settings(&settings_path);
        let scope = "local:/tmp/qa-verify-coalesce-book";

        let make_item = |idx: i64| AgendaItem {
            item_key: format!("policy_renewal:{idx}"),
            kind: AgendaKind::PolicyRenewal,
            title: format!("Item {idx}"),
            subtitle: None,
            source_table: "policy".to_string(),
            source_id: idx,
            person_id: None,
            person_name: None,
            owner_ids: vec![],
            due_on: Some(Date::from_ymd(2026, 7, 1)),
            days_remaining: Some(5),
            remaining_miles: None,
            mileage_cap: None,
            current_odometer_miles: None,
            percent_used_bps: None,
            amount_minor: None,
            currency: None,
            overdue: false,
        };

        let view = AgendaView {
            as_of: Date::from_ymd(2026, 6, 26),
            settings: AgendaSettings {
                document_expiry_days: 60,
                policy_renewal_days: 30,
                warranty_days: 30,
                warranty_miles: 500,
                promo_rate_days: 30,
                signup_bonus_days: 30,
                annual_fee_days: 30,
                tax_installment_days: 30,
                rate_lock_days: 30,
                manual_premium_days: 14,
                notifications_enabled: true,
                version: 1,
            },
            items: (1..=5).map(make_item).collect(),
        };

        let store = Mutex::new(AgendaNotificationStore::load_for_settings_path(&settings_path));

        // 1. Failure during coalesced send rolls back ALL 5 fingerprints (nothing persisted).
        let failed = gateway::dispatch_agenda_notifications(
            &view,
            scope,
            &store,
            None,
            || true,
            |key, _, _| {
                assert_eq!(key, AGENDA_SUMMARY_ITEM_KEY);
                Err("dbus unavailable".to_string())
            },
        );
        assert_eq!(failed.dispatched_count, 0);
        assert!(failed.dispatched_keys.is_empty());
        assert!(store.lock().unwrap().is_empty());
        assert!(!notif_path.exists());

        // 2. Session lock mid-send also rolls back ALL 5 fingerprints (nothing persisted).
        let active = AtomicBool::new(true);
        let locked_mid = gateway::dispatch_agenda_notifications(
            &view,
            scope,
            &store,
            None,
            || active.load(Ordering::SeqCst),
            |key, _, _| {
                assert_eq!(key, AGENDA_SUMMARY_ITEM_KEY);
                active.store(false, Ordering::SeqCst);
                Ok(())
            },
        );
        assert_eq!(locked_mid.dispatched_count, 0);
        assert!(store.lock().unwrap().is_empty());
        assert!(!notif_path.exists());

        // 3. Successful coalesced send with custom localized labels dispatches 1 OS toast for all 5!
        let mut labels = HashMap::new();
        labels.insert(
            "summary_title_prefix".to_string(),
            "การแจ้งเตือน CaiShen".to_string(),
        );
        labels.insert(
            "summary_more_suffix".to_string(),
            "รายการเพิ่มเติม".to_string(),
        );
        let mut sent = Vec::new();
        let ok = gateway::dispatch_agenda_notifications(
            &view,
            scope,
            &store,
            Some(&labels),
            || true,
            |key, title, body| {
                sent.push((key.to_string(), title.to_string(), body.to_string()));
                Ok(())
            },
        );
        assert_eq!(ok.evaluated_count, 5);
        assert_eq!(ok.dispatched_count, 5);
        assert_eq!(ok.dispatched_keys.len(), 5);
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0].0, "agenda_summary");
        assert_eq!(sent[0].1, "การแจ้งเตือน CaiShen (5)");
        assert_eq!(sent[0].2, "Item 1 · Item 2 · Item 3 · +2 รายการเพิ่มเติม");

        // 4. Reload after restart: all 5 are deduplicated -> 0 toasts.
        let reloaded = Mutex::new(AgendaNotificationStore::load_for_settings_path(&settings_path));
        let again = gateway::dispatch_agenda_notifications(
            &view,
            scope,
            &reloaded,
            None,
            || true,
            |_, _, _| panic!("coalesced items must stay deduplicated after restart"),
        );
        assert_eq!(again.dispatched_count, 0);

        // 5. Fallback English labels when labels=None on a 4-item burst.
        let view_en = AgendaView {
            items: (10..=13).map(make_item).collect(),
            ..view
        };
        let mut sent_en = Vec::new();
        let ok_en = gateway::dispatch_agenda_notifications(
            &view_en,
            scope,
            &reloaded,
            None,
            || true,
            |key, title, body| {
                sent_en.push((key.to_string(), title.to_string(), body.to_string()));
                Ok(())
            },
        );
        assert_eq!(ok_en.dispatched_count, 4);
        assert_eq!(sent_en.len(), 1);
        assert_eq!(sent_en[0].0, "agenda_summary");
        assert_eq!(sent_en[0].1, "CaiShen reminders (4)");
        assert_eq!(sent_en[0].2, "Item 10 · Item 11 · Item 12 · +1 more");
    }

    #[test]
    fn agenda_notification_store_enforces_fifo_cap_and_recovers_from_corrupt_files() {
        use std::fs;
        use caishen_core::{AgendaItem, AgendaKind, AgendaSettings, AgendaView, Date};

        let tmp = tempfile::tempdir().unwrap();
        let settings_path = tmp.path().join("settings.json");
        let notif_path = notification_state_path_for_settings(&settings_path);
        let scope = "local:/tmp/qa-verify-cap-book";

        let make_item = |idx: i64| AgendaItem {
            item_key: format!("annual_fee_due:{idx}"),
            kind: AgendaKind::AnnualFeeDue,
            title: format!("Card {idx}"),
            subtitle: None,
            source_table: "account".to_string(),
            source_id: idx,
            person_id: None,
            person_name: None,
            owner_ids: vec![],
            due_on: Some(Date::from_ymd(2026, 9, 1)),
            days_remaining: Some(10),
            remaining_miles: None,
            mileage_cap: None,
            current_odometer_miles: None,
            percent_used_bps: None,
            amount_minor: None,
            currency: None,
            overdue: false,
        };

        let total = MAX_PERSISTED_NOTIFIED_KEYS + 25;
        let items: Vec<AgendaItem> = (0..total as i64).map(make_item).collect();
        let view = AgendaView {
            as_of: Date::from_ymd(2026, 8, 22),
            settings: AgendaSettings {
                document_expiry_days: 60,
                policy_renewal_days: 30,
                warranty_days: 30,
                warranty_miles: 500,
                promo_rate_days: 30,
                signup_bonus_days: 30,
                annual_fee_days: 30,
                tax_installment_days: 30,
                rate_lock_days: 30,
                manual_premium_days: 14,
                notifications_enabled: true,
                version: 1,
            },
            items: items.clone(),
        };

        let store = Mutex::new(AgendaNotificationStore::load_for_settings_path(&settings_path));
        let res = gateway::dispatch_agenda_notifications(
            &view,
            scope,
            &store,
            None,
            || true,
            |_, _, _| Ok(()),
        );
        assert_eq!(res.dispatched_count, total);

        // FIFO cap keeps newest MAX_PERSISTED_NOTIFIED_KEYS (2048) and evicts oldest 25.
        {
            let guard = store.lock().unwrap();
            assert_eq!(guard.len(), MAX_PERSISTED_NOTIFIED_KEYS);
            let oldest_fp = guard.fingerprint(scope, &items[0]);
            let evicted_last_fp = guard.fingerprint(scope, &items[24]);
            let kept_first_fp = guard.fingerprint(scope, &items[25]);
            let newest_fp = guard.fingerprint(scope, &items[total - 1]);
            assert!(!guard.contains_fingerprint(&oldest_fp));
            assert!(!guard.contains_fingerprint(&evicted_last_fp));
            assert!(guard.contains_fingerprint(&kept_first_fp));
            assert!(guard.contains_fingerprint(&newest_fp));
        }

        // Reload from disk preserves the exact 2048 newest entries.
        let reloaded = AgendaNotificationStore::load_for_settings_path(&settings_path);
        assert_eq!(reloaded.len(), MAX_PERSISTED_NOTIFIED_KEYS);
        assert!(reloaded.contains_fingerprint(&reloaded.fingerprint(scope, &items[25])));
        assert!(reloaded.contains_fingerprint(&reloaded.fingerprint(scope, &items[total - 1])));
        assert!(!reloaded.contains_fingerprint(&reloaded.fingerprint(scope, &items[0])));

        // Corrupt JSON, wrong version, invalid hex, oversize file, directory, and symlink all
        // gracefully fall back to a fresh empty store without panicking or failing unlock.
        let corrupt_path = tmp.path().join("corrupt.json");
        fs::write(&corrupt_path, b"{not valid json").unwrap();
        assert!(AgendaNotificationStore::load_from_path(corrupt_path).is_empty());

        let wrong_ver = tmp.path().join("wrong_ver.json");
        fs::write(
            &wrong_ver,
            serde_json::json!({
                "version": 99,
                "salt": Uuid::new_v4().to_string(),
                "notified": []
            })
            .to_string(),
        )
        .unwrap();
        assert!(AgendaNotificationStore::load_from_path(wrong_ver).is_empty());

        let bad_hex = tmp.path().join("bad_hex.json");
        fs::write(
            &bad_hex,
            serde_json::json!({
                "version": 1,
                "salt": Uuid::new_v4().to_string(),
                "notified": ["plaintext-not-a-sha256"]
            })
            .to_string(),
        )
        .unwrap();
        assert!(AgendaNotificationStore::load_from_path(bad_hex).is_empty());

        let huge = tmp.path().join("huge.json");
        fs::write(&huge, vec![b' '; MAX_NOTIFICATION_STATE_BYTES + 1]).unwrap();
        assert!(AgendaNotificationStore::load_from_path(huge).is_empty());

        assert!(AgendaNotificationStore::load_from_path(tmp.path().to_path_buf()).is_empty());

        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            let link = tmp.path().join("link_notif.json");
            symlink(&notif_path, &link).unwrap();
            assert!(AgendaNotificationStore::load_from_path(link).is_empty());
        }
    }

    #[test]
    fn parse_error_response_preserves_constraint_kind_passphrase_and_attachment_limit() {
        use reqwest::StatusCode;

        assert_eq!(
            parse_error_response(StatusCode::FOUND, b""),
            RemoteError::RedirectRefused
        );
        assert_eq!(
            parse_error_response(StatusCode::UNAUTHORIZED, b""),
            RemoteError::Unauthorized
        );
        assert_eq!(
            parse_error_response(StatusCode::FORBIDDEN, b""),
            RemoteError::Unauthorized
        );

        for (detail, expected) in [
            ("Duplicate", ConstraintKind::Duplicate),
            ("ForeignKey", ConstraintKind::ForeignKey),
            ("Restrict", ConstraintKind::Restrict),
            ("Validation", ConstraintKind::Validation),
            ("Other", ConstraintKind::Validation),
        ] {
            let body = serde_json::json!({ "code": "invalid_constraint", "detail": detail })
                .to_string();
            assert_eq!(
                parse_error_response(StatusCode::BAD_REQUEST, body.as_bytes()),
                RemoteError::Book(BookError::InvalidConstraint(expected))
            );
        }

        let too_large = serde_json::json!({ "code": "attachment_too_large" }).to_string();
        assert_eq!(
            parse_error_response(StatusCode::BAD_REQUEST, too_large.as_bytes()),
            RemoteError::Book(BookError::InvalidConstraint(ConstraintKind::Validation))
        );

        for (detail, expected) in [
            ("passphrase must not be empty", PassphraseReject::Empty),
            (
                "passphrase entries do not match",
                PassphraseReject::Mismatch,
            ),
            (
                "passphrase must be at least 8 characters",
                PassphraseReject::TooShort,
            ),
        ] {
            let body = serde_json::json!({ "code": "passphrase_invalid", "detail": detail })
                .to_string();
            assert_eq!(
                parse_error_response(StatusCode::BAD_REQUEST, body.as_bytes()),
                RemoteError::Book(BookError::Passphrase(expected))
            );
        }
    }

    #[test]
    fn zeroize_secret_json_fields_scrubs_nested_secrets_and_preserves_metadata() {
        let mut payload = serde_json::json!({
            "req": {
                "name": "Travel Card",
                "last4": "4242",
                "full_number": "4111222233334242",
                "cvv": "999",
                "pin": "1234",
                "secret_note": "keep-quiet",
                "nested": [{ "document_number": "P123456", "label": "Passport" }]
            },
            "value": "revealed-secret",
            "csv": "col1,col2\nsecret,data\n"
        });
        gateway::zeroize_secret_json_fields(&mut payload);

        assert_eq!(payload["req"]["name"].as_str(), Some("Travel Card"));
        assert_eq!(payload["req"]["last4"].as_str(), Some("4242"));
        assert_eq!(payload["req"]["full_number"].as_str(), Some(""));
        assert_eq!(payload["req"]["cvv"].as_str(), Some(""));
        assert_eq!(payload["req"]["pin"].as_str(), Some(""));
        assert_eq!(payload["req"]["secret_note"].as_str(), Some(""));
        assert_eq!(payload["req"]["nested"][0]["document_number"].as_str(), Some(""));
        assert_eq!(payload["req"]["nested"][0]["label"].as_str(), Some("Passport"));
        assert_eq!(payload["value"].as_str(), Some(""));
        assert_eq!(payload["csv"].as_str(), Some(""));
    }

    #[test]
    fn gateway_date_and_bucket_parsers_reject_non_string_json_values() {
        let bad_date = serde_json::json!({ "as_of": 20260615 });
        let err = gateway::parse_opt_date(&bad_date, "as_of").unwrap_err();
        assert_eq!(err.code, "invalid_date");

        let bad_bucket = serde_json::json!({ "bucket": 42 });
        let err = gateway::parse_opt_bucket(&bad_bucket, "bucket").unwrap_err();
        assert_eq!(err.code, "invalid_constraint");

        assert_eq!(
            gateway::parse_opt_date(&serde_json::json!({ "as_of": "  " }), "as_of").unwrap(),
            None
        );
        assert_eq!(
            gateway::parse_opt_bucket(&serde_json::json!({ "bucket": "  " }), "bucket").unwrap(),
            None
        );
    }

    #[test]
    fn wave_b_rpc_mutability_secret_zeroization_and_mcp_info_metadata() {
        for read_only in [
            "get_person",
            "list_signup_bonuses",
            "get_signup_bonus",
            "get_education_overview",
            "list_education_profiles",
            "list_education_courses",
            "list_education_funding",
            "list_audit_log",
            "book_health_check",
            "get_mcp_info",
            "get_license_text",
        ] {
            assert!(
                !is_mutating_rpc(read_only),
                "expected {read_only} to be read-only"
            );
        }

        for mutating in [
            "update_account_notes",
            "update_account",
            "set_account_secret_note",
            "close_account",
            "reopen_account",
            "delete_account",
            "update_person",
            "archive_person",
            "unarchive_person",
            "delete_person",
            "create_signup_bonus",
            "update_signup_bonus",
            "delete_signup_bonus",
            "upsert_signup_bonus_requirement",
            "update_signup_bonus_requirement_progress",
            "delete_signup_bonus_requirement",
            "create_education_profile",
            "update_education_profile",
            "delete_education_profile",
            "create_education_course",
            "update_education_course",
            "delete_education_course",
            "create_education_funding",
            "update_education_funding",
            "delete_education_funding",
            "update_book_settings",
        ] {
            assert!(
                is_mutating_rpc(mutating),
                "expected {mutating} to be mutating"
            );
        }

        let mut secret_tree = serde_json::json!({
            "input": {
                "school_name": "Northside Academy",
                "portal_password": "secret-school-password"
            },
            "patch": {
                "dob": "1990-01-01",
                "tax_id": "123-45-6789",
                "email": "safe@example.invalid"
            },
            "password": "login-pw",
            "secret": "otp-seed",
            "bytes_base64": "QUJD"
        });
        gateway::zeroize_secret_json_fields(&mut secret_tree);
        assert_eq!(
            secret_tree["input"]["school_name"].as_str(),
            Some("Northside Academy")
        );
        assert_eq!(secret_tree["input"]["portal_password"].as_str(), Some(""));
        assert_eq!(secret_tree["patch"]["dob"].as_str(), Some(""));
        assert_eq!(secret_tree["patch"]["tax_id"].as_str(), Some(""));
        assert_eq!(
            secret_tree["patch"]["email"].as_str(),
            Some("safe@example.invalid")
        );
        assert_eq!(secret_tree["password"].as_str(), Some(""));
        assert_eq!(secret_tree["secret"].as_str(), Some(""));
        assert_eq!(secret_tree["bytes_base64"].as_str(), Some(""));

        let hosted = gateway::build_mcp_info(None, Some("https://ledger.example.invalid/".into()));
        assert_eq!(hosted.tool_count, 38);
        assert_eq!(hosted.resource_count, 12);
        assert_eq!(hosted.resource_template_count, 12);
        assert_eq!(hosted.prompt_count, 12);
        assert_eq!(hosted.remote_mcp_path, "/mcp");
        assert_eq!(
            hosted.remote_mcp_url.as_deref(),
            Some("https://ledger.example.invalid/mcp")
        );
        assert_eq!(
            hosted.oauth_discovery_path,
            "/.well-known/oauth-protected-resource"
        );
        assert_eq!(hosted.default_scopes, vec!["ledger:read", "ledger:write"]);
        assert_eq!(
            hosted.opt_in_scopes,
            vec!["ledger:secrets", "ledger:delete", "ledger:admin"]
        );
        assert_eq!(
            hosted.stdio_command,
            "caishen mcp --url 'https://ledger.example.invalid/'"
        );

        let local = gateway::build_mcp_info(Some("/books/family"), None);
        assert_eq!(local.stdio_command, "caishen mcp --book '/books/family'");
        assert!(local.hosted_url.is_none());
        assert!(local.remote_mcp_url.is_none());
    }

    #[test]
    fn retry_after_parsing_and_gateway_details() {
        use reqwest::header::{HeaderMap, HeaderValue, RETRY_AFTER};
        use reqwest::StatusCode;
        use serde_json::json;

        let mut headers = HeaderMap::new();
        for (raw, expected) in [
            (" \t60 \t", Some(60)),
            ("0", Some(0)),
            ("18446744073709551615", Some(u64::MAX)),
            ("18446744073709551616", None),
            ("Wed, 21 Oct 2015 07:28:00 GMT", None),
            ("garbage", None),
            ("-1", None),
            ("+1", None),
            ("1.5", None),
            ("", None),
        ] {
            headers.insert(RETRY_AFTER, HeaderValue::from_str(raw).unwrap());
            assert_eq!(parse_retry_after_header(&headers), expected, "{raw:?}");
        }
        for raw in [vec![b'0'; 129], vec![0xff], "๖๐".as_bytes().to_vec()] {
            headers.insert(RETRY_AFTER, HeaderValue::from_bytes(&raw).unwrap());
            assert_eq!(parse_retry_after_header(&headers), None);
        }
        assert_eq!(parse_retry_after_header(&HeaderMap::new()), None);

        for (body, expected) in [
            (json!({"retry_after_secs": 0}), Some(0)),
            (json!({"retry_after_secs": u64::MAX}), Some(u64::MAX)),
            (json!({"retry_after": " 30 "}), Some(30)),
            (json!({"retry_after_secs": "5", "retry_after": 40}), Some(5)),
            (json!({"retry_after_secs": -1}), None),
            (json!({"retry_after_secs": 1.0}), None),
            (json!({"retry_after_secs": true}), None),
            (json!({"retry_after_secs": {"seconds": 30}}), None),
            (
                json!({"retry_after_secs": "Wed, 21 Oct 2015 07:28:00 GMT"}),
                None,
            ),
            (json!({"retry_after_secs": "  "}), None),
            (json!({"retry_after_secs": "0".repeat(33)}), None),
            (json!({"retry_after_secs": "18446744073709551616"}), None),
        ] {
            assert_eq!(
                parse_retry_after_json(body.to_string().as_bytes()),
                expected
            );
        }
        assert_eq!(
            parse_retry_after_json(br#"{"retry_after_secs":18446744073709551616}"#),
            None
        );
        assert_eq!(parse_retry_after_json(b"invalid JSON"), None);

        headers.insert(RETRY_AFTER, HeaderValue::from_static("60"));
        let body = br#"{"retry_after_secs":30}"#;
        let err = parse_error_response_with_headers(StatusCode::TOO_MANY_REQUESTS, &headers, body);
        assert_eq!(err.to_string(), "rate limited; retry after 60s");
        let ipc = gateway::map_remote_error(err);
        assert_eq!(ipc.code, "rate_limited");
        assert_eq!(ipc.details, Some(json!({"retry_after_secs":60})));
        assert_eq!(
            parse_error_response(StatusCode::TOO_MANY_REQUESTS, body),
            RemoteError::RateLimited {
                retry_after_secs: Some(30)
            }
        );
        let err = parse_error_response(StatusCode::TOO_MANY_REQUESTS, b"invalid JSON");
        assert_eq!(err.to_string(), "rate limited; try again later");
        assert_eq!(
            gateway::map_remote_error(err),
            gateway::RemoteIpcError::new("rate_limited")
        );
    }

    #[test]
    fn mcp_commands_quote_only_shell_arguments() {
        use gateway::{build_mcp_info, posix_shell_quote};

        assert_eq!(posix_shell_quote(""), "''");
        assert_eq!(
            posix_shell_quote("qa-verify ' ไทย"),
            "'qa-verify '\\'' ไทย'"
        );
        assert_eq!(
            build_mcp_info(None, None).stdio_command,
            "caishen mcp --book <path-to-book>"
        );

        let path = "/qa-verify --url ' $(false) \x60false\x60 ; | & * ? ~ # ไทย 漢字\nnext";
        let url = "https://qa-verify.example.invalid/'$(false);|&*?~# ไทย \x60false\x60\n漢字/";
        let local = build_mcp_info(Some(path), None);
        let hosted = build_mcp_info(None, Some(url.to_string()));
        assert_eq!(
            local.stdio_command,
            format!("caishen mcp --book {}", posix_shell_quote(path))
        );
        assert_eq!(
            hosted.stdio_command,
            format!("caishen mcp --url {}", posix_shell_quote(url))
        );
        assert_eq!(hosted.hosted_url.as_deref(), Some(url));
        assert_eq!(hosted.remote_mcp_url, Some(format!("{}mcp", url)));
        assert_eq!(local.hosted_url, None);
        assert_eq!(local.remote_mcp_url, None);

        #[cfg(unix)]
        for (command, flag, arg) in [
            (&local.stdio_command, "--book", path),
            (&hosted.stdio_command, "--url", url),
        ] {
            let output = std::process::Command::new("/bin/sh")
                .arg("-c")
                .arg(format!(
                    "caishen() {{ printf '%s\\000' \"$@\"; }}\n{command}"
                ))
                .output()
                .unwrap();
            assert!(output.status.success());
            assert_eq!(output.stdout, format!("mcp\0{flag}\0{arg}\0").as_bytes());
        }
    }
}
