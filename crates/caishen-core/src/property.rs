use serde::{Deserialize, Serialize};

use crate::money::MoneyError;
use crate::snapshot::Bucket;
use crate::time::Date;
use crate::{AccountRow, OwnerSummary, Patch};

/// Computes displayed property equity (`value - linked_loan_balance`).
///
/// Equity is a derived view on the Property screen and is NEVER stored as a net-worth bucket
/// (`SPEC.md` section 9). If property value is unknown, or if a linked loan exists whose balance
/// is unknown, equity is `None` (unknown).
pub fn compute_equity(
    property_value_minor: Option<i64>,
    has_linked_loan: bool,
    linked_loan_balance_minor: Option<i64>,
) -> Result<Option<i64>, MoneyError> {
    let Some(value) = property_value_minor else {
        return Ok(None);
    };
    if !has_linked_loan {
        return Ok(Some(value));
    }
    let Some(owed) = linked_loan_balance_minor else {
        return Ok(None);
    };
    value
        .checked_sub(owed)
        .ok_or(MoneyError::Overflow)
        .map(Some)
}

/// Input for updating loan-specific details and payoff plan (`SPEC.md` section 8).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoanDetailInput {
    pub account_id: i64,
    pub interest_rate_bps: Option<i64>,
    pub payment_amount: Option<i64>,
    pub payment_cadence: Option<String>,
    pub next_due_on: Option<Date>,
    pub original_amount: Option<i64>,
    pub payoff_payment_amount: Option<i64>,
    pub payoff_cadence: Option<String>,
    pub payoff_target_date: Option<Date>,
    pub linked_property_id: Option<i64>,
    pub linked_vehicle_id: Option<i64>,
}

/// Partial update of loan detail. Omitted fields stay unchanged (`Patch::Keep`).
///
/// Explicit JSON `null` is `Patch::Clear` and stores SQL NULL. Blank cadence strings clear the
/// cadence, matching [`LoanDetailInput`].
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PatchLoanDetail {
    pub account_id: i64,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub interest_rate_bps: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub payment_amount: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub payment_cadence: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub next_due_on: Patch<Date>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub original_amount: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub payoff_payment_amount: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub payoff_cadence: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub payoff_target_date: Patch<Date>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub linked_property_id: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub linked_vehicle_id: Patch<i64>,
}

/// Materialized row for the Loans register (`SPEC.md` section 8).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoanRow {
    pub account: AccountRow,
    pub interest_rate_bps: Option<i64>,
    pub payment_amount: Option<i64>,
    pub payment_cadence: Option<String>,
    pub next_due_on: Option<Date>,
    pub original_amount: Option<i64>,
    pub payoff_payment_amount: Option<i64>,
    pub payoff_cadence: Option<String>,
    pub payoff_target_date: Option<Date>,
    pub linked_property_id: Option<i64>,
    pub linked_property_nickname: Option<String>,
    pub linked_vehicle_id: Option<i64>,
}

/// Input for creating a property record (`SPEC.md` section 9).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewProperty {
    pub nickname: String,
    pub kind: String,
    pub street: Option<String>,
    pub locality: Option<String>,
    pub region: Option<String>,
    pub postal_code: Option<String>,
    pub country: Option<String>,
    pub primary_owner_id: i64,
    pub additional_owner_ids: Vec<i64>,
    pub acquired_on: Option<Date>,
    pub closed_on: Option<Date>,
    pub value_basis: Option<String>,
    pub hoa_amount: Option<i64>,
    pub hoa_cadence: Option<String>,
    pub property_tax_amount: Option<i64>,
    pub property_tax_cadence: Option<String>,
    pub linked_loan_id: Option<i64>,
    pub linked_policy_id: Option<i64>,
    pub bucket: Option<Bucket>,
    pub counts_toward_net_worth: Option<bool>,
    pub business: Option<bool>,
    pub notes: Option<String>,
}

/// Input for updating an existing property record with optimistic concurrency (`expected_version`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateProperty {
    pub id: i64,
    pub expected_version: i64,
    pub nickname: String,
    pub kind: String,
    pub street: Option<String>,
    pub locality: Option<String>,
    pub region: Option<String>,
    pub postal_code: Option<String>,
    pub country: Option<String>,
    pub primary_owner_id: i64,
    pub additional_owner_ids: Vec<i64>,
    pub acquired_on: Option<Date>,
    pub closed_on: Option<Date>,
    pub value_basis: Option<String>,
    pub hoa_amount: Option<i64>,
    pub hoa_cadence: Option<String>,
    pub property_tax_amount: Option<i64>,
    pub property_tax_cadence: Option<String>,
    pub linked_loan_id: Option<i64>,
    pub linked_policy_id: Option<i64>,
    pub bucket: Bucket,
    pub counts_toward_net_worth: bool,
    pub business: bool,
    pub notes: Option<String>,
}

/// Input for appending a property value observation (`None` appends an unknown value).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PropertyValueEdit {
    pub property_id: i64,
    pub expected_version: i64,
    pub amount: Option<i64>,
    pub as_of: Date,
}

/// Stored historical valuation observation for a property (`property_value_observation`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PropertyValueRecord {
    pub id: i64,
    pub property_id: i64,
    pub amount_minor: Option<i64>,
    pub as_of: Date,
    pub recorded_at: i64,
    pub source: String,
}

/// Materialized row for the Property register (`SPEC.md` section 9).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PropertyRow {
    pub id: i64,
    pub nickname: String,
    pub kind: String,
    pub street: Option<String>,
    pub locality: Option<String>,
    pub region: Option<String>,
    pub postal_code: Option<String>,
    pub country: Option<String>,
    pub acquired_on: Option<Date>,
    pub closed_on: Option<Date>,
    pub value_minor: Option<i64>,
    pub value_as_of: Option<Date>,
    pub value_basis: Option<String>,
    pub hoa_amount: Option<i64>,
    pub hoa_cadence: Option<String>,
    pub property_tax_amount: Option<i64>,
    pub property_tax_cadence: Option<String>,
    pub linked_loan_id: Option<i64>,
    pub linked_loan_name: Option<String>,
    pub linked_loan_balance_minor: Option<i64>,
    pub linked_policy_id: Option<i64>,
    pub equity_minor: Option<i64>,
    pub bucket: Bucket,
    pub counts_toward_net_worth: bool,
    pub business: bool,
    pub notes: Option<String>,
    pub version: i64,
    pub owner_ids: Vec<i64>,
    pub owners: Vec<OwnerSummary>,
    pub is_joint: bool,
}

/// Totals footer for the Property register.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PropertyFooter {
    pub visible_value_total_minor: i64,
    pub visible_linked_loan_total_minor: i64,
    pub visible_equity_total_minor: i64,
    pub household_value_total_minor: i64,
    pub visible_excluded_count: usize,
    pub household_excluded_count: usize,
}

#[cfg(feature = "engine")]
mod engine_property {
    use std::collections::HashMap;

    use mongreldb_kit::{Row, Transaction};
    use serde_json::{Map, Value};

    use crate::book::{
        build_single_account_row_in_txn, collect_accounts_and_footer_in_txn, load_settings_in_txn,
        map_kit_err, Book,
    };
    use crate::money::MoneyError;
    use crate::row_util::{
        build_owner_summaries, clean_opt_ref as clean_opt, latest_dated_amount_as_of,
        load_dated_observations, load_owner_entries, load_people_display, next_recorded_at_for,
        next_version, put_opt_date, put_opt_i64, put_opt_str, row_bool, row_bool_or, row_i64,
        row_opt_str, row_parse_date as parse_row_date, row_req_i64, row_str, row_str_or_empty,
        validate_opt_cadence, validate_opt_nonneg, DatedObservationMap, OwnerEntriesByParent,
        OwnerEntry,
    };
    use crate::Patch;
    use crate::schema::PROPERTY_KINDS;
    use crate::snapshot::{
        convert_to_reporting_indexed, load_snapshot_in_txn,
        replace_snapshot_in_txn_with_balances, Bucket, ObservationCache, QuoteIndex,
        SnapshotDetail,
    };
    use crate::time::Date;
    use crate::{BookError, ConstraintKind, Footer, RegisterFilter};

    use super::{
        compute_equity, LoanDetailInput, LoanRow, NewProperty, PatchLoanDetail, PropertyFooter,
        PropertyRow, PropertyValueEdit, PropertyValueRecord, UpdateProperty,
    };

    fn resolve_opt_text(patch: Patch<String>, existing: Option<String>) -> Option<String> {
        match patch {
            Patch::Keep => existing,
            Patch::Clear => None,
            Patch::Set(v) => clean_opt(Some(v.as_str())),
        }
    }

    fn resolve_opt_i64(patch: Patch<i64>, existing: Option<i64>) -> Option<i64> {
        match patch {
            Patch::Keep => existing,
            Patch::Clear => None,
            Patch::Set(v) => Some(v),
        }
    }

    fn resolve_opt_date(patch: Patch<Date>, existing: Option<Date>) -> Option<Date> {
        match patch {
            Patch::Keep => existing,
            Patch::Clear => None,
            Patch::Set(v) => Some(v),
        }
    }

    fn existing_text(row: Option<&Row>, col: &str) -> Option<String> {
        row.and_then(|r| row_opt_str(r, col))
    }

    fn existing_i64(row: Option<&Row>, col: &str) -> Option<i64> {
        row.and_then(|r| row_i64(r, col))
    }

    fn existing_date(row: Option<&Row>, col: &str) -> Result<Option<Date>, BookError> {
        match row {
            Some(r) => parse_row_date(r, col),
            None => Ok(None),
        }
    }

    struct LoanBalanceInfo {
        name: String,
        converted_balance_minor: Option<i64>,
    }

    struct PropertyRowContext {
        people: HashMap<i64, (String, Option<String>)>,
        owners_by_prop: OwnerEntriesByParent,
        observations: DatedObservationMap,
        loans: HashMap<i64, LoanBalanceInfo>,
    }

    fn load_property_context(
        tx: &Transaction<'_>,
        obs_cache: &ObservationCache,
        scales: &HashMap<String, u32>,
        as_of: Date,
    ) -> Result<PropertyRowContext, BookError> {
        let settings = load_settings_in_txn(tx)?;
        let quotes = QuoteIndex::load_for_reporting(tx, &settings.reporting_currency, scales, as_of)?;
        let observations =
            load_dated_observations(tx, "property_value_observation", "property_id")?;

        let people = load_people_display(tx)?;
        let owners_by_prop = load_owner_entries(tx, "property_owner", "property_id")?;

        let mut loans = HashMap::new();
        for acc in tx.all_rows("account").map_err(map_kit_err)? {
            if row_str(&acc, "kind") != Some("loan") {
                continue;
            }
            let Some(acc_id) = row_i64(&acc, "id") else {
                continue;
            };
            let name = row_str_or_empty(&acc, "name");
            let currency = row_str(&acc, "currency").unwrap_or("USD");
            let native = obs_cache.latest_balance_as_of(acc_id, as_of);
            let converted = match native {
                None => None,
                Some(v) => convert_to_reporting_indexed(
                    v,
                    currency,
                    &settings.reporting_currency,
                    scales,
                    &quotes,
                )?
                .map(|(c, _)| c),
            };
            loans.insert(
                acc_id,
                LoanBalanceInfo {
                    name,
                    converted_balance_minor: converted,
                },
            );
        }

        Ok(PropertyRowContext {
            people,
            owners_by_prop,
            observations,
            loans,
        })
    }

    fn build_property_row(
        row: &Row,
        ctx: &PropertyRowContext,
        as_of: Date,
    ) -> Result<PropertyRow, BookError> {
        let id = row_req_i64(row, "property", "id")?;
        let bucket_str = row_str(row, "bucket").unwrap_or("real_estate");
        let bucket = Bucket::from_str_name(bucket_str)
            .ok_or_else(|| BookError::Other(format!("invalid property.bucket: {bucket_str}")))?;
        let (value_minor, value_as_of) = latest_dated_amount_as_of(&ctx.observations, id, as_of);

        let linked_loan_id = row_i64(row, "linked_loan_id");
        let (linked_loan_name, linked_loan_balance_minor) = match linked_loan_id {
            None => (None, None),
            Some(lid) => ctx.loans.get(&lid).map_or((None, None), |info| {
                (Some(info.name.clone()), info.converted_balance_minor)
            }),
        };
        let equity_minor =
            compute_equity(value_minor, linked_loan_id.is_some(), linked_loan_balance_minor)?;

        let owner_entries = ctx
            .owners_by_prop
            .get(&id)
            .map(Vec::as_slice)
            .unwrap_or(&[]);
        let (owner_ids, owners, is_joint) = build_owner_summaries(owner_entries, &ctx.people);

        Ok(PropertyRow {
            id,
            nickname: row_str_or_empty(row, "nickname"),
            kind: row_str(row, "kind").unwrap_or("other").to_string(),
            street: row_opt_str(row, "street"),
            locality: row_opt_str(row, "locality"),
            region: row_opt_str(row, "region"),
            postal_code: row_opt_str(row, "postal_code"),
            country: row_opt_str(row, "country"),
            acquired_on: parse_row_date(row, "acquired_on")?,
            closed_on: parse_row_date(row, "closed_on")?,
            value_minor,
            value_as_of,
            value_basis: row_opt_str(row, "value_basis"),
            hoa_amount: row_i64(row, "hoa_amount"),
            hoa_cadence: row_opt_str(row, "hoa_cadence"),
            property_tax_amount: row_i64(row, "property_tax_amount"),
            property_tax_cadence: row_opt_str(row, "property_tax_cadence"),
            linked_loan_id,
            linked_loan_name,
            linked_loan_balance_minor,
            linked_policy_id: row_i64(row, "linked_policy_id"),
            equity_minor,
            bucket,
            counts_toward_net_worth: row_bool_or(row, "counts_toward_net_worth", true),
            business: row_bool(row, "business"),
            notes: row_opt_str(row, "notes"),
            version: row_i64(row, "version").unwrap_or(1),
            owner_ids,
            owners,
            is_joint,
        })
    }

    /// Materializes a single [`PropertyRow`] using scoped PK lookups (0-1 loan lookup, lazy quotes
    /// only for foreign-currency linked loans, scoped owners, and optional single-property value
    /// scan) instead of full-book scans.
    fn build_single_property_row_in_txn(
        tx: &Transaction<'_>,
        row: &Row,
        obs_cache: &ObservationCache,
        scales: &HashMap<String, u32>,
        has_observations: bool,
        as_of: Date,
    ) -> Result<PropertyRow, BookError> {
        let id = row_req_i64(row, "property", "id")?;
        let bucket_str = row_str(row, "bucket").unwrap_or("real_estate");
        let bucket = Bucket::from_str_name(bucket_str)
            .ok_or_else(|| BookError::Other(format!("invalid property.bucket: {bucket_str}")))?;

        let (value_minor, value_as_of) = if has_observations {
            let mut best: Option<(Date, i64, i64, Option<i64>)> = None;
            for obs in tx
                .all_rows("property_value_observation")
                .map_err(map_kit_err)?
            {
                if row_i64(&obs, "property_id") != Some(id) {
                    continue;
                }
                let Some(oid) = row_i64(&obs, "id") else {
                    continue;
                };
                let Some(obs_date) = parse_row_date(&obs, "as_of")? else {
                    continue;
                };
                if obs_date > as_of {
                    continue;
                }
                let rec = row_i64(&obs, "recorded_at").unwrap_or(0);
                let replace = match best {
                    None => true,
                    Some((d, r, prev_id, _)) => (obs_date, rec, oid) > (d, r, prev_id),
                };
                if replace {
                    best = Some((obs_date, rec, oid, row_i64(&obs, "amount")));
                }
            }
            match best {
                Some((d, _, _, amt)) => (amt, Some(d)),
                None => (None, None),
            }
        } else {
            (None, None)
        };

        let linked_loan_id = row_i64(row, "linked_loan_id");
        let (linked_loan_name, linked_loan_balance_minor) = match linked_loan_id {
            None => (None, None),
            Some(lid) => match tx
                .get_by_pk("account", &Value::from(lid))
                .map_err(map_kit_err)?
            {
                Some(acc) if row_str(&acc, "kind") == Some("loan") => {
                    let name = row_str_or_empty(&acc, "name");
                    let currency = row_str(&acc, "currency").unwrap_or("USD");
                    let native = obs_cache.latest_balance_as_of(lid, as_of);
                    let converted = match native {
                        None => None,
                        Some(v) => {
                            let settings = load_settings_in_txn(tx)?;
                            if currency == settings.reporting_currency {
                                Some(v)
                            } else {
                                let quotes = QuoteIndex::load_for_reporting(
                                    tx,
                                    &settings.reporting_currency,
                                    scales,
                                    as_of,
                                )?;
                                convert_to_reporting_indexed(
                                    v,
                                    currency,
                                    &settings.reporting_currency,
                                    scales,
                                    &quotes,
                                )?
                                .map(|(c, _)| c)
                            }
                        }
                    };
                    (Some(name), converted)
                }
                _ => (None, None),
            },
        };
        let equity_minor =
            compute_equity(value_minor, linked_loan_id.is_some(), linked_loan_balance_minor)?;

        let mut owner_entries = Vec::new();
        for o in tx.all_rows("property_owner").map_err(map_kit_err)? {
            if row_i64(&o, "property_id") != Some(id) {
                continue;
            }
            if let Some(pid) = row_i64(&o, "person_id") {
                owner_entries.push(OwnerEntry {
                    position: row_i64(&o, "position").unwrap_or(0),
                    person_id: pid,
                    share_weight: row_i64(&o, "share_weight").unwrap_or(1),
                });
            }
        }
        owner_entries.sort_by_key(|o| (o.position, o.person_id));
        let mut people = HashMap::with_capacity(owner_entries.len());
        for entry in &owner_entries {
            if let std::collections::hash_map::Entry::Vacant(e) = people.entry(entry.person_id) {
                if let Some(p) = tx
                    .get_by_pk("person", &Value::from(entry.person_id))
                    .map_err(map_kit_err)?
                {
                    e.insert((row_str_or_empty(&p, "preferred_name"), row_opt_str(&p, "color")));
                }
            }
        }
        let (owner_ids, owners, is_joint) = build_owner_summaries(&owner_entries, &people);

        Ok(PropertyRow {
            id,
            nickname: row_str_or_empty(row, "nickname"),
            kind: row_str(row, "kind").unwrap_or("other").to_string(),
            street: row_opt_str(row, "street"),
            locality: row_opt_str(row, "locality"),
            region: row_opt_str(row, "region"),
            postal_code: row_opt_str(row, "postal_code"),
            country: row_opt_str(row, "country"),
            acquired_on: parse_row_date(row, "acquired_on")?,
            closed_on: parse_row_date(row, "closed_on")?,
            value_minor,
            value_as_of,
            value_basis: row_opt_str(row, "value_basis"),
            hoa_amount: row_i64(row, "hoa_amount"),
            hoa_cadence: row_opt_str(row, "hoa_cadence"),
            property_tax_amount: row_i64(row, "property_tax_amount"),
            property_tax_cadence: row_opt_str(row, "property_tax_cadence"),
            linked_loan_id,
            linked_loan_name,
            linked_loan_balance_minor,
            linked_policy_id: row_i64(row, "linked_policy_id"),
            equity_minor,
            bucket,
            counts_toward_net_worth: row_bool_or(row, "counts_toward_net_worth", true),
            business: row_bool(row, "business"),
            notes: row_opt_str(row, "notes"),
            version: row_i64(row, "version").unwrap_or(1),
            owner_ids,
            owners,
            is_joint,
        })
    }

    impl Book {
        /// Sets or updates loan-specific metadata and payoff plan fields on a `loan` account.
        pub fn set_loan_detail(&mut self, req: LoanDetailInput) -> Result<LoanRow, BookError> {
            validate_opt_nonneg(req.interest_rate_bps)?;
            validate_opt_nonneg(req.payment_amount)?;
            validate_opt_nonneg(req.original_amount)?;
            validate_opt_nonneg(req.payoff_payment_amount)?;
            let payment_cadence = validate_opt_cadence(req.payment_cadence.as_deref())?;
            let payoff_cadence = validate_opt_cadence(req.payoff_cadence.as_deref())?;

            let _write_guard = self.backup_gate.enter_write();
            let today = self.today()?;
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let acc = tx
                .get_by_pk("account", &Value::from(req.account_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("account {} not found", req.account_id)))?;
            if row_str(&acc, "kind") != Some("loan") {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            let linked_property_nickname = if let Some(pid) = req.linked_property_id {
                let prop = tx
                    .get_by_pk("property", &Value::from(pid))
                    .map_err(map_kit_err)?
                    .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                row_opt_str(&prop, "nickname")
            } else {
                None
            };

            let mut fields = Map::new();
            fields.insert(
                "interest_rate_bps".to_string(),
                req.interest_rate_bps.map_or(Value::Null, Value::from),
            );
            fields.insert(
                "payment_amount".to_string(),
                req.payment_amount.map_or(Value::Null, Value::from),
            );
            fields.insert(
                "payment_cadence".to_string(),
                payment_cadence.as_deref().map_or(Value::Null, Value::from),
            );
            fields.insert(
                "next_due_on".to_string(),
                req.next_due_on
                    .map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            fields.insert(
                "original_amount".to_string(),
                req.original_amount.map_or(Value::Null, Value::from),
            );
            fields.insert(
                "payoff_payment_amount".to_string(),
                req.payoff_payment_amount.map_or(Value::Null, Value::from),
            );
            fields.insert(
                "payoff_cadence".to_string(),
                payoff_cadence.as_deref().map_or(Value::Null, Value::from),
            );
            fields.insert(
                "payoff_target_date".to_string(),
                req.payoff_target_date
                    .map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            fields.insert(
                "linked_property_id".to_string(),
                req.linked_property_id.map_or(Value::Null, Value::from),
            );
            fields.insert(
                "linked_vehicle_id".to_string(),
                req.linked_vehicle_id.map_or(Value::Null, Value::from),
            );

            let existing = tx
                .get_by_pk("loan_detail", &Value::from(req.account_id))
                .map_err(map_kit_err)?;
            if existing.is_some() {
                tx.update("loan_detail", &Value::from(req.account_id), fields)
                    .map_err(map_kit_err)?;
            } else {
                fields.insert("account_id".to_string(), Value::from(req.account_id));
                tx.insert("loan_detail", fields).map_err(map_kit_err)?;
            }

            let obs = self.cached_observations_in_exclusive_tx(&tx)?;
            let scales = self.cached_currency_scales_in_txn(&tx)?;
            let account = build_single_account_row_in_txn(&tx, &acc, &obs, &scales, today)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(LoanRow {
                account,
                interest_rate_bps: req.interest_rate_bps,
                payment_amount: req.payment_amount,
                payment_cadence,
                next_due_on: req.next_due_on,
                original_amount: req.original_amount,
                payoff_payment_amount: req.payoff_payment_amount,
                payoff_cadence,
                payoff_target_date: req.payoff_target_date,
                linked_property_id: req.linked_property_id,
                linked_property_nickname,
                linked_vehicle_id: req.linked_vehicle_id,
            })
        }

        /// Atomically patches loan detail inside one write transaction.
        ///
        /// Works for open, closed, and business `loan` accounts. Nullable amounts, cadences, dates,
        /// and foreign keys follow `Patch::Keep` / `Patch::Clear` / `Patch::Set`.
        pub fn patch_loan_detail(&mut self, req: PatchLoanDetail) -> Result<LoanRow, BookError> {
            let account_id = req.account_id;
            let _write_guard = self.backup_gate.enter_write();
            let today = self.today()?;
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let acc = tx
                .get_by_pk("account", &Value::from(account_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("account {account_id} not found")))?;
            if row_str(&acc, "kind") != Some("loan") {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            let existing = tx
                .get_by_pk("loan_detail", &Value::from(account_id))
                .map_err(map_kit_err)?;
            let ex = existing.as_ref();
            let is_update = ex.is_some();

            let interest_rate_bps =
                resolve_opt_i64(req.interest_rate_bps, existing_i64(ex, "interest_rate_bps"));
            let payment_amount =
                resolve_opt_i64(req.payment_amount, existing_i64(ex, "payment_amount"));
            let original_amount =
                resolve_opt_i64(req.original_amount, existing_i64(ex, "original_amount"));
            let payoff_payment_amount = resolve_opt_i64(
                req.payoff_payment_amount,
                existing_i64(ex, "payoff_payment_amount"),
            );
            validate_opt_nonneg(interest_rate_bps)?;
            validate_opt_nonneg(payment_amount)?;
            validate_opt_nonneg(original_amount)?;
            validate_opt_nonneg(payoff_payment_amount)?;

            let payment_cadence = validate_opt_cadence(
                resolve_opt_text(req.payment_cadence, existing_text(ex, "payment_cadence"))
                    .as_deref(),
            )?;
            let payoff_cadence = validate_opt_cadence(
                resolve_opt_text(req.payoff_cadence, existing_text(ex, "payoff_cadence")).as_deref(),
            )?;
            let next_due_on = resolve_opt_date(req.next_due_on, existing_date(ex, "next_due_on")?);
            let payoff_target_date = resolve_opt_date(
                req.payoff_target_date,
                existing_date(ex, "payoff_target_date")?,
            );
            let linked_property_id =
                resolve_opt_i64(req.linked_property_id, existing_i64(ex, "linked_property_id"));
            let linked_vehicle_id =
                resolve_opt_i64(req.linked_vehicle_id, existing_i64(ex, "linked_vehicle_id"));

            let linked_property_nickname = if let Some(pid) = linked_property_id {
                let prop = tx
                    .get_by_pk("property", &Value::from(pid))
                    .map_err(map_kit_err)?
                    .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                row_opt_str(&prop, "nickname")
            } else {
                None
            };
            if let Some(vid) = linked_vehicle_id {
                if tx
                    .get_by_pk("vehicle", &Value::from(vid))
                    .map_err(map_kit_err)?
                    .is_none()
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                }
            }

            let mut fields = Map::new();
            if !is_update {
                fields.insert("account_id".to_string(), Value::from(account_id));
            }
            put_opt_i64(&mut fields, "interest_rate_bps", interest_rate_bps);
            put_opt_i64(&mut fields, "payment_amount", payment_amount);
            put_opt_str(&mut fields, "payment_cadence", payment_cadence.clone());
            put_opt_date(&mut fields, "next_due_on", next_due_on);
            put_opt_i64(&mut fields, "original_amount", original_amount);
            put_opt_i64(&mut fields, "payoff_payment_amount", payoff_payment_amount);
            put_opt_str(&mut fields, "payoff_cadence", payoff_cadence.clone());
            put_opt_date(&mut fields, "payoff_target_date", payoff_target_date);
            put_opt_i64(&mut fields, "linked_property_id", linked_property_id);
            put_opt_i64(&mut fields, "linked_vehicle_id", linked_vehicle_id);

            if is_update {
                tx.update("loan_detail", &Value::from(account_id), fields)
                    .map_err(map_kit_err)?;
            } else {
                tx.insert("loan_detail", fields).map_err(map_kit_err)?;
            }

            let obs = self.cached_observations_in_exclusive_tx(&tx)?;
            let scales = self.cached_currency_scales_in_txn(&tx)?;
            let account = build_single_account_row_in_txn(&tx, &acc, &obs, &scales, today)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(LoanRow {
                account,
                interest_rate_bps,
                payment_amount,
                payment_cadence,
                next_due_on,
                original_amount,
                payoff_payment_amount,
                payoff_cadence,
                payoff_target_date,
                linked_property_id,
                linked_property_nickname,
                linked_vehicle_id,
            })
        }

        /// Lists all `loan` accounts enriched with `loan_detail` and linked property nickname.
        pub fn list_loans(&self, mut filter: RegisterFilter) -> Result<Vec<LoanRow>, BookError> {
            filter.kinds = Some(vec!["loan".to_string()]);
            filter.validate("account")?;
            let today = self.today()?;
            let as_of = filter.as_of.unwrap_or(today);
            let (tx, ctx) = self.begin_read_with_row_context(as_of)?;
            let (accounts, _) =
                collect_accounts_and_footer_in_txn(&tx, &ctx, &filter, as_of, true, false, |_| {})?;
            enrich_loans_in_txn(&tx, accounts)
        }

        /// Lists all `loan` accounts with register footer and today's snapshot in ONE Kit read
        /// transaction.
        pub fn loans_view_snapshot(
            &self,
            mut filter: RegisterFilter,
        ) -> Result<(Vec<LoanRow>, Footer, Option<SnapshotDetail>), BookError> {
            filter.kinds = Some(vec!["loan".to_string()]);
            filter.validate("account")?;
            let today = self.today()?;
            let as_of = filter.as_of.unwrap_or(today);
            let (tx, ctx) = self.begin_read_with_row_context(as_of)?;
            let (accounts, footer) =
                collect_accounts_and_footer_in_txn(&tx, &ctx, &filter, as_of, true, true, |_| {})?;
            let rows = enrich_loans_in_txn(&tx, accounts)?;
            let snapshot = load_snapshot_in_txn(&tx, today)?;
            Ok((rows, footer, snapshot))
        }

        /// Creates a property record with owners and optional linked loan.
        pub fn create_property(&mut self, req: NewProperty) -> Result<PropertyRow, BookError> {
            let nickname = req.nickname.trim();
            if nickname.is_empty() || !PROPERTY_KINDS.contains(&req.kind.as_str()) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            validate_opt_nonneg(req.hoa_amount)?;
            validate_opt_nonneg(req.property_tax_amount)?;
            let hoa_cadence = validate_opt_cadence(req.hoa_cadence.as_deref())?;
            let tax_cadence = validate_opt_cadence(req.property_tax_cadence.as_deref())?;

            let _write_guard = self.backup_gate.enter_write();
            let today = self.today()?;
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let mut owner_ids = vec![req.primary_owner_id];
            for pid in req.additional_owner_ids {
                if !owner_ids.contains(&pid) {
                    owner_ids.push(pid);
                }
            }
            let mut any_entity_owner = false;
            for &pid in &owner_ids {
                let p = tx
                    .get_by_pk("person", &Value::from(pid))
                    .map_err(map_kit_err)?
                    .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                if row_str(&p, "kind") == Some("entity") {
                    any_entity_owner = true;
                }
            }

            if let Some(lid) = req.linked_loan_id {
                let loan = tx
                    .get_by_pk("account", &Value::from(lid))
                    .map_err(map_kit_err)?
                    .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                if row_str(&loan, "kind") != Some("loan") {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
            }

            let bucket = req.bucket.unwrap_or(Bucket::RealEstate);
            let counts = req.counts_toward_net_worth.unwrap_or(true);
            let business = req.business.unwrap_or(any_entity_owner);

            let mut prop_row = Map::new();
            prop_row.insert("nickname".to_string(), Value::from(nickname));
            prop_row.insert("kind".to_string(), Value::from(req.kind.as_str()));
            prop_row.insert(
                "street".to_string(),
                clean_opt(req.street.as_deref()).map_or(Value::Null, Value::from),
            );
            prop_row.insert(
                "locality".to_string(),
                clean_opt(req.locality.as_deref()).map_or(Value::Null, Value::from),
            );
            prop_row.insert(
                "region".to_string(),
                clean_opt(req.region.as_deref()).map_or(Value::Null, Value::from),
            );
            prop_row.insert(
                "postal_code".to_string(),
                clean_opt(req.postal_code.as_deref()).map_or(Value::Null, Value::from),
            );
            prop_row.insert(
                "country".to_string(),
                clean_opt(req.country.as_deref()).map_or(Value::Null, Value::from),
            );
            prop_row.insert(
                "acquired_on".to_string(),
                req.acquired_on
                    .map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            prop_row.insert(
                "closed_on".to_string(),
                req.closed_on
                    .map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            prop_row.insert(
                "value_basis".to_string(),
                clean_opt(req.value_basis.as_deref()).map_or(Value::Null, Value::from),
            );
            prop_row.insert(
                "hoa_amount".to_string(),
                req.hoa_amount.map_or(Value::Null, Value::from),
            );
            prop_row.insert(
                "hoa_cadence".to_string(),
                hoa_cadence.as_deref().map_or(Value::Null, Value::from),
            );
            prop_row.insert(
                "property_tax_amount".to_string(),
                req.property_tax_amount.map_or(Value::Null, Value::from),
            );
            prop_row.insert(
                "property_tax_cadence".to_string(),
                tax_cadence.as_deref().map_or(Value::Null, Value::from),
            );
            prop_row.insert(
                "linked_loan_id".to_string(),
                req.linked_loan_id.map_or(Value::Null, Value::from),
            );
            prop_row.insert(
                "linked_policy_id".to_string(),
                req.linked_policy_id.map_or(Value::Null, Value::from),
            );
            prop_row.insert("bucket".to_string(), Value::from(bucket.as_str()));
            prop_row.insert("counts_toward_net_worth".to_string(), Value::from(counts));
            prop_row.insert("business".to_string(), Value::from(business));
            prop_row.insert(
                "notes".to_string(),
                clean_opt(req.notes.as_deref()).map_or(Value::Null, Value::from),
            );
            prop_row.insert("version".to_string(), Value::from(1));

            let inserted = tx.insert("property", prop_row).map_err(map_kit_err)?;
            let prop_id = row_req_i64(&inserted, "property", "id")?;

            for (pos, pid) in owner_ids.into_iter().enumerate() {
                let mut o = Map::new();
                o.insert("property_id".to_string(), Value::from(prop_id));
                o.insert("person_id".to_string(), Value::from(pid));
                o.insert("position".to_string(), Value::from(pos as i64));
                o.insert("share_weight".to_string(), Value::from(1));
                tx.insert("property_owner", o).map_err(map_kit_err)?;
            }

            let obs = self.cached_observations_in_exclusive_tx(&tx)?;
            let scales = self.cached_currency_scales_in_txn(&tx)?;
            let built = build_single_property_row_in_txn(&tx, &inserted, &obs, &scales, false, today)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(built)
        }

        /// Updates an existing property record, enforcing optimistic concurrency on `version`.
        pub fn update_property(&mut self, req: UpdateProperty) -> Result<PropertyRow, BookError> {
            let nickname = req.nickname.trim();
            if nickname.is_empty() || !PROPERTY_KINDS.contains(&req.kind.as_str()) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            validate_opt_nonneg(req.hoa_amount)?;
            validate_opt_nonneg(req.property_tax_amount)?;
            let hoa_cadence = validate_opt_cadence(req.hoa_cadence.as_deref())?;
            let tax_cadence = validate_opt_cadence(req.property_tax_cadence.as_deref())?;

            let _write_guard = self.backup_gate.enter_write();
            let today = self.today()?;
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let existing = tx
                .get_by_pk("property", &Value::from(req.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("property {} not found", req.id)))?;
            let current_version = row_i64(&existing, "version").unwrap_or(1);
            if current_version != req.expected_version {
                return Err(BookError::Conflict);
            }
            let next_ver = next_version(current_version)?;

            let mut owner_ids = vec![req.primary_owner_id];
            for pid in req.additional_owner_ids {
                if !owner_ids.contains(&pid) {
                    owner_ids.push(pid);
                }
            }
            for &pid in &owner_ids {
                if tx
                    .get_by_pk("person", &Value::from(pid))
                    .map_err(map_kit_err)?
                    .is_none()
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                }
            }

            if let Some(lid) = req.linked_loan_id {
                let loan = tx
                    .get_by_pk("account", &Value::from(lid))
                    .map_err(map_kit_err)?
                    .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                if row_str(&loan, "kind") != Some("loan") {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
            }

            let mut patch = Map::new();
            patch.insert("nickname".to_string(), Value::from(nickname));
            patch.insert("kind".to_string(), Value::from(req.kind.as_str()));
            patch.insert(
                "street".to_string(),
                clean_opt(req.street.as_deref()).map_or(Value::Null, Value::from),
            );
            patch.insert(
                "locality".to_string(),
                clean_opt(req.locality.as_deref()).map_or(Value::Null, Value::from),
            );
            patch.insert(
                "region".to_string(),
                clean_opt(req.region.as_deref()).map_or(Value::Null, Value::from),
            );
            patch.insert(
                "postal_code".to_string(),
                clean_opt(req.postal_code.as_deref()).map_or(Value::Null, Value::from),
            );
            patch.insert(
                "country".to_string(),
                clean_opt(req.country.as_deref()).map_or(Value::Null, Value::from),
            );
            patch.insert(
                "acquired_on".to_string(),
                req.acquired_on
                    .map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            patch.insert(
                "closed_on".to_string(),
                req.closed_on
                    .map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            patch.insert(
                "value_basis".to_string(),
                clean_opt(req.value_basis.as_deref()).map_or(Value::Null, Value::from),
            );
            patch.insert(
                "hoa_amount".to_string(),
                req.hoa_amount.map_or(Value::Null, Value::from),
            );
            patch.insert(
                "hoa_cadence".to_string(),
                hoa_cadence.as_deref().map_or(Value::Null, Value::from),
            );
            patch.insert(
                "property_tax_amount".to_string(),
                req.property_tax_amount.map_or(Value::Null, Value::from),
            );
            patch.insert(
                "property_tax_cadence".to_string(),
                tax_cadence.as_deref().map_or(Value::Null, Value::from),
            );
            patch.insert(
                "linked_loan_id".to_string(),
                req.linked_loan_id.map_or(Value::Null, Value::from),
            );
            patch.insert(
                "linked_policy_id".to_string(),
                req.linked_policy_id.map_or(Value::Null, Value::from),
            );
            patch.insert("bucket".to_string(), Value::from(req.bucket.as_str()));
            patch.insert(
                "counts_toward_net_worth".to_string(),
                Value::from(req.counts_toward_net_worth),
            );
            patch.insert("business".to_string(), Value::from(req.business));
            patch.insert(
                "notes".to_string(),
                clean_opt(req.notes.as_deref()).map_or(Value::Null, Value::from),
            );
            patch.insert("version".to_string(), Value::from(next_ver));
            tx.update("property", &Value::from(req.id), patch)
                .map_err(map_kit_err)?;

            // Reconcile property_owner rows cleanly (update existing, delete removed, insert new)
            // so `uq_property_owner_pair` never self-collides within one transaction.
            let mut desired: HashMap<i64, i64> = HashMap::new();
            for (pos, &pid) in owner_ids.iter().enumerate() {
                desired.insert(pid, pos as i64);
            }
            let existing_owners: Vec<Row> = tx
                .all_rows("property_owner")
                .map_err(map_kit_err)?
                .into_iter()
                .filter(|r| row_i64(r, "property_id") == Some(req.id))
                .collect();
            for row in existing_owners {
                let Some(oid) = row_i64(&row, "id") else {
                    continue;
                };
                let Some(pid) = row_i64(&row, "person_id") else {
                    continue;
                };
                if let Some(pos) = desired.remove(&pid) {
                    if row_i64(&row, "position") != Some(pos) {
                        let mut op = Map::new();
                        op.insert("position".to_string(), Value::from(pos));
                        tx.update("property_owner", &Value::from(oid), op)
                            .map_err(map_kit_err)?;
                    }
                } else {
                    tx.delete("property_owner", &Value::from(oid))
                        .map_err(map_kit_err)?;
                }
            }
            for (pid, pos) in desired {
                let mut o = Map::new();
                o.insert("property_id".to_string(), Value::from(req.id));
                o.insert("person_id".to_string(), Value::from(pid));
                o.insert("position".to_string(), Value::from(pos));
                o.insert("share_weight".to_string(), Value::from(1));
                tx.insert("property_owner", o).map_err(map_kit_err)?;
            }

            // Refresh today's computed snapshot if one already exists.
            self.refresh_today_snapshot_if_present_in_txn(&mut tx, today)?;
            let obs = self.cached_observations_in_exclusive_tx(&tx)?;
            let scales = self.cached_currency_scales_in_txn(&tx)?;

            let updated_row = tx
                .get_by_pk("property", &Value::from(req.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("property {} missing after update", req.id)))?;
            let built =
                build_single_property_row_in_txn(&tx, &updated_row, &obs, &scales, true, today)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(built)
        }

        /// Appends a property value observation (`None` records unknown) and updates today's
        /// snapshot atomically when `as_of == today`.
        pub fn save_property_value(
            &mut self,
            req: PropertyValueEdit,
        ) -> Result<PropertyRow, BookError> {
            validate_opt_nonneg(req.amount)?;
            let _write_guard = self.backup_gate.enter_write();
            let today = self.today()?;
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let existing = tx
                .get_by_pk("property", &Value::from(req.property_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("property {} not found", req.property_id)))?;
            let current_version = row_i64(&existing, "version").unwrap_or(1);
            if current_version != req.expected_version {
                return Err(BookError::Conflict);
            }
            let next_ver = next_version(current_version)?;

            let recorded_at = next_recorded_at_for(&tx, "property_value_observation")?;
            let mut obs = Map::new();
            obs.insert("property_id".to_string(), Value::from(req.property_id));
            obs.insert(
                "amount".to_string(),
                req.amount.map_or(Value::Null, Value::from),
            );
            obs.insert("as_of".to_string(), Value::from(req.as_of.to_string()));
            obs.insert("recorded_at".to_string(), Value::from(recorded_at));
            obs.insert("source".to_string(), Value::from("manual"));
            tx.insert("property_value_observation", obs)
                .map_err(map_kit_err)?;

            let mut patch = Map::new();
            patch.insert("version".to_string(), Value::from(next_ver));
            tx.update("property", &Value::from(req.property_id), patch)
                .map_err(map_kit_err)?;

            let obs = self.cached_observations_in_exclusive_tx(&tx)?;
            let scales = self.cached_currency_scales_in_txn(&tx)?;

            if req.as_of == today {
                let settings = load_settings_in_txn(&tx)?;
                let precomputed = obs.balances_as_of(today);
                let _ = replace_snapshot_in_txn_with_balances(
                    &mut tx,
                    Some(db),
                    today,
                    settings.include_entities,
                    false,
                    today,
                    req.as_of,
                    Some(&precomputed),
                    Some(scales.as_ref()),
                )?;
            }

            let updated_row = tx
                .get_by_pk("property", &Value::from(req.property_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| {
                    BookError::Other(format!("property {} missing after value save", req.property_id))
                })?;
            let built =
                build_single_property_row_in_txn(&tx, &updated_row, &obs, &scales, true, today)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(built)
        }

        /// Lists property rows with computed equity (`value - linked_loan_balance`) and register
        /// footer totals.
        pub fn list_properties(
            &self,
            person_id: Option<i64>,
            include_closed: bool,
            include_entities: Option<bool>,
        ) -> Result<(Vec<PropertyRow>, PropertyFooter), BookError> {
            let today = self.today()?;
            let (tx, obs) = self.begin_read_with_obs_cache()?;
            let scales = self.cached_currency_scales_in_txn(&tx)?;
            list_properties_in_txn(
                &tx,
                &obs,
                &scales,
                today,
                person_id,
                include_closed,
                include_entities,
            )
        }

        /// Lists property rows, register footer totals, and today's stored snapshot in ONE Kit
        /// read transaction using the cached observation index.
        pub fn properties_view_snapshot(
            &self,
            person_id: Option<i64>,
            include_closed: bool,
            include_entities: Option<bool>,
        ) -> Result<(Vec<PropertyRow>, PropertyFooter, Option<SnapshotDetail>), BookError> {
            let today = self.today()?;
            let (tx, obs) = self.begin_read_with_obs_cache()?;
            let scales = self.cached_currency_scales_in_txn(&tx)?;
            let (rows, footer) = list_properties_in_txn(
                &tx,
                &obs,
                &scales,
                today,
                person_id,
                include_closed,
                include_entities,
            )?;
            let snapshot = load_snapshot_in_txn(&tx, today)?;
            Ok((rows, footer, snapshot))
        }

        /// Lists historical property value observations for `property_id`, newest first.
        pub fn list_property_values(
            &self,
            property_id: i64,
            limit: Option<usize>,
        ) -> Result<Vec<PropertyValueRecord>, BookError> {
            let db = self.db_ref()?;
            let tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("property", &Value::from(property_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("property {property_id} not found")));
            }
            if limit == Some(0) {
                return Ok(Vec::new());
            }
            let mut out = Vec::new();
            for row in tx
                .all_rows("property_value_observation")
                .map_err(map_kit_err)?
            {
                if row_i64(&row, "property_id") != Some(property_id) {
                    continue;
                }
                let Some(as_of) = parse_row_date(&row, "as_of")? else {
                    continue;
                };
                out.push(PropertyValueRecord {
                    id: row_i64(&row, "id").unwrap_or(0),
                    property_id,
                    amount_minor: row_i64(&row, "amount"),
                    as_of,
                    recorded_at: row_i64(&row, "recorded_at").unwrap_or(0),
                    source: row_str(&row, "source").unwrap_or("manual").to_string(),
                });
            }
            out.sort_by(|a, b| {
                b.as_of
                    .cmp(&a.as_of)
                    .then_with(|| b.recorded_at.cmp(&a.recorded_at))
                    .then_with(|| b.id.cmp(&a.id))
            });
            if let Some(lim) = limit {
                out.truncate(lim);
            }
            Ok(out)
        }

        /// Deletes a property and its owned owners/valuations with optimistic concurrency,
        /// refusing if referenced by a budget line, loan detail, policy, or service.
        pub fn delete_property(
            &mut self,
            id: i64,
            expected_version: i64,
        ) -> Result<(), BookError> {
            let _write_guard = self.backup_gate.enter_write();
            let today = self.today()?;
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let existing = tx
                .get_by_pk("property", &Value::from(id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("property {id} not found")))?;
            let current_version = row_i64(&existing, "version").unwrap_or(1);
            if current_version != expected_version {
                return Err(BookError::Conflict);
            }

            // Refuse if referenced by external domain records.
            for (table, col) in [
                ("budget_line", "linked_property_id"),
                ("loan_detail", "linked_property_id"),
                ("policy", "linked_property_id"),
                ("service", "property_id"),
            ] {
                if tx
                    .all_rows(table)
                    .map_err(map_kit_err)?
                    .iter()
                    .any(|r| row_i64(r, col) == Some(id))
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Restrict));
                }
            }

            // Delete owned children cleanly.
            for child_table in ["property_value_observation", "property_owner"] {
                let ids: Vec<i64> = tx
                    .all_rows(child_table)
                    .map_err(map_kit_err)?
                    .into_iter()
                    .filter(|r| row_i64(r, "property_id") == Some(id))
                    .filter_map(|r| row_i64(&r, "id"))
                    .collect();
                for cid in ids {
                    tx.delete(child_table, &Value::from(cid))
                        .map_err(map_kit_err)?;
                }
            }
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "property", id)?;
            tx.delete("property", &Value::from(id))
                .map_err(map_kit_err)?;
            self.refresh_today_snapshot_if_present_in_txn(&mut tx, today)?;
            tx.commit().map_err(map_kit_err)
        }
    }

    fn enrich_loans_in_txn(
        tx: &Transaction<'_>,
        accounts: Vec<crate::AccountRow>,
    ) -> Result<Vec<LoanRow>, BookError> {
        let mut prop_names: HashMap<i64, String> = HashMap::new();
        for row in tx.all_rows("property").map_err(map_kit_err)? {
            if let (Some(id), Some(name)) = (row_i64(&row, "id"), row_str(&row, "nickname")) {
                prop_names.insert(id, name.to_string());
            }
        }

        let mut details: HashMap<i64, Row> = HashMap::new();
        for row in tx.all_rows("loan_detail").map_err(map_kit_err)? {
            if let Some(acc_id) = row_i64(&row, "account_id") {
                details.insert(acc_id, row);
            }
        }

        let mut out = Vec::with_capacity(accounts.len());
        for account in accounts {
            if let Some(d) = details.get(&account.id) {
                let linked_property_id = row_i64(d, "linked_property_id");
                out.push(LoanRow {
                    interest_rate_bps: row_i64(d, "interest_rate_bps"),
                    payment_amount: row_i64(d, "payment_amount"),
                    payment_cadence: row_opt_str(d, "payment_cadence"),
                    next_due_on: parse_row_date(d, "next_due_on")?,
                    original_amount: row_i64(d, "original_amount"),
                    payoff_payment_amount: row_i64(d, "payoff_payment_amount"),
                    payoff_cadence: row_opt_str(d, "payoff_cadence"),
                    payoff_target_date: parse_row_date(d, "payoff_target_date")?,
                    linked_property_nickname: linked_property_id
                        .and_then(|pid| prop_names.get(&pid).cloned()),
                    linked_property_id,
                    linked_vehicle_id: row_i64(d, "linked_vehicle_id"),
                    account,
                });
            } else {
                out.push(LoanRow {
                    account,
                    interest_rate_bps: None,
                    payment_amount: None,
                    payment_cadence: None,
                    next_due_on: None,
                    original_amount: None,
                    payoff_payment_amount: None,
                    payoff_cadence: None,
                    payoff_target_date: None,
                    linked_property_id: None,
                    linked_property_nickname: None,
                    linked_vehicle_id: None,
                });
            }
        }
        Ok(out)
    }

    fn list_properties_in_txn(
        tx: &Transaction<'_>,
        obs: &ObservationCache,
        scales: &HashMap<String, u32>,
        today: Date,
        person_id: Option<i64>,
        include_closed: bool,
        include_entities: Option<bool>,
    ) -> Result<(Vec<PropertyRow>, PropertyFooter), BookError> {
        let settings = load_settings_in_txn(tx)?;
        let eff_entities = include_entities.unwrap_or(settings.include_entities);
        let ctx = load_property_context(tx, obs, scales, today)?;

        let mut visible_rows = Vec::new();
        let mut visible_value_total_minor = 0i64;
        let mut visible_linked_loan_total_minor = 0i64;
        let mut visible_equity_total_minor = 0i64;
        let mut household_value_total_minor = 0i64;
        let mut visible_excluded_count = 0usize;
        let mut household_excluded_count = 0usize;

        for raw in tx.all_rows("property").map_err(map_kit_err)? {
            let acquired_on = parse_row_date(&raw, "acquired_on")?;
            if acquired_on.is_some_and(|a| a > today) {
                continue;
            }
            let closed_on = parse_row_date(&raw, "closed_on")?;
            let is_closed = closed_on.is_some_and(|c| c <= today);
            if is_closed && !include_closed {
                continue;
            }
            if row_bool(&raw, "business") && !eff_entities {
                continue;
            }

            // Skip full PropertyRow construction for properties filtered out by `person_id` while
            // still counting open properties toward the unfiltered household total/exclusions.
            if let Some(pid) = person_id {
                let id = row_req_i64(&raw, "property", "id")?;
                let matches_person = ctx
                    .owners_by_prop
                    .get(&id)
                    .is_some_and(|os| os.iter().any(|o| o.person_id == pid));
                if !matches_person {
                    if !is_closed {
                        match latest_dated_amount_as_of(&ctx.observations, id, today).0 {
                            Some(v) => {
                                household_value_total_minor = household_value_total_minor
                                    .checked_add(v)
                                    .ok_or(MoneyError::Overflow)?;
                            }
                            None => {
                                household_excluded_count += 1;
                            }
                        }
                    }
                    continue;
                }
            }

            let row = build_property_row(&raw, &ctx, today)?;

            // Per SPEC.md sections 6 & 9: closed properties stay visible when `include_closed` is
            // enabled, but leave footer totals and excluded counts.
            if !is_closed {
                match row.value_minor {
                    Some(v) => {
                        household_value_total_minor = household_value_total_minor
                            .checked_add(v)
                            .ok_or(MoneyError::Overflow)?;
                        visible_value_total_minor = visible_value_total_minor
                            .checked_add(v)
                            .ok_or(MoneyError::Overflow)?;
                    }
                    None => {
                        household_excluded_count += 1;
                        visible_excluded_count += 1;
                    }
                }
                if let Some(owed) = row.linked_loan_balance_minor {
                    visible_linked_loan_total_minor = visible_linked_loan_total_minor
                        .checked_add(owed)
                        .ok_or(MoneyError::Overflow)?;
                }
                if let Some(eq) = row.equity_minor {
                    visible_equity_total_minor = visible_equity_total_minor
                        .checked_add(eq)
                        .ok_or(MoneyError::Overflow)?;
                }
            }

            visible_rows.push(row);
        }

        visible_rows.sort_by_cached_key(|r| (r.nickname.to_lowercase(), r.id));

        Ok((
            visible_rows,
            PropertyFooter {
                visible_value_total_minor,
                visible_linked_loan_total_minor,
                visible_equity_total_minor,
                household_value_total_minor,
                visible_excluded_count,
                household_excluded_count,
            },
        ))
    }
}
