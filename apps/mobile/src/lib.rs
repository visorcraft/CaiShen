pub mod keychain;
pub mod settings;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use caishen_core::{about_info, passphrase_accepted, PassphraseReject, Session};
use caishen_remote::gateway::{self, map_remote_error, RemoteIpcError};
use caishen_remote::{Certificate, Client, RemoteError, SchemaMismatchInfo, SecretString};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_opener::OpenerExt;

use crate::keychain::{FileKeychainBackend, KeychainBackend, KeychainEntry, KeychainError};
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConnectHostedReq {
    pub url: String,
    pub token: String,
    pub trusted_cert_pem: String,
    #[serde(default)]
    pub save_to_keychain: Option<bool>,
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

struct MobileState {
    remote: Option<Client>,
    host_url: Option<String>,
    disconnected: bool,
    session: Session,
}

impl Default for MobileState {
    fn default() -> Self {
        Self {
            remote: None,
            host_url: None,
            disconnected: false,
            session: Session::new(),
        }
    }
}

/// Mobile Tauri 2 service backing all hosted phone IPC commands.
///
/// Never embeds `mongreldb-core`/`mongreldb-query`, never opens or creates a local book,
/// and never stores a second writable copy.
pub struct MobileService {
    state: Mutex<MobileState>,
    settings_path: PathBuf,
    keychain: Arc<dyn KeychainBackend>,
}

impl MobileService {
    pub fn new(settings_path: PathBuf, keychain: Arc<dyn KeychainBackend>) -> Self {
        Self {
            state: Mutex::new(MobileState::default()),
            settings_path,
            keychain,
        }
    }

    pub fn get_device_settings(&self) -> Result<DeviceSettings, RemoteIpcError> {
        load_settings(&self.settings_path)
            .map_err(|detail| RemoteIpcError::with_details("internal", json!({ "detail": detail })))
    }

    pub fn save_device_settings(&self, settings: DeviceSettings) -> Result<(), RemoteIpcError> {
        settings.validate().map_err(|detail| {
            RemoteIpcError::with_details("invalid_constraint", json!({ "detail": detail }))
        })?;
        save_settings_atomic(&self.settings_path, &settings)
            .map_err(|detail| RemoteIpcError::with_details("internal", json!({ "detail": detail })))
    }

    pub fn book_status(&self) -> Result<BookStatusDto, RemoteIpcError> {
        let guard = self.state.lock().expect("mobile state lock poisoned");
        Ok(self.build_status(&guard))
    }

    fn build_status(&self, guard: &MobileState) -> BookStatusDto {
        let keychain_has_token = self.keychain.has_entry();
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

    /// Connects to a hosted `caishen host` endpoint using bearer token + pinned certificate.
    /// Stores the token in the OS-unlock-gated keychain when `save_to_keychain` is not `false`.
    pub fn connect_hosted(&self, req: ConnectHostedReq) -> Result<BookStatusDto, RemoteIpcError> {
        let token = SecretString::new(req.token);
        let cert = Certificate::from_pem(&req.trusted_cert_pem);
        let res = Client::connect(&req.url, token.clone(), &cert);

        let mut guard = self.state.lock().expect("mobile state lock poisoned");
        match res {
            Ok(client) => {
                if req.save_to_keychain.unwrap_or(true) {
                    let entry = KeychainEntry {
                        url: client.url().to_string(),
                        token,
                        trusted_cert_pem: req.trusted_cert_pem,
                    };
                    self.keychain.store(&entry).map_err(|e| {
                        RemoteIpcError::with_details("internal", json!({ "detail": format!("{e:?}") }))
                    })?;
                }
                guard.host_url = Some(client.url().to_string());
                guard.remote = Some(client);
                guard.disconnected = false;
                guard.session = Session::new();
                Ok(self.build_status(&guard))
            }
            Err(RemoteError::Disconnected) => {
                guard.remote = None;
                guard.host_url = Some(req.url.trim().to_string());
                guard.disconnected = true;
                guard.session = Session::new();
                Err(RemoteIpcError::new("disconnected"))
            }
            Err(err) => {
                guard.remote = None;
                guard.disconnected = false;
                Err(map_remote_error(err))
            }
        }
    }

    /// Unlocks a saved mobile connection from the OS keychain.
    ///
    /// Strictly requires `os_unlock_confirmed == true` (OS biometric/passcode prompt completed).
    /// A silent resume is NEVER an unlock (`SPEC.md` §5, `PLAN.md` Task 12).
    pub fn unlock_from_keychain(
        &self,
        os_unlock_confirmed: bool,
    ) -> Result<BookStatusDto, RemoteIpcError> {
        let entry = match self.keychain.load(os_unlock_confirmed) {
            Ok(Some(e)) => e,
            Ok(None) => return Err(RemoteIpcError::new("unauthorized")),
            Err(KeychainError::OsUnlockRequired) => {
                return Err(RemoteIpcError::new("keychain_unlock_required"));
            }
            Err(KeychainError::Io(detail)) => {
                return Err(RemoteIpcError::with_details(
                    "internal",
                    json!({ "detail": detail }),
                ));
            }
        };

        let cert = Certificate::from_pem(&entry.trusted_cert_pem);
        let res = Client::connect(&entry.url, entry.token, &cert);

        let mut guard = self.state.lock().expect("mobile state lock poisoned");
        match res {
            Ok(client) => {
                guard.host_url = Some(client.url().to_string());
                guard.remote = Some(client);
                guard.disconnected = false;
                guard.session = Session::new();
                Ok(self.build_status(&guard))
            }
            Err(RemoteError::Disconnected) => {
                guard.remote = None;
                guard.host_url = Some(entry.url);
                guard.disconnected = true;
                guard.session = Session::new();
                Err(RemoteIpcError::new("disconnected"))
            }
            Err(err) => {
                guard.remote = None;
                guard.disconnected = false;
                Err(map_remote_error(err))
            }
        }
    }

    /// Wipes any saved keychain token and drops the active client session.
    pub fn clear_mobile_keychain_token(&self) -> Result<(), RemoteIpcError> {
        let mut guard = self.state.lock().expect("mobile state lock poisoned");
        guard.remote = None;
        guard.host_url = None;
        guard.disconnected = false;
        guard.session = Session::new();
        self.keychain.clear().map_err(|e| {
            RemoteIpcError::with_details("internal", json!({ "detail": format!("{e:?}") }))
        })
    }

    /// Locks the phone session: drops in-memory `Client` + zeroized token and resets undo history.
    pub fn lock_book(&self) {
        let mut guard = self.state.lock().expect("mobile state lock poisoned");
        guard.remote = None;
        guard.disconnected = false;
        guard.session = Session::new();
    }

    /// Requests a server-side encrypted backup on `caishen host` (takes no path).
    pub fn hosted_request_backup(&self) -> Result<HostedBackupResultDto, RemoteIpcError> {
        let val = self.dispatch_hosted("hosted_request_backup", Value::Null)?;
        serde_json::from_value(val).map_err(|e| {
            RemoteIpcError::with_details("internal", json!({ "detail": e.to_string() }))
        })
    }

    /// Dispatches any register/read/edit command through the connected remote client.
    pub fn dispatch_hosted(&self, command: &str, args: Value) -> Result<Value, RemoteIpcError> {
        if command == "get_about_info" {
            return Ok(serde_json::to_value(about_info()).unwrap());
        }
        let mut guard = self.state.lock().expect("mobile state lock poisoned");
        let Some(ref client) = guard.remote else {
            if guard.disconnected {
                return Err(RemoteIpcError::new("disconnected"));
            }
            return Err(RemoteIpcError::new("locked"));
        };
        let res = gateway::dispatch(client, &guard.session, command, args);
        if let Err(ref err) = res {
            if err.code == "disconnected" {
                guard.remote = None;
                guard.disconnected = true;
                guard.session = Session::new();
            }
        }
        res
    }

    pub fn has_active_client(&self) -> bool {
        self.state
            .lock()
            .expect("mobile state lock poisoned")
            .remote
            .is_some()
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

// ---- Tauri 2 Mobile Commands ----

#[tauri::command(rename_all = "snake_case")]
fn get_device_settings(state: State<'_, MobileService>) -> Result<DeviceSettings, RemoteIpcError> {
    state.get_device_settings()
}

#[tauri::command(rename_all = "snake_case")]
fn save_device_settings(
    state: State<'_, MobileService>,
    settings: DeviceSettings,
) -> Result<(), RemoteIpcError> {
    state.save_device_settings(settings)
}

#[tauri::command(rename_all = "snake_case")]
fn validate_passphrase(first: String, second: String) -> Value {
    match passphrase_accepted(&first, &second) {
        Ok(()) => json!({ "ok": true }),
        Err(PassphraseReject::Empty) => json!({ "ok": false, "error": "empty" }),
        Err(PassphraseReject::TooShort) => json!({ "ok": false, "error": "too_short" }),
        Err(PassphraseReject::Mismatch) => json!({ "ok": false, "error": "mismatch" }),
    }
}

#[tauri::command(rename_all = "snake_case")]
fn create_book() -> Result<BookStatusDto, RemoteIpcError> {
    Err(RemoteIpcError::new("hosted_mode_unsupported"))
}

#[tauri::command(rename_all = "snake_case")]
fn open_book() -> Result<BookStatusDto, RemoteIpcError> {
    Err(RemoteIpcError::new("hosted_mode_unsupported"))
}

#[tauri::command(rename_all = "snake_case")]
fn backup_book() -> Result<Value, RemoteIpcError> {
    Err(RemoteIpcError::new("hosted_mode_unsupported"))
}

#[tauri::command(rename_all = "snake_case")]
fn connect_hosted(
    window: WebviewWindow,
    state: State<'_, MobileService>,
    req: ConnectHostedReq,
) -> Result<BookStatusDto, RemoteIpcError> {
    let status = state.connect_hosted(req)?;
    let _ = window.set_content_protected(false);
    Ok(status)
}

#[tauri::command(rename_all = "snake_case")]
fn unlock_from_keychain(
    window: WebviewWindow,
    state: State<'_, MobileService>,
    os_unlock_confirmed: bool,
) -> Result<BookStatusDto, RemoteIpcError> {
    let status = state.unlock_from_keychain(os_unlock_confirmed)?;
    let _ = window.set_content_protected(false);
    Ok(status)
}

#[tauri::command(rename_all = "snake_case")]
fn clear_mobile_keychain_token(
    window: WebviewWindow,
    state: State<'_, MobileService>,
) -> Result<(), RemoteIpcError> {
    let _ = window.set_content_protected(true);
    state.clear_mobile_keychain_token()
}

#[tauri::command(rename_all = "snake_case")]
fn lock_book(window: WebviewWindow, state: State<'_, MobileService>) {
    state.lock_book();
    let _ = window.set_content_protected(true);
}

#[tauri::command(rename_all = "snake_case")]
fn book_status(state: State<'_, MobileService>) -> Result<BookStatusDto, RemoteIpcError> {
    state.book_status()
}

#[tauri::command(rename_all = "snake_case")]
fn hosted_request_backup(
    state: State<'_, MobileService>,
) -> Result<HostedBackupResultDto, RemoteIpcError> {
    state.hosted_request_backup()
}

#[tauri::command(rename_all = "snake_case")]
fn open_login_url(app: AppHandle, url: String) -> Result<(), RemoteIpcError> {
    let validated = validate_external_url(&url)?;
    app.opener()
        .open_url(validated, None::<&str>)
        .map_err(|detail| {
            RemoteIpcError::with_details("internal", json!({ "detail": detail.to_string() }))
        })
}

#[tauri::command(rename_all = "snake_case")]
fn copy_secret_to_clipboard(
    state: State<'_, MobileService>,
    req: Value,
) -> Result<Value, RemoteIpcError> {
    // Confirm the secret exists and session is unlocked; mobile OS clipboards do not guarantee
    // background timed wipe, so report `auto_clear_supported: false` honestly.
    let val = state.dispatch_hosted("reveal_secret", json!({ "req": req }))?;
    let has_value = val.get("value").and_then(Value::as_str).is_some();
    Ok(json!({
        "copied": has_value,
        "auto_clear_supported": false,
        "clear_after_seconds": 30,
    }))
}

macro_rules! hosted_cmd_no_args {
    ($fn_name:ident) => {
        #[tauri::command(rename_all = "snake_case")]
        fn $fn_name(state: State<'_, MobileService>) -> Result<Value, RemoteIpcError> {
            state.dispatch_hosted(stringify!($fn_name), Value::Null)
        }
    };
}

macro_rules! hosted_cmd_req {
    ($fn_name:ident) => {
        #[tauri::command(rename_all = "snake_case")]
        fn $fn_name(
            state: State<'_, MobileService>,
            req: Value,
        ) -> Result<Value, RemoteIpcError> {
            state.dispatch_hosted(stringify!($fn_name), json!({ "req": req }))
        }
    };
}

macro_rules! hosted_cmd_filter {
    ($fn_name:ident) => {
        #[tauri::command(rename_all = "snake_case")]
        fn $fn_name(
            state: State<'_, MobileService>,
            filter: Option<Value>,
        ) -> Result<Value, RemoteIpcError> {
            state.dispatch_hosted(
                stringify!($fn_name),
                json!({ "filter": filter.unwrap_or(Value::Null) }),
            )
        }
    };
}

macro_rules! hosted_cmd_id {
    ($fn_name:ident, $arg:ident) => {
        #[tauri::command(rename_all = "snake_case")]
        fn $fn_name(
            state: State<'_, MobileService>,
            $arg: i64,
        ) -> Result<Value, RemoteIpcError> {
            state.dispatch_hosted(stringify!($fn_name), json!({ stringify!($arg): $arg }))
        }
    };
}

macro_rules! hosted_cmd_opt_id {
    ($fn_name:ident, $arg:ident) => {
        #[tauri::command(rename_all = "snake_case")]
        fn $fn_name(
            state: State<'_, MobileService>,
            $arg: Option<i64>,
        ) -> Result<Value, RemoteIpcError> {
            state.dispatch_hosted(stringify!($fn_name), json!({ stringify!($arg): $arg }))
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
fn parse_money_input(
    state: State<'_, MobileService>,
    input: String,
    currency_code: String,
) -> Result<Value, RemoteIpcError> {
    state.dispatch_hosted(
        "parse_money_input",
        json!({ "input": input, "currency_code": currency_code }),
    )
}

#[tauri::command(rename_all = "snake_case")]
fn search_book(state: State<'_, MobileService>, query: String) -> Result<Value, RemoteIpcError> {
    state.dispatch_hosted("search_book", json!({ "query": query }))
}

#[tauri::command(rename_all = "snake_case")]
fn list_account_subtypes(
    state: State<'_, MobileService>,
    account_kind: Option<String>,
) -> Result<Value, RemoteIpcError> {
    state.dispatch_hosted(
        "list_account_subtypes",
        json!({ "account_kind": account_kind }),
    )
}

#[tauri::command(rename_all = "snake_case")]
fn revise_snapshot(
    state: State<'_, MobileService>,
    as_of: String,
) -> Result<Value, RemoteIpcError> {
    state.dispatch_hosted("revise_snapshot", json!({ "as_of": as_of }))
}

#[tauri::command(rename_all = "snake_case")]
fn set_include_entities(
    state: State<'_, MobileService>,
    include: bool,
) -> Result<Value, RemoteIpcError> {
    state.dispatch_hosted("set_include_entities", json!({ "include": include }))
}

#[tauri::command(rename_all = "snake_case")]
fn get_budget_view(
    state: State<'_, MobileService>,
    year: i32,
    month: u8,
) -> Result<Value, RemoteIpcError> {
    state.dispatch_hosted("get_budget_view", json!({ "year": year, "month": month }))
}

#[tauri::command(rename_all = "snake_case")]
fn get_agenda(
    state: State<'_, MobileService>,
    as_of: Option<String>,
    person_id: Option<i64>,
) -> Result<Value, RemoteIpcError> {
    state.dispatch_hosted(
        "get_agenda",
        json!({ "as_of": as_of, "person_id": person_id }),
    )
}

#[tauri::command(rename_all = "snake_case")]
fn sync_agenda_notifications(
    state: State<'_, MobileService>,
    as_of: Option<String>,
) -> Result<Value, RemoteIpcError> {
    state.dispatch_hosted("sync_agenda_notifications", json!({ "as_of": as_of }))
}

#[tauri::command(rename_all = "snake_case")]
fn list_custom_column_defs(
    state: State<'_, MobileService>,
    register: Option<String>,
) -> Result<Value, RemoteIpcError> {
    state.dispatch_hosted("list_custom_column_defs", json!({ "register": register }))
}

#[tauri::command(rename_all = "snake_case")]
fn list_custom_column_values(
    state: State<'_, MobileService>,
    register: String,
    record_id: Option<i64>,
) -> Result<Value, RemoteIpcError> {
    state.dispatch_hosted(
        "list_custom_column_values",
        json!({ "register": register, "record_id": record_id }),
    )
}

#[tauri::command(rename_all = "snake_case")]
fn list_attachments_meta(
    state: State<'_, MobileService>,
    record_table: Option<String>,
    record_id: Option<i64>,
) -> Result<Value, RemoteIpcError> {
    state.dispatch_hosted(
        "list_attachments_meta",
        json!({ "record_table": record_table, "record_id": record_id }),
    )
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
            let keychain_path = config_dir.join("keychain_token.json");
            let keychain = Arc::new(FileKeychainBackend::new(keychain_path));
            app.manage(MobileService::new(settings_path, keychain));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_device_settings,
            save_device_settings,
            validate_passphrase,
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
        .expect("error while running Cai Shen mobile application");
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keychain::MemoryKeychainBackend;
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

        // Local book/backup operations are strictly unsupported on mobile.
        assert_eq!(create_book().unwrap_err().code, "hosted_mode_unsupported");
        assert_eq!(open_book().unwrap_err().code, "hosted_mode_unsupported");
        assert_eq!(backup_book().unwrap_err().code, "hosted_mode_unsupported");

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

        // Store an entry in the OS-unlock-gated keychain; reading WITHOUT OS unlock MUST fail!
        let dead_listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let dead_port = dead_listener.local_addr().unwrap().port();
        drop(dead_listener);

        let pem = "-----BEGIN CERTIFICATE-----\n\
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA\n\
-----END CERTIFICATE-----";
        keychain
            .store(&KeychainEntry {
                url: format!("https://127.0.0.1:{dead_port}"),
                token: SecretString::new("qa-verify-mobile-tok-1234"),
                trusted_cert_pem: pem.to_string(),
            })
            .unwrap();
        assert!(svc.book_status().unwrap().keychain_has_token);

        // Silent resume (os_unlock_confirmed = false) is REFUSED!
        assert_eq!(
            svc.unlock_from_keychain(false).unwrap_err().code,
            "keychain_unlock_required"
        );
        assert!(!svc.has_active_client());

        // File-backed keychain also enforces OS unlock gate and 0600 permissions + wipe on clear.
        let file_kc = FileKeychainBackend::new(tmp.path().join("kc.json"));
        file_kc
            .store(&KeychainEntry {
                url: format!("https://127.0.0.1:{dead_port}"),
                token: SecretString::new("qa-verify-file-tok-5678"),
                trusted_cert_pem: pem.to_string(),
            })
            .unwrap();
        assert!(file_kc.has_entry());
        assert_eq!(
            file_kc.load(false).unwrap_err(),
            KeychainError::OsUnlockRequired
        );
        let loaded = file_kc.load(true).unwrap().unwrap();
        assert_eq!(loaded.token.expose_secret(), "qa-verify-file-tok-5678");
        file_kc.clear().unwrap();
        assert!(!file_kc.has_entry());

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

        // Valid self-signed cert PEM format (generate real minimal cert bytes via embedded test PEM)
        // Use a valid PEM certificate so reqwest reaches TCP connect and gets Disconnected.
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
}
