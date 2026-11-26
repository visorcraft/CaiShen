use std::error::Error;
use std::fmt;
use std::sync::{mpsc, OnceLock};
use std::time::Duration;

use caishen_core::{
    AboutInfo, BookError, BookSettingsSummary, ConstraintKind, MoneyError, PassphraseReject,
    SaveBalance, SaveOutcome, SCHEMA_VERSION,
};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use zeroize::Zeroizing;

pub mod gateway;
mod gateway_ext;

pub const HEADER_SCHEMA_VERSION: &str = "X-Caishen-Schema-Version";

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

    fn to_reqwest_cert(&self) -> Result<reqwest::Certificate> {
        if self.0.is_empty() {
            return Err(RemoteError::UntrustedCertificate);
        }
        let is_pem = self
            .0
            .windows(b"BEGIN CERTIFICATE".len())
            .any(|w| w == b"BEGIN CERTIFICATE");
        if is_pem {
            reqwest::Certificate::from_pem(&self.0).map_err(|_| RemoteError::UntrustedCertificate)
        } else {
            reqwest::Certificate::from_der(&self.0).map_err(|_| RemoteError::UntrustedCertificate)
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

fn validate_https_url(raw: &str) -> Result<String> {
    let trimmed = raw.trim();
    let parsed = url::Url::parse(trimmed).map_err(|_| RemoteError::InsecureScheme)?;
    if parsed.scheme() != "https" || parsed.host_str().is_none() {
        return Err(RemoteError::InsecureScheme);
    }
    Ok(trimmed.trim_end_matches('/').to_string())
}

fn classify_reqwest_error(err: &reqwest::Error) -> RemoteError {
    let mut chain = String::new();
    let mut cur: Option<&dyn Error> = Some(err);
    while let Some(e) = cur {
        if !chain.is_empty() {
            chain.push_str(" | ");
        }
        chain.push_str(&e.to_string());
        cur = e.source();
    }
    let lower = chain.to_ascii_lowercase();

    // Detect TLS / certificate validation failures across rustls & webpki error strings.
    let is_cert_err = lower.contains("certificate")
        || lower.contains("unknownissuer")
        || lower.contains("unknown issuer")
        || lower.contains("badcertificate")
        || lower.contains("invalid peer")
        || lower.contains("certnotvalid")
        || lower.contains("notvalidforname")
        || lower.contains("handshake")
        || lower.contains("tls")
        || lower.contains("ssl")
        || lower.contains("webpki");
    if is_cert_err {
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
        || lower.contains("broken pipe")
        || lower.contains("connection reset")
    {
        return RemoteError::Disconnected;
    }

    RemoteError::Transport(chain)
}

fn parse_error_response(status: reqwest::StatusCode, body: &[u8]) -> RemoteError {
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
            "loss_not_acknowledged" => Some(BookError::LossNotAcknowledged),
            "wrong_passphrase" => Some(BookError::WrongPassphrase),
            "locked" => Some(BookError::Locked),
            "book_busy" => Some(BookError::BookBusy),
            "conflict" => Some(BookError::Conflict),
            "person_in_use" => Some(BookError::PersonInUse),
            "secret_field_not_filterable" => Some(BookError::SecretFieldNotFilterable),
            "invalid_constraint" => Some(BookError::InvalidConstraint(ConstraintKind::Validation)),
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
            | "book_status"
            | "list_people"
            | "list_accounts"
            | "needs_review"
            | "footer"
            | "parse_money_input"
            | "search_book"
            | "reveal_secret"
            | "list_currencies"
            | "list_quotes"
            | "list_investments"
            | "list_account_subtypes"
            | "list_retirement_and_education"
            | "list_benefits_records"
            | "list_loans"
            | "list_properties"
            | "live_net_worth"
            | "list_snapshots"
            | "snapshot_on"
            | "property_footer"
            | "today"
            | "list_policies"
            | "list_vehicles"
            | "list_cards"
            | "list_cash_accounts"
            | "get_budget_view"
            | "list_services"
            | "contributions_overview"
            | "list_tax_years"
            | "get_tax_year"
            | "list_pinned_links"
            | "list_loyalty_programs"
            | "list_loyalty_activities"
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
    )
}

/// HTTPS client for `caishen host`.
///
/// Links `caishen-core` with `default-features = false` (no `engine`, no `mongreldb-core`,
/// no `mongreldb-query`). Enforces `https://` only, zero redirects, pinned user-accepted
/// certificate with no system-root fallback, bearer-token authentication, and schema-version
/// edit gating.
#[derive(Clone)]
pub struct Client {
    base_url: String,
    token: SecretString,
    http: reqwest::Client,
    client_schema_version: i64,
    schema_mismatch: Option<SchemaMismatchInfo>,
    cached_status: HostStatus,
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
    /// Rejects non-`https://` URLs, disables HTTP redirects, trusts ONLY `trusted`, and never
    /// accepts or transmits the book passphrase. A schema-version mismatch still connects,
    /// records [`SchemaMismatchInfo`], and refuses every edit.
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
        let base_url = validate_https_url(url)?;
        if token.is_empty() {
            return Err(RemoteError::Unauthorized);
        }
        let reqwest_cert = trusted.to_reqwest_cert()?;
        let http = reqwest::Client::builder()
            .tls_built_in_root_certs(false)
            .add_root_certificate(reqwest_cert)
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(60))
            .build()
            .map_err(|_| RemoteError::UntrustedCertificate)?;

        let status = fetch_status(&http, &base_url, &token, client_schema_version)?;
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
            base_url,
            token,
            http,
            client_schema_version,
            schema_mismatch,
            cached_status: status,
        })
    }

    pub fn url(&self) -> &str {
        &self.base_url
    }

    pub fn schema_mismatch(&self) -> Option<SchemaMismatchInfo> {
        self.schema_mismatch
    }

    pub fn cached_status(&self) -> &HostStatus {
        &self.cached_status
    }

    /// Fetches fresh status from `GET /api/v1/status` on the connected host.
    pub fn status(&self) -> Result<HostStatus> {
        fetch_status(
            &self.http,
            &self.base_url,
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

    /// Sends a [`SaveBalance`] command to `caishen host`. The client never computes or transmits
    /// snapshot rows.
    pub fn save_balance(&self, cmd: SaveBalance) -> Result<SaveOutcome> {
        self.require_matching_schema()?;
        let endpoint = format!("{}/api/v1/commands/save_balance", self.base_url);
        let http = self.http.clone();
        let auth = format!("Bearer {}", self.token.expose_secret());
        let schema_ver = self.client_schema_version.to_string();

        run_io(async move {
            let resp = http
                .post(&endpoint)
                .header(reqwest::header::AUTHORIZATION, auth)
                .header(HEADER_SCHEMA_VERSION, schema_ver)
                .json(&cmd)
                .send()
                .await
                .map_err(|e| classify_reqwest_error(&e))?;
            let status = resp.status();
            let bytes = resp.bytes().await.map_err(|e| classify_reqwest_error(&e))?;
            if !status.is_success() {
                return Err(parse_error_response(status, &bytes));
            }
            serde_json::from_slice(&bytes)
                .map_err(|e| RemoteError::Transport(format!("invalid save_balance response: {e}")))
        })
    }

    /// Asks the host to write an encrypted backup into its configured server backup directory.
    /// Takes no path parameter.
    pub fn request_backup(&self) -> Result<()> {
        self.require_matching_schema()?;
        let endpoint = format!("{}/api/v1/commands/backup", self.base_url);
        let http = self.http.clone();
        let auth = format!("Bearer {}", self.token.expose_secret());
        let schema_ver = self.client_schema_version.to_string();

        run_io(async move {
            let resp = http
                .post(&endpoint)
                .header(reqwest::header::AUTHORIZATION, auth)
                .header(HEADER_SCHEMA_VERSION, schema_ver)
                .send()
                .await
                .map_err(|e| classify_reqwest_error(&e))?;
            let status = resp.status();
            let bytes = resp.bytes().await.map_err(|e| classify_reqwest_error(&e))?;
            if !status.is_success() {
                return Err(parse_error_response(status, &bytes));
            }
            Ok(())
        })
    }

    /// Calls an authenticated host RPC method at `POST /api/v1/rpc/{method}`.
    pub fn rpc<T: DeserializeOwned>(&self, method: &str, params: Value) -> Result<T> {
        if is_mutating_rpc(method) {
            self.require_matching_schema()?;
        }
        let endpoint = format!("{}/api/v1/rpc/{method}", self.base_url);
        let http = self.http.clone();
        let auth = format!("Bearer {}", self.token.expose_secret());
        let schema_ver = self.client_schema_version.to_string();

        let bytes = run_io(async move {
            let mut req = http
                .post(&endpoint)
                .header(reqwest::header::AUTHORIZATION, auth)
                .header(HEADER_SCHEMA_VERSION, schema_ver);
            if !params.is_null() {
                req = req.json(&params);
            }
            let resp = req
                .send()
                .await
                .map_err(|e| classify_reqwest_error(&e))?;
            let status = resp.status();
            let bytes = resp.bytes().await.map_err(|e| classify_reqwest_error(&e))?;
            if !status.is_success() {
                return Err(parse_error_response(status, &bytes));
            }
            Ok(bytes.to_vec())
        })?;

        if bytes.is_empty() {
            return serde_json::from_value(Value::Null)
                .map_err(|e| RemoteError::Transport(format!("empty RPC response: {e}")));
        }
        serde_json::from_slice(&bytes)
            .map_err(|e| RemoteError::Transport(format!("invalid RPC response: {e}")))
    }
}

fn fetch_status(
    http: &reqwest::Client,
    base_url: &str,
    token: &SecretString,
    client_schema_version: i64,
) -> Result<HostStatus> {
    let endpoint = format!("{base_url}/api/v1/status");
    let http = http.clone();
    let auth = format!("Bearer {}", token.expose_secret());
    let schema_ver = client_schema_version.to_string();

    run_io(async move {
        let resp = http
            .get(&endpoint)
            .header(reqwest::header::AUTHORIZATION, auth)
            .header(HEADER_SCHEMA_VERSION, schema_ver)
            .send()
            .await
            .map_err(|e| classify_reqwest_error(&e))?;
        let status = resp.status();
        let bytes = resp.bytes().await.map_err(|e| classify_reqwest_error(&e))?;
        if !status.is_success() {
            return Err(parse_error_response(status, &bytes));
        }
        serde_json::from_slice(&bytes)
            .map_err(|e| RemoteError::Transport(format!("invalid status response: {e}")))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secret_redaction_and_url_scheme_validation() {
        let token = SecretString::new("qa-verify-bearer-token");
        assert_eq!(format!("{token:?}"), "SecretString([REDACTED])");

        let cert = Certificate::from_pem("invalid-pem");
        assert_eq!(
            Client::connect("http://127.0.0.1:8443", token.clone(), &cert).err(),
            Some(RemoteError::InsecureScheme)
        );
        assert_eq!(
            Client::connect("https://127.0.0.1:8443", SecretString::new("   "), &cert).err(),
            Some(RemoteError::Unauthorized)
        );
        assert_eq!(
            Client::connect("https://127.0.0.1:8443", token, &cert).err(),
            Some(RemoteError::UntrustedCertificate)
        );
    }
}
