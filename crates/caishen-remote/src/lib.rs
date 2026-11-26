use std::error::Error;
use std::fmt;

use caishen_core::{BookError, SaveBalance, SaveOutcome};
use serde::{Deserialize, Serialize};

/// Connection bearer token wrapper that redacts its value in `Debug` output.
#[derive(Clone, PartialEq, Eq)]
pub struct SecretString(String);

impl SecretString {
    pub fn new(value: impl Into<String>) -> Self {
        Self(value.into())
    }

    pub fn expose_secret(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for SecretString {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SecretString([REDACTED])")
    }
}

/// User-accepted TLS certificate (DER or PEM bytes) pinned by the remote client.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Certificate(pub Vec<u8>);

/// Side that must upgrade when client and server schema versions diverge.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UpgradeSide {
    Client,
    Server,
}

/// Structured errors returned by [`Client`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum RemoteError {
    NotImplemented,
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
            RemoteError::NotImplemented => write!(f, "remote client is not implemented yet"),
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

/// HTTPS client for `caishen host` (Task 6 stub; transport implemented in Task 12).
///
/// Links `caishen-core` without its `engine` feature and links neither `mongreldb-core` nor
/// `mongreldb-query`.
#[derive(Debug)]
pub struct Client {
    _private: (),
}

impl Client {
    /// Connects to a `caishen host` HTTPS endpoint using a bearer token and accepted certificate.
    pub fn connect(_url: &str, _token: SecretString, _trusted: &Certificate) -> Result<Self> {
        Err(RemoteError::NotImplemented)
    }

    /// Sends a [`SaveBalance`] command to the host.
    pub fn save_balance(&self, _cmd: SaveBalance) -> Result<SaveOutcome> {
        Err(RemoteError::NotImplemented)
    }

    /// Asks the host to write an encrypted backup to its configured server directory.
    pub fn request_backup(&self) -> Result<()> {
        Err(RemoteError::NotImplemented)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use caishen_core::{BalanceEdit, Date, Uuid};

    #[test]
    fn stub_connect_and_secret_redaction() {
        let token = SecretString::new("qa-verify-bearer-token");
        assert_eq!(format!("{token:?}"), "SecretString([REDACTED])");

        let cert = Certificate(vec![1, 2, 3]);
        assert_eq!(
            Client::connect("https://host.invalid", token, &cert).err(),
            Some(RemoteError::NotImplemented)
        );

        let stub = Client { _private: () };
        let cmd = SaveBalance {
            account_id: 1,
            expected_version: 1,
            idempotency_key: Uuid::new_v4(),
            edit: BalanceEdit::Set {
                amount: Some(10_000),
                as_of: Date::from_ymd(2026, 3, 15),
            },
        };
        assert_eq!(stub.save_balance(cmd), Err(RemoteError::NotImplemented));
        assert_eq!(stub.request_backup(), Err(RemoteError::NotImplemented));
    }
}
