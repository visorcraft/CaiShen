use serde::{Deserialize, Serialize};

use crate::time::Date;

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

/// Parses a stored contribution source string into [`Source`].
pub fn contribution_source_from_str(value: &str) -> Option<Source> {
    match value {
        "employee" => Some(Source::Employee),
        "employer" => Some(Source::Employer),
        "rollover" => Some(Source::Rollover),
        _ => None,
    }
}

/// Converts a [`Source`] into its stored string representation.
pub fn contribution_source_as_str(source: Source) -> &'static str {
    match source {
        Source::Employee => "employee",
        Source::Employer => "employer",
        Source::Rollover => "rollover",
    }
}

/// Starter US reference annual employee contribution limit in minor units (USD cents) for seeded
/// retirement/HSA subtypes (`SPEC.md` section 14).
///
/// Education subtypes (`529`, `prepaid_tuition`, `other`) NEVER receive seeded caps.
/// Starter figures are editable data, not tax advice.
pub fn starter_us_retirement_limit_minor(
    account_kind: &str,
    subtype_code: &str,
    tax_year: i32,
) -> Option<i64> {
    if account_kind != "retirement" {
        return None;
    }
    if tax_year <= 2024 {
        match subtype_code {
            "traditional_ira" | "roth_ira" => Some(700_000),
            "401k" | "403b" => Some(2_300_000),
            "hsa" => Some(415_000),
            _ => None,
        }
    } else if tax_year == 2025 {
        match subtype_code {
            "traditional_ira" | "roth_ira" => Some(700_000),
            "401k" | "403b" => Some(2_350_000),
            "hsa" => Some(430_000),
            _ => None,
        }
    } else {
        match subtype_code {
            "traditional_ira" | "roth_ira" => Some(750_000),
            "401k" | "403b" => Some(2_450_000),
            "hsa" => Some(440_000),
            _ => None,
        }
    }
}

/// Input for creating or updating a per-person, per-subtype, per-tax-year contribution limit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpsertContributionLimit {
    pub person_id: i64,
    pub subtype_id: i64,
    pub tax_year: i32,
    pub limit_amount: i64,
    pub note: Option<String>,
}

/// Stored contribution limit row enriched with person and subtype labels.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContributionLimitRow {
    pub id: i64,
    pub person_id: i64,
    pub person_name: String,
    pub subtype_id: i64,
    pub account_kind: String,
    pub subtype_code: String,
    pub subtype_label: String,
    pub tax_year: i32,
    pub limit_amount: i64,
    pub note: Option<String>,
    pub seeded: bool,
    pub version: i64,
}

/// Input for posting a contribution ledger entry (`SPEC.md` section 14).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewContributionEntry {
    pub account_id: i64,
    pub contributed_on: Date,
    pub tax_year: i32,
    pub amount: i64,
    pub source: String,
    pub notes: Option<String>,
}

/// Input for editing an existing contribution ledger entry with optimistic concurrency.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateContributionEntry {
    pub id: i64,
    pub expected_version: i64,
    pub account_id: i64,
    pub contributed_on: Date,
    pub tax_year: i32,
    pub amount: i64,
    pub source: String,
    pub notes: Option<String>,
}

/// Materialized contribution ledger entry row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContributionEntryRow {
    pub id: i64,
    pub account_id: i64,
    pub account_name: String,
    pub account_kind: String,
    pub subtype_id: Option<i64>,
    pub subtype_label: Option<String>,
    pub primary_owner_id: Option<i64>,
    pub primary_owner_name: Option<String>,
    pub contributed_on: Date,
    pub tax_year: i32,
    pub amount: i64,
    pub source: String,
    pub notes: Option<String>,
    pub over_limit: bool,
    pub shared_remaining_room_minor: Option<i64>,
    pub version: i64,
}

/// Account-level contribution totals grouped inside a [`ContributionRoomRow`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContributionAccountSummary {
    pub account_id: i64,
    pub account_name: String,
    pub ytd_employee_minor: i64,
    pub ytd_employer_minor: i64,
    pub ytd_rollover_minor: i64,
}

/// Shared contribution room summary per `(person_id, subtype_id, tax_year)` (`SPEC.md` section 14).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContributionRoomRow {
    pub person_id: i64,
    pub person_name: String,
    pub subtype_id: i64,
    pub account_kind: String,
    pub subtype_code: String,
    pub subtype_label: String,
    pub tax_year: i32,
    pub limit_id: Option<i64>,
    pub limit_amount: Option<i64>,
    pub limit_note: Option<String>,
    pub limit_seeded: bool,
    pub employee_used_minor: i64,
    pub employer_total_minor: i64,
    pub rollover_total_minor: i64,
    pub remaining_room_minor: Option<i64>,
    pub percent_used_bps: Option<i64>,
    pub at_90_percent: bool,
    pub at_100_percent: bool,
    pub over_limit: bool,
    pub accounts: Vec<ContributionAccountSummary>,
}

/// Complete Contributions & Limits view for a tax year (`SPEC.md` section 14).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContributionsOverview {
    pub tax_year: i32,
    pub starter_notice_visible: bool,
    pub rooms: Vec<ContributionRoomRow>,
    pub limits: Vec<ContributionLimitRow>,
    pub entries: Vec<ContributionEntryRow>,
}

#[cfg(feature = "engine")]
mod engine_contributions {
    use std::collections::{BTreeSet, HashMap};

    use mongreldb_kit::Transaction;
    use serde_json::{Map, Value};

    use crate::accounts::is_retirement_or_education_kind;
    use crate::book::map_kit_err;
    use crate::row_util::{
        checked_i64, clean_opt, load_people_names, load_primary_owner_for_parent,
        load_primary_owners, next_version, row_bool as get_bool, row_i64 as get_i64,
        row_opt_date as get_date, row_opt_str as get_str, row_str, row_str_or_empty,
    };
    use crate::time::Date;
    use crate::{Book, BookError, ConstraintKind};

    use super::{
        contribution_source_from_str, starter_us_retirement_limit_minor, ContributionAccountSummary,
        ContributionEntryRow, ContributionLimitRow, ContributionRoomRow, ContributionsOverview,
        NewContributionEntry, PersonId, Source, SubtypeId, UpdateContributionEntry,
        UpsertContributionLimit,
    };

    const STARTER_LIMIT_NOTE: &str = "Starter US tax-year reference - check current IRS limit";

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub(crate) struct AccountContributionStats {
        pub account_ytd_employee_minor: i64,
        pub annual_limit_minor: Option<i64>,
        pub shared_remaining_room_minor: Option<i64>,
        pub over_limit: bool,
    }

    fn validate_tax_year(tax_year: i32) -> Result<(), BookError> {
        if !(1900..=2200).contains(&tax_year) {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        Ok(())
    }

    struct SubtypeInfo {
        account_kind: String,
        code: String,
        label: String,
    }

    struct AccountMeta {
        id: i64,
        name: String,
        kind: String,
        subtype_id: Option<i64>,
        subtype_label: Option<String>,
        primary_owner_id: Option<i64>,
    }

    struct LimitRecord {
        id: i64,
        person_id: i64,
        subtype_id: i64,
        tax_year: i32,
        limit_amount: i64,
        note: Option<String>,
        seeded: bool,
        version: i64,
    }

    struct RawEntry {
        id: i64,
        account_id: i64,
        contributed_on: Date,
        tax_year: i32,
        amount: i64,
        source: Source,
        source_str: String,
        notes: Option<String>,
        version: i64,
    }

    struct ContribContext {
        people: HashMap<i64, String>,
        subtypes_by_id: HashMap<i64, SubtypeInfo>,
        accounts: HashMap<i64, AccountMeta>,
        limits_by_key: HashMap<(i64, i64, i32), LimitRecord>,
        entries: Vec<RawEntry>,
        employee_used_by_key: HashMap<(PersonId, SubtypeId, i32), i128>,
    }

    pub(crate) struct KnownAccountForContrib<'a> {
        pub id: i64,
        pub kind: &'a str,
        pub subtype_code: Option<&'a str>,
        pub primary_owner_id: Option<i64>,
    }

    pub(crate) struct AgendaContributionRoom {
        pub person_id: i64,
        pub person_name: String,
        pub subtype_id: i64,
        pub subtype_label: String,
        pub tax_year: i32,
        pub limit_id: i64,
        pub remaining_room_minor: i64,
        pub percent_used_bps: Option<i64>,
        pub at_100_percent: bool,
        pub over_limit: bool,
    }

    fn remaining_room_from_map(
        limit: i64,
        employee_used_by_key: &HashMap<(PersonId, SubtypeId, i32), i128>,
        owner: PersonId,
        subtype: SubtypeId,
        tax_year: i32,
    ) -> i64 {
        let used = employee_used_by_key
            .get(&(owner, subtype, tax_year))
            .copied()
            .unwrap_or(0);
        let remaining = (limit as i128) - used;
        remaining.clamp(i64::MIN as i128, i64::MAX as i128) as i64
    }

    struct SubtypeIndex {
        by_id: HashMap<i64, SubtypeInfo>,
        id_by_kind_code: HashMap<String, HashMap<String, i64>>,
    }

    impl SubtypeIndex {
        fn load(tx: &Transaction<'_>) -> Result<Self, BookError> {
            let mut by_id = HashMap::new();
            let mut id_by_kind_code: HashMap<String, HashMap<String, i64>> = HashMap::new();
            for row in tx.all_rows("account_subtype").map_err(map_kit_err)? {
                if let (Some(id), Some(account_kind), Some(code), Some(label)) = (
                    get_i64(&row, "id"),
                    get_str(&row, "account_kind"),
                    get_str(&row, "code"),
                    get_str(&row, "label"),
                ) {
                    id_by_kind_code
                        .entry(account_kind.clone())
                        .or_default()
                        .insert(code.clone(), id);
                    by_id.insert(
                        id,
                        SubtypeInfo {
                            account_kind,
                            code,
                            label,
                        },
                    );
                }
            }
            Ok(Self {
                by_id,
                id_by_kind_code,
            })
        }

        #[inline]
        fn id_for(&self, kind: &str, code: &str) -> Option<i64> {
            self.id_by_kind_code
                .get(kind)
                .and_then(|by_code| by_code.get(code).copied())
        }
    }

    fn load_contrib_context(tx: &Transaction<'_>) -> Result<ContribContext, BookError> {
        let people = load_people_names(tx)?;
        let subtypes = SubtypeIndex::load(tx)?;
        let primary_owner_by_acc = load_primary_owners(tx, "account_owner", "account_id")?;

        let mut accounts = HashMap::new();
        for row in tx.all_rows("account").map_err(map_kit_err)? {
            let Some(id) = get_i64(&row, "id") else {
                continue;
            };
            let kind = get_str(&row, "kind").unwrap_or_default();
            if !is_retirement_or_education_kind(&kind) {
                continue;
            }
            let subtype_id = row_str(&row, "subtype").and_then(|code| subtypes.id_for(&kind, code));
            let subtype_label = subtype_id
                .and_then(|sid| subtypes.by_id.get(&sid))
                .map(|s| s.label.clone());
            accounts.insert(
                id,
                AccountMeta {
                    id,
                    name: get_str(&row, "name").unwrap_or_default(),
                    kind,
                    subtype_id,
                    subtype_label,
                    primary_owner_id: primary_owner_by_acc.get(&id).copied(),
                },
            );
        }
        let subtypes_by_id = subtypes.by_id;

        let mut limits_by_key = HashMap::new();
        for row in tx.all_rows("contribution_limit").map_err(map_kit_err)? {
            if let (Some(id), Some(person_id), Some(subtype_id), Some(ty), Some(limit_amount)) = (
                get_i64(&row, "id"),
                get_i64(&row, "person_id"),
                get_i64(&row, "subtype_id"),
                get_i64(&row, "tax_year"),
                get_i64(&row, "limit_amount"),
            ) {
                let tax_year = ty as i32;
                limits_by_key.insert(
                    (person_id, subtype_id, tax_year),
                    LimitRecord {
                        id,
                        person_id,
                        subtype_id,
                        tax_year,
                        limit_amount,
                        note: get_str(&row, "note"),
                        seeded: get_bool(&row, "seeded"),
                        version: get_i64(&row, "version").unwrap_or(1),
                    },
                );
            }
        }

        let mut entries = Vec::new();
        let mut employee_used_by_key: HashMap<(PersonId, SubtypeId, i32), i128> = HashMap::new();
        for row in tx.all_rows("contribution_entry").map_err(map_kit_err)? {
            let (Some(id), Some(account_id), Some(contributed_on), Some(ty), Some(amount), Some(source_str)) = (
                get_i64(&row, "id"),
                get_i64(&row, "account_id"),
                get_date(&row, "contributed_on"),
                get_i64(&row, "tax_year"),
                get_i64(&row, "amount"),
                get_str(&row, "source"),
            ) else {
                continue;
            };
            let Some(source) = contribution_source_from_str(&source_str) else {
                continue;
            };
            let tax_year = ty as i32;
            if source == Source::Employee {
                if let Some(acc) = accounts.get(&account_id) {
                    if let (Some(owner), Some(subtype_id)) = (acc.primary_owner_id, acc.subtype_id)
                    {
                        *employee_used_by_key
                            .entry((PersonId(owner), SubtypeId(subtype_id), tax_year))
                            .or_default() += amount as i128;
                    }
                }
            }
            entries.push(RawEntry {
                id,
                account_id,
                contributed_on,
                tax_year,
                amount,
                source,
                source_str,
                notes: get_str(&row, "notes"),
                version: get_i64(&row, "version").unwrap_or(1),
            });
        }

        Ok(ContribContext {
            people,
            subtypes_by_id,
            accounts,
            limits_by_key,
            entries,
            employee_used_by_key,
        })
    }

    fn room_thresholds(limit: i64, used: i64) -> (Option<i64>, bool, bool, bool) {
        if limit == 0 {
            let over = used > 0;
            return (Some(if over { 10_000 } else { 0 }), over, over, over);
        }
        let pct_bps = ((used as i128) * 10_000) / (limit as i128);
        let clamped_bps = pct_bps.clamp(0, i64::MAX as i128) as i64;
        let at_90 = (used as i128) * 10 >= (limit as i128) * 9;
        let at_100 = used >= limit;
        let over = used > limit;
        (Some(clamped_bps), at_90, at_100, over)
    }

    fn ensure_notice_row_in_txn(tx: &mut Transaction<'_>, tax_year: i32) -> Result<(), BookError> {
        let existing = tx
            .get_by_pk("contribution_starter_notice", &Value::from(tax_year))
            .map_err(map_kit_err)?;
        if existing.is_none() {
            let mut rec = Map::new();
            rec.insert("tax_year".to_string(), Value::from(tax_year));
            rec.insert("acknowledged".to_string(), Value::from(false));
            tx.insert("contribution_starter_notice", rec)
                .map_err(map_kit_err)?;
        }
        Ok(())
    }

    fn seed_starter_limits_for_people_in_txn(
        tx: &mut Transaction<'_>,
        person_ids: &[i64],
        tax_year: i32,
    ) -> Result<usize, BookError> {
        if person_ids.is_empty() {
            return Ok(0);
        }
        let subtypes = tx.all_rows("account_subtype").map_err(map_kit_err)?;
        let existing_rows = tx.all_rows("contribution_limit").map_err(map_kit_err)?;

        let mut existing_keys: BTreeSet<(i64, i64, i32)> = BTreeSet::new();
        for row in existing_rows {
            if let (Some(pid), Some(sid), Some(ty)) = (
                get_i64(&row, "person_id"),
                get_i64(&row, "subtype_id"),
                get_i64(&row, "tax_year"),
            ) {
                existing_keys.insert((pid, sid, ty as i32));
            }
        }

        let mut seed_targets: Vec<(i64, i64)> = Vec::new();
        for row in subtypes {
            let (Some(subtype_id), Some(account_kind), Some(code)) = (
                get_i64(&row, "id"),
                row_str(&row, "account_kind"),
                row_str(&row, "code"),
            ) else {
                continue;
            };
            if let Some(limit_amount) =
                starter_us_retirement_limit_minor(account_kind, code, tax_year)
            {
                seed_targets.push((subtype_id, limit_amount));
            }
        }

        let mut inserted_count = 0usize;
        for &person_id in person_ids {
            for &(subtype_id, limit_amount) in &seed_targets {
                if !existing_keys.insert((person_id, subtype_id, tax_year)) {
                    continue;
                }
                let mut rec = Map::new();
                rec.insert("person_id".to_string(), Value::from(person_id));
                rec.insert("subtype_id".to_string(), Value::from(subtype_id));
                rec.insert("tax_year".to_string(), Value::from(tax_year));
                rec.insert("limit_amount".to_string(), Value::from(limit_amount));
                rec.insert("note".to_string(), Value::from(STARTER_LIMIT_NOTE));
                rec.insert("seeded".to_string(), Value::from(true));
                rec.insert("version".to_string(), Value::from(1));
                tx.insert("contribution_limit", rec).map_err(map_kit_err)?;
                inserted_count += 1;
            }
        }

        if inserted_count > 0 {
            ensure_notice_row_in_txn(tx, tax_year)?;
        }
        Ok(inserted_count)
    }

    /// Idempotently seeds starter US retirement/HSA limits for one non-entity person and `tax_year`.
    /// Never overwrites existing limits and NEVER seeds education caps.
    pub(crate) fn seed_starter_limits_for_person_in_txn(
        tx: &mut Transaction<'_>,
        person_id: i64,
        tax_year: i32,
    ) -> Result<usize, BookError> {
        seed_starter_limits_for_people_in_txn(tx, &[person_id], tax_year)
    }

    /// Computes live per-account YTD employee contributions and shared owner remaining room for
    /// `tax_year`, reusing pre-loaded retirement/education account metadata so callers like
    /// `budget_view` never re-scan `person`, `account`, or `account_owner`.
    pub(crate) fn compute_account_contribution_stats_with_known_in_txn<'a>(
        tx: &Transaction<'_>,
        tax_year: i32,
        known_accounts: impl IntoIterator<Item = KnownAccountForContrib<'a>>,
    ) -> Result<HashMap<i64, AccountContributionStats>, BookError> {
        let subtypes = SubtypeIndex::load(tx)?;

        let mut acc_owner_subtype: HashMap<i64, (Option<i64>, Option<i64>)> = HashMap::new();
        for acc in known_accounts {
            if !is_retirement_or_education_kind(acc.kind) {
                continue;
            }
            let subtype_id = acc
                .subtype_code
                .and_then(|code| subtypes.id_for(acc.kind, code));
            acc_owner_subtype.insert(acc.id, (acc.primary_owner_id, subtype_id));
        }

        let mut limits_by_key: HashMap<(i64, i64), i64> = HashMap::new();
        for row in tx.all_rows("contribution_limit").map_err(map_kit_err)? {
            if get_i64(&row, "tax_year") != Some(i64::from(tax_year)) {
                continue;
            }
            if let (Some(person_id), Some(subtype_id), Some(limit_amount)) = (
                get_i64(&row, "person_id"),
                get_i64(&row, "subtype_id"),
                get_i64(&row, "limit_amount"),
            ) {
                limits_by_key.insert((person_id, subtype_id), limit_amount);
            }
        }

        let mut ytd_by_account: HashMap<i64, i128> = HashMap::new();
        let mut employee_used_by_key: HashMap<(PersonId, SubtypeId, i32), i128> = HashMap::new();
        for row in tx.all_rows("contribution_entry").map_err(map_kit_err)? {
            if get_i64(&row, "tax_year") != Some(i64::from(tax_year)) {
                continue;
            }
            if row_str(&row, "source") != Some("employee") {
                continue;
            }
            let (Some(account_id), Some(amount)) =
                (get_i64(&row, "account_id"), get_i64(&row, "amount"))
            else {
                continue;
            };
            *ytd_by_account.entry(account_id).or_default() += amount as i128;
            if let Some(&(Some(owner), Some(subtype_id))) = acc_owner_subtype.get(&account_id) {
                *employee_used_by_key
                    .entry((PersonId(owner), SubtypeId(subtype_id), tax_year))
                    .or_default() += amount as i128;
            }
        }

        let mut out = HashMap::with_capacity(acc_owner_subtype.len());
        for (&acc_id, &(primary_owner_id, subtype_id)) in &acc_owner_subtype {
            let account_ytd_employee_minor =
                checked_i64(ytd_by_account.get(&acc_id).copied().unwrap_or(0))?;
            let (annual_limit_minor, shared_remaining_room_minor, over_limit) =
                match (primary_owner_id, subtype_id) {
                    (Some(owner), Some(sid)) => {
                        if let Some(&limit_amount) = limits_by_key.get(&(owner, sid)) {
                            let rem = remaining_room_from_map(
                                limit_amount,
                                &employee_used_by_key,
                                PersonId(owner),
                                SubtypeId(sid),
                                tax_year,
                            );
                            (Some(limit_amount), Some(rem), rem < 0)
                        } else {
                            (None, None, false)
                        }
                    }
                    _ => (None, None, false),
                };
            out.insert(
                acc_id,
                AccountContributionStats {
                    account_ytd_employee_minor,
                    annual_limit_minor,
                    shared_remaining_room_minor,
                    over_limit,
                },
            );
        }
        Ok(out)
    }

    /// Computes contribution rooms at >= 90% or >= 100% of a non-negative limit for `tax_year` in
    /// one pass without re-scanning `person`, `account`, or `account_owner` (used by `agenda_view`).
    pub(crate) fn compute_agenda_contribution_rooms_in_txn<'a>(
        tx: &Transaction<'_>,
        tax_year: i32,
        people: &HashMap<i64, String>,
        known_accounts: impl IntoIterator<Item = KnownAccountForContrib<'a>>,
    ) -> Result<Vec<AgendaContributionRoom>, BookError> {
        let subtypes = SubtypeIndex::load(tx)?;

        let mut acc_owner_subtype: HashMap<i64, (i64, i64)> = HashMap::new();
        for acc in known_accounts {
            if !is_retirement_or_education_kind(acc.kind) {
                continue;
            }
            if let (Some(owner), Some(code)) = (acc.primary_owner_id, acc.subtype_code) {
                if let Some(sid) = subtypes.id_for(acc.kind, code) {
                    acc_owner_subtype.insert(acc.id, (owner, sid));
                }
            }
        }

        let mut limits: Vec<(i64, i64, i64, i64)> = Vec::new();
        for row in tx.all_rows("contribution_limit").map_err(map_kit_err)? {
            if get_i64(&row, "tax_year") != Some(i64::from(tax_year)) {
                continue;
            }
            if let (Some(id), Some(person_id), Some(subtype_id), Some(limit_amount)) = (
                get_i64(&row, "id"),
                get_i64(&row, "person_id"),
                get_i64(&row, "subtype_id"),
                get_i64(&row, "limit_amount"),
            ) {
                if limit_amount >= 0 {
                    limits.push((id, person_id, subtype_id, limit_amount));
                }
            }
        }
        if limits.is_empty() {
            return Ok(Vec::new());
        }

        let mut employee_used_by_key: HashMap<(PersonId, SubtypeId, i32), i128> = HashMap::new();
        for row in tx.all_rows("contribution_entry").map_err(map_kit_err)? {
            if get_i64(&row, "tax_year") != Some(i64::from(tax_year)) {
                continue;
            }
            if row_str(&row, "source") != Some("employee") {
                continue;
            }
            let (Some(account_id), Some(amount)) =
                (get_i64(&row, "account_id"), get_i64(&row, "amount"))
            else {
                continue;
            };
            if let Some(&(owner, sid)) = acc_owner_subtype.get(&account_id) {
                *employee_used_by_key
                    .entry((PersonId(owner), SubtypeId(sid), tax_year))
                    .or_default() += amount as i128;
            }
        }

        let mut out = Vec::new();
        for (limit_id, person_id, subtype_id, limit_amount) in limits {
            let used_i128 = employee_used_by_key
                .get(&(PersonId(person_id), SubtypeId(subtype_id), tax_year))
                .copied()
                .unwrap_or(0);
            let employee_used_minor = checked_i64(used_i128)?;
            let (percent_used_bps, at_90_percent, at_100_percent, over_limit) =
                room_thresholds(limit_amount, employee_used_minor);
            if !at_90_percent && !at_100_percent {
                continue;
            }
            let remaining_room_minor = remaining_room_from_map(
                limit_amount,
                &employee_used_by_key,
                PersonId(person_id),
                SubtypeId(subtype_id),
                tax_year,
            );
            out.push(AgendaContributionRoom {
                person_id,
                person_name: people.get(&person_id).cloned().unwrap_or_default(),
                subtype_id,
                subtype_label: subtypes
                    .by_id
                    .get(&subtype_id)
                    .map(|s| s.label.clone())
                    .unwrap_or_default(),
                tax_year,
                limit_id,
                remaining_room_minor,
                percent_used_bps,
                at_100_percent,
                over_limit,
            });
        }
        Ok(out)
    }

    fn build_limit_row(lim: &LimitRecord, ctx: &ContribContext) -> ContributionLimitRow {
        let person_name = ctx.people.get(&lim.person_id).cloned().unwrap_or_default();
        let (account_kind, subtype_code, subtype_label) = ctx
            .subtypes_by_id
            .get(&lim.subtype_id)
            .map(|s| {
                (
                    s.account_kind.clone(),
                    s.code.clone(),
                    s.label.clone(),
                )
            })
            .unwrap_or_default();
        ContributionLimitRow {
            id: lim.id,
            person_id: lim.person_id,
            person_name,
            subtype_id: lim.subtype_id,
            account_kind,
            subtype_code,
            subtype_label,
            tax_year: lim.tax_year,
            limit_amount: lim.limit_amount,
            note: lim.note.clone(),
            seeded: lim.seeded,
            version: lim.version,
        }
    }

    fn build_entry_row(entry: &RawEntry, ctx: &ContribContext) -> ContributionEntryRow {
        let acc = ctx.accounts.get(&entry.account_id);
        let account_name = acc.map(|a| a.name.clone()).unwrap_or_default();
        let account_kind = acc.map(|a| a.kind.clone()).unwrap_or_default();
        let subtype_id = acc.and_then(|a| a.subtype_id);
        let subtype_label = acc.and_then(|a| a.subtype_label.clone());
        let primary_owner_id = acc.and_then(|a| a.primary_owner_id);
        let primary_owner_name =
            primary_owner_id.and_then(|pid| ctx.people.get(&pid).cloned());

        let shared_remaining_room_minor = match (primary_owner_id, subtype_id) {
            (Some(owner), Some(sid)) => ctx
                .limits_by_key
                .get(&(owner, sid, entry.tax_year))
                .map(|lim| {
                    remaining_room_from_map(
                        lim.limit_amount,
                        &ctx.employee_used_by_key,
                        PersonId(owner),
                        SubtypeId(sid),
                        entry.tax_year,
                    )
                }),
            _ => None,
        };
        let over_limit = entry.source == Source::Employee
            && shared_remaining_room_minor.is_some_and(|rem| rem < 0);

        ContributionEntryRow {
            id: entry.id,
            account_id: entry.account_id,
            account_name,
            account_kind,
            subtype_id,
            subtype_label,
            primary_owner_id,
            primary_owner_name,
            contributed_on: entry.contributed_on,
            tax_year: entry.tax_year,
            amount: entry.amount,
            source: entry.source_str.clone(),
            notes: entry.notes.clone(),
            over_limit,
            shared_remaining_room_minor,
            version: entry.version,
        }
    }

    /// Builds a single [`ContributionEntryRow`] reusing the already PK-fetched `account` row and
    /// scoping room summation to only sibling accounts matching `(primary_owner, subtype, tax_year)`.
    #[allow(clippy::too_many_arguments)]
    fn build_single_entry_row_in_txn(
        tx: &Transaction<'_>,
        id: i64,
        account_id: i64,
        acc_row: &mongreldb_kit::Row,
        contributed_on: Date,
        tax_year: i32,
        amount: i64,
        source: Source,
        source_str: String,
        notes: Option<String>,
        version: i64,
    ) -> Result<ContributionEntryRow, BookError> {
        let account_name = row_str_or_empty(acc_row, "name");
        let account_kind = row_str_or_empty(acc_row, "kind");
        let subtype_code = row_str(acc_row, "subtype");
        let (subtype_id, subtype_label) = match subtype_code {
            Some(code) => {
                let mut found = (None, None);
                for row in tx.all_rows("account_subtype").map_err(map_kit_err)? {
                    if row_str(&row, "account_kind") == Some(account_kind.as_str())
                        && row_str(&row, "code") == Some(code)
                    {
                        found = (get_i64(&row, "id"), get_str(&row, "label"));
                        break;
                    }
                }
                found
            }
            None => (None, None),
        };
        let primary_owner_id =
            load_primary_owner_for_parent(tx, "account_owner", "account_id", account_id)?;
        let primary_owner_name = match primary_owner_id {
            Some(pid) => tx
                .get_by_pk("person", &Value::from(pid))
                .map_err(map_kit_err)?
                .map(|p| row_str_or_empty(&p, "preferred_name")),
            None => None,
        };

        let shared_remaining_room_minor = match (primary_owner_id, subtype_id, subtype_code) {
            (Some(owner), Some(sid), Some(code)) => {
                let limit_amount = tx
                    .all_rows("contribution_limit")
                    .map_err(map_kit_err)?
                    .into_iter()
                    .find(|r| {
                        get_i64(r, "person_id") == Some(owner)
                            && get_i64(r, "subtype_id") == Some(sid)
                            && get_i64(r, "tax_year") == Some(i64::from(tax_year))
                    })
                    .and_then(|r| get_i64(&r, "limit_amount"));
                if let Some(lim) = limit_amount {
                    let mut candidate_accs = BTreeSet::new();
                    for row in tx.all_rows("account").map_err(map_kit_err)? {
                        if row_str(&row, "kind") == Some(account_kind.as_str())
                            && row_str(&row, "subtype") == Some(code)
                        {
                            if let Some(aid) = get_i64(&row, "id") {
                                candidate_accs.insert(aid);
                            }
                        }
                    }
                    let mut sibling_accs = BTreeSet::new();
                    sibling_accs.insert(account_id);
                    if candidate_accs.len() > 1 {
                        let primary_owners =
                            load_primary_owners(tx, "account_owner", "account_id")?;
                        for aid in candidate_accs {
                            if primary_owners.get(&aid).copied() == Some(owner) {
                                sibling_accs.insert(aid);
                            }
                        }
                    }
                    let mut used: i128 = 0;
                    for row in tx.all_rows("contribution_entry").map_err(map_kit_err)? {
                        if get_i64(&row, "tax_year") != Some(i64::from(tax_year))
                            || row_str(&row, "source") != Some("employee")
                        {
                            continue;
                        }
                        if let (Some(aid), Some(amt)) =
                            (get_i64(&row, "account_id"), get_i64(&row, "amount"))
                        {
                            if sibling_accs.contains(&aid) {
                                used += i128::from(amt);
                            }
                        }
                    }
                    let remaining = i128::from(lim) - used;
                    Some(remaining.clamp(i128::from(i64::MIN), i128::from(i64::MAX)) as i64)
                } else {
                    None
                }
            }
            _ => None,
        };
        let over_limit =
            source == Source::Employee && shared_remaining_room_minor.is_some_and(|rem| rem < 0);

        Ok(ContributionEntryRow {
            id,
            account_id,
            account_name,
            account_kind,
            subtype_id,
            subtype_label,
            primary_owner_id,
            primary_owner_name,
            contributed_on,
            tax_year,
            amount,
            source: source_str,
            notes,
            over_limit,
            shared_remaining_room_minor,
            version,
        })
    }

    impl Book {
        /// Idempotently seeds starter US retirement/HSA contribution limits for all active
        /// non-entity people in `tax_year`, and ensures the first-use "check these numbers" notice
        /// exists for that year (`SPEC.md` section 14). Never overwrites existing limits and never
        /// seeds education caps.
        pub fn seed_starter_contribution_limits(
            &mut self,
            tax_year: i32,
        ) -> Result<usize, BookError> {
            validate_tax_year(tax_year)?;
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let mut person_ids = Vec::new();
            for row in tx.all_rows("person").map_err(map_kit_err)? {
                let kind = row_str(&row, "kind").unwrap_or_default();
                let archived = get_bool(&row, "archived");
                if kind != "entity" && !archived {
                    if let Some(pid) = get_i64(&row, "id") {
                        person_ids.push(pid);
                    }
                }
            }
            person_ids.sort_unstable();

            let total_inserted =
                seed_starter_limits_for_people_in_txn(&mut tx, &person_ids, tax_year)?;
            ensure_notice_row_in_txn(&mut tx, tax_year)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(total_inserted)
        }

        /// Dismisses the first-use "check these numbers" starter-table notice for `tax_year`.
        pub fn acknowledge_contribution_starter_notice(
            &mut self,
            tax_year: i32,
        ) -> Result<(), BookError> {
            validate_tax_year(tax_year)?;
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("contribution_starter_notice", &Value::from(tax_year))
                .map_err(map_kit_err)?
                .is_some()
            {
                let mut patch = Map::new();
                patch.insert("acknowledged".to_string(), Value::from(true));
                tx.update(
                    "contribution_starter_notice",
                    &Value::from(tax_year),
                    patch,
                )
                .map_err(map_kit_err)?;
            } else {
                let mut rec = Map::new();
                rec.insert("tax_year".to_string(), Value::from(tax_year));
                rec.insert("acknowledged".to_string(), Value::from(true));
                tx.insert("contribution_starter_notice", rec)
                    .map_err(map_kit_err)?;
            }
            tx.commit().map_err(map_kit_err)
        }

        /// Creates or updates a contribution limit for `(person_id, subtype_id, tax_year)`
        /// (`SPEC.md` section 14). Marks `seeded = false` because the user explicitly set it.
        pub fn upsert_contribution_limit(
            &mut self,
            input: UpsertContributionLimit,
        ) -> Result<ContributionLimitRow, BookError> {
            validate_tax_year(input.tax_year)?;
            if input.limit_amount < 0 {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let person = tx
                .get_by_pk("person", &Value::from(input.person_id))
                .map_err(map_kit_err)?
                .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
            let subtype = tx
                .get_by_pk("account_subtype", &Value::from(input.subtype_id))
                .map_err(map_kit_err)?
                .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;

            let existing = tx
                .all_rows("contribution_limit")
                .map_err(map_kit_err)?
                .into_iter()
                .find(|r| {
                    get_i64(r, "person_id") == Some(input.person_id)
                        && get_i64(r, "subtype_id") == Some(input.subtype_id)
                        && get_i64(r, "tax_year") == Some(i64::from(input.tax_year))
                });

            let clean_note = clean_opt(input.note);
            let (saved_id, saved_version) = if let Some(row) = existing {
                let id = get_i64(&row, "id").unwrap_or(0);
                let next_ver = next_version(get_i64(&row, "version").unwrap_or(1))?;
                let mut patch = Map::new();
                patch.insert("limit_amount".to_string(), Value::from(input.limit_amount));
                patch.insert(
                    "note".to_string(),
                    clean_note.as_deref().map_or(Value::Null, Value::from),
                );
                patch.insert("seeded".to_string(), Value::from(false));
                patch.insert("version".to_string(), Value::from(next_ver));
                tx.update("contribution_limit", &Value::from(id), patch)
                    .map_err(map_kit_err)?;
                (id, next_ver)
            } else {
                let mut rec = Map::new();
                rec.insert("person_id".to_string(), Value::from(input.person_id));
                rec.insert("subtype_id".to_string(), Value::from(input.subtype_id));
                rec.insert("tax_year".to_string(), Value::from(input.tax_year));
                rec.insert("limit_amount".to_string(), Value::from(input.limit_amount));
                rec.insert(
                    "note".to_string(),
                    clean_note.as_deref().map_or(Value::Null, Value::from),
                );
                rec.insert("seeded".to_string(), Value::from(false));
                rec.insert("version".to_string(), Value::from(1));
                let inserted = tx.insert("contribution_limit", rec).map_err(map_kit_err)?;
                let id = get_i64(&inserted, "id")
                    .ok_or_else(|| BookError::Other("contribution_limit id missing".into()))?;
                (id, 1)
            };

            tx.commit().map_err(map_kit_err)?;
            Ok(ContributionLimitRow {
                id: saved_id,
                person_id: input.person_id,
                person_name: row_str_or_empty(&person, "preferred_name"),
                subtype_id: input.subtype_id,
                account_kind: row_str_or_empty(&subtype, "account_kind"),
                subtype_code: row_str_or_empty(&subtype, "code"),
                subtype_label: row_str_or_empty(&subtype, "label"),
                tax_year: input.tax_year,
                limit_amount: input.limit_amount,
                note: clean_note,
                seeded: false,
                version: saved_version,
            })
        }

        /// Deletes a contribution limit by id (removes room calculation until a limit is re-added).
        pub fn delete_contribution_limit(&mut self, id: i64) -> Result<(), BookError> {
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "contribution_limit", id)?;
            tx.delete("contribution_limit", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }

        /// Posts a contribution ledger entry (`SPEC.md` section 14).
        ///
        /// Entries pushing total employee contributions past the annual limit ARE stored and
        /// returned with `over_limit == true` and negative `shared_remaining_room_minor`.
        pub fn add_contribution_entry(
            &mut self,
            input: NewContributionEntry,
        ) -> Result<ContributionEntryRow, BookError> {
            validate_tax_year(input.tax_year)?;
            let Some(source) = contribution_source_from_str(&input.source) else {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            };
            if input.amount <= 0 {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let acc = tx
                .get_by_pk("account", &Value::from(input.account_id))
                .map_err(map_kit_err)?
                .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
            let acc_kind = row_str(&acc, "kind").unwrap_or_default();
            if !is_retirement_or_education_kind(acc_kind) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            let notes = clean_opt(input.notes);
            let mut rec = Map::new();
            rec.insert("account_id".to_string(), Value::from(input.account_id));
            rec.insert(
                "contributed_on".to_string(),
                Value::from(input.contributed_on.to_string()),
            );
            rec.insert("tax_year".to_string(), Value::from(input.tax_year));
            rec.insert("amount".to_string(), Value::from(input.amount));
            rec.insert("source".to_string(), Value::from(input.source.as_str()));
            rec.insert(
                "notes".to_string(),
                notes.as_deref().map_or(Value::Null, Value::from),
            );
            rec.insert("version".to_string(), Value::from(1));

            let inserted = tx.insert("contribution_entry", rec).map_err(map_kit_err)?;
            let id = get_i64(&inserted, "id")
                .ok_or_else(|| BookError::Other("contribution_entry id missing".into()))?;

            let out = build_single_entry_row_in_txn(
                &tx,
                id,
                input.account_id,
                &acc,
                input.contributed_on,
                input.tax_year,
                input.amount,
                source,
                input.source,
                notes,
                1,
            )?;
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Updates an existing contribution ledger entry with optimistic concurrency.
        pub fn update_contribution_entry(
            &mut self,
            input: UpdateContributionEntry,
        ) -> Result<ContributionEntryRow, BookError> {
            validate_tax_year(input.tax_year)?;
            let Some(source) = contribution_source_from_str(&input.source) else {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            };
            if input.amount <= 0 {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let existing = tx
                .get_by_pk("contribution_entry", &Value::from(input.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| {
                    BookError::Other(format!("contribution_entry {} not found", input.id))
                })?;
            let current_version = get_i64(&existing, "version").unwrap_or(1);
            if current_version != input.expected_version {
                return Err(BookError::Conflict);
            }

            let acc = tx
                .get_by_pk("account", &Value::from(input.account_id))
                .map_err(map_kit_err)?
                .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
            let acc_kind = row_str(&acc, "kind").unwrap_or_default();
            if !is_retirement_or_education_kind(acc_kind) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            let next_ver = next_version(current_version)?;
            let notes = clean_opt(input.notes);
            let mut patch = Map::new();
            patch.insert("account_id".to_string(), Value::from(input.account_id));
            patch.insert(
                "contributed_on".to_string(),
                Value::from(input.contributed_on.to_string()),
            );
            patch.insert("tax_year".to_string(), Value::from(input.tax_year));
            patch.insert("amount".to_string(), Value::from(input.amount));
            patch.insert("source".to_string(), Value::from(input.source.as_str()));
            patch.insert(
                "notes".to_string(),
                notes.as_deref().map_or(Value::Null, Value::from),
            );
            patch.insert("version".to_string(), Value::from(next_ver));

            tx.update("contribution_entry", &Value::from(input.id), patch)
                .map_err(map_kit_err)?;

            let out = build_single_entry_row_in_txn(
                &tx,
                input.id,
                input.account_id,
                &acc,
                input.contributed_on,
                input.tax_year,
                input.amount,
                source,
                input.source,
                notes,
                next_ver,
            )?;
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Deletes a contribution ledger entry by id.
        pub fn delete_contribution_entry(&mut self, id: i64) -> Result<(), BookError> {
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "contribution_entry", id)?;
            tx.delete("contribution_entry", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }

        /// Computes the full Contributions & Limits overview for `tax_year` (`SPEC.md` section 14).
        pub fn contributions_overview(
            &self,
            tax_year: i32,
        ) -> Result<ContributionsOverview, BookError> {
            validate_tax_year(tax_year)?;
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let tx = db.begin().map_err(map_kit_err)?;
            let ctx = load_contrib_context(&tx)?;

            let starter_notice_visible = match tx
                .get_by_pk("contribution_starter_notice", &Value::from(tax_year))
                .map_err(map_kit_err)?
            {
                Some(row) => !get_bool(&row, "acknowledged"),
                None => true,
            };

            // Group per-account totals for this tax_year.
            let mut acc_totals: HashMap<i64, (i128, i128, i128)> = HashMap::new();
            for e in &ctx.entries {
                if e.tax_year != tax_year {
                    continue;
                }
                let totals = acc_totals.entry(e.account_id).or_default();
                match e.source {
                    Source::Employee => totals.0 += e.amount as i128,
                    Source::Employer => totals.1 += e.amount as i128,
                    Source::Rollover => totals.2 += e.amount as i128,
                }
            }

            // Collect every `(person_id, subtype_id)` key that has either a limit or an account,
            // and pre-group accounts by `(primary_owner_id, subtype_id)` for O(A+R+E) assembly.
            let mut keys: BTreeSet<(i64, i64)> = BTreeSet::new();
            for &(pid, sid, ty) in ctx.limits_by_key.keys() {
                if ty == tax_year {
                    keys.insert((pid, sid));
                }
            }
            let mut accounts_by_key: HashMap<(i64, i64), Vec<&AccountMeta>> = HashMap::new();
            for acc in ctx.accounts.values() {
                if let (Some(pid), Some(sid)) = (acc.primary_owner_id, acc.subtype_id) {
                    keys.insert((pid, sid));
                    accounts_by_key.entry((pid, sid)).or_default().push(acc);
                }
            }

            let mut rooms = Vec::with_capacity(keys.len());
            for (person_id, subtype_id) in keys {
                let person_name = ctx.people.get(&person_id).cloned().unwrap_or_default();
                let (account_kind, subtype_code, subtype_label) = ctx
                    .subtypes_by_id
                    .get(&subtype_id)
                    .map(|s| (s.account_kind.clone(), s.code.clone(), s.label.clone()))
                    .unwrap_or_default();

                let mut group_accounts: Vec<ContributionAccountSummary> = accounts_by_key
                    .get(&(person_id, subtype_id))
                    .map(Vec::as_slice)
                    .unwrap_or(&[])
                    .iter()
                    .map(|a| {
                        let (emp, emr, rol) = acc_totals.get(&a.id).copied().unwrap_or((0, 0, 0));
                        Ok(ContributionAccountSummary {
                            account_id: a.id,
                            account_name: a.name.clone(),
                            ytd_employee_minor: checked_i64(emp)?,
                            ytd_employer_minor: checked_i64(emr)?,
                            ytd_rollover_minor: checked_i64(rol)?,
                        })
                    })
                    .collect::<Result<Vec<_>, BookError>>()?;
                group_accounts.sort_by(|a, b| {
                    (&a.account_name, a.account_id).cmp(&(&b.account_name, b.account_id))
                });

                let emp_sum: i128 = group_accounts
                    .iter()
                    .map(|a| a.ytd_employee_minor as i128)
                    .sum();
                let emr_sum: i128 = group_accounts
                    .iter()
                    .map(|a| a.ytd_employer_minor as i128)
                    .sum();
                let rol_sum: i128 = group_accounts
                    .iter()
                    .map(|a| a.ytd_rollover_minor as i128)
                    .sum();
                let employee_used_minor = checked_i64(emp_sum)?;
                let employer_total_minor = checked_i64(emr_sum)?;
                let rollover_total_minor = checked_i64(rol_sum)?;

                let limit_rec = ctx.limits_by_key.get(&(person_id, subtype_id, tax_year));
                let (
                    limit_id,
                    limit_amount,
                    limit_note,
                    limit_seeded,
                    remaining_room_minor,
                    percent_used_bps,
                    at_90_percent,
                    at_100_percent,
                    over_limit,
                ) = if let Some(lim) = limit_rec {
                    let rem = remaining_room_from_map(
                        lim.limit_amount,
                        &ctx.employee_used_by_key,
                        PersonId(person_id),
                        SubtypeId(subtype_id),
                        tax_year,
                    );
                    let (pct_bps, at_90, at_100, over) =
                        room_thresholds(lim.limit_amount, employee_used_minor);
                    (
                        Some(lim.id),
                        Some(lim.limit_amount),
                        lim.note.clone(),
                        lim.seeded,
                        Some(rem),
                        pct_bps,
                        at_90,
                        at_100,
                        over,
                    )
                } else {
                    (None, None, None, false, None, None, false, false, false)
                };

                rooms.push(ContributionRoomRow {
                    person_id,
                    person_name,
                    subtype_id,
                    account_kind,
                    subtype_code,
                    subtype_label,
                    tax_year,
                    limit_id,
                    limit_amount,
                    limit_note,
                    limit_seeded,
                    employee_used_minor,
                    employer_total_minor,
                    rollover_total_minor,
                    remaining_room_minor,
                    percent_used_bps,
                    at_90_percent,
                    at_100_percent,
                    over_limit,
                    accounts: group_accounts,
                });
            }
            rooms.sort_by(|a, b| {
                (
                    &a.person_name,
                    &a.account_kind,
                    &a.subtype_label,
                    a.person_id,
                    a.subtype_id,
                )
                    .cmp(&(
                        &b.person_name,
                        &b.account_kind,
                        &b.subtype_label,
                        b.person_id,
                        b.subtype_id,
                    ))
            });

            let mut limits: Vec<ContributionLimitRow> = ctx
                .limits_by_key
                .values()
                .filter(|l| l.tax_year == tax_year)
                .map(|l| build_limit_row(l, &ctx))
                .collect();
            limits.sort_by(|a, b| {
                (&a.person_name, &a.account_kind, &a.subtype_label, a.id).cmp(&(
                    &b.person_name,
                    &b.account_kind,
                    &b.subtype_label,
                    b.id,
                ))
            });

            let mut entries: Vec<ContributionEntryRow> = ctx
                .entries
                .iter()
                .filter(|e| e.tax_year == tax_year)
                .map(|e| build_entry_row(e, &ctx))
                .collect();
            entries.sort_by(|a, b| {
                b.contributed_on
                    .cmp(&a.contributed_on)
                    .then_with(|| b.id.cmp(&a.id))
            });

            Ok(ContributionsOverview {
                tax_year,
                starter_notice_visible,
                rooms,
                limits,
                entries,
            })
        }
    }
}

#[cfg(feature = "engine")]
pub(crate) use engine_contributions::{
    compute_account_contribution_stats_with_known_in_txn, compute_agenda_contribution_rooms_in_txn,
    seed_starter_limits_for_person_in_txn, KnownAccountForContrib,
};
