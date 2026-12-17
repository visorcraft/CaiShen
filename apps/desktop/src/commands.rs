use std::fmt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use caishen_core::{
    book_schema, is_investment_kind, is_retirement_or_education_kind, passphrase_accepted,
    AccountRow, AccountSubtypeRecord, BalanceEdit, BeneficiaryInput, BeneficiaryRecord,
    BenefitsRecord, Book, BookError, Bucket, CurrencyRecord, Date, ExpectedInflowDetail,
    ExpectedInflowStatus, Footer, InvestmentRow, LiveNetWorth, LoanDetailInput, LoanRow,
    MoneyError, NavCounts, NewAccount, NewBenefitsRecord, NewPerson, NewProperty, NewQuote, PassphraseReject,
    PersonRecord, PropertyFooter, PropertyRow, PropertyValueEdit, QuoteEntry, ReceivableDetail,
    RegisterFilter, RetirementEducationDetailInput, RetirementEducationDetailRecord,
    RetirementEducationRow, SaveBalance, SaveOutcome, SearchHit, Session, SnapshotDetail,
    SnapshotOrigin, SortDirection, Staleness, UndoOutcome, UpdateBenefitsRecord, UpdateProperty,
    Uuid, INVESTMENT_KINDS, RETIREMENT_EDUCATION_KINDS,
};
use caishen_remote::gateway::{self, map_remote_error, RemoteIpcError};
use caishen_remote::{
    parse_user_money_input, validate_external_url as validate_external_url_shared,
    AgendaNotificationStore, Certificate, Client, RemoteError, SchemaMismatchInfo, SecretString,
    TlsTrust,
};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_opener::OpenerExt;
use zeroize::{Zeroize, Zeroizing};

use crate::settings::{load_settings, save_settings_atomic, DeviceSettings};

/// Default clipboard auto-clear duration in seconds (`SPEC.md` section 17, `PLAN.md` Task 7).
pub const CLIPBOARD_CLEAR_SECONDS: u64 = crate::settings::DEFAULT_CLIPBOARD_CLEAR_SECONDS as u64;

/// Structured IPC error payload mapped to localized Fluent keys on the frontend.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IpcError {
    pub code: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<Value>,
}

impl IpcError {
    pub fn new(code: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            details: None,
        }
    }

    pub fn with_details(code: impl Into<String>, details: Value) -> Self {
        Self {
            code: code.into(),
            details: Some(details),
        }
    }
}

fn map_passphrase_code(err: PassphraseReject) -> &'static str {
    match err {
        PassphraseReject::Empty => "empty",
        PassphraseReject::TooShort => "too_short",
        PassphraseReject::Mismatch => "mismatch",
    }
}

pub fn map_book_error(err: BookError) -> IpcError {
    match err {
        BookError::Passphrase(p) => IpcError::new(map_passphrase_code(p)),
        BookError::LossNotAcknowledged => IpcError::new("loss_not_acknowledged"),
        BookError::WrongPassphrase => IpcError::new("wrong_passphrase"),
        BookError::Locked => IpcError::new("locked"),
        BookError::BookBusy => IpcError::new("book_busy"),
        BookError::Conflict => IpcError::new("conflict"),
        BookError::PersonInUse => IpcError::new("person_in_use"),
        BookError::SecretFieldNotFilterable => IpcError::new("secret_field_not_filterable"),
        BookError::InvalidConstraint(kind) => {
            IpcError::with_details("invalid_constraint", json!({ "kind": format!("{kind:?}") }))
        }
        BookError::Migration(detail) => {
            IpcError::with_details("migration", json!({ "detail": detail }))
        }
        BookError::Money(MoneyError::Overflow) => IpcError::new("money_overflow"),
        BookError::Money(MoneyError::BadRatio) => IpcError::new("bad_ratio"),
        BookError::ImportBlockedUnclassified => IpcError::new("import_blocked_unclassified"),
        BookError::ImportBlockedConflict => IpcError::new("import_blocked_conflict"),
        BookError::ImportAlreadyPopulated => IpcError::new("import_already_populated"),
        BookError::ImportParse(detail) => {
            IpcError::with_details("import_parse", json!({ "detail": detail }))
        }
        BookError::Other(detail) => {
            if detail.contains("not found") {
                IpcError::with_details("not_found", json!({ "detail": detail }))
            } else {
                IpcError::with_details("internal", json!({ "detail": detail }))
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PassphraseCheckDto {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateBookReq {
    pub path: String,
    pub passphrase: String,
    pub confirmed: String,
    pub acknowledged_loss: bool,
    pub time_zone: String,
}

impl Drop for CreateBookReq {
    fn drop(&mut self) {
        self.passphrase.zeroize();
        self.confirmed.zeroize();
    }
}

impl fmt::Debug for CreateBookReq {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("CreateBookReq")
            .field("path", &self.path)
            .field("passphrase", &"[REDACTED]")
            .field("confirmed", &"[REDACTED]")
            .field("acknowledged_loss", &self.acknowledged_loss)
            .field("time_zone", &self.time_zone)
            .finish()
    }
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OpenBookReq {
    pub path: String,
    pub passphrase: String,
    #[serde(default)]
    pub remember_passphrase: Option<bool>,
}

impl Drop for OpenBookReq {
    fn drop(&mut self) {
        self.passphrase.zeroize();
    }
}

impl fmt::Debug for OpenBookReq {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("OpenBookReq")
            .field("path", &self.path)
            .field("passphrase", &"[REDACTED]")
            .field("remember_passphrase", &self.remember_passphrase)
            .finish()
    }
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PersonDto {
    pub id: i64,
    pub legal_name: String,
    pub preferred_name: String,
    pub kind: String,
    pub color: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub relationship: Option<String>,
    pub archived: bool,
}

impl From<PersonRecord> for PersonDto {
    fn from(p: PersonRecord) -> Self {
        Self {
            id: p.id,
            legal_name: p.legal_name,
            preferred_name: p.preferred_name,
            kind: p.kind,
            color: p.color.unwrap_or_default(),
            relationship: p.relationship,
            archived: p.archived,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreatePersonReq {
    pub legal_name: String,
    pub preferred_name: String,
    pub kind: String,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub relationship: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct RegisterFilterDto {
    #[serde(default)]
    pub person_id: Option<i64>,
    #[serde(default)]
    pub include_closed: Option<bool>,
    #[serde(default)]
    pub include_entities: Option<bool>,
    #[serde(default)]
    pub kinds: Option<Vec<String>>,
    #[serde(default)]
    pub bucket: Option<String>,
    #[serde(default)]
    pub as_of: Option<String>,
    #[serde(default)]
    pub filter_field: Option<String>,
    #[serde(default)]
    pub filter_value: Option<String>,
    #[serde(default)]
    pub sort_by: Option<String>,
    #[serde(default)]
    pub sort_desc: Option<bool>,
}

impl RegisterFilterDto {
    pub(crate) fn to_core(&self) -> Result<RegisterFilter, IpcError> {
        let bucket = parse_optional_bucket(self.bucket.as_deref())?;
        let as_of = parse_optional_date(self.as_of.as_deref())?;
        Ok(RegisterFilter {
            person_id: self.person_id,
            include_closed: self.include_closed.unwrap_or(false),
            include_entities: self.include_entities,
            kinds: self.kinds.clone(),
            bucket,
            as_of,
            filter_field: self.filter_field.clone(),
            filter_value: self.filter_value.clone(),
            sort_by: self.sort_by.clone(),
            sort_dir: if self.sort_desc.unwrap_or(false) {
                SortDirection::Desc
            } else {
                SortDirection::Asc
            },
            ..Default::default()
        })
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AccountRowDto {
    pub id: i64,
    pub name: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtype: Option<String>,
    pub currency: String,
    pub currency_scale: u32,
    pub bucket: String,
    pub business: bool,
    pub counts_toward_net_worth: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub opened_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub closed_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_checked: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub balance_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub converted_balance_minor: Option<String>,
    pub staleness: String,
    pub version: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last4: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account_number: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub credit_limit_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pending_amount_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub annual_fee_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub utilization: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub due_day: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub statement_close_day: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub login_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub login_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub login_username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub has_secret_note: bool,
    pub owner_ids: Vec<i64>,
    pub owner_names: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub primary_owner_color: Option<String>,
    pub is_joint: bool,
}

pub(crate) fn staleness_name(s: Staleness) -> &'static str {
    match s {
        Staleness::Unknown => "unknown",
        Staleness::Fresh => "fresh",
        Staleness::Aging => "aging",
        Staleness::Stale => "stale",
    }
}

impl From<AccountRow> for AccountRowDto {
    fn from(r: AccountRow) -> Self {
        let utilization = r.utilization();
        let mut owners = r.owners.into_iter();
        let mut owner_names = Vec::with_capacity(owners.len());
        let primary_owner_color = if let Some(first) = owners.next() {
            owner_names.push(first.preferred_name);
            first.color
        } else {
            None
        };
        owner_names.extend(owners.map(|o| o.preferred_name));
        Self {
            id: r.id,
            name: r.name,
            kind: r.kind,
            subtype: r.subtype,
            currency: r.currency,
            currency_scale: r.currency_scale,
            bucket: r.bucket.as_str().to_string(),
            business: r.business,
            counts_toward_net_worth: r.counts_toward_net_worth,
            opened_on: r.opened_on.map(|d| d.to_string()),
            closed_on: r.closed_on.map(|d| d.to_string()),
            last_checked: r.last_checked.map(|d| d.to_string()),
            balance_minor: r.balance_minor.map(|v| v.to_string()),
            converted_balance_minor: r.converted_balance_minor.map(|v| v.to_string()),
            staleness: staleness_name(r.staleness).to_string(),
            version: r.version,
            last4: r.last4,
            account_number: None,
            credit_limit_minor: r.credit_limit.map(|v| v.to_string()),
            pending_amount_minor: r.pending_amount.map(|v| v.to_string()),
            annual_fee_minor: r.annual_fee.map(|v| v.to_string()),
            utilization,
            due_day: r.due_day,
            statement_close_day: r.statement_close_day,
            login_id: r.login_id,
            login_url: r.login_url,
            login_username: r.login_username,
            notes: r.notes,
            has_secret_note: r.has_secret_note,
            owner_ids: r.owner_ids,
            owner_names,
            primary_owner_color,
            is_joint: r.is_joint,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FooterDto {
    pub visible_total_minor: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub person_share_minor: Option<String>,
    pub household_total_minor: String,
    pub visible_excluded_count: usize,
    pub household_excluded_count: usize,
    pub credit_limit_total_minor: String,
    pub pending_total_minor: String,
    pub annual_fee_total_minor: String,
    #[serde(default)]
    pub open_card_balance_total_minor: String,
}

impl From<Footer> for FooterDto {
    fn from(f: Footer) -> Self {
        Self {
            visible_total_minor: f.visible_total_minor.to_string(),
            person_share_minor: f.person_share_minor.map(|v| v.to_string()),
            household_total_minor: f.household_total_minor.to_string(),
            visible_excluded_count: f.visible_excluded_count,
            household_excluded_count: f.household_excluded_count,
            credit_limit_total_minor: f.credit_limit_total_minor.to_string(),
            pending_total_minor: f.pending_total_minor.to_string(),
            annual_fee_total_minor: f.annual_fee_total_minor.to_string(),
            open_card_balance_total_minor: f.open_card_balance_total_minor.to_string(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SnapshotBucketDto {
    pub bucket: String,
    pub total_minor: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SnapshotGapDto {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub property_id: Option<i64>,
    pub reason: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SnapshotDto {
    pub id: i64,
    pub as_of: String,
    pub origin: String,
    pub revised: bool,
    pub include_entities: bool,
    pub unallocated_minor: String,
    pub buckets: Vec<SnapshotBucketDto>,
    pub total_minor: String,
    pub gaps: Vec<SnapshotGapDto>,
}

impl From<SnapshotDetail> for SnapshotDto {
    fn from(s: SnapshotDetail) -> Self {
        Self {
            id: s.id,
            as_of: s.as_of.to_string(),
            origin: match s.origin {
                SnapshotOrigin::Computed => "computed".to_string(),
                SnapshotOrigin::Imported => "imported".to_string(),
            },
            revised: s.revised,
            include_entities: s.include_entities,
            unallocated_minor: s.unallocated.to_string(),
            buckets: s
                .buckets
                .into_iter()
                .map(|(bucket, amount)| SnapshotBucketDto {
                    bucket,
                    total_minor: amount.to_string(),
                })
                .collect(),
            total_minor: s.total_minor.to_string(),
            gaps: s
                .gaps
                .into_iter()
                .map(|g| SnapshotGapDto {
                    account_id: g.account_id,
                    property_id: g.property_id,
                    reason: g.reason,
                    label: None,
                })
                .collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AccountsViewDto {
    pub rows: Vec<AccountRowDto>,
    pub footer: FooterDto,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snapshot: Option<SnapshotDto>,
    pub filterable_fields: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NeedsReviewDto {
    pub rows: Vec<AccountRowDto>,
    pub footer: FooterDto,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snapshot: Option<SnapshotDto>,
    pub today: String,
}

fn default_currency_usd() -> String {
    "USD".to_string()
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateAccountReq {
    pub name: String,
    pub kind: String,
    #[serde(default)]
    pub subtype: Option<String>,
    pub primary_owner_id: i64,
    #[serde(default)]
    pub additional_owner_ids: Vec<i64>,
    #[serde(default = "default_currency_usd")]
    pub currency: String,
    #[serde(default)]
    pub bucket: Option<String>,
    #[serde(default)]
    pub credit_limit_minor: Option<String>,
    #[serde(default)]
    pub annual_fee_minor: Option<String>,
    #[serde(default)]
    pub due_day: Option<i64>,
    #[serde(default)]
    pub statement_close_day: Option<i64>,
    #[serde(default)]
    pub login_url: Option<String>,
    #[serde(default)]
    pub login_username: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub secret_note: Option<String>,
    #[serde(default)]
    pub last4: Option<String>,
    #[serde(default)]
    pub business: Option<bool>,
}

impl Drop for CreateAccountReq {
    fn drop(&mut self) {
        if let Some(ref mut secret) = self.secret_note {
            secret.zeroize();
        }
    }
}

impl fmt::Debug for CreateAccountReq {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("CreateAccountReq")
            .field("name", &self.name)
            .field("kind", &self.kind)
            .field("primary_owner_id", &self.primary_owner_id)
            .field("currency", &self.currency)
            .field("secret_note", &self.secret_note.as_ref().map(|_| "[REDACTED]"))
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum BalanceEditDto {
    Set {
        amount_minor: Option<String>,
        as_of: String,
    },
    ConfirmUnchanged,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SaveBalanceReq {
    pub account_id: i64,
    pub expected_version: i64,
    pub idempotency_key: String,
    pub edit: BalanceEditDto,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SaveBalanceResponseDto {
    pub outcome: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_version: Option<i64>,
    pub row: AccountRowDto,
    pub footer: FooterDto,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snapshot: Option<SnapshotDto>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct UndoResponseDto {
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub row: Option<AccountRowDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub footer: Option<FooterDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snapshot: Option<SnapshotDto>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SearchHitDto {
    pub table: String,
    pub record_id: i64,
    pub field: String,
    pub label: String,
}

impl From<SearchHit> for SearchHitDto {
    fn from(h: SearchHit) -> Self {
        Self {
            table: h.table,
            record_id: h.record_id,
            field: h.field,
            label: h.label,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RevealSecretReq {
    pub entity: String,
    pub id: i64,
    pub field: String,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RevealSecretDto {
    pub value: Option<String>,
}

impl Drop for RevealSecretDto {
    fn drop(&mut self) {
        if let Some(ref mut v) = self.value {
            v.zeroize();
        }
    }
}

impl fmt::Debug for RevealSecretDto {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RevealSecretDto")
            .field("value", &self.value.as_ref().map(|_| "[REDACTED]"))
            .finish()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CopySecretDto {
    pub copied: bool,
    pub auto_clear_supported: bool,
    pub clear_after_seconds: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CurrencyDto {
    pub code: String,
    pub scale: u32,
}

impl From<CurrencyRecord> for CurrencyDto {
    fn from(c: CurrencyRecord) -> Self {
        Self {
            code: c.code,
            scale: c.scale,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpsertCurrencyReq {
    pub code: String,
    pub scale: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuoteDto {
    pub id: i64,
    pub base_code: String,
    pub quote_currency: String,
    pub numerator: String,
    pub denominator: String,
    pub as_of: String,
}

impl From<QuoteEntry> for QuoteDto {
    fn from(q: QuoteEntry) -> Self {
        Self {
            id: q.id,
            base_code: q.base_code,
            quote_currency: q.quote_currency,
            numerator: q.numerator.to_string(),
            denominator: q.denominator.to_string(),
            as_of: q.as_of.to_string(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AddQuoteReq {
    pub base_code: String,
    pub quote_currency: String,
    pub numerator: String,
    pub denominator: String,
    pub as_of: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct InvestmentRowDto {
    pub account: AccountRowDto,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub counterparty_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inflow_reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inflow_tax_year: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inflow_status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inflow_received_on: Option<String>,
    pub missing_quote: bool,
}

impl From<InvestmentRow> for InvestmentRowDto {
    fn from(r: InvestmentRow) -> Self {
        Self {
            account: AccountRowDto::from(r.account),
            counterparty_name: r.counterparty_name,
            inflow_reason: r.inflow_reason,
            inflow_tax_year: r.inflow_tax_year,
            inflow_status: r.inflow_status.map(|s| s.as_str().to_string()),
            inflow_received_on: r.inflow_received_on.map(|d| d.to_string()),
            missing_quote: r.missing_quote,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct InvestmentsViewDto {
    pub rows: Vec<InvestmentRowDto>,
    pub footer: FooterDto,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snapshot: Option<SnapshotDto>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetReceivableDetailReq {
    pub account_id: i64,
    pub counterparty_name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReceivableDetailDto {
    pub account_id: i64,
    pub counterparty_name: String,
}

impl From<ReceivableDetail> for ReceivableDetailDto {
    fn from(d: ReceivableDetail) -> Self {
        Self {
            account_id: d.account_id,
            counterparty_name: d.counterparty_name,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetExpectedInflowDetailReq {
    pub account_id: i64,
    #[serde(default)]
    pub reason: Option<String>,
    #[serde(default)]
    pub tax_year: Option<i64>,
    pub status: String,
    #[serde(default)]
    pub received_on: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExpectedInflowDetailDto {
    pub account_id: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tax_year: Option<i64>,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub received_on: Option<String>,
}

impl From<ExpectedInflowDetail> for ExpectedInflowDetailDto {
    fn from(d: ExpectedInflowDetail) -> Self {
        Self {
            account_id: d.account_id,
            reason: d.reason,
            tax_year: d.tax_year,
            status: d.status.as_str().to_string(),
            received_on: d.received_on.map(|date| date.to_string()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ExpectedInflowUpdateDto {
    pub detail: ExpectedInflowDetailDto,
    pub footer: FooterDto,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snapshot: Option<SnapshotDto>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccountSubtypeDto {
    pub id: i64,
    pub account_kind: String,
    pub code: String,
    pub label: String,
    pub seeded: bool,
}

impl From<AccountSubtypeRecord> for AccountSubtypeDto {
    fn from(s: AccountSubtypeRecord) -> Self {
        Self {
            id: s.id,
            account_kind: s.account_kind,
            code: s.code,
            label: s.label,
            seeded: s.seeded,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AddAccountSubtypeReq {
    pub account_kind: String,
    pub code: String,
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BeneficiaryInputDto {
    pub person_id: i64,
    #[serde(default)]
    pub percent_bps: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BeneficiaryDto {
    pub id: i64,
    pub account_id: i64,
    pub person_id: i64,
    pub person_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub percent_bps: Option<i64>,
}

impl From<BeneficiaryRecord> for BeneficiaryDto {
    fn from(b: BeneficiaryRecord) -> Self {
        Self {
            id: b.id,
            account_id: b.account_id,
            person_id: b.person_id,
            person_name: b.person_name,
            percent_bps: b.percent_bps,
        }
    }
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetRetirementEducationDetailReq {
    pub account_id: i64,
    #[serde(default)]
    pub account_number: Option<String>,
    #[serde(default)]
    pub clear_account_number: bool,
    #[serde(default)]
    pub last4: Option<String>,
    #[serde(default)]
    pub custodian_person_id: Option<i64>,
    #[serde(default)]
    pub accepts_employer_contributions: bool,
}

impl Drop for SetRetirementEducationDetailReq {
    fn drop(&mut self) {
        if let Some(ref mut acct) = self.account_number {
            acct.zeroize();
        }
    }
}

impl fmt::Debug for SetRetirementEducationDetailReq {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SetRetirementEducationDetailReq")
            .field("account_id", &self.account_id)
            .field(
                "account_number",
                &self.account_number.as_ref().map(|_| "[REDACTED]"),
            )
            .field("clear_account_number", &self.clear_account_number)
            .field("last4", &self.last4)
            .field("custodian_person_id", &self.custodian_person_id)
            .field(
                "accepts_employer_contributions",
                &self.accepts_employer_contributions,
            )
            .finish()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RetirementEducationDetailDto {
    pub account_id: i64,
    pub has_account_number: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account_number: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub custodian_person_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub custodian_name: Option<String>,
    pub accepts_employer_contributions: bool,
}

impl From<RetirementEducationDetailRecord> for RetirementEducationDetailDto {
    fn from(d: RetirementEducationDetailRecord) -> Self {
        Self {
            account_id: d.account_id,
            has_account_number: d.has_account_number,
            account_number: None,
            custodian_person_id: d.custodian_person_id,
            custodian_name: d.custodian_name,
            accepts_employer_contributions: d.accepts_employer_contributions,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetAccountBeneficiariesReq {
    pub account_id: i64,
    pub beneficiaries: Vec<BeneficiaryInputDto>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RetirementEducationRowDto {
    pub account: AccountRowDto,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtype_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtype_label: Option<String>,
    pub has_account_number: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account_number: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub custodian_person_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub custodian_name: Option<String>,
    pub accepts_employer_contributions: bool,
    pub beneficiaries: Vec<BeneficiaryDto>,
    pub ytd_employee_contributions_minor: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shared_owner_room_minor: Option<String>,
}

impl From<RetirementEducationRow> for RetirementEducationRowDto {
    fn from(r: RetirementEducationRow) -> Self {
        Self {
            account: AccountRowDto::from(r.account),
            subtype_id: r.subtype_id,
            subtype_label: r.subtype_label,
            has_account_number: r.has_account_number,
            account_number: None,
            custodian_person_id: r.custodian_person_id,
            custodian_name: r.custodian_name,
            accepts_employer_contributions: r.accepts_employer_contributions,
            beneficiaries: r.beneficiaries.into_iter().map(BeneficiaryDto::from).collect(),
            ytd_employee_contributions_minor: r.ytd_employee_contributions_minor.to_string(),
            shared_owner_room_minor: r.shared_owner_room_minor.map(|v| v.to_string()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RetirementEducationViewDto {
    pub rows: Vec<RetirementEducationRowDto>,
    pub footer: FooterDto,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snapshot: Option<SnapshotDto>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BenefitsRecordDto {
    pub id: i64,
    pub person_id: i64,
    pub person_name: String,
    pub program_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub login_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub login_username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub login_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub version: i64,
}

impl From<BenefitsRecord> for BenefitsRecordDto {
    fn from(b: BenefitsRecord) -> Self {
        Self {
            id: b.id,
            person_id: b.person_id,
            person_name: b.person_name,
            program_name: b.program_name,
            login_id: b.login_id,
            login_username: b.login_username,
            login_url: b.login_url,
            notes: b.notes,
            version: b.version,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateBenefitsRecordReq {
    pub person_id: i64,
    pub program_name: String,
    #[serde(default)]
    pub login_url: Option<String>,
    #[serde(default)]
    pub login_username: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateBenefitsRecordReq {
    pub id: i64,
    pub expected_version: i64,
    pub person_id: i64,
    pub program_name: String,
    #[serde(default)]
    pub login_url: Option<String>,
    #[serde(default)]
    pub login_username: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LoanRowDto {
    pub account: AccountRowDto,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub interest_rate_bps: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payment_amount_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payment_cadence: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_due_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub original_amount_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payoff_payment_amount_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payoff_cadence: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payoff_target_date: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub linked_property_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub linked_property_nickname: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub linked_vehicle_id: Option<i64>,
}

impl From<LoanRow> for LoanRowDto {
    fn from(r: LoanRow) -> Self {
        Self {
            account: AccountRowDto::from(r.account),
            interest_rate_bps: r.interest_rate_bps,
            payment_amount_minor: r.payment_amount.map(|v| v.to_string()),
            payment_cadence: r.payment_cadence,
            next_due_on: r.next_due_on.map(|d| d.to_string()),
            original_amount_minor: r.original_amount.map(|v| v.to_string()),
            payoff_payment_amount_minor: r.payoff_payment_amount.map(|v| v.to_string()),
            payoff_cadence: r.payoff_cadence,
            payoff_target_date: r.payoff_target_date.map(|d| d.to_string()),
            linked_property_id: r.linked_property_id,
            linked_property_nickname: r.linked_property_nickname,
            linked_vehicle_id: r.linked_vehicle_id,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LoansViewDto {
    pub rows: Vec<LoanRowDto>,
    pub footer: FooterDto,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snapshot: Option<SnapshotDto>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetLoanDetailReq {
    pub account_id: i64,
    #[serde(default)]
    pub interest_rate_bps: Option<i64>,
    #[serde(default)]
    pub payment_amount_minor: Option<String>,
    #[serde(default)]
    pub payment_cadence: Option<String>,
    #[serde(default)]
    pub next_due_on: Option<String>,
    #[serde(default)]
    pub original_amount_minor: Option<String>,
    #[serde(default)]
    pub payoff_payment_amount_minor: Option<String>,
    #[serde(default)]
    pub payoff_cadence: Option<String>,
    #[serde(default)]
    pub payoff_target_date: Option<String>,
    #[serde(default)]
    pub linked_property_id: Option<i64>,
    #[serde(default)]
    pub linked_vehicle_id: Option<i64>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PropertyFilterDto {
    #[serde(default)]
    pub person_id: Option<i64>,
    #[serde(default)]
    pub include_closed: Option<bool>,
    #[serde(default)]
    pub include_entities: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PropertyRowDto {
    pub id: i64,
    pub nickname: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub street: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub locality: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub region: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub postal_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub country: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub acquired_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub closed_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value_as_of: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value_basis: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hoa_amount_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hoa_cadence: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub property_tax_amount_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub property_tax_cadence: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub linked_loan_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub linked_loan_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub linked_loan_balance_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub linked_policy_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub equity_minor: Option<String>,
    pub bucket: String,
    pub counts_toward_net_worth: bool,
    pub business: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub version: i64,
    pub owner_ids: Vec<i64>,
    pub owner_names: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub primary_owner_color: Option<String>,
    pub is_joint: bool,
}

impl From<PropertyRow> for PropertyRowDto {
    fn from(r: PropertyRow) -> Self {
        let mut owners = r.owners.into_iter();
        let mut owner_names = Vec::with_capacity(owners.len());
        let primary_owner_color = if let Some(first) = owners.next() {
            owner_names.push(first.preferred_name);
            first.color
        } else {
            None
        };
        owner_names.extend(owners.map(|o| o.preferred_name));
        Self {
            id: r.id,
            nickname: r.nickname,
            kind: r.kind,
            street: r.street,
            locality: r.locality,
            region: r.region,
            postal_code: r.postal_code,
            country: r.country,
            acquired_on: r.acquired_on.map(|d| d.to_string()),
            closed_on: r.closed_on.map(|d| d.to_string()),
            value_minor: r.value_minor.map(|v| v.to_string()),
            value_as_of: r.value_as_of.map(|d| d.to_string()),
            value_basis: r.value_basis,
            hoa_amount_minor: r.hoa_amount.map(|v| v.to_string()),
            hoa_cadence: r.hoa_cadence,
            property_tax_amount_minor: r.property_tax_amount.map(|v| v.to_string()),
            property_tax_cadence: r.property_tax_cadence,
            linked_loan_id: r.linked_loan_id,
            linked_loan_name: r.linked_loan_name,
            linked_loan_balance_minor: r.linked_loan_balance_minor.map(|v| v.to_string()),
            linked_policy_id: r.linked_policy_id,
            equity_minor: r.equity_minor.map(|v| v.to_string()),
            bucket: r.bucket.as_str().to_string(),
            counts_toward_net_worth: r.counts_toward_net_worth,
            business: r.business,
            notes: r.notes,
            version: r.version,
            owner_ids: r.owner_ids,
            owner_names,
            primary_owner_color,
            is_joint: r.is_joint,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PropertyFooterDto {
    pub visible_value_total_minor: String,
    pub visible_linked_loan_total_minor: String,
    pub visible_equity_total_minor: String,
    pub household_value_total_minor: String,
    pub visible_excluded_count: usize,
    pub household_excluded_count: usize,
}

impl From<PropertyFooter> for PropertyFooterDto {
    fn from(f: PropertyFooter) -> Self {
        Self {
            visible_value_total_minor: f.visible_value_total_minor.to_string(),
            visible_linked_loan_total_minor: f.visible_linked_loan_total_minor.to_string(),
            visible_equity_total_minor: f.visible_equity_total_minor.to_string(),
            household_value_total_minor: f.household_value_total_minor.to_string(),
            visible_excluded_count: f.visible_excluded_count,
            household_excluded_count: f.household_excluded_count,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PropertiesViewDto {
    pub rows: Vec<PropertyRowDto>,
    pub footer: PropertyFooterDto,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snapshot: Option<SnapshotDto>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreatePropertyReq {
    pub nickname: String,
    pub kind: String,
    #[serde(default)]
    pub street: Option<String>,
    #[serde(default)]
    pub locality: Option<String>,
    #[serde(default)]
    pub region: Option<String>,
    #[serde(default)]
    pub postal_code: Option<String>,
    #[serde(default)]
    pub country: Option<String>,
    pub primary_owner_id: i64,
    #[serde(default)]
    pub additional_owner_ids: Vec<i64>,
    #[serde(default)]
    pub acquired_on: Option<String>,
    #[serde(default)]
    pub closed_on: Option<String>,
    #[serde(default)]
    pub value_basis: Option<String>,
    #[serde(default)]
    pub hoa_amount_minor: Option<String>,
    #[serde(default)]
    pub hoa_cadence: Option<String>,
    #[serde(default)]
    pub property_tax_amount_minor: Option<String>,
    #[serde(default)]
    pub property_tax_cadence: Option<String>,
    #[serde(default)]
    pub linked_loan_id: Option<i64>,
    #[serde(default)]
    pub linked_policy_id: Option<i64>,
    #[serde(default)]
    pub bucket: Option<String>,
    #[serde(default)]
    pub counts_toward_net_worth: Option<bool>,
    #[serde(default)]
    pub business: Option<bool>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdatePropertyReq {
    pub id: i64,
    pub expected_version: i64,
    pub nickname: String,
    pub kind: String,
    #[serde(default)]
    pub street: Option<String>,
    #[serde(default)]
    pub locality: Option<String>,
    #[serde(default)]
    pub region: Option<String>,
    #[serde(default)]
    pub postal_code: Option<String>,
    #[serde(default)]
    pub country: Option<String>,
    pub primary_owner_id: i64,
    #[serde(default)]
    pub additional_owner_ids: Vec<i64>,
    #[serde(default)]
    pub acquired_on: Option<String>,
    #[serde(default)]
    pub closed_on: Option<String>,
    #[serde(default)]
    pub value_basis: Option<String>,
    #[serde(default)]
    pub hoa_amount_minor: Option<String>,
    #[serde(default)]
    pub hoa_cadence: Option<String>,
    #[serde(default)]
    pub property_tax_amount_minor: Option<String>,
    #[serde(default)]
    pub property_tax_cadence: Option<String>,
    #[serde(default)]
    pub linked_loan_id: Option<i64>,
    #[serde(default)]
    pub linked_policy_id: Option<i64>,
    pub bucket: String,
    pub counts_toward_net_worth: bool,
    pub business: bool,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SavePropertyValueReq {
    pub property_id: i64,
    pub expected_version: i64,
    #[serde(default)]
    pub amount_minor: Option<String>,
    pub as_of: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SavePropertyValueResponseDto {
    pub row: PropertyRowDto,
    pub footer: PropertyFooterDto,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snapshot: Option<SnapshotDto>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct NetWorthFilterDto {
    #[serde(default)]
    pub person_id: Option<i64>,
    #[serde(default)]
    pub include_entities: Option<bool>,
    #[serde(default)]
    pub ignored_person_ids: Vec<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LiveNetWorthDto {
    pub as_of: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub person_id: Option<i64>,
    pub include_entities: bool,
    pub buckets: Vec<SnapshotBucketDto>,
    pub total_minor: String,
    pub gaps: Vec<SnapshotGapDto>,
}

impl From<LiveNetWorth> for LiveNetWorthDto {
    fn from(l: LiveNetWorth) -> Self {
        Self {
            as_of: l.as_of.to_string(),
            person_id: l.person_id,
            include_entities: l.include_entities,
            buckets: l
                .buckets
                .into_iter()
                .map(|(bucket, amount)| SnapshotBucketDto {
                    bucket,
                    total_minor: amount.to_string(),
                })
                .collect(),
            total_minor: l.total_minor.to_string(),
            gaps: l
                .gaps
                .into_iter()
                .map(|g| SnapshotGapDto {
                    account_id: g.account_id,
                    property_id: g.property_id,
                    reason: g.reason,
                    label: None,
                })
                .collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NetWorthOverviewDto {
    pub live: LiveNetWorthDto,
    pub snapshots: Vec<SnapshotDto>,
    pub default_include_entities: bool,
}

pub(crate) fn parse_optional_minor_str(raw: Option<&str>) -> Result<Option<i64>, IpcError> {
    match raw {
        None => Ok(None),
        Some(s) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                return Ok(None);
            }
            trimmed
                .parse::<i64>()
                .map(Some)
                .map_err(|_| IpcError::new("invalid_money"))
        }
    }
}

pub(crate) fn parse_required_minor_str(raw: &str) -> Result<i64, IpcError> {
    raw.trim()
        .parse::<i64>()
        .map_err(|_| IpcError::new("invalid_money"))
}

pub(crate) fn parse_required_date(raw: &str) -> Result<Date, IpcError> {
    Date::parse_iso(raw.trim()).ok_or_else(|| IpcError::new("invalid_date"))
}

pub(crate) fn parse_optional_bucket(raw: Option<&str>) -> Result<Option<Bucket>, IpcError> {
    match raw {
        None => Ok(None),
        Some(s) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                return Ok(None);
            }
            Bucket::from_str_name(trimmed)
                .map(Some)
                .ok_or_else(|| IpcError::new("invalid_constraint"))
        }
    }
}

/// Validates an external login URL before opening in the operating system browser.
pub fn validate_external_url(url: &str) -> Result<String, IpcError> {
    validate_external_url_shared(url).map_err(IpcError::new)
}

/// Abstraction over the OS clipboard handle so `DesktopService` keeps the native clipboard
/// instance alive (preventing X11/Wayland premature drop) and supports deterministic tests.
pub trait DesktopClipboardBackend: Send {
    fn set_text(&mut self, text: &str) -> Result<(), String>;
    fn get_text(&mut self) -> Result<String, String>;
    fn clear(&mut self) -> Result<(), String>;
    fn supports_auto_clear(&self) -> bool {
        true
    }
}

struct ArboardClipboardBackend(arboard::Clipboard);

impl DesktopClipboardBackend for ArboardClipboardBackend {
    fn set_text(&mut self, text: &str) -> Result<(), String> {
        #[cfg(target_os = "linux")]
        {
            use arboard::SetExtLinux;
            self.0.set().exclude_from_history().text(text).map_err(|e| e.to_string())
        }
        #[cfg(not(target_os = "linux"))]
        self.0.set_text(text).map_err(|e| e.to_string())
    }

    fn get_text(&mut self) -> Result<String, String> {
        self.0.get_text().map_err(|e| e.to_string())
    }

    fn clear(&mut self) -> Result<(), String> {
        self.0.clear().map_err(|e| e.to_string())
    }
}

pub type ClipboardFactory =
    Box<dyn Fn() -> Result<Box<dyn DesktopClipboardBackend>, String> + Send>;

enum ClipboardCmd {
    Copy {
        secret: Zeroizing<String>,
        clear_after: Duration,
        session_gen: u64,
        reply: mpsc::Sender<Option<CopySecretDto>>,
    },
    ClearNow {
        min_session_gen: Option<u64>,
        reply: mpsc::Sender<()>,
    },
    Shutdown {
        reply: mpsc::Sender<()>,
    },
}

struct ClipboardWorker {
    tx: mpsc::Sender<ClipboardCmd>,
    join: Option<std::thread::JoinHandle<()>>,
}

const MAX_CLEAR_RETRY_ATTEMPTS: usize = 5;

struct PendingSecret {
    secret: Zeroizing<String>,
    session_gen: u64,
    deadline: Instant,
    retry_attempts: usize,
}

fn clear_if_matching(
    factory: &ClipboardFactory,
    backend: &mut Option<Box<dyn DesktopClipboardBackend>>,
    expected: &str,
) -> Result<(), String> {
    let mut probe = None;
    let current = match backend.as_mut().and_then(|owner| owner.get_text().ok()) {
        Some(text) => Zeroizing::new(text),
        None => {
            // Keep the owner alive while probing so the selection survives the read.
            let mut fresh = factory()?;
            let text = Zeroizing::new(fresh.get_text()?);
            probe = Some(fresh);
            text
        }
    };
    if current.as_str() == expected && !backend.as_mut().is_some_and(|owner| owner.clear().is_ok()) {
        let mut fresh = match probe {
            Some(probe) => probe,
            None => factory()?,
        };
        fresh.clear()?;
        *backend = Some(fresh);
    }
    Ok(())
}

fn clear_pending_secret(
    factory: &ClipboardFactory,
    backend: &mut Option<Box<dyn DesktopClipboardBackend>>,
    pending: &mut Option<PendingSecret>,
    has_pending: &AtomicBool,
    retry_delay: Option<Duration>,
) {
    if let Some(entry) = pending.as_mut() {
        if clear_if_matching(factory, backend, &entry.secret).is_err() {
            if let Some(delay) = retry_delay {
                if entry.retry_attempts < MAX_CLEAR_RETRY_ATTEMPTS {
                    entry.retry_attempts += 1;
                    entry.deadline = Instant::now() + delay;
                    return;
                }
            }
        }
        *pending = None;
        has_pending.store(false, Ordering::Release);
    }
}

fn clipboard_worker_loop(
    factory: ClipboardFactory,
    rx: mpsc::Receiver<ClipboardCmd>,
    has_pending: Arc<AtomicBool>,
    min_session_gen: Arc<AtomicU64>,
    retry_delay: Duration,
) {
    let mut backend: Option<Box<dyn DesktopClipboardBackend>> = None;
    let mut pending: Option<PendingSecret> = None;

    loop {
        let cmd = match pending.as_ref() {
            Some(entry) => match rx.recv_timeout(entry.deadline.saturating_duration_since(Instant::now())) {
                Ok(cmd) => Some(cmd),
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    clear_pending_secret(&factory, &mut backend, &mut pending, &has_pending, Some(retry_delay));
                    continue;
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => None,
            },
            None => rx.recv().ok(),
        };

        let Some(cmd) = cmd else {
            clear_pending_secret(&factory, &mut backend, &mut pending, &has_pending, None);
            break;
        };

        match cmd {
            ClipboardCmd::Copy {
                secret,
                clear_after,
                session_gen,
                reply,
            } => {
                // Reject any late in-flight copy from a session that has already been locked!
                if session_gen < min_session_gen.load(Ordering::Acquire) {
                    drop(secret);
                    let _ = reply.send(None);
                    continue;
                }
                let clear_after_seconds = clear_after.as_secs().max(1);
                if backend.is_none() {
                    match factory() {
                        Ok(cb) => backend = Some(cb),
                        Err(_) => {
                            drop(secret);
                            let _ = reply.send(Some(CopySecretDto {
                                copied: false,
                                auto_clear_supported: false,
                                clear_after_seconds,
                            }));
                            continue;
                        }
                    }
                }
                let Some(cb) = backend.as_mut() else {
                    drop(secret);
                    let _ = reply.send(Some(CopySecretDto {
                        copied: false,
                        auto_clear_supported: false,
                        clear_after_seconds,
                    }));
                    continue;
                };
                if cb.set_text(secret.as_str()).is_err() {
                    // Drop the potentially stale display-server clipboard handle and retry once
                    // with a fresh backend before reporting failure.
                    backend = None;
                    let recovered = match factory() {
                        Ok(mut fresh) => {
                            if fresh.set_text(secret.as_str()).is_ok() {
                                backend = Some(fresh);
                                true
                            } else {
                                false
                            }
                        }
                        Err(_) => false,
                    };
                    if !recovered {
                        drop(secret);
                        let _ = reply.send(Some(CopySecretDto {
                            copied: false,
                            auto_clear_supported: false,
                            clear_after_seconds,
                        }));
                        continue;
                    }
                }

                // Report auto-clear capability from the backend without blocking copy on an
                // immediate X11/Wayland/WebKitGTK `set_text -> get_text` round-trip.
                let auto_clear_supported = backend
                    .as_ref()
                    .map(|cb| cb.supports_auto_clear())
                    .unwrap_or(false);
                if auto_clear_supported {
                    pending = Some(PendingSecret { secret, session_gen, deadline: Instant::now() + clear_after, retry_attempts: 0 });
                    has_pending.store(true, Ordering::Release);
                } else {
                    // Do not retain plaintext in memory when auto-clear is unavailable.
                    pending = None;
                    has_pending.store(false, Ordering::Release);
                    drop(secret);
                }

                let _ = reply.send(Some(CopySecretDto {
                    copied: true,
                    auto_clear_supported,
                    clear_after_seconds,
                }));
            }
            ClipboardCmd::ClearNow {
                min_session_gen: maybe_gen,
                reply,
            } => {
                if let Some(min_gen) = maybe_gen {
                    min_session_gen.fetch_max(min_gen, Ordering::AcqRel);
                    if pending.as_ref().is_some_and(|entry| entry.session_gen >= min_gen) {
                        let _ = reply.send(());
                        continue;
                    }
                }
                clear_pending_secret(&factory, &mut backend, &mut pending, &has_pending, Some(retry_delay));
                let _ = reply.send(());
            }
            ClipboardCmd::Shutdown { reply } => {
                clear_pending_secret(&factory, &mut backend, &mut pending, &has_pending, None);
                drop(backend.take());
                let _ = reply.send(());
                break;
            }
        }
    }
}

/// Persistent, lock-cancellable clipboard manager for revealed secrets (`SPEC.md` §17, M19/M22).
///
/// Owns the underlying `arboard::Clipboard` handle exclusively on a single dedicated background
/// worker thread (never touched on the main UI thread, never spawning per-copy threads), wraps
/// pending secrets in `Zeroizing<String>` with a reusable deadline timer, fences stale copies
/// by `session_gen`, and immediately clears and zeroizes on `lock_book()` or `Drop`.
pub struct ClipboardManager {
    factory: Arc<Mutex<ClipboardFactory>>,
    worker: Mutex<Option<ClipboardWorker>>,
    has_pending: Arc<AtomicBool>,
    min_session_gen: Arc<AtomicU64>,
    retry_delay: Duration,
    clear_after_ms: AtomicU64,
}

impl ClipboardManager {
    pub fn new() -> Self {
        Self::new_with_clear_after(Duration::from_secs(CLIPBOARD_CLEAR_SECONDS))
    }

    pub fn new_with_clear_after(clear_after: Duration) -> Self {
        Self::with_factory(
            Box::new(|| {
                arboard::Clipboard::new()
                    .map(|cb| Box::new(ArboardClipboardBackend(cb)) as Box<dyn DesktopClipboardBackend>)
                    .map_err(|e| e.to_string())
            }),
            clear_after,
        )
    }

    pub fn with_factory(factory: ClipboardFactory, clear_after: Duration) -> Self {
        let ms = clear_after.as_millis().clamp(1, u64::MAX as u128) as u64;
        Self {
            factory: Arc::new(Mutex::new(factory)),
            worker: Mutex::new(None),
            has_pending: Arc::new(AtomicBool::new(false)),
            min_session_gen: Arc::new(AtomicU64::new(0)),
            retry_delay: Duration::from_millis(200),
            clear_after_ms: AtomicU64::new(ms),
        }
    }

    pub fn set_clear_after(&self, clear_after: Duration) {
        let ms = clear_after.as_millis().clamp(1, u64::MAX as u128) as u64;
        self.clear_after_ms.store(ms, Ordering::Release);
    }

    pub fn clear_after(&self) -> Duration {
        Duration::from_millis(self.clear_after_ms.load(Ordering::Acquire).max(1))
    }

    pub fn clear_after_seconds(&self) -> u64 {
        self.clear_after().as_secs().max(1)
    }

    fn reset_worker(&self) {
        let stale = {
            let mut guard = self.worker.lock().unwrap_or_else(|e| e.into_inner());
            guard.take()
        };
        if let Some(mut w) = stale {
            drop(w.tx);
            if let Some(join) = w.join.take() {
                let _ = join.join();
            }
        }
    }

    fn ensure_worker(&self) -> Option<mpsc::Sender<ClipboardCmd>> {
        let mut guard = self.worker.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(ref w) = *guard {
            return Some(w.tx.clone());
        }
        let factory = Arc::clone(&self.factory);
        let (tx, rx) = mpsc::channel();
        let has_pending = Arc::clone(&self.has_pending);
        let min_session_gen = Arc::clone(&self.min_session_gen);
        let retry_delay = self.retry_delay;
        let join = std::thread::Builder::new()
            .name("caishen-clipboard".to_string())
            .spawn(move || {
                clipboard_worker_loop(
                    Box::new(move || {
                        let guard = factory.lock().unwrap_or_else(|e| e.into_inner());
                        (guard)()
                    }),
                    rx,
                    has_pending,
                    min_session_gen,
                    retry_delay,
                )
            })
            .ok()?;
        let tx_clone = tx.clone();
        *guard = Some(ClipboardWorker {
            tx,
            join: Some(join),
        });
        Some(tx_clone)
    }

    /// Copies a secret for `session_gen`, returning `None` (and dropping/zeroizing `secret`
    /// without touching the OS clipboard) if a lock has already advanced `min_session_gen` past
    /// `session_gen`.
    pub fn copy_secret_for_session(
        &self,
        secret: Zeroizing<String>,
        session_gen: u64,
    ) -> Option<CopySecretDto> {
        const CLIPBOARD_REPLY_TIMEOUT: Duration = Duration::from_secs(5);
        let clear_after = self.clear_after();
        let clear_after_seconds = clear_after.as_secs().max(1);
        if session_gen < self.min_session_gen.load(Ordering::Acquire) {
            drop(secret);
            return None;
        }
        let Some(tx) = self.ensure_worker() else {
            drop(secret);
            return Some(CopySecretDto {
                copied: false,
                auto_clear_supported: false,
                clear_after_seconds,
            });
        };
        if session_gen < self.min_session_gen.load(Ordering::Acquire) {
            drop(secret);
            return None;
        }
        let (reply_tx, reply_rx) = mpsc::channel();
        let cmd = ClipboardCmd::Copy {
            secret,
            clear_after,
            session_gen,
            reply: reply_tx,
        };
        if let Err(mpsc::SendError(cmd)) = tx.send(cmd) {
            // Worker thread exited unexpectedly; drop stale handle, respawn once, and retry.
            self.reset_worker();
            let Some(fresh_tx) = self.ensure_worker() else {
                return Some(CopySecretDto {
                    copied: false,
                    auto_clear_supported: false,
                    clear_after_seconds,
                });
            };
            if fresh_tx.send(cmd).is_err() {
                return Some(CopySecretDto {
                    copied: false,
                    auto_clear_supported: false,
                    clear_after_seconds,
                });
            }
        }
        match reply_rx.recv_timeout(CLIPBOARD_REPLY_TIMEOUT) {
            Ok(dto) => dto,
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                // Worker exited while processing this command (e.g. panicked); join and clear
                // the dead handle now so the next call does not race against channel unwind.
                self.reset_worker();
                Some(CopySecretDto {
                    copied: false,
                    auto_clear_supported: false,
                    clear_after_seconds,
                })
            }
            Err(mpsc::RecvTimeoutError::Timeout) => Some(CopySecretDto {
                copied: false,
                auto_clear_supported: false,
                clear_after_seconds,
            }),
        }
    }

    pub fn copy_secret(&self, secret: Zeroizing<String>) -> CopySecretDto {
        let clear_after_seconds = self.clear_after_seconds();
        let current_min = self.min_session_gen.load(Ordering::Acquire);
        self.copy_secret_for_session(secret, current_min)
            .unwrap_or(CopySecretDto {
                copied: false,
                auto_clear_supported: false,
                clear_after_seconds,
            })
    }

    /// Immediately cancels any pending clear timer, clears the clipboard if it still contains
    /// the pending secret, and drops/zeroizes the secret buffer.
    pub fn clear_immediately(&self) {
        self.clear_with_fence(None);
    }

    /// Advances the clipboard worker's `min_session_gen` fence to at least `min_session_gen`,
    /// immediately clears any pending secret, and rejects any late in-flight copies from
    /// earlier sessions (`session_gen < min_session_gen`).
    pub fn clear_for_session_gen(&self, min_session_gen: u64) {
        self.fence_session_gen(min_session_gen);
        self.clear_with_fence(Some(min_session_gen));
    }

    fn fence_session_gen(&self, min_session_gen: u64) {
        self.min_session_gen.fetch_max(min_session_gen, Ordering::AcqRel);
    }

    fn clear_with_fence(&self, min_session_gen: Option<u64>) {
        let tx = {
            let guard = self
                .worker
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            guard.as_ref().map(|w| w.tx.clone())
        };
        let Some(tx) = tx else {
            return;
        };
        let (reply_tx, reply_rx) = mpsc::channel();
        if tx
            .send(ClipboardCmd::ClearNow {
                min_session_gen,
                reply: reply_tx,
            })
            .is_ok()
        {
            let _ = reply_rx.recv_timeout(Duration::from_secs(2));
        }
    }

    /// Returns `true` if a pending secret buffer is currently held for timed clear.
    pub fn has_pending_secret(&self) -> bool {
        self.has_pending.load(Ordering::Acquire)
    }
}

impl Drop for ClipboardManager {
    fn drop(&mut self) {
        let worker = {
            let mut guard = self
                .worker
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            guard.take()
        };
        if let Some(mut w) = worker {
            let (reply_tx, reply_rx) = mpsc::channel();
            if w.tx.send(ClipboardCmd::Shutdown { reply: reply_tx }).is_ok() {
                let _ = reply_rx.recv_timeout(Duration::from_secs(2));
            }
            if let Some(join) = w.join.take() {
                let _ = join.join();
            }
        }
    }
}

impl Default for ClipboardManager {
    fn default() -> Self {
        Self::new()
    }
}

pub(crate) struct DesktopState {
    pub(crate) book: Option<Book>,
    pub(crate) book_path: Option<PathBuf>,
    pub(crate) remote: Option<Client>,
    pub(crate) host_url: Option<String>,
    pub(crate) disconnected: bool,
    pub(crate) session: Session,
    pub(crate) session_gen: u64,
    pub(crate) today_override: Option<Date>,
}

impl Default for DesktopState {
    fn default() -> Self {
        Self {
            book: None,
            book_path: None,
            remote: None,
            host_url: None,
            disconnected: false,
            session: Session::new(),
            session_gen: 0,
            today_override: None,
        }
    }
}

fn map_remote_ipc_error(err: RemoteIpcError) -> IpcError {
    IpcError {
        code: err.code,
        details: err.details,
    }
}

pub(crate) struct DesktopServiceInner {
    pub(crate) state: RwLock<DesktopState>,
    pub(crate) agenda_notifications: Mutex<AgendaNotificationStore>,
    pub(crate) settings_lock: Mutex<()>,
    settings_path: PathBuf,
    pub(crate) notifier: Arc<dyn crate::commands_agenda::NotificationDispatcher>,
    clipboard: ClipboardManager,
    keyring: Arc<dyn crate::keychain::DesktopKeyringBackend>,
}

impl Drop for DesktopServiceInner {
    fn drop(&mut self) {
        self.clipboard.clear_immediately();
    }
}

/// Stateful desktop service backing all Tauri 2 IPC commands and headless integration tests.
#[derive(Clone)]
pub struct DesktopService {
    pub(crate) inner: Arc<DesktopServiceInner>,
}

impl DesktopService {
    pub fn new(settings_path: PathBuf) -> Self {
        Self::new_with_notifier(
            settings_path,
            Arc::new(crate::commands_agenda::OsNotificationDispatcher),
        )
    }

    pub fn new_with_notifier(
        settings_path: PathBuf,
        notifier: Arc<dyn crate::commands_agenda::NotificationDispatcher>,
    ) -> Self {
        Self::new_with_notifier_and_keyring(
            settings_path,
            notifier,
            Arc::new(crate::keychain::OsDesktopKeyring::new()),
        )
    }

    pub fn new_with_keyring(
        settings_path: PathBuf,
        keyring: Arc<dyn crate::keychain::DesktopKeyringBackend>,
    ) -> Self {
        Self::new_with_notifier_and_keyring(
            settings_path,
            Arc::new(crate::commands_agenda::OsNotificationDispatcher),
            keyring,
        )
    }

    pub fn new_with_notifier_and_keyring(
        settings_path: PathBuf,
        notifier: Arc<dyn crate::commands_agenda::NotificationDispatcher>,
        keyring: Arc<dyn crate::keychain::DesktopKeyringBackend>,
    ) -> Self {
        let initial_clear_secs = load_settings(&settings_path)
            .map(|s| u64::from(s.clipboard_clear_seconds))
            .unwrap_or(CLIPBOARD_CLEAR_SECONDS);
        let agenda_notifications = AgendaNotificationStore::load_for_settings_path(&settings_path);
        Self {
            inner: Arc::new(DesktopServiceInner {
                state: RwLock::new(DesktopState::default()),
                agenda_notifications: Mutex::new(agenda_notifications),
                settings_lock: Mutex::new(()),
                settings_path,
                notifier,
                clipboard: ClipboardManager::new_with_clear_after(Duration::from_secs(
                    initial_clear_secs,
                )),
                keyring,
            }),
        }
    }

    pub fn new_with_backends(
        settings_path: PathBuf,
        notifier: Arc<dyn crate::commands_agenda::NotificationDispatcher>,
        clipboard_factory: ClipboardFactory,
        clear_after: Duration,
    ) -> Self {
        let agenda_notifications = AgendaNotificationStore::load_for_settings_path(&settings_path);
        Self {
            inner: Arc::new(DesktopServiceInner {
                state: RwLock::new(DesktopState::default()),
                agenda_notifications: Mutex::new(agenda_notifications),
                settings_lock: Mutex::new(()),
                settings_path,
                notifier,
                clipboard: ClipboardManager::with_factory(clipboard_factory, clear_after),
                keyring: Arc::new(crate::keychain::MemoryDesktopKeyring::new(true)),
            }),
        }
    }

    pub(crate) fn state(&self) -> &RwLock<DesktopState> {
        &self.inner.state
    }

    pub(crate) fn agenda_notifications(&self) -> &Mutex<AgendaNotificationStore> {
        &self.inner.agenda_notifications
    }

    pub(crate) fn notifier(&self) -> &Arc<dyn crate::commands_agenda::NotificationDispatcher> {
        &self.inner.notifier
    }

    pub fn has_pending_clipboard_secret(&self) -> bool {
        self.inner.clipboard.has_pending_secret()
    }

    /// Overrides civil "today" for deterministic desktop integration tests.
    pub fn set_today_override(&self, today: Option<Date>) {
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        guard.today_override = today;
        if let Some(ref mut book) = guard.book {
            book.set_today_override(today);
        }
    }

    pub fn get_device_settings(&self) -> Result<DeviceSettings, IpcError> {
        let _guard = self
            .inner
            .settings_lock
            .lock()
            .expect("desktop settings lock poisoned");
        load_settings(&self.inner.settings_path)
            .map_err(|detail| IpcError::with_details("internal", json!({ "detail": detail })))
    }

    pub fn save_device_settings(&self, mut settings: DeviceSettings) -> Result<(), IpcError> {
        settings.normalize_recent_books();
        settings
            .validate()
            .map_err(|detail| IpcError::with_details("invalid_constraint", json!({ "detail": detail })))?;
        let clear_secs = u64::from(settings.clipboard_clear_seconds);
        let _guard = self
            .inner
            .settings_lock
            .lock()
            .expect("desktop settings lock poisoned");
        save_settings_atomic(&self.inner.settings_path, &settings)
            .map_err(|detail| IpcError::with_details("internal", json!({ "detail": detail })))?;
        self.inner
            .clipboard
            .set_clear_after(Duration::from_secs(clear_secs));
        Ok(())
    }

    /// Best-effort persistence of a successfully opened or created book path into
    /// `settings.json`'s `recent_books` list so Unlock defaults to the last used ledger.
    /// Never fails unlock/create if `settings.json` cannot be read or written.
    fn record_recent_book_best_effort(&self, path: &std::path::Path) {
        let path_str = path.to_string_lossy();
        let Ok(_guard) = self.inner.settings_lock.lock() else {
            return;
        };
        let mut settings = match load_settings(&self.inner.settings_path) {
            Ok(settings) => settings,
            Err(_) => return,
        };
        settings.record_recent_book(&path_str);
        settings.last_opened_mode = Some("embedded".to_string());
        let _ = save_settings_atomic(&self.inner.settings_path, &settings);
    }

    fn record_recent_hosted_best_effort(
        &self,
        url: &str,
        trust_public_roots: bool,
        trusted_cert_pem: Option<&str>,
    ) {
        let Ok(_guard) = self.inner.settings_lock.lock() else {
            return;
        };
        let mut settings = match load_settings(&self.inner.settings_path) {
            Ok(settings) => settings,
            Err(_) => return,
        };
        settings.record_recent_hosted_book(url, trust_public_roots, trusted_cert_pem);
        settings.last_opened_mode = Some("hosted".to_string());
        let _ = save_settings_atomic(&self.inner.settings_path, &settings);
    }

    pub fn validate_passphrase(&self, first: &str, second: &str) -> PassphraseCheckDto {
        match passphrase_accepted(first, second) {
            Ok(()) => PassphraseCheckDto {
                ok: true,
                error: None,
            },
            Err(err) => PassphraseCheckDto {
                ok: false,
                error: Some(map_passphrase_code(err).to_string()),
            },
        }
    }

    fn install_embedded_book(
        &self,
        started_gen: u64,
        mut book: Book,
        path: PathBuf,
    ) -> Result<BookStatusDto, IpcError> {
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        if guard.session_gen != started_gen {
            book.lock();
            return Err(IpcError::new("locked"));
        }
        book.set_today_override(guard.today_override);
        let status = match embedded_status(&book, Some(&path)) {
            Ok(status) => status,
            Err(err) => {
                book.lock();
                return Err(err);
            }
        };
        if let Some(mut old) = guard.book.take() {
            old.lock();
        }
        guard.remote = None;
        guard.host_url = None;
        guard.disconnected = false;
        guard.book = Some(book);
        guard.book_path = Some(path);
        guard.session = Session::new();
        let new_gen = self.advance_session_gen(&mut guard);
        drop(guard);
        self.inner.clipboard.clear_for_session_gen(new_gen);
        Ok(status)
    }

    fn advance_session_gen(&self, guard: &mut DesktopState) -> u64 {
        guard.session_gen = guard.session_gen.wrapping_add(1);
        self.inner.clipboard.fence_session_gen(guard.session_gen);
        guard.session_gen
    }

    pub fn create_book(&self, req: CreateBookReq) -> Result<BookStatusDto, IpcError> {
        if req.path.trim().is_empty() {
            return Err(IpcError::new("invalid_constraint"));
        }
        let path = PathBuf::from(&req.path);
        ensure_create_target_dir_empty(&path)?;
        let started_gen = self
            .state()
            .read()
            .expect("desktop state lock poisoned")
            .session_gen;
        let tz = if req.time_zone.trim().is_empty() {
            "UTC"
        } else {
            req.time_zone.trim()
        };

        let mut book = Book::create(
            &path,
            &book_schema(),
            &req.passphrase,
            &req.confirmed,
            req.acknowledged_loss,
            tz,
        )
        .map_err(map_book_error)?;
        book.migrate().map_err(map_book_error)?;

        let status = self.install_embedded_book(started_gen, book, path.clone())?;
        self.record_recent_book_best_effort(&path);
        Ok(status)
    }

    pub fn open_book(&self, req: OpenBookReq) -> Result<BookStatusDto, IpcError> {
        if req.path.trim().is_empty() {
            return Err(IpcError::new("invalid_constraint"));
        }
        let started_gen = self
            .state()
            .read()
            .expect("desktop state lock poisoned")
            .session_gen;
        let path = PathBuf::from(&req.path);

        let mut book = Book::open(&path, &req.passphrase).map_err(map_book_error)?;
        book.migrate().map_err(map_book_error)?;

        let status = self.install_embedded_book(started_gen, book, path.clone())?;
        self.record_recent_book_best_effort(&path);
        if let Some(key) = crate::keychain::credential_account_key(
            crate::keychain::DesktopCredentialKind::LocalBook,
            &req.path,
        ) {
            match req.remember_passphrase {
                Some(true) => {
                    let _ = self.inner.keyring.store(&key, &req.passphrase);
                }
                Some(false) => {
                    let _ = self.inner.keyring.delete(&key);
                }
                None => {}
            }
        }
        Ok(status)
    }

    /// Connects desktop hosted mode to a `caishen host` endpoint without opening any local
    /// book directory or keeping a second writable copy (`SPEC.md` §5, `PLAN.md` Task 12 Step 3).
    pub fn connect_hosted(&self, req: ConnectHostedReq) -> Result<BookStatusDto, IpcError> {
        self.connect_hosted_with_schema_version(req, caishen_core::SCHEMA_VERSION)
    }

    pub fn connect_hosted_with_schema_version(
        &self,
        mut req: ConnectHostedReq,
        client_schema_version: i64,
    ) -> Result<BookStatusDto, IpcError> {
        let started_gen = self
            .state()
            .read()
            .expect("desktop state lock poisoned")
            .session_gen;
        let save_to_keychain = req.save_to_keychain;
        let trust_public_roots = req.trust_public_roots;
        let cert_for_recent = if trust_public_roots || req.trusted_cert_pem.trim().is_empty() {
            None
        } else {
            Some(req.trusted_cert_pem.trim().to_string())
        };
        let token_for_keyring = if save_to_keychain == Some(true) {
            Some(zeroize::Zeroizing::new(req.token.clone()))
        } else {
            None
        };
        let token = SecretString::new(std::mem::take(&mut req.token));
        let cert = Certificate::from_pem(&req.trusted_cert_pem);
        let res = Client::connect_with_trust_and_schema_version(
            &req.url,
            token,
            TlsTrust::from_certificate(&cert, trust_public_roots),
            client_schema_version,
        );

        let mut guard = self.state().write().expect("desktop state lock poisoned");
        if guard.session_gen != started_gen {
            return Err(IpcError::new("locked"));
        }
        let mut connected_url: Option<String> = None;
        let result = match res {
            Ok(client) => {
                if let Some(mut old) = guard.book.take() {
                    old.lock();
                }
                let url_str = client.url().to_string();
                guard.host_url = Some(url_str.clone());
                connected_url = Some(url_str);
                guard.remote = Some(client);
                guard.disconnected = false;
                Ok(())
            }
            Err(err) if guard.book.is_some() || guard.remote.is_some() => {
                return Err(map_remote_ipc_error(map_remote_error(err)));
            }
            Err(RemoteError::Disconnected) => {
                guard.remote = None;
                guard.host_url = Some(req.url.trim().to_string());
                guard.disconnected = true;
                Err(IpcError::new("disconnected"))
            }
            Err(err) => {
                guard.remote = None;
                guard.disconnected = false;
                return Err(map_remote_ipc_error(map_remote_error(err)));
            }
        };
        guard.book_path = None;
        guard.session = Session::new();
        let new_gen = self.advance_session_gen(&mut guard);
        let status = result.and_then(|()| build_status(&guard));
        drop(guard);
        self.inner.clipboard.clear_for_session_gen(new_gen);
        if status.is_ok() {
            if let Some(ref url_str) = connected_url {
                self.record_recent_hosted_best_effort(
                    url_str,
                    trust_public_roots,
                    cert_for_recent.as_deref(),
                );
                if let Some(key) = crate::keychain::credential_account_key(
                    crate::keychain::DesktopCredentialKind::HostedServer,
                    url_str,
                ) {
                    match save_to_keychain {
                        Some(true) => {
                            if let Some(ref tok) = token_for_keyring {
                                let _ = self.inner.keyring.store(&key, tok.as_str());
                            }
                        }
                        Some(false) => {
                            let _ = self.inner.keyring.delete(&key);
                        }
                        None => {}
                    }
                }
            }
        }
        status
    }

    pub fn saved_credentials_status(
        &self,
        paths: Vec<String>,
        host_urls: Vec<String>,
    ) -> Result<SavedCredentialsStatusDto, IpcError> {
        if !self.inner.keyring.is_available() {
            return Ok(SavedCredentialsStatusDto {
                available: false,
                saved_book_paths: Vec::new(),
                saved_host_urls: Vec::new(),
            });
        }
        let mut saved_book_paths = Vec::new();
        for raw_path in paths.into_iter().take(32) {
            let trimmed = raw_path.trim();
            if trimmed.is_empty() || saved_book_paths.iter().any(|p: &String| p == trimmed) {
                continue;
            }
            if let Some(key) = crate::keychain::credential_account_key(
                crate::keychain::DesktopCredentialKind::LocalBook,
                trimmed,
            ) {
                if matches!(self.inner.keyring.load(&key), Ok(Some(_))) {
                    saved_book_paths.push(trimmed.to_string());
                }
            }
        }
        let mut saved_host_urls = Vec::new();
        for raw_url in host_urls.into_iter().take(32) {
            let Some(norm_url) = caishen_remote::settings::normalize_hosted_url(&raw_url) else {
                continue;
            };
            if saved_host_urls.iter().any(|u: &String| u == &norm_url) {
                continue;
            }
            if let Some(key) = crate::keychain::credential_account_key(
                crate::keychain::DesktopCredentialKind::HostedServer,
                &norm_url,
            ) {
                if matches!(self.inner.keyring.load(&key), Ok(Some(_))) {
                    saved_host_urls.push(norm_url);
                }
            }
        }
        Ok(SavedCredentialsStatusDto {
            available: true,
            saved_book_paths,
            saved_host_urls,
        })
    }

    pub fn unlock_saved_book(&self, path: String) -> Result<BookStatusDto, IpcError> {
        let Some(key) = crate::keychain::credential_account_key(
            crate::keychain::DesktopCredentialKind::LocalBook,
            &path,
        ) else {
            return Err(IpcError::new("invalid_constraint"));
        };
        let secret = match self.inner.keyring.load(&key) {
            Ok(Some(secret)) => secret,
            Ok(None) => return Err(IpcError::new("not_found")),
            Err(crate::keychain::KeyringError::Unavailable(_)) => {
                return Err(IpcError::new("keychain_unavailable"))
            }
            Err(crate::keychain::KeyringError::Backend(_)) => {
                return Err(IpcError::new("keychain_unlock_required"))
            }
        };
        let res = self.open_book(OpenBookReq {
            path,
            passphrase: secret.as_str().to_string(),
            remember_passphrase: None,
        });
        if let Err(ref err) = res {
            if err.code == "wrong_passphrase" {
                let _ = self.inner.keyring.delete(&key);
            }
        }
        res
    }

    pub fn connect_saved_hosted(
        &self,
        req: ConnectSavedHostedReq,
    ) -> Result<BookStatusDto, IpcError> {
        let Some(key) = crate::keychain::credential_account_key(
            crate::keychain::DesktopCredentialKind::HostedServer,
            &req.url,
        ) else {
            return Err(IpcError::new("insecure_scheme"));
        };
        let secret = match self.inner.keyring.load(&key) {
            Ok(Some(secret)) => secret,
            Ok(None) => return Err(IpcError::new("not_found")),
            Err(crate::keychain::KeyringError::Unavailable(_)) => {
                return Err(IpcError::new("keychain_unavailable"))
            }
            Err(crate::keychain::KeyringError::Backend(_)) => {
                return Err(IpcError::new("keychain_unlock_required"))
            }
        };
        let res = self.connect_hosted(ConnectHostedReq {
            url: req.url,
            token: secret.as_str().to_string(),
            trusted_cert_pem: req.trusted_cert_pem,
            trust_public_roots: req.trust_public_roots,
            save_to_keychain: None,
        });
        if let Err(ref err) = res {
            if err.code == "unauthorized" {
                let _ = self.inner.keyring.delete(&key);
            }
        }
        res
    }

    pub fn forget_saved_credential(&self, kind: String, target: String) -> Result<(), IpcError> {
        let Some(parsed_kind) = crate::keychain::DesktopCredentialKind::parse(&kind) else {
            return Err(IpcError::new("invalid_constraint"));
        };
        let Some(key) = crate::keychain::credential_account_key(parsed_kind, &target) else {
            return Ok(());
        };
        match self.inner.keyring.delete(&key) {
            Ok(()) => Ok(()),
            Err(crate::keychain::KeyringError::Unavailable(_)) => Ok(()),
            Err(crate::keychain::KeyringError::Backend(_)) => {
                Err(IpcError::new("keychain_unlock_required"))
            }
        }
    }

    pub fn unlock_from_keychain(&self) -> Result<BookStatusDto, IpcError> {
        Err(IpcError::new("hosted_mode_unsupported"))
    }

    pub fn clear_mobile_keychain_token(&self) -> Result<(), IpcError> {
        Ok(())
    }

    pub fn hosted_request_backup(&self) -> Result<HostedBackupResultDto, IpcError> {
        match self.try_hosted_null("hosted_request_backup") {
            Some(res) => res,
            None => Err(IpcError::new("hosted_mode_unsupported")),
        }
    }

    pub(crate) fn with_book_read<T, F>(&self, f: F) -> Result<T, IpcError>
    where
        F: FnOnce(&Book) -> Result<T, BookError>,
    {
        let guard = self.state().read().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        f(book).map_err(map_book_error)
    }

    pub(crate) fn with_book_write<T, F>(&self, f: F) -> Result<T, IpcError>
    where
        F: FnOnce(&mut Book) -> Result<T, BookError>,
    {
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        f(book).map_err(map_book_error)
    }

    pub(crate) fn snapshot_hosted_client(&self) -> Result<Option<(Client, u64)>, IpcError> {
        let guard = self.state().read().expect("desktop state lock poisoned");
        if let Some(ref client) = guard.remote {
            return Ok(Some((client.clone(), guard.session_gen)));
        }
        if guard.disconnected {
            return Err(IpcError::new("disconnected"));
        }
        Ok(None)
    }

    pub(crate) fn handle_hosted_error(&self, started_gen: u64, err: &RemoteIpcError) {
        if err.code == "disconnected" {
            let mut disconnected_gen = None;
            {
                let mut guard = self.state().write().expect("desktop state lock poisoned");
                if guard.session_gen == started_gen {
                    disconnected_gen = Some(self.advance_session_gen(&mut guard));
                    guard.remote = None;
                    guard.disconnected = true;
                    guard.session = Session::new();
                }
            }
            if let Some(new_gen) = disconnected_gen {
                self.inner.clipboard.clear_for_session_gen(new_gen);
            }
        }
    }

    /// Dispatches `command` via the active hosted [`Client`] if the desktop is in hosted mode,
    /// NEVER holding `self.state` lock across blocking HTTP I/O (`H2`) and NEVER evaluating
    /// `build_args` in embedded mode (eliminating unnecessary JSON heap allocations and stray
    /// secret serialization on local books).
    pub(crate) fn try_hosted_with<T, F>(
        &self,
        command: &str,
        build_args: F,
    ) -> Option<Result<T, IpcError>>
    where
        T: DeserializeOwned,
        F: FnOnce() -> Value,
    {
        let (client, started_gen) = match self.snapshot_hosted_client() {
            Ok(Some(pair)) => pair,
            Ok(None) => return None,
            Err(err) => return Some(Err(err)),
        };

        let args = build_args();
        let mut res = gateway::dispatch(&client, &Session::new(), command, args);

        let guard = self.state().read().expect("desktop state lock poisoned");
        if guard.session_gen != started_gen {
            if let Ok(ref mut val) = res {
                gateway::zeroize_secret_json_fields(val);
            }
            return Some(Err(IpcError::new("locked")));
        }
        drop(guard);

        match res {
            Ok(val) => Some(serde_json::from_value(val).map_err(|e| {
                IpcError::with_details(
                    "internal",
                    json!({ "detail": format!("hosted dto decode: {e}") }),
                )
            })),
            Err(err) => {
                self.handle_hosted_error(started_gen, &err);
                Some(Err(map_remote_ipc_error(err)))
            }
        }
    }

    /// Zero-argument hosted dispatch helper backed by [`Self::try_hosted_with`].
    pub(crate) fn try_hosted_null<T: DeserializeOwned>(
        &self,
        command: &str,
    ) -> Option<Result<T, IpcError>> {
        self.try_hosted_with(command, || Value::Null)
    }

    pub fn lock_book(&self) {
        let locked_gen = {
            let mut guard = self.state().write().expect("desktop state lock poisoned");
            let locked_gen = self.advance_session_gen(&mut guard);
            if let Some(mut book) = guard.book.take() {
                book.lock();
            }
            guard.remote = None;
            guard.disconnected = false;
            guard.session = Session::new();
            locked_gen
        };
        // Fence the clipboard worker after bumping `session_gen` so any late in-flight
        // `copy_secret_to_clipboard` from an older session is dropped & zeroized without
        // touching the OS clipboard or arming the 30s buffer.
        self.inner.clipboard.clear_for_session_gen(locked_gen);
    }

    pub fn book_status(&self) -> Result<BookStatusDto, IpcError> {
        let guard = self.state().read().expect("desktop state lock poisoned");
        build_status(&guard)
    }

    pub fn list_people(&self) -> Result<Vec<PersonDto>, IpcError> {
        if let Some(res) = self.try_hosted_null("list_people") {
            return res;
        }
        let people = self.with_book_read(|book| book.list_people())?;
        Ok(people.into_iter().map(PersonDto::from).collect())
    }

    pub fn create_person(&self, req: CreatePersonReq) -> Result<PersonDto, IpcError> {
        if let Some(res) = self.try_hosted_with("create_person", || json!({ "req": &req })) {
            return res;
        }
        let person = self.with_book_write(|book| {
            book.create_person(NewPerson {
                legal_name: req.legal_name,
                preferred_name: req.preferred_name,
                kind: req.kind,
                color: req.color,
                relationship: req.relationship,
            })
        })?;
        Ok(PersonDto::from(person))
    }

    pub fn list_accounts(
        &self,
        filter: Option<RegisterFilterDto>,
    ) -> Result<AccountsViewDto, IpcError> {
        if let Some(res) = self.try_hosted_with("list_accounts", || json!({ "filter": &filter })) {
            return res;
        }
        let core_filter = filter.unwrap_or_default().to_core()?;
        let (rows, footer, snapshot, numbers) = self.with_book_read(|book| {
            let (rows, footer, snapshot) = book.accounts_view_snapshot(core_filter)?;
            let numbers = book.all_account_numbers()?;
            Ok((rows, footer, snapshot, numbers))
        })?;
        let rows = rows
            .into_iter()
            .map(|r| {
                let mut dto = AccountRowDto::from(r);
                dto.account_number = numbers.get(&dto.id).cloned();
                dto
            })
            .collect();
        let footer = FooterDto::from(footer);
        let snapshot = snapshot.map(SnapshotDto::from);
        let filterable_fields = RegisterFilter::field_names("account")
            .iter()
            .map(|s| (*s).to_string())
            .collect();

        Ok(AccountsViewDto {
            rows,
            footer,
            snapshot,
            filterable_fields,
        })
    }

    pub fn create_account(&self, mut req: CreateAccountReq) -> Result<AccountRowDto, IpcError> {
        if let Some(res) = self.try_hosted_with("create_account", || json!({ "req": &req })) {
            return res;
        }
        let bucket = parse_optional_bucket(req.bucket.as_deref())?;
        let credit_limit = parse_optional_minor_str(req.credit_limit_minor.as_deref())?;
        let annual_fee = parse_optional_minor_str(req.annual_fee_minor.as_deref())?;

        let row = self.with_book_write(|book| {
            book.create_account(NewAccount {
                name: std::mem::take(&mut req.name),
                kind: std::mem::take(&mut req.kind),
                subtype: req.subtype.take(),
                primary_owner_id: req.primary_owner_id,
                additional_owner_ids: std::mem::take(&mut req.additional_owner_ids),
                currency: std::mem::take(&mut req.currency),
                bucket,
                credit_limit,
                annual_fee,
                due_day: req.due_day,
                statement_close_day: req.statement_close_day,
                login_url: req.login_url.take(),
                login_username: req.login_username.take(),
                notes: req.notes.take(),
                secret_note: req.secret_note.take(),
                last4: req.last4.take(),
                business: req.business,
            })
        })?;
        Ok(AccountRowDto::from(row))
    }

    pub fn needs_review(&self) -> Result<NeedsReviewDto, IpcError> {
        if let Some(res) = self.try_hosted_null("needs_review") {
            return res;
        }
        let (rows, footer, snapshot, today, numbers) = self.with_book_read(|book| {
            let (rows, footer, snapshot, today) = book.needs_review_view_snapshot()?;
            let numbers = book.all_account_numbers()?;
            Ok((rows, footer, snapshot, today, numbers))
        })?;

        Ok(NeedsReviewDto {
            rows: rows
                .into_iter()
                .map(|r| {
                    let mut dto = AccountRowDto::from(r);
                    dto.account_number = numbers.get(&dto.id).cloned();
                    dto
                })
                .collect(),
            footer: FooterDto::from(footer),
            snapshot: snapshot.map(SnapshotDto::from),
            today: today.to_string(),
        })
    }

    pub fn get_nav_counts(&self) -> Result<NavCounts, IpcError> {
        if let Some(res) = self.try_hosted_null("get_nav_counts") {
            return res;
        }
        self.with_book_read(|book| book.nav_counts())
    }

    pub fn parse_money_input(
        &self,
        input: &str,
        currency_code: &str,
    ) -> Result<String, IpcError> {
        if let Some(res) = self.try_hosted_with("parse_money_input", || {
            json!({ "input": &input, "currency_code": &currency_code })
        }) {
            return res;
        }
        let guard = self.state().read().expect("desktop state lock poisoned");
        let scale = if let Some(ref book) = guard.book {
            book.currency_scale(currency_code).map_err(map_book_error)?
        } else if currency_code == "USD" {
            2
        } else {
            return Err(IpcError::new("locked"));
        };

        let minor = parse_user_money_input(input, scale).map_err(|err| match err {
            MoneyError::Overflow => IpcError::new("money_overflow"),
            MoneyError::BadRatio => IpcError::new("invalid_money"),
        })?;
        Ok(minor.to_string())
    }

    pub fn save_balance(&self, req: SaveBalanceReq) -> Result<SaveBalanceResponseDto, IpcError> {
        if let Some(res) = self.try_hosted_with("save_balance", || json!({ "req": &req })) {
            return res;
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let DesktopState {
            ref mut book,
            ref session,
            ..
        } = *guard;
        let book = book.as_mut().ok_or_else(|| IpcError::new("locked"))?;

        let idempotency_key = Uuid::parse_str(req.idempotency_key.trim())
            .map_err(|_| IpcError::new("invalid_constraint"))?;
        let edit = match req.edit {
            BalanceEditDto::ConfirmUnchanged => BalanceEdit::ConfirmUnchanged,
            BalanceEditDto::Set {
                amount_minor,
                as_of,
            } => {
                let parsed_date = parse_required_date(&as_of)?;
                let amount = parse_optional_minor_str(amount_minor.as_deref())?;
                BalanceEdit::Set {
                    amount,
                    as_of: parsed_date,
                }
            }
        };

        let cmd = SaveBalance {
            account_id: req.account_id,
            expected_version: req.expected_version,
            idempotency_key,
            edit,
        };
        let outcome = book
            .save_balance_in_session(session, cmd)
            .map_err(map_book_error)?;

        let (outcome_str, current_version) = match outcome {
            SaveOutcome::Applied(_) => ("applied".to_string(), None),
            SaveOutcome::Confirmed => ("confirmed".to_string(), None),
            SaveOutcome::Replay(_) => ("replay".to_string(), None),
            SaveOutcome::Conflict { current_version } => {
                ("conflict".to_string(), Some(current_version))
            }
        };

        let (row, footer, snapshot) = book
            .account_row_footer_and_snapshot(req.account_id, RegisterFilter::default())
            .map_err(map_book_error)?;
        let mut row_dto = AccountRowDto::from(row);
        row_dto.account_number = book
            .account_number_for(row_dto.id)
            .map_err(map_book_error)?;

        Ok(SaveBalanceResponseDto {
            outcome: outcome_str,
            current_version,
            row: row_dto,
            footer: FooterDto::from(footer),
            snapshot: snapshot.map(SnapshotDto::from),
        })
    }

    pub fn undo_last(&self) -> Result<UndoResponseDto, IpcError> {
        if let Some(res) = self.try_hosted_null("undo_last") {
            return res;
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let DesktopState {
            ref mut book,
            ref session,
            ..
        } = *guard;
        let book = book.as_mut().ok_or_else(|| IpcError::new("locked"))?;

        match book.undo_last(session).map_err(map_book_error)? {
            UndoOutcome::Empty => Ok(UndoResponseDto {
                status: "refused".to_string(),
                reason: Some("empty".to_string()),
                row: None,
                footer: None,
                snapshot: None,
            }),
            UndoOutcome::VersionMismatch { current_row } => {
                let (footer, snapshot) = book
                    .footer_and_snapshot(RegisterFilter::default())
                    .map_err(map_book_error)?;
                let mut row_dto = AccountRowDto::from(current_row);
                row_dto.account_number = book
                    .account_number_for(row_dto.id)
                    .map_err(map_book_error)?;
                Ok(UndoResponseDto {
                    status: "refused".to_string(),
                    reason: Some("version_mismatch".to_string()),
                    row: Some(row_dto),
                    footer: Some(FooterDto::from(footer)),
                    snapshot: snapshot.map(SnapshotDto::from),
                })
            }
            UndoOutcome::Undone(restored) => {
                let (footer, snapshot) = book
                    .footer_and_snapshot(RegisterFilter::default())
                    .map_err(map_book_error)?;
                let mut row_dto = AccountRowDto::from(restored);
                row_dto.account_number = book
                    .account_number_for(row_dto.id)
                    .map_err(map_book_error)?;
                Ok(UndoResponseDto {
                    status: "undone".to_string(),
                    reason: None,
                    row: Some(row_dto),
                    footer: Some(FooterDto::from(footer)),
                    snapshot: snapshot.map(SnapshotDto::from),
                })
            }
        }
    }

    pub fn search_book(&self, query: &str) -> Result<Vec<SearchHitDto>, IpcError> {
        if let Some(res) = self.try_hosted_with("search_book", || json!({ "query": &query })) {
            return res;
        }
        let hits = self.with_book_read(|book| book.search(query))?;
        Ok(hits.into_iter().map(SearchHitDto::from).collect())
    }

    pub fn reveal_secret(&self, req: RevealSecretReq) -> Result<RevealSecretDto, IpcError> {
        if let Some(res) = self.try_hosted_with("reveal_secret", || json!({ "req": &req })) {
            return res;
        }
        let value = self.with_book_read(|book| book.reveal_secret(&req.entity, req.id, &req.field))?;
        Ok(RevealSecretDto { value })
    }

    pub fn copy_secret_to_clipboard(
        &self,
        req: RevealSecretReq,
    ) -> Result<CopySecretDto, IpcError> {
        let (mut revealed, started_gen) =
            if let Some((client, started_gen)) = self.snapshot_hosted_client()? {
                let mut res = gateway::dispatch(
                    &client,
                    &Session::new(),
                    "reveal_secret",
                    json!({ "req": &req }),
                );
                {
                    let guard = self.state().read().expect("desktop state lock poisoned");
                    if guard.session_gen != started_gen {
                        if let Ok(Value::Object(ref mut map)) = res {
                            if let Some(Value::String(secret)) = map.get_mut("value") {
                                secret.zeroize();
                            }
                        }
                        return Err(IpcError::new("locked"));
                    }
                }
                let val = match res {
                    Ok(v) => v,
                    Err(err) => {
                        self.handle_hosted_error(started_gen, &err);
                        return Err(map_remote_ipc_error(err));
                    }
                };
                let dto: RevealSecretDto = serde_json::from_value(val).map_err(|e| {
                    IpcError::with_details(
                        "internal",
                        json!({ "detail": format!("hosted dto decode: {e}") }),
                    )
                })?;
                (dto, started_gen)
            } else {
                let guard = self.state().read().expect("desktop state lock poisoned");
                let started_gen = guard.session_gen;
                let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
                let value = book
                    .reveal_secret(&req.entity, req.id, &req.field)
                    .map_err(map_book_error)?;
                (RevealSecretDto { value }, started_gen)
            };

        let Some(secret) = revealed.value.take() else {
            return Ok(CopySecretDto {
                copied: false,
                auto_clear_supported: false,
                clear_after_seconds: self.inner.clipboard.clear_after_seconds(),
            });
        };
        self.inner
            .clipboard
            .copy_secret_for_session(Zeroizing::new(secret), started_gen)
            .ok_or_else(|| IpcError::new("locked"))
    }

    pub fn list_currencies(&self) -> Result<Vec<CurrencyDto>, IpcError> {
        if let Some(res) = self.try_hosted_null("list_currencies") {
            return res;
        }
        let list = self.with_book_read(|book| book.list_currencies())?;
        Ok(list.into_iter().map(CurrencyDto::from).collect())
    }

    pub fn upsert_currency(&self, req: UpsertCurrencyReq) -> Result<CurrencyDto, IpcError> {
        if let Some(res) = self.try_hosted_with("upsert_currency", || json!({ "req": &req })) {
            return res;
        }
        let rec = self.with_book_write(|book| book.upsert_currency(&req.code, req.scale))?;
        Ok(CurrencyDto::from(rec))
    }

    pub fn list_quotes(&self) -> Result<Vec<QuoteDto>, IpcError> {
        if let Some(res) = self.try_hosted_null("list_quotes") {
            return res;
        }
        let quotes = self.with_book_read(|book| book.list_quotes())?;
        Ok(quotes.into_iter().map(QuoteDto::from).collect())
    }

    pub fn add_quote(&self, req: AddQuoteReq) -> Result<QuoteDto, IpcError> {
        if let Some(res) = self.try_hosted_with("add_quote", || json!({ "req": &req })) {
            return res;
        }
        let numerator = req
            .numerator
            .trim()
            .parse::<i64>()
            .map_err(|_| IpcError::new("bad_ratio"))?;
        let denominator = req
            .denominator
            .trim()
            .parse::<i64>()
            .map_err(|_| IpcError::new("bad_ratio"))?;
        let as_of = parse_required_date(&req.as_of)?;

        let created = self.with_book_write(|book| {
            book.add_quote(NewQuote {
                base_code: req.base_code,
                quote_currency: req.quote_currency,
                numerator,
                denominator,
                as_of,
            })
        })?;
        Ok(QuoteDto::from(created))
    }

    pub fn delete_quote(&self, quote_id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted_with("delete_quote", || json!({ "quote_id": &quote_id }))
        {
            return res;
        }
        self.with_book_write(|book| book.delete_quote(quote_id))
    }

    pub fn list_investments(
        &self,
        filter: Option<RegisterFilterDto>,
    ) -> Result<InvestmentsViewDto, IpcError> {
        if let Some(res) = self.try_hosted_with("list_investments", || json!({ "filter": &filter }))
        {
            return res;
        }
        let mut core_filter = match filter {
            Some(dto) => dto.to_core()?,
            None => RegisterFilter::default(),
        };
        gateway::restrict_filter_kinds(&mut core_filter, INVESTMENT_KINDS, is_investment_kind);

        let (rows, footer, snapshot, numbers) = self.with_book_read(|book| {
            let (rows, footer, snapshot) = book.investments_view_snapshot(core_filter)?;
            let numbers = book.all_account_numbers()?;
            Ok((rows, footer, snapshot, numbers))
        })?;
        Ok(InvestmentsViewDto {
            rows: rows
                .into_iter()
                .map(|r| {
                    let mut dto = InvestmentRowDto::from(r);
                    dto.account.account_number = numbers.get(&dto.account.id).cloned();
                    dto
                })
                .collect(),
            footer: FooterDto::from(footer),
            snapshot: snapshot.map(SnapshotDto::from),
        })
    }

    pub fn set_receivable_detail(
        &self,
        req: SetReceivableDetailReq,
    ) -> Result<ReceivableDetailDto, IpcError> {
        if let Some(res) =
            self.try_hosted_with("set_receivable_detail", || json!({ "req": &req }))
        {
            return res;
        }
        let detail = self.with_book_write(|book| {
            book.set_receivable_detail(req.account_id, &req.counterparty_name)
        })?;
        Ok(ReceivableDetailDto::from(detail))
    }

    pub fn set_expected_inflow_detail(
        &self,
        req: SetExpectedInflowDetailReq,
    ) -> Result<ExpectedInflowUpdateDto, IpcError> {
        if let Some(res) =
            self.try_hosted_with("set_expected_inflow_detail", || json!({ "req": &req }))
        {
            return res;
        }
        let status = ExpectedInflowStatus::from_str_name(&req.status)
            .ok_or_else(|| IpcError::new("invalid_constraint"))?;
        let received_on = parse_optional_date(req.received_on.as_deref())?;
        let (detail, footer, snapshot) = self.with_book_write(|book| {
            let detail = book.set_expected_inflow_detail(ExpectedInflowDetail {
                account_id: req.account_id,
                reason: req.reason,
                tax_year: req.tax_year,
                status,
                received_on,
            })?;
            let inv_filter = RegisterFilter {
                kinds: Some(INVESTMENT_KINDS.iter().map(|s| (*s).to_string()).collect()),
                ..Default::default()
            };
            let (footer, snapshot) = book.footer_and_snapshot(inv_filter)?;
            Ok((detail, footer, snapshot))
        })?;
        Ok(ExpectedInflowUpdateDto {
            detail: ExpectedInflowDetailDto::from(detail),
            footer: FooterDto::from(footer),
            snapshot: snapshot.map(SnapshotDto::from),
        })
    }

    pub fn list_account_subtypes(
        &self,
        account_kind: Option<String>,
    ) -> Result<Vec<AccountSubtypeDto>, IpcError> {
        if let Some(res) = self.try_hosted_with("list_account_subtypes", || {
            json!({ "account_kind": &account_kind })
        }) {
            return res;
        }
        let rows = self.with_book_read(|book| book.list_account_subtypes(account_kind.as_deref()))?;
        Ok(rows.into_iter().map(AccountSubtypeDto::from).collect())
    }

    pub fn add_account_subtype(
        &self,
        req: AddAccountSubtypeReq,
    ) -> Result<AccountSubtypeDto, IpcError> {
        if let Some(res) = self.try_hosted_with("add_account_subtype", || json!({ "req": &req })) {
            return res;
        }
        let created = self.with_book_write(|book| {
            book.add_account_subtype(&req.account_kind, &req.code, &req.label)
        })?;
        Ok(AccountSubtypeDto::from(created))
    }

    pub fn list_retirement_and_education(
        &self,
        filter: Option<RegisterFilterDto>,
    ) -> Result<RetirementEducationViewDto, IpcError> {
        if let Some(res) = self.try_hosted_with("list_retirement_and_education", || {
            json!({ "filter": &filter })
        }) {
            return res;
        }
        let mut core_filter = match filter {
            Some(dto) => dto.to_core()?,
            None => RegisterFilter::default(),
        };
        gateway::restrict_filter_kinds(
            &mut core_filter,
            RETIREMENT_EDUCATION_KINDS,
            is_retirement_or_education_kind,
        );

        let (rows, footer, snapshot, numbers) = self.with_book_read(|book| {
            let (rows, footer, snapshot) = book.retirement_and_education_view_snapshot(core_filter)?;
            let numbers = book.retirement_account_numbers()?;
            Ok((rows, footer, snapshot, numbers))
        })?;
        Ok(RetirementEducationViewDto {
            rows: rows
                .into_iter()
                .map(|r| {
                    let mut dto = RetirementEducationRowDto::from(r);
                    let num = numbers.get(&dto.account.id).cloned();
                    dto.account_number = num.clone();
                    dto.account.account_number = num;
                    dto
                })
                .collect(),
            footer: FooterDto::from(footer),
            snapshot: snapshot.map(SnapshotDto::from),
        })
    }

    pub fn set_retirement_education_detail(
        &self,
        mut req: SetRetirementEducationDetailReq,
    ) -> Result<RetirementEducationDetailDto, IpcError> {
        if let Some(res) = self.try_hosted_with("set_retirement_education_detail", || {
            json!({ "req": &req })
        }) {
            return res;
        }
        let (updated, num) = self.with_book_write(|book| {
            let updated = book.set_retirement_education_detail(RetirementEducationDetailInput {
                account_id: req.account_id,
                account_number: req.account_number.take(),
                clear_account_number: req.clear_account_number,
                last4: req.last4.take(),
                custodian_person_id: req.custodian_person_id,
                accepts_employer_contributions: req.accepts_employer_contributions,
            })?;
            let num = book
                .reveal_secret(
                    "retirement_education_detail",
                    updated.account_id,
                    "account_number",
                )
                .ok()
                .flatten();
            Ok((updated, num))
        })?;
        let mut dto = RetirementEducationDetailDto::from(updated);
        dto.account_number = num;
        Ok(dto)
    }

    pub fn set_account_beneficiaries(
        &self,
        req: SetAccountBeneficiariesReq,
    ) -> Result<Vec<BeneficiaryDto>, IpcError> {
        if let Some(res) =
            self.try_hosted_with("set_account_beneficiaries", || json!({ "req": &req }))
        {
            return res;
        }
        let input = req
            .beneficiaries
            .into_iter()
            .map(|b| BeneficiaryInput {
                person_id: b.person_id,
                percent_bps: b.percent_bps,
            })
            .collect();
        let saved =
            self.with_book_write(|book| book.set_account_beneficiaries(req.account_id, input))?;
        Ok(saved.into_iter().map(BeneficiaryDto::from).collect())
    }

    pub fn list_benefits_records(
        &self,
        person_id: Option<i64>,
    ) -> Result<Vec<BenefitsRecordDto>, IpcError> {
        if let Some(res) = self.try_hosted_with("list_benefits_records", || {
            json!({ "person_id": &person_id })
        }) {
            return res;
        }
        let rows = self.with_book_read(|book| book.list_benefits_records(person_id))?;
        Ok(rows.into_iter().map(BenefitsRecordDto::from).collect())
    }

    pub fn create_benefits_record(
        &self,
        req: CreateBenefitsRecordReq,
    ) -> Result<BenefitsRecordDto, IpcError> {
        if let Some(res) =
            self.try_hosted_with("create_benefits_record", || json!({ "req": &req }))
        {
            return res;
        }
        let created = self.with_book_write(|book| {
            book.create_benefits_record(NewBenefitsRecord {
                person_id: req.person_id,
                program_name: req.program_name,
                login_url: req.login_url,
                login_username: req.login_username,
                notes: req.notes,
            })
        })?;
        Ok(BenefitsRecordDto::from(created))
    }

    pub fn update_benefits_record(
        &self,
        req: UpdateBenefitsRecordReq,
    ) -> Result<BenefitsRecordDto, IpcError> {
        if let Some(res) =
            self.try_hosted_with("update_benefits_record", || json!({ "req": &req }))
        {
            return res;
        }
        let updated = self.with_book_write(|book| {
            book.update_benefits_record(UpdateBenefitsRecord {
                id: req.id,
                expected_version: req.expected_version,
                person_id: req.person_id,
                program_name: req.program_name,
                login_url: req.login_url,
                login_username: req.login_username,
                notes: req.notes,
            })
        })?;
        Ok(BenefitsRecordDto::from(updated))
    }

    pub fn delete_benefits_record(&self, id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted_with("delete_benefits_record", || json!({ "id": &id })) {
            return res;
        }
        self.with_book_write(|book| book.delete_benefits_record(id))
    }

    pub fn list_loans(&self, filter: Option<RegisterFilterDto>) -> Result<LoansViewDto, IpcError> {
        if let Some(res) = self.try_hosted_with("list_loans", || json!({ "filter": &filter })) {
            return res;
        }
        let mut core_filter = match filter {
            Some(dto) => dto.to_core()?,
            None => RegisterFilter::default(),
        };
        core_filter.kinds = Some(vec!["loan".to_string()]);

        let (rows, footer, snapshot, numbers) = self.with_book_read(|book| {
            let (rows, footer, snapshot) = book.loans_view_snapshot(core_filter)?;
            let numbers = book.all_account_numbers()?;
            Ok((rows, footer, snapshot, numbers))
        })?;
        Ok(LoansViewDto {
            rows: rows
                .into_iter()
                .map(|r| {
                    let mut dto = LoanRowDto::from(r);
                    dto.account.account_number = numbers.get(&dto.account.id).cloned();
                    dto
                })
                .collect(),
            footer: FooterDto::from(footer),
            snapshot: snapshot.map(SnapshotDto::from),
        })
    }

    pub fn set_loan_detail(&self, req: SetLoanDetailReq) -> Result<LoanRowDto, IpcError> {
        if let Some(res) = self.try_hosted_with("set_loan_detail", || json!({ "req": &req })) {
            return res;
        }
        let payment_amount = parse_optional_minor_str(req.payment_amount_minor.as_deref())?;
        let original_amount = parse_optional_minor_str(req.original_amount_minor.as_deref())?;
        let payoff_payment_amount =
            parse_optional_minor_str(req.payoff_payment_amount_minor.as_deref())?;
        let next_due_on = parse_optional_date(req.next_due_on.as_deref())?;
        let payoff_target_date = parse_optional_date(req.payoff_target_date.as_deref())?;

        let updated = self.with_book_write(|book| {
            book.set_loan_detail(LoanDetailInput {
                account_id: req.account_id,
                interest_rate_bps: req.interest_rate_bps,
                payment_amount,
                payment_cadence: req.payment_cadence,
                next_due_on,
                original_amount,
                payoff_payment_amount,
                payoff_cadence: req.payoff_cadence,
                payoff_target_date,
                linked_property_id: req.linked_property_id,
                linked_vehicle_id: req.linked_vehicle_id,
            })
        })?;
        Ok(LoanRowDto::from(updated))
    }

    pub fn list_properties(
        &self,
        filter: Option<PropertyFilterDto>,
    ) -> Result<PropertiesViewDto, IpcError> {
        if let Some(res) = self.try_hosted_with("list_properties", || json!({ "filter": &filter }))
        {
            return res;
        }
        let f = filter.unwrap_or_default();
        let (rows, footer, snapshot) = self.with_book_read(|book| {
            book.properties_view_snapshot(
                f.person_id,
                f.include_closed.unwrap_or(false),
                f.include_entities,
            )
        })?;
        Ok(PropertiesViewDto {
            rows: rows.into_iter().map(PropertyRowDto::from).collect(),
            footer: PropertyFooterDto::from(footer),
            snapshot: snapshot.map(SnapshotDto::from),
        })
    }

    pub fn create_property(&self, req: CreatePropertyReq) -> Result<PropertyRowDto, IpcError> {
        if let Some(res) = self.try_hosted_with("create_property", || json!({ "req": &req })) {
            return res;
        }
        let bucket = parse_optional_bucket(req.bucket.as_deref())?;
        let acquired_on = parse_optional_date(req.acquired_on.as_deref())?;
        let closed_on = parse_optional_date(req.closed_on.as_deref())?;
        let hoa_amount = parse_optional_minor_str(req.hoa_amount_minor.as_deref())?;
        let property_tax_amount =
            parse_optional_minor_str(req.property_tax_amount_minor.as_deref())?;

        let created = self.with_book_write(|book| {
            book.create_property(NewProperty {
                nickname: req.nickname,
                kind: req.kind,
                street: req.street,
                locality: req.locality,
                region: req.region,
                postal_code: req.postal_code,
                country: req.country,
                primary_owner_id: req.primary_owner_id,
                additional_owner_ids: req.additional_owner_ids,
                acquired_on,
                closed_on,
                value_basis: req.value_basis,
                hoa_amount,
                hoa_cadence: req.hoa_cadence,
                property_tax_amount,
                property_tax_cadence: req.property_tax_cadence,
                linked_loan_id: req.linked_loan_id,
                linked_policy_id: req.linked_policy_id,
                bucket,
                counts_toward_net_worth: req.counts_toward_net_worth,
                business: req.business,
                notes: req.notes,
            })
        })?;
        Ok(PropertyRowDto::from(created))
    }

    pub fn update_property(&self, req: UpdatePropertyReq) -> Result<PropertyRowDto, IpcError> {
        if let Some(res) = self.try_hosted_with("update_property", || json!({ "req": &req })) {
            return res;
        }
        let bucket = Bucket::from_str_name(&req.bucket)
            .ok_or_else(|| IpcError::new("invalid_constraint"))?;
        let acquired_on = parse_optional_date(req.acquired_on.as_deref())?;
        let closed_on = parse_optional_date(req.closed_on.as_deref())?;
        let hoa_amount = parse_optional_minor_str(req.hoa_amount_minor.as_deref())?;
        let property_tax_amount =
            parse_optional_minor_str(req.property_tax_amount_minor.as_deref())?;

        let updated = self.with_book_write(|book| {
            book.update_property(UpdateProperty {
                id: req.id,
                expected_version: req.expected_version,
                nickname: req.nickname,
                kind: req.kind,
                street: req.street,
                locality: req.locality,
                region: req.region,
                postal_code: req.postal_code,
                country: req.country,
                primary_owner_id: req.primary_owner_id,
                additional_owner_ids: req.additional_owner_ids,
                acquired_on,
                closed_on,
                value_basis: req.value_basis,
                hoa_amount,
                hoa_cadence: req.hoa_cadence,
                property_tax_amount,
                property_tax_cadence: req.property_tax_cadence,
                linked_loan_id: req.linked_loan_id,
                linked_policy_id: req.linked_policy_id,
                bucket,
                counts_toward_net_worth: req.counts_toward_net_worth,
                business: req.business,
                notes: req.notes,
            })
        })?;
        Ok(PropertyRowDto::from(updated))
    }

    pub fn save_property_value(
        &self,
        req: SavePropertyValueReq,
    ) -> Result<SavePropertyValueResponseDto, IpcError> {
        if let Some(res) = self.try_hosted_with("save_property_value", || json!({ "req": &req })) {
            return res;
        }
        let amount = parse_optional_minor_str(req.amount_minor.as_deref())?;
        let as_of = parse_required_date(&req.as_of)?;

        let (row, footer, snapshot) = self.with_book_write(|book| {
            let row = book.save_property_value(PropertyValueEdit {
                property_id: req.property_id,
                expected_version: req.expected_version,
                amount,
                as_of,
            })?;
            let (_, footer, snapshot) = book.properties_view_snapshot(None, false, None)?;
            Ok((row, footer, snapshot))
        })?;
        Ok(SavePropertyValueResponseDto {
            row: PropertyRowDto::from(row),
            footer: PropertyFooterDto::from(footer),
            snapshot: snapshot.map(SnapshotDto::from),
        })
    }

    pub fn net_worth_overview(
        &self,
        filter: Option<NetWorthFilterDto>,
    ) -> Result<NetWorthOverviewDto, IpcError> {
        if let Some(res) =
            self.try_hosted_with("net_worth_overview", || json!({ "filter": &filter }))
        {
            return res;
        }
        let f = filter.unwrap_or_default();
        let (live_core, snapshots_core, default_include_entities, acc_names, prop_names) = self
            .with_book_read(|book| {
                book.net_worth_overview_excluding(
                    f.person_id,
                    f.include_entities,
                    &f.ignored_person_ids,
                )
            })?;

        let mut live = LiveNetWorthDto::from(live_core);
        let mut snapshots: Vec<SnapshotDto> =
            snapshots_core.into_iter().map(SnapshotDto::from).collect();

        if !acc_names.is_empty() || !prop_names.is_empty() {
            let label_gap = |gap: &mut SnapshotGapDto| {
                gap.label = gap
                    .account_id
                    .and_then(|id| acc_names.get(&id).cloned())
                    .or_else(|| gap.property_id.and_then(|id| prop_names.get(&id).cloned()));
            };
            for gap in &mut live.gaps {
                label_gap(gap);
            }
            for snap in &mut snapshots {
                for gap in &mut snap.gaps {
                    label_gap(gap);
                }
            }
        }

        Ok(NetWorthOverviewDto {
            live,
            snapshots,
            default_include_entities,
        })
    }

    pub fn snapshot_now(&self) -> Result<SnapshotDto, IpcError> {
        if let Some(res) = self.try_hosted_null("snapshot_now") {
            return res;
        }
        let snap = self.with_book_write(|book| book.snapshot_now())?;
        Ok(SnapshotDto::from(snap))
    }

    pub fn delete_snapshot(&self, snapshot_id: i64) -> Result<(), IpcError> {
        if let Some(res) =
            self.try_hosted_with("delete_snapshot", || json!({ "snapshot_id": &snapshot_id }))
        {
            return res;
        }
        self.with_book_write(|book| book.delete_snapshot(snapshot_id))
    }

    pub fn revise_snapshot(&self, as_of: &str) -> Result<SnapshotDto, IpcError> {
        if let Some(res) = self.try_hosted_with("revise_snapshot", || json!({ "as_of": &as_of })) {
            return res;
        }
        let date = parse_required_date(as_of)?;
        let snap = self.with_book_write(|book| book.revise_snapshot(date))?;
        Ok(SnapshotDto::from(snap))
    }

    pub fn set_include_entities(&self, include: bool) -> Result<bool, IpcError> {
        if let Some(res) =
            self.try_hosted_with("set_include_entities", || json!({ "include": &include }))
        {
            return res;
        }
        self.with_book_write(|book| book.set_include_entities(include))?;
        Ok(include)
    }
}

pub(crate) fn parse_optional_date(raw: Option<&str>) -> Result<Option<Date>, IpcError> {
    match raw {
        None => Ok(None),
        Some(s) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                return Ok(None);
            }
            Date::parse_iso(trimmed)
                .map(Some)
                .ok_or_else(|| IpcError::new("invalid_date"))
        }
    }
}

fn build_status(guard: &DesktopState) -> Result<BookStatusDto, IpcError> {
    if let Some(ref client) = guard.remote {
        let cached = client.cached_status();
        return Ok(BookStatusDto {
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
            is_mobile: false,
            keychain_has_token: false,
        });
    }

    let Some(ref book) = guard.book else {
        let mode = if guard.disconnected || guard.host_url.is_some() {
            "hosted"
        } else {
            "embedded"
        };
        return Ok(BookStatusDto {
            unlocked: false,
            path: guard
                .book_path
                .as_ref()
                .map(|p| p.to_string_lossy().into_owned()),
            time_zone: None,
            idle_minutes: 5,
            fresh_days: None,
            aging_days: None,
            include_entities: None,
            sidebar_layout: Vec::new(),
            reporting_currency: "USD".to_string(),
            reporting_scale: Some(2),
            today: None,
            mode: mode.to_string(),
            host_url: guard.host_url.clone(),
            schema_mismatch: None,
            disconnected: guard.disconnected,
            is_mobile: false,
            keychain_has_token: false,
        });
    };

    embedded_status(book, guard.book_path.as_deref())
}

fn embedded_status(book: &Book, path: Option<&Path>) -> Result<BookStatusDto, IpcError> {
    let settings = book.settings().map_err(map_book_error)?;
    let today = book.today().map_err(map_book_error)?;
    Ok(BookStatusDto {
        unlocked: true,
        path: path
            .map(|p| p.to_string_lossy().into_owned()),
        time_zone: Some(settings.time_zone),
        idle_minutes: settings.idle_minutes,
        fresh_days: Some(settings.fresh_days),
        aging_days: Some(settings.aging_days),
        include_entities: Some(settings.include_entities),
        sidebar_layout: settings.sidebar_layout,
        reporting_currency: settings.reporting_currency,
        reporting_scale: Some(settings.reporting_scale),
        today: Some(today.to_string()),
        mode: "embedded".to_string(),
        host_url: None,
        schema_mismatch: None,
        disconnected: false,
        is_mobile: false,
        keychain_has_token: false,
    })
}

pub(crate) async fn run_blocking<T, F>(
    state: State<'_, DesktopService>,
    f: F,
) -> Result<T, IpcError>
where
    T: Send + 'static,
    F: FnOnce(DesktopService) -> Result<T, IpcError> + Send + 'static,
{
    let svc = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || f(svc))
        .await
        .map_err(|e| IpcError::with_details("internal", json!({ "detail": e.to_string() })))?
}

/// Generates async Tauri 2 command handlers that delegate to `DesktopService` via `spawn_blocking`.
macro_rules! desktop_commands {
    ($(
        $fn_name:ident ( $( $arg:ident : $arg_ty:ty ),* $(,)? ) -> $ret:ty
    );* $(;)?) => {
        $(
            #[tauri::command(rename_all = "snake_case")]
            pub async fn $fn_name(
                state: tauri::State<'_, crate::commands::DesktopService>,
                $( $arg: $arg_ty ),*
            ) -> Result<$ret, crate::commands::IpcError> {
                crate::commands::run_blocking(state, move |svc| svc.$fn_name($( $arg ),*)).await
            }
        )*
    };
}
pub(crate) use desktop_commands;

#[tauri::command(rename_all = "snake_case")]
pub async fn validate_passphrase(
    state: State<'_, DesktopService>,
    first: String,
    second: String,
) -> Result<PassphraseCheckDto, IpcError> {
    let first = Zeroizing::new(first);
    let second = Zeroizing::new(second);
    Ok(state.validate_passphrase(&first, &second))
}

/// Default ledger subfolder name automatically appended when choosing a parent folder
/// in `"create"` mode.
pub const DEFAULT_BOOK_SUBFOLDER: &str = "CaiShen";

/// Refuses book creation if `path` already exists as a non-empty directory so encrypted
/// ledger files (`CATALOG`, `_meta`, `tables`) are never scattered into an existing folder.
/// Non-existent paths and existing empty directories are allowed.
fn ensure_create_target_dir_empty(path: &std::path::Path) -> Result<(), IpcError> {
    match std::fs::metadata(path) {
        Ok(meta) if meta.is_dir() => {
            let mut entries = std::fs::read_dir(path)
                .map_err(|e| IpcError::with_details("internal", json!({ "detail": e.to_string() })))?;
            if entries.next().is_some() {
                return Err(IpcError::new("directory_not_empty"));
            }
            Ok(())
        }
        Ok(_) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(IpcError::with_details(
            "internal",
            json!({ "detail": err.to_string() }),
        )),
    }
}

/// Resolves the localized/human-readable native directory dialog title for `pick_book_directory`.
pub fn picker_title_for_mode(mode: &str) -> Result<&'static str, IpcError> {
    match mode.trim() {
        "open" => Ok("Select CaiShen book folder"),
        "create" => Ok("Choose folder for new CaiShen book"),
        "backup" => Ok("Choose backup destination folder"),
        "save_csv" => Ok("Save CSV export"),
        _ => Err(IpcError::new("invalid_constraint")),
    }
}

/// Computes the final path returned by `pick_book_directory` for `mode`.
///
/// In `"create"` mode, appends [`DEFAULT_BOOK_SUBFOLDER`] (`"CaiShen"`) unless the chosen
/// directory's basename is already `"caishen"` (case-insensitive) or ends in `".caishen"`
/// (case-insensitive), keeping the path editable while avoiding scattering files into a
/// shared parent folder.
pub fn resolve_picked_book_directory(mode: &str, chosen: PathBuf) -> PathBuf {
    if mode.trim() == "save_csv" {
        if !chosen.is_dir() && !chosen.is_symlink() && !chosen.is_file() {
            if let Some(name) = chosen.file_name() {
                if !name
                    .to_string_lossy()
                    .to_ascii_lowercase()
                    .ends_with(".csv")
                {
                    let mut name = name.to_os_string();
                    name.push(".csv");
                    return chosen.with_file_name(name);
                }
            }
        }
        return chosen;
    }
    if mode.trim() != "create" {
        return chosen;
    }
    let already_book_named = chosen
        .file_name()
        .and_then(|name| name.to_str())
        .map(|name| {
            let lower = name.to_ascii_lowercase();
            lower == "caishen" || lower.ends_with(".caishen")
        })
        .unwrap_or(false);
    if already_book_named {
        chosen
    } else {
        chosen.join(DEFAULT_BOOK_SUBFOLDER)
    }
}

/// Suggests a CSV file name while leaving directory selection to the picker.
pub fn resolve_picker_file_name(mode: &str, current_path: Option<&str>) -> Option<String> {
    if mode.trim() != "save_csv" {
        return None;
    }
    let default_name = || Some("caishen-export.csv".to_string());
    let Some(raw) = current_path.map(str::trim).filter(|path| !path.is_empty()) else {
        return default_name();
    };
    let path = Path::new(raw);
    if path.is_dir() {
        return default_name();
    }
    let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
        return default_name();
    };
    Some(if name.to_ascii_lowercase().ends_with(".csv") {
        name.to_string()
    } else {
        format!("{name}.csv")
    })
}

/// Computes the best existing starting directory for the native folder picker from `current_path`
/// (or falls back to the user's home directory).
pub fn resolve_picker_start_dir(mode: &str, current_path: Option<&str>) -> Option<PathBuf> {
    if let Some(raw) = current_path.map(str::trim).filter(|s| !s.is_empty()) {
        let candidate = PathBuf::from(raw);
        if mode.trim() == "open" && candidate.is_dir() {
            if let Some(parent) = candidate
                .parent()
                .filter(|p| !p.as_os_str().is_empty() && p.is_dir())
            {
                return Some(parent.to_path_buf());
            }
            return Some(candidate);
        }
        for ancestor in candidate.ancestors() {
            if !ancestor.as_os_str().is_empty() && ancestor.is_dir() {
                return Some(ancestor.to_path_buf());
            }
        }
    }
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn pick_book_directory(
    window: WebviewWindow,
    mode: String,
    current_path: Option<String>,
) -> Result<Option<String>, IpcError> {
    let title = picker_title_for_mode(&mode)?;
    let start_dir = resolve_picker_start_dir(&mode, current_path.as_deref());
    let mut dialog = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title(title);
    if let Some(dir) = start_dir {
        dialog = dialog.set_directory(dir);
    }
    let picked = if mode.trim() == "save_csv" {
        dialog = dialog.add_filter("CSV", &["csv"]);
        if let Some(name) = resolve_picker_file_name(&mode, current_path.as_deref()) {
            dialog = dialog.set_file_name(name);
        }
        dialog.save_file().await
    } else {
        dialog.pick_folder().await
    };
    Ok(picked.map(|handle| {
        resolve_picked_book_directory(&mode, handle.path().to_path_buf())
            .to_string_lossy()
            .into_owned()
    }))
}

#[tauri::command(rename_all = "snake_case")]
pub async fn create_book(
    window: WebviewWindow,
    state: State<'_, DesktopService>,
    req: CreateBookReq,
) -> Result<BookStatusDto, IpcError> {
    let status = run_blocking(state, move |svc| svc.create_book(req)).await?;
    let _ = window.set_content_protected(false);
    Ok(status)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn open_book(
    window: WebviewWindow,
    state: State<'_, DesktopService>,
    req: OpenBookReq,
) -> Result<BookStatusDto, IpcError> {
    let status = run_blocking(state, move |svc| svc.open_book(req)).await?;
    let _ = window.set_content_protected(false);
    Ok(status)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn connect_hosted(
    window: WebviewWindow,
    state: State<'_, DesktopService>,
    req: ConnectHostedReq,
) -> Result<BookStatusDto, IpcError> {
    let status = run_blocking(state, move |svc| svc.connect_hosted(req)).await?;
    let _ = window.set_content_protected(false);
    Ok(status)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn saved_credentials_status(
    state: State<'_, DesktopService>,
    paths: Vec<String>,
    host_urls: Vec<String>,
) -> Result<SavedCredentialsStatusDto, IpcError> {
    run_blocking(state, move |svc| {
        svc.saved_credentials_status(paths, host_urls)
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn unlock_saved_book(
    window: WebviewWindow,
    state: State<'_, DesktopService>,
    path: String,
) -> Result<BookStatusDto, IpcError> {
    let status = run_blocking(state, move |svc| svc.unlock_saved_book(path)).await?;
    let _ = window.set_content_protected(false);
    Ok(status)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn connect_saved_hosted(
    window: WebviewWindow,
    state: State<'_, DesktopService>,
    req: ConnectSavedHostedReq,
) -> Result<BookStatusDto, IpcError> {
    let status = run_blocking(state, move |svc| svc.connect_saved_hosted(req)).await?;
    let _ = window.set_content_protected(false);
    Ok(status)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn forget_saved_credential(
    state: State<'_, DesktopService>,
    kind: String,
    target: String,
) -> Result<(), IpcError> {
    run_blocking(state, move |svc| svc.forget_saved_credential(kind, target)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn lock_book(
    window: WebviewWindow,
    state: State<'_, DesktopService>,
) -> Result<(), IpcError> {
    let _ = window.set_content_protected(true);
    let svc = state.inner().clone();
    let _ = tauri::async_runtime::spawn_blocking(move || svc.lock_book()).await;
    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn parse_money_input(
    state: State<'_, DesktopService>,
    input: String,
    currency_code: String,
) -> Result<String, IpcError> {
    run_blocking(state, move |svc| svc.parse_money_input(&input, &currency_code)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn search_book(
    state: State<'_, DesktopService>,
    query: String,
) -> Result<Vec<SearchHitDto>, IpcError> {
    run_blocking(state, move |svc| svc.search_book(&query)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn open_login_url(app: AppHandle, url: String) -> Result<(), IpcError> {
    let validated = validate_external_url(&url)?;
    tauri::async_runtime::spawn_blocking(move || {
        app.opener()
            .open_url(validated, None::<&str>)
            .map_err(|e| IpcError::with_details("internal", json!({ "detail": e.to_string() })))
    })
    .await
    .map_err(|e| IpcError::with_details("internal", json!({ "detail": e.to_string() })))?
}

#[tauri::command(rename_all = "snake_case")]
pub async fn revise_snapshot(
    state: State<'_, DesktopService>,
    as_of: String,
) -> Result<SnapshotDto, IpcError> {
    run_blocking(state, move |svc| svc.revise_snapshot(&as_of)).await
}

desktop_commands! {
    get_device_settings() -> DeviceSettings;
    save_device_settings(settings: DeviceSettings) -> ();
    unlock_from_keychain() -> BookStatusDto;
    clear_mobile_keychain_token() -> ();
    hosted_request_backup() -> HostedBackupResultDto;
    book_status() -> BookStatusDto;
    list_people() -> Vec<PersonDto>;
    create_person(req: CreatePersonReq) -> PersonDto;
    list_accounts(filter: Option<RegisterFilterDto>) -> AccountsViewDto;
    create_account(req: CreateAccountReq) -> AccountRowDto;
    needs_review() -> NeedsReviewDto;
    get_nav_counts() -> NavCounts;
    save_balance(req: SaveBalanceReq) -> SaveBalanceResponseDto;
    undo_last() -> UndoResponseDto;
    reveal_secret(req: RevealSecretReq) -> RevealSecretDto;
    copy_secret_to_clipboard(req: RevealSecretReq) -> CopySecretDto;
    list_currencies() -> Vec<CurrencyDto>;
    upsert_currency(req: UpsertCurrencyReq) -> CurrencyDto;
    list_quotes() -> Vec<QuoteDto>;
    add_quote(req: AddQuoteReq) -> QuoteDto;
    delete_quote(quote_id: i64) -> ();
    list_investments(filter: Option<RegisterFilterDto>) -> InvestmentsViewDto;
    set_receivable_detail(req: SetReceivableDetailReq) -> ReceivableDetailDto;
    set_expected_inflow_detail(req: SetExpectedInflowDetailReq) -> ExpectedInflowUpdateDto;
    list_account_subtypes(account_kind: Option<String>) -> Vec<AccountSubtypeDto>;
    add_account_subtype(req: AddAccountSubtypeReq) -> AccountSubtypeDto;
    list_retirement_and_education(filter: Option<RegisterFilterDto>) -> RetirementEducationViewDto;
    set_retirement_education_detail(req: SetRetirementEducationDetailReq) -> RetirementEducationDetailDto;
    set_account_beneficiaries(req: SetAccountBeneficiariesReq) -> Vec<BeneficiaryDto>;
    list_benefits_records(person_id: Option<i64>) -> Vec<BenefitsRecordDto>;
    create_benefits_record(req: CreateBenefitsRecordReq) -> BenefitsRecordDto;
    update_benefits_record(req: UpdateBenefitsRecordReq) -> BenefitsRecordDto;
    delete_benefits_record(id: i64) -> ();
    list_loans(filter: Option<RegisterFilterDto>) -> LoansViewDto;
    set_loan_detail(req: SetLoanDetailReq) -> LoanRowDto;
    list_properties(filter: Option<PropertyFilterDto>) -> PropertiesViewDto;
    create_property(req: CreatePropertyReq) -> PropertyRowDto;
    update_property(req: UpdatePropertyReq) -> PropertyRowDto;
    save_property_value(req: SavePropertyValueReq) -> SavePropertyValueResponseDto;
    net_worth_overview(filter: Option<NetWorthFilterDto>) -> NetWorthOverviewDto;
    snapshot_now() -> SnapshotDto;
    delete_snapshot(snapshot_id: i64) -> ();
    set_include_entities(include: bool) -> bool;
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};

    #[test]
    fn try_hosted_with_never_evaluates_args_closure_in_embedded_mode() {
        let tmp = tempfile::tempdir().unwrap();
        let svc = DesktopService::new(tmp.path().join("settings.json"));
        let called = AtomicBool::new(false);
        let res: Option<Result<(), IpcError>> = svc.try_hosted_with("add_attachment", || {
            called.store(true, Ordering::SeqCst);
            json!({ "huge": "payload" })
        });
        assert!(res.is_none());
        assert!(
            !called.load(Ordering::SeqCst),
            "embedded mode must never evaluate hosted JSON builder"
        );
    }

    #[derive(Default)]
    struct ClipboardTestState {
        text: String,
        read_failures: usize,
        clear_failures: usize,
        reads: usize,
        clears: usize,
        owner_alive: bool,
    }

    struct RetryClipboard {
        state: Arc<Mutex<ClipboardTestState>>,
        owner: bool,
    }

    impl Drop for RetryClipboard {
        fn drop(&mut self) {
            if self.owner {
                self.state.lock().unwrap().owner_alive = false;
            }
        }
    }

    impl DesktopClipboardBackend for RetryClipboard {
        fn set_text(&mut self, text: &str) -> Result<(), String> {
            let mut state = self.state.lock().unwrap();
            state.text = text.into();
            state.owner_alive = true;
            self.owner = true;
            Ok(())
        }

        fn get_text(&mut self) -> Result<String, String> {
            let mut state = self.state.lock().unwrap();
            assert!(state.owner_alive, "probe read after clipboard owner dropped");
            state.reads += 1;
            if state.read_failures > 0 {
                state.read_failures -= 1;
                return Err("read failed".into());
            }
            Ok(state.text.clone())
        }

        fn clear(&mut self) -> Result<(), String> {
            let mut state = self.state.lock().unwrap();
            state.clears += 1;
            if state.clear_failures > 0 {
                state.clear_failures -= 1;
                return Err("clear failed".into());
            }
            state.text.clear();
            Ok(())
        }
    }

    fn retry_clipboard_factory(state: &Arc<Mutex<ClipboardTestState>>) -> ClipboardFactory {
        let state = Arc::clone(state);
        Box::new(move || Ok(Box::new(RetryClipboard {
            state: Arc::clone(&state),
            owner: false,
        })))
    }

    fn pending_clipboard(delay: Duration) -> (ClipboardManager, Arc<Mutex<ClipboardTestState>>) {
        let state = Arc::new(Mutex::new(ClipboardTestState::default()));
        let mut manager = ClipboardManager::with_factory(retry_clipboard_factory(&state), Duration::from_secs(30));
        manager.retry_delay = delay;
        assert!(manager.copy_secret(Zeroizing::new("qa-verify-secret".into())).copied);
        (manager, state)
    }

    #[test]
    fn clipboard_probe_confirms_matching_changed_and_empty_text() {
        for (text, clears) in [("qa-verify-secret", 1), ("qa-verify-user-text", 0), ("", 0)] {
            let (manager, state) = pending_clipboard(Duration::from_millis(5));
            {
                let mut state = state.lock().unwrap();
                state.text = text.into();
                state.read_failures = 1;
            }
            manager.clear_immediately();
            assert!(!manager.has_pending_secret());
            let state = state.lock().unwrap();
            assert_eq!(state.reads, 2);
            assert_eq!(state.clears, clears);
            assert_eq!(state.text, if clears == 1 { "" } else { text });
        }
    }

    #[test]
    fn clipboard_retries_reads_and_clears_with_a_fixed_limit() {
        let attempts = 1 + MAX_CLEAR_RETRY_ATTEMPTS;
        for (reads, clears, expected_reads, expected_clears, cleared) in [
            (2, 0, 3, 1, true),
            (0, 2, 2, 3, true),
            (usize::MAX, 0, 2 * attempts, 0, false),
            (0, usize::MAX, attempts, 2 * attempts, false),
        ] {
            let (manager, state) = pending_clipboard(Duration::from_millis(5));
            {
                let mut state = state.lock().unwrap();
                state.read_failures = reads;
                state.clear_failures = clears;
            }
            manager.clear_immediately();
            let deadline = Instant::now() + Duration::from_secs(2);
            while manager.has_pending_secret() {
                assert!(Instant::now() < deadline, "clipboard retry limit exceeded");
                std::thread::sleep(Duration::from_millis(1));
            }
            let state = state.lock().unwrap();
            assert_eq!(state.reads, expected_reads);
            assert_eq!(state.clears, expected_clears);
            assert_eq!(state.text.is_empty(), cleared);
        }
    }

    #[test]
    fn clipboard_old_retry_and_delayed_fence_preserve_new_copy() {
        let delay = Duration::from_millis(60);
        let (manager, state) = pending_clipboard(delay);
        state.lock().unwrap().read_failures = 2;
        manager.clear_for_session_gen(1);
        assert!(manager.has_pending_secret());
        // Identical plaintext makes a leftover retry observable even with match checking.
        assert!(manager.copy_secret_for_session(Zeroizing::new("qa-verify-secret".into()), 2).unwrap().copied);
        manager.clear_for_session_gen(1);
        manager.clear_for_session_gen(2);
        std::thread::sleep(delay * 2);
        assert!(manager.has_pending_secret());
        assert_eq!(state.lock().unwrap().clears, 0);
        manager.clear_immediately();
        assert!(!manager.has_pending_secret());
        assert_eq!(state.lock().unwrap().clears, 1);
    }

    #[test]
    fn clipboard_embedded_book_switch_rejects_old_generation() {
        let tmp = tempfile::tempdir().unwrap();
        let state = Arc::new(Mutex::new(ClipboardTestState::default()));
        let svc = DesktopService::new_with_backends(
            tmp.path().join("settings.json"),
            Arc::new(crate::commands_agenda::OsNotificationDispatcher),
            retry_clipboard_factory(&state),
            Duration::from_secs(30),
        );
        let create = |name| svc.create_book(CreateBookReq {
            path: tmp.path().join(name).to_string_lossy().into_owned(),
            passphrase: "qa-verify-passphrase".into(),
            confirmed: "qa-verify-passphrase".into(),
            acknowledged_loss: true,
            time_zone: "UTC".into(),
        }).unwrap();
        create("qa-verify-a");
        let old_gen = svc.state().read().unwrap().session_gen;
        let copy = || svc.inner.clipboard.copy_secret_for_session(Zeroizing::new("qa-verify-secret".into()), old_gen);
        assert!(copy().unwrap().copied);
        create("qa-verify-b");
        assert!(copy().is_none());
        assert!(!svc.has_pending_clipboard_secret());
        let state = state.lock().unwrap();
        assert!(state.text.is_empty());
        assert_eq!(state.clears, 1);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn clipboard_hosted_switch_rejects_old_embedded_generation() {
        use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
        use std::net::Ipv4Addr;
        use tokio::net::{TcpListener, TcpStream};
        use tokio_rustls::TlsAcceptor;

        let tmp = tempfile::tempdir().unwrap();
        let host = caishen_host::run_host_for_test(
            caishen_host::HostConfig {
                book_dir: tmp.path().join("qa-verify-hosted-book"),
                backup_dir: None,
                bind_addr: (Ipv4Addr::LOCALHOST, 0).into(),
                time_zone: "UTC".into(),
                fail_migrate_for_test: false,
            },
            "qa-verify-passphrase",
            "qa-verify-token",
            None,
        )
        .await
        .unwrap();
        let cert = rcgen::generate_simple_self_signed(vec!["127.0.0.1".into()]).unwrap();
        let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
        let config = rustls::ServerConfig::builder_with_provider(std::sync::Arc::new(
            rustls::crypto::aws_lc_rs::default_provider(),
        ))
        .with_safe_default_protocol_versions()
        .expect("TLS protocol versions")
        .with_no_client_auth()
            .with_single_cert(
                vec![CertificateDer::from(cert.cert.der().to_vec())],
                PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(cert.signing_key.serialize_der())),
            )
            .unwrap();
        let acceptor = TlsAcceptor::from(Arc::new(config));
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let addr = listener.local_addr().unwrap();
        let upstream = host.addr();
        let proxy = tokio::spawn(async move {
            while let Ok((tcp, _)) = listener.accept().await {
                let acceptor = acceptor.clone();
                tokio::spawn(async move {
                    let Ok(mut tls) = acceptor.accept(tcp).await else {
                        return;
                    };
                    let Ok(mut stream) = TcpStream::connect(upstream).await else {
                        return;
                    };
                    let _ = tokio::io::copy_bidirectional(&mut tls, &mut stream).await;
                });
            }
        });
        let state = Arc::new(Mutex::new(ClipboardTestState::default()));
        let svc = DesktopService::new_with_backends(
            tmp.path().join("qa-verify-settings.json"),
            Arc::new(crate::commands_agenda::RecordingNotificationDispatcher::new()),
            retry_clipboard_factory(&state),
            Duration::from_secs(30),
        );
        svc.create_book(CreateBookReq {
            path: tmp
                .path()
                .join("qa-verify-embedded-book")
                .to_string_lossy()
                .into_owned(),
            passphrase: "qa-verify-passphrase".into(),
            confirmed: "qa-verify-passphrase".into(),
            acknowledged_loss: true,
            time_zone: "UTC".into(),
        })
        .unwrap();
        let old_gen = svc.state().read().unwrap().session_gen;
        let copy = || {
            svc.inner
                .clipboard
                .copy_secret_for_session(Zeroizing::new("qa-verify-secret".into()), old_gen)
        };
        assert!(copy().unwrap().copied);
        let url = format!("https://127.0.0.1:{}", addr.port());
        let mut public_request: ConnectHostedReq = serde_json::from_value(json!({
            "url": &url,
            "token": "qa-verify-token",
        }))
        .unwrap();
        assert!(!public_request.trust_public_roots);
        assert!(public_request.trusted_cert_pem.is_empty());
        public_request.trust_public_roots = true;
        assert_eq!(
            svc.connect_hosted(public_request).unwrap_err().code,
            "certificate_rejected"
        );
        assert!(svc.book_status().unwrap().unlocked);
        assert_eq!(svc.state().read().unwrap().session_gen, old_gen);
        assert!(svc.has_pending_clipboard_secret());
        let status = svc
            .connect_hosted(ConnectHostedReq {
                url,
                token: "qa-verify-token".into(),
                trusted_cert_pem: cert.cert.pem(),
                trust_public_roots: false,
                save_to_keychain: Some(false),
            })
            .unwrap();
        assert_eq!(status.mode, "hosted");
        assert!(status.unlocked);
        assert!(svc.state().read().unwrap().session_gen > old_gen);
        assert!(!svc.has_pending_clipboard_secret());
        assert!(copy().is_none());
        assert!(!svc.has_pending_clipboard_secret());
        assert!(state.lock().unwrap().text.is_empty());
        assert_eq!(state.lock().unwrap().clears, 1);
        svc.lock_book();
        proxy.abort();
        host.shutdown().await;
    }

    #[test]
    fn clipboard_manager_recovers_after_transient_backend_disconnect() {
        use std::sync::atomic::AtomicUsize;

        struct FlakyBackend {
            generation: usize,
            contents: Arc<Mutex<String>>,
        }

        impl DesktopClipboardBackend for FlakyBackend {
            fn set_text(&mut self, text: &str) -> Result<(), String> {
                if self.generation == 0 {
                    return Err("display connection dropped".to_string());
                }
                *self.contents.lock().unwrap() = text.to_string();
                Ok(())
            }

            fn get_text(&mut self) -> Result<String, String> {
                Ok(self.contents.lock().unwrap().clone())
            }

            fn clear(&mut self) -> Result<(), String> {
                self.contents.lock().unwrap().clear();
                Ok(())
            }
        }

        let created = Arc::new(AtomicUsize::new(0));
        let contents = Arc::new(Mutex::new(String::new()));
        let created_c = Arc::clone(&created);
        let contents_c = Arc::clone(&contents);
        let mgr = ClipboardManager::with_factory(
            Box::new(move || {
                let gen = created_c.fetch_add(1, Ordering::SeqCst);
                Ok(Box::new(FlakyBackend {
                    generation: gen,
                    contents: Arc::clone(&contents_c),
                }))
            }),
            Duration::from_secs(30),
        );

        let dto = mgr.copy_secret(Zeroizing::new("secret-recovered".to_string()));
        assert!(dto.copied, "clipboard should recover on fresh backend retry");
        assert!(dto.auto_clear_supported);
        assert_eq!(created.load(Ordering::SeqCst), 2);
        assert_eq!(contents.lock().unwrap().as_str(), "secret-recovered");

        mgr.clear_immediately();
        assert!(contents.lock().unwrap().is_empty());
        assert!(!mgr.has_pending_secret());
    }

    #[test]
    fn embedded_parse_money_input_matches_hosted_currency_and_sign_handling() {
        let tmp = tempfile::tempdir().unwrap();
        let svc = DesktopService::new(tmp.path().join("settings.json"));
        assert_eq!(svc.parse_money_input("$1,234.56", "USD").unwrap(), "123456");
        assert_eq!(
            svc.parse_money_input("-$1,234.56", "USD").unwrap(),
            "-123456"
        );
        assert_eq!(
            svc.parse_money_input("$-1,234.56", "USD").unwrap(),
            "-123456"
        );
        assert_eq!(
            svc.parse_money_input("--100", "USD").unwrap_err().code,
            "invalid_money"
        );
        assert_eq!(
            svc.parse_money_input("-$-100", "USD").unwrap_err().code,
            "invalid_money"
        );
    }

    #[test]
    fn install_embedded_book_rejects_stale_session_generation_after_lock() {
        let tmp = tempfile::tempdir().unwrap();
        let svc = DesktopService::new(tmp.path().join("settings.json"));
        let started_gen = svc.state().read().unwrap().session_gen;

        let book_dir = tmp.path().join("book");
        let mut book = Book::create(
            &book_dir,
            &book_schema(),
            "stale-gen-passphrase",
            "stale-gen-passphrase",
            true,
            "UTC",
        )
        .unwrap();
        book.migrate().unwrap();

        // Simulate concurrent lock_book() while Book::open/create was deriving Argon2id key.
        svc.lock_book();

        let err = svc
            .install_embedded_book(started_gen, book, book_dir)
            .unwrap_err();
        assert_eq!(err.code, "locked");
        assert!(svc.state().read().unwrap().book.is_none());
    }

    #[test]
    fn clipboard_manager_respawns_worker_after_unexpected_worker_exit() {
        use std::sync::atomic::AtomicUsize;

        struct SimpleBackend(Arc<Mutex<String>>);
        impl DesktopClipboardBackend for SimpleBackend {
            fn set_text(&mut self, text: &str) -> Result<(), String> {
                *self.0.lock().unwrap() = text.to_string();
                Ok(())
            }
            fn get_text(&mut self) -> Result<String, String> {
                Ok(self.0.lock().unwrap().clone())
            }
            fn clear(&mut self) -> Result<(), String> {
                self.0.lock().unwrap().clear();
                Ok(())
            }
        }

        let calls = Arc::new(AtomicUsize::new(0));
        let contents = Arc::new(Mutex::new(String::new()));
        let calls_c = Arc::clone(&calls);
        let contents_c = Arc::clone(&contents);
        let mgr = ClipboardManager::with_factory(
            Box::new(move || {
                if calls_c.fetch_add(1, Ordering::SeqCst) == 0 {
                    panic!("simulated clipboard thread crash");
                }
                Ok(Box::new(SimpleBackend(Arc::clone(&contents_c))))
            }),
            Duration::from_secs(30),
        );

        // First copy triggers the worker thread panic and returns copied=false cleanly.
        let first = mgr.copy_secret(Zeroizing::new("secret-first".to_string()));
        assert!(!first.copied);

        // Next copy detects the dead worker channel, respawns, and succeeds!
        let second = mgr.copy_secret(Zeroizing::new("secret-second".to_string()));
        assert!(second.copied);
        assert_eq!(contents.lock().unwrap().as_str(), "secret-second");

        mgr.clear_immediately();
        assert!(contents.lock().unwrap().is_empty());
    }

    #[test]
    fn desktop_date_money_and_bucket_parsers_match_hosted_error_codes() {
        assert_eq!(parse_optional_date(None).unwrap(), None);
        assert_eq!(parse_optional_date(Some("   ")).unwrap(), None);
        assert_eq!(
            parse_optional_date(Some("2026-07-04")).unwrap(),
            Some(Date::from_ymd(2026, 7, 4))
        );
        assert_eq!(
            parse_optional_date(Some("not-a-date")).unwrap_err().code,
            "invalid_date"
        );
        assert_eq!(
            parse_required_date("2026-99-99").unwrap_err().code,
            "invalid_date"
        );
        assert_eq!(
            parse_required_minor_str("abc").unwrap_err().code,
            "invalid_money"
        );
        assert_eq!(parse_optional_bucket(None).unwrap(), None);
        assert_eq!(parse_optional_bucket(Some("  ")).unwrap(), None);
        assert_eq!(
            parse_optional_bucket(Some("cash")).unwrap(),
            Some(Bucket::Cash)
        );
        assert_eq!(
            parse_optional_bucket(Some("nope")).unwrap_err().code,
            "invalid_constraint"
        );
    }

    #[test]
    fn save_device_settings_updates_clipboard_clear_seconds_live() {
        struct CaptureBackend(Arc<Mutex<String>>);
        impl DesktopClipboardBackend for CaptureBackend {
            fn set_text(&mut self, text: &str) -> Result<(), String> {
                *self.0.lock().unwrap() = text.to_string();
                Ok(())
            }
            fn get_text(&mut self) -> Result<String, String> {
                Ok(self.0.lock().unwrap().clone())
            }
            fn clear(&mut self) -> Result<(), String> {
                self.0.lock().unwrap().clear();
                Ok(())
            }
        }

        let tmp = tempfile::tempdir().unwrap();
        let settings_path = tmp.path().join("settings.json");
        let contents = Arc::new(Mutex::new(String::new()));
        let contents_c = Arc::clone(&contents);
        let svc = DesktopService::new_with_backends(
            settings_path.clone(),
            Arc::new(crate::commands_agenda::OsNotificationDispatcher),
            Box::new(move || Ok(Box::new(CaptureBackend(Arc::clone(&contents_c))))),
            Duration::from_secs(CLIPBOARD_CLEAR_SECONDS),
        );

        let book_path = tmp.path().join("clip-book");
        svc.create_book(CreateBookReq {
            path: book_path.to_string_lossy().into_owned(),
            passphrase: "correct-horse-battery".to_string(),
            confirmed: "correct-horse-battery".to_string(),
            acknowledged_loss: true,
            time_zone: "UTC".to_string(),
        })
        .unwrap();
        let person = svc
            .create_person(CreatePersonReq {
                legal_name: "qa-clip-legal".to_string(),
                preferred_name: "qa-clip".to_string(),
                kind: "adult".to_string(),
                color: None,
                relationship: None,
            })
            .unwrap();
        let acc = svc
            .create_account(CreateAccountReq {
                name: "qa-clip-checking".to_string(),
                kind: "checking".to_string(),
                subtype: None,
                primary_owner_id: person.id,
                additional_owner_ids: Vec::new(),
                currency: "USD".to_string(),
                bucket: None,
                credit_limit_minor: None,
                annual_fee_minor: None,
                due_day: None,
                statement_close_day: None,
                login_url: None,
                login_username: None,
                notes: None,
                secret_note: Some("clip-secret-value".to_string()),
                last4: None,
                business: None,
            })
            .unwrap();

        // Default is 20 seconds.
        let default_copy = svc
            .copy_secret_to_clipboard(RevealSecretReq {
                entity: "account".to_string(),
                id: acc.id,
                field: "secret_note".to_string(),
            })
            .unwrap();
        assert!(default_copy.copied);
        assert_eq!(default_copy.clear_after_seconds, 20);

        // Changing clipboard_clear_seconds in DeviceSettings updates ClipboardManager live.
        let mut updated = svc.get_device_settings().unwrap();
        updated.clipboard_clear_seconds = 7;
        svc.save_device_settings(updated).unwrap();

        let custom_copy = svc
            .copy_secret_to_clipboard(RevealSecretReq {
                entity: "account".to_string(),
                id: acc.id,
                field: "secret_note".to_string(),
            })
            .unwrap();
        assert!(custom_copy.copied);
        assert_eq!(custom_copy.clear_after_seconds, 7);
        assert_eq!(contents.lock().unwrap().as_str(), "clip-secret-value");

        // Fresh DesktopService reads persisted clipboard_clear_seconds on startup.
        let restarted = DesktopService::new(settings_path);
        assert_eq!(restarted.inner.clipboard.clear_after_seconds(), 7);
    }
}
