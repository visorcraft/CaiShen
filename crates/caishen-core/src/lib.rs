use std::collections::VecDeque;
use std::error::Error;
use std::fmt;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
pub use uuid::Uuid;

pub mod accounts;
pub mod agenda;
pub mod backup;
#[cfg(feature = "engine")]
pub mod book;
pub mod budget;
pub mod contributions;
pub mod custom;
pub mod identity;
pub mod import;
pub mod loyalty;
pub mod money;
pub mod passphrase;
pub mod policies;
pub mod property;
pub mod quotes;
#[cfg(feature = "engine")]
pub(crate) mod row_util;
pub mod schema;
pub mod search;
pub mod snapshot;
pub mod staleness;
pub mod tax;
pub mod time;

pub use accounts::{
    account_contribution_room, default_retirement_education_bucket, is_card_kind, is_cash_kind,
    is_retirement_or_education_kind, signup_bonus_highlight, AccountSubtypeRecord,
    BeneficiaryInput, BeneficiaryRecord, BenefitsRecord, CardAuthorizedUserRecord, CardExtrasInput,
    CardPriorProductInput, CardPriorProductRecord, CardRewardRuleInput, CardRewardRuleRecord,
    CardRow, CashAccountRow, CashExtrasInput, NewBenefitsRecord, RetirementEducationDetailInput,
    RetirementEducationDetailRecord, RetirementEducationRow, UpdateBenefitsRecord,
    SIGNUP_BONUS_HIGHLIGHT_DAYS,
};
pub use agenda::{
    next_annual_fee_anniversary, AgendaItem, AgendaKind, AgendaSettings, AgendaView,
    UpdateAgendaSettings,
};
pub use backup::{
    about_info, escape_csv_field, license_text, AboutInfo, BackupGate, BackupGuard, BackupReport,
    CompactionGuard, WriteGuard, ABOUT_LICENSE, ABOUT_ORIGIN, ABOUT_PRODUCT_NAME,
    ABOUT_PRONUNCIATION, ABOUT_TECHNICAL_ID, LICENSE_TEXT, MCP_PROMPT_COUNT,
    MCP_PROTOCOL_VERSION, MCP_REMOTE_PATH, MCP_RESOURCE_COUNT, MCP_SUPPORTED_PROTOCOL_VERSIONS,
    MCP_TOOL_COUNT,
};
#[cfg(feature = "engine")]
pub use book::{
    apply_balance_edit_in_txn, insert_observation_in_txn,
    insert_observation_with_correction_in_txn, AppliedBalanceEdit, Book,
};
pub use budget::{
    cadence_from_str, cadence_monthly_share, employment_counts, prepaid_skips_month,
    BudgetContributionFactRow, BudgetLineRow, BudgetLinkItem, BudgetView, EmploymentRow,
    HousingFactRow, IncomeLineRow, NewBudgetLine, NewEmployment, NewIncomeLine, NewService,
    PayrollSplitInput, PayrollSplitRecord, ServiceRow, UpdateBudgetLine, UpdateEmployment,
    UpdateIncomeLine, UpdateService,
};
pub use contributions::{
    contribution_source_as_str, contribution_source_from_str, employee_room,
    starter_us_retirement_limit_minor, Contribution, ContributionAccountSummary,
    ContributionEntryRow, ContributionLimitRow, ContributionRoomRow, ContributionsOverview,
    NewContributionEntry, PersonId, Source, SubtypeId, UpdateContributionEntry,
    UpsertContributionLimit,
};
pub use custom::{
    decode_base64, encode_base64, validate_custom_column_type, validate_custom_column_value,
    validate_register_name, AttachmentMetaRow, AttachmentPayload, CustomColumnDefRow,
    CustomColumnValueRow, NewAttachment, NewCustomColumnDef, SetCustomColumnValue,
    SetCustomColumnValueChecked, UpdateCustomColumnDef,
};
pub use identity::{
    CreditScoreRow, IdentityDocumentRow, NewCreditScore, NewIdentityDocument, UpdateCreditScore,
    UpdateIdentityDocument,
};
pub use import::{
    parse_obvious_credit_score, ImportBudgetPayload, ImportCardPayload, ImportCashPayload,
    ImportInvestmentPayload, ImportPinnedLinkPayload, ImportPlan, ImportPolicyPayload,
    ImportReport, ImportRetirementPayload, ImportRow, ImportRowPayload, ImportRowState,
    ImportSnapshotPayload, ImportTaxPaymentPayload, ImportUnmappedPayload,
    LoginConflictResolution, SnapshotUnallocatedReport,
};
pub use loyalty::{
    LinkedAccountSummary, LoyaltyActivityInput, LoyaltyActivityRow, LoyaltyBalanceEdit,
    LoyaltyProgramRow, LoyaltyTransferInput, NewLoyaltyProgram, UpdateLoyaltyProgram,
};
pub use money::{
    convert_minor, credit_utilization, format_minor_units, iso4217_currency_scale, minor_ratio,
    monthly_share, parse_minor_units, round_half_away, split_joint, try_format_minor_units,
    Cadence, MoneyError, MAX_CURRENCY_SCALE,
};
pub use passphrase::{passphrase_accepted, PassphraseReject, MIN_PASSPHRASE_CHARS};
pub use policies::{
    warranty_remaining_miles, NewPolicy, NewVehicle, PolicyBeneficiaryInput,
    PolicyBeneficiaryRecord, PolicyCashValueEdit, PolicyCoverageInput, PolicyCoverageRecord,
    PolicyRow, UpdatePolicy, UpdateVehicle, VehicleOdometerInput, VehicleOdometerRecord,
    VehicleRow, VehicleValueEdit, VehicleWarrantyInput, VehicleWarrantyRecord,
};
pub use property::{
    compute_equity, LoanDetailInput, LoanRow, NewProperty, PropertyFooter, PropertyRow,
    PropertyValueEdit, UpdateProperty,
};
pub use quotes::{
    expected_inflow_counts, is_investment_kind, CurrencyRecord, ExpectedInflowDetail,
    ExpectedInflowStatus, InvestmentRow, NewQuote, QuoteEntry, ReceivableDetail,
};
#[cfg(feature = "engine")]
pub use schema::{book_schema, migrations, proof_schema, KitSchema};
pub use schema::{
    filterable_columns, is_secret_column, ACCOUNT_KINDS, AUTOPAY_KINDS, BUCKET_NAMES,
    BUDGET_AMOUNT_KINDS, BUDGET_CADENCE_NAMES, BUDGET_DUE_RULE_KINDS, BUDGET_LINE_CATEGORIES,
    BUDGET_LINE_TAGS, BUDGET_LINK_KINDS, CADENCE_NAMES, CARD_KINDS, CASH_KINDS,
    CONTRIBUTION_SOURCES, CUSTOM_COLUMN_TYPES, EXPECTED_INFLOW_STATUSES, INVESTMENT_KINDS,
    LOAN_SUBTYPES,
    LOYALTY_ACTIVITY_KINDS, LOYALTY_PROGRAM_KINDS, OBSERVATION_SOURCES,
    PAYROLL_SPLIT_KINDS, PAY_BASIS_KINDS, PERSON_KINDS, PROOF_TABLE, PROPERTY_KINDS,
    REGISTER_NAMES, RETIREMENT_EDUCATION_KINDS, SCHEMA_VERSION, SEEDED_CREDIT_BUREAUS,
    SEEDED_DOCUMENT_TYPES, SEEDED_EDUCATION_SUBTYPES, SEEDED_POLICY_TYPES,
    SEEDED_RETIREMENT_SUBTYPES, SIGNUP_BONUS_STATUSES, SNAPSHOT_BUCKET_NAMES,
    SNAPSHOT_GAP_REASONS, SNAPSHOT_ORIGINS, TAX_ID_KINDS,
};
#[cfg(feature = "engine")]
pub use search::search_in_txn;
pub use search::SearchHit;
#[cfg(feature = "engine")]
pub use snapshot::{
    load_snapshot_in_txn, replace_snapshot_in_txn, save_imported_snapshot_in_txn,
};
pub use snapshot::{
    contributor_status, imported_unallocated, is_debt_kind, signed_bucket_contribution,
    snapshot_write_action, Bucket, ContributorInput, ContributorStatus, LiveNetWorth,
    SnapshotDetail, SnapshotGapRow, SnapshotOrigin, SnapshotQuoteRow, SnapshotWriteAction,
};
pub use staleness::{staleness, Staleness};
pub use tax::{
    allocate_unlinked, starter_us_tax_installments, tax_months_left, year_credit, Installment,
    NewPinnedLink, NewTaxInstallment, NewTaxPayment, NewTaxYear, PinnedLinkRow, TaxInstallmentRow,
    TaxPaymentRow, TaxYearRow, UpdatePinnedLink, UpdateTaxInstallment, UpdateTaxPayment,
};
#[cfg(feature = "engine")]
pub use time::today_in_time_zone;
pub use time::Date;

/// Maximum number of reversible edits retained per session (`SPEC.md` section 6).
pub const MAX_UNDO_HISTORY: usize = 50;

/// Edit operation submitted in [`SaveBalance`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum BalanceEdit {
    /// Appends a balance observation (`None` appends an unknown observation).
    Set { amount: Option<i64>, as_of: Date },
    /// Appends a balance observation marked as a correction of an existing observation on the
    /// same account (`SPEC.md` section 8).
    Correct {
        amount: Option<i64>,
        as_of: Date,
        correction_of: i64,
    },
    /// Stamps `last_checked` to the book's civil today without writing an observation.
    ConfirmUnchanged,
}

/// Command sent to save a balance observation or confirm an unchanged balance.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SaveBalance {
    pub account_id: i64,
    pub expected_version: i64,
    pub idempotency_key: Uuid,
    pub edit: BalanceEdit,
}

/// Stored observation returned when a balance save applies or replays.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Observation {
    pub id: i64,
    pub account_id: i64,
    pub amount: Option<i64>,
    pub as_of: Date,
    pub recorded_at: i64,
    pub version: i64,
    #[serde(default)]
    pub correction_of: Option<i64>,
}

/// Result of [`Book::save_balance`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum SaveOutcome {
    Applied(Observation),
    Confirmed,
    Replay(Observation),
    Conflict { current_version: i64 },
}

/// Sort direction for register queries.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SortDirection {
    #[default]
    Asc,
    Desc,
}

/// Filter and sort options for register footers and views.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct RegisterFilter {
    pub person_id: Option<i64>,
    pub include_closed: bool,
    pub include_entities: Option<bool>,
    pub kinds: Option<Vec<String>>,
    pub bucket: Option<Bucket>,
    pub as_of: Option<Date>,
    pub filter_field: Option<String>,
    pub filter_value: Option<String>,
    pub sort_by: Option<String>,
    #[serde(default)]
    pub sort_dir: SortDirection,
}

impl RegisterFilter {
    /// Returns the non-secret filterable/sortable column names for `register`.
    ///
    /// Sourced from [`schema::filterable_columns`], omitting every `encrypted` column and
    /// `secret_note`.
    pub fn field_names(register: &str) -> &'static [&'static str] {
        filterable_columns(register)
    }

    /// Returns `(register, field_names)` pairs for every product register.
    pub fn all_field_names() -> Vec<(&'static str, &'static [&'static str])> {
        REGISTER_NAMES
            .iter()
            .copied()
            .map(|reg| (reg, filterable_columns(reg)))
            .collect()
    }

    /// Validates that `field` is an allowed non-secret filter/sort column on `register`.
    pub fn validate_field(register: &str, field: &str) -> Result<(), BookError> {
        if is_secret_column(register, field) {
            return Err(BookError::SecretFieldNotFilterable);
        }
        let is_derived_display =
            register == "account" && matches!(field, "balance" | "staleness" | "utilization");
        if !is_derived_display && !Self::field_names(register).contains(&field) {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        Ok(())
    }

    /// Validates any `filter_field` and `sort_by` fields configured on this filter.
    pub fn validate(&self, register: &str) -> Result<(), BookError> {
        if let Some(ref field) = self.filter_field {
            Self::validate_field(register, field)?;
        }
        if let Some(ref field) = self.sort_by {
            Self::validate_field(register, field)?;
        }
        Ok(())
    }
}

/// Totals footer for a register view (`SPEC.md` sections 6 and 8).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Footer {
    /// Sum of converted balances of visible rows (full balance once per joint account).
    pub visible_total_minor: i64,
    /// Attributed share for `RegisterFilter::person_id` when active (`split_joint`, leftover to primary).
    pub person_share_minor: Option<i64>,
    /// Unfiltered household total across eligible accounts (joint accounts counted once).
    pub household_total_minor: i64,
    /// Count of visible rows excluded due to unknown balance or missing quote.
    pub visible_excluded_count: usize,
    /// Count of unfiltered household rows excluded due to unknown balance or missing quote.
    pub household_excluded_count: usize,
    /// Credit card footer totals for visible open cards.
    pub credit_limit_total_minor: i64,
    pub pending_total_minor: i64,
    pub annual_fee_total_minor: i64,
    /// Reporting-currency balance sum for visible open credit cards with a positive credit limit
    /// (exact utilization numerator paired with `credit_limit_total_minor`).
    #[serde(default)]
    pub open_card_balance_total_minor: i64,
}

/// Non-secret owner display summary attached to an [`AccountRow`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OwnerSummary {
    pub person_id: i64,
    pub preferred_name: String,
    pub color: Option<String>,
    pub position: i64,
    pub share_weight: i64,
}

/// Non-secret person record returned by [`Book::list_people`](crate::Book::list_people) and
/// [`Book::create_person`](crate::Book::create_person).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PersonRecord {
    pub id: i64,
    pub legal_name: String,
    pub preferred_name: String,
    pub kind: String,
    pub color: Option<String>,
    pub relationship: Option<String>,
    pub archived: bool,
}

/// Input for creating a person row in a book.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewPerson {
    pub legal_name: String,
    pub preferred_name: String,
    pub kind: String,
    pub color: Option<String>,
    pub relationship: Option<String>,
}

/// Input for creating an account or card row in a book.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewAccount {
    pub name: String,
    pub kind: String,
    pub subtype: Option<String>,
    pub primary_owner_id: i64,
    pub additional_owner_ids: Vec<i64>,
    pub currency: String,
    pub bucket: Option<Bucket>,
    pub credit_limit: Option<i64>,
    pub annual_fee: Option<i64>,
    pub due_day: Option<i64>,
    pub statement_close_day: Option<i64>,
    pub login_url: Option<String>,
    pub login_username: Option<String>,
    pub notes: Option<String>,
    pub secret_note: Option<String>,
    pub last4: Option<String>,
    pub business: Option<bool>,
}

/// Book-level settings read from `book_settings`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BookSettingsSummary {
    pub reporting_currency: String,
    pub reporting_scale: u32,
    pub time_zone: String,
    pub fresh_days: i64,
    pub aging_days: i64,
    pub idle_minutes: i64,
    pub include_entities: bool,
}

/// Account row summary returned by `list_accounts`, `needs_review`, and `undo_last`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccountRow {
    pub id: i64,
    pub name: String,
    pub kind: String,
    pub subtype: Option<String>,
    pub currency: String,
    pub currency_scale: u32,
    pub bucket: Bucket,
    pub business: bool,
    pub counts_toward_net_worth: bool,
    pub opened_on: Option<Date>,
    pub closed_on: Option<Date>,
    pub last_checked: Option<Date>,
    pub balance_minor: Option<i64>,
    pub converted_balance_minor: Option<i64>,
    pub staleness: Staleness,
    pub version: i64,
    pub last4: Option<String>,
    pub credit_limit: Option<i64>,
    pub pending_amount: Option<i64>,
    pub annual_fee: Option<i64>,
    pub due_day: Option<i64>,
    pub statement_close_day: Option<i64>,
    pub login_id: Option<i64>,
    pub login_username: Option<String>,
    pub login_url: Option<String>,
    pub notes: Option<String>,
    pub has_secret_note: bool,
    pub has_login_password: bool,
    pub owner_ids: Vec<i64>,
    pub owners: Vec<OwnerSummary>,
    pub is_joint: bool,
}

impl AccountRow {
    /// Credit-card utilization (`balance / credit_limit`), or `None` when limit is absent or zero.
    pub fn utilization(&self) -> Option<f64> {
        credit_utilization(self.balance_minor, self.credit_limit)
    }
}

/// One reversible edit recorded by a [`Session`].
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionEdit {
    pub account_id: i64,
    pub previous_version: i64,
    pub written_version: i64,
    pub previous_last_checked: Option<Date>,
    pub inserted_observation_id: Option<i64>,
    pub edit_as_of: Option<Date>,
    #[serde(default)]
    pub previous_notes: Option<Option<String>>,
    #[serde(default)]
    pub previous_secret_note: Option<Option<String>>,
}

impl fmt::Debug for SessionEdit {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let redacted_secret = match &self.previous_secret_note {
            None => "None",
            Some(None) => "Some(None)",
            Some(Some(_)) => "Some(Some(\"[REDACTED]\"))",
        };
        f.debug_struct("SessionEdit")
            .field("account_id", &self.account_id)
            .field("previous_version", &self.previous_version)
            .field("written_version", &self.written_version)
            .field("previous_last_checked", &self.previous_last_checked)
            .field("inserted_observation_id", &self.inserted_observation_id)
            .field("edit_as_of", &self.edit_as_of)
            .field("previous_notes", &self.previous_notes)
            .field("previous_secret_note", &redacted_secret)
            .finish()
    }
}

#[cfg_attr(not(feature = "engine"), allow(dead_code))]
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CustomColumnSessionEdit {
    pub account_id: i64,
    pub previous_version: i64,
    pub written_version: i64,
    pub column_def_id: i64,
    pub previous_value: Option<String>,
}

#[cfg_attr(not(feature = "engine"), allow(dead_code))]
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum SessionEntry {
    Account(SessionEdit),
    CustomColumn(CustomColumnSessionEdit),
}

#[cfg(feature = "engine")]
impl SessionEntry {
    pub(crate) fn account_id(&self) -> i64 {
        match self {
            SessionEntry::Account(e) => e.account_id,
            SessionEntry::CustomColumn(e) => e.account_id,
        }
    }

    pub(crate) fn previous_version(&self) -> i64 {
        match self {
            SessionEntry::Account(e) => e.previous_version,
            SessionEntry::CustomColumn(e) => e.previous_version,
        }
    }

    pub(crate) fn written_version(&self) -> i64 {
        match self {
            SessionEntry::Account(e) => e.written_version,
            SessionEntry::CustomColumn(e) => e.written_version,
        }
    }

    pub(crate) fn set_written_version(&mut self, version: i64) {
        match self {
            SessionEntry::Account(e) => e.written_version = version,
            SessionEntry::CustomColumn(e) => e.written_version = version,
        }
    }
}

/// Per-session bounded undo history (keeps up to [`MAX_UNDO_HISTORY`] edits).
#[derive(Default)]
pub struct Session {
    edits: Mutex<VecDeque<SessionEntry>>,
}

impl fmt::Debug for Session {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self.edits.lock() {
            Ok(guard) => f
                .debug_struct("Session")
                .field("len", &guard.len())
                .field("edits", &*guard)
                .finish(),
            Err(_) => f
                .debug_struct("Session")
                .field("edits", &"<poisoned>")
                .finish(),
        }
    }
}

impl Session {
    pub fn new() -> Self {
        Self {
            edits: Mutex::new(VecDeque::with_capacity(MAX_UNDO_HISTORY)),
        }
    }

    /// Records a committed session edit, dropping the oldest edit once capacity exceeds 50.
    pub fn note_edit(&self, edit: SessionEdit) {
        let mut guard = self.edits.lock().expect("session lock poisoned");
        if guard.len() >= MAX_UNDO_HISTORY {
            guard.pop_front();
        }
        guard.push_back(SessionEntry::Account(edit));
    }

    #[cfg(feature = "engine")]
    pub(crate) fn note_custom_column_edit(&self, edit: CustomColumnSessionEdit) {
        let mut guard = self.edits.lock().expect("session lock poisoned");
        if guard.len() >= MAX_UNDO_HISTORY {
            guard.pop_front();
        }
        guard.push_back(SessionEntry::CustomColumn(edit));
    }

    /// Peeks at the most recent account session edit, if the latest entry is an account edit.
    pub fn peek_last(&self) -> Option<SessionEdit> {
        let guard = self.edits.lock().expect("session lock poisoned");
        match guard.back() {
            Some(SessionEntry::Account(edit)) => Some(edit.clone()),
            _ => None,
        }
    }

    /// Pops the most recent session edit, if any.
    pub fn pop_last(&self) -> Option<SessionEdit> {
        let mut guard = self.edits.lock().expect("session lock poisoned");
        match guard.back() {
            Some(SessionEntry::Account(_)) => match guard.pop_back() {
                Some(SessionEntry::Account(edit)) => Some(edit),
                _ => None,
            },
            _ => None,
        }
    }

    #[cfg(feature = "engine")]
    pub(crate) fn peek_last_entry(&self) -> Option<SessionEntry> {
        let guard = self.edits.lock().expect("session lock poisoned");
        guard.back().cloned()
    }

    #[cfg(feature = "engine")]
    pub(crate) fn pop_last_entry(&self) -> Option<SessionEntry> {
        let mut guard = self.edits.lock().expect("session lock poisoned");
        guard.pop_back()
    }

    /// Pops the committed undone entry and updates the most recent earlier entry for `account_id`
    /// whose `written_version` matched `undone_previous_version` so consecutive undos continue to
    /// match the monotonically incremented account version.
    #[cfg(feature = "engine")]
    pub(crate) fn commit_pop_and_rechain(
        &self,
        account_id: i64,
        undone_previous_version: i64,
        new_version: i64,
    ) {
        let mut guard = self.edits.lock().expect("session lock poisoned");
        guard.pop_back();
        for entry in guard.iter_mut().rev() {
            if entry.account_id() == account_id
                && entry.written_version() == undone_previous_version
            {
                entry.set_written_version(new_version);
                break;
            }
        }
    }

    /// Returns the `previous_version` of the most recent recorded edit in this session, if any.
    #[cfg(feature = "engine")]
    pub fn peek_last_previous_version(&self) -> Option<i64> {
        let guard = self.edits.lock().expect("session lock poisoned");
        guard.back().map(SessionEntry::previous_version)
    }

    /// Updates matching entries for `account_id` whose `written_version` equals
    /// `old_written_version` so standalone per-edit sessions remain valid after a later edit is
    /// undone with a monotonic version bump.
    #[cfg(feature = "engine")]
    pub fn rechain_account_version(
        &self,
        account_id: i64,
        old_written_version: i64,
        new_written_version: i64,
    ) {
        let mut guard = self.edits.lock().expect("session lock poisoned");
        for entry in guard.iter_mut().rev() {
            if entry.account_id() == account_id && entry.written_version() == old_written_version {
                entry.set_written_version(new_written_version);
                break;
            }
        }
    }

    pub fn len(&self) -> usize {
        let guard = self.edits.lock().expect("session lock poisoned");
        guard.len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

/// Result of [`Book::undo_last`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum UndoOutcome {
    Undone(AccountRow),
    Empty,
    VersionMismatch { current_row: AccountRow },
}

/// Category of relational or domain constraint violation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ConstraintKind {
    Validation,
    Duplicate,
    ForeignKey,
    Restrict,
}

/// Structured errors for book lifecycle and operations.
///
/// User-facing error conditions are represented as typed variants so frontends can map each
/// variant to localized strings without parsing English prose from `Other`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum BookError {
    Passphrase(PassphraseReject),
    LossNotAcknowledged,
    WrongPassphrase,
    Locked,
    BookBusy,
    Conflict,
    PersonInUse,
    SecretFieldNotFilterable,
    InvalidConstraint(ConstraintKind),
    Migration(String),
    Money(MoneyError),
    ImportBlockedUnclassified,
    ImportBlockedConflict,
    ImportAlreadyPopulated,
    ImportParse(String),
    Other(String),
}

impl fmt::Display for BookError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            BookError::Passphrase(err) => write!(f, "{err}"),
            BookError::LossNotAcknowledged => {
                write!(f, "passphrase loss acknowledgement is required")
            }
            BookError::WrongPassphrase => write!(f, "passphrase rejected"),
            BookError::Locked => write!(f, "book is locked"),
            BookError::BookBusy => write!(f, "book is already open by another session"),
            BookError::Conflict => write!(f, "concurrent update conflict"),
            BookError::PersonInUse => write!(f, "person is referenced by existing records"),
            BookError::SecretFieldNotFilterable => {
                write!(f, "secret column cannot be filtered or sorted")
            }
            BookError::InvalidConstraint(kind) => write!(f, "constraint violation: {kind:?}"),
            BookError::Migration(detail) => write!(f, "migration error: {detail}"),
            BookError::Money(err) => write!(f, "{err}"),
            BookError::ImportBlockedUnclassified => {
                write!(f, "import blocked: unclassified rows must be assigned or dropped")
            }
            BookError::ImportBlockedConflict => {
                write!(f, "import blocked: login secret conflicts must be resolved")
            }
            BookError::ImportAlreadyPopulated => {
                write!(f, "import refused: book already contains committed data")
            }
            BookError::ImportParse(detail) => write!(f, "import parse error: {detail}"),
            BookError::Other(detail) => write!(f, "{detail}"),
        }
    }
}

impl Error for BookError {}

impl From<PassphraseReject> for BookError {
    fn from(value: PassphraseReject) -> Self {
        BookError::Passphrase(value)
    }
}

impl From<MoneyError> for BookError {
    fn from(value: MoneyError) -> Self {
        BookError::Money(value)
    }
}
