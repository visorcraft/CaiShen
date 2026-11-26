use std::error::Error;
use std::fmt;

#[cfg(feature = "engine")]
pub mod book;
pub mod budget;
pub mod contributions;
pub mod money;
pub mod passphrase;
pub mod snapshot;
pub mod staleness;
pub mod tax;
pub mod time;

#[cfg(feature = "engine")]
pub use book::{proof_schema, Book, KitSchema};
pub use budget::{employment_counts, prepaid_skips_month};
pub use contributions::{employee_room, Contribution, PersonId, Source, SubtypeId};
pub use money::{
    convert_minor, minor_ratio, monthly_share, round_half_away, split_joint, Cadence, MoneyError,
};
pub use passphrase::{passphrase_accepted, PassphraseReject, MIN_PASSPHRASE_CHARS};
pub use snapshot::{
    contributor_status, imported_unallocated, signed_bucket_contribution, snapshot_write_action,
    Bucket, ContributorInput, ContributorStatus, SnapshotOrigin, SnapshotWriteAction,
};
pub use staleness::{staleness, Staleness};
pub use tax::{allocate_unlinked, year_credit, Installment};
pub use time::Date;

/// Structured errors for book lifecycle and operations.
///
/// User-facing error conditions are represented as typed variants so frontends can map each
/// variant to localized strings without parsing English prose from `Other`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BookError {
    Passphrase(PassphraseReject),
    LossNotAcknowledged,
    WrongPassphrase,
    Locked,
    BookBusy,
    Conflict,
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
