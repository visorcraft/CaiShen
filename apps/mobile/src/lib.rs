pub mod keychain;
pub mod platform;
pub mod settings;

use std::collections::HashMap;
use std::fmt;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use caishen_core::{
    about_info, license_text, passphrase_accepted, AgendaView, PassphraseReject, Session,
};
pub use caishen_remote::gateway::McpInfoDto;
use caishen_remote::gateway::{
    self, build_mcp_info, map_remote_error, AgendaNotificationSync, RemoteIpcError,
};
use caishen_remote::{
    validate_external_url as validate_external_url_shared, AgendaNotificationStore, Certificate,
    Client, RemoteError, SchemaMismatchInfo, SecretString, TlsTrust,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_opener::OpenerExt;
use zeroize::{Zeroize, Zeroizing};

use crate::keychain::{platform_keychain, KeychainBackend, KeychainEntry, KeychainError};
use crate::platform::{
    enforce_screen_privacy, install_native_lifecycle_hooks, is_activity_in_foreground,
    MobileClipboardBackend, MobileNotificationDispatcher, PlatformMobileClipboard,
    PlatformMobileNotifier, FORCE_LOCK_EVENT,
};
use crate::settings::{load_settings, save_settings_atomic, DeviceSettings};

/// Connection parameters gathered by the mobile URL-and-token onboarding screen.
#[derive(Debug, Clone)]
pub struct MobileEndpointConfig {
    pub endpoint_url: String,
    pub bearer_token: SecretString,
    pub trusted_certificate: Certificate,
    pub trust_public_roots: bool,
}

/// Connects a phone session to a remote `caishen host` endpoint.
///
/// Phone builds never embed the database engine and cannot create or open local books.
pub fn connect_remote_endpoint(config: MobileEndpointConfig) -> Result<Client, RemoteError> {
    Client::connect_with_trust(
        &config.endpoint_url,
        config.bearer_token,
        TlsTrust::from_certificate(&config.trusted_certificate, config.trust_public_roots),
    )
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConnectHostedReq {
    pub url: String,
    pub token: String,
    #[serde(default)]
    pub trusted_cert_pem: String,
    #[serde(default)]
    pub trust_public_roots: bool,
    #[serde(default)]
    pub save_to_keychain: Option<bool>,
}

impl Drop for ConnectHostedReq {
    fn drop(&mut self) {
        self.token.zeroize();
    }
}

impl fmt::Debug for ConnectHostedReq {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ConnectHostedReq")
            .field("url", &self.url)
            .field("token", &"[REDACTED]")
            .field("trusted_cert_pem_len", &self.trusted_cert_pem.len())
            .field("trust_public_roots", &self.trust_public_roots)
            .field("save_to_keychain", &self.save_to_keychain)
            .finish()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HostedBackupResultDto {
    pub backup_completed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BookStatusDto {
    pub unlocked: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub time_zone: Option<String>,
    pub idle_minutes: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fresh_days: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub aging_days: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub include_entities: Option<bool>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sidebar_layout: Vec<String>,
    pub reporting_currency: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reporting_scale: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub today: Option<String>,
    pub mode: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub schema_mismatch: Option<SchemaMismatchInfo>,
    pub disconnected: bool,
    pub is_mobile: bool,
    pub keychain_has_token: bool,
}

#[derive(Default)]
struct MobileState {
    remote: Option<Client>,
    host_url: Option<String>,
    disconnected: bool,
    session_gen: u64,
    keychain_seq: u64,
    applied_keychain_seq: u64,
    pending_keychain_clear: Option<u64>,
}

struct MobileServiceInner {
    state: Mutex<MobileState>,
    keychain_write_lock: Mutex<()>,
    os_auth_in_progress: AtomicUsize,
    agenda_notifications: Mutex<AgendaNotificationStore>,
    settings_lock: Mutex<()>,
    settings_path: PathBuf,
    keychain: Arc<dyn KeychainBackend>,
    clipboard: Arc<dyn MobileClipboardBackend>,
    notifier: Arc<dyn MobileNotificationDispatcher>,
}

struct OsAuthPromptGuard<'a>(&'a AtomicUsize);

impl<'a> OsAuthPromptGuard<'a> {
    fn enter(counter: &'a AtomicUsize) -> Self {
        counter.fetch_add(1, Ordering::SeqCst);
        Self(counter)
    }
}

impl Drop for OsAuthPromptGuard<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

/// Mobile Tauri 2 service backing all hosted phone IPC commands.
///
/// Never embeds `mongreldb-core`/`mongreldb-query`, never opens or creates a local book,
/// never stores a second writable copy, and never holds its state mutex across blocking network I/O.
#[derive(Clone)]
pub struct MobileService {
    inner: Arc<MobileServiceInner>,
}

impl MobileService {
    pub fn new(settings_path: PathBuf, keychain: Arc<dyn KeychainBackend>) -> Self {
        Self::new_with_backends(
            settings_path,
            keychain,
            Arc::new(PlatformMobileClipboard),
            Arc::new(PlatformMobileNotifier),
        )
    }

    pub fn new_with_backends(
        settings_path: PathBuf,
        keychain: Arc<dyn KeychainBackend>,
        clipboard: Arc<dyn MobileClipboardBackend>,
        notifier: Arc<dyn MobileNotificationDispatcher>,
    ) -> Self {
        let agenda_notifications = AgendaNotificationStore::load_for_settings_path(&settings_path);
        Self {
            inner: Arc::new(MobileServiceInner {
                state: Mutex::new(MobileState::default()),
                keychain_write_lock: Mutex::new(()),
                os_auth_in_progress: AtomicUsize::new(0),
                agenda_notifications: Mutex::new(agenda_notifications),
                settings_lock: Mutex::new(()),
                settings_path,
                keychain,
                clipboard,
                notifier,
            }),
        }
    }

    pub fn get_device_settings(&self) -> Result<DeviceSettings, RemoteIpcError> {
        let _guard = self
            .inner
            .settings_lock
            .lock()
            .expect("mobile settings lock poisoned");
        load_settings(&self.inner.settings_path)
            .map_err(|detail| RemoteIpcError::with_details("internal", json!({ "detail": detail })))
    }

    pub fn save_device_settings(&self, mut settings: DeviceSettings) -> Result<(), RemoteIpcError> {
        settings.normalize_recent_books();
        settings.validate().map_err(|detail| {
            RemoteIpcError::with_details("invalid_constraint", json!({ "detail": detail }))
        })?;
        let _guard = self
            .inner
            .settings_lock
            .lock()
            .expect("mobile settings lock poisoned");
        save_settings_atomic(&self.inner.settings_path, &settings)
            .map_err(|detail| RemoteIpcError::with_details("internal", json!({ "detail": detail })))
    }

    pub fn book_status(&self) -> Result<BookStatusDto, RemoteIpcError> {
        let mut status = {
            let guard = self.inner.state.lock().expect("mobile state lock poisoned");
            Self::build_status(&guard, false)
        };
        status.keychain_has_token = self.inner.keychain.has_entry();
        Ok(status)
    }

    pub fn get_license_text(&self) -> String {
        license_text().to_string()
    }

    pub fn get_mcp_info(&self) -> McpInfoDto {
        let guard = self.inner.state.lock().expect("mobile state lock poisoned");
        let hosted_url = guard
            .remote
            .as_ref()
            .map(|c| c.url().to_string())
            .or_else(|| guard.host_url.clone());
        build_mcp_info(None, hosted_url)
    }

    fn build_status(guard: &MobileState, keychain_has_token: bool) -> BookStatusDto {
        let Some(ref client) = guard.remote else {
            return BookStatusDto {
                unlocked: false,
                path: None,
                time_zone: None,
                idle_minutes: 5,
                fresh_days: None,
                aging_days: None,
                include_entities: None,
                sidebar_layout: Vec::new(),
                reporting_currency: "USD".to_string(),
                reporting_scale: Some(2),
                today: None,
                mode: "hosted".to_string(),
                host_url: guard.host_url.clone(),
                schema_mismatch: None,
                disconnected: guard.disconnected,
                is_mobile: true,
                keychain_has_token,
            };
        };

        let cached = client.cached_status();
        BookStatusDto {
            unlocked: !guard.disconnected,
            path: None,
            time_zone: Some(cached.book_status.time_zone.clone()),
            idle_minutes: cached.book_status.idle_minutes,
            fresh_days: Some(cached.book_status.fresh_days),
            aging_days: Some(cached.book_status.aging_days),
            include_entities: Some(cached.book_status.include_entities),
            sidebar_layout: cached.book_status.sidebar_layout.clone(),
            reporting_currency: cached.book_status.reporting_currency.clone(),
            reporting_scale: Some(cached.book_status.reporting_scale),
            today: cached.today.clone(),
            mode: "hosted".to_string(),
            host_url: Some(client.url().to_string()),
            schema_mismatch: client.schema_mismatch(),
            disconnected: guard.disconnected,
            is_mobile: true,
            keychain_has_token,
        }
    }

    fn snapshot_client(&self) -> Result<(Client, u64), RemoteIpcError> {
        let guard = self.inner.state.lock().expect("mobile state lock poisoned");
        let Some(ref client) = guard.remote else {
            if guard.disconnected {
                return Err(RemoteIpcError::new("disconnected"));
            }
            return Err(RemoteIpcError::new("locked"));
        };
        Ok((client.clone(), guard.session_gen))
    }

    fn mark_disconnected_if_gen(&self, started_gen: u64) -> bool {
        let mut guard = self.inner.state.lock().expect("mobile state lock poisoned");
        if guard.session_gen == started_gen {
            guard.session_gen = guard.session_gen.wrapping_add(1);
            guard.remote = None;
            guard.disconnected = true;
            return true;
        }
        false
    }

    fn commit_connect_result(
        &self,
        started_gen: u64,
        fallback_url: String,
        res: Result<Client, RemoteError>,
    ) -> Result<BookStatusDto, RemoteIpcError> {
        let keychain_has_token = res.is_ok() && self.inner.keychain.has_entry();
        let mut guard = self.inner.state.lock().expect("mobile state lock poisoned");
        if guard.session_gen != started_gen {
            return Err(RemoteIpcError::new("locked"));
        }
        match res {
            Ok(client) => {
                guard.session_gen = guard.session_gen.wrapping_add(1);
                guard.host_url = Some(client.url().to_string());
                guard.remote = Some(client);
                guard.disconnected = false;
                Ok(Self::build_status(&guard, keychain_has_token))
            }
            Err(RemoteError::Disconnected) => {
                guard.session_gen = guard.session_gen.wrapping_add(1);
                guard.remote = None;
                guard.host_url = Some(fallback_url);
                guard.disconnected = true;
                Err(RemoteIpcError::new("disconnected"))
            }
            Err(err) => {
                guard.remote = None;
                guard.disconnected = false;
                Err(map_remote_error(err))
            }
        }
    }

    /// Connects to a hosted `caishen host` endpoint using a bearer token and the selected TLS trust.
    /// Stores the token in the OS-unlock-gated keychain when `save_to_keychain` is not `false`.
    pub fn connect_hosted(&self, mut req: ConnectHostedReq) -> Result<BookStatusDto, RemoteIpcError> {
        // Hold the OS-overlay guard across the handshake + keychain write so transient Android
        // system dialogs (such as Autofill Save sheets triggered by form submission) do not
        // falsely abort an in-flight connect while the Activity remains in the foreground.
        let _overlay_guard = OsAuthPromptGuard::enter(&self.inner.os_auth_in_progress);
        let started_gen = {
            let mut guard = self.inner.state.lock().expect("mobile state lock poisoned");
            // A newer connection supersedes an enrollment waiting on the OS keychain.
            guard.session_gen = guard.session_gen.wrapping_add(1);
            guard.session_gen
        };
        let token = SecretString::new(std::mem::take(&mut req.token));
        let cert = Certificate::from_pem(&req.trusted_cert_pem);
        let res = Client::connect_with_trust(
            &req.url,
            token.clone(),
            TlsTrust::from_certificate(&cert, req.trust_public_roots),
        );
        if !is_activity_in_foreground() {
            self.lock_book();
            return Err(RemoteIpcError::new("locked"));
        }
        if let (Ok(client), true) = (&res, req.save_to_keychain.unwrap_or(true)) {
            self.store_keychain_entry(
                started_gen,
                &KeychainEntry {
                    url: client.url().to_string(),
                    token,
                    trusted_cert_pem: std::mem::take(&mut req.trusted_cert_pem),
                    trust_public_roots: req.trust_public_roots,
                },
            )?;
        }
        if !is_activity_in_foreground() {
            self.lock_book();
            return Err(RemoteIpcError::new("locked"));
        }
        self.commit_connect_result(started_gen, req.url.trim().to_string(), res)
    }

    fn store_keychain_entry(
        &self,
        started_gen: u64,
        entry: &KeychainEntry,
    ) -> Result<(), RemoteIpcError> {
        if self
            .inner
            .state
            .lock()
            .expect("mobile state lock poisoned")
            .session_gen
            != started_gen
        {
            return Err(RemoteIpcError::new("locked"));
        }
        let _write = self
            .inner
            .keychain_write_lock
            .lock()
            .expect("mobile keychain write lock poisoned");
        let seq = {
            let mut guard = self.inner.state.lock().expect("mobile state lock poisoned");
            if guard.session_gen != started_gen {
                return Err(RemoteIpcError::new("locked"));
            }
            guard.keychain_seq += 1;
            guard.keychain_seq
        };
        self.inner
            .keychain
            .store(entry)
            .map_err(map_keychain_error)?;
        let mut guard = self.inner.state.lock().expect("mobile state lock poisoned");
        guard.applied_keychain_seq = seq;
        if guard.session_gen != started_gen {
            return Err(RemoteIpcError::new("locked"));
        }
        Ok(())
    }

    /// Unlocks a saved mobile connection from the OS user-presence-gated keychain.
    ///
    /// Takes NO caller-supplied boolean: authentication is strictly enforced by the OS keychain
    /// backend (Android Keystore `setUserAuthenticationRequired(true)` / iOS Keychain
    /// `kSecAccessControlUserPresence`). A silent resume is NEVER an unlock (`SPEC.md` §5).
    pub fn unlock_from_keychain(&self) -> Result<BookStatusDto, RemoteIpcError> {
        let started_gen = {
            let guard = self.inner.state.lock().expect("mobile state lock poisoned");
            if guard
                .pending_keychain_clear
                .is_some_and(|seq| seq > guard.applied_keychain_seq)
            {
                return Err(RemoteIpcError::new("locked"));
            }
            guard.session_gen
        };
        let entry = {
            let _os_auth_guard = OsAuthPromptGuard::enter(&self.inner.os_auth_in_progress);
            match self.inner.keychain.load() {
                Ok(Some(e)) => e,
                Ok(None) => return Err(RemoteIpcError::new("unauthorized")),
                Err(err) => return Err(map_keychain_error(err)),
            }
        };

        let cert = Certificate::from_pem(&entry.trusted_cert_pem);
        let res = Client::connect_with_trust(
            &entry.url,
            entry.token,
            TlsTrust::from_certificate(&cert, entry.trust_public_roots),
        );
        if !is_activity_in_foreground() {
            self.lock_book();
            return Err(RemoteIpcError::new("locked"));
        }
        self.commit_connect_result(started_gen, entry.url, res)
    }

    fn reset_session(guard: &mut MobileState) {
        guard.session_gen = guard.session_gen.wrapping_add(1);
        guard.remote = None;
        guard.disconnected = false;
    }

    /// Wipes any saved keychain token and drops the active client session.
    pub fn clear_mobile_keychain_token(&self) -> Result<(), RemoteIpcError> {
        self.apply_keychain_clear(self.reserve_keychain_clear())
    }

    fn reserve_keychain_clear(&self) -> u64 {
        let mut guard = self.inner.state.lock().expect("mobile state lock poisoned");
        Self::reset_session(&mut guard);
        guard.host_url = None;
        guard.keychain_seq += 1;
        guard.pending_keychain_clear = Some(guard.keychain_seq);
        guard.keychain_seq
    }

    fn apply_keychain_clear(&self, clear_seq: u64) -> Result<(), RemoteIpcError> {
        let _write = self
            .inner
            .keychain_write_lock
            .lock()
            .expect("mobile keychain write lock poisoned");
        let should_clear = self
            .inner
            .state
            .lock()
            .expect("mobile state lock poisoned")
            .applied_keychain_seq
            < clear_seq;
        // A newer successful enrollment may have acquired the write lock first.
        let result = if should_clear {
            self.inner.keychain.clear().map_err(map_keychain_error)
        } else {
            Ok(())
        };
        let mut guard = self.inner.state.lock().expect("mobile state lock poisoned");
        if should_clear && result.is_ok() {
            guard.applied_keychain_seq = clear_seq;
        }
        if guard.pending_keychain_clear == Some(clear_seq) {
            guard.pending_keychain_clear = None;
        }
        result
    }

    /// Locks the phone session immediately without blocking behind in-flight network RPCs.
    ///
    /// Drops the in-memory `Client` + zeroized token and invalidates any in-flight RPCs via
    /// `session_gen`, while preserving persisted agenda notification deduplication history.
    pub fn lock_book(&self) {
        let mut guard = self.inner.state.lock().expect("mobile state lock poisoned");
        Self::reset_session(&mut guard);
    }

    /// Handles window focus loss on mobile.
    ///
    /// Always locks immediately when a session is unlocked. When the book is already locked and
    /// an OS biometric prompt or hosted connect flow is active while the Activity remains in the
    /// foreground (e.g., behind a system BiometricPrompt or Autofill Save sheet), focus loss does
    /// not bump `session_gen` and abort the in-flight operation.
    pub fn lock_book_on_focus_lost(&self) -> bool {
        let mut guard = self.inner.state.lock().expect("mobile state lock poisoned");
        if guard.remote.is_none()
            && self.inner.os_auth_in_progress.load(Ordering::SeqCst) > 0
            && is_activity_in_foreground()
        {
            return false;
        }
        Self::reset_session(&mut guard);
        true
    }

    /// Requests a server-side encrypted backup on `caishen host` (takes no path).
    pub fn hosted_request_backup(&self) -> Result<HostedBackupResultDto, RemoteIpcError> {
        let val = self.dispatch_hosted("hosted_request_backup", Value::Null)?;
        serde_json::from_value(val).map_err(|e| {
            RemoteIpcError::with_details("internal", json!({ "detail": e.to_string() }))
        })
    }

    /// Reveals and copies a secret to the mobile platform clipboard, reporting `copied` and
    /// `auto_clear_supported` honestly without ever faking `copied: true`.
    ///
    /// Captures `started_gen` before the reveal RPC and re-checks `session_gen == started_gen`
    /// right before writing to the OS clipboard so a concurrent `lock_book()` never lets an
    /// in-flight copy write plaintext after lock.
    pub fn copy_secret_to_clipboard(&self, req: Value) -> Result<Value, RemoteIpcError> {
        let (client, started_gen) = self.snapshot_client()?;
        let mut val = match gateway::dispatch(
            &client,
            &Session::new(),
            "reveal_secret",
            json!({ "req": req }),
        ) {
            Ok(v) => v,
            Err(err) => {
                if err.code == "disconnected" {
                    self.mark_disconnected_if_gen(started_gen);
                }
                return Err(err);
            }
        };
        let clear_after_seconds = {
            let _guard = self
                .inner
                .settings_lock
                .lock()
                .expect("mobile settings lock poisoned");
            load_settings(&self.inner.settings_path)
                .map(|s| s.clipboard_clear_seconds)
                .unwrap_or(crate::settings::DEFAULT_CLIPBOARD_CLEAR_SECONDS)
        };
        let secret = match val.get_mut("value") {
            Some(Value::String(raw)) => Zeroizing::new(std::mem::take(raw)),
            _ => {
                let still_same = self
                    .inner
                    .state
                    .lock()
                    .expect("mobile state lock poisoned")
                    .session_gen
                    == started_gen;
                if !still_same {
                    return Err(RemoteIpcError::new("locked"));
                }
                return Ok(json!({
                    "copied": false,
                    "auto_clear_supported": false,
                    "clear_after_seconds": clear_after_seconds,
                }));
            }
        };
        {
            let guard = self.inner.state.lock().expect("mobile state lock poisoned");
            if guard.session_gen != started_gen {
                return Err(RemoteIpcError::new("locked"));
            }
        }
        let outcome = self.inner.clipboard.copy_secret(&secret);
        Ok(json!({
            "copied": outcome.copied,
            "auto_clear_supported": outcome.auto_clear_supported,
            "clear_after_seconds": clear_after_seconds,
        }))
    }

    /// Fetches the derived `AgendaView` from the host and dispatches local mobile notifications
    /// honestly (never notifying on staleness and never faking `dispatched_count`).
    pub fn sync_agenda_notifications(
        &self,
        as_of: Option<String>,
        labels: Option<HashMap<String, String>>,
    ) -> Result<Value, RemoteIpcError> {
        let (client, started_gen) = self.snapshot_client()?;
        let book_scope = format!("hosted:{}", client.url());
        let view = match gateway::fetch_agenda_view(&client, as_of.as_deref()) {
            Ok(v) => v,
            Err(err) => {
                if err.code == "disconnected" {
                    self.mark_disconnected_if_gen(started_gen);
                }
                return Err(err);
            }
        };

        // Check session generation and release `state` lock BEFORE calling `notifier.send(...)`.
        {
            let guard = self.inner.state.lock().expect("mobile state lock poisoned");
            if guard.session_gen != started_gen {
                return Err(RemoteIpcError::new("locked"));
            }
        }

        let summary =
            self.dispatch_agenda_view(&view, &book_scope, started_gen, labels.as_ref());
        gateway::to_ipc_value(summary)
    }

    fn dispatch_agenda_view(
        &self,
        view: &AgendaView,
        book_scope: &str,
        started_gen: u64,
        labels: Option<&HashMap<String, String>>,
    ) -> AgendaNotificationSync {
        gateway::dispatch_agenda_notifications(
            view,
            book_scope,
            &self.inner.agenda_notifications,
            labels,
            || {
                self.inner
                    .state
                    .lock()
                    .expect("mobile state lock poisoned")
                    .session_gen
                    == started_gen
            },
            |key, title, body| self.inner.notifier.send(key, title, body),
        )
    }

    /// Dispatches any register/read/edit command through the connected remote client WITHOUT
    /// holding the `MobileService.state` mutex across blocking HTTP I/O (`H2`).
    pub fn dispatch_hosted(
        &self,
        command: &str,
        mut args: Value,
    ) -> Result<Value, RemoteIpcError> {
        if command == "get_about_info" {
            return gateway::to_ipc_value(about_info());
        }
        let (client, started_gen) = match self.snapshot_client() {
            Ok(pair) => pair,
            Err(err) => {
                gateway::zeroize_secret_json_fields(&mut args);
                return Err(err);
            }
        };
        let res = gateway::dispatch(&client, &Session::new(), command, args);

        match res {
            Ok(mut val) => {
                {
                    let guard = self.inner.state.lock().expect("mobile state lock poisoned");
                    if guard.session_gen != started_gen {
                        gateway::zeroize_secret_json_fields(&mut val);
                        return Err(RemoteIpcError::new("locked"));
                    }
                }
                Ok(val)
            }
            Err(err) => {
                if err.code == "disconnected" {
                    if !self.mark_disconnected_if_gen(started_gen) {
                        return Err(RemoteIpcError::new("locked"));
                    }
                } else {
                    let guard = self.inner.state.lock().expect("mobile state lock poisoned");
                    if guard.session_gen != started_gen {
                        return Err(RemoteIpcError::new("locked"));
                    }
                }
                Err(err)
            }
        }
    }

    pub fn has_active_client(&self) -> bool {
        self.inner
            .state
            .lock()
            .expect("mobile state lock poisoned")
            .remote
            .is_some()
    }
}

fn map_keychain_error(err: KeychainError) -> RemoteIpcError {
    match err {
        KeychainError::OsUnlockRequired => RemoteIpcError::new("keychain_unlock_required"),
        KeychainError::Unavailable(detail) => {
            RemoteIpcError::with_details("keychain_unavailable", json!({ "detail": detail }))
        }
        KeychainError::Io(detail) => {
            RemoteIpcError::with_details("internal", json!({ "detail": detail }))
        }
    }
}

fn validate_external_url(url: &str) -> Result<String, RemoteIpcError> {
    validate_external_url_shared(url).map_err(RemoteIpcError::new)
}

// ---- Tauri 2 Mobile Commands (all async + off main UI thread) ----

async fn run_blocking<T, F>(
    state: State<'_, MobileService>,
    f: F,
) -> Result<T, RemoteIpcError>
where
    T: Send + 'static,
    F: FnOnce(MobileService) -> Result<T, RemoteIpcError> + Send + 'static,
{
    let svc = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || f(svc))
        .await
        .map_err(|e| RemoteIpcError::with_details("internal", json!({ "detail": e.to_string() })))?
}

#[tauri::command(rename_all = "snake_case")]
async fn get_device_settings(
    state: State<'_, MobileService>,
) -> Result<DeviceSettings, RemoteIpcError> {
    run_blocking(state, |svc| svc.get_device_settings()).await
}

#[tauri::command(rename_all = "snake_case")]
async fn save_device_settings(
    state: State<'_, MobileService>,
    settings: DeviceSettings,
) -> Result<(), RemoteIpcError> {
    run_blocking(state, move |svc| svc.save_device_settings(settings)).await
}

#[tauri::command(rename_all = "snake_case")]
async fn validate_passphrase(first: String, second: String) -> Value {
    let first = Zeroizing::new(first);
    let second = Zeroizing::new(second);
    match passphrase_accepted(&first, &second) {
        Ok(()) => json!({ "ok": true }),
        Err(PassphraseReject::Empty) => json!({ "ok": false, "error": "empty" }),
        Err(PassphraseReject::TooShort) => json!({ "ok": false, "error": "too_short" }),
        Err(PassphraseReject::Mismatch) => json!({ "ok": false, "error": "mismatch" }),
    }
}

#[tauri::command(rename_all = "snake_case")]
async fn pick_book_directory(
    _mode: String,
    _current_path: Option<String>,
) -> Result<Option<String>, RemoteIpcError> {
    Ok(None)
}

#[tauri::command(rename_all = "snake_case")]
async fn create_book() -> Result<BookStatusDto, RemoteIpcError> {
    Err(RemoteIpcError::new("hosted_mode_unsupported"))
}

#[tauri::command(rename_all = "snake_case")]
async fn open_book() -> Result<BookStatusDto, RemoteIpcError> {
    Err(RemoteIpcError::new("hosted_mode_unsupported"))
}

#[tauri::command(rename_all = "snake_case")]
async fn backup_book() -> Result<Value, RemoteIpcError> {
    Err(RemoteIpcError::new("hosted_mode_unsupported"))
}

#[tauri::command(rename_all = "snake_case")]
async fn connect_hosted(
    window: WebviewWindow,
    state: State<'_, MobileService>,
    req: ConnectHostedReq,
) -> Result<BookStatusDto, RemoteIpcError> {
    // Keep screen privacy (`FLAG_SECURE` / content protection) enforced even while unlocked on mobile.
    enforce_screen_privacy(&window);
    run_blocking(state, move |svc| svc.connect_hosted(req)).await
}

#[tauri::command(rename_all = "snake_case")]
async fn unlock_from_keychain(
    window: WebviewWindow,
    state: State<'_, MobileService>,
) -> Result<BookStatusDto, RemoteIpcError> {
    enforce_screen_privacy(&window);
    run_blocking(state, |svc| svc.unlock_from_keychain()).await
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SavedCredentialsStatusDto {
    pub available: bool,
    pub saved_book_paths: Vec<String>,
    pub saved_host_urls: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConnectSavedHostedReq {
    pub url: String,
    #[serde(default)]
    pub trusted_cert_pem: String,
    #[serde(default)]
    pub trust_public_roots: bool,
}

#[tauri::command(rename_all = "snake_case")]
async fn clear_mobile_keychain_token(
    window: WebviewWindow,
    state: State<'_, MobileService>,
) -> Result<(), RemoteIpcError> {
    enforce_screen_privacy(&window);
    run_blocking(state, |svc| svc.clear_mobile_keychain_token()).await
}

#[tauri::command(rename_all = "snake_case")]
async fn saved_credentials_status(
    _paths: Vec<String>,
    _host_urls: Vec<String>,
) -> Result<SavedCredentialsStatusDto, RemoteIpcError> {
    Ok(SavedCredentialsStatusDto {
        available: false,
        saved_book_paths: Vec::new(),
        saved_host_urls: Vec::new(),
    })
}

#[tauri::command(rename_all = "snake_case")]
async fn unlock_saved_book(_path: String) -> Result<BookStatusDto, RemoteIpcError> {
    Err(RemoteIpcError::new("hosted_mode_unsupported"))
}

#[tauri::command(rename_all = "snake_case")]
async fn connect_saved_hosted(
    window: WebviewWindow,
    state: State<'_, MobileService>,
    _req: ConnectSavedHostedReq,
) -> Result<BookStatusDto, RemoteIpcError> {
    enforce_screen_privacy(&window);
    run_blocking(state, |svc| svc.unlock_from_keychain()).await
}

#[tauri::command(rename_all = "snake_case")]
async fn forget_saved_credential(
    window: WebviewWindow,
    state: State<'_, MobileService>,
    kind: String,
    _target: String,
) -> Result<(), RemoteIpcError> {
    enforce_screen_privacy(&window);
    if kind.trim() == "hosted" {
        run_blocking(state, |svc| svc.clear_mobile_keychain_token()).await
    } else {
        Ok(())
    }
}

#[tauri::command(rename_all = "snake_case")]
async fn lock_book(
    window: WebviewWindow,
    state: State<'_, MobileService>,
) -> Result<(), RemoteIpcError> {
    enforce_screen_privacy(&window);
    let svc = state.inner().clone();
    let _ = tauri::async_runtime::spawn_blocking(move || svc.lock_book()).await;
    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
async fn book_status(state: State<'_, MobileService>) -> Result<BookStatusDto, RemoteIpcError> {
    run_blocking(state, |svc| svc.book_status()).await
}

#[tauri::command(rename_all = "snake_case")]
async fn get_license_text(state: State<'_, MobileService>) -> Result<String, RemoteIpcError> {
    Ok(state.get_license_text())
}

#[tauri::command(rename_all = "snake_case")]
async fn get_mcp_info(state: State<'_, MobileService>) -> Result<McpInfoDto, RemoteIpcError> {
    Ok(state.get_mcp_info())
}

#[tauri::command(rename_all = "snake_case")]
async fn hosted_request_backup(
    state: State<'_, MobileService>,
) -> Result<HostedBackupResultDto, RemoteIpcError> {
    run_blocking(state, |svc| svc.hosted_request_backup()).await
}

#[tauri::command(rename_all = "snake_case")]
async fn open_login_url(app: AppHandle, url: String) -> Result<(), RemoteIpcError> {
    let validated = validate_external_url(&url)?;
    tauri::async_runtime::spawn_blocking(move || {
        app.opener()
            .open_url(validated, None::<&str>)
            .map_err(|detail| {
                RemoteIpcError::with_details("internal", json!({ "detail": detail.to_string() }))
            })
    })
    .await
    .map_err(|e| RemoteIpcError::with_details("internal", json!({ "detail": e.to_string() })))?
}

#[tauri::command(rename_all = "snake_case")]
async fn copy_secret_to_clipboard(
    state: State<'_, MobileService>,
    req: Value,
) -> Result<Value, RemoteIpcError> {
    run_blocking(state, move |svc| svc.copy_secret_to_clipboard(req)).await
}

macro_rules! hosted_cmd_no_args {
    ($fn_name:ident) => {
        #[tauri::command(rename_all = "snake_case")]
        async fn $fn_name(state: State<'_, MobileService>) -> Result<Value, RemoteIpcError> {
            run_blocking(state, |svc| svc.dispatch_hosted(stringify!($fn_name), Value::Null)).await
        }
    };
}

macro_rules! hosted_cmd_req {
    ($fn_name:ident) => {
        #[tauri::command(rename_all = "snake_case")]
        async fn $fn_name(
            state: State<'_, MobileService>,
            req: Value,
        ) -> Result<Value, RemoteIpcError> {
            run_blocking(state, move |svc| {
                svc.dispatch_hosted(stringify!($fn_name), json!({ "req": req }))
            })
            .await
        }
    };
}

macro_rules! hosted_cmd_filter {
    ($fn_name:ident) => {
        #[tauri::command(rename_all = "snake_case")]
        async fn $fn_name(
            state: State<'_, MobileService>,
            filter: Option<Value>,
        ) -> Result<Value, RemoteIpcError> {
            run_blocking(state, move |svc| {
                svc.dispatch_hosted(
                    stringify!($fn_name),
                    json!({ "filter": filter.unwrap_or(Value::Null) }),
                )
            })
            .await
        }
    };
}

macro_rules! hosted_cmd_id {
    ($fn_name:ident, $arg:ident) => {
        #[tauri::command(rename_all = "snake_case")]
        async fn $fn_name(
            state: State<'_, MobileService>,
            $arg: i64,
        ) -> Result<Value, RemoteIpcError> {
            run_blocking(state, move |svc| {
                svc.dispatch_hosted(stringify!($fn_name), json!({ stringify!($arg): $arg }))
            })
            .await
        }
    };
}

macro_rules! hosted_cmd_opt_id {
    ($fn_name:ident, $arg:ident) => {
        #[tauri::command(rename_all = "snake_case")]
        async fn $fn_name(
            state: State<'_, MobileService>,
            $arg: Option<i64>,
        ) -> Result<Value, RemoteIpcError> {
            run_blocking(state, move |svc| {
                svc.dispatch_hosted(stringify!($fn_name), json!({ stringify!($arg): $arg }))
            })
            .await
        }
    };
}

hosted_cmd_no_args!(list_people);
hosted_cmd_req!(create_person);
hosted_cmd_filter!(list_accounts);
hosted_cmd_req!(create_account);
hosted_cmd_no_args!(needs_review);
hosted_cmd_no_args!(get_nav_counts);
hosted_cmd_req!(save_balance);
hosted_cmd_no_args!(undo_last);
hosted_cmd_req!(reveal_secret);
hosted_cmd_no_args!(list_currencies);
hosted_cmd_req!(upsert_currency);
hosted_cmd_no_args!(list_quotes);
hosted_cmd_req!(add_quote);
hosted_cmd_id!(delete_quote, quote_id);
hosted_cmd_filter!(list_investments);
hosted_cmd_req!(set_receivable_detail);
hosted_cmd_req!(set_expected_inflow_detail);
hosted_cmd_req!(add_account_subtype);
hosted_cmd_filter!(list_retirement_and_education);
hosted_cmd_req!(set_retirement_education_detail);
hosted_cmd_req!(set_account_beneficiaries);
hosted_cmd_opt_id!(list_benefits_records, person_id);
hosted_cmd_req!(create_benefits_record);
hosted_cmd_req!(update_benefits_record);
hosted_cmd_id!(delete_benefits_record, id);
hosted_cmd_filter!(list_loans);
hosted_cmd_req!(set_loan_detail);
hosted_cmd_filter!(list_properties);
hosted_cmd_req!(create_property);
hosted_cmd_req!(update_property);
hosted_cmd_req!(save_property_value);
hosted_cmd_filter!(net_worth_overview);
hosted_cmd_no_args!(snapshot_now);
hosted_cmd_id!(delete_snapshot, snapshot_id);
hosted_cmd_filter!(list_policies);
hosted_cmd_req!(create_policy);
hosted_cmd_req!(update_policy);
hosted_cmd_id!(delete_policy, policy_id);
hosted_cmd_req!(set_policy_coverages);
hosted_cmd_req!(set_policy_beneficiaries);
hosted_cmd_req!(save_policy_cash_value);
hosted_cmd_filter!(list_vehicles);
hosted_cmd_req!(create_vehicle);
hosted_cmd_req!(update_vehicle);
hosted_cmd_id!(delete_vehicle, vehicle_id);
hosted_cmd_req!(add_vehicle_odometer);
hosted_cmd_req!(save_vehicle_value);
hosted_cmd_req!(set_vehicle_warranties);
hosted_cmd_filter!(list_cards);
hosted_cmd_req!(set_card_extras);
hosted_cmd_req!(set_card_prior_products);
hosted_cmd_req!(set_card_authorized_users);
hosted_cmd_req!(set_card_reward_rules);
hosted_cmd_filter!(list_cash_accounts);
hosted_cmd_req!(set_cash_account_extras);
hosted_cmd_req!(set_stated_annual_after_tax_income);
hosted_cmd_req!(create_budget_line);
hosted_cmd_req!(update_budget_line);
hosted_cmd_id!(delete_budget_line, id);
hosted_cmd_req!(copy_budget_line_from_source);
hosted_cmd_req!(create_employment);
hosted_cmd_req!(update_employment);
hosted_cmd_id!(delete_employment, id);
hosted_cmd_req!(set_payroll_splits);
hosted_cmd_req!(create_income_line);
hosted_cmd_req!(update_income_line);
hosted_cmd_id!(delete_income_line, id);
hosted_cmd_no_args!(list_services);
hosted_cmd_req!(create_service);
hosted_cmd_req!(update_service);
hosted_cmd_id!(delete_service, id);
hosted_cmd_id!(get_contributions_overview, tax_year);
hosted_cmd_id!(seed_starter_contribution_limits, tax_year);
hosted_cmd_id!(acknowledge_contribution_starter_notice, tax_year);
hosted_cmd_req!(upsert_contribution_limit);
hosted_cmd_id!(delete_contribution_limit, id);
hosted_cmd_req!(add_contribution_entry);
hosted_cmd_req!(update_contribution_entry);
hosted_cmd_id!(delete_contribution_entry, id);
hosted_cmd_no_args!(list_tax_years);
hosted_cmd_id!(get_tax_year, id);
hosted_cmd_req!(create_tax_year);
hosted_cmd_id!(delete_tax_year, id);
hosted_cmd_req!(add_tax_installment);
hosted_cmd_req!(update_tax_installment);
hosted_cmd_id!(delete_tax_installment, id);
hosted_cmd_req!(add_tax_payment);
hosted_cmd_req!(update_tax_payment);
hosted_cmd_id!(delete_tax_payment, id);
hosted_cmd_opt_id!(list_pinned_links, tax_year_id);
hosted_cmd_req!(create_pinned_link);
hosted_cmd_req!(update_pinned_link);
hosted_cmd_id!(delete_pinned_link, id);
hosted_cmd_no_args!(list_loyalty_programs);
hosted_cmd_req!(create_loyalty_program);
hosted_cmd_req!(update_loyalty_program);
hosted_cmd_id!(delete_loyalty_program, id);
hosted_cmd_req!(save_loyalty_balance);
hosted_cmd_req!(record_loyalty_activity);
hosted_cmd_req!(transfer_loyalty_points);
hosted_cmd_opt_id!(list_loyalty_activities, program_id);
hosted_cmd_opt_id!(list_identity_documents, person_id);
hosted_cmd_req!(create_identity_document);
hosted_cmd_req!(update_identity_document);
hosted_cmd_id!(delete_identity_document, id);
hosted_cmd_opt_id!(list_credit_scores, person_id);
hosted_cmd_opt_id!(list_latest_credit_scores, person_id);
hosted_cmd_req!(add_credit_score);
hosted_cmd_req!(update_credit_score);
hosted_cmd_id!(delete_credit_score, id);
hosted_cmd_no_args!(get_agenda_settings);
hosted_cmd_req!(update_agenda_settings);
hosted_cmd_req!(create_custom_column_def);
hosted_cmd_req!(update_custom_column_def);
hosted_cmd_id!(delete_custom_column_def, id);
hosted_cmd_req!(set_custom_column_value);
hosted_cmd_req!(add_attachment);
hosted_cmd_id!(read_attachment_bytes, attachment_id);
hosted_cmd_id!(delete_attachment, attachment_id);
hosted_cmd_no_args!(get_about_info);
hosted_cmd_no_args!(list_exportable_registers);
hosted_cmd_req!(export_register_csv);

macro_rules! hosted_cmd_args {
    ($fn_name:ident ( $( $arg:ident : $arg_ty:ty ),+ $(,)? )) => {
        #[tauri::command(rename_all = "snake_case")]
        async fn $fn_name(
            state: State<'_, MobileService>,
            $( $arg: $arg_ty ),+
        ) -> Result<Value, RemoteIpcError> {
            run_blocking(state, move |svc| {
                svc.dispatch_hosted(
                    stringify!($fn_name),
                    json!({ $( stringify!($arg): $arg ),+ }),
                )
            })
            .await
        }
    };
}

hosted_cmd_args!(parse_money_input(input: String, currency_code: String));
hosted_cmd_args!(search_book(query: String));
hosted_cmd_args!(list_account_subtypes(account_kind: Option<String>));
hosted_cmd_args!(revise_snapshot(as_of: String));
hosted_cmd_args!(set_include_entities(include: bool));
hosted_cmd_args!(get_budget_view(year: i32, month: u8));
hosted_cmd_args!(get_agenda(as_of: Option<String>, person_id: Option<i64>));
hosted_cmd_args!(list_custom_column_defs(register: Option<String>));
hosted_cmd_args!(list_custom_column_values(register: String, record_id: Option<i64>));
hosted_cmd_args!(list_attachments_meta(record_table: Option<String>, record_id: Option<i64>));

// Wave B: Account Notes & Lifecycle (7)
hosted_cmd_args!(list_balance_observations(account_id: i64, limit: Option<usize>));
hosted_cmd_args!(update_account_notes(account_id: i64, notes: Option<String>, expected_version: i64));
hosted_cmd_args!(update_account(account_id: i64, patch: Value));
hosted_cmd_args!(set_account_secret_note(account_id: i64, secret_note: Option<String>, expected_version: i64));
hosted_cmd_args!(close_account(account_id: i64, closed_on: String, expected_version: i64));
hosted_cmd_args!(reopen_account(account_id: i64, expected_version: i64));
hosted_cmd_args!(delete_account(account_id: i64, expected_version: i64));

// Wave B: People CRUD (5)
hosted_cmd_id!(get_person, person_id);
hosted_cmd_args!(update_person(person_id: i64, patch: Value));
hosted_cmd_id!(archive_person, person_id);
hosted_cmd_id!(unarchive_person, person_id);
hosted_cmd_id!(delete_person, person_id);

// Wave B: Sign-Up Bonuses (8)
hosted_cmd_args!(list_signup_bonuses(account_id: Option<i64>, status: Option<String>));
hosted_cmd_id!(get_signup_bonus, bonus_id);
hosted_cmd_args!(create_signup_bonus(input: Value));
hosted_cmd_args!(update_signup_bonus(bonus_id: i64, patch: Value));
hosted_cmd_id!(delete_signup_bonus, bonus_id);
hosted_cmd_args!(upsert_signup_bonus_requirement(bonus_id: i64, input: Value));
hosted_cmd_args!(update_signup_bonus_requirement_progress(
    requirement_id: i64,
    current_amount_minor: Option<Value>,
    current_count: Option<i64>,
    completed: Option<bool>
));
hosted_cmd_id!(delete_signup_bonus_requirement, requirement_id);

// Wave B: Education / School & Courses (13)
hosted_cmd_opt_id!(get_education_overview, person_id);
hosted_cmd_opt_id!(list_education_profiles, person_id);
hosted_cmd_args!(create_education_profile(input: Value));
hosted_cmd_args!(update_education_profile(profile_id: i64, patch: Value));
hosted_cmd_id!(delete_education_profile, profile_id);
hosted_cmd_args!(list_education_courses(
    person_id: Option<i64>,
    profile_id: Option<i64>,
    status: Option<String>
));
hosted_cmd_args!(create_education_course(input: Value));
hosted_cmd_args!(update_education_course(course_id: i64, patch: Value));
hosted_cmd_id!(delete_education_course, course_id);
hosted_cmd_args!(list_education_funding(person_id: Option<i64>, kind: Option<String>));
hosted_cmd_args!(create_education_funding(input: Value));
hosted_cmd_args!(update_education_funding(funding_id: i64, patch: Value));
hosted_cmd_id!(delete_education_funding, funding_id);

// Wave B: Book Settings, Audit Log & Health (3)
hosted_cmd_args!(update_book_settings(patch: Value));
hosted_cmd_filter!(list_audit_log);
hosted_cmd_no_args!(book_health_check);

#[tauri::command(rename_all = "snake_case")]
async fn sync_agenda_notifications(
    state: State<'_, MobileService>,
    as_of: Option<String>,
    labels: Option<HashMap<String, String>>,
) -> Result<Value, RemoteIpcError> {
    run_blocking(state, move |svc| {
        svc.sync_agenda_notifications(as_of, labels)
    })
    .await
}

/// Constructs the configured Tauri 2 mobile application builder.
pub fn build_app() -> tauri::Builder<tauri::Wry> {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let config_dir = app
                .path()
                .app_config_dir()
                .map_err(|e| std::io::Error::other(e.to_string()))?;
            let settings_path = config_dir.join("settings.json");
            // Strictly use OS user-presence-gated keychain backend (never plaintext file storage).
            let keychain = platform_keychain(&config_dir);
            app.manage(MobileService::new(settings_path, keychain));
            if let Some(win) = app.get_webview_window("main") {
                enforce_screen_privacy(&win);
            }
            install_native_lifecycle_hooks(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Focused(false) = event {
                let locked = window.state::<MobileService>().lock_book_on_focus_lost();
                if let Some(wv) = window.app_handle().get_webview_window(window.label()) {
                    enforce_screen_privacy(&wv);
                }
                if locked {
                    let _ = window.app_handle().emit(FORCE_LOCK_EVENT, ());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_device_settings,
            save_device_settings,
            validate_passphrase,
            pick_book_directory,
            create_book,
            open_book,
            lock_book,
            book_status,
            connect_hosted,
            unlock_from_keychain,
            clear_mobile_keychain_token,
            saved_credentials_status,
            unlock_saved_book,
            connect_saved_hosted,
            forget_saved_credential,
            hosted_request_backup,
            list_people,
            create_person,
            list_accounts,
            create_account,
            needs_review,
            get_nav_counts,
            parse_money_input,
            save_balance,
            undo_last,
            search_book,
            reveal_secret,
            copy_secret_to_clipboard,
            open_login_url,
            list_currencies,
            upsert_currency,
            list_quotes,
            add_quote,
            delete_quote,
            list_investments,
            set_receivable_detail,
            set_expected_inflow_detail,
            list_account_subtypes,
            add_account_subtype,
            list_retirement_and_education,
            set_retirement_education_detail,
            set_account_beneficiaries,
            list_benefits_records,
            create_benefits_record,
            update_benefits_record,
            delete_benefits_record,
            list_loans,
            set_loan_detail,
            list_properties,
            create_property,
            update_property,
            save_property_value,
            net_worth_overview,
            snapshot_now,
            delete_snapshot,
            revise_snapshot,
            set_include_entities,
            list_policies,
            create_policy,
            update_policy,
            delete_policy,
            set_policy_coverages,
            set_policy_beneficiaries,
            save_policy_cash_value,
            list_vehicles,
            create_vehicle,
            update_vehicle,
            delete_vehicle,
            add_vehicle_odometer,
            save_vehicle_value,
            set_vehicle_warranties,
            list_cards,
            set_card_extras,
            set_card_prior_products,
            set_card_authorized_users,
            set_card_reward_rules,
            list_cash_accounts,
            set_cash_account_extras,
            get_budget_view,
            set_stated_annual_after_tax_income,
            create_budget_line,
            update_budget_line,
            delete_budget_line,
            copy_budget_line_from_source,
            create_employment,
            update_employment,
            delete_employment,
            set_payroll_splits,
            create_income_line,
            update_income_line,
            delete_income_line,
            list_services,
            create_service,
            update_service,
            delete_service,
            get_contributions_overview,
            seed_starter_contribution_limits,
            acknowledge_contribution_starter_notice,
            upsert_contribution_limit,
            delete_contribution_limit,
            add_contribution_entry,
            update_contribution_entry,
            delete_contribution_entry,
            list_tax_years,
            get_tax_year,
            create_tax_year,
            delete_tax_year,
            add_tax_installment,
            update_tax_installment,
            delete_tax_installment,
            add_tax_payment,
            update_tax_payment,
            delete_tax_payment,
            list_pinned_links,
            create_pinned_link,
            update_pinned_link,
            delete_pinned_link,
            list_loyalty_programs,
            create_loyalty_program,
            update_loyalty_program,
            delete_loyalty_program,
            save_loyalty_balance,
            record_loyalty_activity,
            transfer_loyalty_points,
            list_loyalty_activities,
            list_identity_documents,
            create_identity_document,
            update_identity_document,
            delete_identity_document,
            list_credit_scores,
            list_latest_credit_scores,
            add_credit_score,
            update_credit_score,
            delete_credit_score,
            get_agenda,
            get_agenda_settings,
            update_agenda_settings,
            sync_agenda_notifications,
            list_custom_column_defs,
            create_custom_column_def,
            update_custom_column_def,
            delete_custom_column_def,
            list_custom_column_values,
            set_custom_column_value,
            list_attachments_meta,
            add_attachment,
            read_attachment_bytes,
            delete_attachment,
            get_about_info,
            get_license_text,
            get_mcp_info,
            backup_book,
            list_exportable_registers,
            export_register_csv,
            list_balance_observations,
            update_account_notes,
            update_account,
            set_account_secret_note,
            close_account,
            reopen_account,
            delete_account,
            get_person,
            update_person,
            archive_person,
            unarchive_person,
            delete_person,
            list_signup_bonuses,
            get_signup_bonus,
            create_signup_bonus,
            update_signup_bonus,
            delete_signup_bonus,
            upsert_signup_bonus_requirement,
            update_signup_bonus_requirement_progress,
            delete_signup_bonus_requirement,
            get_education_overview,
            list_education_profiles,
            create_education_profile,
            update_education_profile,
            delete_education_profile,
            list_education_courses,
            create_education_course,
            update_education_course,
            delete_education_course,
            list_education_funding,
            create_education_funding,
            update_education_funding,
            delete_education_funding,
            update_book_settings,
            list_audit_log,
            book_health_check,
        ])
}

/// Mobile entry point invoked on iOS and Android (`SPEC.md` §5, `specs/adr/0001-ui-shell.md`).
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    build_app()
        .run(tauri::generate_context!())
        .expect("error while running CaiShen mobile application");
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keychain::{MemoryKeychainBackend, UnavailableKeychainBackend};
    use std::net::{Ipv4Addr, TcpListener};

    #[test]
    fn mobile_pick_book_directory_accepts_save_csv() {
        assert_eq!(
            tauri::async_runtime::block_on(pick_book_directory("save_csv".into(), None)).unwrap(),
            None
        );
    }

    #[test]
    fn connect_hosted_request_defaults_to_pinned_tls() {
        let req: ConnectHostedReq = serde_json::from_value(json!({
            "url": "https://qa-verify.example.invalid",
            "token": "qa-verify-token",
        }))
        .unwrap();
        assert!(!req.trust_public_roots);
        assert!(req.trusted_cert_pem.is_empty());
    }

    #[cfg(target_os = "linux")]
    mod keychain_races {
        use super::*;
        use std::fs;
        use std::net::TcpStream;
        use std::process::{Child, Command, Stdio};
        use std::sync::mpsc::{self, Receiver, Sender};
        use std::thread;
        use std::time::{Duration, Instant};

        const OLD: &str = "qa-verify-old";
        const NEW: &str = "qa-verify-new";
        const TIMEOUT: Duration = Duration::from_secs(5);
        const PROMPT: Duration = Duration::from_millis(250);

        #[derive(Default)]
        struct ControlledKeychain {
            entry: Mutex<Option<KeychainEntry>>,
            pause: Mutex<Option<(Sender<()>, Receiver<()>)>>,
            store_error: Option<KeychainError>,
        }

        impl ControlledKeychain {
            fn pause_next_store(&self) -> (Receiver<()>, Sender<()>) {
                let (entered, wait_for_store) = mpsc::channel();
                let (release_store, resume) = mpsc::channel();
                *self.pause.lock().unwrap() = Some((entered, resume));
                (wait_for_store, release_store)
            }

            fn assert_token(&self, expected: &str) {
                let entry = self.load().unwrap().unwrap();
                assert_eq!(entry.token.expose_secret(), expected);
            }
        }

        fn test_entry(token: &str) -> KeychainEntry {
            KeychainEntry {
                url: "https://example.com/qa-verify-mobile".into(),
                token: SecretString::new(token),
                trusted_cert_pem: String::new(),
                trust_public_roots: false,
            }
        }

        impl KeychainBackend for ControlledKeychain {
            fn store(&self, entry: &KeychainEntry) -> Result<(), KeychainError> {
                let pause = self.pause.lock().unwrap().take();
                if let Some((entered, resume)) = pause {
                    entered.send(()).unwrap();
                    resume
                        .recv_timeout(TIMEOUT)
                        .expect("test did not release store");
                }
                if let Some(err) = &self.store_error {
                    return Err(err.clone());
                }
                *self.entry.lock().unwrap() = Some(entry.clone());
                Ok(())
            }

            fn load(&self) -> Result<Option<KeychainEntry>, KeychainError> {
                Ok(self.entry.lock().unwrap().clone())
            }

            fn has_entry(&self) -> bool {
                self.entry.lock().unwrap().is_some()
            }

            fn clear(&self) -> Result<(), KeychainError> {
                *self.entry.lock().unwrap() = None;
                Ok(())
            }
        }

        // A loopback HTTPS fixture exercises the real Client::connect without an engine dependency.
        struct TestHost {
            server: Child,
            dir: tempfile::TempDir,
            addr: std::net::SocketAddr,
            cert: String,
        }

        impl TestHost {
            fn start() -> Self {
                let dir = tempfile::tempdir().unwrap();
                let output = Command::new("openssl")
                    .current_dir(dir.path())
                    .args([
                        "req",
                        "-x509",
                        "-newkey",
                        "ec",
                        "-pkeyopt",
                        "ec_paramgen_curve:P-256",
                        "-nodes",
                        "-subj",
                        "/CN=qa-verify-mobile",
                        "-days",
                        "1",
                        "-addext",
                        "subjectAltName=IP:127.0.0.1",
                        "-addext",
                        "basicConstraints=critical,CA:FALSE",
                        "-keyout",
                        "key.pem",
                        "-out",
                        "cert.pem",
                    ])
                    .output()
                    .expect("openssl is required for the Linux HTTPS test fixture");
                assert!(
                    output.status.success(),
                    "{}",
                    String::from_utf8_lossy(&output.stderr)
                );
                let cert = fs::read_to_string(dir.path().join("cert.pem")).unwrap();
                let body = json!({
                    "schema_version": caishen_core::SCHEMA_VERSION,
                    "book_status": {
                        "reporting_currency": "USD", "reporting_scale": 2, "time_zone": "UTC",
                        "fresh_days": 7, "aging_days": 30, "idle_minutes": 5,
                        "include_entities": false,
                    },
                    "about_info": about_info(),
                })
                .to_string();
                let response = format!(
                    "HTTP/1.0 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                for alias in [OLD, NEW] {
                    let route = dir.path().join(alias).join("api/v1");
                    fs::create_dir_all(&route).unwrap();
                    fs::write(route.join("status"), &response).unwrap();
                }

                let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
                let addr = listener.local_addr().unwrap();
                drop(listener);
                let server = Command::new("openssl")
                    .current_dir(dir.path())
                    .args([
                        "s_server",
                        "-quiet",
                        "-HTTP",
                        "-accept",
                        &addr.to_string(),
                        "-cert",
                        "cert.pem",
                        "-key",
                        "key.pem",
                    ])
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .spawn()
                    .unwrap();
                let host = Self {
                    server,
                    dir,
                    addr,
                    cert,
                };
                wait_until(|| TcpStream::connect(host.addr).is_ok());
                host
            }

            fn request(&self, token: &str, save_to_keychain: bool) -> ConnectHostedReq {
                ConnectHostedReq {
                    url: format!("https://{}/{token}", self.addr),
                    token: token.into(),
                    trusted_cert_pem: self.cert.clone(),
                    trust_public_roots: false,
                    save_to_keychain: Some(save_to_keychain),
                }
            }

            fn service(&self, keychain: Arc<ControlledKeychain>) -> MobileService {
                MobileService::new(self.dir.path().join("settings.json"), keychain)
            }

            fn spawn_connect(
                &self,
                svc: &MobileService,
                token: &str,
            ) -> thread::JoinHandle<Result<BookStatusDto, RemoteIpcError>> {
                let svc = svc.clone();
                let req = self.request(token, true);
                thread::spawn(move || svc.connect_hosted(req))
            }
        }

        impl Drop for TestHost {
            fn drop(&mut self) {
                let _ = self.server.kill();
                let _ = self.server.wait();
            }
        }

        #[test]
        fn public_roots_alone_reject_private_tls_on_connect_and_keychain_unlock() {
            let host = TestHost::start();
            let keychain = Arc::new(MemoryKeychainBackend::default());
            let svc = MobileService::new(host.dir.path().join("settings.json"), keychain.clone());
            let mut req = host.request(OLD, true);
            req.trusted_cert_pem.clear();
            req.trust_public_roots = true;
            let url = req.url.clone();
            assert_eq!(
                svc.connect_hosted(req).unwrap_err().code,
                "certificate_rejected"
            );
            assert!(!keychain.has_entry());

            keychain
                .store(&KeychainEntry {
                    url,
                    token: SecretString::new(OLD),
                    trusted_cert_pem: String::new(),
                    trust_public_roots: true,
                })
                .unwrap();
            keychain.set_os_auth_approved(true);
            assert_eq!(
                svc.unlock_from_keychain().unwrap_err().code,
                "certificate_rejected"
            );
            assert!(!svc.has_active_client());
        }

        fn wait_until(mut ready: impl FnMut() -> bool) {
            let deadline = Instant::now() + TIMEOUT;
            while !ready() {
                assert!(
                    Instant::now() < deadline,
                    "timed out waiting for test fixture"
                );
                thread::sleep(Duration::from_millis(1));
            }
        }

        fn run_promptly<T: Send + 'static>(op: impl FnOnce() -> T + Send + 'static) -> T {
            let (done, result) = mpsc::channel();
            let worker = thread::spawn(move || done.send(op()).unwrap());
            let value = result
                .recv_timeout(PROMPT)
                .expect("operation stalled behind store");
            worker.join().unwrap();
            value
        }

        #[test]
        fn paused_store_does_not_block_status_or_lock_and_cannot_unlock_late() {
            let host = TestHost::start();
            let keychain = Arc::new(ControlledKeychain::default());
            let svc = host.service(keychain.clone());
            let (entered, resume) = keychain.pause_next_store();
            let connect = host.spawn_connect(&svc, OLD);
            entered.recv_timeout(TIMEOUT).unwrap();

            let status = run_promptly({
                let svc = svc.clone();
                move || svc.book_status().unwrap()
            });
            assert!(!status.unlocked);
            assert!(!status.keychain_has_token);
            run_promptly({
                let svc = svc.clone();
                move || svc.lock_book()
            });

            resume.send(()).unwrap();
            assert_eq!(connect.join().unwrap().unwrap_err().code, "locked");
            assert!(!svc.has_active_client());
            keychain.assert_token(OLD);
        }

        #[test]
        fn clear_during_paused_store_removes_token_and_session() {
            let dir = tempfile::tempdir().unwrap();
            let keychain = Arc::new(ControlledKeychain::default());
            let svc = MobileService::new(dir.path().join("settings.json"), keychain.clone());
            let (entered, resume) = keychain.pause_next_store();
            let store = {
                let svc = svc.clone();
                thread::spawn(move || svc.store_keychain_entry(0, &test_entry(OLD)))
            };
            entered.recv_timeout(TIMEOUT).unwrap();
            let clear = {
                let svc = svc.clone();
                thread::spawn(move || svc.clear_mobile_keychain_token())
            };
            wait_until(|| {
                svc.inner
                    .state
                    .try_lock()
                    .is_ok_and(|state| state.pending_keychain_clear.is_some())
            });
            let status = run_promptly({
                let svc = svc.clone();
                move || svc.book_status().unwrap()
            });
            assert!(!status.unlocked);
            run_promptly({
                let svc = svc.clone();
                move || svc.lock_book()
            });
            assert_eq!(svc.unlock_from_keychain().unwrap_err().code, "locked");
            resume.send(()).unwrap();

            assert_eq!(store.join().unwrap().unwrap_err().code, "locked");
            clear.join().unwrap().unwrap();
            assert!(!keychain.has_entry());
            assert!(!svc.has_active_client());
            assert!(svc.book_status().unwrap().host_url.is_none());
        }

        #[test]
        fn delayed_clear_skips_a_newer_store() {
            let dir = tempfile::tempdir().unwrap();
            let keychain = Arc::new(ControlledKeychain::default());
            let svc = MobileService::new(dir.path().join("settings.json"), keychain.clone());
            let clear_seq = svc.reserve_keychain_clear();
            let started_gen = svc.inner.state.lock().unwrap().session_gen;
            svc.store_keychain_entry(started_gen, &test_entry(NEW))
                .unwrap();
            svc.apply_keychain_clear(clear_seq).unwrap();
            keychain.assert_token(NEW);
        }

        #[test]
        fn newer_enrollment_wins_during_paused_store_with_or_without_clear() {
            let host = TestHost::start();
            for with_clear in [false, true] {
                let keychain = Arc::new(ControlledKeychain::default());
                let svc = host.service(keychain.clone());
                let (entered, resume) = keychain.pause_next_store();
                let old = host.spawn_connect(&svc, OLD);
                entered.recv_timeout(TIMEOUT).unwrap();
                let clear = with_clear.then(|| {
                    let svc = svc.clone();
                    thread::spawn(move || svc.clear_mobile_keychain_token())
                });
                if with_clear {
                    wait_until(|| {
                        svc.inner
                            .state
                            .try_lock()
                            .is_ok_and(|state| state.pending_keychain_clear.is_some())
                    });
                }
                let previous_gen = svc.inner.state.lock().unwrap().session_gen;
                let new = host.spawn_connect(&svc, NEW);
                wait_until(|| {
                    svc.inner
                        .state
                        .try_lock()
                        .is_ok_and(|state| state.session_gen != previous_gen)
                });
                resume.send(()).unwrap();

                assert_eq!(old.join().unwrap().unwrap_err().code, "locked");
                assert!(new.join().unwrap().unwrap().unlocked);
                if let Some(clear) = clear {
                    clear.join().unwrap().unwrap();
                }
                keychain.assert_token(NEW);
                assert!(svc.has_active_client());
                assert_eq!(
                    svc.book_status().unwrap().host_url,
                    Some(host.request(NEW, true).url.clone())
                );
            }
        }

        #[test]
        fn save_disabled_and_store_errors_preserve_session_semantics() {
            let host = TestHost::start();
            for (store_error, expected) in [
                (KeychainError::OsUnlockRequired, "keychain_unlock_required"),
                (
                    KeychainError::Io("qa-verify-store-failed".into()),
                    "internal",
                ),
            ] {
                let keychain = Arc::new(ControlledKeychain {
                    store_error: Some(store_error),
                    ..ControlledKeychain::default()
                });
                let svc = host.service(keychain.clone());
                assert_eq!(
                    svc.connect_hosted(host.request(NEW, true))
                        .unwrap_err()
                        .code,
                    expected
                );
                assert!(!svc.has_active_client());

                let status = svc.connect_hosted(host.request(OLD, false)).unwrap();
                assert!(status.unlocked);
                assert!(!status.keychain_has_token);
                assert!(svc.has_active_client());
                assert!(!keychain.has_entry());

                let error = svc.connect_hosted(host.request(NEW, true)).unwrap_err();
                assert_eq!(error.code, expected);
                assert_eq!(svc.book_status().unwrap(), status);
                assert!(!keychain.has_entry());
            }
        }
    }

    #[test]
    fn mobile_enforces_os_unlock_keychain_gate_disconnected_state_and_lock_wipe() {
        let tmp = tempfile::tempdir().unwrap();
        let settings_path = tmp.path().join("settings.json");
        let keychain = Arc::new(MemoryKeychainBackend::default());
        let svc = MobileService::new(settings_path, keychain.clone());

        // Initial status: mobile hosted, locked, no keychain token.
        let initial = svc.book_status().unwrap();
        assert!(!initial.unlocked);
        assert_eq!(initial.mode, "hosted");
        assert!(initial.is_mobile);
        assert!(!initial.keychain_has_token);
        assert!(!initial.disconnected);

        // ConnectHostedReq Debug output MUST redact the bearer token (L4).
        let req_dbg = format!(
            "{:?}",
            ConnectHostedReq {
                url: "https://127.0.0.1:8443".to_string(),
                token: "super-secret-mobile-token-9999".to_string(),
                trusted_cert_pem: "pem".to_string(),
                trust_public_roots: false,
                save_to_keychain: Some(true),
            }
        );
        assert!(!req_dbg.contains("super-secret-mobile-token-9999"));
        assert!(req_dbg.contains("[REDACTED]"));

        // Local book/backup operations are strictly unsupported on mobile.
        assert_eq!(
            tauri::async_runtime::block_on(create_book())
                .unwrap_err()
                .code,
            "hosted_mode_unsupported"
        );
        assert_eq!(
            tauri::async_runtime::block_on(open_book())
                .unwrap_err()
                .code,
            "hosted_mode_unsupported"
        );
        assert_eq!(
            tauri::async_runtime::block_on(backup_book())
                .unwrap_err()
                .code,
            "hosted_mode_unsupported"
        );
        assert_eq!(
            tauri::async_runtime::block_on(pick_book_directory("open".to_string(), None)).unwrap(),
            None
        );

        // Plain http:// URL rejected before touching keychain or network.
        let err = svc
            .connect_hosted(ConnectHostedReq {
                url: "http://127.0.0.1:8443".to_string(),
                token: "qa-verify-mobile-tok".to_string(),
                trusted_cert_pem: "-----BEGIN CERTIFICATE-----\nINVALID\n-----END CERTIFICATE-----"
                    .to_string(),
                trust_public_roots: false,
                save_to_keychain: Some(true),
            })
            .unwrap_err();
        assert_eq!(err.code, "insecure_scheme");
        assert!(!keychain.has_entry());

        // Store an entry in the OS-unlock-gated keychain; reading WITHOUT OS auth approval MUST fail!
        let dead_listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let dead_port = dead_listener.local_addr().unwrap().port();
        drop(dead_listener);

        let pem = include_str!("test_cert.pem");
        keychain
            .store(&KeychainEntry {
                url: format!("https://127.0.0.1:{dead_port}"),
                token: SecretString::new("qa-verify-mobile-tok-1234"),
                trusted_cert_pem: pem.to_string(),
                trust_public_roots: false,
            })
            .unwrap();
        assert!(svc.book_status().unwrap().keychain_has_token);

        // Silent resume (OS auth not approved) is REFUSED - no IPC boolean can bypass it!
        assert_eq!(
            svc.unlock_from_keychain().unwrap_err().code,
            "keychain_unlock_required"
        );
        assert!(!svc.has_active_client());

        // Once the OS itself approves auth, keychain read succeeds and proceeds to network connect
        // (hitting disconnected on dead_port).
        keychain.set_os_auth_approved(true);
        assert_eq!(
            svc.unlock_from_keychain().unwrap_err().code,
            "disconnected"
        );

        // Production platform_keychain on non-Android/non-iOS fails closed without writing files!
        let prod_kc = platform_keychain(tmp.path());
        assert!(!prod_kc.has_entry());
        assert!(matches!(
            prod_kc.store(&KeychainEntry {
                url: "https://127.0.0.1:8443".to_string(),
                token: SecretString::new("tok"),
                trusted_cert_pem: pem.to_string(),
                trust_public_roots: false,
            }),
            Err(KeychainError::Unavailable(_))
        ));
        assert!(matches!(prod_kc.load(), Err(KeychainError::Unavailable(_))));
        assert!(!tmp.path().join("keychain_token.json").exists());

        // UnavailableKeychainBackend wired into MobileService surfaces `keychain_unavailable`.
        let svc_unavail = MobileService::new(
            tmp.path().join("settings2.json"),
            Arc::new(UnavailableKeychainBackend),
        );
        assert_eq!(
            svc_unavail.unlock_from_keychain().unwrap_err().code,
            "keychain_unavailable"
        );

        // Lock wipes active state and clear_mobile_keychain_token removes keychain entry.
        svc.lock_book();
        assert!(!svc.has_active_client());
        svc.clear_mobile_keychain_token().unwrap();
        assert!(!svc.book_status().unwrap().keychain_has_token);
    }

    #[test]
    fn mobile_no_route_shows_disconnected_and_refuses_reads_and_edits() {
        let tmp = tempfile::tempdir().unwrap();
        let keychain = Arc::new(MemoryKeychainBackend::default());
        let svc = MobileService::new(tmp.path().join("settings.json"), keychain);

        let dead_listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let dead_port = dead_listener.local_addr().unwrap().port();
        drop(dead_listener);

        let cert_pem = include_str!("test_cert.pem");
        let err = svc
            .connect_hosted(ConnectHostedReq {
                url: format!("https://127.0.0.1:{dead_port}"),
                token: "qa-verify-tok".to_string(),
                trusted_cert_pem: cert_pem.to_string(),
                trust_public_roots: false,
                save_to_keychain: Some(true),
            })
            .unwrap_err();
        assert_eq!(err.code, "disconnected");

        let status = svc.book_status().unwrap();
        assert!(status.disconnected);
        assert!(!status.unlocked);
        // No registers accessible when disconnected; no second writable copy.
        assert_eq!(
            svc.dispatch_hosted("list_accounts", Value::Null)
                .unwrap_err()
                .code,
            "disconnected"
        );
    }

    #[test]
    fn mobile_clipboard_never_fakes_copied_true_when_platform_unsupported() {
        let outcome = PlatformMobileClipboard.copy_secret(&Zeroizing::new("secret-123".into()));
        assert!(!outcome.copied);
        assert!(!outcome.auto_clear_supported);
    }

    #[test]
    fn mobile_lock_book_never_stalls_behind_in_flight_connect_and_discards_late_session() {
        use std::sync::mpsc;
        use std::time::{Duration, Instant};

        let tmp = tempfile::tempdir().unwrap();
        let keychain = Arc::new(MemoryKeychainBackend::default());
        let svc = Arc::new(MobileService::new(tmp.path().join("settings.json"), keychain));

        // Bind a TCP listener that accepts a socket and stalls the TLS handshake until released.
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let (accepted_tx, accepted_rx) = mpsc::channel::<()>();
        let (release_tx, release_rx) = mpsc::channel::<()>();
        let accept_thread = std::thread::spawn(move || {
            if let Ok((stream, _)) = listener.accept() {
                let _ = accepted_tx.send(());
                let _ = release_rx.recv_timeout(Duration::from_secs(5));
                drop(stream);
            }
        });

        let svc_bg = Arc::clone(&svc);
        let cert_pem = include_str!("test_cert.pem").to_string();
        let connect_thread = std::thread::spawn(move || {
            svc_bg.connect_hosted(ConnectHostedReq {
                url: format!("https://127.0.0.1:{port}"),
                token: "qa-verify-tok".to_string(),
                trusted_cert_pem: cert_pem,
                trust_public_roots: false,
                save_to_keychain: Some(false),
            })
        });

        accepted_rx
            .recv_timeout(Duration::from_secs(5))
            .expect("client connected to stalled TLS socket");

        let t0 = Instant::now();
        svc.lock_book();
        let elapsed = t0.elapsed();
        assert!(
            elapsed < Duration::from_millis(250),
            "mobile lock_book stalled for {:?}",
            elapsed
        );

        let _ = release_tx.send(());
        let res = connect_thread.join().unwrap();
        assert_eq!(res.unwrap_err().code, "locked");
        assert!(!svc.has_active_client());
        let _ = accept_thread.join();
    }

    #[test]
    fn mobile_mark_disconnected_if_gen_fences_stale_session_generations() {
        let tmp = tempfile::tempdir().unwrap();
        let keychain = Arc::new(MemoryKeychainBackend::default());
        let svc = MobileService::new(tmp.path().join("settings.json"), keychain);

        let initial_gen = svc.inner.state.lock().unwrap().session_gen;
        // Stale generation must not flip disconnected.
        svc.mark_disconnected_if_gen(initial_gen.wrapping_add(99));
        assert!(!svc.book_status().unwrap().disconnected);

        // Matching generation transitions to disconnected and advances generation.
        svc.mark_disconnected_if_gen(initial_gen);
        assert!(svc.book_status().unwrap().disconnected);
        assert_ne!(svc.inner.state.lock().unwrap().session_gen, initial_gen);
    }

    #[test]
    fn mobile_service_validates_passphrase_returns_about_info_and_blocks_locked_copy() {
        let tmp = tempfile::tempdir().unwrap();
        let keychain = Arc::new(MemoryKeychainBackend::default());
        let svc = MobileService::new(tmp.path().join("settings.json"), keychain);

        let about = svc.dispatch_hosted("get_about_info", Value::Null).unwrap();
        assert_eq!(about["product_name"].as_str(), Some("CaiShen"));
        assert_eq!(about["license"].as_str(), Some("GPL-3.0-only"));

        let license = svc.get_license_text();
        assert!(license.contains("GNU GENERAL PUBLIC LICENSE"));
        assert!(license.contains("Version 3, 29 June 2007"));

        let mcp_info = svc.get_mcp_info();
        assert_eq!(mcp_info.protocol_version, caishen_core::MCP_PROTOCOL_VERSION);
        assert_eq!(
            mcp_info.tool_count,
            caishen_remote::gateway::MCP_CONSOLIDATED_TOOL_COUNT
        );
        assert_eq!(
            mcp_info.resource_count,
            caishen_remote::gateway::MCP_STATIC_RESOURCE_COUNT
        );
        assert_eq!(
            mcp_info.resource_template_count,
            caishen_remote::gateway::MCP_RESOURCE_TEMPLATE_COUNT
        );
        assert_eq!(
            mcp_info.prompt_count,
            caishen_remote::gateway::MCP_CONSOLIDATED_PROMPT_COUNT
        );
        assert_eq!(mcp_info.remote_mcp_path, "/mcp");
        assert_eq!(
            mcp_info.oauth_discovery_path,
            "/.well-known/oauth-protected-resource"
        );
        assert_eq!(mcp_info.default_scopes, vec!["ledger:read", "ledger:write"]);
        assert_eq!(
            mcp_info.opt_in_scopes,
            vec!["ledger:secrets", "ledger:delete", "ledger:admin"]
        );

        let err = svc
            .copy_secret_to_clipboard(json!({ "entity": "account", "id": 1, "field": "secret_note" }))
            .unwrap_err();
        assert_eq!(err.code, "locked");

        assert_eq!(
            tauri::async_runtime::block_on(validate_passphrase("".into(), "".into())),
            json!({ "ok": false, "error": "empty" })
        );
        assert_eq!(
            tauri::async_runtime::block_on(validate_passphrase("1234567".into(), "1234567".into())),
            json!({ "ok": false, "error": "too_short" })
        );
        assert_eq!(
            tauri::async_runtime::block_on(validate_passphrase(
                "12345678".into(),
                "87654321".into()
            )),
            json!({ "ok": false, "error": "mismatch" })
        );
        assert_eq!(
            tauri::async_runtime::block_on(validate_passphrase(
                "12345678".into(),
                "12345678".into()
            )),
            json!({ "ok": true })
        );
    }

    #[test]
    fn mobile_wave_b_commands_enforce_locked_gate_and_expose_mcp_metadata() {
        let tmp = tempfile::tempdir().unwrap();
        let keychain = Arc::new(MemoryKeychainBackend::default());
        let svc = MobileService::new(tmp.path().join("settings.json"), keychain);

        let wave_b_commands = [
            "list_balance_observations",
            "update_account_notes",
            "update_account",
            "set_account_secret_note",
            "close_account",
            "reopen_account",
            "delete_account",
            "get_person",
            "update_person",
            "archive_person",
            "unarchive_person",
            "delete_person",
            "list_signup_bonuses",
            "get_signup_bonus",
            "create_signup_bonus",
            "update_signup_bonus",
            "delete_signup_bonus",
            "upsert_signup_bonus_requirement",
            "update_signup_bonus_requirement_progress",
            "delete_signup_bonus_requirement",
            "get_education_overview",
            "list_education_profiles",
            "create_education_profile",
            "update_education_profile",
            "delete_education_profile",
            "list_education_courses",
            "create_education_course",
            "update_education_course",
            "delete_education_course",
            "list_education_funding",
            "create_education_funding",
            "update_education_funding",
            "delete_education_funding",
            "update_book_settings",
            "list_audit_log",
            "book_health_check",
        ];
        assert_eq!(wave_b_commands.len(), 36);

        for cmd in wave_b_commands {
            let err = svc
                .dispatch_hosted(
                    cmd,
                    json!({
                        "secret_note": "must-not-linger",
                        "input": { "portal_password": "secret-portal-pw" }
                    }),
                )
                .unwrap_err();
            assert_eq!(err.code, "locked", "command {cmd} must fail locked");
        }

        let info = svc.get_mcp_info();
        assert_eq!(info.tool_count, 38);
        assert_eq!(info.resource_count, 12);
        assert_eq!(info.resource_template_count, 12);
        assert_eq!(info.prompt_count, 12);
        assert_eq!(info.oauth_discovery_path, "/.well-known/oauth-protected-resource");
        assert_eq!(info.default_scopes, vec!["ledger:read", "ledger:write"]);
        assert_eq!(
            info.opt_in_scopes,
            vec!["ledger:secrets", "ledger:delete", "ledger:admin"]
        );
    }

    #[test]
    fn mobile_service_preserves_agenda_notification_dedup_across_lock_and_restart() {
        use caishen_core::{AgendaItem, AgendaKind, AgendaSettings, Date};

        #[derive(Default)]
        struct RecordingMobileNotifier {
            sent: Mutex<Vec<(String, String, String)>>,
        }

        impl MobileNotificationDispatcher for RecordingMobileNotifier {
            fn send(&self, item_key: &str, title: &str, body: &str) -> Result<(), String> {
                self.sent.lock().unwrap().push((
                    item_key.to_string(),
                    title.to_string(),
                    body.to_string(),
                ));
                Ok(())
            }
        }

        let tmp = tempfile::tempdir().unwrap();
        let settings_path = tmp.path().join("settings.json");
        let notif_path = caishen_remote::notification_state_path_for_settings(&settings_path);
        let keychain = Arc::new(MemoryKeychainBackend::default());
        let notifier = Arc::new(RecordingMobileNotifier::default());
        let svc = MobileService::new_with_backends(
            settings_path.clone(),
            keychain.clone(),
            Arc::new(PlatformMobileClipboard),
            notifier.clone(),
        );

        let scope = "hosted:https://qa-verify-mobile.example.com";
        let mut item = AgendaItem {
            item_key: "policy_renewal:7".to_string(),
            kind: AgendaKind::PolicyRenewal,
            title: "qa-verify-mobile-policy".to_string(),
            subtitle: None,
            source_table: "policy".to_string(),
            source_id: 7,
            person_id: None,
            person_name: None,
            owner_ids: vec![],
            due_on: Some(Date::from_ymd(2026, 8, 15)),
            days_remaining: Some(12),
            remaining_miles: None,
            mileage_cap: None,
            current_odometer_miles: None,
            percent_used_bps: None,
            amount_minor: None,
            currency: None,
            overdue: false,
        };
        let make_view = |i: &AgendaItem| AgendaView {
            as_of: Date::from_ymd(2026, 8, 3),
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
            items: vec![i.clone()],
        };

        // 1. Initial sync dispatches 1 notification and persists privacy-preserving state on disk.
        let gen1 = svc.inner.state.lock().unwrap().session_gen;
        let sync1 = svc.dispatch_agenda_view(&make_view(&item), scope, gen1, None);
        assert_eq!(sync1.dispatched_count, 1);
        assert_eq!(notifier.sent.lock().unwrap().len(), 1);
        assert!(notif_path.exists());
        let persisted_raw = std::fs::read_to_string(&notif_path).unwrap();
        assert!(!persisted_raw.contains("qa-verify-mobile.example.com"));
        assert!(!persisted_raw.contains("qa-verify-mobile-policy"));

        // 2. lock_book() advances session_gen without clearing persisted notification history -> 0 duplicates.
        svc.lock_book();
        let gen2 = svc.inner.state.lock().unwrap().session_gen;
        assert_ne!(gen2, gen1);
        let sync2 = svc.dispatch_agenda_view(&make_view(&item), scope, gen2, None);
        assert_eq!(sync2.dispatched_count, 0);
        assert_eq!(notifier.sent.lock().unwrap().len(), 1);

        // 3. Simulated app restart (new MobileService with same settings_path) -> still 0 duplicates!
        let notifier2 = Arc::new(RecordingMobileNotifier::default());
        let svc2 = MobileService::new_with_backends(
            settings_path,
            keychain,
            Arc::new(PlatformMobileClipboard),
            notifier2.clone(),
        );
        let gen3 = svc2.inner.state.lock().unwrap().session_gen;
        let sync3 = svc2.dispatch_agenda_view(&make_view(&item), scope, gen3, None);
        assert_eq!(sync3.dispatched_count, 0);
        assert!(notifier2.sent.lock().unwrap().is_empty());

        // 4. Transition upcoming -> overdue notifies once, then lock -> 0 duplicates.
        item.overdue = true;
        let sync4 = svc2.dispatch_agenda_view(&make_view(&item), scope, gen3, None);
        assert_eq!(sync4.dispatched_count, 1);
        assert_eq!(notifier2.sent.lock().unwrap().len(), 1);

        svc2.lock_book();
        let gen4 = svc2.inner.state.lock().unwrap().session_gen;
        let sync5 = svc2.dispatch_agenda_view(&make_view(&item), scope, gen4, None);
        assert_eq!(sync5.dispatched_count, 0);
        assert_eq!(notifier2.sent.lock().unwrap().len(), 1);
    }

    #[test]
    fn focus_loss_during_os_biometric_prompt_preserves_inflight_keychain_unlock() {
        use std::sync::Barrier;

        struct PromptBlockingKeychain {
            entered: Arc<Barrier>,
            release: Arc<Barrier>,
            entry: KeychainEntry,
        }

        impl KeychainBackend for PromptBlockingKeychain {
            fn store(&self, _entry: &KeychainEntry) -> Result<(), KeychainError> {
                Ok(())
            }
            fn load(&self) -> Result<Option<KeychainEntry>, KeychainError> {
                self.entered.wait();
                self.release.wait();
                Ok(Some(self.entry.clone()))
            }
            fn has_entry(&self) -> bool {
                true
            }
            fn clear(&self) -> Result<(), KeychainError> {
                Ok(())
            }
        }

        let dead_listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let dead_port = dead_listener.local_addr().unwrap().port();
        drop(dead_listener);

        let entered = Arc::new(Barrier::new(2));
        let release = Arc::new(Barrier::new(2));
        let keychain = Arc::new(PromptBlockingKeychain {
            entered: Arc::clone(&entered),
            release: Arc::clone(&release),
            entry: KeychainEntry {
                url: format!("https://127.0.0.1:{dead_port}"),
                token: SecretString::new("qa-verify-tok-focus"),
                trusted_cert_pem: include_str!("test_cert.pem").to_string(),
                trust_public_roots: false,
            },
        });
        let tmp = tempfile::tempdir().unwrap();
        let svc = MobileService::new(tmp.path().join("settings.json"), keychain);

        let svc_bg = svc.clone();
        let handle = std::thread::spawn(move || svc_bg.unlock_from_keychain());
        entered.wait();

        // While the OS BiometricPrompt is active over a locked window, focus loss must NOT
        // bump session_gen and sabotage the unlock with `locked`.
        assert!(!svc.lock_book_on_focus_lost());
        release.wait();

        // Unlock proceeded cleanly past the keychain prompt to the network connect step
        // (returning `disconnected` against the closed port, NOT `locked`).
        let err = handle.join().unwrap().unwrap_err();
        assert_eq!(err.code, "disconnected");

        // Once the prompt finishes, focus loss locks again as normal.
        assert!(svc.lock_book_on_focus_lost());
    }
}
