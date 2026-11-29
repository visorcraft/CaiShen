use serde::{Deserialize, Serialize};

use crate::schema::INVESTMENT_KINDS;
use crate::time::Date;
use crate::AccountRow;

/// Status of an `expected_inflow` investment account (`SPEC.md` section 8).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExpectedInflowStatus {
    Open,
    Received,
}

impl ExpectedInflowStatus {
    pub const fn as_str(self) -> &'static str {
        match self {
            ExpectedInflowStatus::Open => "open",
            ExpectedInflowStatus::Received => "received",
        }
    }

    pub fn from_str_name(value: &str) -> Option<Self> {
        match value {
            "open" => Some(ExpectedInflowStatus::Open),
            "received" => Some(ExpectedInflowStatus::Received),
            _ => None,
        }
    }
}

/// Returns `true` if `kind` belongs to the Investments register (`SPEC.md` section 8).
///
/// Foreign-currency bank accounts have kind `checking` / `savings` / `cash` and return `false`.
pub fn is_investment_kind(kind: &str) -> bool {
    INVESTMENT_KINDS.contains(&kind)
}

/// Returns `true` when an expected inflow counts toward register totals and net worth.
pub fn expected_inflow_counts(status: ExpectedInflowStatus) -> bool {
    matches!(status, ExpectedInflowStatus::Open)
}

/// Registered currency or user-defined unit (e.g. `USD` scale 2, `BTC` scale 8, `JPY` scale 0).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CurrencyRecord {
    pub code: String,
    pub scale: u32,
}

/// Stored exchange-rate or unit-price quote (`SPEC.md` sections 5 and 8).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuoteEntry {
    pub id: i64,
    pub base_code: String,
    pub quote_currency: String,
    pub numerator: i64,
    pub denominator: i64,
    pub as_of: Date,
}

/// Input for adding a manual exchange-rate or unit-price quote.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewQuote {
    pub base_code: String,
    pub quote_currency: String,
    pub numerator: i64,
    pub denominator: i64,
    pub as_of: Date,
}

/// Detail record for an `expected_inflow` account (`SPEC.md` section 8).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExpectedInflowDetail {
    pub account_id: i64,
    pub reason: Option<String>,
    pub tax_year: Option<i64>,
    pub status: ExpectedInflowStatus,
    pub received_on: Option<Date>,
}

/// Detail record for a `receivable` account (`SPEC.md` section 8).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReceivableDetail {
    pub account_id: i64,
    pub counterparty_name: String,
}

/// Materialized row for the Investments register, combining [`AccountRow`] with investment-specific
/// detail fields and missing-quote status.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InvestmentRow {
    pub account: AccountRow,
    pub counterparty_name: Option<String>,
    pub inflow_reason: Option<String>,
    pub inflow_tax_year: Option<i64>,
    pub inflow_status: Option<ExpectedInflowStatus>,
    pub inflow_received_on: Option<Date>,
    pub missing_quote: bool,
}

#[cfg(feature = "engine")]
mod engine_quotes {
    use std::collections::{HashMap, HashSet};

    use mongreldb_kit::Transaction;
    use serde_json::{Map, Value};

    use crate::book::{collect_accounts_and_footer_in_txn, map_kit_err, Book};
    use crate::money::{
        is_valid_currency_code, iso4217_currency_scale, MoneyError, MAX_CURRENCY_SCALE,
    };
    use crate::row_util::{
        clean_opt_ref, row_i64, row_opt_str, row_parse_date as parse_row_date, row_req_i64,
        row_str,
    };
    use crate::schema::INVESTMENT_KINDS;
    use crate::snapshot::{load_quotes, load_snapshot_in_txn, SnapshotDetail};
    use crate::time::Date;
    use crate::{BookError, ConstraintKind, Footer, RegisterFilter};

    use super::{
        is_investment_kind, CurrencyRecord, ExpectedInflowDetail, ExpectedInflowStatus,
        InvestmentRow, NewQuote, QuoteEntry, ReceivableDetail,
    };

    /// Returns the set of `expected_inflow` account IDs that are marked `received` on or before
    /// `as_of` and therefore excluded from totals and snapshots.
    pub(crate) fn load_received_inflow_ids(
        tx: &Transaction<'_>,
        as_of: Date,
    ) -> Result<HashSet<i64>, BookError> {
        let mut received = HashSet::new();
        for row in tx.all_rows("expected_inflow_detail").map_err(map_kit_err)? {
            let Some(account_id) = row_i64(&row, "account_id") else {
                continue;
            };
            let status = row_str(&row, "status")
                .and_then(ExpectedInflowStatus::from_str_name)
                .unwrap_or(ExpectedInflowStatus::Open);
            if status == ExpectedInflowStatus::Received {
                let received_on = parse_row_date(&row, "received_on")?;
                if received_on.is_none_or(|d| d <= as_of) {
                    received.insert(account_id);
                }
            }
        }
        Ok(received)
    }

    impl Book {
        /// Lists all registered currencies and units sorted alphabetically by code.
        pub fn list_currencies(&self) -> Result<Vec<CurrencyRecord>, BookError> {
            let scales = self.cached_currency_scales()?;
            let mut out: Vec<CurrencyRecord> = scales
                .iter()
                .map(|(code, &scale)| CurrencyRecord {
                    code: code.clone(),
                    scale,
                })
                .collect();
            out.sort_by(|a, b| a.code.cmp(&b.code));
            Ok(out)
        }

        /// Registers a currency or user-defined unit (e.g. `EUR`, `BTC`, `THB`).
        ///
        /// Once a currency is registered, changing its scale is refused with
        /// [`BookError::InvalidConstraint`] so stored minor-unit balances are never silently
        /// rescaled. Re-registering an existing currency with the same scale is idempotent.
        pub fn upsert_currency(&mut self, code: &str, scale: u32) -> Result<CurrencyRecord, BookError> {
            let normalized = code.trim().to_uppercase();
            if !is_valid_currency_code(&normalized) || scale > MAX_CURRENCY_SCALE {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let existing = tx
                .get_by_pk("currency", &Value::from(normalized.as_str()))
                .map_err(map_kit_err)?;
            if let Some(existing_row) = existing {
                let existing_scale = row_i64(&existing_row, "scale")
                    .and_then(|s| u32::try_from(s).ok())
                    .ok_or_else(|| BookError::Other("currency.scale invalid".to_string()))?;
                if existing_scale != scale {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                return Ok(CurrencyRecord {
                    code: normalized,
                    scale: existing_scale,
                });
            }
            if iso4217_currency_scale(&normalized).is_some_and(|canonical| scale != canonical) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let mut row = Map::new();
            row.insert("code".to_string(), Value::from(normalized.as_str()));
            row.insert("scale".to_string(), Value::from(i64::from(scale)));
            tx.insert("currency", row).map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)?;
            self.invalidate_currency_scales_cache();
            Ok(CurrencyRecord {
                code: normalized,
                scale,
            })
        }

        /// Deletes a registered currency if it is unused by the book.
        pub fn delete_currency(&mut self, code: &str) -> Result<(), BookError> {
            let normalized = code.trim().to_uppercase();
            if normalized.is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("currency", &Value::from(normalized.as_str()))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("currency {normalized} not found")));
            }
            if let Some(settings) = tx
                .get_by_pk("book_settings", &Value::from(1))
                .map_err(map_kit_err)?
            {
                if row_str(&settings, "reporting_currency") == Some(normalized.as_str()) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Restrict));
                }
            }
            for acc in tx.all_rows("account").map_err(map_kit_err)? {
                if row_str(&acc, "currency") == Some(normalized.as_str()) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Restrict));
                }
            }
            for q in tx.all_rows("quote").map_err(map_kit_err)? {
                if row_str(&q, "base_code") == Some(normalized.as_str())
                    || row_str(&q, "quote_currency") == Some(normalized.as_str())
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Restrict));
                }
            }
            for q in tx.all_rows("snapshot_quote").map_err(map_kit_err)? {
                if row_str(&q, "base_code") == Some(normalized.as_str())
                    || row_str(&q, "quote_currency") == Some(normalized.as_str())
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Restrict));
                }
            }
            tx.delete("currency", &Value::from(normalized.as_str()))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)?;
            self.invalidate_currency_scales_cache();
            Ok(())
        }

        /// Lists all stored quotes, newest `as_of` first, then `base_code` ascending, then `id` descending.
        pub fn list_quotes(&self) -> Result<Vec<QuoteEntry>, BookError> {
            let db = self.db_ref()?;
            let tx = db.begin().map_err(map_kit_err)?;
            let mut entries: Vec<QuoteEntry> = load_quotes(&tx)?
                .into_iter()
                .map(|q| QuoteEntry {
                    id: q.id,
                    base_code: q.base_code,
                    quote_currency: q.quote_currency,
                    numerator: q.numerator,
                    denominator: q.denominator,
                    as_of: q.as_of,
                })
                .collect();
            entries.sort_by(|a, b| {
                b.as_of
                    .cmp(&a.as_of)
                    .then_with(|| a.base_code.cmp(&b.base_code))
                    .then_with(|| a.quote_currency.cmp(&b.quote_currency))
                    .then_with(|| b.id.cmp(&a.id))
            });
            Ok(entries)
        }

        /// Adds a manual exchange-rate or unit-price quote without rewriting any existing snapshot.
        pub fn add_quote(&mut self, req: NewQuote) -> Result<QuoteEntry, BookError> {
            let base = req.base_code.trim().to_uppercase();
            let quote = req.quote_currency.trim().to_uppercase();
            if !is_valid_currency_code(&base)
                || !is_valid_currency_code(&quote)
                || base == quote
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            if req.numerator < 0 || req.denominator <= 0 {
                return Err(BookError::Money(MoneyError::BadRatio));
            }
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("currency", &Value::from(base.as_str()))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
            }
            if tx
                .get_by_pk("currency", &Value::from(quote.as_str()))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
            }

            let mut row = Map::new();
            row.insert("base_code".to_string(), Value::from(base.as_str()));
            row.insert("quote_currency".to_string(), Value::from(quote.as_str()));
            row.insert("numerator".to_string(), Value::from(req.numerator));
            row.insert("denominator".to_string(), Value::from(req.denominator));
            row.insert("as_of".to_string(), Value::from(req.as_of.to_string()));
            let inserted = tx.insert("quote", row).map_err(map_kit_err)?;
            let id = row_req_i64(&inserted, "quote", "id")?;
            tx.commit().map_err(map_kit_err)?;

            Ok(QuoteEntry {
                id,
                base_code: base,
                quote_currency: quote,
                numerator: req.numerator,
                denominator: req.denominator,
                as_of: req.as_of,
            })
        }

        /// Deletes a stored quote by id without rewriting existing snapshots that copied it.
        pub fn delete_quote(&mut self, quote_id: i64) -> Result<(), BookError> {
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("quote", &Value::from(quote_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("quote {quote_id} not found")));
            }
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "quote", quote_id)?;
            tx.delete("quote", &Value::from(quote_id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }

        /// Sets or updates the counterparty name on a `receivable` account.
        pub fn set_receivable_detail(
            &mut self,
            account_id: i64,
            counterparty_name: &str,
        ) -> Result<ReceivableDetail, BookError> {
            let trimmed = counterparty_name.trim();
            if trimmed.is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let acc = tx
                .get_by_pk("account", &Value::from(account_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("account {account_id} not found")))?;
            if row_str(&acc, "kind") != Some("receivable") {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            let existing = tx
                .get_by_pk("receivable_detail", &Value::from(account_id))
                .map_err(map_kit_err)?;
            if existing.is_some() {
                let mut patch = Map::new();
                patch.insert("counterparty_name".to_string(), Value::from(trimmed));
                tx.update("receivable_detail", &Value::from(account_id), patch)
                    .map_err(map_kit_err)?;
            } else {
                let mut row = Map::new();
                row.insert("account_id".to_string(), Value::from(account_id));
                row.insert("counterparty_name".to_string(), Value::from(trimmed));
                tx.insert("receivable_detail", row).map_err(map_kit_err)?;
            }
            tx.commit().map_err(map_kit_err)?;

            Ok(ReceivableDetail {
                account_id,
                counterparty_name: trimmed.to_string(),
            })
        }

        /// Sets or updates detail fields (`reason`, `tax_year`, `status`, `received_on`) on an
        /// `expected_inflow` account, refreshing today's computed snapshot if present/eligible.
        pub fn set_expected_inflow_detail(
            &mut self,
            detail: ExpectedInflowDetail,
        ) -> Result<ExpectedInflowDetail, BookError> {
            if let Some(year) = detail.tax_year {
                if !(1900..=9999).contains(&year) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
            }
            let _write_guard = self.backup_gate.enter_write();
            let today = self.today()?;
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let acc = tx
                .get_by_pk("account", &Value::from(detail.account_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| {
                    BookError::Other(format!("account {} not found", detail.account_id))
                })?;
            if row_str(&acc, "kind") != Some("expected_inflow") {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            let reason = clean_opt_ref(detail.reason.as_deref());
            let received_on = match detail.status {
                ExpectedInflowStatus::Open => None,
                ExpectedInflowStatus::Received => detail.received_on.or(Some(today)),
            };

            let existing = tx
                .get_by_pk("expected_inflow_detail", &Value::from(detail.account_id))
                .map_err(map_kit_err)?;
            if existing.is_some() {
                let mut patch = Map::new();
                patch.insert(
                    "reason".to_string(),
                    reason.as_deref().map_or(Value::Null, Value::from),
                );
                patch.insert(
                    "tax_year".to_string(),
                    detail.tax_year.map_or(Value::Null, Value::from),
                );
                patch.insert("status".to_string(), Value::from(detail.status.as_str()));
                patch.insert(
                    "received_on".to_string(),
                    received_on.map_or(Value::Null, |d| Value::from(d.to_string())),
                );
                tx.update(
                    "expected_inflow_detail",
                    &Value::from(detail.account_id),
                    patch,
                )
                .map_err(map_kit_err)?;
            } else {
                let mut row = Map::new();
                row.insert("account_id".to_string(), Value::from(detail.account_id));
                row.insert(
                    "reason".to_string(),
                    reason.as_deref().map_or(Value::Null, Value::from),
                );
                row.insert(
                    "tax_year".to_string(),
                    detail.tax_year.map_or(Value::Null, Value::from),
                );
                row.insert("status".to_string(), Value::from(detail.status.as_str()));
                row.insert(
                    "received_on".to_string(),
                    received_on.map_or(Value::Null, |d| Value::from(d.to_string())),
                );
                tx.insert("expected_inflow_detail", row)
                    .map_err(map_kit_err)?;
            }

            // Refresh today's computed snapshot in the same transaction when one already exists
            // (imported snapshots remain frozen via `snapshot_write_action`).
            self.refresh_today_snapshot_if_present_in_txn(&mut tx, today)?;

            tx.commit().map_err(map_kit_err)?;
            Ok(ExpectedInflowDetail {
                account_id: detail.account_id,
                reason,
                tax_year: detail.tax_year,
                status: detail.status,
                received_on,
            })
        }

        /// Lists investment accounts (`INVESTMENT_KINDS`) enriched with receivable counterparty,
        /// expected-inflow status/reason/tax_year/received_on, and `missing_quote` indicator.
        pub fn list_investments(
            &self,
            mut filter: RegisterFilter,
        ) -> Result<Vec<InvestmentRow>, BookError> {
            normalize_investment_kinds(&mut filter);
            filter.validate("account")?;
            let today = self.today()?;
            let as_of = filter.as_of.unwrap_or(today);
            let (tx, ctx) = self.begin_read_with_row_context(as_of)?;
            let (accounts, _) =
                collect_accounts_and_footer_in_txn(&tx, &ctx, &filter, as_of, true, false, |_| {})?;
            enrich_investments_in_txn(&tx, accounts)
        }

        /// Lists investment accounts, register footer, and today's stored snapshot in ONE Kit
        /// read transaction.
        pub fn investments_view_snapshot(
            &self,
            mut filter: RegisterFilter,
        ) -> Result<(Vec<InvestmentRow>, Footer, Option<SnapshotDetail>), BookError> {
            normalize_investment_kinds(&mut filter);
            filter.validate("account")?;
            let today = self.today()?;
            let as_of = filter.as_of.unwrap_or(today);
            let (tx, ctx) = self.begin_read_with_row_context(as_of)?;
            let (accounts, footer) =
                collect_accounts_and_footer_in_txn(&tx, &ctx, &filter, as_of, true, true, |_| {})?;
            let rows = enrich_investments_in_txn(&tx, accounts)?;
            let snapshot = load_snapshot_in_txn(&tx, today)?;
            Ok((rows, footer, snapshot))
        }
    }

    fn normalize_investment_kinds(filter: &mut RegisterFilter) {
        let requested = filter.kinds.take();
        let effective_kinds: Vec<String> = match requested {
            None => INVESTMENT_KINDS.iter().map(|s| (*s).to_string()).collect(),
            Some(kinds) => kinds
                .into_iter()
                .filter(|k| is_investment_kind(k))
                .collect(),
        };
        filter.kinds = Some(effective_kinds);
    }

    fn enrich_investments_in_txn(
        tx: &Transaction<'_>,
        accounts: Vec<crate::AccountRow>,
    ) -> Result<Vec<InvestmentRow>, BookError> {
        if accounts.is_empty() {
            return Ok(Vec::new());
        }
        let has_receivables = accounts.iter().any(|a| a.kind == "receivable");
        let has_inflows = accounts.iter().any(|a| a.kind == "expected_inflow");

        let mut receivables: HashMap<i64, String> = HashMap::new();
        if has_receivables {
            for row in tx.all_rows("receivable_detail").map_err(map_kit_err)? {
                if let (Some(acc_id), Some(cp)) =
                    (row_i64(&row, "account_id"), row_str(&row, "counterparty_name"))
                {
                    receivables.insert(acc_id, cp.to_string());
                }
            }
        }

        let mut inflows: HashMap<i64, ExpectedInflowDetail> = HashMap::new();
        if has_inflows {
            for row in tx.all_rows("expected_inflow_detail").map_err(map_kit_err)? {
                let Some(acc_id) = row_i64(&row, "account_id") else {
                    continue;
                };
                let status = row_str(&row, "status")
                    .and_then(ExpectedInflowStatus::from_str_name)
                    .unwrap_or(ExpectedInflowStatus::Open);
                inflows.insert(
                    acc_id,
                    ExpectedInflowDetail {
                        account_id: acc_id,
                        reason: row_opt_str(&row, "reason"),
                        tax_year: row_i64(&row, "tax_year"),
                        status,
                        received_on: parse_row_date(&row, "received_on")?,
                    },
                );
            }
        }

        let mut out = Vec::with_capacity(accounts.len());
        for account in accounts {
            let missing_quote =
                account.balance_minor.is_some() && account.converted_balance_minor.is_none();
            let counterparty_name = receivables.remove(&account.id);
            let inflow = inflows.remove(&account.id);
            let inflow_status = if account.kind == "expected_inflow" {
                Some(inflow.as_ref().map_or(ExpectedInflowStatus::Open, |d| d.status))
            } else {
                None
            };
            let (inflow_reason, inflow_tax_year, inflow_received_on) = match inflow {
                Some(d) => (d.reason, d.tax_year, d.received_on),
                None => (None, None, None),
            };
            out.push(InvestmentRow {
                counterparty_name,
                inflow_reason,
                inflow_tax_year,
                inflow_status,
                inflow_received_on,
                missing_quote,
                account,
            });
        }
        Ok(out)
    }
}

#[cfg(feature = "engine")]
pub(crate) use engine_quotes::load_received_inflow_ids;
