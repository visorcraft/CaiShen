// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

//! Opt-in OS secure keyring storage for desktop CaiShen credentials (local book passphrases
//! and hosted server bearer tokens).
//!
//! Secrets are stored exclusively in the host OS keyring (Linux Secret Service / KDE Wallet /
//! GNOME Keyring, macOS Keychain, or Windows Credential Manager) under SHA-256-hashed account
//! identifiers. Secrets are NEVER written to `settings.json`, `localStorage`, or logs, and are
//! never returned to the WebView frontend.

use std::collections::HashMap;
use std::fmt;
use std::sync::Mutex;

use caishen_remote::settings::normalize_hosted_url;
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

pub const KEYRING_SERVICE: &str = "org.visorcraft.caishen";
const AVAILABILITY_PROBE_KEY: &str = "probe:availability";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DesktopCredentialKind {
    LocalBook,
    HostedServer,
}

impl DesktopCredentialKind {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim() {
            "local" | "embedded" => Some(Self::LocalBook),
            "hosted" => Some(Self::HostedServer),
            _ => None,
        }
    }

    fn prefix(self) -> &'static str {
        match self {
            Self::LocalBook => "local",
            Self::HostedServer => "hosted",
        }
    }
}

/// Computes a non-secret, deterministic OS keyring account key for a local book path or
/// hosted HTTPS endpoint URL.
pub fn credential_account_key(kind: DesktopCredentialKind, target: &str) -> Option<String> {
    let normalized = match kind {
        DesktopCredentialKind::LocalBook => {
            let trimmed = target.trim();
            if trimmed.is_empty() || trimmed.chars().any(char::is_control) {
                return None;
            }
            trimmed.to_string()
        }
        DesktopCredentialKind::HostedServer => normalize_hosted_url(target)?,
    };
    let mut hasher = Sha256::new();
    hasher.update(b"caishen-desktop-cred-v1:");
    hasher.update(kind.prefix().as_bytes());
    hasher.update(b":");
    hasher.update(normalized.as_bytes());
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(digest.len() * 2);
    for byte in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{byte:02x}");
    }
    Some(format!("{}:{hex}", kind.prefix()))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KeyringError {
    Unavailable(String),
    Backend(String),
}

impl fmt::Display for KeyringError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unavailable(msg) | Self::Backend(msg) => f.write_str(msg),
        }
    }
}

pub trait DesktopKeyringBackend: Send + Sync {
    fn is_available(&self) -> bool;
    fn store(&self, account_key: &str, secret: &str) -> Result<(), KeyringError>;
    fn load(&self, account_key: &str) -> Result<Option<Zeroizing<String>>, KeyringError>;
    fn delete(&self, account_key: &str) -> Result<(), KeyringError>;
}

/// Production desktop OS keyring backed by `keyring` (Linux Secret Service via pure-Rust crypto,
/// macOS Keychain, Windows Credential Manager).
#[derive(Default)]
pub struct OsDesktopKeyring {
    op_lock: Mutex<()>,
}

impl OsDesktopKeyring {
    pub fn new() -> Self {
        Self::default()
    }
}

impl DesktopKeyringBackend for OsDesktopKeyring {
    fn is_available(&self) -> bool {
        let _guard = self.op_lock.lock().unwrap_or_else(|e| e.into_inner());
        match keyring::Entry::new(KEYRING_SERVICE, AVAILABILITY_PROBE_KEY) {
            Ok(entry) => matches!(
                entry.get_password(),
                Ok(_) | Err(keyring::Error::NoEntry)
            ),
            Err(_) => false,
        }
    }

    fn store(&self, account_key: &str, secret: &str) -> Result<(), KeyringError> {
        let _guard = self.op_lock.lock().unwrap_or_else(|e| e.into_inner());
        let entry = keyring::Entry::new(KEYRING_SERVICE, account_key)
            .map_err(|e| KeyringError::Unavailable(e.to_string()))?;
        entry
            .set_password(secret)
            .map_err(|e| KeyringError::Backend(e.to_string()))
    }

    fn load(&self, account_key: &str) -> Result<Option<Zeroizing<String>>, KeyringError> {
        let _guard = self.op_lock.lock().unwrap_or_else(|e| e.into_inner());
        let entry = keyring::Entry::new(KEYRING_SERVICE, account_key)
            .map_err(|e| KeyringError::Unavailable(e.to_string()))?;
        match entry.get_password() {
            Ok(secret) => Ok(Some(Zeroizing::new(secret))),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(keyring::Error::NoStorageAccess(e)) => Err(KeyringError::Unavailable(e.to_string())),
            Err(e) => Err(KeyringError::Backend(e.to_string())),
        }
    }

    fn delete(&self, account_key: &str) -> Result<(), KeyringError> {
        let _guard = self.op_lock.lock().unwrap_or_else(|e| e.into_inner());
        let entry = keyring::Entry::new(KEYRING_SERVICE, account_key)
            .map_err(|e| KeyringError::Unavailable(e.to_string()))?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(keyring::Error::NoStorageAccess(e)) => Err(KeyringError::Unavailable(e.to_string())),
            Err(e) => Err(KeyringError::Backend(e.to_string())),
        }
    }
}

/// Deterministic in-memory keyring for automated desktop tests (zero OS keyring side effects).
pub struct MemoryDesktopKeyring {
    available: bool,
    entries: Mutex<HashMap<String, Zeroizing<String>>>,
}

impl Default for MemoryDesktopKeyring {
    fn default() -> Self {
        Self::new(true)
    }
}

impl MemoryDesktopKeyring {
    pub fn new(available: bool) -> Self {
        Self {
            available,
            entries: Mutex::new(HashMap::new()),
        }
    }
}

impl DesktopKeyringBackend for MemoryDesktopKeyring {
    fn is_available(&self) -> bool {
        self.available
    }

    fn store(&self, account_key: &str, secret: &str) -> Result<(), KeyringError> {
        if !self.available {
            return Err(KeyringError::Unavailable("keyring unavailable".to_string()));
        }
        let mut guard = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        guard.insert(account_key.to_string(), Zeroizing::new(secret.to_string()));
        Ok(())
    }

    fn load(&self, account_key: &str) -> Result<Option<Zeroizing<String>>, KeyringError> {
        if !self.available {
            return Err(KeyringError::Unavailable("keyring unavailable".to_string()));
        }
        let guard = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        Ok(guard.get(account_key).cloned())
    }

    fn delete(&self, account_key: &str) -> Result<(), KeyringError> {
        if !self.available {
            return Err(KeyringError::Unavailable("keyring unavailable".to_string()));
        }
        let mut guard = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        guard.remove(account_key);
        Ok(())
    }
}
