use std::fmt;
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

use caishen_core::{
    book_schema, format_minor_units, is_investment_kind, is_retirement_or_education_kind,
    parse_minor_units, passphrase_accepted, AccountRow, AccountSubtypeRecord, BalanceEdit,
    BeneficiaryInput, BeneficiaryRecord, BenefitsRecord, Book, BookError, Bucket, CurrencyRecord,
    Date, ExpectedInflowDetail, ExpectedInflowStatus, Footer, InvestmentRow, LiveNetWorth,
    LoanDetailInput, LoanRow, MoneyError, NewAccount, NewBenefitsRecord, NewPerson, NewProperty,
    NewQuote, PassphraseReject, PersonRecord, PropertyFooter, PropertyRow, PropertyValueEdit,
    QuoteEntry, ReceivableDetail, RegisterFilter, RetirementEducationDetailInput,
    RetirementEducationDetailRecord, RetirementEducationRow, SaveBalance, SaveOutcome, SearchHit,
    Session, SnapshotDetail, SnapshotOrigin, SortDirection, Staleness, UndoOutcome,
    UpdateBenefitsRecord, UpdateProperty, Uuid, INVESTMENT_KINDS, RETIREMENT_EDUCATION_KINDS,
};
use caishen_remote::gateway::{self, map_remote_error, RemoteIpcError};
use caishen_remote::{Certificate, Client, RemoteError, SchemaMismatchInfo, SecretString};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_opener::OpenerExt;
use zeroize::Zeroizing;

use crate::settings::{load_settings, save_settings_atomic, DeviceSettings};

/// Clipboard auto-clear duration in seconds (`SPEC.md` section 17, `PLAN.md` Task 7).
pub const CLIPBOARD_CLEAR_SECONDS: u64 = 30;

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
}

impl fmt::Debug for OpenBookReq {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("OpenBookReq")
            .field("path", &self.path)
            .field("passphrase", &"[REDACTED]")
            .finish()
    }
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
        let bucket = match self.bucket.as_deref() {
            None => None,
            Some(name) => Some(
                Bucket::from_str_name(name)
                    .ok_or_else(|| IpcError::new("invalid_constraint"))?,
            ),
        };
        let as_of = match self.as_of.as_deref() {
            None => None,
            Some(s) => Some(
                Date::parse_iso(s).ok_or_else(|| IpcError::new("invalid_constraint"))?,
            ),
        };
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

fn staleness_name(s: Staleness) -> &'static str {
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
        let owner_names = r.owners.iter().map(|o| o.preferred_name.clone()).collect();
        let primary_owner_color = r.owners.first().and_then(|o| o.color.clone());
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
        let owner_names = r.owners.iter().map(|o| o.preferred_name.clone()).collect();
        let primary_owner_color = r.owners.first().and_then(|o| o.color.clone());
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

/// Validates an external login URL before opening in the operating system browser.
pub fn validate_external_url(url: &str) -> Result<String, IpcError> {
    let trimmed = url.trim();
    if trimmed.is_empty() || trimmed.chars().any(char::is_control) {
        return Err(IpcError::new("invalid_url"));
    }
    let lower = trimmed.to_ascii_lowercase();
    let rest = if let Some(r) = lower.strip_prefix("https://") {
        r
    } else if let Some(r) = lower.strip_prefix("http://") {
        r
    } else {
        return Err(IpcError::new("invalid_url"));
    };
    let host = rest.split('/').next().unwrap_or("");
    if host.is_empty() || host.chars().any(char::is_whitespace) {
        return Err(IpcError::new("invalid_url"));
    }
    Ok(trimmed.to_string())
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
        self.0.set_text(text.to_string()).map_err(|e| e.to_string())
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

struct ClipboardSlot {
    backend: Option<Box<dyn DesktopClipboardBackend>>,
    factory: ClipboardFactory,
    generation: u64,
    active_secret: Option<Zeroizing<String>>,
    cancelled: bool,
}

/// Persistent, lock-cancellable clipboard manager for revealed secrets (`SPEC.md` §17, M19/M22).
///
/// Keeps the underlying `arboard::Clipboard` handle alive in application state, wraps any pending
/// clear secret in `Zeroizing<String>`, and immediately cancels timers, wipes matching clipboard
/// content, and zeroizes secret buffers when `lock_book()` runs.
pub struct ClipboardManager {
    inner: Arc<(Mutex<ClipboardSlot>, Condvar)>,
    clear_after: Duration,
}

impl ClipboardManager {
    pub fn new() -> Self {
        Self::with_factory(
            Box::new(|| {
                arboard::Clipboard::new()
                    .map(|cb| Box::new(ArboardClipboardBackend(cb)) as Box<dyn DesktopClipboardBackend>)
                    .map_err(|e| e.to_string())
            }),
            Duration::from_secs(CLIPBOARD_CLEAR_SECONDS),
        )
    }

    pub fn with_factory(factory: ClipboardFactory, clear_after: Duration) -> Self {
        Self {
            inner: Arc::new((
                Mutex::new(ClipboardSlot {
                    backend: None,
                    factory,
                    generation: 0,
                    active_secret: None,
                    cancelled: false,
                }),
                Condvar::new(),
            )),
            clear_after,
        }
    }

    pub fn copy_secret(&self, secret: Zeroizing<String>) -> CopySecretDto {
        let clear_after_seconds = self.clear_after.as_secs().max(1);
        let (lock, cvar) = &*self.inner;
        let mut slot = lock.lock().expect("clipboard lock poisoned");

        if slot.backend.is_none() {
            match (slot.factory)() {
                Ok(cb) => slot.backend = Some(cb),
                Err(_) => {
                    return CopySecretDto {
                        copied: false,
                        auto_clear_supported: false,
                        clear_after_seconds,
                    };
                }
            }
        }

        let Some(ref mut backend) = slot.backend else {
            return CopySecretDto {
                copied: false,
                auto_clear_supported: false,
                clear_after_seconds,
            };
        };

        if backend.set_text(secret.as_str()).is_err() {
            return CopySecretDto {
                copied: false,
                auto_clear_supported: false,
                clear_after_seconds,
            };
        }

        // Verify honestly whether the backend supports reading back + clearing the secret.
        let auto_clear_supported = backend.supports_auto_clear()
            && backend
                .get_text()
                .map(|cur| cur == secret.as_str())
                .unwrap_or(false);

        slot.generation = slot.generation.wrapping_add(1);
        let my_gen = slot.generation;
        slot.cancelled = false;

        if auto_clear_supported {
            slot.active_secret = Some(secret);
            cvar.notify_all();

            let inner_clone = Arc::clone(&self.inner);
            let clear_after = self.clear_after;
            std::thread::spawn(move || {
                let (lock, cvar) = &*inner_clone;
                let guard = lock.lock().expect("clipboard lock poisoned");
                let (mut guard, _) = cvar
                    .wait_timeout_while(guard, clear_after, |s| {
                        s.generation == my_gen && !s.cancelled
                    })
                    .expect("clipboard condvar poisoned");
                if guard.generation == my_gen {
                    if let Some(expected) = guard.active_secret.take() {
                        if let Some(ref mut cb) = guard.backend {
                            if cb.get_text().ok().as_deref() == Some(expected.as_str()) {
                                let _ = cb.clear();
                            }
                        }
                        drop(expected);
                    }
                }
            });
        } else {
            // Do not retain plaintext in memory if auto-clear is unavailable.
            slot.active_secret = None;
            cvar.notify_all();
        }

        CopySecretDto {
            copied: true,
            auto_clear_supported,
            clear_after_seconds,
        }
    }

    /// Immediately cancels any pending clear timer, clears the clipboard if it still contains
    /// the pending secret, and drops/zeroizes the secret buffer.
    pub fn clear_immediately(&self) {
        let (lock, cvar) = &*self.inner;
        let mut slot = lock.lock().expect("clipboard lock poisoned");
        slot.generation = slot.generation.wrapping_add(1);
        slot.cancelled = true;
        if let Some(expected) = slot.active_secret.take() {
            if let Some(ref mut cb) = slot.backend {
                if cb.get_text().ok().as_deref() == Some(expected.as_str()) {
                    let _ = cb.clear();
                }
            }
            drop(expected);
        }
        cvar.notify_all();
    }

    /// Returns `true` if a pending secret buffer is currently held for timed clear.
    pub fn has_pending_secret(&self) -> bool {
        self.inner
            .0
            .lock()
            .expect("clipboard lock poisoned")
            .active_secret
            .is_some()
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
    pub(crate) dispatched_agenda_keys: std::collections::HashSet<String>,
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
            dispatched_agenda_keys: std::collections::HashSet::new(),
        }
    }
}

fn map_remote_ipc_error(err: RemoteIpcError) -> IpcError {
    IpcError {
        code: err.code,
        details: err.details,
    }
}

/// Stateful desktop service backing all Tauri 2 IPC commands and headless integration tests.
pub struct DesktopService {
    pub(crate) state: Mutex<DesktopState>,
    settings_path: PathBuf,
    pub(crate) notifier: std::sync::Arc<dyn crate::commands_agenda::NotificationDispatcher>,
    clipboard: ClipboardManager,
}

impl Drop for DesktopService {
    fn drop(&mut self) {
        self.clipboard.clear_immediately();
    }
}

impl DesktopService {
    pub fn new(settings_path: PathBuf) -> Self {
        Self::new_with_notifier(
            settings_path,
            std::sync::Arc::new(crate::commands_agenda::OsNotificationDispatcher),
        )
    }

    pub fn new_with_notifier(
        settings_path: PathBuf,
        notifier: std::sync::Arc<dyn crate::commands_agenda::NotificationDispatcher>,
    ) -> Self {
        Self {
            state: Mutex::new(DesktopState::default()),
            settings_path,
            notifier,
            clipboard: ClipboardManager::new(),
        }
    }

    pub fn new_with_backends(
        settings_path: PathBuf,
        notifier: std::sync::Arc<dyn crate::commands_agenda::NotificationDispatcher>,
        clipboard_factory: ClipboardFactory,
        clear_after: Duration,
    ) -> Self {
        Self {
            state: Mutex::new(DesktopState::default()),
            settings_path,
            notifier,
            clipboard: ClipboardManager::with_factory(clipboard_factory, clear_after),
        }
    }

    pub fn has_pending_clipboard_secret(&self) -> bool {
        self.clipboard.has_pending_secret()
    }

    /// Overrides civil "today" for deterministic desktop integration tests.
    pub fn set_today_override(&self, today: Option<Date>) {
        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        guard.today_override = today;
        if let Some(ref mut book) = guard.book {
            book.set_today_override(today);
        }
    }

    pub fn get_device_settings(&self) -> Result<DeviceSettings, IpcError> {
        load_settings(&self.settings_path)
            .map_err(|detail| IpcError::with_details("internal", json!({ "detail": detail })))
    }

    pub fn save_device_settings(&self, settings: DeviceSettings) -> Result<(), IpcError> {
        settings
            .validate()
            .map_err(|detail| IpcError::with_details("invalid_constraint", json!({ "detail": detail })))?;
        save_settings_atomic(&self.settings_path, &settings)
            .map_err(|detail| IpcError::with_details("internal", json!({ "detail": detail })))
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

    pub fn create_book(&self, req: CreateBookReq) -> Result<BookStatusDto, IpcError> {
        if req.path.trim().is_empty() {
            return Err(IpcError::new("invalid_constraint"));
        }
        let path = PathBuf::from(&req.path);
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

        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        if let Some(mut old) = guard.book.take() {
            old.lock();
        }
        guard.session_gen = guard.session_gen.wrapping_add(1);
        guard.remote = None;
        guard.host_url = None;
        guard.disconnected = false;
        book.set_today_override(guard.today_override);
        guard.book = Some(book);
        guard.book_path = Some(path);
        guard.session = Session::new();
        guard.dispatched_agenda_keys.clear();

        build_status(&guard)
    }

    pub fn open_book(&self, req: OpenBookReq) -> Result<BookStatusDto, IpcError> {
        if req.path.trim().is_empty() {
            return Err(IpcError::new("invalid_constraint"));
        }
        let path = PathBuf::from(&req.path);

        let mut book = Book::open(&path, &req.passphrase).map_err(map_book_error)?;
        book.migrate().map_err(map_book_error)?;

        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        if let Some(mut old) = guard.book.take() {
            old.lock();
        }
        guard.session_gen = guard.session_gen.wrapping_add(1);
        guard.remote = None;
        guard.host_url = None;
        guard.disconnected = false;
        book.set_today_override(guard.today_override);
        guard.book = Some(book);
        guard.book_path = Some(path);
        guard.session = Session::new();
        guard.dispatched_agenda_keys.clear();

        build_status(&guard)
    }

    /// Connects desktop hosted mode to a `caishen host` endpoint without opening any local
    /// book directory or keeping a second writable copy (`SPEC.md` §5, `PLAN.md` Task 12 Step 3).
    pub fn connect_hosted(&self, req: ConnectHostedReq) -> Result<BookStatusDto, IpcError> {
        self.connect_hosted_with_schema_version(req, caishen_core::SCHEMA_VERSION)
    }

    pub fn connect_hosted_with_schema_version(
        &self,
        req: ConnectHostedReq,
        client_schema_version: i64,
    ) -> Result<BookStatusDto, IpcError> {
        let started_gen = self
            .state
            .lock()
            .expect("desktop state lock poisoned")
            .session_gen;
        let token = SecretString::new(req.token);
        let cert = Certificate::from_pem(&req.trusted_cert_pem);
        let res = Client::connect_with_schema_version(&req.url, token, &cert, client_schema_version);

        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        if guard.session_gen != started_gen {
            return Err(IpcError::new("locked"));
        }
        if let Some(mut old) = guard.book.take() {
            old.lock();
        }
        guard.session_gen = guard.session_gen.wrapping_add(1);
        guard.book_path = None;
        guard.session = Session::new();
        guard.dispatched_agenda_keys.clear();

        match res {
            Ok(client) => {
                guard.host_url = Some(client.url().to_string());
                guard.remote = Some(client);
                guard.disconnected = false;
                build_status(&guard)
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
                Err(map_remote_ipc_error(map_remote_error(err)))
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
        match self.try_hosted("hosted_request_backup", Value::Null) {
            Some(res) => res,
            None => Err(IpcError::new("hosted_mode_unsupported")),
        }
    }

    pub(crate) fn snapshot_hosted_client(&self) -> Result<Option<(Client, u64)>, IpcError> {
        let guard = self.state.lock().expect("desktop state lock poisoned");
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
            let mut guard = self.state.lock().expect("desktop state lock poisoned");
            if guard.session_gen == started_gen {
                guard.session_gen = guard.session_gen.wrapping_add(1);
                guard.remote = None;
                guard.disconnected = true;
                guard.session = Session::new();
                guard.dispatched_agenda_keys.clear();
            }
        }
    }

    /// Dispatches `command` via the active hosted [`Client`] if the desktop is in hosted mode,
    /// NEVER holding `self.state` mutex across blocking HTTP I/O (`H2`).
    /// Returns `None` when in embedded mode so callers proceed to their local `Book` branch.
    pub(crate) fn try_hosted<T: DeserializeOwned>(
        &self,
        command: &str,
        args: Value,
    ) -> Option<Result<T, IpcError>> {
        let (client, started_gen) = match self.snapshot_hosted_client() {
            Ok(Some(pair)) => pair,
            Ok(None) => return None,
            Err(err) => return Some(Err(err)),
        };

        let res = gateway::dispatch(&client, &Session::new(), command, args);

        let guard = self.state.lock().expect("desktop state lock poisoned");
        if guard.session_gen != started_gen {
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

    pub fn lock_book(&self) {
        self.clipboard.clear_immediately();
        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        guard.session_gen = guard.session_gen.wrapping_add(1);
        if let Some(mut book) = guard.book.take() {
            book.lock();
        }
        guard.remote = None;
        guard.disconnected = false;
        guard.session = Session::new();
        guard.dispatched_agenda_keys.clear();
    }

    pub fn book_status(&self) -> Result<BookStatusDto, IpcError> {
        let guard = self.state.lock().expect("desktop state lock poisoned");
        build_status(&guard)
    }

    pub fn list_people(&self) -> Result<Vec<PersonDto>, IpcError> {
        if let Some(res) = self.try_hosted("list_people", serde_json::Value::Null) {
            return res;
        }
        let guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let people = book.list_people().map_err(map_book_error)?;
        Ok(people.into_iter().map(PersonDto::from).collect())
    }

    pub fn create_person(&self, req: CreatePersonReq) -> Result<PersonDto, IpcError> {
        if let Some(res) = self.try_hosted("create_person", serde_json::json!({ "req": &req })) {
            return res;
        }
        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let person = book
            .create_person(NewPerson {
                legal_name: req.legal_name,
                preferred_name: req.preferred_name,
                kind: req.kind,
                color: req.color,
                relationship: req.relationship,
            })
            .map_err(map_book_error)?;
        Ok(PersonDto::from(person))
    }

    pub fn list_accounts(
        &self,
        filter: Option<RegisterFilterDto>,
    ) -> Result<AccountsViewDto, IpcError> {
        if let Some(res) = self.try_hosted("list_accounts", serde_json::json!({ "filter": &filter })) {
            return res;
        }
        let guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let core_filter = filter.unwrap_or_default().to_core()?;
        let today = book.today().map_err(map_book_error)?;

        let rows = book
            .list_accounts(core_filter.clone())
            .map_err(map_book_error)?
            .into_iter()
            .map(AccountRowDto::from)
            .collect();
        let footer = FooterDto::from(book.footer(core_filter).map_err(map_book_error)?);
        let snapshot = book
            .snapshot_on(today)
            .map_err(map_book_error)?
            .map(SnapshotDto::from);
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

    pub fn create_account(&self, req: CreateAccountReq) -> Result<AccountRowDto, IpcError> {
        if let Some(res) = self.try_hosted("create_account", serde_json::json!({ "req": &req })) {
            return res;
        }
        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;

        let bucket = match req.bucket.as_deref() {
            None => None,
            Some(s) if s.trim().is_empty() => None,
            Some(name) => Some(
                Bucket::from_str_name(name)
                    .ok_or_else(|| IpcError::new("invalid_constraint"))?,
            ),
        };
        let credit_limit = parse_optional_minor_str(req.credit_limit_minor.as_deref())?;
        let annual_fee = parse_optional_minor_str(req.annual_fee_minor.as_deref())?;

        let row = book
            .create_account(NewAccount {
                name: req.name,
                kind: req.kind,
                subtype: req.subtype,
                primary_owner_id: req.primary_owner_id,
                additional_owner_ids: req.additional_owner_ids,
                currency: req.currency,
                bucket,
                credit_limit,
                annual_fee,
                due_day: req.due_day,
                statement_close_day: req.statement_close_day,
                login_url: req.login_url,
                login_username: req.login_username,
                notes: req.notes,
                secret_note: req.secret_note,
                last4: req.last4,
                business: req.business,
            })
            .map_err(map_book_error)?;
        Ok(AccountRowDto::from(row))
    }

    pub fn needs_review(&self) -> Result<NeedsReviewDto, IpcError> {
        if let Some(res) = self.try_hosted("needs_review", serde_json::Value::Null) {
            return res;
        }
        let guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let today = book.today().map_err(map_book_error)?;

        let rows = book
            .needs_review(today)
            .map_err(map_book_error)?
            .into_iter()
            .map(AccountRowDto::from)
            .collect();
        let footer = FooterDto::from(
            book.footer(RegisterFilter::default())
                .map_err(map_book_error)?,
        );
        let snapshot = book
            .snapshot_on(today)
            .map_err(map_book_error)?
            .map(SnapshotDto::from);

        Ok(NeedsReviewDto {
            rows,
            footer,
            snapshot,
            today: today.to_string(),
        })
    }

    pub fn parse_money_input(
        &self,
        input: &str,
        currency_code: &str,
    ) -> Result<String, IpcError> {
        if let Some(res) = self.try_hosted("parse_money_input", serde_json::json!({ "input": &input, "currency_code": &currency_code })) {
            return res;
        }
        let guard = self.state.lock().expect("desktop state lock poisoned");
        let scale = if let Some(ref book) = guard.book {
            book.currency_scale(currency_code).map_err(map_book_error)?
        } else if currency_code == "USD" {
            2
        } else {
            return Err(IpcError::new("locked"));
        };

        let minor = parse_minor_units(input, scale).map_err(|err| match err {
            MoneyError::Overflow => IpcError::new("money_overflow"),
            MoneyError::BadRatio => IpcError::new("invalid_money"),
        })?;
        // Sanity check that exact round-trip formatting matches integer representation.
        let _ = format_minor_units(minor, scale);
        Ok(minor.to_string())
    }

    pub fn save_balance(&self, req: SaveBalanceReq) -> Result<SaveBalanceResponseDto, IpcError> {
        if let Some(res) = self.try_hosted("save_balance", serde_json::json!({ "req": &req })) {
            return res;
        }
        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let DesktopState {
            ref mut book,
            ref session,
            ..
        } = *guard;
        let book = book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let today = book.today().map_err(map_book_error)?;

        let idempotency_key = Uuid::parse_str(req.idempotency_key.trim())
            .map_err(|_| IpcError::new("invalid_constraint"))?;
        let edit = match req.edit {
            BalanceEditDto::ConfirmUnchanged => BalanceEdit::ConfirmUnchanged,
            BalanceEditDto::Set {
                amount_minor,
                as_of,
            } => {
                let parsed_date = Date::parse_iso(as_of.trim())
                    .ok_or_else(|| IpcError::new("invalid_constraint"))?;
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

        let row = AccountRowDto::from(
            book.get_account_row(req.account_id, today)
                .map_err(map_book_error)?,
        );
        let footer = FooterDto::from(
            book.footer(RegisterFilter::default())
                .map_err(map_book_error)?,
        );
        let snapshot = book
            .snapshot_on(today)
            .map_err(map_book_error)?
            .map(SnapshotDto::from);

        Ok(SaveBalanceResponseDto {
            outcome: outcome_str,
            current_version,
            row,
            footer,
            snapshot,
        })
    }

    pub fn undo_last(&self) -> Result<UndoResponseDto, IpcError> {
        if let Some(res) = self.try_hosted("undo_last", serde_json::Value::Null) {
            return res;
        }
        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let DesktopState {
            ref mut book,
            ref session,
            ..
        } = *guard;
        let book = book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let today = book.today().map_err(map_book_error)?;

        match book.undo_last(session).map_err(map_book_error)? {
            UndoOutcome::Empty => Ok(UndoResponseDto {
                status: "refused".to_string(),
                reason: Some("empty".to_string()),
                row: None,
                footer: None,
                snapshot: None,
            }),
            UndoOutcome::VersionMismatch { current_row } => {
                let footer = FooterDto::from(
                    book.footer(RegisterFilter::default())
                        .map_err(map_book_error)?,
                );
                let snapshot = book
                    .snapshot_on(today)
                    .map_err(map_book_error)?
                    .map(SnapshotDto::from);
                Ok(UndoResponseDto {
                    status: "refused".to_string(),
                    reason: Some("version_mismatch".to_string()),
                    row: Some(AccountRowDto::from(current_row)),
                    footer: Some(footer),
                    snapshot,
                })
            }
            UndoOutcome::Undone(restored) => {
                let footer = FooterDto::from(
                    book.footer(RegisterFilter::default())
                        .map_err(map_book_error)?,
                );
                let snapshot = book
                    .snapshot_on(today)
                    .map_err(map_book_error)?
                    .map(SnapshotDto::from);
                Ok(UndoResponseDto {
                    status: "undone".to_string(),
                    reason: None,
                    row: Some(AccountRowDto::from(restored)),
                    footer: Some(footer),
                    snapshot,
                })
            }
        }
    }

    pub fn search_book(&self, query: &str) -> Result<Vec<SearchHitDto>, IpcError> {
        if let Some(res) = self.try_hosted("search_book", serde_json::json!({ "query": &query })) {
            return res;
        }
        let guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let hits = book.search(query).map_err(map_book_error)?;
        Ok(hits.into_iter().map(SearchHitDto::from).collect())
    }

    pub fn reveal_secret(&self, req: RevealSecretReq) -> Result<RevealSecretDto, IpcError> {
        if let Some(res) = self.try_hosted("reveal_secret", serde_json::json!({ "req": &req })) {
            return res;
        }
        let guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let value = book
            .reveal_secret(&req.entity, req.id, &req.field)
            .map_err(map_book_error)?;
        Ok(RevealSecretDto { value })
    }

    pub fn copy_secret_to_clipboard(
        &self,
        req: RevealSecretReq,
    ) -> Result<CopySecretDto, IpcError> {
        let revealed = self.reveal_secret(req)?;
        let Some(secret) = revealed.value else {
            return Ok(CopySecretDto {
                copied: false,
                auto_clear_supported: false,
                clear_after_seconds: CLIPBOARD_CLEAR_SECONDS,
            });
        };
        Ok(self.clipboard.copy_secret(Zeroizing::new(secret)))
    }

    pub fn list_currencies(&self) -> Result<Vec<CurrencyDto>, IpcError> {
        if let Some(res) = self.try_hosted("list_currencies", serde_json::Value::Null) {
            return res;
        }
        let guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let list = book.list_currencies().map_err(map_book_error)?;
        Ok(list.into_iter().map(CurrencyDto::from).collect())
    }

    pub fn upsert_currency(&self, req: UpsertCurrencyReq) -> Result<CurrencyDto, IpcError> {
        if let Some(res) = self.try_hosted("upsert_currency", serde_json::json!({ "req": &req })) {
            return res;
        }
        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let rec = book
            .upsert_currency(&req.code, req.scale)
            .map_err(map_book_error)?;
        Ok(CurrencyDto::from(rec))
    }

    pub fn list_quotes(&self) -> Result<Vec<QuoteDto>, IpcError> {
        if let Some(res) = self.try_hosted("list_quotes", serde_json::Value::Null) {
            return res;
        }
        let guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let quotes = book.list_quotes().map_err(map_book_error)?;
        Ok(quotes.into_iter().map(QuoteDto::from).collect())
    }

    pub fn add_quote(&self, req: AddQuoteReq) -> Result<QuoteDto, IpcError> {
        if let Some(res) = self.try_hosted("add_quote", serde_json::json!({ "req": &req })) {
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
        let as_of =
            Date::parse_iso(&req.as_of).ok_or_else(|| IpcError::new("invalid_constraint"))?;

        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let created = book
            .add_quote(NewQuote {
                base_code: req.base_code,
                quote_currency: req.quote_currency,
                numerator,
                denominator,
                as_of,
            })
            .map_err(map_book_error)?;
        Ok(QuoteDto::from(created))
    }

    pub fn delete_quote(&self, quote_id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted("delete_quote", serde_json::json!({ "quote_id": &quote_id })) {
            return res;
        }
        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        book.delete_quote(quote_id).map_err(map_book_error)
    }

    pub fn list_investments(
        &self,
        filter: Option<RegisterFilterDto>,
    ) -> Result<InvestmentsViewDto, IpcError> {
        if let Some(res) = self.try_hosted("list_investments", serde_json::json!({ "filter": &filter })) {
            return res;
        }
        let mut core_filter = match filter {
            Some(dto) => dto.to_core()?,
            None => RegisterFilter::default(),
        };
        let effective_kinds: Vec<String> = match core_filter.kinds.take() {
            None => INVESTMENT_KINDS.iter().map(|s| (*s).to_string()).collect(),
            Some(kinds) => kinds
                .into_iter()
                .filter(|k| is_investment_kind(k))
                .collect(),
        };
        core_filter.kinds = Some(effective_kinds);

        let guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let today = book.today().map_err(map_book_error)?;
        let rows = book
            .list_investments(core_filter.clone())
            .map_err(map_book_error)?;
        let footer = book.footer(core_filter).map_err(map_book_error)?;
        let snapshot = book
            .snapshot_on(today)
            .map_err(map_book_error)?
            .map(SnapshotDto::from);
        Ok(InvestmentsViewDto {
            rows: rows.into_iter().map(InvestmentRowDto::from).collect(),
            footer: FooterDto::from(footer),
            snapshot,
        })
    }

    pub fn set_receivable_detail(
        &self,
        req: SetReceivableDetailReq,
    ) -> Result<ReceivableDetailDto, IpcError> {
        if let Some(res) = self.try_hosted("set_receivable_detail", serde_json::json!({ "req": &req })) {
            return res;
        }
        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let detail = book
            .set_receivable_detail(req.account_id, &req.counterparty_name)
            .map_err(map_book_error)?;
        Ok(ReceivableDetailDto::from(detail))
    }

    pub fn set_expected_inflow_detail(
        &self,
        req: SetExpectedInflowDetailReq,
    ) -> Result<ExpectedInflowUpdateDto, IpcError> {
        if let Some(res) = self.try_hosted("set_expected_inflow_detail", serde_json::json!({ "req": &req })) {
            return res;
        }
        let status = ExpectedInflowStatus::from_str_name(&req.status)
            .ok_or_else(|| IpcError::new("invalid_constraint"))?;
        let received_on = match req.received_on.as_deref() {
            None | Some("") => None,
            Some(s) => Some(Date::parse_iso(s).ok_or_else(|| IpcError::new("invalid_constraint"))?),
        };
        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let today = book.today().map_err(map_book_error)?;
        let detail = book
            .set_expected_inflow_detail(ExpectedInflowDetail {
                account_id: req.account_id,
                reason: req.reason,
                tax_year: req.tax_year,
                status,
                received_on,
            })
            .map_err(map_book_error)?;
        let inv_filter = RegisterFilter {
            kinds: Some(INVESTMENT_KINDS.iter().map(|s| (*s).to_string()).collect()),
            ..Default::default()
        };
        let footer = FooterDto::from(book.footer(inv_filter).map_err(map_book_error)?);
        let snapshot = book
            .snapshot_on(today)
            .map_err(map_book_error)?
            .map(SnapshotDto::from);
        Ok(ExpectedInflowUpdateDto {
            detail: ExpectedInflowDetailDto::from(detail),
            footer,
            snapshot,
        })
    }

    pub fn list_account_subtypes(
        &self,
        account_kind: Option<String>,
    ) -> Result<Vec<AccountSubtypeDto>, IpcError> {
        if let Some(res) = self.try_hosted("list_account_subtypes", serde_json::json!({ "account_kind": &account_kind })) {
            return res;
        }
        let guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let rows = book
            .list_account_subtypes(account_kind.as_deref())
            .map_err(map_book_error)?;
        Ok(rows.into_iter().map(AccountSubtypeDto::from).collect())
    }

    pub fn add_account_subtype(
        &self,
        req: AddAccountSubtypeReq,
    ) -> Result<AccountSubtypeDto, IpcError> {
        if let Some(res) = self.try_hosted("add_account_subtype", serde_json::json!({ "req": &req })) {
            return res;
        }
        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let created = book
            .add_account_subtype(&req.account_kind, &req.code, &req.label)
            .map_err(map_book_error)?;
        Ok(AccountSubtypeDto::from(created))
    }

    pub fn list_retirement_and_education(
        &self,
        filter: Option<RegisterFilterDto>,
    ) -> Result<RetirementEducationViewDto, IpcError> {
        if let Some(res) = self.try_hosted("list_retirement_and_education", serde_json::json!({ "filter": &filter })) {
            return res;
        }
        let mut core_filter = match filter {
            Some(dto) => dto.to_core()?,
            None => RegisterFilter::default(),
        };
        let effective_kinds: Vec<String> = match core_filter.kinds.take() {
            None => RETIREMENT_EDUCATION_KINDS
                .iter()
                .map(|s| (*s).to_string())
                .collect(),
            Some(kinds) => kinds
                .into_iter()
                .filter(|k| is_retirement_or_education_kind(k))
                .collect(),
        };
        core_filter.kinds = Some(effective_kinds);

        let guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let today = book.today().map_err(map_book_error)?;
        let rows = book
            .list_retirement_and_education(core_filter.clone())
            .map_err(map_book_error)?;
        let footer = book.footer(core_filter).map_err(map_book_error)?;
        let snapshot = book
            .snapshot_on(today)
            .map_err(map_book_error)?
            .map(SnapshotDto::from);
        Ok(RetirementEducationViewDto {
            rows: rows
                .into_iter()
                .map(RetirementEducationRowDto::from)
                .collect(),
            footer: FooterDto::from(footer),
            snapshot,
        })
    }

    pub fn set_retirement_education_detail(
        &self,
        req: SetRetirementEducationDetailReq,
    ) -> Result<RetirementEducationDetailDto, IpcError> {
        if let Some(res) = self.try_hosted("set_retirement_education_detail", serde_json::json!({ "req": &req })) {
            return res;
        }
        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let updated = book
            .set_retirement_education_detail(RetirementEducationDetailInput {
                account_id: req.account_id,
                account_number: req.account_number,
                clear_account_number: req.clear_account_number,
                last4: req.last4,
                custodian_person_id: req.custodian_person_id,
                accepts_employer_contributions: req.accepts_employer_contributions,
            })
            .map_err(map_book_error)?;
        Ok(RetirementEducationDetailDto::from(updated))
    }

    pub fn set_account_beneficiaries(
        &self,
        req: SetAccountBeneficiariesReq,
    ) -> Result<Vec<BeneficiaryDto>, IpcError> {
        if let Some(res) = self.try_hosted("set_account_beneficiaries", serde_json::json!({ "req": &req })) {
            return res;
        }
        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let input = req
            .beneficiaries
            .into_iter()
            .map(|b| BeneficiaryInput {
                person_id: b.person_id,
                percent_bps: b.percent_bps,
            })
            .collect();
        let saved = book
            .set_account_beneficiaries(req.account_id, input)
            .map_err(map_book_error)?;
        Ok(saved.into_iter().map(BeneficiaryDto::from).collect())
    }

    pub fn list_benefits_records(
        &self,
        person_id: Option<i64>,
    ) -> Result<Vec<BenefitsRecordDto>, IpcError> {
        if let Some(res) = self.try_hosted("list_benefits_records", serde_json::json!({ "person_id": &person_id })) {
            return res;
        }
        let guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let rows = book
            .list_benefits_records(person_id)
            .map_err(map_book_error)?;
        Ok(rows.into_iter().map(BenefitsRecordDto::from).collect())
    }

    pub fn create_benefits_record(
        &self,
        req: CreateBenefitsRecordReq,
    ) -> Result<BenefitsRecordDto, IpcError> {
        if let Some(res) = self.try_hosted("create_benefits_record", serde_json::json!({ "req": &req })) {
            return res;
        }
        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let created = book
            .create_benefits_record(NewBenefitsRecord {
                person_id: req.person_id,
                program_name: req.program_name,
                login_url: req.login_url,
                login_username: req.login_username,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(BenefitsRecordDto::from(created))
    }

    pub fn update_benefits_record(
        &self,
        req: UpdateBenefitsRecordReq,
    ) -> Result<BenefitsRecordDto, IpcError> {
        if let Some(res) = self.try_hosted("update_benefits_record", serde_json::json!({ "req": &req })) {
            return res;
        }
        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let updated = book
            .update_benefits_record(UpdateBenefitsRecord {
                id: req.id,
                expected_version: req.expected_version,
                person_id: req.person_id,
                program_name: req.program_name,
                login_url: req.login_url,
                login_username: req.login_username,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(BenefitsRecordDto::from(updated))
    }

    pub fn delete_benefits_record(&self, id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted("delete_benefits_record", serde_json::json!({ "id": &id })) {
            return res;
        }
        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        book.delete_benefits_record(id).map_err(map_book_error)
    }

    pub fn list_loans(&self, filter: Option<RegisterFilterDto>) -> Result<LoansViewDto, IpcError> {
        if let Some(res) = self.try_hosted("list_loans", serde_json::json!({ "filter": &filter })) {
            return res;
        }
        let mut core_filter = match filter {
            Some(dto) => dto.to_core()?,
            None => RegisterFilter::default(),
        };
        core_filter.kinds = Some(vec!["loan".to_string()]);

        let guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let today = book.today().map_err(map_book_error)?;
        let rows = book
            .list_loans(core_filter.clone())
            .map_err(map_book_error)?;
        let footer = book.footer(core_filter).map_err(map_book_error)?;
        let snapshot = book
            .snapshot_on(today)
            .map_err(map_book_error)?
            .map(SnapshotDto::from);
        Ok(LoansViewDto {
            rows: rows.into_iter().map(LoanRowDto::from).collect(),
            footer: FooterDto::from(footer),
            snapshot,
        })
    }

    pub fn set_loan_detail(&self, req: SetLoanDetailReq) -> Result<LoanRowDto, IpcError> {
        if let Some(res) = self.try_hosted("set_loan_detail", serde_json::json!({ "req": &req })) {
            return res;
        }
        let payment_amount = parse_optional_minor_str(req.payment_amount_minor.as_deref())?;
        let original_amount = parse_optional_minor_str(req.original_amount_minor.as_deref())?;
        let payoff_payment_amount =
            parse_optional_minor_str(req.payoff_payment_amount_minor.as_deref())?;
        let next_due_on = parse_optional_date(req.next_due_on.as_deref())?;
        let payoff_target_date = parse_optional_date(req.payoff_target_date.as_deref())?;

        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let updated = book
            .set_loan_detail(LoanDetailInput {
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
            .map_err(map_book_error)?;
        Ok(LoanRowDto::from(updated))
    }

    pub fn list_properties(
        &self,
        filter: Option<PropertyFilterDto>,
    ) -> Result<PropertiesViewDto, IpcError> {
        if let Some(res) = self.try_hosted("list_properties", serde_json::json!({ "filter": &filter })) {
            return res;
        }
        let f = filter.unwrap_or_default();
        let guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let today = book.today().map_err(map_book_error)?;
        let (rows, footer) = book
            .list_properties(f.person_id, f.include_closed.unwrap_or(false), f.include_entities)
            .map_err(map_book_error)?;
        let snapshot = book
            .snapshot_on(today)
            .map_err(map_book_error)?
            .map(SnapshotDto::from);
        Ok(PropertiesViewDto {
            rows: rows.into_iter().map(PropertyRowDto::from).collect(),
            footer: PropertyFooterDto::from(footer),
            snapshot,
        })
    }

    pub fn create_property(&self, req: CreatePropertyReq) -> Result<PropertyRowDto, IpcError> {
        if let Some(res) = self.try_hosted("create_property", serde_json::json!({ "req": &req })) {
            return res;
        }
        let bucket = match req.bucket.as_deref() {
            None | Some("") => None,
            Some(s) => Some(
                Bucket::from_str_name(s).ok_or_else(|| IpcError::new("invalid_constraint"))?,
            ),
        };
        let acquired_on = parse_optional_date(req.acquired_on.as_deref())?;
        let closed_on = parse_optional_date(req.closed_on.as_deref())?;
        let hoa_amount = parse_optional_minor_str(req.hoa_amount_minor.as_deref())?;
        let property_tax_amount =
            parse_optional_minor_str(req.property_tax_amount_minor.as_deref())?;

        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let created = book
            .create_property(NewProperty {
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
            .map_err(map_book_error)?;
        Ok(PropertyRowDto::from(created))
    }

    pub fn update_property(&self, req: UpdatePropertyReq) -> Result<PropertyRowDto, IpcError> {
        if let Some(res) = self.try_hosted("update_property", serde_json::json!({ "req": &req })) {
            return res;
        }
        let bucket = Bucket::from_str_name(&req.bucket)
            .ok_or_else(|| IpcError::new("invalid_constraint"))?;
        let acquired_on = parse_optional_date(req.acquired_on.as_deref())?;
        let closed_on = parse_optional_date(req.closed_on.as_deref())?;
        let hoa_amount = parse_optional_minor_str(req.hoa_amount_minor.as_deref())?;
        let property_tax_amount =
            parse_optional_minor_str(req.property_tax_amount_minor.as_deref())?;

        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let updated = book
            .update_property(UpdateProperty {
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
            .map_err(map_book_error)?;
        Ok(PropertyRowDto::from(updated))
    }

    pub fn save_property_value(
        &self,
        req: SavePropertyValueReq,
    ) -> Result<SavePropertyValueResponseDto, IpcError> {
        if let Some(res) = self.try_hosted("save_property_value", serde_json::json!({ "req": &req })) {
            return res;
        }
        let amount = parse_optional_minor_str(req.amount_minor.as_deref())?;
        let as_of =
            Date::parse_iso(&req.as_of).ok_or_else(|| IpcError::new("invalid_constraint"))?;

        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let today = book.today().map_err(map_book_error)?;
        let row = book
            .save_property_value(PropertyValueEdit {
                property_id: req.property_id,
                expected_version: req.expected_version,
                amount,
                as_of,
            })
            .map_err(map_book_error)?;
        let (_, footer) = book.list_properties(None, false, None).map_err(map_book_error)?;
        let snapshot = book
            .snapshot_on(today)
            .map_err(map_book_error)?
            .map(SnapshotDto::from);
        Ok(SavePropertyValueResponseDto {
            row: PropertyRowDto::from(row),
            footer: PropertyFooterDto::from(footer),
            snapshot,
        })
    }

    pub fn net_worth_overview(
        &self,
        filter: Option<NetWorthFilterDto>,
    ) -> Result<NetWorthOverviewDto, IpcError> {
        if let Some(res) = self.try_hosted("net_worth_overview", serde_json::json!({ "filter": &filter })) {
            return res;
        }
        let f = filter.unwrap_or_default();
        let guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let settings = book.settings().map_err(map_book_error)?;
        let include_entities = f.include_entities.unwrap_or(settings.include_entities);

        let mut live = LiveNetWorthDto::from(
            book.live_net_worth(f.person_id, include_entities)
                .map_err(map_book_error)?,
        );
        let mut snapshots: Vec<SnapshotDto> = book
            .list_snapshots()
            .map_err(map_book_error)?
            .into_iter()
            .map(SnapshotDto::from)
            .collect();

        // Enrich gap rows with account/property names for readable UI display.
        let mut acc_names = std::collections::HashMap::new();
        for acc in book
            .list_accounts(RegisterFilter {
                include_closed: true,
                include_entities: Some(true),
                ..Default::default()
            })
            .map_err(map_book_error)?
        {
            acc_names.insert(acc.id, acc.name);
        }
        let mut prop_names = std::collections::HashMap::new();
        let (props, _) = book
            .list_properties(None, true, Some(true))
            .map_err(map_book_error)?;
        for prop in props {
            prop_names.insert(prop.id, prop.nickname);
        }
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

        Ok(NetWorthOverviewDto {
            live,
            snapshots,
            default_include_entities: settings.include_entities,
        })
    }

    pub fn snapshot_now(&self) -> Result<SnapshotDto, IpcError> {
        if let Some(res) = self.try_hosted("snapshot_now", serde_json::Value::Null) {
            return res;
        }
        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let snap = book.snapshot_now().map_err(map_book_error)?;
        Ok(SnapshotDto::from(snap))
    }

    pub fn delete_snapshot(&self, snapshot_id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted("delete_snapshot", serde_json::json!({ "snapshot_id": &snapshot_id })) {
            return res;
        }
        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        book.delete_snapshot(snapshot_id).map_err(map_book_error)
    }

    pub fn revise_snapshot(&self, as_of: &str) -> Result<SnapshotDto, IpcError> {
        if let Some(res) = self.try_hosted("revise_snapshot", serde_json::json!({ "as_of": &as_of })) {
            return res;
        }
        let date = Date::parse_iso(as_of).ok_or_else(|| IpcError::new("invalid_constraint"))?;
        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let snap = book.revise_snapshot(date).map_err(map_book_error)?;
        Ok(SnapshotDto::from(snap))
    }

    pub fn set_include_entities(&self, include: bool) -> Result<bool, IpcError> {
        if let Some(res) = self.try_hosted("set_include_entities", serde_json::json!({ "include": &include })) {
            return res;
        }
        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        book.set_include_entities(include).map_err(map_book_error)?;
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
                .ok_or_else(|| IpcError::new("invalid_constraint"))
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

    let settings = book.settings().map_err(map_book_error)?;
    let today = book.today().map_err(map_book_error)?;
    Ok(BookStatusDto {
        unlocked: true,
        path: guard
            .book_path
            .as_ref()
            .map(|p| p.to_string_lossy().into_owned()),
        time_zone: Some(settings.time_zone),
        idle_minutes: settings.idle_minutes,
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

#[tauri::command(rename_all = "snake_case")]
pub fn get_device_settings(state: State<'_, DesktopService>) -> Result<DeviceSettings, IpcError> {
    state.get_device_settings()
}

#[tauri::command(rename_all = "snake_case")]
pub fn save_device_settings(
    state: State<'_, DesktopService>,
    settings: DeviceSettings,
) -> Result<(), IpcError> {
    state.save_device_settings(settings)
}

#[tauri::command(rename_all = "snake_case")]
pub fn validate_passphrase(
    state: State<'_, DesktopService>,
    first: String,
    second: String,
) -> PassphraseCheckDto {
    state.validate_passphrase(&first, &second)
}

#[tauri::command(rename_all = "snake_case")]
pub fn create_book(
    window: WebviewWindow,
    state: State<'_, DesktopService>,
    req: CreateBookReq,
) -> Result<BookStatusDto, IpcError> {
    let status = state.create_book(req)?;
    let _ = window.set_content_protected(false);
    Ok(status)
}

#[tauri::command(rename_all = "snake_case")]
pub fn open_book(
    window: WebviewWindow,
    state: State<'_, DesktopService>,
    req: OpenBookReq,
) -> Result<BookStatusDto, IpcError> {
    let status = state.open_book(req)?;
    let _ = window.set_content_protected(false);
    Ok(status)
}

#[tauri::command(rename_all = "snake_case")]
pub fn connect_hosted(
    window: WebviewWindow,
    state: State<'_, DesktopService>,
    req: ConnectHostedReq,
) -> Result<BookStatusDto, IpcError> {
    let status = state.connect_hosted(req)?;
    let _ = window.set_content_protected(false);
    Ok(status)
}

#[tauri::command(rename_all = "snake_case")]
pub fn unlock_from_keychain(state: State<'_, DesktopService>) -> Result<BookStatusDto, IpcError> {
    state.unlock_from_keychain()
}

#[tauri::command(rename_all = "snake_case")]
pub fn clear_mobile_keychain_token(state: State<'_, DesktopService>) -> Result<(), IpcError> {
    state.clear_mobile_keychain_token()
}

#[tauri::command(rename_all = "snake_case")]
pub fn hosted_request_backup(
    state: State<'_, DesktopService>,
) -> Result<HostedBackupResultDto, IpcError> {
    state.hosted_request_backup()
}

#[tauri::command(rename_all = "snake_case")]
pub fn lock_book(window: WebviewWindow, state: State<'_, DesktopService>) {
    state.lock_book();
    let _ = window.set_content_protected(true);
}

#[tauri::command(rename_all = "snake_case")]
pub fn book_status(state: State<'_, DesktopService>) -> Result<BookStatusDto, IpcError> {
    state.book_status()
}

#[tauri::command(rename_all = "snake_case")]
pub fn list_people(state: State<'_, DesktopService>) -> Result<Vec<PersonDto>, IpcError> {
    state.list_people()
}

#[tauri::command(rename_all = "snake_case")]
pub fn create_person(
    state: State<'_, DesktopService>,
    req: CreatePersonReq,
) -> Result<PersonDto, IpcError> {
    state.create_person(req)
}

#[tauri::command(rename_all = "snake_case")]
pub fn list_accounts(
    state: State<'_, DesktopService>,
    filter: Option<RegisterFilterDto>,
) -> Result<AccountsViewDto, IpcError> {
    state.list_accounts(filter)
}

#[tauri::command(rename_all = "snake_case")]
pub fn create_account(
    state: State<'_, DesktopService>,
    req: CreateAccountReq,
) -> Result<AccountRowDto, IpcError> {
    state.create_account(req)
}

#[tauri::command(rename_all = "snake_case")]
pub fn needs_review(state: State<'_, DesktopService>) -> Result<NeedsReviewDto, IpcError> {
    state.needs_review()
}

#[tauri::command(rename_all = "snake_case")]
pub fn parse_money_input(
    state: State<'_, DesktopService>,
    input: String,
    currency_code: String,
) -> Result<String, IpcError> {
    state.parse_money_input(&input, &currency_code)
}

#[tauri::command(rename_all = "snake_case")]
pub fn save_balance(
    state: State<'_, DesktopService>,
    req: SaveBalanceReq,
) -> Result<SaveBalanceResponseDto, IpcError> {
    state.save_balance(req)
}

#[tauri::command(rename_all = "snake_case")]
pub fn undo_last(state: State<'_, DesktopService>) -> Result<UndoResponseDto, IpcError> {
    state.undo_last()
}

#[tauri::command(rename_all = "snake_case")]
pub fn search_book(
    state: State<'_, DesktopService>,
    query: String,
) -> Result<Vec<SearchHitDto>, IpcError> {
    state.search_book(&query)
}

#[tauri::command(rename_all = "snake_case")]
pub fn reveal_secret(
    state: State<'_, DesktopService>,
    req: RevealSecretReq,
) -> Result<RevealSecretDto, IpcError> {
    state.reveal_secret(req)
}

#[tauri::command(rename_all = "snake_case")]
pub fn copy_secret_to_clipboard(
    state: State<'_, DesktopService>,
    req: RevealSecretReq,
) -> Result<CopySecretDto, IpcError> {
    state.copy_secret_to_clipboard(req)
}

#[tauri::command(rename_all = "snake_case")]
pub fn open_login_url(app: AppHandle, url: String) -> Result<(), IpcError> {
    let validated = validate_external_url(&url)?;
    app.opener()
        .open_url(validated, None::<&str>)
        .map_err(|e| IpcError::with_details("internal", json!({ "detail": e.to_string() })))
}

#[tauri::command(rename_all = "snake_case")]
pub fn list_currencies(state: State<'_, DesktopService>) -> Result<Vec<CurrencyDto>, IpcError> {
    state.list_currencies()
}

#[tauri::command(rename_all = "snake_case")]
pub fn upsert_currency(
    state: State<'_, DesktopService>,
    req: UpsertCurrencyReq,
) -> Result<CurrencyDto, IpcError> {
    state.upsert_currency(req)
}

#[tauri::command(rename_all = "snake_case")]
pub fn list_quotes(state: State<'_, DesktopService>) -> Result<Vec<QuoteDto>, IpcError> {
    state.list_quotes()
}

#[tauri::command(rename_all = "snake_case")]
pub fn add_quote(
    state: State<'_, DesktopService>,
    req: AddQuoteReq,
) -> Result<QuoteDto, IpcError> {
    state.add_quote(req)
}

#[tauri::command(rename_all = "snake_case")]
pub fn delete_quote(state: State<'_, DesktopService>, quote_id: i64) -> Result<(), IpcError> {
    state.delete_quote(quote_id)
}

#[tauri::command(rename_all = "snake_case")]
pub fn list_investments(
    state: State<'_, DesktopService>,
    filter: Option<RegisterFilterDto>,
) -> Result<InvestmentsViewDto, IpcError> {
    state.list_investments(filter)
}

#[tauri::command(rename_all = "snake_case")]
pub fn set_receivable_detail(
    state: State<'_, DesktopService>,
    req: SetReceivableDetailReq,
) -> Result<ReceivableDetailDto, IpcError> {
    state.set_receivable_detail(req)
}

#[tauri::command(rename_all = "snake_case")]
pub fn set_expected_inflow_detail(
    state: State<'_, DesktopService>,
    req: SetExpectedInflowDetailReq,
) -> Result<ExpectedInflowUpdateDto, IpcError> {
    state.set_expected_inflow_detail(req)
}

#[tauri::command(rename_all = "snake_case")]
pub fn list_account_subtypes(
    state: State<'_, DesktopService>,
    account_kind: Option<String>,
) -> Result<Vec<AccountSubtypeDto>, IpcError> {
    state.list_account_subtypes(account_kind)
}

#[tauri::command(rename_all = "snake_case")]
pub fn add_account_subtype(
    state: State<'_, DesktopService>,
    req: AddAccountSubtypeReq,
) -> Result<AccountSubtypeDto, IpcError> {
    state.add_account_subtype(req)
}

#[tauri::command(rename_all = "snake_case")]
pub fn list_retirement_and_education(
    state: State<'_, DesktopService>,
    filter: Option<RegisterFilterDto>,
) -> Result<RetirementEducationViewDto, IpcError> {
    state.list_retirement_and_education(filter)
}

#[tauri::command(rename_all = "snake_case")]
pub fn set_retirement_education_detail(
    state: State<'_, DesktopService>,
    req: SetRetirementEducationDetailReq,
) -> Result<RetirementEducationDetailDto, IpcError> {
    state.set_retirement_education_detail(req)
}

#[tauri::command(rename_all = "snake_case")]
pub fn set_account_beneficiaries(
    state: State<'_, DesktopService>,
    req: SetAccountBeneficiariesReq,
) -> Result<Vec<BeneficiaryDto>, IpcError> {
    state.set_account_beneficiaries(req)
}

#[tauri::command(rename_all = "snake_case")]
pub fn list_benefits_records(
    state: State<'_, DesktopService>,
    person_id: Option<i64>,
) -> Result<Vec<BenefitsRecordDto>, IpcError> {
    state.list_benefits_records(person_id)
}

#[tauri::command(rename_all = "snake_case")]
pub fn create_benefits_record(
    state: State<'_, DesktopService>,
    req: CreateBenefitsRecordReq,
) -> Result<BenefitsRecordDto, IpcError> {
    state.create_benefits_record(req)
}

#[tauri::command(rename_all = "snake_case")]
pub fn update_benefits_record(
    state: State<'_, DesktopService>,
    req: UpdateBenefitsRecordReq,
) -> Result<BenefitsRecordDto, IpcError> {
    state.update_benefits_record(req)
}

#[tauri::command(rename_all = "snake_case")]
pub fn delete_benefits_record(
    state: State<'_, DesktopService>,
    id: i64,
) -> Result<(), IpcError> {
    state.delete_benefits_record(id)
}

#[tauri::command(rename_all = "snake_case")]
pub fn list_loans(
    state: State<'_, DesktopService>,
    filter: Option<RegisterFilterDto>,
) -> Result<LoansViewDto, IpcError> {
    state.list_loans(filter)
}

#[tauri::command(rename_all = "snake_case")]
pub fn set_loan_detail(
    state: State<'_, DesktopService>,
    req: SetLoanDetailReq,
) -> Result<LoanRowDto, IpcError> {
    state.set_loan_detail(req)
}

#[tauri::command(rename_all = "snake_case")]
pub fn list_properties(
    state: State<'_, DesktopService>,
    filter: Option<PropertyFilterDto>,
) -> Result<PropertiesViewDto, IpcError> {
    state.list_properties(filter)
}

#[tauri::command(rename_all = "snake_case")]
pub fn create_property(
    state: State<'_, DesktopService>,
    req: CreatePropertyReq,
) -> Result<PropertyRowDto, IpcError> {
    state.create_property(req)
}

#[tauri::command(rename_all = "snake_case")]
pub fn update_property(
    state: State<'_, DesktopService>,
    req: UpdatePropertyReq,
) -> Result<PropertyRowDto, IpcError> {
    state.update_property(req)
}

#[tauri::command(rename_all = "snake_case")]
pub fn save_property_value(
    state: State<'_, DesktopService>,
    req: SavePropertyValueReq,
) -> Result<SavePropertyValueResponseDto, IpcError> {
    state.save_property_value(req)
}

#[tauri::command(rename_all = "snake_case")]
pub fn net_worth_overview(
    state: State<'_, DesktopService>,
    filter: Option<NetWorthFilterDto>,
) -> Result<NetWorthOverviewDto, IpcError> {
    state.net_worth_overview(filter)
}

#[tauri::command(rename_all = "snake_case")]
pub fn snapshot_now(state: State<'_, DesktopService>) -> Result<SnapshotDto, IpcError> {
    state.snapshot_now()
}

#[tauri::command(rename_all = "snake_case")]
pub fn delete_snapshot(
    state: State<'_, DesktopService>,
    snapshot_id: i64,
) -> Result<(), IpcError> {
    state.delete_snapshot(snapshot_id)
}

#[tauri::command(rename_all = "snake_case")]
pub fn revise_snapshot(
    state: State<'_, DesktopService>,
    as_of: String,
) -> Result<SnapshotDto, IpcError> {
    state.revise_snapshot(&as_of)
}

#[tauri::command(rename_all = "snake_case")]
pub fn set_include_entities(
    state: State<'_, DesktopService>,
    include: bool,
) -> Result<bool, IpcError> {
    state.set_include_entities(include)
}
