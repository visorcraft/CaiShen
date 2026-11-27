use serde::{Deserialize, Serialize};

use crate::money::MoneyError;
use crate::time::Date;

/// Net-worth bucket for accounts and property.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Bucket {
    Cash,
    Invested,
    Retirement,
    RealEstate,
    OtherAsset,
    Liability,
}

impl Bucket {
    pub const fn as_str(self) -> &'static str {
        match self {
            Bucket::Cash => "cash",
            Bucket::Invested => "invested",
            Bucket::Retirement => "retirement",
            Bucket::RealEstate => "real_estate",
            Bucket::OtherAsset => "other_asset",
            Bucket::Liability => "liability",
        }
    }

    pub fn from_str_name(value: &str) -> Option<Self> {
        match value {
            "cash" => Some(Bucket::Cash),
            "invested" => Some(Bucket::Invested),
            "retirement" => Some(Bucket::Retirement),
            "real_estate" => Some(Bucket::RealEstate),
            "other_asset" => Some(Bucket::OtherAsset),
            "liability" => Some(Bucket::Liability),
            _ => None,
        }
    }
}

/// Origin of a stored net-worth snapshot.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SnapshotOrigin {
    Computed,
    Imported,
}

impl SnapshotOrigin {
    pub const fn as_str(self) -> &'static str {
        match self {
            SnapshotOrigin::Computed => "computed",
            SnapshotOrigin::Imported => "imported",
        }
    }

    pub fn from_str_name(value: &str) -> Option<Self> {
        match value {
            "computed" => Some(SnapshotOrigin::Computed),
            "imported" => Some(SnapshotOrigin::Imported),
            _ => None,
        }
    }
}

/// Pure contributor attributes evaluated for a snapshot on a given date.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContributorInput {
    pub opened_on: Option<Date>,
    pub closed_on: Option<Date>,
    pub is_debt: bool,
    pub counts_toward_net_worth: bool,
    pub business: bool,
    pub balance_minor: Option<i64>,
}

/// Whether an account or property contributes to a snapshot, is excluded, or creates a gap.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ContributorStatus {
    Included,
    Excluded,
    GapUnknownBalance,
}

/// Policy decision for whether a snapshot on a date should be replaced or kept frozen.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SnapshotWriteAction {
    ReplaceComputed { revised: bool },
    KeepFrozen,
}

/// One gap row recorded on a snapshot for an unknown balance or missing quote.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SnapshotGapRow {
    pub account_id: Option<i64>,
    pub property_id: Option<i64>,
    pub reason: String,
}

/// One exchange-rate quote copied onto a computed snapshot.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SnapshotQuoteRow {
    pub base_code: String,
    pub quote_currency: String,
    pub numerator: i64,
    pub denominator: i64,
    pub quote_as_of: Date,
}

/// Full materialized view of a stored net-worth snapshot.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SnapshotDetail {
    pub id: i64,
    pub as_of: Date,
    pub origin: SnapshotOrigin,
    pub revised: bool,
    pub include_entities: bool,
    pub unallocated: i64,
    pub buckets: Vec<(String, i64)>,
    pub total_minor: i64,
    pub gaps: Vec<SnapshotGapRow>,
    pub quotes: Vec<SnapshotQuoteRow>,
}

/// Live net-worth calculation under the active person and `include_entities` view filters.
///
/// Never mutates stored household snapshots (`SPEC.md` section 10).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LiveNetWorth {
    pub as_of: Date,
    pub person_id: Option<i64>,
    pub include_entities: bool,
    pub buckets: Vec<(String, i64)>,
    pub total_minor: i64,
    pub gaps: Vec<SnapshotGapRow>,
}

/// Returns `true` for debt account kinds whose balance always reduces net worth and cannot be
/// excluded by a switch.
pub fn is_debt_kind(kind: &str) -> bool {
    matches!(kind, "credit_card" | "loan")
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

#[cfg(feature = "engine")]
mod engine_snapshot {
    use std::collections::{BTreeMap, HashMap};

    use mongreldb_kit::{Database, Expr, Literal, Query, Row, Select, Transaction};
    use serde_json::{Map, Value};

    use crate::book::{load_settings_in_txn, map_kit_err, Book};
    use crate::money::{convert_minor, minor_ratio, split_joint, MoneyError};
    use crate::time::Date;
    use crate::BookError;

    use super::{
        contributor_status, is_debt_kind, signed_bucket_contribution, snapshot_write_action,
        Bucket, ContributorInput, ContributorStatus, LiveNetWorth, SnapshotDetail, SnapshotGapRow,
        SnapshotOrigin, SnapshotQuoteRow, SnapshotWriteAction,
    };

    #[derive(Debug, Clone)]
    pub(crate) struct QuoteRecord {
        pub id: i64,
        pub base_code: String,
        pub quote_currency: String,
        pub numerator: i64,
        pub denominator: i64,
        pub as_of: Date,
    }

    #[derive(Debug, Clone)]
    pub(crate) struct ObservationRecord {
        pub id: i64,
        pub account_id: i64,
        pub amount: Option<i64>,
        pub as_of: Date,
        pub recorded_at: i64,
    }

    pub(crate) fn parse_row_date(row: &Row, col: &str) -> Result<Option<Date>, BookError> {
        match row.values.get(col) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) => Date::parse_iso(s)
                .map(Some)
                .ok_or_else(|| BookError::Other(format!("invalid date in column {col}: {s}"))),
            _ => Err(BookError::Other(format!("non-string date in column {col}"))),
        }
    }

    pub(crate) fn load_currency_scales(
        tx: &Transaction<'_>,
    ) -> Result<HashMap<String, u32>, BookError> {
        let rows = tx.all_rows("currency").map_err(map_kit_err)?;
        let mut map = HashMap::with_capacity(rows.len());
        for row in rows {
            let code = row
                .values
                .get("code")
                .and_then(Value::as_str)
                .ok_or_else(|| BookError::Other("currency.code missing".to_string()))?;
            let scale = row
                .values
                .get("scale")
                .and_then(Value::as_i64)
                .ok_or_else(|| BookError::Other("currency.scale missing".to_string()))?;
            let scale_u32 = u32::try_from(scale).map_err(|_| MoneyError::BadRatio)?;
            map.insert(code.to_string(), scale_u32);
        }
        Ok(map)
    }

    pub(crate) fn load_observations(
        tx: &Transaction<'_>,
    ) -> Result<Vec<ObservationRecord>, BookError> {
        let rows = tx.all_rows("balance_observation").map_err(map_kit_err)?;
        let mut out = Vec::with_capacity(rows.len());
        for row in rows {
            let id = row
                .values
                .get("id")
                .and_then(Value::as_i64)
                .ok_or_else(|| BookError::Other("balance_observation.id missing".to_string()))?;
            let account_id = row
                .values
                .get("account_id")
                .and_then(Value::as_i64)
                .ok_or_else(|| {
                    BookError::Other("balance_observation.account_id missing".to_string())
                })?;
            let amount = row.values.get("amount").and_then(Value::as_i64);
            let as_of = parse_row_date(&row, "as_of")?
                .ok_or_else(|| BookError::Other("balance_observation.as_of missing".to_string()))?;
            let recorded_at = row
                .values
                .get("recorded_at")
                .and_then(Value::as_i64)
                .ok_or_else(|| {
                    BookError::Other("balance_observation.recorded_at missing".to_string())
                })?;
            out.push(ObservationRecord {
                id,
                account_id,
                amount,
                as_of,
                recorded_at,
            });
        }
        Ok(out)
    }

    pub(crate) fn load_quotes(tx: &Transaction<'_>) -> Result<Vec<QuoteRecord>, BookError> {
        let rows = tx.all_rows("quote").map_err(map_kit_err)?;
        let mut out = Vec::with_capacity(rows.len());
        for row in rows {
            let id = row
                .values
                .get("id")
                .and_then(Value::as_i64)
                .ok_or_else(|| BookError::Other("quote.id missing".to_string()))?;
            let base_code = row
                .values
                .get("base_code")
                .and_then(Value::as_str)
                .ok_or_else(|| BookError::Other("quote.base_code missing".to_string()))?
                .to_string();
            let quote_currency = row
                .values
                .get("quote_currency")
                .and_then(Value::as_str)
                .ok_or_else(|| BookError::Other("quote.quote_currency missing".to_string()))?
                .to_string();
            let numerator = row
                .values
                .get("numerator")
                .and_then(Value::as_i64)
                .ok_or_else(|| BookError::Other("quote.numerator missing".to_string()))?;
            let denominator = row
                .values
                .get("denominator")
                .and_then(Value::as_i64)
                .ok_or_else(|| BookError::Other("quote.denominator missing".to_string()))?;
            let as_of = parse_row_date(&row, "as_of")?
                .ok_or_else(|| BookError::Other("quote.as_of missing".to_string()))?;
            out.push(QuoteRecord {
                id,
                base_code,
                quote_currency,
                numerator,
                denominator,
                as_of,
            });
        }
        Ok(out)
    }

    /// Per-book indexed cache of `balance_observation` rows grouped by `account_id` and sorted
    /// ascending by `(as_of, recorded_at, id)` for O(1) current-balance lookups and O(log k)
    /// historical lookups without rescanning 100k+ rows.
    #[derive(Debug, Clone)]
    pub(crate) struct ObservationCache {
        pub max_recorded_at: i64,
        pub by_account: HashMap<i64, Vec<ObservationRecord>>,
    }

    impl ObservationCache {
        pub fn from_observations(observations: Vec<ObservationRecord>) -> Self {
            let mut max_recorded_at = 0i64;
            let mut by_account: HashMap<i64, Vec<ObservationRecord>> = HashMap::new();
            for obs in observations {
                if obs.recorded_at > max_recorded_at {
                    max_recorded_at = obs.recorded_at;
                }
                by_account.entry(obs.account_id).or_default().push(obs);
            }
            for list in by_account.values_mut() {
                list.sort_by_key(|o| (o.as_of, o.recorded_at, o.id));
            }
            Self {
                max_recorded_at,
                by_account,
            }
        }

        pub fn latest_balance_as_of(&self, account_id: i64, target_date: Date) -> Option<i64> {
            let list = self.by_account.get(&account_id)?;
            let last = list.last()?;
            if last.as_of <= target_date {
                return last.amount;
            }
            let idx = list.partition_point(|obs| obs.as_of <= target_date);
            if idx == 0 {
                None
            } else {
                list[idx - 1].amount
            }
        }

        pub fn max_as_of(&self, account_id: i64) -> Option<Date> {
            self.by_account
                .get(&account_id)
                .and_then(|list| list.last())
                .map(|obs| obs.as_of)
        }

        pub fn balances_as_of(&self, target_date: Date) -> HashMap<i64, Option<i64>> {
            let mut map = HashMap::with_capacity(self.by_account.len());
            for (&account_id, list) in &self.by_account {
                let bal = match list.last() {
                    None => None,
                    Some(last) if last.as_of <= target_date => last.amount,
                    Some(_) => {
                        let idx = list.partition_point(|obs| obs.as_of <= target_date);
                        if idx == 0 {
                            None
                        } else {
                            list[idx - 1].amount
                        }
                    }
                };
                map.insert(account_id, bal);
            }
            map
        }

        pub fn record_committed(&mut self, obs: ObservationRecord) {
            if obs.recorded_at > self.max_recorded_at {
                self.max_recorded_at = obs.recorded_at;
            }
            let list = self.by_account.entry(obs.account_id).or_default();
            let key = (obs.as_of, obs.recorded_at, obs.id);
            match list.last() {
                Some(last) if (last.as_of, last.recorded_at, last.id) <= key => list.push(obs),
                None => list.push(obs),
                Some(_) => {
                    let pos = list.partition_point(|o| (o.as_of, o.recorded_at, o.id) <= key);
                    list.insert(pos, obs);
                }
            }
        }

        pub fn remove_observation(&mut self, account_id: i64, obs_id: i64) {
            if let Some(list) = self.by_account.get_mut(&account_id) {
                if let Some(pos) = list.iter().rposition(|o| o.id == obs_id) {
                    list.remove(pos);
                }
                if list.is_empty() {
                    self.by_account.remove(&account_id);
                }
            }
        }
    }

    /// Pre-indexed latest quote per `base_code` for a fixed `(reporting_currency, target_date)`,
    /// enabling O(1) zero-allocation lookups instead of O(Q) linear scans per account/card.
    #[derive(Debug, Clone, Default)]
    pub(crate) struct QuoteIndex {
        by_base: HashMap<String, QuoteRecord>,
    }

    impl QuoteIndex {
        pub fn load_for_reporting(
            tx: &Transaction<'_>,
            reporting_currency: &str,
            target_date: Date,
        ) -> Result<Self, BookError> {
            let rows = tx.all_rows("quote").map_err(map_kit_err)?;
            let mut by_base: HashMap<String, QuoteRecord> = HashMap::new();
            for row in rows {
                let quote_currency = row
                    .values
                    .get("quote_currency")
                    .and_then(Value::as_str)
                    .ok_or_else(|| BookError::Other("quote.quote_currency missing".to_string()))?;
                if quote_currency != reporting_currency {
                    continue;
                }
                let as_of = parse_row_date(&row, "as_of")?
                    .ok_or_else(|| BookError::Other("quote.as_of missing".to_string()))?;
                if as_of > target_date {
                    continue;
                }
                let id = row
                    .values
                    .get("id")
                    .and_then(Value::as_i64)
                    .ok_or_else(|| BookError::Other("quote.id missing".to_string()))?;
                let base_code = row
                    .values
                    .get("base_code")
                    .and_then(Value::as_str)
                    .ok_or_else(|| BookError::Other("quote.base_code missing".to_string()))?;
                let replace = match by_base.get(base_code) {
                    None => true,
                    Some(prev) => (as_of, id) > (prev.as_of, prev.id),
                };
                if replace {
                    let numerator = row
                        .values
                        .get("numerator")
                        .and_then(Value::as_i64)
                        .ok_or_else(|| BookError::Other("quote.numerator missing".to_string()))?;
                    let denominator = row
                        .values
                        .get("denominator")
                        .and_then(Value::as_i64)
                        .ok_or_else(|| BookError::Other("quote.denominator missing".to_string()))?;
                    by_base.insert(
                        base_code.to_string(),
                        QuoteRecord {
                            id,
                            base_code: base_code.to_string(),
                            quote_currency: quote_currency.to_string(),
                            numerator,
                            denominator,
                            as_of,
                        },
                    );
                }
            }
            Ok(Self { by_base })
        }

        pub fn get(&self, base_code: &str) -> Option<&QuoteRecord> {
            self.by_base.get(base_code)
        }
    }

    pub(crate) fn convert_to_reporting_indexed(
        native_minor: i64,
        currency: &str,
        reporting_currency: &str,
        scales: &HashMap<String, u32>,
        quotes: &QuoteIndex,
    ) -> Result<Option<(i64, Option<SnapshotQuoteRow>)>, BookError> {
        if currency == reporting_currency {
            return Ok(Some((native_minor, None)));
        }
        let Some(quote) = quotes.get(currency) else {
            return Ok(None);
        };
        let base_scale = *scales
            .get(currency)
            .ok_or_else(|| BookError::Other(format!("unknown currency scale: {currency}")))?;
        let quote_scale = *scales.get(reporting_currency).ok_or_else(|| {
            BookError::Other(format!("unknown currency scale: {reporting_currency}"))
        })?;
        let (num, den) = minor_ratio(
            quote.numerator as i128,
            quote.denominator as i128,
            base_scale,
            quote_scale,
        )?;
        let converted = convert_minor(native_minor, num, den)?;
        let quote_row = SnapshotQuoteRow {
            base_code: quote.base_code.clone(),
            quote_currency: quote.quote_currency.clone(),
            numerator: quote.numerator,
            denominator: quote.denominator,
            quote_as_of: quote.as_of,
        };
        Ok(Some((converted, Some(quote_row))))
    }

    /// Selects the newest quote on or before `target_date` for `(base_code, quote_currency)`.
    #[allow(dead_code)]
    pub(crate) fn newest_quote_as_of<'a>(
        quotes: &'a [QuoteRecord],
        base_code: &str,
        quote_currency: &str,
        target_date: Date,
    ) -> Option<&'a QuoteRecord> {
        quotes
            .iter()
            .filter(|q| {
                q.base_code == base_code
                    && q.quote_currency == quote_currency
                    && q.as_of <= target_date
            })
            .max_by_key(|q| (q.as_of, q.id))
    }

    #[allow(dead_code)]
    pub(crate) fn convert_to_reporting(
        native_minor: i64,
        currency: &str,
        reporting_currency: &str,
        scales: &HashMap<String, u32>,
        quotes: &[QuoteRecord],
        target_date: Date,
    ) -> Result<Option<(i64, Option<SnapshotQuoteRow>)>, BookError> {
        if currency == reporting_currency {
            return Ok(Some((native_minor, None)));
        }
        let Some(quote) = newest_quote_as_of(quotes, currency, reporting_currency, target_date)
        else {
            return Ok(None);
        };
        let base_scale = *scales
            .get(currency)
            .ok_or_else(|| BookError::Other(format!("unknown currency scale: {currency}")))?;
        let quote_scale = *scales.get(reporting_currency).ok_or_else(|| {
            BookError::Other(format!("unknown currency scale: {reporting_currency}"))
        })?;
        let (num, den) = minor_ratio(
            quote.numerator as i128,
            quote.denominator as i128,
            base_scale,
            quote_scale,
        )?;
        let converted = convert_minor(native_minor, num, den)?;
        let quote_row = SnapshotQuoteRow {
            base_code: quote.base_code.clone(),
            quote_currency: quote.quote_currency.clone(),
            numerator: quote.numerator,
            denominator: quote.denominator,
            quote_as_of: quote.as_of,
        };
        Ok(Some((converted, Some(quote_row))))
    }

    pub(crate) fn select_snapshot_by_as_of(
        tx: &Transaction<'_>,
        target: &str,
    ) -> Result<Option<Row>, BookError> {
        let query = Query::Select(Select {
            table: "snapshot".to_string(),
            columns: Vec::new(),
            filter: Some(Expr::Eq(
                Box::new(Expr::Column("as_of".to_string())),
                Box::new(Expr::Literal(Literal::Text(target.to_string()))),
            )),
            order_by: Vec::new(),
            limit: Some(1),
            offset: None,
        });
        Ok(tx.select(&query).map_err(map_kit_err)?.into_iter().next())
    }

    fn select_by_snapshot_id(
        tx: &Transaction<'_>,
        table: &str,
        snapshot_id: i64,
    ) -> Result<Vec<Row>, BookError> {
        let query = Query::Select(Select {
            table: table.to_string(),
            columns: Vec::new(),
            filter: Some(Expr::Eq(
                Box::new(Expr::Column("snapshot_id".to_string())),
                Box::new(Expr::Literal(Literal::Int(snapshot_id))),
            )),
            order_by: Vec::new(),
            limit: None,
            offset: None,
        });
        tx.select(&query).map_err(map_kit_err)
    }

    /// Reads the stored snapshot and its buckets, gaps, and copied quotes for `as_of`.
    pub fn load_snapshot_in_txn(
        tx: &Transaction<'_>,
        as_of: Date,
    ) -> Result<Option<SnapshotDetail>, BookError> {
        let target = as_of.to_string();
        let Some(snap_row) = select_snapshot_by_as_of(tx, &target)? else {
            return Ok(None);
        };

        let id = snap_row
            .values
            .get("id")
            .and_then(Value::as_i64)
            .ok_or_else(|| BookError::Other("snapshot.id missing".to_string()))?;
        let origin_str = snap_row
            .values
            .get("origin")
            .and_then(Value::as_str)
            .ok_or_else(|| BookError::Other("snapshot.origin missing".to_string()))?;
        let origin = SnapshotOrigin::from_str_name(origin_str)
            .ok_or_else(|| BookError::Other(format!("invalid snapshot.origin: {origin_str}")))?;
        let revised = snap_row
            .values
            .get("revised")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let include_entities = snap_row
            .values
            .get("include_entities")
            .and_then(Value::as_bool)
            .unwrap_or(true);
        let unallocated = snap_row
            .values
            .get("unallocated")
            .and_then(Value::as_i64)
            .unwrap_or(0);

        let mut buckets: Vec<(String, i64)> = select_by_snapshot_id(tx, "snapshot_bucket", id)?
            .into_iter()
            .map(|row| {
                let name = row
                    .values
                    .get("bucket")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                let amount = row.values.get("amount").and_then(Value::as_i64).unwrap_or(0);
                (name, amount)
            })
            .collect();
        buckets.sort_by(|a, b| a.0.cmp(&b.0));

        let mut total: i128 = i128::from(unallocated);
        for (_, amount) in &buckets {
            total += i128::from(*amount);
        }
        let total = i64::try_from(total).map_err(|_| MoneyError::Overflow)?;

        let mut gaps: Vec<SnapshotGapRow> = select_by_snapshot_id(tx, "snapshot_gap", id)?
            .into_iter()
            .map(|row| SnapshotGapRow {
                account_id: row.values.get("account_id").and_then(Value::as_i64),
                property_id: row.values.get("property_id").and_then(Value::as_i64),
                reason: row
                    .values
                    .get("reason")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string(),
            })
            .collect();
        gaps.sort_by(|a, b| {
            (a.account_id, a.property_id, &a.reason).cmp(&(b.account_id, b.property_id, &b.reason))
        });

        let mut quotes: Vec<SnapshotQuoteRow> = Vec::new();
        for row in select_by_snapshot_id(tx, "snapshot_quote", id)? {
            let quote_as_of = parse_row_date(&row, "quote_as_of")?.ok_or_else(|| {
                BookError::Other("snapshot_quote.quote_as_of missing".to_string())
            })?;
            quotes.push(SnapshotQuoteRow {
                base_code: row
                    .values
                    .get("base_code")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string(),
                quote_currency: row
                    .values
                    .get("quote_currency")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string(),
                numerator: row
                    .values
                    .get("numerator")
                    .and_then(Value::as_i64)
                    .unwrap_or(0),
                denominator: row
                    .values
                    .get("denominator")
                    .and_then(Value::as_i64)
                    .unwrap_or(1),
                quote_as_of,
            });
        }
        quotes.sort_by(|a, b| (&a.base_code, &a.quote_currency).cmp(&(&b.base_code, &b.quote_currency)));

        Ok(Some(SnapshotDetail {
            id,
            as_of,
            origin,
            revised,
            include_entities,
            unallocated,
            buckets,
            total_minor: total,
            gaps,
            quotes,
        }))
    }

    /// Recomputes and writes a snapshot inside an open Kit transaction if permitted by freeze and
    /// imported-snapshot rules. Does not commit `tx`.
    pub fn replace_snapshot_in_txn(
        tx: &mut Transaction<'_>,
        as_of: Date,
        include_entities: bool,
        explicit_revise: bool,
        today: Date,
        edit_as_of: Date,
    ) -> Result<Option<SnapshotDetail>, BookError> {
        replace_snapshot_in_txn_with_balances(
            tx,
            None,
            as_of,
            include_entities,
            explicit_revise,
            today,
            edit_as_of,
            None,
            None,
        )
    }

    /// Internal snapshot replacement path that accepts optional pre-indexed account balances
    /// as of `as_of`, optional cached currency scales, and optional `db` for batch Kit sequence
    /// allocation so hot-path balance edits avoid rescanning `balance_observation`, `currency`,
    /// and avoid per-bucket sequence fsyncs.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn replace_snapshot_in_txn_with_balances(
        tx: &mut Transaction<'_>,
        db: Option<&Database>,
        as_of: Date,
        include_entities: bool,
        explicit_revise: bool,
        today: Date,
        edit_as_of: Date,
        precomputed_balances: Option<&HashMap<i64, Option<i64>>>,
        precomputed_scales: Option<&HashMap<String, u32>>,
    ) -> Result<Option<SnapshotDetail>, BookError> {
        let target_str = as_of.to_string();
        let existing_snap = select_snapshot_by_as_of(tx, &target_str)?;

        let existing_origin = existing_snap
            .as_ref()
            .and_then(|row| row.values.get("origin").and_then(Value::as_str))
            .and_then(SnapshotOrigin::from_str_name);
        let existing_revised = existing_snap
            .as_ref()
            .and_then(|row| row.values.get("revised").and_then(Value::as_bool))
            .unwrap_or(false);

        let revised = match snapshot_write_action(
            existing_origin,
            as_of,
            today,
            edit_as_of,
            explicit_revise,
        ) {
            SnapshotWriteAction::KeepFrozen => return Ok(None),
            SnapshotWriteAction::ReplaceComputed { revised } => revised || existing_revised,
        };

        let settings = tx
            .get_by_pk("book_settings", &Value::from(1))
            .map_err(map_kit_err)?
            .ok_or_else(|| BookError::Other("book_settings row missing".to_string()))?;
        let reporting_currency = settings
            .values
            .get("reporting_currency")
            .and_then(Value::as_str)
            .unwrap_or("USD")
            .to_string();

        let owned_scales = match precomputed_scales {
            Some(_) => None,
            None => Some(load_currency_scales(tx)?),
        };
        let scales = precomputed_scales
            .or(owned_scales.as_ref())
            .expect("scales loaded when precomputed_scales is None");
        let owned_obs_cache = match precomputed_balances {
            Some(_) => None,
            None => Some(ObservationCache::from_observations(load_observations(tx)?)),
        };
        let quotes = QuoteIndex::load_for_reporting(tx, &reporting_currency, as_of)?;
        let received_inflows = crate::quotes::load_received_inflow_ids(tx, as_of)?;
        let accounts = tx.all_rows("account").map_err(map_kit_err)?;

        let mut bucket_totals: BTreeMap<String, i64> = BTreeMap::new();
        let mut gaps: Vec<SnapshotGapRow> = Vec::new();
        let mut used_quotes: BTreeMap<(String, String), SnapshotQuoteRow> = BTreeMap::new();

        for acc in accounts {
            let acc_id = acc
                .values
                .get("id")
                .and_then(Value::as_i64)
                .ok_or_else(|| BookError::Other("account.id missing".to_string()))?;
            let kind = acc
                .values
                .get("kind")
                .and_then(Value::as_str)
                .ok_or_else(|| BookError::Other("account.kind missing".to_string()))?;
            let currency = acc
                .values
                .get("currency")
                .and_then(Value::as_str)
                .unwrap_or("USD");
            let bucket_str = acc
                .values
                .get("bucket")
                .and_then(Value::as_str)
                .ok_or_else(|| BookError::Other("account.bucket missing".to_string()))?;
            let debt = is_debt_kind(kind);
            let bucket = if debt {
                Bucket::Liability
            } else {
                Bucket::from_str_name(bucket_str)
                    .ok_or_else(|| BookError::Other(format!("invalid bucket: {bucket_str}")))?
            };
            let opened_on = parse_row_date(&acc, "opened_on")?;
            let closed_on = parse_row_date(&acc, "closed_on")?;
            let raw_counts_toward_net_worth = acc
                .values
                .get("counts_toward_net_worth")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let counts_toward_net_worth = raw_counts_toward_net_worth
                && !(kind == "expected_inflow" && received_inflows.contains(&acc_id));
            let business = acc
                .values
                .get("business")
                .and_then(Value::as_bool)
                .unwrap_or(false);

            let balance_minor = match precomputed_balances {
                Some(map) => map.get(&acc_id).copied().flatten(),
                None => owned_obs_cache
                    .as_ref()
                    .expect("obs cache loaded when precomputed_balances is None")
                    .latest_balance_as_of(acc_id, as_of),
            };
            let status = contributor_status(
                ContributorInput {
                    opened_on,
                    closed_on,
                    is_debt: debt,
                    counts_toward_net_worth,
                    business,
                    balance_minor,
                },
                as_of,
                include_entities,
            );

            match status {
                ContributorStatus::Excluded => continue,
                ContributorStatus::GapUnknownBalance => {
                    gaps.push(SnapshotGapRow {
                        account_id: Some(acc_id),
                        property_id: None,
                        reason: "unknown_balance".to_string(),
                    });
                }
                ContributorStatus::Included => {
                    let native_minor = balance_minor.expect("included contributor has balance");
                    match convert_to_reporting_indexed(
                        native_minor,
                        currency,
                        &reporting_currency,
                        scales,
                        &quotes,
                    )? {
                        None => {
                            gaps.push(SnapshotGapRow {
                                account_id: Some(acc_id),
                                property_id: None,
                                reason: "missing_quote".to_string(),
                            });
                        }
                        Some((converted, used_quote)) => {
                            if let Some(q) = used_quote {
                                used_quotes
                                    .insert((q.base_code.clone(), q.quote_currency.clone()), q);
                            }
                            let signed = signed_bucket_contribution(bucket, converted)?;
                            let entry = bucket_totals
                                .entry(bucket.as_str().to_string())
                                .or_insert(0);
                            *entry = entry.checked_add(signed).ok_or(MoneyError::Overflow)?;
                        }
                    }
                }
            }
        }

        // Properties contribute using the exact same acquired_on/closed_on/counts/business/unknown
        // rules as accounts (`SPEC.md` sections 9 and 10). Equity is NEVER a stored bucket.
        if let Ok(properties) = tx.all_rows("property") {
            if !properties.is_empty() {
                let prop_obs = crate::property::load_property_observations(tx)?;
                for prop in properties {
                    let prop_id = prop
                        .values
                        .get("id")
                        .and_then(Value::as_i64)
                        .ok_or_else(|| BookError::Other("property.id missing".to_string()))?;
                    let acquired_on = parse_row_date(&prop, "acquired_on")?;
                    let closed_on = parse_row_date(&prop, "closed_on")?;
                    let bucket_str = prop
                        .values
                        .get("bucket")
                        .and_then(Value::as_str)
                        .unwrap_or("real_estate");
                    let bucket = Bucket::from_str_name(bucket_str).ok_or_else(|| {
                        BookError::Other(format!("invalid property bucket: {bucket_str}"))
                    })?;
                    let counts_toward_net_worth = prop
                        .values
                        .get("counts_toward_net_worth")
                        .and_then(Value::as_bool)
                        .unwrap_or(true);
                    let business = prop
                        .values
                        .get("business")
                        .and_then(Value::as_bool)
                        .unwrap_or(false);
                    let (value_minor, _) =
                        crate::property::latest_property_value_as_of(&prop_obs, prop_id, as_of);

                    let status = contributor_status(
                        ContributorInput {
                            opened_on: acquired_on,
                            closed_on,
                            is_debt: false,
                            counts_toward_net_worth,
                            business,
                            balance_minor: value_minor,
                        },
                        as_of,
                        include_entities,
                    );
                    match status {
                        ContributorStatus::Excluded => continue,
                        ContributorStatus::GapUnknownBalance => {
                            gaps.push(SnapshotGapRow {
                                account_id: None,
                                property_id: Some(prop_id),
                                reason: "unknown_balance".to_string(),
                            });
                        }
                        ContributorStatus::Included => {
                            let val = value_minor.expect("included property has value");
                            let signed = signed_bucket_contribution(bucket, val)?;
                            let entry = bucket_totals
                                .entry(bucket.as_str().to_string())
                                .or_insert(0);
                            *entry = entry.checked_add(signed).ok_or(MoneyError::Overflow)?;
                        }
                    }
                }
            }
        }

        // Insurance policy cash values count ONLY when enabled and a value observation exists;
        // death benefit NEVER counts (`SPEC.md` section 11).
        if let Ok(policies) = tx.all_rows("policy") {
            if !policies.is_empty() {
                let cash_obs = crate::policies::load_dated_observations(
                    tx,
                    "policy_cash_value_observation",
                    "policy_id",
                )?;
                for pol in policies {
                    let pol_id = pol
                        .values
                        .get("id")
                        .and_then(Value::as_i64)
                        .ok_or_else(|| BookError::Other("policy.id missing".to_string()))?;
                    let counts = pol
                        .values
                        .get("cash_value_counts_toward_net_worth")
                        .and_then(Value::as_bool)
                        .unwrap_or(false);
                    let business = pol
                        .values
                        .get("business")
                        .and_then(Value::as_bool)
                        .unwrap_or(false);
                    if !counts || (business && !include_entities) {
                        continue;
                    }
                    let (val_opt, _) =
                        crate::policies::latest_dated_amount_as_of(&cash_obs, pol_id, as_of);
                    if let Some(val) = val_opt {
                        let bucket_str = pol
                            .values
                            .get("cash_value_bucket")
                            .and_then(Value::as_str)
                            .unwrap_or("retirement");
                        let bucket = Bucket::from_str_name(bucket_str).ok_or_else(|| {
                            BookError::Other(format!("invalid cash_value_bucket: {bucket_str}"))
                        })?;
                        let signed = signed_bucket_contribution(bucket, val)?;
                        let entry = bucket_totals
                            .entry(bucket.as_str().to_string())
                            .or_insert(0);
                        *entry = entry.checked_add(signed).ok_or(MoneyError::Overflow)?;
                    }
                }
            }
        }

        // Vehicle values count ONLY when explicitly enabled (`SPEC.md` section 12).
        if let Ok(vehicles) = tx.all_rows("vehicle") {
            if !vehicles.is_empty() {
                let veh_obs = crate::policies::load_dated_observations(
                    tx,
                    "vehicle_value_observation",
                    "vehicle_id",
                )?;
                for veh in vehicles {
                    let veh_id = veh
                        .values
                        .get("id")
                        .and_then(Value::as_i64)
                        .ok_or_else(|| BookError::Other("vehicle.id missing".to_string()))?;
                    let counts = veh
                        .values
                        .get("counts_toward_net_worth")
                        .and_then(Value::as_bool)
                        .unwrap_or(false);
                    let business = veh
                        .values
                        .get("business")
                        .and_then(Value::as_bool)
                        .unwrap_or(false);
                    if !counts || (business && !include_entities) {
                        continue;
                    }
                    let (val_opt, _) =
                        crate::policies::latest_dated_amount_as_of(&veh_obs, veh_id, as_of);
                    if let Some(val) = val_opt {
                        let bucket_str = veh
                            .values
                            .get("bucket")
                            .and_then(Value::as_str)
                            .unwrap_or("other_asset");
                        let bucket = Bucket::from_str_name(bucket_str).ok_or_else(|| {
                            BookError::Other(format!("invalid vehicle bucket: {bucket_str}"))
                        })?;
                        let signed = signed_bucket_contribution(bucket, val)?;
                        let entry = bucket_totals
                            .entry(bucket.as_str().to_string())
                            .or_insert(0);
                        *entry = entry.checked_add(signed).ok_or(MoneyError::Overflow)?;
                    }
                }
            }
        }

        // Upsert snapshot header without self-colliding on `uq_snapshot_as_of`.
        let is_new_snapshot = existing_snap.is_none();
        let snapshot_id = if let Some(existing) = existing_snap {
            let id = existing
                .values
                .get("id")
                .and_then(Value::as_i64)
                .ok_or_else(|| BookError::Other("snapshot.id missing".to_string()))?;
            let header_unchanged = existing
                .values
                .get("origin")
                .and_then(Value::as_str)
                == Some(SnapshotOrigin::Computed.as_str())
                && existing.values.get("revised").and_then(Value::as_bool) == Some(revised)
                && existing
                    .values
                    .get("include_entities")
                    .and_then(Value::as_bool)
                    == Some(include_entities)
                && existing.values.get("unallocated").and_then(Value::as_i64) == Some(0);
            if !header_unchanged {
                let mut patch = Map::new();
                patch.insert("origin".to_string(), Value::from(SnapshotOrigin::Computed.as_str()));
                patch.insert("revised".to_string(), Value::from(revised));
                patch.insert("include_entities".to_string(), Value::from(include_entities));
                patch.insert("unallocated".to_string(), Value::from(0));
                tx.update("snapshot", &Value::from(id), patch)
                    .map_err(map_kit_err)?;
            }
            id
        } else {
            let mut row = Map::new();
            row.insert("as_of".to_string(), Value::from(target_str));
            row.insert("origin".to_string(), Value::from(SnapshotOrigin::Computed.as_str()));
            row.insert("revised".to_string(), Value::from(revised));
            row.insert("include_entities".to_string(), Value::from(include_entities));
            row.insert("unallocated".to_string(), Value::from(0));
            let inserted = tx.insert("snapshot", row).map_err(map_kit_err)?;
            inserted
                .values
                .get("id")
                .and_then(Value::as_i64)
                .ok_or_else(|| BookError::Other("snapshot.id missing after insert".to_string()))?
        };

        // Reconcile snapshot_bucket rows cleanly (update only changed rows, delete stale, insert new).
        let existing_buckets: Vec<Row> = if is_new_snapshot {
            Vec::new()
        } else {
            select_by_snapshot_id(tx, "snapshot_bucket", snapshot_id)?
        };
        let mut remaining_new = bucket_totals.clone();
        for row in existing_buckets {
            let row_id = row
                .values
                .get("id")
                .and_then(Value::as_i64)
                .ok_or_else(|| BookError::Other("snapshot_bucket.id missing".to_string()))?;
            let bucket_name = row
                .values
                .get("bucket")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let old_amount = row.values.get("amount").and_then(Value::as_i64);
            if let Some(new_amount) = remaining_new.remove(bucket_name) {
                if old_amount != Some(new_amount) {
                    let mut patch = Map::new();
                    patch.insert("amount".to_string(), Value::from(new_amount));
                    tx.update("snapshot_bucket", &Value::from(row_id), patch)
                        .map_err(map_kit_err)?;
                }
            } else {
                tx.delete("snapshot_bucket", &Value::from(row_id))
                    .map_err(map_kit_err)?;
            }
        }
        if !remaining_new.is_empty() {
            if let (Some(database), true) = (db, remaining_new.len() > 1) {
                let first_id = database
                    .allocate_sequence("snapshot_bucket_id", remaining_new.len() as i64)
                    .map_err(map_kit_err)?;
                let mut rows_to_insert = Vec::with_capacity(remaining_new.len());
                for (offset, (bucket_name, amount)) in remaining_new.into_iter().enumerate() {
                    let mut row = Map::new();
                    row.insert("id".to_string(), Value::from(first_id + offset as i64));
                    row.insert("snapshot_id".to_string(), Value::from(snapshot_id));
                    row.insert("bucket".to_string(), Value::from(bucket_name));
                    row.insert("amount".to_string(), Value::from(amount));
                    rows_to_insert.push(row);
                }
                tx.insert_many("snapshot_bucket", rows_to_insert)
                    .map_err(map_kit_err)?;
            } else {
                for (bucket_name, amount) in remaining_new {
                    let mut row = Map::new();
                    row.insert("snapshot_id".to_string(), Value::from(snapshot_id));
                    row.insert("bucket".to_string(), Value::from(bucket_name));
                    row.insert("amount".to_string(), Value::from(amount));
                    tx.insert("snapshot_bucket", row).map_err(map_kit_err)?;
                }
            }
        }

        // Replace snapshot_gap rows for this snapshot.
        let existing_gaps: Vec<i64> = if is_new_snapshot {
            Vec::new()
        } else {
            select_by_snapshot_id(tx, "snapshot_gap", snapshot_id)?
                .into_iter()
                .filter_map(|row| row.values.get("id").and_then(Value::as_i64))
                .collect()
        };
        for gap_id in existing_gaps {
            tx.delete("snapshot_gap", &Value::from(gap_id))
                .map_err(map_kit_err)?;
        }
        gaps.sort_by(|a, b| {
            (a.account_id, a.property_id, &a.reason).cmp(&(b.account_id, b.property_id, &b.reason))
        });
        for gap in &gaps {
            let mut row = Map::new();
            row.insert("snapshot_id".to_string(), Value::from(snapshot_id));
            row.insert(
                "account_id".to_string(),
                gap.account_id.map_or(Value::Null, Value::from),
            );
            row.insert(
                "property_id".to_string(),
                gap.property_id.map_or(Value::Null, Value::from),
            );
            row.insert("reason".to_string(), Value::from(gap.reason.as_str()));
            tx.insert("snapshot_gap", row).map_err(map_kit_err)?;
        }

        // Replace snapshot_quote rows for this snapshot.
        let existing_quotes: Vec<i64> = if is_new_snapshot {
            Vec::new()
        } else {
            select_by_snapshot_id(tx, "snapshot_quote", snapshot_id)?
                .into_iter()
                .filter_map(|row| row.values.get("id").and_then(Value::as_i64))
                .collect()
        };
        for quote_id in existing_quotes {
            tx.delete("snapshot_quote", &Value::from(quote_id))
                .map_err(map_kit_err)?;
        }
        let quote_list: Vec<SnapshotQuoteRow> = used_quotes.into_values().collect();
        for q in &quote_list {
            let mut row = Map::new();
            row.insert("snapshot_id".to_string(), Value::from(snapshot_id));
            row.insert("base_code".to_string(), Value::from(q.base_code.as_str()));
            row.insert(
                "quote_currency".to_string(),
                Value::from(q.quote_currency.as_str()),
            );
            row.insert("numerator".to_string(), Value::from(q.numerator));
            row.insert("denominator".to_string(), Value::from(q.denominator));
            row.insert(
                "quote_as_of".to_string(),
                Value::from(q.quote_as_of.to_string()),
            );
            tx.insert("snapshot_quote", row).map_err(map_kit_err)?;
        }

        let buckets: Vec<(String, i64)> = bucket_totals.into_iter().collect();
        let mut total_acc: i128 = 0;
        for (_, amt) in &buckets {
            total_acc += i128::from(*amt);
        }
        let total_minor = i64::try_from(total_acc).map_err(|_| MoneyError::Overflow)?;

        Ok(Some(SnapshotDetail {
            id: snapshot_id,
            as_of,
            origin: SnapshotOrigin::Computed,
            revised,
            include_entities,
            unallocated: 0,
            buckets,
            total_minor,
            gaps,
            quotes: quote_list,
        }))
    }

    /// Inserts a frozen imported historical snapshot inside an open Kit transaction.
    ///
    /// Computes `unallocated = recorded_total - sum(components)` so the recorded historical total
    /// stays exact. Does not commit `tx`.
    pub fn save_imported_snapshot_in_txn(
        tx: &mut Transaction<'_>,
        as_of: Date,
        include_entities: bool,
        components: &[(Bucket, i64)],
        recorded_total: i64,
    ) -> Result<SnapshotDetail, BookError> {
        let mut bucket_acc: BTreeMap<String, i128> = BTreeMap::new();
        let mut components_sum: i128 = 0;
        for &(bucket, amount) in components {
            *bucket_acc.entry(bucket.as_str().to_string()).or_insert(0) += i128::from(amount);
            components_sum += i128::from(amount);
        }
        let mut bucket_map: BTreeMap<String, i64> = BTreeMap::new();
        for (name, sum) in bucket_acc {
            bucket_map.insert(name, i64::try_from(sum).map_err(|_| MoneyError::Overflow)?);
        }
        let unallocated = i64::try_from(i128::from(recorded_total) - components_sum)
            .map_err(|_| MoneyError::Overflow)?;

        let mut snap_row = Map::new();
        snap_row.insert("as_of".to_string(), Value::from(as_of.to_string()));
        snap_row.insert(
            "origin".to_string(),
            Value::from(SnapshotOrigin::Imported.as_str()),
        );
        snap_row.insert("revised".to_string(), Value::from(false));
        snap_row.insert("include_entities".to_string(), Value::from(include_entities));
        snap_row.insert("unallocated".to_string(), Value::from(unallocated));
        let inserted = tx.insert("snapshot", snap_row).map_err(map_kit_err)?;
        let snapshot_id = inserted
            .values
            .get("id")
            .and_then(Value::as_i64)
            .ok_or_else(|| BookError::Other("snapshot.id missing after insert".to_string()))?;

        for (bucket_name, amount) in &bucket_map {
            let mut b_row = Map::new();
            b_row.insert("snapshot_id".to_string(), Value::from(snapshot_id));
            b_row.insert("bucket".to_string(), Value::from(bucket_name.as_str()));
            b_row.insert("amount".to_string(), Value::from(*amount));
            tx.insert("snapshot_bucket", b_row).map_err(map_kit_err)?;
        }

        let buckets: Vec<(String, i64)> = bucket_map.into_iter().collect();
        Ok(SnapshotDetail {
            id: snapshot_id,
            as_of,
            origin: SnapshotOrigin::Imported,
            revised: false,
            include_entities,
            unallocated,
            buckets,
            total_minor: recorded_total,
            gaps: Vec::new(),
            quotes: Vec::new(),
        })
    }

    struct OwnerShareEntry {
        position: i64,
        person_id: i64,
        share_weight: i64,
    }

    fn load_owner_shares(
        tx: &Transaction<'_>,
        table: &str,
        fk_col: &str,
    ) -> Result<HashMap<i64, Vec<OwnerShareEntry>>, BookError> {
        let rows = match tx.all_rows(table) {
            Ok(rows) => rows,
            Err(_) => return Ok(HashMap::new()),
        };
        let mut map: HashMap<i64, Vec<OwnerShareEntry>> = HashMap::new();
        for row in rows {
            let (Some(parent_id), Some(person_id)) = (
                row.values.get(fk_col).and_then(Value::as_i64),
                row.values.get("person_id").and_then(Value::as_i64),
            ) else {
                continue;
            };
            map.entry(parent_id).or_default().push(OwnerShareEntry {
                position: row.values.get("position").and_then(Value::as_i64).unwrap_or(0),
                person_id,
                share_weight: row
                    .values
                    .get("share_weight")
                    .and_then(Value::as_i64)
                    .unwrap_or(1),
            });
        }
        for owners in map.values_mut() {
            owners.sort_by_key(|o| (o.position, o.person_id));
        }
        Ok(map)
    }

    type GapLabelMaps = (HashMap<i64, String>, HashMap<i64, String>);

    fn lookup_gap_labels_in_txn(
        tx: &Transaction<'_>,
        gaps: &[SnapshotGapRow],
    ) -> Result<GapLabelMaps, BookError> {
        let mut acc_labels: HashMap<i64, String> = HashMap::new();
        let mut prop_labels: HashMap<i64, String> = HashMap::new();
        for gap in gaps {
            if let Some(acc_id) = gap.account_id {
                if let std::collections::hash_map::Entry::Vacant(e) = acc_labels.entry(acc_id) {
                    if let Some(row) = tx
                        .get_by_pk("account", &Value::from(acc_id))
                        .map_err(map_kit_err)?
                    {
                        if let Some(name) = row.values.get("name").and_then(Value::as_str) {
                            e.insert(name.to_string());
                        }
                    }
                }
            }
            if let Some(prop_id) = gap.property_id {
                if let std::collections::hash_map::Entry::Vacant(e) = prop_labels.entry(prop_id) {
                    if let Some(row) = tx
                        .get_by_pk("property", &Value::from(prop_id))
                        .map_err(map_kit_err)?
                    {
                        if let Some(nick) = row.values.get("nickname").and_then(Value::as_str) {
                            e.insert(nick.to_string());
                        }
                    }
                }
            }
        }
        Ok((acc_labels, prop_labels))
    }

    fn list_snapshots_in_txn(tx: &Transaction<'_>) -> Result<Vec<SnapshotDetail>, BookError> {
        let mut buckets_by_snap: HashMap<i64, Vec<(String, i64)>> = HashMap::new();
        for row in tx.all_rows("snapshot_bucket").map_err(map_kit_err)? {
            if let Some(sid) = row.values.get("snapshot_id").and_then(Value::as_i64) {
                let name = row
                    .values
                    .get("bucket")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                let amount = row.values.get("amount").and_then(Value::as_i64).unwrap_or(0);
                buckets_by_snap.entry(sid).or_default().push((name, amount));
            }
        }

        let mut gaps_by_snap: HashMap<i64, Vec<SnapshotGapRow>> = HashMap::new();
        for row in tx.all_rows("snapshot_gap").map_err(map_kit_err)? {
            if let Some(sid) = row.values.get("snapshot_id").and_then(Value::as_i64) {
                gaps_by_snap.entry(sid).or_default().push(SnapshotGapRow {
                    account_id: row.values.get("account_id").and_then(Value::as_i64),
                    property_id: row.values.get("property_id").and_then(Value::as_i64),
                    reason: row
                        .values
                        .get("reason")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string(),
                });
            }
        }

        let mut quotes_by_snap: HashMap<i64, Vec<SnapshotQuoteRow>> = HashMap::new();
        for row in tx.all_rows("snapshot_quote").map_err(map_kit_err)? {
            let Some(sid) = row.values.get("snapshot_id").and_then(Value::as_i64) else {
                continue;
            };
            let quote_as_of = parse_row_date(&row, "quote_as_of")?.ok_or_else(|| {
                BookError::Other("snapshot_quote.quote_as_of missing".to_string())
            })?;
            quotes_by_snap
                .entry(sid)
                .or_default()
                .push(SnapshotQuoteRow {
                    base_code: row
                        .values
                        .get("base_code")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string(),
                    quote_currency: row
                        .values
                        .get("quote_currency")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string(),
                    numerator: row
                        .values
                        .get("numerator")
                        .and_then(Value::as_i64)
                        .unwrap_or(0),
                    denominator: row
                        .values
                        .get("denominator")
                        .and_then(Value::as_i64)
                        .unwrap_or(1),
                    quote_as_of,
                });
        }

        let mut out = Vec::new();
        for row in tx.all_rows("snapshot").map_err(map_kit_err)? {
            let id = row
                .values
                .get("id")
                .and_then(Value::as_i64)
                .ok_or_else(|| BookError::Other("snapshot.id missing".to_string()))?;
            let as_of = parse_row_date(&row, "as_of")?
                .ok_or_else(|| BookError::Other("snapshot.as_of missing".to_string()))?;
            let origin_str = row
                .values
                .get("origin")
                .and_then(Value::as_str)
                .unwrap_or("computed");
            let origin = SnapshotOrigin::from_str_name(origin_str)
                .ok_or_else(|| BookError::Other(format!("invalid snapshot.origin: {origin_str}")))?;
            let revised = row
                .values
                .get("revised")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let include_entities = row
                .values
                .get("include_entities")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let unallocated = row
                .values
                .get("unallocated")
                .and_then(Value::as_i64)
                .unwrap_or(0);

            let mut buckets = buckets_by_snap.remove(&id).unwrap_or_default();
            buckets.sort_by(|a, b| a.0.cmp(&b.0));

            let mut total_acc: i128 = i128::from(unallocated);
            for (_, amt) in &buckets {
                total_acc += i128::from(*amt);
            }
            let total_minor = i64::try_from(total_acc).map_err(|_| MoneyError::Overflow)?;

            let mut gaps = gaps_by_snap.remove(&id).unwrap_or_default();
            gaps.sort_by(|a, b| {
                (a.account_id, a.property_id, &a.reason)
                    .cmp(&(b.account_id, b.property_id, &b.reason))
            });

            let mut quotes = quotes_by_snap.remove(&id).unwrap_or_default();
            quotes.sort_by(|a, b| {
                (&a.base_code, &a.quote_currency).cmp(&(&b.base_code, &b.quote_currency))
            });

            out.push(SnapshotDetail {
                id,
                as_of,
                origin,
                revised,
                include_entities,
                unallocated,
                buckets,
                total_minor,
                gaps,
                quotes,
            });
        }

        out.sort_by_key(|s| (s.as_of, s.id));
        Ok(out)
    }

    #[allow(clippy::too_many_arguments)]
    fn live_net_worth_in_txn(
        tx: &Transaction<'_>,
        as_of: Date,
        person_id: Option<i64>,
        include_entities: bool,
        reporting_currency: &str,
        scales: &HashMap<String, u32>,
        observations: &ObservationCache,
    ) -> Result<LiveNetWorth, BookError> {
        let quotes = QuoteIndex::load_for_reporting(tx, reporting_currency, as_of)?;
        let received_inflows = crate::quotes::load_received_inflow_ids(tx, as_of)?;
        let acc_owners = load_owner_shares(tx, "account_owner", "account_id")?;

        let mut bucket_totals: BTreeMap<String, i64> = BTreeMap::new();
        let mut gaps: Vec<SnapshotGapRow> = Vec::new();

        for acc in tx.all_rows("account").map_err(map_kit_err)? {
            let acc_id = acc
                .values
                .get("id")
                .and_then(Value::as_i64)
                .ok_or_else(|| BookError::Other("account.id missing".to_string()))?;
            let owners = acc_owners.get(&acc_id).map(Vec::as_slice).unwrap_or(&[]);
            if let Some(pid) = person_id {
                if !owners.iter().any(|o| o.person_id == pid) {
                    continue;
                }
            }

            let kind = acc
                .values
                .get("kind")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let currency = acc
                .values
                .get("currency")
                .and_then(Value::as_str)
                .unwrap_or("USD");
            let bucket_str = acc
                .values
                .get("bucket")
                .and_then(Value::as_str)
                .unwrap_or("cash");
            let debt = is_debt_kind(kind);
            let bucket = if debt {
                Bucket::Liability
            } else {
                Bucket::from_str_name(bucket_str)
                    .ok_or_else(|| BookError::Other(format!("invalid bucket: {bucket_str}")))?
            };
            let opened_on = parse_row_date(&acc, "opened_on")?;
            let closed_on = parse_row_date(&acc, "closed_on")?;
            let raw_counts = acc
                .values
                .get("counts_toward_net_worth")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let counts_toward_net_worth =
                raw_counts && !(kind == "expected_inflow" && received_inflows.contains(&acc_id));
            let business = acc
                .values
                .get("business")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let balance_minor = observations.latest_balance_as_of(acc_id, as_of);

            let status = contributor_status(
                ContributorInput {
                    opened_on,
                    closed_on,
                    is_debt: debt,
                    counts_toward_net_worth,
                    business,
                    balance_minor,
                },
                as_of,
                include_entities,
            );
            match status {
                ContributorStatus::Excluded => continue,
                ContributorStatus::GapUnknownBalance => {
                    gaps.push(SnapshotGapRow {
                        account_id: Some(acc_id),
                        property_id: None,
                        reason: "unknown_balance".to_string(),
                    });
                }
                ContributorStatus::Included => {
                    let native_minor = balance_minor.expect("included contributor has balance");
                    match convert_to_reporting_indexed(
                        native_minor,
                        currency,
                        reporting_currency,
                        scales,
                        &quotes,
                    )? {
                        None => {
                            gaps.push(SnapshotGapRow {
                                account_id: Some(acc_id),
                                property_id: None,
                                reason: "missing_quote".to_string(),
                            });
                        }
                        Some((converted, _)) => {
                            let share = if let Some(pid) = person_id {
                                let weights: Vec<i64> =
                                    owners.iter().map(|o| o.share_weight).collect();
                                let parts = split_joint(converted, &weights)?;
                                let idx = owners
                                    .iter()
                                    .position(|o| o.person_id == pid)
                                    .expect("filtered owner present");
                                parts[idx]
                            } else {
                                converted
                            };
                            let signed = signed_bucket_contribution(bucket, share)?;
                            let entry = bucket_totals
                                .entry(bucket.as_str().to_string())
                                .or_insert(0);
                            *entry = entry.checked_add(signed).ok_or(MoneyError::Overflow)?;
                        }
                    }
                }
            }
        }

        if let Ok(properties) = tx.all_rows("property") {
            if !properties.is_empty() {
                let prop_owners = load_owner_shares(tx, "property_owner", "property_id")?;
                let prop_obs = crate::property::load_property_observations(tx)?;
                for prop in properties {
                    let prop_id = prop
                        .values
                        .get("id")
                        .and_then(Value::as_i64)
                        .ok_or_else(|| BookError::Other("property.id missing".to_string()))?;
                    let owners = prop_owners.get(&prop_id).map(Vec::as_slice).unwrap_or(&[]);
                    if let Some(pid) = person_id {
                        if !owners.iter().any(|o| o.person_id == pid) {
                            continue;
                        }
                    }

                    let acquired_on = parse_row_date(&prop, "acquired_on")?;
                    let closed_on = parse_row_date(&prop, "closed_on")?;
                    let bucket_str = prop
                        .values
                        .get("bucket")
                        .and_then(Value::as_str)
                        .unwrap_or("real_estate");
                    let bucket = Bucket::from_str_name(bucket_str).ok_or_else(|| {
                        BookError::Other(format!("invalid property bucket: {bucket_str}"))
                    })?;
                    let counts_toward_net_worth = prop
                        .values
                        .get("counts_toward_net_worth")
                        .and_then(Value::as_bool)
                        .unwrap_or(true);
                    let business = prop
                        .values
                        .get("business")
                        .and_then(Value::as_bool)
                        .unwrap_or(false);
                    let (value_minor, _) =
                        crate::property::latest_property_value_as_of(&prop_obs, prop_id, as_of);

                    let status = contributor_status(
                        ContributorInput {
                            opened_on: acquired_on,
                            closed_on,
                            is_debt: false,
                            counts_toward_net_worth,
                            business,
                            balance_minor: value_minor,
                        },
                        as_of,
                        include_entities,
                    );
                    match status {
                        ContributorStatus::Excluded => continue,
                        ContributorStatus::GapUnknownBalance => {
                            gaps.push(SnapshotGapRow {
                                account_id: None,
                                property_id: Some(prop_id),
                                reason: "unknown_balance".to_string(),
                            });
                        }
                        ContributorStatus::Included => {
                            let val = value_minor.expect("included property has value");
                            let share = if let Some(pid) = person_id {
                                let weights: Vec<i64> =
                                    owners.iter().map(|o| o.share_weight).collect();
                                let parts = split_joint(val, &weights)?;
                                let idx = owners
                                    .iter()
                                    .position(|o| o.person_id == pid)
                                    .expect("filtered property owner present");
                                parts[idx]
                            } else {
                                val
                            };
                            let signed = signed_bucket_contribution(bucket, share)?;
                            let entry = bucket_totals
                                .entry(bucket.as_str().to_string())
                                .or_insert(0);
                            *entry = entry.checked_add(signed).ok_or(MoneyError::Overflow)?;
                        }
                    }
                }
            }
        }

        if let Ok(policies) = tx.all_rows("policy") {
            if !policies.is_empty() {
                let pol_owners = load_owner_shares(tx, "policy_owner", "policy_id")?;
                let cash_obs = crate::policies::load_dated_observations(
                    tx,
                    "policy_cash_value_observation",
                    "policy_id",
                )?;
                for pol in policies {
                    let pol_id = pol
                        .values
                        .get("id")
                        .and_then(Value::as_i64)
                        .ok_or_else(|| BookError::Other("policy.id missing".to_string()))?;
                    let counts = pol
                        .values
                        .get("cash_value_counts_toward_net_worth")
                        .and_then(Value::as_bool)
                        .unwrap_or(false);
                    let business = pol
                        .values
                        .get("business")
                        .and_then(Value::as_bool)
                        .unwrap_or(false);
                    if !counts || (business && !include_entities) {
                        continue;
                    }
                    let owners = pol_owners.get(&pol_id).map(Vec::as_slice).unwrap_or(&[]);
                    if let Some(pid) = person_id {
                        if !owners.iter().any(|o| o.person_id == pid) {
                            continue;
                        }
                    }
                    let (val_opt, _) =
                        crate::policies::latest_dated_amount_as_of(&cash_obs, pol_id, as_of);
                    if let Some(val) = val_opt {
                        let share = if let Some(pid) = person_id {
                            let weights: Vec<i64> =
                                owners.iter().map(|o| o.share_weight).collect();
                            let parts = split_joint(val, &weights)?;
                            let idx = owners
                                .iter()
                                .position(|o| o.person_id == pid)
                                .expect("filtered policy owner present");
                            parts[idx]
                        } else {
                            val
                        };
                        let bucket_str = pol
                            .values
                            .get("cash_value_bucket")
                            .and_then(Value::as_str)
                            .unwrap_or("retirement");
                        let bucket = Bucket::from_str_name(bucket_str).ok_or_else(|| {
                            BookError::Other(format!("invalid cash_value_bucket: {bucket_str}"))
                        })?;
                        let signed = signed_bucket_contribution(bucket, share)?;
                        let entry = bucket_totals
                            .entry(bucket.as_str().to_string())
                            .or_insert(0);
                        *entry = entry.checked_add(signed).ok_or(MoneyError::Overflow)?;
                    }
                }
            }
        }

        if let Ok(vehicles) = tx.all_rows("vehicle") {
            if !vehicles.is_empty() {
                let veh_obs = crate::policies::load_dated_observations(
                    tx,
                    "vehicle_value_observation",
                    "vehicle_id",
                )?;
                for veh in vehicles {
                    let veh_id = veh
                        .values
                        .get("id")
                        .and_then(Value::as_i64)
                        .ok_or_else(|| BookError::Other("vehicle.id missing".to_string()))?;
                    let counts = veh
                        .values
                        .get("counts_toward_net_worth")
                        .and_then(Value::as_bool)
                        .unwrap_or(false);
                    let business = veh
                        .values
                        .get("business")
                        .and_then(Value::as_bool)
                        .unwrap_or(false);
                    if !counts || (business && !include_entities) {
                        continue;
                    }
                    let owner_pid = veh.values.get("owner_person_id").and_then(Value::as_i64);
                    if let Some(pid) = person_id {
                        if owner_pid != Some(pid) {
                            continue;
                        }
                    }
                    let (val_opt, _) =
                        crate::policies::latest_dated_amount_as_of(&veh_obs, veh_id, as_of);
                    if let Some(val) = val_opt {
                        let bucket_str = veh
                            .values
                            .get("bucket")
                            .and_then(Value::as_str)
                            .unwrap_or("other_asset");
                        let bucket = Bucket::from_str_name(bucket_str).ok_or_else(|| {
                            BookError::Other(format!("invalid vehicle bucket: {bucket_str}"))
                        })?;
                        let signed = signed_bucket_contribution(bucket, val)?;
                        let entry = bucket_totals
                            .entry(bucket.as_str().to_string())
                            .or_insert(0);
                        *entry = entry.checked_add(signed).ok_or(MoneyError::Overflow)?;
                    }
                }
            }
        }

        gaps.sort_by(|a, b| {
            (a.account_id, a.property_id, &a.reason)
                .cmp(&(b.account_id, b.property_id, &b.reason))
        });
        let buckets: Vec<(String, i64)> = bucket_totals.into_iter().collect();
        let mut total_acc: i128 = 0;
        for (_, amt) in &buckets {
            total_acc += i128::from(*amt);
        }
        let total_minor = i64::try_from(total_acc).map_err(|_| MoneyError::Overflow)?;

        Ok(LiveNetWorth {
            as_of,
            person_id,
            include_entities,
            buckets,
            total_minor,
            gaps,
        })
    }

    impl Book {
        /// Writes today's household snapshot (`SPEC.md` section 10).
        ///
        /// If today already holds an imported snapshot, "Snapshot now" triggers an explicit revise
        /// (`origin = computed`, `revised = true`, `unallocated = 0`, buckets computed from
        /// accounts and properties). Stored snapshots are always household snapshots.
        pub fn snapshot_now(&mut self) -> Result<SnapshotDetail, BookError> {
            let today = self.today()?;
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let settings = load_settings_in_txn(&tx)?;
            let scales = self.cached_currency_scales_in_txn(&tx)?;
            let obs = self.cached_observations_in_exclusive_tx(&tx)?;
            let precomputed_balances = obs.balances_as_of(today);

            let today_str = today.to_string();
            let existing_is_imported = select_snapshot_by_as_of(&tx, &today_str)?
                .and_then(|row| row.values.get("origin").and_then(Value::as_str).map(str::to_owned))
                .as_deref()
                == Some(SnapshotOrigin::Imported.as_str());

            let detail = replace_snapshot_in_txn_with_balances(
                &mut tx,
                Some(db),
                today,
                settings.include_entities,
                existing_is_imported,
                today,
                today,
                Some(&precomputed_balances),
                Some(scales.as_ref()),
            )?
            .ok_or_else(|| BookError::Other("snapshot_now unexpectedly kept frozen".to_string()))?;

            tx.commit().map_err(map_kit_err)?;
            Ok(detail)
        }

        /// Deletes a stored snapshot and its child bucket, gap, and quote rows atomically.
        pub fn delete_snapshot(&mut self, snapshot_id: i64) -> Result<(), BookError> {
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("snapshot", &Value::from(snapshot_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("snapshot {snapshot_id} not found")));
            }

            for child_table in ["snapshot_bucket", "snapshot_gap", "snapshot_quote"] {
                let ids: Vec<i64> = select_by_snapshot_id(&tx, child_table, snapshot_id)?
                    .into_iter()
                    .filter_map(|r| r.values.get("id").and_then(Value::as_i64))
                    .collect();
                for cid in ids {
                    tx.delete(child_table, &Value::from(cid))
                        .map_err(map_kit_err)?;
                }
            }

            crate::custom::delete_record_sidecars_in_txn(&mut tx, "snapshot", snapshot_id)?;
            tx.delete("snapshot", &Value::from(snapshot_id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }

        /// Lists all stored household snapshots sorted chronologically ascending by `as_of`.
        pub fn list_snapshots(&self) -> Result<Vec<SnapshotDetail>, BookError> {
            let db = self.db_ref()?;
            let tx = db.begin().map_err(map_kit_err)?;
            list_snapshots_in_txn(&tx)
        }

        /// Looks up display names for gap account IDs and property IDs in O(gaps) `get_by_pk`
        /// lookups without scanning full `account` or `property` tables.
        #[allow(clippy::type_complexity)]
        pub fn lookup_gap_labels(
            &self,
            gaps: &[SnapshotGapRow],
        ) -> Result<(HashMap<i64, String>, HashMap<i64, String>), BookError> {
            let db = self.db_ref()?;
            if gaps.is_empty() {
                return Ok((HashMap::new(), HashMap::new()));
            }
            let tx = db.begin().map_err(map_kit_err)?;
            lookup_gap_labels_in_txn(&tx, gaps)
        }

        /// Computes the full net-worth overview (live breakdown, stored snapshots, default
        /// `include_entities`, and O(gaps) account/property labels) in a single Kit read
        /// transaction using the cached observation index and cached currency scales.
        #[allow(clippy::type_complexity)]
        pub fn net_worth_overview_snapshot(
            &self,
            person_id: Option<i64>,
            include_entities: Option<bool>,
        ) -> Result<
            (
                LiveNetWorth,
                Vec<SnapshotDetail>,
                bool,
                HashMap<i64, String>,
                HashMap<i64, String>,
            ),
            BookError,
        > {
            let as_of = self.today()?;
            let (tx, observations) = self.begin_read_with_obs_cache()?;
            let settings = load_settings_in_txn(&tx)?;
            let scales = self.cached_currency_scales_in_txn(&tx)?;
            let eff_entities = include_entities.unwrap_or(settings.include_entities);

            let live = live_net_worth_in_txn(
                &tx,
                as_of,
                person_id,
                eff_entities,
                &settings.reporting_currency,
                &scales,
                &observations,
            )?;
            let snapshots = list_snapshots_in_txn(&tx)?;

            let mut all_gaps: Vec<SnapshotGapRow> = Vec::new();
            all_gaps.extend(live.gaps.iter().cloned());
            for snap in &snapshots {
                all_gaps.extend(snap.gaps.iter().cloned());
            }
            let (acc_labels, prop_labels) = if all_gaps.is_empty() {
                (HashMap::new(), HashMap::new())
            } else {
                lookup_gap_labels_in_txn(&tx, &all_gaps)?
            };

            Ok((
                live,
                snapshots,
                settings.include_entities,
                acc_labels,
                prop_labels,
            ))
        }

        /// Computes the live net-worth breakdown as of `today` under optional `person_id`
        /// (ownership shares via [`split_joint`]) and `include_entities` (`business` flag).
        ///
        /// Does not mutate stored household snapshots (`SPEC.md` section 10).
        pub fn live_net_worth(
            &self,
            person_id: Option<i64>,
            include_entities: bool,
        ) -> Result<LiveNetWorth, BookError> {
            let as_of = self.today()?;
            let (tx, observations) = self.begin_read_with_obs_cache()?;
            let settings = load_settings_in_txn(&tx)?;
            let scales = self.cached_currency_scales_in_txn(&tx)?;
            live_net_worth_in_txn(
                &tx,
                as_of,
                person_id,
                include_entities,
                &settings.reporting_currency,
                &scales,
                &observations,
            )
        }
    }
}

#[cfg(feature = "engine")]
pub(crate) use engine_snapshot::{
    convert_to_reporting_indexed, load_currency_scales, load_observations, load_quotes,
    parse_row_date, replace_snapshot_in_txn_with_balances, select_snapshot_by_as_of,
    ObservationCache, ObservationRecord, QuoteIndex,
};
#[cfg(feature = "engine")]
pub use engine_snapshot::{
    load_snapshot_in_txn, replace_snapshot_in_txn, save_imported_snapshot_in_txn,
};
