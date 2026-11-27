pub mod keychain;
pub mod platform;
pub mod settings;

use std::collections::{HashMap, HashSet};
use std::fmt;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use caishen_core::{
    about_info, passphrase_accepted, AgendaItem, AgendaKind, PassphraseReject, Session,
};
use caishen_remote::gateway::{self, map_remote_error, RemoteIpcError};
use caishen_remote::{Certificate, Client, RemoteError, SchemaMismatchInfo, SecretString};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_opener::OpenerExt;
use zeroize::Zeroizing;

use crate::keychain::{platform_keychain, KeychainBackend, KeychainEntry, KeychainError};
use crate::platform::{
    enforce_screen_privacy, install_native_lifecycle_hooks, MobileClipboardBackend,
    MobileNotificationDispatcher, PlatformMobileClipboard, PlatformMobileNotifier,
    FORCE_LOCK_EVENT,
};
use crate::settings::{load_settings, save_settings_atomic, DeviceSettings};

/// Connection parameters gathered by the mobile URL-and-token onboarding screen.
#[derive(Debug, Clone)]
pub struct MobileEndpointConfig {
    pub endpoint_url: String,
    pub bearer_token: SecretString,
    pub trusted_certificate: Certificate,
}

/// Connects a phone session to a remote `caishen host` endpoint.
///
/// Phone builds never embed the database engine and cannot create or open local books.
pub fn connect_remote_endpoint(config: MobileEndpointConfig) -> Result<Client, RemoteError> {
    Client::connect(
        &config.endpoint_url,
        config.bearer_token,
        &config.trusted_certificate,
    )
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConnectHostedReq {
    pub url: String,
    pub token: String,
    pub trusted_cert_pem: String,
    #[serde(default)]
    pub save_to_keychain: Option<bool>,
}

impl fmt::Debug for ConnectHostedReq {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ConnectHostedReq")
            .field("url", &self.url)
            .field("token", &"[REDACTED]")
            .field("trusted_cert_pem_len", &self.trusted_cert_pem.len())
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
}

fn format_mobile_notification_text(
    item: &AgendaItem,
    labels: Option<&HashMap<String, String>>,
) -> (String, String) {
    if let Some(map) = labels {
        let title_key = format!("item_title:{}", item.item_key);
        let body_key = format!("item_body:{}", item.item_key);
        if let (Some(t), Some(b)) = (map.get(&title_key), map.get(&body_key)) {
            return (t.clone(), b.clone());
        }
    }
    let default_label = match item.kind {
        AgendaKind::DocumentExpiration => "Document expiration",
        AgendaKind::PolicyRenewal => "Policy renewal",
        AgendaKind::WarrantyDate => "Warranty expiration",
        AgendaKind::WarrantyMileage => "Warranty mileage",
        AgendaKind::PromoRateEnd => "Promo rate ending",
        AgendaKind::SignupBonusDeadline => "Signup bonus deadline",
        AgendaKind::AnnualFeeDue => "Annual fee due",
        AgendaKind::TaxInstallmentDue => "Estimated tax due",
        AgendaKind::RateLockEnd => "Utility rate lock ending",
        AgendaKind::ManualPremiumDue => "Manual premium due",
        AgendaKind::ContributionRoom90 => "Contribution room at 90%",
        AgendaKind::ContributionRoom100 => "Contribution room at 100%",
    };
    let label = labels
        .and_then(|m| m.get(item.kind.as_str()).map(String::as_str))
        .unwrap_or(default_label);
    let due_prefix = labels
        .and_then(|m| m.get("due_prefix").map(String::as_str))
        .unwrap_or("Due");
    let miles_suffix = labels
        .and_then(|m| m.get("miles_remaining").map(String::as_str))
        .unwrap_or("mi remaining");
    let percent_suffix = labels
        .and_then(|m| m.get("percent_used").map(String::as_str))
        .unwrap_or("% used");

    let title = format!("{label}: {}", item.title);
    let mut parts = Vec::new();
    if let Some(sub) = item.subtitle.as_deref() {
        parts.push(sub.to_string());
    }
    if let Some(due) = item.due_on {
        parts.push(format!("{due_prefix} {due}"));
    }
    if let Some(miles) = item.remaining_miles {
        if item.kind == AgendaKind::WarrantyMileage {
            parts.push(format!("{miles} {miles_suffix}"));
        }
    }
    if let Some(bps) = item.percent_used_bps {
        parts.push(format!("{}{percent_suffix}", bps / 100));
    }
    let body = if parts.is_empty() {
        item.title.clone()
    } else {
        parts.join(" · ")
    };
    (title, body)
}

struct MobileServiceInner {
    state: Mutex<MobileState>,
    dispatched_agenda_keys: Mutex<(u64, HashSet<String>)>,
    settings_lock: Mutex<()>,
    settings_path: PathBuf,
    keychain: Arc<dyn KeychainBackend>,
    clipboard: Arc<dyn MobileClipboardBackend>,
    notifier: Arc<dyn MobileNotificationDispatcher>,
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
        Self {
            inner: Arc::new(MobileServiceInner {
                state: Mutex::new(MobileState::default()),
                dispatched_agenda_keys: Mutex::new((0, HashSet::new())),
                settings_lock: Mutex::new(()),
                settings_path,
                keychain,
                clipboard,
                notifier,
            }),
        }
    }

    fn clear_dispatched_agenda_keys(&self) {
        let mut guard = self
            .inner
            .dispatched_agenda_keys
            .lock()
            .expect("mobile agenda keys lock poisoned");
        guard.0 = guard.0.wrapping_add(1);
        guard.1.clear();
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

    pub fn save_device_settings(&self, settings: DeviceSettings) -> Result<(), RemoteIpcError> {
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
        let guard = self.inner.state.lock().expect("mobile state lock poisoned");
        Ok(self.build_status(&guard))
    }

    fn build_status(&self, guard: &MobileState) -> BookStatusDto {
        let keychain_has_token = self.inner.keychain.has_entry();
        let Some(ref client) = guard.remote else {
            return BookStatusDto {
                unlocked: false,
                path: None,
                time_zone: None,
                idle_minutes: 5,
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

    /// Connects to a hosted `caishen host` endpoint using bearer token + pinned certificate.
    /// Stores the token in the OS-unlock-gated keychain when `save_to_keychain` is not `false`.
    pub fn connect_hosted(&self, req: ConnectHostedReq) -> Result<BookStatusDto, RemoteIpcError> {
        let started_gen = self
            .inner
            .state
            .lock()
            .expect("mobile state lock poisoned")
            .session_gen;
        let token = SecretString::new(req.token);
        let cert = Certificate::from_pem(&req.trusted_cert_pem);
        let res = Client::connect(&req.url, token.clone(), &cert);

        let mut should_clear_agenda = false;
        let out = {
            let mut guard = self.inner.state.lock().expect("mobile state lock poisoned");
            if guard.session_gen != started_gen {
                return Err(RemoteIpcError::new("locked"));
            }
            match res {
                Ok(client) => {
                    if req.save_to_keychain.unwrap_or(true) {
                        let entry = KeychainEntry {
                            url: client.url().to_string(),
                            token,
                            trusted_cert_pem: req.trusted_cert_pem,
                        };
                        self.inner.keychain.store(&entry).map_err(map_keychain_error)?;
                    }
                    guard.session_gen = guard.session_gen.wrapping_add(1);
                    guard.host_url = Some(client.url().to_string());
                    guard.remote = Some(client);
                    guard.disconnected = false;
                    should_clear_agenda = true;
                    Ok(self.build_status(&guard))
                }
                Err(RemoteError::Disconnected) => {
                    guard.session_gen = guard.session_gen.wrapping_add(1);
                    guard.remote = None;
                    guard.host_url = Some(req.url.trim().to_string());
                    guard.disconnected = true;
                    should_clear_agenda = true;
                    Err(RemoteIpcError::new("disconnected"))
                }
                Err(err) => {
                    guard.remote = None;
                    guard.disconnected = false;
                    Err(map_remote_error(err))
                }
            }
        };
        if should_clear_agenda {
            self.clear_dispatched_agenda_keys();
        }
        out
    }

    /// Unlocks a saved mobile connection from the OS user-presence-gated keychain.
    ///
    /// Takes NO caller-supplied boolean: authentication is strictly enforced by the OS keychain
    /// backend (Android Keystore `setUserAuthenticationRequired(true)` / iOS Keychain
    /// `kSecAccessControlUserPresence`). A silent resume is NEVER an unlock (`SPEC.md` §5).
    pub fn unlock_from_keychain(&self) -> Result<BookStatusDto, RemoteIpcError> {
        let started_gen = self
            .inner
            .state
            .lock()
            .expect("mobile state lock poisoned")
            .session_gen;
        let entry = match self.inner.keychain.load() {
            Ok(Some(e)) => e,
            Ok(None) => return Err(RemoteIpcError::new("unauthorized")),
            Err(err) => return Err(map_keychain_error(err)),
        };

        let cert = Certificate::from_pem(&entry.trusted_cert_pem);
        let res = Client::connect(&entry.url, entry.token, &cert);

        let mut should_clear_agenda = false;
        let out = {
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
                    should_clear_agenda = true;
                    Ok(self.build_status(&guard))
                }
                Err(RemoteError::Disconnected) => {
                    guard.session_gen = guard.session_gen.wrapping_add(1);
                    guard.remote = None;
                    guard.host_url = Some(entry.url);
                    guard.disconnected = true;
                    should_clear_agenda = true;
                    Err(RemoteIpcError::new("disconnected"))
                }
                Err(err) => {
                    guard.remote = None;
                    guard.disconnected = false;
                    Err(map_remote_error(err))
                }
            }
        };
        if should_clear_agenda {
            self.clear_dispatched_agenda_keys();
        }
        out
    }

    /// Wipes any saved keychain token and drops the active client session.
    pub fn clear_mobile_keychain_token(&self) -> Result<(), RemoteIpcError> {
        {
            let mut guard = self.inner.state.lock().expect("mobile state lock poisoned");
            guard.session_gen = guard.session_gen.wrapping_add(1);
            guard.remote = None;
            guard.host_url = None;
            guard.disconnected = false;
        }
        self.clear_dispatched_agenda_keys();
        self.inner.keychain.clear().map_err(map_keychain_error)
    }

    /// Locks the phone session immediately without blocking behind in-flight network RPCs.
    ///
    /// Drops the in-memory `Client` + zeroized token, invalidates any in-flight RPCs via
    /// `session_gen`, and clears agenda notification deduplication state.
    pub fn lock_book(&self) {
        {
            let mut guard = self.inner.state.lock().expect("mobile state lock poisoned");
            guard.session_gen = guard.session_gen.wrapping_add(1);
            guard.remote = None;
            guard.disconnected = false;
        }
        self.clear_dispatched_agenda_keys();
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
        let val = match gateway::dispatch(
            &client,
            &Session::new(),
            "reveal_secret",
            json!({ "req": req }),
        ) {
            Ok(v) => v,
            Err(err) => {
                if err.code == "disconnected" {
                    let mut cleared = false;
                    {
                        let mut guard = self.inner.state.lock().expect("mobile state lock poisoned");
                        if guard.session_gen == started_gen {
                            guard.session_gen = guard.session_gen.wrapping_add(1);
                            guard.remote = None;
                            guard.disconnected = true;
                            cleared = true;
                        }
                    }
                    if cleared {
                        self.clear_dispatched_agenda_keys();
                    }
                }
                return Err(err);
            }
        };
        let Some(secret_str) = val.get("value").and_then(Value::as_str) else {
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
                "clear_after_seconds": 30,
            }));
        };
        let secret = Zeroizing::new(secret_str.to_string());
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
            "clear_after_seconds": 30,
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
        let view = match gateway::fetch_agenda_view(&client, as_of.as_deref()) {
            Ok(v) => v,
            Err(err) => {
                if err.code == "disconnected" {
                    let mut cleared = false;
                    {
                        let mut guard = self.inner.state.lock().expect("mobile state lock poisoned");
                        if guard.session_gen == started_gen {
                            guard.session_gen = guard.session_gen.wrapping_add(1);
                            guard.remote = None;
                            guard.disconnected = true;
                            cleared = true;
                        }
                    }
                    if cleared {
                        self.clear_dispatched_agenda_keys();
                    }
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

        let evaluated_count = view.items.len();
        if !view.settings.notifications_enabled {
            return Ok(json!({
                "notifications_enabled": false,
                "evaluated_count": evaluated_count,
                "dispatched_count": 0,
                "dispatched_keys": Vec::<String>::new(),
            }));
        }

        let mut dispatched_keys = Vec::new();
        for item in &view.items {
            let still_same_session = self
                .inner
                .state
                .lock()
                .expect("mobile state lock poisoned")
                .session_gen
                == started_gen;
            if !still_same_session {
                break;
            }
            let claimed_epoch = {
                let mut keys = self
                    .inner
                    .dispatched_agenda_keys
                    .lock()
                    .expect("mobile agenda keys lock poisoned");
                if !keys.1.insert(item.item_key.clone()) {
                    continue;
                }
                keys.0
            };
            let (title, body) = format_mobile_notification_text(item, labels.as_ref());
            // ZERO locks held during OS notification dispatch.
            match self.inner.notifier.send(&item.item_key, &title, &body) {
                Ok(()) => {
                    let still_same_session = self
                        .inner
                        .state
                        .lock()
                        .expect("mobile state lock poisoned")
                        .session_gen
                        == started_gen;
                    if still_same_session {
                        dispatched_keys.push(item.item_key.clone());
                    } else {
                        let mut keys = self
                            .inner
                            .dispatched_agenda_keys
                            .lock()
                            .expect("mobile agenda keys lock poisoned");
                        if keys.0 == claimed_epoch {
                            keys.1.remove(&item.item_key);
                        }
                        break;
                    }
                }
                Err(_) => {
                    let mut keys = self
                        .inner
                        .dispatched_agenda_keys
                        .lock()
                        .expect("mobile agenda keys lock poisoned");
                    if keys.0 == claimed_epoch {
                        keys.1.remove(&item.item_key);
                    }
                }
            }
        }

        Ok(json!({
            "notifications_enabled": true,
            "evaluated_count": evaluated_count,
            "dispatched_count": dispatched_keys.len(),
            "dispatched_keys": dispatched_keys,
        }))
    }

    /// Dispatches any register/read/edit command through the connected remote client WITHOUT
    /// holding the `MobileService.state` mutex across blocking HTTP I/O (`H2`).
    pub fn dispatch_hosted(&self, command: &str, args: Value) -> Result<Value, RemoteIpcError> {
        if command == "get_about_info" {
            return Ok(serde_json::to_value(about_info()).unwrap());
        }
        let (client, started_gen) = self.snapshot_client()?;
        let res = gateway::dispatch(&client, &Session::new(), command, args);

        let mut should_clear_agenda = false;
        let out = {
            let mut guard = self.inner.state.lock().expect("mobile state lock poisoned");
            if guard.session_gen != started_gen {
                return Err(RemoteIpcError::new("locked"));
            }
            match res {
                Ok(val) => {
                    if command == "update_agenda_settings" {
                        should_clear_agenda = true;
                    }
                    Ok(val)
                }
                Err(err) => {
                    if err.code == "disconnected" {
                        guard.session_gen = guard.session_gen.wrapping_add(1);
                        guard.remote = None;
                        guard.disconnected = true;
                        should_clear_agenda = true;
                    }
                    Err(err)
                }
            }
        };
        if should_clear_agenda {
            self.clear_dispatched_agenda_keys();
        }
        out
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
    let trimmed = url.trim();
    if trimmed.is_empty() || trimmed.chars().any(char::is_control) {
        return Err(RemoteIpcError::new("invalid_url"));
    }
    let lower = trimmed.to_ascii_lowercase();
    let rest = if let Some(r) = lower.strip_prefix("https://") {
        r
    } else if let Some(r) = lower.strip_prefix("http://") {
        r
    } else {
        return Err(RemoteIpcError::new("invalid_url"));
    };
    let host = rest.split('/').next().unwrap_or("");
    if host.is_empty() || host.chars().any(char::is_whitespace) {
        return Err(RemoteIpcError::new("invalid_url"));
    }
    Ok(trimmed.to_string())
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

#[tauri::command(rename_all = "snake_case")]
async fn clear_mobile_keychain_token(
    window: WebviewWindow,
    state: State<'_, MobileService>,
) -> Result<(), RemoteIpcError> {
    enforce_screen_privacy(&window);
    run_blocking(state, |svc| svc.clear_mobile_keychain_token()).await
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

#[tauri::command(rename_all = "snake_case")]
async fn parse_money_input(
    state: State<'_, MobileService>,
    input: String,
    currency_code: String,
) -> Result<Value, RemoteIpcError> {
    run_blocking(state, move |svc| {
        svc.dispatch_hosted(
            "parse_money_input",
            json!({ "input": input, "currency_code": currency_code }),
        )
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
async fn search_book(
    state: State<'_, MobileService>,
    query: String,
) -> Result<Value, RemoteIpcError> {
    run_blocking(state, move |svc| {
        svc.dispatch_hosted("search_book", json!({ "query": query }))
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
async fn list_account_subtypes(
    state: State<'_, MobileService>,
    account_kind: Option<String>,
) -> Result<Value, RemoteIpcError> {
    run_blocking(state, move |svc| {
        svc.dispatch_hosted(
            "list_account_subtypes",
            json!({ "account_kind": account_kind }),
        )
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
async fn revise_snapshot(
    state: State<'_, MobileService>,
    as_of: String,
) -> Result<Value, RemoteIpcError> {
    run_blocking(state, move |svc| {
        svc.dispatch_hosted("revise_snapshot", json!({ "as_of": as_of }))
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
async fn set_include_entities(
    state: State<'_, MobileService>,
    include: bool,
) -> Result<Value, RemoteIpcError> {
    run_blocking(state, move |svc| {
        svc.dispatch_hosted("set_include_entities", json!({ "include": include }))
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
async fn get_budget_view(
    state: State<'_, MobileService>,
    year: i32,
    month: u8,
) -> Result<Value, RemoteIpcError> {
    run_blocking(state, move |svc| {
        svc.dispatch_hosted("get_budget_view", json!({ "year": year, "month": month }))
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
async fn get_agenda(
    state: State<'_, MobileService>,
    as_of: Option<String>,
    person_id: Option<i64>,
) -> Result<Value, RemoteIpcError> {
    run_blocking(state, move |svc| {
        svc.dispatch_hosted(
            "get_agenda",
            json!({ "as_of": as_of, "person_id": person_id }),
        )
    })
    .await
}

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

#[tauri::command(rename_all = "snake_case")]
async fn list_custom_column_defs(
    state: State<'_, MobileService>,
    register: Option<String>,
) -> Result<Value, RemoteIpcError> {
    run_blocking(state, move |svc| {
        svc.dispatch_hosted("list_custom_column_defs", json!({ "register": register }))
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
async fn list_custom_column_values(
    state: State<'_, MobileService>,
    register: String,
    record_id: Option<i64>,
) -> Result<Value, RemoteIpcError> {
    run_blocking(state, move |svc| {
        svc.dispatch_hosted(
            "list_custom_column_values",
            json!({ "register": register, "record_id": record_id }),
        )
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
async fn list_attachments_meta(
    state: State<'_, MobileService>,
    record_table: Option<String>,
    record_id: Option<i64>,
) -> Result<Value, RemoteIpcError> {
    run_blocking(state, move |svc| {
        svc.dispatch_hosted(
            "list_attachments_meta",
            json!({ "record_table": record_table, "record_id": record_id }),
        )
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
                window.state::<MobileService>().lock_book();
                if let Some(wv) = window.app_handle().get_webview_window(window.label()) {
                    enforce_screen_privacy(&wv);
                }
                let _ = window.app_handle().emit(FORCE_LOCK_EVENT, ());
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
            hosted_request_backup,
            list_people,
            create_person,
            list_accounts,
            create_account,
            needs_review,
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
            backup_book,
            list_exportable_registers,
            export_register_csv,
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
            })
            .unwrap();
        assert!(svc.book_status().unwrap().keychain_has_token);

        // Silent resume (OS auth not approved) is REFUSED — no IPC boolean can bypass it!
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
}
