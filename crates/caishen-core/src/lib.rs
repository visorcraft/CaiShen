use std::collections::VecDeque;
use std::error::Error;
use std::fmt;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
pub use uuid::Uuid;

#[cfg(feature = "engine")]
pub mod book;
pub mod budget;
pub mod contributions;
pub mod money;
pub mod passphrase;
pub mod schema;
pub mod search;
pub mod snapshot;
pub mod staleness;
pub mod tax;
pub mod time;

#[cfg(feature = "engine")]
pub use book::{apply_balance_edit_in_txn, insert_observation_in_txn, AppliedBalanceEdit, Book};
pub use budget::{employment_counts, prepaid_skips_month};
pub use contributions::{employee_room, Contribution, PersonId, Source, SubtypeId};
pub use money::{
    convert_minor, credit_utilization, minor_ratio, monthly_share, round_half_away, split_joint,
    Cadence, MoneyError,
};
pub use passphrase::{passphrase_accepted, PassphraseReject, MIN_PASSPHRASE_CHARS};
#[cfg(feature = "engine")]
pub use schema::{book_schema, migrations, proof_schema, KitSchema};
pub use schema::{
    filterable_columns, is_secret_column, ACCOUNT_KINDS, AUTOPAY_KINDS, BUCKET_NAMES,
    OBSERVATION_SOURCES, PERSON_KINDS, PROOF_TABLE, REGISTER_NAMES, SCHEMA_VERSION,
    SNAPSHOT_BUCKET_NAMES, SNAPSHOT_GAP_REASONS, SNAPSHOT_ORIGINS, TAX_ID_KINDS,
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
    snapshot_write_action, Bucket, ContributorInput, ContributorStatus, SnapshotDetail,
    SnapshotGapRow, SnapshotOrigin, SnapshotQuoteRow, SnapshotWriteAction,
};
pub use staleness::{staleness, Staleness};
pub use tax::{allocate_unlinked, year_credit, Installment};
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
}

/// Result of [`Book::save_balance`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum SaveOutcome {
    Applied(Observation),
    Confirmed,
    Replay(Observation),
    Conflict { current_version: i64 },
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
    pub sort_by: Option<String>,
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
        if !Self::field_names(register).contains(&field) {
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
}

/// Account row summary returned by `needs_review` and `undo_last`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccountRow {
    pub id: i64,
    pub name: String,
    pub kind: String,
    pub subtype: Option<String>,
    pub currency: String,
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
    pub owner_ids: Vec<i64>,
    pub is_joint: bool,
}

impl AccountRow {
    /// Credit-card utilization (`balance / credit_limit`), or `None` when limit is absent or zero.
    pub fn utilization(&self) -> Option<f64> {
        credit_utilization(self.balance_minor, self.credit_limit)
    }
}

/// One reversible edit recorded by a [`Session`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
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

/// Per-session bounded undo history (keeps up to [`MAX_UNDO_HISTORY`] edits).
#[derive(Debug, Default)]
pub struct Session {
    edits: Mutex<VecDeque<SessionEdit>>,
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
        guard.push_back(edit);
    }

    /// Pops the most recent session edit, if any.
    pub fn pop_last(&self) -> Option<SessionEdit> {
        let mut guard = self.edits.lock().expect("session lock poisoned");
        guard.pop_back()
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
