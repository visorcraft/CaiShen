use serde::{Deserialize, Serialize};

/// Staleness state shown alongside an account balance.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Staleness {
    Unknown,
    Fresh,
    Aging,
    Stale,
}

/// Classifies an account's staleness from whether its balance is known and how many days have
/// elapsed since its last check.
///
/// An unknown (blank) balance always yields [`Staleness::Unknown`], regardless of date.
/// A known balance that has never been checked yields [`Staleness::Stale`].
pub fn staleness(
    balance_known: bool,
    days_since_check: Option<i64>,
    fresh_through: i64,
    aging_through: i64,
) -> Staleness {
    if !balance_known {
        return Staleness::Unknown;
    }
    match days_since_check {
        None => Staleness::Stale,
        Some(days) if days <= fresh_through => Staleness::Fresh,
        Some(days) if days <= aging_through => Staleness::Aging,
        Some(_) => Staleness::Stale,
    }
}

/// Returns whether an open account should appear in the Needs review queue given its
/// [`Staleness`], days elapsed since `last_checked`, and the book's `aging_through` threshold.
///
/// Unknown-balance accounts retain [`Staleness::Unknown`] for badges and net-worth gap tracking,
/// but leave Needs review once checked within `aging_through` days until `days > aging_through`.
pub fn needs_review_for_account(
    row_staleness: Staleness,
    days_since_check: Option<i64>,
    aging_through: i64,
) -> bool {
    match row_staleness {
        Staleness::Fresh | Staleness::Aging => false,
        Staleness::Stale => true,
        Staleness::Unknown => days_since_check.is_none_or(|days| days > aging_through),
    }
}
