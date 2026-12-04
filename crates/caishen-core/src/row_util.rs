use std::borrow::Cow;
use std::collections::HashMap;
use std::time::{SystemTime, UNIX_EPOCH};

use mongreldb_kit::{Row, Transaction};
use serde_json::{Map, Value};

use crate::book::{map_kit_err, note_balance_observation_table_scan};
use crate::money::MoneyError;
use crate::schema::CADENCE_NAMES;
use crate::time::Date;
use crate::{BookError, ConstraintKind, OwnerSummary};

/// Borrows a string column value from a Kit row without allocating.
#[inline]
pub(crate) fn row_str<'a>(row: &'a Row, col: &str) -> Option<&'a str> {
    row.values.get(col).and_then(Value::as_str)
}

/// Extracts an owned `Option<String>` column value from a Kit row.
#[inline]
pub(crate) fn row_opt_str(row: &Row, col: &str) -> Option<String> {
    row_str(row, col).map(ToOwned::to_owned)
}

/// Extracts a string column value from a Kit row, defaulting to empty string if missing or null.
#[inline]
pub(crate) fn row_str_or_empty(row: &Row, col: &str) -> String {
    row_str(row, col).unwrap_or_default().to_string()
}

/// Extracts a required borrowed string column from a Kit row, returning a structured error if missing.
#[inline]
pub(crate) fn row_req_str<'a>(row: &'a Row, table: &str, col: &str) -> Result<&'a str, BookError> {
    row_str(row, col).ok_or_else(|| BookError::Other(format!("{table}.{col} missing")))
}

/// Returns `true` when `col` holds a non-empty string value, without copying the string to the heap.
///
/// Preferred for computing `has_*` flags on encrypted secret columns so decrypted secrets are never
/// unnecessarily cloned into temporary `String`s.
#[inline]
pub(crate) fn row_has_nonempty_str(row: &Row, col: &str) -> bool {
    row_str(row, col).is_some_and(|s| !s.is_empty())
}

/// Extracts an `Option<i64>` column value from a Kit row.
#[inline]
pub(crate) fn row_i64(row: &Row, col: &str) -> Option<i64> {
    row.values.get(col).and_then(Value::as_i64)
}

/// Extracts a required `i64` column value from a Kit row, returning a structured error if missing.
#[inline]
pub(crate) fn row_req_i64(row: &Row, table: &str, col: &str) -> Result<i64, BookError> {
    row_i64(row, col).ok_or_else(|| BookError::Other(format!("{table}.{col} missing")))
}

/// Extracts an `Option<bool>` column value from a Kit row.
#[inline]
pub(crate) fn row_opt_bool(row: &Row, col: &str) -> Option<bool> {
    row.values.get(col).and_then(Value::as_bool)
}

/// Extracts a `bool` column value from a Kit row, defaulting to `false`.
#[inline]
pub(crate) fn row_bool(row: &Row, col: &str) -> bool {
    row_opt_bool(row, col).unwrap_or(false)
}

/// Extracts a `bool` column value from a Kit row, defaulting to `default`.
#[inline]
pub(crate) fn row_bool_or(row: &Row, col: &str, default: bool) -> bool {
    row_opt_bool(row, col).unwrap_or(default)
}

/// Extracts an optional civil ISO date (`YYYY-MM-DD`) column, returning `None` if absent or malformed.
#[inline]
pub(crate) fn row_opt_date(row: &Row, col: &str) -> Option<Date> {
    row_str(row, col).and_then(Date::parse_iso)
}

/// Strictly parses an optional civil ISO date (`YYYY-MM-DD`) column, returning an error on
/// non-null malformed or non-string values.
pub(crate) fn row_parse_date(row: &Row, col: &str) -> Result<Option<Date>, BookError> {
    match row.values.get(col) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Date::parse_iso(s)
            .map(Some)
            .ok_or_else(|| BookError::Other(format!("invalid date in column {col}: {s}"))),
        _ => Err(BookError::Other(format!("non-string date in column {col}"))),
    }
}

/// Trims an optional owned string, converting blank strings to `None`.
pub(crate) fn clean_opt(value: Option<String>) -> Option<String> {
    value.and_then(|s| {
        let trimmed = s.trim();
        if trimmed.is_empty() {
            None
        } else if trimmed.len() == s.len() {
            Some(s)
        } else {
            Some(trimmed.to_string())
        }
    })
}

/// Trims an optional borrowed string slice, converting blank strings to `None`.
pub(crate) fn clean_opt_ref(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
}

/// Extracts the last 4 non-whitespace Unicode characters of `raw`, returning `None` if blank.
pub(crate) fn derive_last4(raw: &str) -> Option<String> {
    let mut rev_chars = ['\0'; 4];
    let mut count = 0usize;
    for ch in raw.chars().rev().filter(|c| !c.is_whitespace()) {
        rev_chars[count] = ch;
        count += 1;
        if count == 4 {
            break;
        }
    }
    if count == 0 {
        return None;
    }
    let mut out = String::with_capacity(count * 4);
    for ch in rev_chars[..count].iter().rev() {
        out.push(*ch);
    }
    Some(out)
}

/// Inserts a trimmed optional string into a Kit JSON row map (`Value::Null` when blank/absent).
pub(crate) fn put_opt_str(map: &mut Map<String, Value>, key: &str, value: Option<String>) {
    match clean_opt(value) {
        Some(v) => {
            map.insert(key.to_string(), Value::from(v));
        }
        None => {
            map.insert(key.to_string(), Value::Null);
        }
    }
}

/// Inserts an optional `i64` into a Kit JSON row map (`Value::Null` when absent).
pub(crate) fn put_opt_i64(map: &mut Map<String, Value>, key: &str, value: Option<i64>) {
    match value {
        Some(v) => {
            map.insert(key.to_string(), Value::from(v));
        }
        None => {
            map.insert(key.to_string(), Value::Null);
        }
    }
}

/// Inserts an optional civil [`Date`] formatted as `YYYY-MM-DD` (`Value::Null` when absent).
pub(crate) fn put_opt_date(map: &mut Map<String, Value>, key: &str, value: Option<Date>) {
    match value {
        Some(d) => {
            map.insert(key.to_string(), Value::from(d.to_string()));
        }
        None => {
            map.insert(key.to_string(), Value::Null);
        }
    }
}

/// Converts an `i128` minor-unit total back into `i64`, returning [`MoneyError::Overflow`] on overflow.
#[inline]
pub(crate) fn checked_i64(val: i128) -> Result<i64, BookError> {
    i64::try_from(val).map_err(|_| BookError::Money(MoneyError::Overflow))
}

/// Checked monotonic optimistic-concurrency version increment (`current + 1`).
#[inline]
pub(crate) fn next_version(current: i64) -> Result<i64, BookError> {
    current
        .checked_add(1)
        .ok_or(BookError::Money(MoneyError::Overflow))
}

/// Validates an optional cadence string against [`CADENCE_NAMES`], trimming blanks to `None`.
pub(crate) fn validate_opt_cadence(cadence: Option<&str>) -> Result<Option<String>, BookError> {
    match clean_opt_ref(cadence) {
        None => Ok(None),
        Some(c) if CADENCE_NAMES.contains(&c.as_str()) => Ok(Some(c)),
        Some(_) => Err(BookError::InvalidConstraint(ConstraintKind::Validation)),
    }
}

/// Rejects negative optional amounts (`val < 0`).
#[inline]
pub(crate) fn validate_opt_nonneg(val: Option<i64>) -> Result<(), BookError> {
    if let Some(v) = val {
        if v < 0 {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
    }
    Ok(())
}

/// Generic dated valuation observation (`property_value_observation`,
/// `policy_cash_value_observation`, `vehicle_value_observation`).
#[derive(Debug, Clone)]
pub(crate) struct DatedAmountObservation {
    pub id: i64,
    pub amount: Option<i64>,
    pub as_of: Date,
    pub recorded_at: i64,
}

pub(crate) type DatedObservationMap = HashMap<i64, Vec<DatedAmountObservation>>;

/// Loads dated amount observations grouped by `parent_col` and sorted ascending by
/// `(as_of, recorded_at, id)`. Returns an empty map if `table` is absent.
pub(crate) fn load_dated_observations(
    tx: &Transaction<'_>,
    table: &str,
    parent_col: &str,
) -> Result<DatedObservationMap, BookError> {
    let rows = match tx.all_rows(table) {
        Ok(rows) => rows,
        Err(_) => return Ok(HashMap::new()),
    };
    let mut by_parent: DatedObservationMap = HashMap::new();
    for row in rows {
        let (Some(id), Some(parent_id)) = (row_i64(&row, "id"), row_i64(&row, parent_col)) else {
            continue;
        };
        let Some(as_of) = row_parse_date(&row, "as_of")? else {
            continue;
        };
        by_parent
            .entry(parent_id)
            .or_default()
            .push(DatedAmountObservation {
                id,
                amount: row_i64(&row, "amount"),
                as_of,
                recorded_at: row_i64(&row, "recorded_at").unwrap_or(0),
            });
    }
    for list in by_parent.values_mut() {
        list.sort_by_key(|o| (o.as_of, o.recorded_at, o.id));
    }
    Ok(by_parent)
}

/// Looks up the latest `(amount, as_of)` observation on or before `target_date` in O(1) for the
/// current date and O(log k) for historical dates.
pub(crate) fn latest_dated_amount_as_of(
    observations: &DatedObservationMap,
    parent_id: i64,
    target_date: Date,
) -> (Option<i64>, Option<Date>) {
    let Some(list) = observations.get(&parent_id) else {
        return (None, None);
    };
    let Some(last) = list.last() else {
        return (None, None);
    };
    if last.as_of <= target_date {
        return (last.amount, Some(last.as_of));
    }
    let idx = list.partition_point(|o| o.as_of <= target_date);
    if idx == 0 {
        (None, None)
    } else {
        let obs = &list[idx - 1];
        (obs.amount, Some(obs.as_of))
    }
}

/// Computes a strictly monotonic microsecond `recorded_at` timestamp for `table`.
pub(crate) fn next_recorded_at_for(tx: &Transaction<'_>, table: &str) -> Result<i64, BookError> {
    if table == "balance_observation" {
        note_balance_observation_table_scan();
    }
    let now_micros = now_unix_micros();
    let max_existing = tx
        .all_rows(table)
        .map_err(map_kit_err)?
        .into_iter()
        .filter_map(|row| row_i64(&row, "recorded_at"))
        .max()
        .unwrap_or(0);
    Ok(now_micros.max(max_existing.saturating_add(1)))
}

/// Monotonic `recorded_at` cursor. The first [`RecordedAtSeq::next`] scans `table` once.
/// Later calls add 1 and do not scan. [`RecordedAtSeq::from_max_recorded_at`] skips the scan
/// when the caller already knows the table-wide maximum.
pub(crate) struct RecordedAtSeq {
    table: &'static str,
    next: Option<i64>,
}

impl RecordedAtSeq {
    pub(crate) fn new(table: &'static str) -> Self {
        Self { table, next: None }
    }

    /// Seeds the next timestamp from a known table-wide max without scanning.
    pub(crate) fn from_max_recorded_at(table: &'static str, max_recorded_at: i64) -> Self {
        Self {
            table,
            next: Some(now_unix_micros().max(max_recorded_at.saturating_add(1))),
        }
    }

    pub(crate) fn next(&mut self, tx: &Transaction<'_>) -> Result<i64, BookError> {
        if let Some(value) = self.next {
            self.next = Some(value.saturating_add(1));
            return Ok(value);
        }
        let seeded = next_recorded_at_for(tx, self.table)?;
        self.next = Some(seeded.saturating_add(1));
        Ok(seeded)
    }
}

/// Shared owner join entry (`account_owner`, `property_owner`, `policy_owner`).
#[derive(Debug, Clone, Copy)]
pub(crate) struct OwnerEntry {
    pub position: i64,
    pub person_id: i64,
    pub share_weight: i64,
}

pub(crate) type OwnerEntriesByParent = HashMap<i64, Vec<OwnerEntry>>;

/// Loads owner join rows from `table` grouped by `fk_col` and sorted ascending by
/// `(position, person_id)`. Returns an empty map if `table` does not exist yet.
pub(crate) fn load_owner_entries(
    tx: &Transaction<'_>,
    table: &str,
    fk_col: &str,
) -> Result<OwnerEntriesByParent, BookError> {
    let rows = match tx.all_rows(table) {
        Ok(rows) => rows,
        Err(_) => return Ok(HashMap::new()),
    };
    let mut map: OwnerEntriesByParent = HashMap::new();
    for row in rows {
        let (Some(parent_id), Some(person_id)) = (row_i64(&row, fk_col), row_i64(&row, "person_id"))
        else {
            continue;
        };
        map.entry(parent_id).or_default().push(OwnerEntry {
            position: row_i64(&row, "position").unwrap_or(0),
            person_id,
            share_weight: row_i64(&row, "share_weight").unwrap_or(1),
        });
    }
    for owners in map.values_mut() {
        owners.sort_by_key(|o| (o.position, o.person_id));
    }
    Ok(map)
}

/// Loads sorted [`OwnerEntry`] rows for one parent record from `table`, avoiding a full-book map.
pub(crate) fn load_owner_entries_for_parent(
    tx: &Transaction<'_>,
    table: &str,
    fk_col: &str,
    parent_id: i64,
) -> Result<Vec<OwnerEntry>, BookError> {
    let mut entries = Vec::new();
    for row in tx.all_rows(table).map_err(map_kit_err)? {
        if row_i64(&row, fk_col) != Some(parent_id) {
            continue;
        }
        let Some(person_id) = row_i64(&row, "person_id") else {
            continue;
        };
        entries.push(OwnerEntry {
            position: row_i64(&row, "position").unwrap_or(0),
            person_id,
            share_weight: row_i64(&row, "share_weight").unwrap_or(1),
        });
    }
    entries.sort_by_key(|o| (o.position, o.person_id));
    Ok(entries)
}

/// Loads `(owner_ids, owners, is_joint)` display summaries for one parent record by PK-fetching
/// only its owners from `person`.
pub(crate) fn load_owner_summaries_for_parent(
    tx: &Transaction<'_>,
    table: &str,
    fk_col: &str,
    parent_id: i64,
) -> Result<(Vec<i64>, Vec<OwnerSummary>, bool), BookError> {
    let entries = load_owner_entries_for_parent(tx, table, fk_col, parent_id)?;
    let mut owner_ids = Vec::with_capacity(entries.len());
    let mut owners = Vec::with_capacity(entries.len());
    for o in entries {
        owner_ids.push(o.person_id);
        let person = tx
            .get_by_pk("person", &Value::from(o.person_id))
            .map_err(map_kit_err)?;
        let (preferred_name, color) = match person {
            Some(ref p) => (row_str_or_empty(p, "preferred_name"), row_opt_str(p, "color")),
            None => (String::new(), None),
        };
        owners.push(OwnerSummary {
            person_id: o.person_id,
            preferred_name,
            color,
            position: o.position,
            share_weight: o.share_weight,
        });
    }
    let is_joint = owner_ids.len() > 1;
    Ok((owner_ids, owners, is_joint))
}

/// Finds the primary owner (`person_id` with minimal `(position, person_id)`) for one parent
/// record without building a full-book map.
pub(crate) fn load_primary_owner_for_parent(
    tx: &Transaction<'_>,
    table: &str,
    fk_col: &str,
    parent_id: i64,
) -> Result<Option<i64>, BookError> {
    let mut best: Option<(i64, i64)> = None;
    for row in tx.all_rows(table).map_err(map_kit_err)? {
        if row_i64(&row, fk_col) != Some(parent_id) {
            continue;
        }
        let Some(person_id) = row_i64(&row, "person_id") else {
            continue;
        };
        let key = (row_i64(&row, "position").unwrap_or(0), person_id);
        if best.is_none_or(|prev| key < prev) {
            best = Some(key);
        }
    }
    Ok(best.map(|(_, pid)| pid))
}

/// Loads the primary owner (`person_id` with minimal `(position, person_id)`) for each parent row
/// in `table` in a single O(N) pass without allocating per-parent `Vec`s.
pub(crate) fn load_primary_owners(
    tx: &Transaction<'_>,
    table: &str,
    fk_col: &str,
) -> Result<HashMap<i64, i64>, BookError> {
    let rows = match tx.all_rows(table) {
        Ok(rows) => rows,
        Err(_) => return Ok(HashMap::new()),
    };
    let mut best: HashMap<i64, (i64, i64)> = HashMap::new();
    for row in rows {
        let (Some(parent_id), Some(person_id)) = (row_i64(&row, fk_col), row_i64(&row, "person_id"))
        else {
            continue;
        };
        let key = (row_i64(&row, "position").unwrap_or(0), person_id);
        match best.get_mut(&parent_id) {
            Some(prev) if key < *prev => *prev = key,
            Some(_) => {}
            None => {
                best.insert(parent_id, key);
            }
        }
    }
    Ok(best.into_iter().map(|(id, (_, pid))| (id, pid)).collect())
}

/// Loads the latest `(miles, as_of)` odometer reading on or before `as_of` for each vehicle.
/// Returns an empty map if `vehicle_odometer` does not exist yet.
pub(crate) fn load_latest_vehicle_odometers(
    tx: &Transaction<'_>,
    as_of: Date,
) -> Result<HashMap<i64, (i64, Date)>, BookError> {
    let rows = match tx.all_rows("vehicle_odometer") {
        Ok(rows) => rows,
        Err(_) => return Ok(HashMap::new()),
    };
    let mut latest: HashMap<i64, (Date, i64, i64, i64)> = HashMap::new();
    for row in rows {
        let (Some(id), Some(veh_id), Some(miles)) = (
            row_i64(&row, "id"),
            row_i64(&row, "vehicle_id"),
            row_i64(&row, "miles"),
        ) else {
            continue;
        };
        let Some(obs_date) = row_parse_date(&row, "as_of")? else {
            continue;
        };
        if obs_date > as_of {
            continue;
        }
        let rec = row_i64(&row, "recorded_at").unwrap_or(0);
        let replace = match latest.get(&veh_id) {
            None => true,
            Some(&(d, r, oid, _)) => (obs_date, rec, id) > (d, r, oid),
        };
        if replace {
            latest.insert(veh_id, (obs_date, rec, id, miles));
        }
    }
    Ok(latest
        .into_iter()
        .map(|(vid, (d, _, _, m))| (vid, (m, d)))
        .collect())
}

/// Builds `(owner_ids, owners, is_joint)` display summaries from sorted [`OwnerEntry`] slices.
pub(crate) fn build_owner_summaries(
    entries: &[OwnerEntry],
    people: &HashMap<i64, (String, Option<String>)>,
) -> (Vec<i64>, Vec<OwnerSummary>, bool) {
    let mut owner_ids = Vec::with_capacity(entries.len());
    let mut owners = Vec::with_capacity(entries.len());
    for o in entries {
        owner_ids.push(o.person_id);
        let (preferred_name, color) = people.get(&o.person_id).cloned().unwrap_or_default();
        owners.push(OwnerSummary {
            person_id: o.person_id,
            preferred_name,
            color,
            position: o.position,
            share_weight: o.share_weight,
        });
    }
    let is_joint = owner_ids.len() > 1;
    (owner_ids, owners, is_joint)
}

/// Computes a single person's exact joint-ownership share of `amount` using the same truncation
/// and remainder-to-primary-owner rule as [`crate::money::split_joint`], without heap allocations.
pub(crate) fn owner_share_for_person(
    amount: i64,
    owners: &[OwnerEntry],
    person_id: Option<i64>,
) -> Result<i64, BookError> {
    let Some(pid) = person_id else {
        return Ok(amount);
    };
    if owners.is_empty() {
        return Err(BookError::Money(MoneyError::BadRatio));
    }
    if owners.len() == 1 && owners[0].person_id == pid && owners[0].share_weight > 0 {
        return Ok(amount);
    }
    let mut total_weight: i128 = 0;
    let mut target_idx: Option<usize> = None;
    for (idx, owner) in owners.iter().enumerate() {
        if owner.share_weight <= 0 {
            return Err(BookError::Money(MoneyError::BadRatio));
        }
        total_weight += i128::from(owner.share_weight);
        if target_idx.is_none() && owner.person_id == pid {
            target_idx = Some(idx);
        }
    }
    let Some(idx) = target_idx else {
        return Ok(0);
    };
    let total = i128::from(amount);
    if idx == 0 {
        let mut sum: i128 = 0;
        let mut primary_part: i128 = 0;
        for (i, owner) in owners.iter().enumerate() {
            let part = (total * i128::from(owner.share_weight)) / total_weight;
            let _ = i64::try_from(part).map_err(|_| MoneyError::Overflow)?;
            if i == 0 {
                primary_part = part;
            }
            sum += part;
        }
        let leftover = total - sum;
        let primary = primary_part
            .checked_add(leftover)
            .ok_or(MoneyError::Overflow)?;
        Ok(i64::try_from(primary).map_err(|_| MoneyError::Overflow)?)
    } else {
        let part = (total * i128::from(owners[idx].share_weight)) / total_weight;
        Ok(i64::try_from(part).map_err(|_| MoneyError::Overflow)?)
    }
}

/// Returns current Unix timestamp in seconds, clamped to `i64::MAX`.
pub(crate) fn now_unix_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs().min(i64::MAX as u64) as i64)
        .unwrap_or(0)
}

/// Returns current Unix timestamp in microseconds, clamped to `i64::MAX`.
pub(crate) fn now_unix_micros() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_micros().min(i64::MAX as u128) as i64)
        .unwrap_or(0)
}

/// Loads `person.id -> person.preferred_name` for every row in `person`.
pub(crate) fn load_people_names(tx: &Transaction<'_>) -> Result<HashMap<i64, String>, BookError> {
    let rows = tx.all_rows("person").map_err(map_kit_err)?;
    let mut map = HashMap::with_capacity(rows.len());
    for row in rows {
        if let Some(id) = row_i64(&row, "id") {
            map.insert(id, row_str_or_empty(&row, "preferred_name"));
        }
    }
    Ok(map)
}

/// Loads `person.id -> (person.preferred_name, person.color)` for every row in `person`.
pub(crate) fn load_people_display(
    tx: &Transaction<'_>,
) -> Result<HashMap<i64, (String, Option<String>)>, BookError> {
    let rows = tx.all_rows("person").map_err(map_kit_err)?;
    let mut map = HashMap::with_capacity(rows.len());
    for row in rows {
        if let Some(id) = row_i64(&row, "id") {
            map.insert(
                id,
                (
                    row_str_or_empty(&row, "preferred_name"),
                    row_opt_str(&row, "color"),
                ),
            );
        }
    }
    Ok(map)
}

/// Finds an existing `institution` row matching `name` case-insensitively (trimmed), or inserts a
/// new `institution` row and returns its primary key.
pub(crate) fn upsert_institution_by_name(
    tx: &mut Transaction<'_>,
    name: &str,
) -> Result<i64, BookError> {
    let trimmed = name.trim();
    let trimmed_is_ascii = trimmed.is_ascii();
    let needle_lower = (!trimmed_is_ascii).then(|| trimmed.to_lowercase());
    for row in tx.all_rows("institution").map_err(map_kit_err)? {
        if let Some(existing) = row_str(&row, "name") {
            let ex_trim = existing.trim();
            let matches = if trimmed_is_ascii && ex_trim.is_ascii() {
                ex_trim.eq_ignore_ascii_case(trimmed)
            } else {
                let needle = match needle_lower.as_deref() {
                    Some(s) => Cow::Borrowed(s),
                    None => Cow::Owned(trimmed.to_lowercase()),
                };
                ex_trim.to_lowercase() == needle.as_ref()
            };
            if matches {
                return Ok(row_i64(&row, "id").unwrap_or(0));
            }
        }
    }
    let mut rec = Map::new();
    rec.insert("name".to_string(), Value::from(trimmed));
    let inserted = tx.insert("institution", rec).map_err(map_kit_err)?;
    row_req_i64(&inserted, "institution", "id")
}

#[cfg(test)]
mod tests {
    use super::{
        clean_opt, clean_opt_ref, derive_last4, latest_dated_amount_as_of,
        owner_share_for_person, DatedAmountObservation, DatedObservationMap, OwnerEntry,
    };
    use crate::money::{split_joint, MoneyError};
    use crate::time::Date;
    use crate::BookError;

    #[test]
    fn derive_last4_takes_trailing_non_whitespace_chars() {
        assert_eq!(derive_last4("4111 1111 1111 1234").as_deref(), Some("1234"));
        assert_eq!(derive_last4("1234"), Some("1234".to_string()));
        assert_eq!(derive_last4("7").as_deref(), Some("7"));
        // Fewer than 4 non-whitespace characters returns all of them, in original order.
        assert_eq!(derive_last4(" ab "), Some("ab".to_string()));
        // Multi-byte characters count as one character each, not one byte each.
        assert_eq!(derive_last4("a฿cd").as_deref(), Some("a฿cd"));
        assert_eq!(derive_last4("   \t\n "), None);
        assert_eq!(derive_last4(""), None);
    }

    #[test]
    fn clean_opt_trims_and_maps_blanks_to_none() {
        assert_eq!(clean_opt(None), None);
        assert_eq!(clean_opt(Some("   ".to_string())), None);
        assert_eq!(clean_opt(Some(String::new())), None);
        assert_eq!(clean_opt(Some("abc".to_string())), Some("abc".to_string()));
        assert_eq!(clean_opt(Some("  abc  ".to_string())), Some("abc".to_string()));

        assert_eq!(clean_opt_ref(None), None);
        assert_eq!(clean_opt_ref(Some("  ")), None);
        assert_eq!(clean_opt_ref(Some("abc")), Some("abc".to_string()));
        assert_eq!(clean_opt_ref(Some(" abc ")), Some("abc".to_string()));
    }

    #[test]
    fn latest_dated_amount_as_of_picks_newest_observation_not_after_target() {
        let obs = |id: i64, day: u8, amount: Option<i64>| DatedAmountObservation {
            id,
            amount,
            as_of: Date::from_ymd(2026, 3, day),
            recorded_at: id,
        };
        let mut map: DatedObservationMap = DatedObservationMap::new();
        map.insert(
            7,
            vec![
                obs(1, 1, Some(100)),
                obs(2, 10, Some(200)),
                obs(3, 20, None),
            ],
        );

        let d = |day: u8| Date::from_ymd(2026, 3, day);
        // Before the earliest observation there is nothing to report.
        assert_eq!(
            latest_dated_amount_as_of(&map, 7, Date::from_ymd(2026, 2, 28)),
            (None, None)
        );
        // Exactly on, between, and after observations.
        assert_eq!(latest_dated_amount_as_of(&map, 7, d(5)), (Some(100), Some(d(1))));
        assert_eq!(latest_dated_amount_as_of(&map, 7, d(10)), (Some(200), Some(d(10))));
        assert_eq!(latest_dated_amount_as_of(&map, 7, d(15)), (Some(200), Some(d(10))));
        // The newest observation has an unknown amount, which is still reported as the as-of date.
        assert_eq!(latest_dated_amount_as_of(&map, 7, d(31)), (None, Some(d(20))));
        // Unknown parent and empty list both yield no observation.
        assert_eq!(latest_dated_amount_as_of(&map, 99, d(15)), (None, None));
        assert_eq!(
            latest_dated_amount_as_of(&DatedObservationMap::new(), 7, d(15)),
            (None, None)
        );
    }

    #[test]
    fn owner_share_for_person_matches_split_joint_exactly() {
        let owners = [
            OwnerEntry {
                position: 0,
                person_id: 10,
                share_weight: 2,
            },
            OwnerEntry {
                position: 1,
                person_id: 20,
                share_weight: 1,
            },
            OwnerEntry {
                position: 2,
                person_id: 30,
                share_weight: 2,
            },
        ];
        let weights = [2, 1, 2];
        for amount in [0, 1, -1, 100, -100, 101, -101, 999_999, i64::MAX, i64::MIN] {
            let expected = split_joint(amount, &weights).unwrap();
            assert_eq!(owner_share_for_person(amount, &owners, None).unwrap(), amount);
            for (idx, owner) in owners.iter().enumerate() {
                assert_eq!(
                    owner_share_for_person(amount, &owners, Some(owner.person_id)).unwrap(),
                    expected[idx],
                    "mismatch for amount={amount}, idx={idx}"
                );
            }
            assert_eq!(
                owner_share_for_person(amount, &owners, Some(999)).unwrap(),
                0
            );
        }

        let bad_owners = [OwnerEntry {
            position: 0,
            person_id: 10,
            share_weight: 0,
        }];
        assert_eq!(
            owner_share_for_person(100, &bad_owners, Some(10)).err(),
            Some(BookError::Money(MoneyError::BadRatio))
        );
    }
}
