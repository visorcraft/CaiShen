use crate::money::MoneyError;
use crate::time::Date;

/// Net-worth bucket for accounts and property.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Bucket {
    Cash,
    Invested,
    Retirement,
    RealEstate,
    OtherAsset,
    Liability,
}

/// Origin of a stored net-worth snapshot.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SnapshotOrigin {
    Computed,
    Imported,
}

/// Pure contributor attributes evaluated for a snapshot on a given date.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ContributorInput {
    pub opened_on: Option<Date>,
    pub closed_on: Option<Date>,
    pub is_debt: bool,
    pub counts_toward_net_worth: bool,
    pub business: bool,
    pub balance_minor: Option<i64>,
}

/// Whether an account or property contributes to a snapshot, is excluded, or creates a gap.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ContributorStatus {
    Included,
    Excluded,
    GapUnknownBalance,
}

/// Policy decision for whether a snapshot on a date should be replaced or kept frozen.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SnapshotWriteAction {
    ReplaceComputed { revised: bool },
    KeepFrozen,
}

/// Converts a converted bucket balance into its signed net-worth contribution.
///
/// Liabilities (cards and loans) are stored as positive amounts owed and reduce net worth.
pub fn signed_bucket_contribution(bucket: Bucket, balance_minor: i64) -> Result<i64, MoneyError> {
    match bucket {
        Bucket::Liability => balance_minor.checked_neg().ok_or(MoneyError::Overflow),
        Bucket::Cash
        | Bucket::Invested
        | Bucket::Retirement
        | Bucket::RealEstate
        | Bucket::OtherAsset => Ok(balance_minor),
    }
}

/// Computes the `unallocated` plug for an imported historical snapshot:
/// `recorded_total - components_sum`.
pub fn imported_unallocated(recorded_total: i64, components_sum: i64) -> Result<i64, MoneyError> {
    let diff = (recorded_total as i128) - (components_sum as i128);
    i64::try_from(diff).map_err(|_| MoneyError::Overflow)
}

/// Evaluates whether a contributor enters a snapshot on `snapshot_date`.
///
/// - Accounts opened after `snapshot_date` are excluded.
/// - Business accounts follow `include_entities`.
/// - Debt kinds cannot be excluded via `counts_toward_net_worth`.
/// - Closed debt with a known non-zero balance remains included; closed accounts with an unknown
///   balance stay out of totals and record a gap; other closed accounts leave the totals.
pub fn contributor_status(
    input: ContributorInput,
    snapshot_date: Date,
    include_entities: bool,
) -> ContributorStatus {
    if let Some(opened_on) = input.opened_on {
        if opened_on > snapshot_date {
            return ContributorStatus::Excluded;
        }
    }
    if input.business && !include_entities {
        return ContributorStatus::Excluded;
    }
    if !input.is_debt && !input.counts_toward_net_worth {
        return ContributorStatus::Excluded;
    }

    let is_closed = input.closed_on.is_some_and(|closed| closed <= snapshot_date);
    match input.balance_minor {
        None => ContributorStatus::GapUnknownBalance,
        Some(balance) if is_closed => {
            if input.is_debt && balance != 0 {
                ContributorStatus::Included
            } else {
                ContributorStatus::Excluded
            }
        }
        Some(_) => ContributorStatus::Included,
    }
}

/// Decides whether an existing (or absent) snapshot on `snapshot_date` should be written or kept
/// frozen when an observation dated `edit_as_of` is saved (or an explicit revise is requested).
pub fn snapshot_write_action(
    existing: Option<SnapshotOrigin>,
    snapshot_date: Date,
    today: Date,
    edit_as_of: Date,
    explicit_revise: bool,
) -> SnapshotWriteAction {
    if explicit_revise {
        return SnapshotWriteAction::ReplaceComputed {
            revised: existing.is_some(),
        };
    }

    if edit_as_of != today || snapshot_date != today {
        return SnapshotWriteAction::KeepFrozen;
    }

    if existing == Some(SnapshotOrigin::Imported) {
        return SnapshotWriteAction::KeepFrozen;
    }

    SnapshotWriteAction::ReplaceComputed { revised: false }
}
