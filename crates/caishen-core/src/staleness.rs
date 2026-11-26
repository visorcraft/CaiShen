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
