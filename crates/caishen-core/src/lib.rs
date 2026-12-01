use std::collections::VecDeque;
use std::error::Error;
use std::fmt;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
pub use uuid::Uuid;

pub mod accounts;
pub mod agenda;
pub mod audit;
pub mod backup;
#[cfg(feature = "engine")]
pub mod book;
pub mod budget;
pub mod composite;
pub mod contributions;
pub mod custom;
pub mod education;
pub mod identity;
pub mod import;
pub mod logins;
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
pub mod signup_bonuses;
pub mod snapshot;
pub mod staleness;
pub mod tax;
pub mod time;

pub use accounts::{
    account_contribution_room, default_retirement_education_bucket, is_card_kind, is_cash_kind,
    is_retirement_or_education_kind, signup_bonus_highlight, AccountSubtypeRecord,
    BeneficiaryInput, BeneficiaryRecord, BenefitsRecord, CardAuthorizedUserRecord, CardExtrasInput,
    CardPriorProductInput, CardPriorProductRecord, CardRewardRuleInput, CardRewardRuleRecord,
    CardRow, CashAccountRow, CashExtrasInput, NewBenefitsRecord, PatchCardExtras, PatchCashExtras,
    PatchRetirementEducationDetail, RetirementEducationDetailInput,
    RetirementEducationDetailRecord, RetirementEducationRow, UpdateBenefitsRecord,
    SIGNUP_BONUS_HIGHLIGHT_DAYS,
};
pub use agenda::{
    next_annual_fee_anniversary, AgendaItem, AgendaKind, AgendaSettings, AgendaView,
    UpdateAgendaSettings,
};
pub use audit::{
    effective_audit_limit, sanitize_audit_summary, validate_audit_action, AuditLogEntry,
    AuditLogFilter, NewAuditEvent, DEFAULT_AUDIT_LOG_LIMIT, MAX_AUDIT_LOG_LIMIT,
    MAX_AUDIT_SUMMARY_CHARS,
};
#[cfg(feature = "engine")]
pub use backup::{list_backups, rekey_book, verify_backup};
pub use backup::{
    about_info, escape_csv_field, license_text, AboutInfo, BackupEntry, BackupGate, BackupGuard,
    BackupReport, BackupVerificationReport, BookHealthReport, CompactionGuard, RekeyReport,
    WriteGuard, ABOUT_LICENSE, ABOUT_ORIGIN, ABOUT_PRODUCT_NAME, ABOUT_PRONUNCIATION,
    ABOUT_TECHNICAL_ID, LICENSE_TEXT, MCP_PROMPT_COUNT, MCP_PROTOCOL_VERSION, MCP_REMOTE_PATH,
    MCP_RESOURCE_COUNT, MCP_RESOURCE_TEMPLATE_COUNT, MCP_SUPPORTED_PROTOCOL_VERSIONS,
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
pub use composite::{
    BatchBalanceItem, BatchBalanceItemOutcome, BatchBalanceResult, BudgetSourceDrift,
    ContributionRoomBrief, ExpiringItem, HouseholdBriefing, MissingFxQuote,
    MonthlyReconciliationReport, OnboardAccountInput, OnboardHouseholdRequest,
    OnboardHouseholdResult, OnboardLoyaltyInput, OnboardPersonInput, OnboardPropertyInput,
    OnboardVehicleInput, StaleAccountSummary,
};
pub use contributions::{
    contribution_source_as_str, contribution_source_from_str, employee_room,
    starter_us_retirement_limit_minor, Contribution, ContributionAccountSummary,
    ContributionEntryRow, ContributionLimitRow, ContributionRoomRow, ContributionsOverview,
    NewContributionEntry, PersonId, Source, SubtypeId, UpdateContributionEntry,
    UpsertContributionLimit,
};
pub use custom::{
    decode_base64, encode_base64, validate_attachment_filename, validate_http_url, validate_custom_column_type, validate_custom_column_value,
    validate_register_name, AttachmentMetaRow, AttachmentPayload, CustomColumnDefRow,
    CustomColumnValueRow, NewAttachment, NewCustomColumnDef, SetCustomColumnValue,
    SetCustomColumnValueChecked, UpdateCustomColumnDef,
};
pub use education::{
    EducationCourseRow, EducationFundingCurrencyTotals, EducationFundingRow, EducationOverview,
    EducationPersonSummary, EducationProfileRow, NewEducationCourse, NewEducationFunding,
    NewEducationProfile, UpdateEducationCourse, UpdateEducationFunding, UpdateEducationProfile,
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
pub use logins::{
    InstitutionRecord, LoginRecord, LoginSecretRecord, UpsertInstitution, UpsertLogin,
    UpsertLoginSecret,
};
pub use loyalty::{
    LinkedAccountSummary, LoyaltyActivityInput, LoyaltyActivityRow, LoyaltyBalanceEdit,
    LoyaltyObservationRecord, LoyaltyProgramRow, LoyaltyTransferInput, NewLoyaltyProgram,
    UpdateLoyaltyProgram,
};
pub use money::{
    convert_minor, credit_utilization, format_minor_units, iso4217_currency_scale, minor_ratio,
    monthly_share, parse_minor_units, parse_user_money_input, round_half_away, split_joint,
    try_format_minor_units, Cadence, MoneyError, MAX_CURRENCY_SCALE,
};
pub use passphrase::{passphrase_accepted, PassphraseReject, MIN_PASSPHRASE_CHARS};
pub use policies::{
    warranty_remaining_miles, NewPolicy, NewVehicle, PolicyBeneficiaryInput,
    PolicyBeneficiaryRecord, PolicyCashValueEdit, PolicyCashValueRecord, PolicyCoverageInput,
    PolicyCoverageRecord, PolicyRow, UpdatePolicy, UpdateVehicle, VehicleOdometerInput,
    VehicleOdometerRecord, VehicleRow, VehicleValueEdit, VehicleValueRecord, VehicleWarrantyInput,
    VehicleWarrantyRecord,
};
pub use property::{
    compute_equity, LoanDetailInput, LoanRow, NewProperty, PatchLoanDetail, PropertyFooter,
    PropertyRow, PropertyValueEdit, PropertyValueRecord, UpdateProperty,
};
pub use quotes::{
    expected_inflow_counts, is_investment_kind, CurrencyRecord, ExpectedInflowDetail,
    ExpectedInflowStatus, InvestmentRow, NewQuote, QuoteEntry, ReceivableDetail,
};
#[cfg(feature = "engine")]
pub use schema::{book_schema, migrations, proof_schema, KitSchema};
pub use schema::{
    filterable_columns, is_secret_column, ACCOUNT_KINDS, AUDIT_ACTIONS, AUTOPAY_KINDS,
    BUCKET_NAMES, BUDGET_AMOUNT_KINDS, BUDGET_CADENCE_NAMES, BUDGET_DUE_RULE_KINDS,
    BUDGET_LINE_CATEGORIES, BUDGET_LINE_TAGS, BUDGET_LINK_KINDS, CADENCE_NAMES, CARD_KINDS,
    CASH_KINDS, CONTRIBUTION_SOURCES, CUSTOM_COLUMN_TYPES, EDUCATION_COURSE_STATUSES,
    EDUCATION_FUNDING_KINDS, EXPECTED_INFLOW_STATUSES, INVESTMENT_KINDS, LOAN_SUBTYPES,
    LOYALTY_ACTIVITY_KINDS, LOYALTY_PROGRAM_KINDS, OBSERVATION_SOURCES, PAYROLL_SPLIT_KINDS,
    PAY_BASIS_KINDS, PERSON_KINDS, PROOF_TABLE, PROPERTY_KINDS, REGISTER_NAMES,
    RETIREMENT_EDUCATION_KINDS, SCHEMA_VERSION, SEEDED_CREDIT_BUREAUS, SEEDED_DOCUMENT_TYPES,
    SEEDED_EDUCATION_SUBTYPES, SEEDED_POLICY_TYPES, SEEDED_RETIREMENT_SUBTYPES,
    SIGNUP_BONUS_OFFER_STATUSES, SIGNUP_BONUS_REQUIREMENT_KINDS, SIGNUP_BONUS_REWARD_KINDS,
    SIGNUP_BONUS_STATUSES, SNAPSHOT_BUCKET_NAMES, SNAPSHOT_GAP_REASONS, SNAPSHOT_ORIGINS,
    TAX_ID_KINDS,
};
#[cfg(feature = "engine")]
pub use search::search_in_txn;
pub use search::SearchHit;
pub use signup_bonuses::{
    effective_bonus_deadline, effective_requirement_deadline, is_requirement_satisfied,
    requirement_progress_bps, NewSignupBonus, NewSignupBonusRequirement,
    RequirementProgressMetrics, SignupBonusRequirementProgress, SignupBonusRequirementView,
    SignupBonusView, UpdateSignupBonus, UpsertSignupBonusRequirement,
};
#[cfg(feature = "engine")]
pub use snapshot::{
    load_snapshot_in_txn, replace_snapshot_in_txn, save_imported_snapshot_in_txn,
};
pub use snapshot::{
    contributor_status, imported_unallocated, is_debt_kind, signed_bucket_contribution,
    snapshot_write_action, Bucket, ContributorInput, ContributorStatus, LiveNetWorth,
    SnapshotDetail, SnapshotGapRow, SnapshotOrigin, SnapshotQuoteRow, SnapshotWriteAction,
};
pub use staleness::{needs_review_for_account, staleness, Staleness};
pub use tax::{
    allocate_unlinked, starter_us_tax_installments, tax_months_left, year_credit, Installment,
    NewPinnedLink, NewTaxInstallment, NewTaxPayment, NewTaxYear, PinnedLinkRow, TaxInstallmentRow,
    TaxPaymentRow, TaxYearRow, UpdatePinnedLink, UpdateTaxInstallment, UpdateTaxPayment,
    UpdateTaxYear,
};
#[cfg(feature = "engine")]
pub use time::today_in_time_zone;
pub use time::Date;

/// Maximum number of reversible edits retained per session (`SPEC.md` section 6).
pub const MAX_UNDO_HISTORY: usize = 50;

/// Tri-state partial-patch field distinguishing omitted (`Keep`), explicit `null` (`Clear`),
/// and a supplied value (`Set(T)`), following RFC 7396 JSON Merge Patch semantics.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub enum Patch<T> {
    #[default]
    Keep,
    Clear,
    Set(T),
}

impl<T> Patch<T> {
    pub fn is_keep(&self) -> bool {
        matches!(self, Patch::Keep)
    }

    pub fn from_opt(value: Option<T>) -> Self {
        match value {
            Some(v) => Patch::Set(v),
            None => Patch::Clear,
        }
    }
}

impl<T: Serialize> Serialize for Patch<T> {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Patch::Keep | Patch::Clear => serializer.serialize_none(),
            Patch::Set(v) => serializer.serialize_some(v),
        }
    }
}

impl<'de, T: Deserialize<'de>> Deserialize<'de> for Patch<T> {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        match Option::<T>::deserialize(deserializer)? {
            Some(v) => Ok(Patch::Set(v)),
            None => Ok(Patch::Clear),
        }
    }
}

/// Match operator for filtering a custom column cell value in [`RegisterFilter`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", content = "value", rename_all = "snake_case")]
pub enum CustomColumnMatch {
    /// Case-insensitive substring match against `value_text`.
    Contains(String),
    /// Case-insensitive exact match against `value_text`.
    Exact(String),
    /// Boolean equality match (`"true"` / `"false"`).
    Bool(bool),
    /// Numeric (`i64`) equality match (for `"money"` or integer text cells).
    Number(i64),
    /// Inclusive numeric range match (`min..=max`, either bound optional).
    NumberRange { min: Option<i64>, max: Option<i64> },
}

/// Filter predicate targeting one custom column definition (`custom_column_def.id`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CustomColumnFilter {
    pub def_id: i64,
    pub matcher: CustomColumnMatch,
}

/// Typed sort target for [`RegisterFilter`], supporting built-in columns and custom columns.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "field", rename_all = "snake_case")]
pub enum SortField {
    Column(String),
    CustomColumn(i64),
}

/// Stored historical balance observation returned by [`Book::list_balance_observations`](crate::Book::list_balance_observations).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BalanceObservationRecord {
    pub id: i64,
    pub account_id: i64,
    pub amount_minor: Option<i64>,
    pub currency_code: String,
    pub as_of: Date,
    pub recorded_at: i64,
    pub source: String,
    pub correction_of: Option<i64>,
}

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

fn deserialize_bool_default_false<'de, D>(deserializer: D) -> Result<bool, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(Option::<bool>::deserialize(deserializer)?.unwrap_or(false))
}

/// Filter and sort options for register footers and views.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct RegisterFilter {
    #[serde(default)]
    pub person_id: Option<i64>,
    #[serde(default, deserialize_with = "deserialize_bool_default_false")]
    pub include_closed: bool,
    #[serde(default)]
    pub include_entities: Option<bool>,
    #[serde(default)]
    pub kinds: Option<Vec<String>>,
    #[serde(default)]
    pub bucket: Option<Bucket>,
    #[serde(default)]
    pub as_of: Option<Date>,
    #[serde(default)]
    pub filter_field: Option<String>,
    #[serde(default)]
    pub filter_value: Option<String>,
    #[serde(default)]
    pub sort_by: Option<String>,
    #[serde(default)]
    pub sort_dir: SortDirection,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub custom_column_filters: Vec<CustomColumnFilter>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sort_field: Option<SortField>,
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

    /// Validates any `filter_field`, `sort_by`, `sort_field`, and `custom_column_filters`
    /// configured on this filter.
    pub fn validate(&self, register: &str) -> Result<(), BookError> {
        if let Some(ref field) = self.filter_field {
            Self::validate_field(register, field)?;
        }
        if let Some(ref field) = self.sort_by {
            Self::validate_field(register, field)?;
        }
        if let Some(ref sf) = self.sort_field {
            match sf {
                SortField::Column(col) => Self::validate_field(register, col)?,
                SortField::CustomColumn(def_id) => {
                    if *def_id <= 0 {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                }
            }
        }
        for cf in &self.custom_column_filters {
            if cf.def_id <= 0 {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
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

/// Full redacted person detail returned by [`Book::get_person`](crate::Book::get_person),
/// [`Book::update_person`](crate::Book::update_person), and archive/unarchive methods.
///
/// Security invariant: NEVER exposes plaintext `dob` or `tax_id`. Use
/// [`Book::reveal_secret`](crate::Book::reveal_secret) with `("person", id, "dob" | "tax_id")`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PersonDetail {
    pub id: i64,
    pub legal_name: String,
    pub preferred_name: String,
    pub kind: String,
    pub color: Option<String>,
    pub relationship: Option<String>,
    pub has_dob: bool,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub address: Option<String>,
    pub has_tax_id: bool,
    pub tax_id_kind: Option<String>,
    pub archived: bool,
}

/// Partial-patch input for updating any of the 12 mutable columns of a `person` row.
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdatePerson {
    #[serde(default)]
    pub legal_name: Option<String>,
    #[serde(default)]
    pub preferred_name: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub color: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub relationship: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub dob: Patch<Date>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub phone: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub email: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub address: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub tax_id: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub tax_id_kind: Patch<String>,
    #[serde(default)]
    pub archived: Option<bool>,
}

impl fmt::Debug for UpdatePerson {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let redact_dob = match &self.dob {
            Patch::Keep => "Keep",
            Patch::Clear => "Clear",
            Patch::Set(_) => "Set(\"[REDACTED]\")",
        };
        let redact_tax = match &self.tax_id {
            Patch::Keep => "Keep",
            Patch::Clear => "Clear",
            Patch::Set(_) => "Set(\"[REDACTED]\")",
        };
        f.debug_struct("UpdatePerson")
            .field("legal_name", &self.legal_name)
            .field("preferred_name", &self.preferred_name)
            .field("kind", &self.kind)
            .field("color", &self.color)
            .field("relationship", &self.relationship)
            .field("dob", &redact_dob)
            .field("phone", &self.phone)
            .field("email", &self.email)
            .field("address", &self.address)
            .field("tax_id", &redact_tax)
            .field("tax_id_kind", &self.tax_id_kind)
            .field("archived", &self.archived)
            .finish()
    }
}

fn default_share_weight() -> i64 {
    1
}

/// Ordered account owner specification with positive ownership share weight.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccountOwnerInput {
    pub person_id: i64,
    #[serde(default = "default_share_weight")]
    pub share_weight: i64,
}

/// Partial-patch input for updating any non-secret column and/or owners on an `account` row
/// with optimistic concurrency (`expected_version`).
///
/// Use [`Book::set_account_secret_note`](crate::Book::set_account_secret_note) to set, update, or
/// clear `account.secret_note`.
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateAccount {
    pub expected_version: i64,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub subtype: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub institution_id: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub login_id: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub login_url: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub login_username: Patch<String>,
    #[serde(default)]
    pub currency: Option<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub opened_on: Patch<Date>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub closed_on: Patch<Date>,
    #[serde(default)]
    pub counts_toward_net_worth: Option<bool>,
    #[serde(default)]
    pub bucket: Option<Bucket>,
    #[serde(default)]
    pub business: Option<bool>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub notes: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub last4: Patch<String>,
    /// Full encrypted number for investment accounts.
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub account_number: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub due_day: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub statement_close_day: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub credit_limit: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub pending_amount: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub annual_fee: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub autopay_kind: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub pay_from_account_id: Patch<i64>,
    /// Optional full replacement list of owners (position 0 is primary owner; weights must be > 0).
    #[serde(default)]
    pub owners: Option<Vec<AccountOwnerInput>>,
}

impl fmt::Debug for UpdateAccount {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("UpdateAccount")
            .field("expected_version", &self.expected_version)
            .finish_non_exhaustive()
    }
}

/// Partial update input for `book_settings` (`SPEC.md` sections 6 & 19).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateBookSettings {
    #[serde(default)]
    pub reporting_currency: Option<String>,
    #[serde(default)]
    pub time_zone: Option<String>,
    #[serde(default)]
    pub fresh_days: Option<i64>,
    #[serde(default)]
    pub aging_days: Option<i64>,
    /// Idle auto-lock timeout in minutes (`0` disables idle auto-lock; otherwise `1..=1440`).
    #[serde(default)]
    pub idle_minutes: Option<i64>,
    #[serde(default)]
    pub include_entities: Option<bool>,
    /// Ordered section markers (`group-*`) and page IDs. Empty restores the default layout.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sidebar_layout: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub person_order: Option<Vec<i64>>,
}

/// Input for creating an account or card row in a book.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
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

impl fmt::Debug for NewAccount {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("NewAccount")
            .field("name", &self.name)
            .field("kind", &self.kind)
            .field("subtype", &self.subtype)
            .field("primary_owner_id", &self.primary_owner_id)
            .field("additional_owner_ids", &self.additional_owner_ids)
            .field("currency", &self.currency)
            .field("bucket", &self.bucket)
            .field("credit_limit", &self.credit_limit)
            .field("annual_fee", &self.annual_fee)
            .field("due_day", &self.due_day)
            .field("statement_close_day", &self.statement_close_day)
            .field("login_url", &self.login_url)
            .field("login_username", &self.login_username)
            .field("notes", &self.notes)
            .field("secret_note", &self.secret_note.as_ref().map(|_| "[REDACTED]"))
            .field("last4", &self.last4)
            .field("business", &self.business)
            .finish()
    }
}

/// Book-level settings read from `book_settings`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BookSettingsSummary {
    pub reporting_currency: String,
    pub reporting_scale: u32,
    pub time_zone: String,
    pub fresh_days: i64,
    pub aging_days: i64,
    /// Idle auto-lock timeout in minutes (`0` disables idle auto-lock; otherwise `1..=1440`).
    pub idle_minutes: i64,
    pub include_entities: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sidebar_layout: Vec<String>,
}

/// Lightweight sidebar navigation counts matching each screen's default view.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct NavCounts {
    pub review_count: usize,
    pub net_worth_count: usize,
    pub register_count: usize,
    pub credit_cards_count: usize,
    pub bank_accounts_count: usize,
    pub investments_count: usize,
    pub retirement_count: usize,
    pub education_count: usize,
    pub benefits_count: usize,
    pub assets_property_count: usize,
    pub insurance_count: usize,
    pub budget_count: usize,
    pub contributions_count: usize,
    pub tax_count: usize,
    pub loyalty_count: usize,
    pub identity_count: usize,
    pub agenda_count: usize,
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
        f.debug_struct("SessionEdit")
            .field("account_id", &self.account_id)
            .field("previous_version", &self.previous_version)
            .field("written_version", &self.written_version)
            .field("previous_last_checked", &self.previous_last_checked)
            .field("inserted_observation_id", &self.inserted_observation_id)
            .field("edit_as_of", &self.edit_as_of)
            .field("previous_notes", &self.previous_notes)
            .field(
                "previous_secret_note",
                &self
                    .previous_secret_note
                    .as_ref()
                    .map(|inner| inner.as_ref().map(|_| "[REDACTED]")),
            )
            .finish()
    }
}

impl Drop for SessionEdit {
    fn drop(&mut self) {
        if let Some(Some(ref mut s)) = self.previous_secret_note {
            use zeroize::Zeroize;
            s.zeroize();
        }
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

    /// Drops every recorded edit. [`SessionEdit`]'s `Drop` zeroizes secret note bytes.
    pub fn clear(&self) {
        let mut guard = self.edits.lock().expect("session lock poisoned");
        guard.clear();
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
