use serde::{Deserialize, Serialize};

/// Stable Kit sequence id for a person.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct PersonId(pub i64);

/// Stable Kit sequence id for a retirement or education subtype row.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct SubtypeId(pub i64);

/// Funding source of a contribution ledger entry.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Source {
    Employee,
    Employer,
    Rollover,
}

/// A posted contribution ledger entry.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Contribution {
    pub primary_owner: PersonId,
    pub subtype: SubtypeId,
    pub tax_year: i32,
    pub source: Source,
    pub amount: i64,
}

/// Computes remaining employee contribution room for one primary owner, subtype, and tax year.
///
/// Only [`Source::Employee`] entries consume room. Employer contributions and rollovers do not.
/// Contributions past the limit are allowed and yield a negative remainder.
pub fn employee_room(
    limit: i64,
    posted: &[Contribution],
    owner: PersonId,
    subtype: SubtypeId,
    year: i32,
) -> i64 {
    let used: i128 = posted
        .iter()
        .filter(|entry| {
            entry.source == Source::Employee
                && entry.primary_owner == owner
                && entry.subtype == subtype
                && entry.tax_year == year
        })
        .map(|entry| entry.amount as i128)
        .sum();

    let remaining = (limit as i128) - used;
    remaining.clamp(i64::MIN as i128, i64::MAX as i128) as i64
}
