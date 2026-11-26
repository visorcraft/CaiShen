use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use caishen_remote::SecretString;
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

/// Connection credential bundle stored in the mobile OS keychain (Android Keystore / iOS Keychain).
///
/// Stores ONLY the connection endpoint, bearer token, and accepted TLS certificate PEM — NEVER
/// the book passphrase.
#[derive(Debug, Clone)]
pub struct KeychainEntry {
    pub url: String,
    pub token: SecretString,
    pub trusted_cert_pem: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KeychainError {
    /// Reading the token back requires an explicit OS unlock prompt (`SPEC.md` §5, `PLAN.md` Task 12).
    OsUnlockRequired,
    Io(String),
}

/// Platform-abstracted OS-unlock-gated keychain backend.
///
/// On Android (Keystore with `setUserAuthenticationRequired(true)`) and iOS (Keychain with
/// `kSecAccessControlUserPresence`), retrieving the stored bearer token strictly requires an
/// explicit operating-system authentication prompt. Silent resume MUST NEVER unlock.
pub trait KeychainBackend: Send + Sync {
    fn store(&self, entry: &KeychainEntry) -> Result<(), KeychainError>;
    fn load(&self, os_unlock_confirmed: bool) -> Result<Option<KeychainEntry>, KeychainError>;
    fn has_entry(&self) -> bool;
    fn clear(&self) -> Result<(), KeychainError>;
}

#[derive(Serialize, Deserialize)]
struct StoredPayload {
    url: String,
    token: String,
    trusted_cert_pem: String,
}

/// File-backed OS-unlock-gated keychain adapter storing credentials inside app-private storage
/// (`0600` on Unix) and enforcing the `os_unlock_confirmed` gate before any read.
pub struct FileKeychainBackend {
    path: PathBuf,
    lock: Mutex<()>,
}

impl FileKeychainBackend {
    pub fn new(path: PathBuf) -> Self {
        Self {
            path,
            lock: Mutex::new(()),
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl KeychainBackend for FileKeychainBackend {
    fn store(&self, entry: &KeychainEntry) -> Result<(), KeychainError> {
        let _guard = self.lock.lock().expect("keychain lock poisoned");
        if let Some(parent) = self.path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent).map_err(|e| KeychainError::Io(e.to_string()))?;
            }
        }
        let payload = StoredPayload {
            url: entry.url.clone(),
            token: entry.token.expose_secret().to_string(),
            trusted_cert_pem: entry.trusted_cert_pem.clone(),
        };
        let bytes = Zeroizing::new(
            serde_json::to_vec(&payload).map_err(|e| KeychainError::Io(e.to_string()))?,
        );
        fs::write(&self.path, bytes.as_slice()).map_err(|e| KeychainError::Io(e.to_string()))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&self.path, fs::Permissions::from_mode(0o600));
        }
        Ok(())
    }

    fn load(&self, os_unlock_confirmed: bool) -> Result<Option<KeychainEntry>, KeychainError> {
        // Strict OS-unlock gate: a silent resume is NEVER an unlock (`SPEC.md` §5).
        if !os_unlock_confirmed {
            return Err(KeychainError::OsUnlockRequired);
        }
        let _guard = self.lock.lock().expect("keychain lock poisoned");
        if !self.path.exists() {
            return Ok(None);
        }
        let raw = Zeroizing::new(
            fs::read_to_string(&self.path).map_err(|e| KeychainError::Io(e.to_string()))?,
        );
        let parsed: StoredPayload =
            serde_json::from_str(&raw).map_err(|e| KeychainError::Io(e.to_string()))?;
        Ok(Some(KeychainEntry {
            url: parsed.url,
            token: SecretString::new(parsed.token),
            trusted_cert_pem: parsed.trusted_cert_pem,
        }))
    }

    fn has_entry(&self) -> bool {
        let _guard = self.lock.lock().expect("keychain lock poisoned");
        self.path.exists()
    }

    fn clear(&self) -> Result<(), KeychainError> {
        let _guard = self.lock.lock().expect("keychain lock poisoned");
        if self.path.exists() {
            // Overwrite with zeros before unlinking.
            if let Ok(meta) = fs::metadata(&self.path) {
                let zeros = vec![0u8; meta.len() as usize];
                let _ = fs::write(&self.path, &zeros);
            }
            fs::remove_file(&self.path).map_err(|e| KeychainError::Io(e.to_string()))?;
        }
        Ok(())
    }
}

/// In-memory OS-unlock-gated keychain backend for isolated unit tests.
#[derive(Default)]
pub struct MemoryKeychainBackend {
    entry: Mutex<Option<KeychainEntry>>,
}

impl KeychainBackend for MemoryKeychainBackend {
    fn store(&self, entry: &KeychainEntry) -> Result<(), KeychainError> {
        *self.entry.lock().expect("keychain lock poisoned") = Some(entry.clone());
        Ok(())
    }

    fn load(&self, os_unlock_confirmed: bool) -> Result<Option<KeychainEntry>, KeychainError> {
        if !os_unlock_confirmed {
            return Err(KeychainError::OsUnlockRequired);
        }
        Ok(self.entry.lock().expect("keychain lock poisoned").clone())
    }

    fn has_entry(&self) -> bool {
        self.entry.lock().expect("keychain lock poisoned").is_some()
    }

    fn clear(&self) -> Result<(), KeychainError> {
        *self.entry.lock().expect("keychain lock poisoned") = None;
        Ok(())
    }
}
