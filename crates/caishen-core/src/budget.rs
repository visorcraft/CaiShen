use crate::time::Date;

/// Returns whether an employment counts for the selected month.
///
/// Counts at the full monthly share whenever `hired_on <= month_end` and `ended_on` is empty
/// or on or after `month_start` (no proration).
pub fn employment_counts(
    hired_on: Date,
    ended_on: Option<Date>,
    month_start: Date,
    month_end: Date,
) -> bool {
    hired_on <= month_end && ended_on.is_none_or(|end| end >= month_start)
}

/// Returns whether a budget line prepaid through `prepaid_through` drops out of the selected
/// month's bills total.
///
/// Drops out only when `prepaid_through` is on or after `month_end`.
pub fn prepaid_skips_month(prepaid_through: Date, month_end: Date) -> bool {
    prepaid_through >= month_end
}
