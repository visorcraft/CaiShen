use serde::{Deserialize, Serialize};

use crate::money::MoneyError;
use crate::snapshot::Bucket;
use crate::time::Date;
use crate::{AccountRow, OwnerSummary};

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
    use std::time::{SystemTime, UNIX_EPOCH};

    use mongreldb_kit::{Row, Transaction};
    use serde_json::{Map, Value};

    use crate::book::{
        collect_accounts_and_footer_in_txn, load_settings_in_txn, map_kit_err, Book,
    };
    use crate::money::MoneyError;
    use crate::schema::{CADENCE_NAMES, PROPERTY_KINDS};
    use crate::snapshot::{
        convert_to_reporting_indexed, load_snapshot_in_txn, parse_row_date,
        replace_snapshot_in_txn_with_balances, select_snapshot_by_as_of, Bucket, ObservationCache,
        QuoteIndex, SnapshotDetail,
    };
    use crate::time::Date;
    use crate::{BookError, ConstraintKind, Footer, OwnerSummary, RegisterFilter};

    use super::{
        compute_equity, LoanDetailInput, LoanRow, NewProperty, PropertyFooter, PropertyRow,
        PropertyValueEdit, UpdateProperty,
    };

    #[derive(Debug, Clone)]
    pub(crate) struct PropertyValueObservation {
        pub id: i64,
        pub amount: Option<i64>,
        pub as_of: Date,
        pub recorded_at: i64,
    }

    pub(crate) type PropertyObservationMap = HashMap<i64, Vec<PropertyValueObservation>>;

    pub(crate) fn load_property_observations(
        tx: &Transaction<'_>,
    ) -> Result<PropertyObservationMap, BookError> {
        let rows = match tx.all_rows("property_value_observation") {
            Ok(rows) => rows,
            Err(_) => return Ok(HashMap::new()),
        };
        let mut by_prop: PropertyObservationMap = HashMap::new();
        for row in rows {
            let Some(id) = row.values.get("id").and_then(Value::as_i64) else {
                continue;
            };
            let Some(property_id) = row.values.get("property_id").and_then(Value::as_i64) else {
                continue;
            };
            let amount = row.values.get("amount").and_then(Value::as_i64);
            let Some(as_of) = parse_row_date(&row, "as_of")? else {
                continue;
            };
            let recorded_at = row
                .values
                .get("recorded_at")
                .and_then(Value::as_i64)
                .unwrap_or(0);
            by_prop
                .entry(property_id)
                .or_default()
                .push(PropertyValueObservation {
                    id,
                    amount,
                    as_of,
                    recorded_at,
                });
        }
        for list in by_prop.values_mut() {
            list.sort_by_key(|o| (o.as_of, o.recorded_at, o.id));
        }
        Ok(by_prop)
    }

    pub(crate) fn latest_property_value_as_of(
        observations: &PropertyObservationMap,
        property_id: i64,
        target_date: Date,
    ) -> (Option<i64>, Option<Date>) {
        let Some(list) = observations.get(&property_id) else {
            return (None, None);
        };
        let Some(last) = list.last() else {
            return (None, None);
        };
        if last.as_of <= target_date {
            return (last.amount, Some(last.as_of));
        }
        let idx = list.partition_point(|obs| obs.as_of <= target_date);
        if idx == 0 {
            (None, None)
        } else {
            let obs = &list[idx - 1];
            (obs.amount, Some(obs.as_of))
        }
    }

    fn next_property_recorded_at(tx: &Transaction<'_>) -> Result<i64, BookError> {
        let now_micros = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_micros().min(i64::MAX as u128) as i64)
            .unwrap_or(0);
        let max_existing = tx
            .all_rows("property_value_observation")
            .map_err(map_kit_err)?
            .into_iter()
            .filter_map(|row| row.values.get("recorded_at").and_then(Value::as_i64))
            .max()
            .unwrap_or(0);
        Ok(now_micros.max(max_existing.saturating_add(1)))
    }

    fn clean_opt(s: Option<&str>) -> Option<String> {
        s.map(str::trim)
            .filter(|v| !v.is_empty())
            .map(ToOwned::to_owned)
    }

    fn validate_opt_cadence(cadence: Option<&str>) -> Result<Option<String>, BookError> {
        match clean_opt(cadence) {
            None => Ok(None),
            Some(c) if CADENCE_NAMES.contains(&c.as_str()) => Ok(Some(c)),
            Some(_) => Err(BookError::InvalidConstraint(ConstraintKind::Validation)),
        }
    }

    fn validate_opt_nonneg(val: Option<i64>) -> Result<(), BookError> {
        if let Some(v) = val {
            if v < 0 {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
        }
        Ok(())
    }

    struct PropertyOwnerEntry {
        position: i64,
        person_id: i64,
        share_weight: i64,
    }

    struct LoanBalanceInfo {
        name: String,
        converted_balance_minor: Option<i64>,
    }

    struct PropertyRowContext {
        people: HashMap<i64, (String, Option<String>)>,
        owners_by_prop: HashMap<i64, Vec<PropertyOwnerEntry>>,
        observations: PropertyObservationMap,
        loans: HashMap<i64, LoanBalanceInfo>,
    }

    fn load_property_context(
        tx: &Transaction<'_>,
        obs_cache: &ObservationCache,
        scales: &HashMap<String, u32>,
        as_of: Date,
    ) -> Result<PropertyRowContext, BookError> {
        let settings = load_settings_in_txn(tx)?;
        let quotes = QuoteIndex::load_for_reporting(tx, &settings.reporting_currency, as_of)?;
        let observations = load_property_observations(tx)?;

        let mut people = HashMap::new();
        for row in tx.all_rows("person").map_err(map_kit_err)? {
            if let Some(id) = row.values.get("id").and_then(Value::as_i64) {
                let name = row
                    .values
                    .get("preferred_name")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                let color = row
                    .values
                    .get("color")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned);
                people.insert(id, (name, color));
            }
        }

        let mut owners_by_prop: HashMap<i64, Vec<PropertyOwnerEntry>> = HashMap::new();
        for row in tx.all_rows("property_owner").map_err(map_kit_err)? {
            let (Some(prop_id), Some(person_id)) = (
                row.values.get("property_id").and_then(Value::as_i64),
                row.values.get("person_id").and_then(Value::as_i64),
            ) else {
                continue;
            };
            owners_by_prop
                .entry(prop_id)
                .or_default()
                .push(PropertyOwnerEntry {
                    position: row.values.get("position").and_then(Value::as_i64).unwrap_or(0),
                    person_id,
                    share_weight: row
                        .values
                        .get("share_weight")
                        .and_then(Value::as_i64)
                        .unwrap_or(1),
                });
        }
        for owners in owners_by_prop.values_mut() {
            owners.sort_by_key(|o| (o.position, o.person_id));
        }

        let mut loans = HashMap::new();
        for acc in tx.all_rows("account").map_err(map_kit_err)? {
            if acc.values.get("kind").and_then(Value::as_str) != Some("loan") {
                continue;
            }
            let Some(acc_id) = acc.values.get("id").and_then(Value::as_i64) else {
                continue;
            };
            let name = acc
                .values
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let currency = acc
                .values
                .get("currency")
                .and_then(Value::as_str)
                .unwrap_or("USD");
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
        let id = row
            .values
            .get("id")
            .and_then(Value::as_i64)
            .ok_or_else(|| BookError::Other("property.id missing".to_string()))?;
        let bucket_str = row
            .values
            .get("bucket")
            .and_then(Value::as_str)
            .unwrap_or("real_estate");
        let bucket = Bucket::from_str_name(bucket_str)
            .ok_or_else(|| BookError::Other(format!("invalid property.bucket: {bucket_str}")))?;
        let (value_minor, value_as_of) = latest_property_value_as_of(&ctx.observations, id, as_of);

        let linked_loan_id = row.values.get("linked_loan_id").and_then(Value::as_i64);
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
        let owner_ids: Vec<i64> = owner_entries.iter().map(|o| o.person_id).collect();
        let owners: Vec<OwnerSummary> = owner_entries
            .iter()
            .map(|o| {
                let (name, color) = ctx
                    .people
                    .get(&o.person_id)
                    .cloned()
                    .unwrap_or_else(|| (String::new(), None));
                OwnerSummary {
                    person_id: o.person_id,
                    preferred_name: name,
                    color,
                    position: o.position,
                    share_weight: o.share_weight,
                }
            })
            .collect();
        let is_joint = owner_ids.len() > 1;

        Ok(PropertyRow {
            id,
            nickname: row
                .values
                .get("nickname")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string(),
            kind: row
                .values
                .get("kind")
                .and_then(Value::as_str)
                .unwrap_or("other")
                .to_string(),
            street: row.values.get("street").and_then(Value::as_str).map(ToOwned::to_owned),
            locality: row
                .values
                .get("locality")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned),
            region: row.values.get("region").and_then(Value::as_str).map(ToOwned::to_owned),
            postal_code: row
                .values
                .get("postal_code")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned),
            country: row.values.get("country").and_then(Value::as_str).map(ToOwned::to_owned),
            acquired_on: parse_row_date(row, "acquired_on")?,
            closed_on: parse_row_date(row, "closed_on")?,
            value_minor,
            value_as_of,
            value_basis: row
                .values
                .get("value_basis")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned),
            hoa_amount: row.values.get("hoa_amount").and_then(Value::as_i64),
            hoa_cadence: row
                .values
                .get("hoa_cadence")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned),
            property_tax_amount: row
                .values
                .get("property_tax_amount")
                .and_then(Value::as_i64),
            property_tax_cadence: row
                .values
                .get("property_tax_cadence")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned),
            linked_loan_id,
            linked_loan_name,
            linked_loan_balance_minor,
            linked_policy_id: row.values.get("linked_policy_id").and_then(Value::as_i64),
            equity_minor,
            bucket,
            counts_toward_net_worth: row
                .values
                .get("counts_toward_net_worth")
                .and_then(Value::as_bool)
                .unwrap_or(true),
            business: row
                .values
                .get("business")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            notes: row.values.get("notes").and_then(Value::as_str).map(ToOwned::to_owned),
            version: row.values.get("version").and_then(Value::as_i64).unwrap_or(1),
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

            let today = self.today()?;
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let acc = tx
                .get_by_pk("account", &Value::from(req.account_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("account {} not found", req.account_id)))?;
            if acc.values.get("kind").and_then(Value::as_str) != Some("loan") {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            let linked_property_nickname = if let Some(pid) = req.linked_property_id {
                let prop = tx
                    .get_by_pk("property", &Value::from(pid))
                    .map_err(map_kit_err)?
                    .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                prop.values
                    .get("nickname")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned)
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

            tx.commit().map_err(map_kit_err)?;
            let account = self.get_account_row(req.account_id, today)?;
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
                if p.values.get("kind").and_then(Value::as_str) == Some("entity") {
                    any_entity_owner = true;
                }
            }

            if let Some(lid) = req.linked_loan_id {
                let loan = tx
                    .get_by_pk("account", &Value::from(lid))
                    .map_err(map_kit_err)?
                    .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                if loan.values.get("kind").and_then(Value::as_str) != Some("loan") {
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
            let prop_id = inserted
                .values
                .get("id")
                .and_then(Value::as_i64)
                .ok_or_else(|| BookError::Other("property.id missing".to_string()))?;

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
            let ctx = load_property_context(&tx, &obs, &scales, today)?;
            let built = build_property_row(&inserted, &ctx, today)?;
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

            let today = self.today()?;
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let existing = tx
                .get_by_pk("property", &Value::from(req.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("property {} not found", req.id)))?;
            let current_version = existing
                .values
                .get("version")
                .and_then(Value::as_i64)
                .unwrap_or(1);
            if current_version != req.expected_version {
                return Err(BookError::Conflict);
            }
            let next_version = current_version
                .checked_add(1)
                .ok_or(BookError::Money(MoneyError::Overflow))?;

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
                if loan.values.get("kind").and_then(Value::as_str) != Some("loan") {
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
            patch.insert("version".to_string(), Value::from(next_version));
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
                .filter(|r| r.values.get("property_id").and_then(Value::as_i64) == Some(req.id))
                .collect();
            for row in existing_owners {
                let Some(oid) = row.values.get("id").and_then(Value::as_i64) else {
                    continue;
                };
                let Some(pid) = row.values.get("person_id").and_then(Value::as_i64) else {
                    continue;
                };
                if let Some(pos) = desired.remove(&pid) {
                    let mut op = Map::new();
                    op.insert("position".to_string(), Value::from(pos));
                    tx.update("property_owner", &Value::from(oid), op)
                        .map_err(map_kit_err)?;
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

            let obs = self.cached_observations_in_exclusive_tx(&tx)?;
            let scales = self.cached_currency_scales_in_txn(&tx)?;

            // Refresh today's computed snapshot if one already exists.
            let today_str = today.to_string();
            let has_today_snap = select_snapshot_by_as_of(&tx, &today_str)?.is_some();
            if has_today_snap {
                let settings = load_settings_in_txn(&tx)?;
                let precomputed = obs.balances_as_of(today);
                let _ = replace_snapshot_in_txn_with_balances(
                    &mut tx,
                    Some(db),
                    today,
                    settings.include_entities,
                    false,
                    today,
                    today,
                    Some(&precomputed),
                    Some(scales.as_ref()),
                )?;
            }

            let updated_row = tx
                .get_by_pk("property", &Value::from(req.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("property {} missing after update", req.id)))?;
            let ctx = load_property_context(&tx, &obs, &scales, today)?;
            let built = build_property_row(&updated_row, &ctx, today)?;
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
            let today = self.today()?;
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let existing = tx
                .get_by_pk("property", &Value::from(req.property_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("property {} not found", req.property_id)))?;
            let current_version = existing
                .values
                .get("version")
                .and_then(Value::as_i64)
                .unwrap_or(1);
            if current_version != req.expected_version {
                return Err(BookError::Conflict);
            }
            let next_version = current_version
                .checked_add(1)
                .ok_or(BookError::Money(MoneyError::Overflow))?;

            let recorded_at = next_property_recorded_at(&tx)?;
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
            patch.insert("version".to_string(), Value::from(next_version));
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
            let ctx = load_property_context(&tx, &obs, &scales, today)?;
            let built = build_property_row(&updated_row, &ctx, today)?;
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
    }

    fn enrich_loans_in_txn(
        tx: &Transaction<'_>,
        accounts: Vec<crate::AccountRow>,
    ) -> Result<Vec<LoanRow>, BookError> {
        let mut prop_names: HashMap<i64, String> = HashMap::new();
        for row in tx.all_rows("property").map_err(map_kit_err)? {
            if let (Some(id), Some(name)) = (
                row.values.get("id").and_then(Value::as_i64),
                row.values.get("nickname").and_then(Value::as_str),
            ) {
                prop_names.insert(id, name.to_string());
            }
        }

        let mut details: HashMap<i64, Row> = HashMap::new();
        for row in tx.all_rows("loan_detail").map_err(map_kit_err)? {
            if let Some(acc_id) = row.values.get("account_id").and_then(Value::as_i64) {
                details.insert(acc_id, row);
            }
        }

        let mut out = Vec::with_capacity(accounts.len());
        for account in accounts {
            if let Some(d) = details.get(&account.id) {
                let linked_property_id =
                    d.values.get("linked_property_id").and_then(Value::as_i64);
                out.push(LoanRow {
                    interest_rate_bps: d
                        .values
                        .get("interest_rate_bps")
                        .and_then(Value::as_i64),
                    payment_amount: d.values.get("payment_amount").and_then(Value::as_i64),
                    payment_cadence: d
                        .values
                        .get("payment_cadence")
                        .and_then(Value::as_str)
                        .map(ToOwned::to_owned),
                    next_due_on: parse_row_date(d, "next_due_on")?,
                    original_amount: d.values.get("original_amount").and_then(Value::as_i64),
                    payoff_payment_amount: d
                        .values
                        .get("payoff_payment_amount")
                        .and_then(Value::as_i64),
                    payoff_cadence: d
                        .values
                        .get("payoff_cadence")
                        .and_then(Value::as_str)
                        .map(ToOwned::to_owned),
                    payoff_target_date: parse_row_date(d, "payoff_target_date")?,
                    linked_property_nickname: linked_property_id
                        .and_then(|pid| prop_names.get(&pid).cloned()),
                    linked_property_id,
                    linked_vehicle_id: d
                        .values
                        .get("linked_vehicle_id")
                        .and_then(Value::as_i64),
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
            let business = raw
                .values
                .get("business")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            if business && !eff_entities {
                continue;
            }

            let row = build_property_row(&raw, &ctx, today)?;

            match row.value_minor {
                Some(v) => {
                    household_value_total_minor = household_value_total_minor
                        .checked_add(v)
                        .ok_or(MoneyError::Overflow)?;
                }
                None => {
                    household_excluded_count += 1;
                }
            }

            if let Some(pid) = person_id {
                if !row.owner_ids.contains(&pid) {
                    continue;
                }
            }

            match row.value_minor {
                Some(v) => {
                    visible_value_total_minor = visible_value_total_minor
                        .checked_add(v)
                        .ok_or(MoneyError::Overflow)?;
                }
                None => {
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

#[cfg(feature = "engine")]
pub(crate) use engine_property::{latest_property_value_as_of, load_property_observations};
