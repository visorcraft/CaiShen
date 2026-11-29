use std::fmt;

use serde::{Deserialize, Serialize};

use crate::snapshot::Bucket;
use crate::time::Date;
use crate::OwnerSummary;

/// Computes remaining warranty miles (`mileage_cap - current_odometer`) when both exist
/// (`SPEC.md` section 12).
pub fn warranty_remaining_miles(
    mileage_cap: Option<i64>,
    current_odometer: Option<i64>,
) -> Option<i64> {
    match (mileage_cap, current_odometer) {
        (Some(cap), Some(odom)) => Some(cap.saturating_sub(odom)),
        _ => None,
    }
}

/// Input entry for a policy coverage child row (`SPEC.md` section 11).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PolicyCoverageInput {
    pub name: String,
    pub limit_amount: Option<i64>,
    pub deductible_amount: Option<i64>,
    pub premium_allocation: Option<i64>,
    pub vehicle_id: Option<i64>,
}

/// Stored policy coverage child row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PolicyCoverageRecord {
    pub id: i64,
    pub policy_id: i64,
    pub name: String,
    pub limit_amount: Option<i64>,
    pub deductible_amount: Option<i64>,
    pub premium_allocation: Option<i64>,
    pub vehicle_id: Option<i64>,
    pub vehicle_nickname: Option<String>,
}

/// Input entry for a policy beneficiary (`SPEC.md` section 11).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PolicyBeneficiaryInput {
    pub person_id: i64,
    pub percent_bps: Option<i64>,
}

/// Stored policy beneficiary row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PolicyBeneficiaryRecord {
    pub id: i64,
    pub policy_id: i64,
    pub person_id: i64,
    pub person_name: String,
    pub percent_bps: Option<i64>,
}

/// Input for creating an insurance policy (`SPEC.md` section 11).
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewPolicy {
    pub policy_type: String,
    pub carrier_name: String,
    pub policy_number: Option<String>,
    pub last4: Option<String>,
    pub primary_owner_id: i64,
    pub additional_owner_ids: Vec<i64>,
    pub term_start: Option<Date>,
    pub term_end: Option<Date>,
    pub renewal_date: Option<Date>,
    pub premium_amount: Option<i64>,
    pub premium_cadence: Option<String>,
    pub next_premium_on: Option<Date>,
    pub autopay: bool,
    pub pay_from_account_id: Option<i64>,
    pub agent_name: Option<String>,
    pub agent_email: Option<String>,
    pub agent_phone: Option<String>,
    pub agent_company: Option<String>,
    pub login_url: Option<String>,
    pub login_username: Option<String>,
    pub linked_property_id: Option<i64>,
    pub linked_vehicle_ids: Vec<i64>,
    pub death_benefit: Option<i64>,
    pub cash_value_bucket: Option<Bucket>,
    pub cash_value_counts_toward_net_worth: Option<bool>,
    pub no_autopay_warning: bool,
    pub business: Option<bool>,
    pub notes: Option<String>,
}

impl fmt::Debug for NewPolicy {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("NewPolicy")
            .field("policy_type", &self.policy_type)
            .field("carrier_name", &self.carrier_name)
            .field(
                "policy_number",
                &self.policy_number.as_ref().map(|_| "[REDACTED]"),
            )
            .field("last4", &self.last4)
            .field("primary_owner_id", &self.primary_owner_id)
            .field("additional_owner_ids", &self.additional_owner_ids)
            .field("term_start", &self.term_start)
            .field("term_end", &self.term_end)
            .field("renewal_date", &self.renewal_date)
            .field("premium_amount", &self.premium_amount)
            .field("premium_cadence", &self.premium_cadence)
            .field("next_premium_on", &self.next_premium_on)
            .field("autopay", &self.autopay)
            .field("pay_from_account_id", &self.pay_from_account_id)
            .field("agent_name", &self.agent_name)
            .field("agent_email", &self.agent_email)
            .field("agent_phone", &self.agent_phone)
            .field("agent_company", &self.agent_company)
            .field("login_url", &self.login_url)
            .field("login_username", &self.login_username)
            .field("linked_property_id", &self.linked_property_id)
            .field("linked_vehicle_ids", &self.linked_vehicle_ids)
            .field("death_benefit", &self.death_benefit)
            .field("cash_value_bucket", &self.cash_value_bucket)
            .field(
                "cash_value_counts_toward_net_worth",
                &self.cash_value_counts_toward_net_worth,
            )
            .field("no_autopay_warning", &self.no_autopay_warning)
            .field("business", &self.business)
            .field("notes", &self.notes)
            .finish()
    }
}

/// Input for updating an insurance policy with optimistic concurrency (`expected_version`).
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdatePolicy {
    pub id: i64,
    pub expected_version: i64,
    pub policy_type: String,
    pub carrier_name: String,
    pub policy_number: Option<String>,
    pub clear_policy_number: bool,
    pub last4: Option<String>,
    pub primary_owner_id: i64,
    pub additional_owner_ids: Vec<i64>,
    pub term_start: Option<Date>,
    pub term_end: Option<Date>,
    pub renewal_date: Option<Date>,
    pub premium_amount: Option<i64>,
    pub premium_cadence: Option<String>,
    pub next_premium_on: Option<Date>,
    pub autopay: bool,
    pub pay_from_account_id: Option<i64>,
    pub agent_name: Option<String>,
    pub agent_email: Option<String>,
    pub agent_phone: Option<String>,
    pub agent_company: Option<String>,
    pub login_url: Option<String>,
    pub login_username: Option<String>,
    pub linked_property_id: Option<i64>,
    pub linked_vehicle_ids: Vec<i64>,
    pub death_benefit: Option<i64>,
    pub cash_value_bucket: Bucket,
    pub cash_value_counts_toward_net_worth: bool,
    pub no_autopay_warning: bool,
    pub business: bool,
    pub notes: Option<String>,
}

impl fmt::Debug for UpdatePolicy {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("UpdatePolicy")
            .field("id", &self.id)
            .field("expected_version", &self.expected_version)
            .field("policy_type", &self.policy_type)
            .field("carrier_name", &self.carrier_name)
            .field(
                "policy_number",
                &self.policy_number.as_ref().map(|_| "[REDACTED]"),
            )
            .field("clear_policy_number", &self.clear_policy_number)
            .field("last4", &self.last4)
            .field("primary_owner_id", &self.primary_owner_id)
            .field("additional_owner_ids", &self.additional_owner_ids)
            .field("term_start", &self.term_start)
            .field("term_end", &self.term_end)
            .field("renewal_date", &self.renewal_date)
            .field("premium_amount", &self.premium_amount)
            .field("premium_cadence", &self.premium_cadence)
            .field("next_premium_on", &self.next_premium_on)
            .field("autopay", &self.autopay)
            .field("pay_from_account_id", &self.pay_from_account_id)
            .field("agent_name", &self.agent_name)
            .field("agent_email", &self.agent_email)
            .field("agent_phone", &self.agent_phone)
            .field("agent_company", &self.agent_company)
            .field("login_url", &self.login_url)
            .field("login_username", &self.login_username)
            .field("linked_property_id", &self.linked_property_id)
            .field("linked_vehicle_ids", &self.linked_vehicle_ids)
            .field("death_benefit", &self.death_benefit)
            .field("cash_value_bucket", &self.cash_value_bucket)
            .field(
                "cash_value_counts_toward_net_worth",
                &self.cash_value_counts_toward_net_worth,
            )
            .field("no_autopay_warning", &self.no_autopay_warning)
            .field("business", &self.business)
            .field("notes", &self.notes)
            .finish()
    }
}

/// Input for appending a policy cash-value observation (`SPEC.md` section 11).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PolicyCashValueEdit {
    pub policy_id: i64,
    pub expected_version: i64,
    pub amount: Option<i64>,
    pub as_of: Date,
}

/// Stored historical cash-value observation for a policy (`policy_cash_value_observation`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PolicyCashValueRecord {
    pub id: i64,
    pub policy_id: i64,
    pub amount_minor: Option<i64>,
    pub as_of: Date,
    pub recorded_at: i64,
    pub source: String,
}

/// Materialized non-secret row for the Insurance register.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PolicyRow {
    pub id: i64,
    pub policy_type: String,
    pub carrier_name: String,
    pub has_policy_number: bool,
    pub last4: Option<String>,
    pub term_start: Option<Date>,
    pub term_end: Option<Date>,
    pub renewal_date: Option<Date>,
    pub premium_amount: Option<i64>,
    pub premium_cadence: Option<String>,
    pub next_premium_on: Option<Date>,
    pub autopay: bool,
    pub pay_from_account_id: Option<i64>,
    pub pay_from_account_name: Option<String>,
    pub agent_name: Option<String>,
    pub agent_email: Option<String>,
    pub agent_phone: Option<String>,
    pub agent_company: Option<String>,
    pub login_id: Option<i64>,
    pub login_username: Option<String>,
    pub login_url: Option<String>,
    pub linked_property_id: Option<i64>,
    pub linked_property_nickname: Option<String>,
    pub linked_vehicle_ids: Vec<i64>,
    pub death_benefit: Option<i64>,
    pub cash_value_minor: Option<i64>,
    pub cash_value_as_of: Option<Date>,
    pub cash_value_bucket: Bucket,
    pub cash_value_counts_toward_net_worth: bool,
    pub no_autopay_warning: bool,
    pub business: bool,
    pub notes: Option<String>,
    pub version: i64,
    pub owner_ids: Vec<i64>,
    pub owners: Vec<OwnerSummary>,
    pub is_joint: bool,
    pub coverages: Vec<PolicyCoverageRecord>,
    pub beneficiaries: Vec<PolicyBeneficiaryRecord>,
}

/// Input for creating a vehicle (`SPEC.md` section 12).
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewVehicle {
    pub nickname: String,
    pub year: Option<i64>,
    pub make: Option<String>,
    pub model: Option<String>,
    pub vin: Option<String>,
    pub vin_last: Option<String>,
    pub plate: Option<String>,
    pub plate_region: Option<String>,
    pub owner_person_id: i64,
    pub bucket: Option<Bucket>,
    pub counts_toward_net_worth: Option<bool>,
    pub business: Option<bool>,
    pub notes: Option<String>,
}

impl fmt::Debug for NewVehicle {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("NewVehicle")
            .field("nickname", &self.nickname)
            .field("year", &self.year)
            .field("make", &self.make)
            .field("model", &self.model)
            .field("vin", &self.vin.as_ref().map(|_| "[REDACTED]"))
            .field("vin_last", &self.vin_last)
            .field("plate", &self.plate)
            .field("plate_region", &self.plate_region)
            .field("owner_person_id", &self.owner_person_id)
            .field("bucket", &self.bucket)
            .field("counts_toward_net_worth", &self.counts_toward_net_worth)
            .field("business", &self.business)
            .field("notes", &self.notes)
            .finish()
    }
}

/// Input for updating a vehicle with optimistic concurrency (`expected_version`).
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateVehicle {
    pub id: i64,
    pub expected_version: i64,
    pub nickname: String,
    pub year: Option<i64>,
    pub make: Option<String>,
    pub model: Option<String>,
    pub vin: Option<String>,
    pub clear_vin: bool,
    pub vin_last: Option<String>,
    pub plate: Option<String>,
    pub plate_region: Option<String>,
    pub owner_person_id: i64,
    pub bucket: Bucket,
    pub counts_toward_net_worth: bool,
    pub business: bool,
    pub notes: Option<String>,
}

impl fmt::Debug for UpdateVehicle {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("UpdateVehicle")
            .field("id", &self.id)
            .field("expected_version", &self.expected_version)
            .field("nickname", &self.nickname)
            .field("year", &self.year)
            .field("make", &self.make)
            .field("model", &self.model)
            .field("vin", &self.vin.as_ref().map(|_| "[REDACTED]"))
            .field("clear_vin", &self.clear_vin)
            .field("vin_last", &self.vin_last)
            .field("plate", &self.plate)
            .field("plate_region", &self.plate_region)
            .field("owner_person_id", &self.owner_person_id)
            .field("bucket", &self.bucket)
            .field("counts_toward_net_worth", &self.counts_toward_net_worth)
            .field("business", &self.business)
            .field("notes", &self.notes)
            .finish()
    }
}

/// Input for recording a vehicle odometer reading.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VehicleOdometerInput {
    pub vehicle_id: i64,
    pub miles: i64,
    pub as_of: Date,
}

/// Stored vehicle odometer reading.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VehicleOdometerRecord {
    pub id: i64,
    pub vehicle_id: i64,
    pub miles: i64,
    pub as_of: Date,
    pub recorded_at: i64,
}

/// Input for recording a vehicle value observation (`None` records unknown).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VehicleValueEdit {
    pub vehicle_id: i64,
    pub expected_version: i64,
    pub amount: Option<i64>,
    pub as_of: Date,
}

/// Stored historical valuation observation for a vehicle (`vehicle_value_observation`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VehicleValueRecord {
    pub id: i64,
    pub vehicle_id: i64,
    pub amount_minor: Option<i64>,
    pub as_of: Date,
    pub recorded_at: i64,
    pub source: String,
}

/// Input entry for a vehicle warranty child row (`SPEC.md` section 12).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VehicleWarrantyInput {
    pub name: String,
    pub end_date: Option<Date>,
    pub mileage_cap: Option<i64>,
    pub notes: Option<String>,
}

/// Stored vehicle warranty row with computed `remaining_miles`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VehicleWarrantyRecord {
    pub id: i64,
    pub vehicle_id: i64,
    pub name: String,
    pub end_date: Option<Date>,
    pub mileage_cap: Option<i64>,
    pub remaining_miles: Option<i64>,
    pub notes: Option<String>,
}

/// Materialized non-secret row for the Vehicles register.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VehicleRow {
    pub id: i64,
    pub nickname: String,
    pub year: Option<i64>,
    pub make: Option<String>,
    pub model: Option<String>,
    pub has_vin: bool,
    pub vin_last: Option<String>,
    pub plate: Option<String>,
    pub plate_region: Option<String>,
    pub owner_person_id: i64,
    pub owner_name: String,
    pub owner_color: Option<String>,
    pub current_odometer_miles: Option<i64>,
    pub current_odometer_as_of: Option<Date>,
    pub value_minor: Option<i64>,
    pub value_as_of: Option<Date>,
    pub bucket: Bucket,
    pub counts_toward_net_worth: bool,
    pub business: bool,
    pub notes: Option<String>,
    pub version: i64,
    pub linked_policy_ids: Vec<i64>,
    pub warranties: Vec<VehicleWarrantyRecord>,
}

#[cfg(feature = "engine")]
mod engine_policies {
    use std::collections::{HashMap, HashSet};

    use mongreldb_kit::{Row, Transaction};
    use serde_json::{Map, Value};

    use crate::book::{load_settings_in_txn, map_kit_err, Book};
    use crate::money::MoneyError;
    use crate::row_util::{
        build_owner_summaries, clean_opt_ref as clean_opt, derive_last4, latest_dated_amount_as_of,
        load_dated_observations, load_latest_vehicle_odometers, load_owner_entries,
        load_people_display, load_people_names, next_recorded_at_for, next_version, row_bool,
        row_has_nonempty_str, row_i64, row_opt_str, row_parse_date as parse_row_date, row_req_i64,
        row_str, row_str_or_empty, validate_opt_cadence, validate_opt_nonneg, DatedObservationMap,
        OwnerEntriesByParent,
    };
    use crate::snapshot::{replace_snapshot_in_txn_with_balances, Bucket};
    use crate::time::Date;
    use crate::{BookError, ConstraintKind};

    use super::{
        warranty_remaining_miles, NewPolicy, NewVehicle, PolicyBeneficiaryInput,
        PolicyBeneficiaryRecord, PolicyCashValueEdit, PolicyCoverageInput, PolicyCoverageRecord,
        PolicyRow, UpdatePolicy, UpdateVehicle, VehicleOdometerInput, VehicleOdometerRecord,
        VehicleRow, VehicleValueEdit, VehicleWarrantyInput, VehicleWarrantyRecord,
    };

    fn upsert_policy_login(
        tx: &mut Transaction<'_>,
        existing_login_id: Option<i64>,
        person_id: i64,
        carrier_name: &str,
        login_url: Option<&str>,
        login_username: Option<&str>,
    ) -> Result<(Option<i64>, Option<i64>), BookError> {
        let clean_url = clean_opt(login_url);
        let clean_user = clean_opt(login_username);
        if let Some(lid) = existing_login_id {
            if clean_url.is_none() && clean_user.is_none() {
                return Ok((None, None));
            }
            let existing = tx
                .get_by_pk("login", &Value::from(lid))
                .map_err(map_kit_err)?;
            let inst_id = existing.as_ref().and_then(|r| row_i64(r, "institution_id"));
            let mut patch = Map::new();
            patch.insert("person_id".to_string(), Value::from(person_id));
            patch.insert(
                "username".to_string(),
                Value::from(clean_user.unwrap_or_default()),
            );
            patch.insert(
                "url".to_string(),
                clean_url.as_deref().map_or(Value::Null, Value::from),
            );
            tx.update("login", &Value::from(lid), patch)
                .map_err(map_kit_err)?;
            return Ok((inst_id, Some(lid)));
        }
        if clean_url.is_none() && clean_user.is_none() {
            return Ok((None, None));
        }

        let mut inst_row = Map::new();
        inst_row.insert("name".to_string(), Value::from(carrier_name));
        let inst = tx.insert("institution", inst_row).map_err(map_kit_err)?;
        let inst_id = row_req_i64(&inst, "institution", "id")?;

        let mut login_row = Map::new();
        login_row.insert("institution_id".to_string(), Value::from(inst_id));
        login_row.insert("person_id".to_string(), Value::from(person_id));
        login_row.insert(
            "username".to_string(),
            Value::from(clean_user.unwrap_or_default()),
        );
        login_row.insert("password".to_string(), Value::Null);
        login_row.insert(
            "url".to_string(),
            clean_url.as_deref().map_or(Value::Null, Value::from),
        );
        login_row.insert("last4".to_string(), Value::Null);
        let login = tx.insert("login", login_row).map_err(map_kit_err)?;
        let lid = row_req_i64(&login, "login", "id")?;
        Ok((Some(inst_id), Some(lid)))
    }

    struct PolicyLoadContext {
        people: HashMap<i64, (String, Option<String>)>,
        accounts: HashMap<i64, String>,
        properties: HashMap<i64, String>,
        logins: HashMap<i64, (Option<String>, Option<String>)>,
        owners_by_pol: OwnerEntriesByParent,
        links_by_pol: HashMap<i64, Vec<i64>>,
        coverages_by_pol: HashMap<i64, Vec<PolicyCoverageRecord>>,
        beneficiaries_by_pol: HashMap<i64, Vec<PolicyBeneficiaryRecord>>,
        cash_obs: DatedObservationMap,
    }

    fn load_policy_context(tx: &Transaction<'_>) -> Result<PolicyLoadContext, BookError> {
        let people = load_people_display(tx)?;
        let mut accounts = HashMap::new();
        for row in tx.all_rows("account").map_err(map_kit_err)? {
            if let (Some(id), Some(name)) = (row_i64(&row, "id"), row_str(&row, "name")) {
                accounts.insert(id, name.to_string());
            }
        }
        let mut properties = HashMap::new();
        for row in tx.all_rows("property").map_err(map_kit_err)? {
            if let (Some(id), Some(nick)) = (row_i64(&row, "id"), row_str(&row, "nickname")) {
                properties.insert(id, nick.to_string());
            }
        }
        let mut vehicles = HashMap::new();
        for row in tx.all_rows("vehicle").map_err(map_kit_err)? {
            if let (Some(id), Some(nick)) = (row_i64(&row, "id"), row_str(&row, "nickname")) {
                vehicles.insert(id, nick.to_string());
            }
        }
        let mut logins = HashMap::new();
        for row in tx.all_rows("login").map_err(map_kit_err)? {
            if let Some(id) = row_i64(&row, "id") {
                logins.insert(
                    id,
                    (
                        row_str(&row, "username")
                            .filter(|s| !s.is_empty())
                            .map(ToOwned::to_owned),
                        row_str(&row, "url")
                            .filter(|s| !s.is_empty())
                            .map(ToOwned::to_owned),
                    ),
                );
            }
        }
        let owners_by_pol = load_owner_entries(tx, "policy_owner", "policy_id")?;

        let mut links_by_pol: HashMap<i64, Vec<i64>> = HashMap::new();
        for row in tx.all_rows("policy_vehicle_link").map_err(map_kit_err)? {
            if let (Some(pol_id), Some(veh_id)) =
                (row_i64(&row, "policy_id"), row_i64(&row, "vehicle_id"))
            {
                links_by_pol.entry(pol_id).or_default().push(veh_id);
            }
        }
        for v in links_by_pol.values_mut() {
            v.sort_unstable();
            v.dedup();
        }

        let mut coverages_by_pol: HashMap<i64, Vec<PolicyCoverageRecord>> = HashMap::new();
        for row in tx.all_rows("policy_coverage").map_err(map_kit_err)? {
            let (Some(id), Some(pol_id)) = (row_i64(&row, "id"), row_i64(&row, "policy_id"))
            else {
                continue;
            };
            let vehicle_id = row_i64(&row, "vehicle_id");
            coverages_by_pol
                .entry(pol_id)
                .or_default()
                .push(PolicyCoverageRecord {
                    id,
                    policy_id: pol_id,
                    name: row_str_or_empty(&row, "name"),
                    limit_amount: row_i64(&row, "limit_amount"),
                    deductible_amount: row_i64(&row, "deductible_amount"),
                    premium_allocation: row_i64(&row, "premium_allocation"),
                    vehicle_nickname: vehicle_id.and_then(|vid| vehicles.get(&vid).cloned()),
                    vehicle_id,
                });
        }
        for list in coverages_by_pol.values_mut() {
            list.sort_by_cached_key(|a| (a.name.to_lowercase(), a.id));
        }

        let mut beneficiaries_by_pol: HashMap<i64, Vec<PolicyBeneficiaryRecord>> = HashMap::new();
        for row in tx.all_rows("policy_beneficiary").map_err(map_kit_err)? {
            let (Some(id), Some(pol_id), Some(pid)) = (
                row_i64(&row, "id"),
                row_i64(&row, "policy_id"),
                row_i64(&row, "person_id"),
            ) else {
                continue;
            };
            beneficiaries_by_pol
                .entry(pol_id)
                .or_default()
                .push(PolicyBeneficiaryRecord {
                    id,
                    policy_id: pol_id,
                    person_id: pid,
                    person_name: people.get(&pid).map(|(n, _)| n.clone()).unwrap_or_default(),
                    percent_bps: row_i64(&row, "percent_bps"),
                });
        }
        for list in beneficiaries_by_pol.values_mut() {
            list.sort_by_cached_key(|a| (a.person_name.to_lowercase(), a.id));
        }

        let cash_obs = load_dated_observations(tx, "policy_cash_value_observation", "policy_id")?;
        Ok(PolicyLoadContext {
            people,
            accounts,
            properties,
            logins,
            owners_by_pol,
            links_by_pol,
            coverages_by_pol,
            beneficiaries_by_pol,
            cash_obs,
        })
    }

    fn build_policy_row(
        row: &Row,
        ctx: &PolicyLoadContext,
        as_of: Date,
    ) -> Result<PolicyRow, BookError> {
        let id = row_req_i64(row, "policy", "id")?;
        let bucket_str = row_str(row, "cash_value_bucket").unwrap_or("retirement");
        let cash_value_bucket = Bucket::from_str_name(bucket_str)
            .ok_or_else(|| BookError::Other(format!("invalid cash_value_bucket: {bucket_str}")))?;
        let (cash_value_minor, cash_value_as_of) =
            latest_dated_amount_as_of(&ctx.cash_obs, id, as_of);

        let pay_from_account_id = row_i64(row, "pay_from_account_id");
        let login_id = row_i64(row, "login_id");
        let (login_username, login_url) = login_id
            .and_then(|lid| ctx.logins.get(&lid).cloned())
            .unwrap_or((None, None));
        let linked_property_id = row_i64(row, "linked_property_id");

        let owner_entries = ctx
            .owners_by_pol
            .get(&id)
            .map(Vec::as_slice)
            .unwrap_or(&[]);
        let (owner_ids, owners, is_joint) = build_owner_summaries(owner_entries, &ctx.people);

        Ok(PolicyRow {
            id,
            policy_type: row_str_or_empty(row, "policy_type"),
            carrier_name: row_str_or_empty(row, "carrier_name"),
            has_policy_number: row_has_nonempty_str(row, "policy_number"),
            last4: row_opt_str(row, "last4"),
            term_start: parse_row_date(row, "term_start")?,
            term_end: parse_row_date(row, "term_end")?,
            renewal_date: parse_row_date(row, "renewal_date")?,
            premium_amount: row_i64(row, "premium_amount"),
            premium_cadence: row_opt_str(row, "premium_cadence"),
            next_premium_on: parse_row_date(row, "next_premium_on")?,
            autopay: row_bool(row, "autopay"),
            pay_from_account_name: pay_from_account_id
                .and_then(|aid| ctx.accounts.get(&aid).cloned()),
            pay_from_account_id,
            agent_name: row_opt_str(row, "agent_name"),
            agent_email: row_opt_str(row, "agent_email"),
            agent_phone: row_opt_str(row, "agent_phone"),
            agent_company: row_opt_str(row, "agent_company"),
            login_id,
            login_username,
            login_url,
            linked_property_nickname: linked_property_id
                .and_then(|pid| ctx.properties.get(&pid).cloned()),
            linked_property_id,
            linked_vehicle_ids: ctx.links_by_pol.get(&id).cloned().unwrap_or_default(),
            death_benefit: row_i64(row, "death_benefit"),
            cash_value_minor,
            cash_value_as_of,
            cash_value_bucket,
            cash_value_counts_toward_net_worth: row_bool(row, "cash_value_counts_toward_net_worth"),
            no_autopay_warning: row_bool(row, "no_autopay_warning"),
            business: row_bool(row, "business"),
            notes: row_opt_str(row, "notes"),
            version: row_i64(row, "version").unwrap_or(1),
            owner_ids,
            owners,
            is_joint,
            coverages: ctx.coverages_by_pol.get(&id).cloned().unwrap_or_default(),
            beneficiaries: ctx.beneficiaries_by_pol.get(&id).cloned().unwrap_or_default(),
        })
    }

    struct VehicleLoadContext {
        people: HashMap<i64, (String, Option<String>)>,
        odometers_by_veh: HashMap<i64, (i64, Date)>,
        value_obs: DatedObservationMap,
        links_by_veh: HashMap<i64, Vec<i64>>,
        warranties_by_veh: HashMap<i64, Vec<VehicleWarrantyRecord>>,
    }

    fn load_vehicle_context(
        tx: &Transaction<'_>,
        as_of: Date,
    ) -> Result<VehicleLoadContext, BookError> {
        let people = load_people_display(tx)?;
        let odometers_by_veh = load_latest_vehicle_odometers(tx, as_of)?;

        let value_obs = load_dated_observations(tx, "vehicle_value_observation", "vehicle_id")?;

        let mut links_by_veh: HashMap<i64, Vec<i64>> = HashMap::new();
        for row in tx.all_rows("policy_vehicle_link").map_err(map_kit_err)? {
            if let (Some(pol_id), Some(veh_id)) =
                (row_i64(&row, "policy_id"), row_i64(&row, "vehicle_id"))
            {
                links_by_veh.entry(veh_id).or_default().push(pol_id);
            }
        }
        for v in links_by_veh.values_mut() {
            v.sort();
            v.dedup();
        }

        let mut warranties_by_veh: HashMap<i64, Vec<VehicleWarrantyRecord>> = HashMap::new();
        for row in tx.all_rows("vehicle_warranty").map_err(map_kit_err)? {
            let (Some(id), Some(veh_id)) = (row_i64(&row, "id"), row_i64(&row, "vehicle_id"))
            else {
                continue;
            };
            let cap = row_i64(&row, "mileage_cap");
            let cur_miles = odometers_by_veh.get(&veh_id).map(|(m, _)| *m);
            warranties_by_veh
                .entry(veh_id)
                .or_default()
                .push(VehicleWarrantyRecord {
                    id,
                    vehicle_id: veh_id,
                    name: row_str_or_empty(&row, "name"),
                    end_date: parse_row_date(&row, "end_date")?,
                    mileage_cap: cap,
                    remaining_miles: warranty_remaining_miles(cap, cur_miles),
                    notes: row_opt_str(&row, "notes"),
                });
        }
        for list in warranties_by_veh.values_mut() {
            list.sort_by_cached_key(|a| (a.name.to_lowercase(), a.id));
        }

        Ok(VehicleLoadContext {
            people,
            odometers_by_veh,
            value_obs,
            links_by_veh,
            warranties_by_veh,
        })
    }

    fn build_vehicle_row(
        row: &Row,
        ctx: &VehicleLoadContext,
        as_of: Date,
    ) -> Result<VehicleRow, BookError> {
        let id = row_req_i64(row, "vehicle", "id")?;
        let owner_person_id = row_i64(row, "owner_person_id").unwrap_or(0);
        let (owner_name, owner_color) = ctx
            .people
            .get(&owner_person_id)
            .cloned()
            .unwrap_or_else(|| (String::new(), None));
        let bucket_str = row_str(row, "bucket").unwrap_or("other_asset");
        let bucket = Bucket::from_str_name(bucket_str)
            .ok_or_else(|| BookError::Other(format!("invalid vehicle.bucket: {bucket_str}")))?;
        let (current_odometer_miles, current_odometer_as_of) = ctx
            .odometers_by_veh
            .get(&id)
            .map_or((None, None), |(m, d)| (Some(*m), Some(*d)));
        let (value_minor, value_as_of) = latest_dated_amount_as_of(&ctx.value_obs, id, as_of);

        Ok(VehicleRow {
            id,
            nickname: row_str_or_empty(row, "nickname"),
            year: row_i64(row, "year"),
            make: row_opt_str(row, "make"),
            model: row_opt_str(row, "model"),
            has_vin: row_has_nonempty_str(row, "vin"),
            vin_last: row_opt_str(row, "vin_last"),
            plate: row_opt_str(row, "plate"),
            plate_region: row_opt_str(row, "plate_region"),
            owner_person_id,
            owner_name,
            owner_color,
            current_odometer_miles,
            current_odometer_as_of,
            value_minor,
            value_as_of,
            bucket,
            counts_toward_net_worth: row_bool(row, "counts_toward_net_worth"),
            business: row_bool(row, "business"),
            notes: row_opt_str(row, "notes"),
            version: row_i64(row, "version").unwrap_or(1),
            linked_policy_ids: ctx.links_by_veh.get(&id).cloned().unwrap_or_default(),
            warranties: ctx.warranties_by_veh.get(&id).cloned().unwrap_or_default(),
        })
    }

    fn load_latest_vehicle_odometer_for(
        tx: &Transaction<'_>,
        vehicle_id: i64,
        as_of: Date,
    ) -> Result<Option<(i64, Date)>, BookError> {
        let mut best: Option<(Date, i64, i64, i64)> = None;
        for row in tx.all_rows("vehicle_odometer").map_err(map_kit_err)? {
            if row_i64(&row, "vehicle_id") != Some(vehicle_id) {
                continue;
            }
            let (Some(id), Some(miles)) = (row_i64(&row, "id"), row_i64(&row, "miles")) else {
                continue;
            };
            let Some(obs_date) = parse_row_date(&row, "as_of")? else {
                continue;
            };
            if obs_date > as_of {
                continue;
            }
            let rec = row_i64(&row, "recorded_at").unwrap_or(0);
            let replace = match best {
                None => true,
                Some((d, r, oid, _)) => (obs_date, rec, id) > (d, r, oid),
            };
            if replace {
                best = Some((obs_date, rec, id, miles));
            }
        }
        Ok(best.map(|(d, _, _, m)| (m, d)))
    }

    /// Materializes a single [`VehicleRow`] using a PK lookup for its owner and scoped child
    /// filters (skipping all 4 child tables completely for brand-new vehicles).
    fn build_single_vehicle_row_in_txn(
        tx: &Transaction<'_>,
        row: &Row,
        owner_display: (String, Option<String>),
        is_new: bool,
        as_of: Date,
    ) -> Result<VehicleRow, BookError> {
        let id = row_req_i64(row, "vehicle", "id")?;
        let owner_person_id = row_i64(row, "owner_person_id").unwrap_or(0);
        let bucket_str = row_str(row, "bucket").unwrap_or("other_asset");
        let bucket = Bucket::from_str_name(bucket_str)
            .ok_or_else(|| BookError::Other(format!("invalid vehicle.bucket: {bucket_str}")))?;

        let (current_odometer_miles, current_odometer_as_of, value_minor, value_as_of, linked_policy_ids, warranties) =
            if is_new {
                (None, None, None, None, Vec::new(), Vec::new())
            } else {
                let (odo_miles, odo_as_of) = load_latest_vehicle_odometer_for(tx, id, as_of)?
                    .map_or((None, None), |(m, d)| (Some(m), Some(d)));

                let mut best_val: Option<(Date, i64, i64, Option<i64>)> = None;
                for obs in tx
                    .all_rows("vehicle_value_observation")
                    .map_err(map_kit_err)?
                {
                    if row_i64(&obs, "vehicle_id") != Some(id) {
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
                    let replace = match best_val {
                        None => true,
                        Some((d, r, prev_id, _)) => (obs_date, rec, oid) > (d, r, prev_id),
                    };
                    if replace {
                        best_val = Some((obs_date, rec, oid, row_i64(&obs, "amount")));
                    }
                }
                let (val_minor, val_as_of) = match best_val {
                    Some((d, _, _, amt)) => (amt, Some(d)),
                    None => (None, None),
                };

                let mut links = Vec::new();
                for link in tx.all_rows("policy_vehicle_link").map_err(map_kit_err)? {
                    if row_i64(&link, "vehicle_id") == Some(id) {
                        if let Some(pol_id) = row_i64(&link, "policy_id") {
                            links.push(pol_id);
                        }
                    }
                }
                links.sort_unstable();
                links.dedup();

                let mut wlist = Vec::new();
                for w in tx.all_rows("vehicle_warranty").map_err(map_kit_err)? {
                    if row_i64(&w, "vehicle_id") != Some(id) {
                        continue;
                    }
                    let Some(wid) = row_i64(&w, "id") else {
                        continue;
                    };
                    let cap = row_i64(&w, "mileage_cap");
                    wlist.push(VehicleWarrantyRecord {
                        id: wid,
                        vehicle_id: id,
                        name: row_str_or_empty(&w, "name"),
                        end_date: parse_row_date(&w, "end_date")?,
                        mileage_cap: cap,
                        remaining_miles: warranty_remaining_miles(cap, odo_miles),
                        notes: row_opt_str(&w, "notes"),
                    });
                }
                wlist.sort_by_cached_key(|a| (a.name.to_lowercase(), a.id));

                (odo_miles, odo_as_of, val_minor, val_as_of, links, wlist)
            };

        Ok(VehicleRow {
            id,
            nickname: row_str_or_empty(row, "nickname"),
            year: row_i64(row, "year"),
            make: row_opt_str(row, "make"),
            model: row_opt_str(row, "model"),
            has_vin: row_has_nonempty_str(row, "vin"),
            vin_last: row_opt_str(row, "vin_last"),
            plate: row_opt_str(row, "plate"),
            plate_region: row_opt_str(row, "plate_region"),
            owner_person_id,
            owner_name: owner_display.0,
            owner_color: owner_display.1,
            current_odometer_miles,
            current_odometer_as_of,
            value_minor,
            value_as_of,
            bucket,
            counts_toward_net_worth: row_bool(row, "counts_toward_net_worth"),
            business: row_bool(row, "business"),
            notes: row_opt_str(row, "notes"),
            version: row_i64(row, "version").unwrap_or(1),
            linked_policy_ids,
            warranties,
        })
    }

    impl Book {
        /// Creates a new insurance policy (`SPEC.md` section 11).
        pub fn create_policy(&mut self, req: NewPolicy) -> Result<PolicyRow, BookError> {
            let ptype = req.policy_type.trim();
            let carrier = req.carrier_name.trim();
            if ptype.is_empty() || carrier.is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            validate_opt_nonneg(req.premium_amount)?;
            validate_opt_nonneg(req.death_benefit)?;
            let premium_cadence = validate_opt_cadence(req.premium_cadence.as_deref())?;

            let today = self.today()?;
            let db = self.db_ref()?;
            let _write_guard = self.backup_gate.enter_write();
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

            if let Some(aid) = req.pay_from_account_id {
                if tx.get_by_pk("account", &Value::from(aid)).map_err(map_kit_err)?.is_none() {
                    return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                }
            }
            if let Some(pid) = req.linked_property_id {
                if tx.get_by_pk("property", &Value::from(pid)).map_err(map_kit_err)?.is_none() {
                    return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                }
            }
            let mut veh_ids: Vec<i64> = Vec::new();
            for vid in req.linked_vehicle_ids {
                if !veh_ids.contains(&vid) {
                    if tx.get_by_pk("vehicle", &Value::from(vid)).map_err(map_kit_err)?.is_none() {
                        return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                    }
                    veh_ids.push(vid);
                }
            }

            let (institution_id, login_id) = upsert_policy_login(
                &mut tx,
                None,
                req.primary_owner_id,
                carrier,
                req.login_url.as_deref(),
                req.login_username.as_deref(),
            )?;

            let secret_num = clean_opt(req.policy_number.as_deref());
            let last4 = clean_opt(req.last4.as_deref())
                .or_else(|| secret_num.as_deref().and_then(derive_last4));
            let cash_value_bucket = req.cash_value_bucket.unwrap_or(Bucket::Retirement);
            let cash_value_counts = req.cash_value_counts_toward_net_worth.unwrap_or(false);
            let business = req.business.unwrap_or(any_entity_owner);

            let mut row = Map::new();
            row.insert("policy_type".to_string(), Value::from(ptype));
            row.insert("carrier_name".to_string(), Value::from(carrier));
            row.insert(
                "institution_id".to_string(),
                institution_id.map_or(Value::Null, Value::from),
            );
            row.insert(
                "policy_number".to_string(),
                secret_num.as_deref().map_or(Value::Null, Value::from),
            );
            row.insert(
                "last4".to_string(),
                last4.as_deref().map_or(Value::Null, Value::from),
            );
            row.insert(
                "term_start".to_string(),
                req.term_start.map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            row.insert(
                "term_end".to_string(),
                req.term_end.map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            row.insert(
                "renewal_date".to_string(),
                req.renewal_date
                    .map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            row.insert(
                "premium_amount".to_string(),
                req.premium_amount.map_or(Value::Null, Value::from),
            );
            row.insert(
                "premium_cadence".to_string(),
                premium_cadence.as_deref().map_or(Value::Null, Value::from),
            );
            row.insert(
                "next_premium_on".to_string(),
                req.next_premium_on
                    .map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            row.insert("autopay".to_string(), Value::from(req.autopay));
            row.insert(
                "pay_from_account_id".to_string(),
                req.pay_from_account_id.map_or(Value::Null, Value::from),
            );
            row.insert(
                "agent_name".to_string(),
                clean_opt(req.agent_name.as_deref()).map_or(Value::Null, Value::from),
            );
            row.insert(
                "agent_email".to_string(),
                clean_opt(req.agent_email.as_deref()).map_or(Value::Null, Value::from),
            );
            row.insert(
                "agent_phone".to_string(),
                clean_opt(req.agent_phone.as_deref()).map_or(Value::Null, Value::from),
            );
            row.insert(
                "agent_company".to_string(),
                clean_opt(req.agent_company.as_deref()).map_or(Value::Null, Value::from),
            );
            row.insert(
                "login_id".to_string(),
                login_id.map_or(Value::Null, Value::from),
            );
            row.insert(
                "linked_property_id".to_string(),
                req.linked_property_id.map_or(Value::Null, Value::from),
            );
            row.insert(
                "death_benefit".to_string(),
                req.death_benefit.map_or(Value::Null, Value::from),
            );
            row.insert(
                "cash_value_bucket".to_string(),
                Value::from(cash_value_bucket.as_str()),
            );
            row.insert(
                "cash_value_counts_toward_net_worth".to_string(),
                Value::from(cash_value_counts),
            );
            row.insert(
                "no_autopay_warning".to_string(),
                Value::from(req.no_autopay_warning),
            );
            row.insert("business".to_string(), Value::from(business));
            row.insert(
                "notes".to_string(),
                clean_opt(req.notes.as_deref()).map_or(Value::Null, Value::from),
            );
            row.insert("version".to_string(), Value::from(1));

            let inserted = tx.insert("policy", row).map_err(map_kit_err)?;
            let pol_id = row_req_i64(&inserted, "policy", "id")?;

            for (pos, pid) in owner_ids.into_iter().enumerate() {
                let mut o = Map::new();
                o.insert("policy_id".to_string(), Value::from(pol_id));
                o.insert("person_id".to_string(), Value::from(pid));
                o.insert("position".to_string(), Value::from(pos as i64));
                o.insert("share_weight".to_string(), Value::from(1));
                tx.insert("policy_owner", o).map_err(map_kit_err)?;
            }
            for vid in veh_ids {
                let mut link = Map::new();
                link.insert("policy_id".to_string(), Value::from(pol_id));
                link.insert("vehicle_id".to_string(), Value::from(vid));
                tx.insert("policy_vehicle_link", link).map_err(map_kit_err)?;
            }

            let ctx = load_policy_context(&tx)?;
            let built = build_policy_row(&inserted, &ctx, today)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(built)
        }

        /// Updates an existing policy, enforcing optimistic concurrency on `version`.
        pub fn update_policy(&mut self, req: UpdatePolicy) -> Result<PolicyRow, BookError> {
            let ptype = req.policy_type.trim();
            let carrier = req.carrier_name.trim();
            if ptype.is_empty() || carrier.is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            validate_opt_nonneg(req.premium_amount)?;
            validate_opt_nonneg(req.death_benefit)?;
            let premium_cadence = validate_opt_cadence(req.premium_cadence.as_deref())?;

            let today = self.today()?;
            let db = self.db_ref()?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;

            let existing = tx
                .get_by_pk("policy", &Value::from(req.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("policy {} not found", req.id)))?;
            let current_version = row_i64(&existing, "version").unwrap_or(1);
            if current_version != req.expected_version {
                return Err(BookError::Conflict);
            }
            let next_version = next_version(current_version)?;

            let mut owner_ids = vec![req.primary_owner_id];
            for pid in req.additional_owner_ids {
                if !owner_ids.contains(&pid) {
                    owner_ids.push(pid);
                }
            }
            for &pid in &owner_ids {
                if tx.get_by_pk("person", &Value::from(pid)).map_err(map_kit_err)?.is_none() {
                    return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                }
            }
            if let Some(aid) = req.pay_from_account_id {
                if tx.get_by_pk("account", &Value::from(aid)).map_err(map_kit_err)?.is_none() {
                    return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                }
            }
            if let Some(pid) = req.linked_property_id {
                if tx.get_by_pk("property", &Value::from(pid)).map_err(map_kit_err)?.is_none() {
                    return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                }
            }
            let mut veh_ids: Vec<i64> = Vec::new();
            for vid in req.linked_vehicle_ids {
                if !veh_ids.contains(&vid) {
                    if tx.get_by_pk("vehicle", &Value::from(vid)).map_err(map_kit_err)?.is_none() {
                        return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                    }
                    veh_ids.push(vid);
                }
            }

            let existing_login = row_i64(&existing, "login_id");
            let (institution_id, login_id) = upsert_policy_login(
                &mut tx,
                existing_login,
                req.primary_owner_id,
                carrier,
                req.login_url.as_deref(),
                req.login_username.as_deref(),
            )?;

            let new_secret = clean_opt(req.policy_number.as_deref());
            let mut patch = Map::new();
            patch.insert("policy_type".to_string(), Value::from(ptype));
            patch.insert("carrier_name".to_string(), Value::from(carrier));
            patch.insert(
                "institution_id".to_string(),
                institution_id.map_or(Value::Null, Value::from),
            );
            if req.clear_policy_number {
                patch.insert("policy_number".to_string(), Value::Null);
                patch.insert("last4".to_string(), Value::Null);
            } else if let Some(ref sec) = new_secret {
                patch.insert("policy_number".to_string(), Value::from(sec.as_str()));
                let l4 = clean_opt(req.last4.as_deref()).or_else(|| derive_last4(sec));
                patch.insert("last4".to_string(), l4.as_deref().map_or(Value::Null, Value::from));
            } else if let Some(l4) = clean_opt(req.last4.as_deref()) {
                patch.insert("last4".to_string(), Value::from(l4));
            }
            patch.insert(
                "term_start".to_string(),
                req.term_start.map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            patch.insert(
                "term_end".to_string(),
                req.term_end.map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            patch.insert(
                "renewal_date".to_string(),
                req.renewal_date
                    .map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            patch.insert(
                "premium_amount".to_string(),
                req.premium_amount.map_or(Value::Null, Value::from),
            );
            patch.insert(
                "premium_cadence".to_string(),
                premium_cadence.as_deref().map_or(Value::Null, Value::from),
            );
            patch.insert(
                "next_premium_on".to_string(),
                req.next_premium_on
                    .map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            patch.insert("autopay".to_string(), Value::from(req.autopay));
            patch.insert(
                "pay_from_account_id".to_string(),
                req.pay_from_account_id.map_or(Value::Null, Value::from),
            );
            patch.insert(
                "agent_name".to_string(),
                clean_opt(req.agent_name.as_deref()).map_or(Value::Null, Value::from),
            );
            patch.insert(
                "agent_email".to_string(),
                clean_opt(req.agent_email.as_deref()).map_or(Value::Null, Value::from),
            );
            patch.insert(
                "agent_phone".to_string(),
                clean_opt(req.agent_phone.as_deref()).map_or(Value::Null, Value::from),
            );
            patch.insert(
                "agent_company".to_string(),
                clean_opt(req.agent_company.as_deref()).map_or(Value::Null, Value::from),
            );
            patch.insert(
                "login_id".to_string(),
                login_id.map_or(Value::Null, Value::from),
            );
            patch.insert(
                "linked_property_id".to_string(),
                req.linked_property_id.map_or(Value::Null, Value::from),
            );
            patch.insert(
                "death_benefit".to_string(),
                req.death_benefit.map_or(Value::Null, Value::from),
            );
            patch.insert(
                "cash_value_bucket".to_string(),
                Value::from(req.cash_value_bucket.as_str()),
            );
            patch.insert(
                "cash_value_counts_toward_net_worth".to_string(),
                Value::from(req.cash_value_counts_toward_net_worth),
            );
            patch.insert(
                "no_autopay_warning".to_string(),
                Value::from(req.no_autopay_warning),
            );
            patch.insert("business".to_string(), Value::from(req.business));
            patch.insert(
                "notes".to_string(),
                clean_opt(req.notes.as_deref()).map_or(Value::Null, Value::from),
            );
            patch.insert("version".to_string(), Value::from(next_version));
            tx.update("policy", &Value::from(req.id), patch)
                .map_err(map_kit_err)?;

            // Reconcile policy_owner rows in place.
            let mut desired_owners: HashMap<i64, i64> = owner_ids
                .iter()
                .enumerate()
                .map(|(pos, &pid)| (pid, pos as i64))
                .collect();
            for r in tx
                .all_rows("policy_owner")
                .map_err(map_kit_err)?
                .into_iter()
                .filter(|r| row_i64(r, "policy_id") == Some(req.id))
            {
                let (Some(oid), Some(pid)) = (row_i64(&r, "id"), row_i64(&r, "person_id")) else {
                    continue;
                };
                if let Some(pos) = desired_owners.remove(&pid) {
                    if row_i64(&r, "position") != Some(pos) {
                        let mut p = Map::new();
                        p.insert("position".to_string(), Value::from(pos));
                        tx.update("policy_owner", &Value::from(oid), p)
                            .map_err(map_kit_err)?;
                    }
                } else {
                    tx.delete("policy_owner", &Value::from(oid))
                        .map_err(map_kit_err)?;
                }
            }
            for (pid, pos) in desired_owners {
                let mut o = Map::new();
                o.insert("policy_id".to_string(), Value::from(req.id));
                o.insert("person_id".to_string(), Value::from(pid));
                o.insert("position".to_string(), Value::from(pos));
                o.insert("share_weight".to_string(), Value::from(1));
                tx.insert("policy_owner", o).map_err(map_kit_err)?;
            }

            // Reconcile policy_vehicle_link rows in place.
            let mut desired_vehs: HashSet<i64> = veh_ids.into_iter().collect();
            for r in tx
                .all_rows("policy_vehicle_link")
                .map_err(map_kit_err)?
                .into_iter()
                .filter(|r| row_i64(r, "policy_id") == Some(req.id))
            {
                let (Some(lid), Some(vid)) = (row_i64(&r, "id"), row_i64(&r, "vehicle_id")) else {
                    continue;
                };
                if !desired_vehs.remove(&vid) {
                    tx.delete("policy_vehicle_link", &Value::from(lid))
                        .map_err(map_kit_err)?;
                }
            }
            for vid in desired_vehs {
                let mut link = Map::new();
                link.insert("policy_id".to_string(), Value::from(req.id));
                link.insert("vehicle_id".to_string(), Value::from(vid));
                tx.insert("policy_vehicle_link", link).map_err(map_kit_err)?;
            }

            self.refresh_today_snapshot_if_present_in_txn(&mut tx, today)?;
            let updated_row = tx
                .get_by_pk("policy", &Value::from(req.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("policy {} missing after update", req.id)))?;
            let ctx = load_policy_context(&tx)?;
            let built = build_policy_row(&updated_row, &ctx, today)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(built)
        }

        /// Deletes a policy and its child rows atomically.
        pub fn delete_policy(&mut self, policy_id: i64) -> Result<(), BookError> {
            let today = self.today()?;
            let db = self.db_ref()?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("policy", &Value::from(policy_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("policy {policy_id} not found")));
            }
            for child in [
                "policy_owner",
                "policy_coverage",
                "policy_beneficiary",
                "policy_cash_value_observation",
                "policy_vehicle_link",
            ] {
                let ids: Vec<i64> = tx
                    .all_rows(child)
                    .map_err(map_kit_err)?
                    .into_iter()
                    .filter(|r| row_i64(r, "policy_id") == Some(policy_id))
                    .filter_map(|r| row_i64(&r, "id"))
                    .collect();
                for cid in ids {
                    tx.delete(child, &Value::from(cid)).map_err(map_kit_err)?;
                }
            }
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "policy", policy_id)?;
            tx.delete("policy", &Value::from(policy_id))
                .map_err(map_kit_err)?;
            self.refresh_today_snapshot_if_present_in_txn(&mut tx, today)?;
            tx.commit().map_err(map_kit_err)
        }

        /// Replaces the coverage rows for a policy atomically.
        pub fn set_policy_coverages(
            &mut self,
            policy_id: i64,
            coverages: Vec<PolicyCoverageInput>,
        ) -> Result<Vec<PolicyCoverageRecord>, BookError> {
            for c in &coverages {
                if c.name.trim().is_empty() {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                validate_opt_nonneg(c.limit_amount)?;
                validate_opt_nonneg(c.deductible_amount)?;
                validate_opt_nonneg(c.premium_allocation)?;
            }
            let db = self.db_ref()?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("policy", &Value::from(policy_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("policy {policy_id} not found")));
            }
            let mut veh_names = HashMap::new();
            for v in tx.all_rows("vehicle").map_err(map_kit_err)? {
                if let (Some(id), Some(nick)) = (row_i64(&v, "id"), row_str(&v, "nickname")) {
                    veh_names.insert(id, nick.to_string());
                }
            }
            for c in &coverages {
                if let Some(vid) = c.vehicle_id {
                    if !veh_names.contains_key(&vid) {
                        return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                    }
                }
            }

            let old_ids: Vec<i64> = tx
                .all_rows("policy_coverage")
                .map_err(map_kit_err)?
                .into_iter()
                .filter(|r| row_i64(r, "policy_id") == Some(policy_id))
                .filter_map(|r| row_i64(&r, "id"))
                .collect();
            for oid in old_ids {
                tx.delete("policy_coverage", &Value::from(oid))
                    .map_err(map_kit_err)?;
            }

            let mut out = Vec::with_capacity(coverages.len());
            for c in coverages {
                let name = c.name.trim().to_string();
                let mut row = Map::new();
                row.insert("policy_id".to_string(), Value::from(policy_id));
                row.insert("name".to_string(), Value::from(name.as_str()));
                row.insert(
                    "limit_amount".to_string(),
                    c.limit_amount.map_or(Value::Null, Value::from),
                );
                row.insert(
                    "deductible_amount".to_string(),
                    c.deductible_amount.map_or(Value::Null, Value::from),
                );
                row.insert(
                    "premium_allocation".to_string(),
                    c.premium_allocation.map_or(Value::Null, Value::from),
                );
                row.insert(
                    "vehicle_id".to_string(),
                    c.vehicle_id.map_or(Value::Null, Value::from),
                );
                let ins = tx.insert("policy_coverage", row).map_err(map_kit_err)?;
                let id = row_req_i64(&ins, "policy_coverage", "id")?;
                out.push(PolicyCoverageRecord {
                    id,
                    policy_id,
                    name,
                    limit_amount: c.limit_amount,
                    deductible_amount: c.deductible_amount,
                    premium_allocation: c.premium_allocation,
                    vehicle_nickname: c.vehicle_id.and_then(|vid| veh_names.get(&vid).cloned()),
                    vehicle_id: c.vehicle_id,
                });
            }
            tx.commit().map_err(map_kit_err)?;
            out.sort_by_cached_key(|a| (a.name.to_lowercase(), a.id));
            Ok(out)
        }

        /// Replaces policy beneficiaries cleanly in place (reconciling `uq_policy_beneficiary_pair`).
        pub fn set_policy_beneficiaries(
            &mut self,
            policy_id: i64,
            beneficiaries: Vec<PolicyBeneficiaryInput>,
        ) -> Result<Vec<PolicyBeneficiaryRecord>, BookError> {
            let mut seen = HashSet::with_capacity(beneficiaries.len());
            let mut total_bps = 0i64;
            for b in &beneficiaries {
                if !seen.insert(b.person_id) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Duplicate));
                }
                if let Some(bps) = b.percent_bps {
                    if !(0..=10_000).contains(&bps) {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                    total_bps = total_bps.checked_add(bps).ok_or(MoneyError::Overflow)?;
                }
            }
            if total_bps > 10_000 {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            let db = self.db_ref()?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("policy", &Value::from(policy_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("policy {policy_id} not found")));
            }
            let people = load_people_names(&tx)?;
            for b in &beneficiaries {
                if !people.contains_key(&b.person_id) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                }
            }

            let mut desired: HashMap<i64, Option<i64>> = beneficiaries
                .into_iter()
                .map(|b| (b.person_id, b.percent_bps))
                .collect();
            let mut out = Vec::new();
            for row in tx
                .all_rows("policy_beneficiary")
                .map_err(map_kit_err)?
                .into_iter()
                .filter(|r| row_i64(r, "policy_id") == Some(policy_id))
            {
                let (Some(id), Some(pid)) = (row_i64(&row, "id"), row_i64(&row, "person_id"))
                else {
                    continue;
                };
                if let Some(pct) = desired.remove(&pid) {
                    if row_i64(&row, "percent_bps") != pct {
                        let mut p = Map::new();
                        p.insert(
                            "percent_bps".to_string(),
                            pct.map_or(Value::Null, Value::from),
                        );
                        tx.update("policy_beneficiary", &Value::from(id), p)
                            .map_err(map_kit_err)?;
                    }
                    out.push(PolicyBeneficiaryRecord {
                        id,
                        policy_id,
                        person_id: pid,
                        person_name: people.get(&pid).cloned().unwrap_or_default(),
                        percent_bps: pct,
                    });
                } else {
                    tx.delete("policy_beneficiary", &Value::from(id))
                        .map_err(map_kit_err)?;
                }
            }
            for (pid, pct) in desired {
                let mut row = Map::new();
                row.insert("policy_id".to_string(), Value::from(policy_id));
                row.insert("person_id".to_string(), Value::from(pid));
                row.insert("percent_bps".to_string(), pct.map_or(Value::Null, Value::from));
                let ins = tx.insert("policy_beneficiary", row).map_err(map_kit_err)?;
                let id = row_req_i64(&ins, "policy_beneficiary", "id")?;
                out.push(PolicyBeneficiaryRecord {
                    id,
                    policy_id,
                    person_id: pid,
                    person_name: people.get(&pid).cloned().unwrap_or_default(),
                    percent_bps: pct,
                });
            }
            tx.commit().map_err(map_kit_err)?;
            out.sort_by_cached_key(|a| (a.person_name.to_lowercase(), a.id));
            Ok(out)
        }

        /// Appends a policy cash-value observation. Entering a non-null cash value activates
        /// `cash_value_counts_toward_net_worth` (`SPEC.md` section 11) and updates today's
        /// snapshot atomically when `as_of == today`.
        pub fn save_policy_cash_value(
            &mut self,
            req: PolicyCashValueEdit,
        ) -> Result<PolicyRow, BookError> {
            validate_opt_nonneg(req.amount)?;
            let today = self.today()?;
            let db = self.db_ref()?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;

            let existing = tx
                .get_by_pk("policy", &Value::from(req.policy_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("policy {} not found", req.policy_id)))?;
            let current_version = row_i64(&existing, "version").unwrap_or(1);
            if current_version != req.expected_version {
                return Err(BookError::Conflict);
            }
            let next_version = next_version(current_version)?;

            let rec_at = next_recorded_at_for(&tx, "policy_cash_value_observation")?;
            let mut obs = Map::new();
            obs.insert("policy_id".to_string(), Value::from(req.policy_id));
            obs.insert("amount".to_string(), req.amount.map_or(Value::Null, Value::from));
            obs.insert("as_of".to_string(), Value::from(req.as_of.to_string()));
            obs.insert("recorded_at".to_string(), Value::from(rec_at));
            obs.insert("source".to_string(), Value::from("manual"));
            tx.insert("policy_cash_value_observation", obs)
                .map_err(map_kit_err)?;

            let mut patch = Map::new();
            patch.insert("version".to_string(), Value::from(next_version));
            if req.amount.is_some() {
                patch.insert(
                    "cash_value_counts_toward_net_worth".to_string(),
                    Value::from(true),
                );
            }
            tx.update("policy", &Value::from(req.policy_id), patch)
                .map_err(map_kit_err)?;

            if req.as_of == today {
                let settings = load_settings_in_txn(&tx)?;
                let obs = self.cached_observations_in_exclusive_tx(&tx)?;
                let scales = self.cached_currency_scales_in_txn(&tx)?;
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
                .get_by_pk("policy", &Value::from(req.policy_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("policy {} missing", req.policy_id)))?;
            let ctx = load_policy_context(&tx)?;
            let built = build_policy_row(&updated_row, &ctx, today)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(built)
        }

        /// Lists insurance policies with coverages, beneficiaries, and latest cash value.
        pub fn list_policies(
            &self,
            person_id: Option<i64>,
            include_entities: Option<bool>,
        ) -> Result<Vec<PolicyRow>, BookError> {
            let today = self.today()?;
            let db = self.db_ref()?;
            let tx = db.begin().map_err(map_kit_err)?;
            let settings = load_settings_in_txn(&tx)?;
            let eff_entities = include_entities.unwrap_or(settings.include_entities);
            let ctx = load_policy_context(&tx)?;

            let mut out = Vec::new();
            for raw in tx.all_rows("policy").map_err(map_kit_err)? {
                if row_bool(&raw, "business") && !eff_entities {
                    continue;
                }
                if let Some(pid) = person_id {
                    let id = row_req_i64(&raw, "policy", "id")?;
                    let has_owner = ctx
                        .owners_by_pol
                        .get(&id)
                        .is_some_and(|os| os.iter().any(|o| o.person_id == pid));
                    if !has_owner {
                        continue;
                    }
                }
                out.push(build_policy_row(&raw, &ctx, today)?);
            }
            out.sort_by_cached_key(|a| (a.carrier_name.to_lowercase(), a.policy_type.clone(), a.id));
            Ok(out)
        }

        /// Creates a vehicle record (`SPEC.md` section 12). Value defaults OFF for net worth.
        pub fn create_vehicle(&mut self, req: NewVehicle) -> Result<VehicleRow, BookError> {
            let nick = req.nickname.trim();
            if nick.is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            if let Some(y) = req.year {
                if !(1886..=2999).contains(&y) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
            }
            let today = self.today()?;
            let db = self.db_ref()?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;

            let owner = tx
                .get_by_pk("person", &Value::from(req.owner_person_id))
                .map_err(map_kit_err)?
                .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
            let owner_is_entity = row_str(&owner, "kind") == Some("entity");
            let owner_display = (
                row_str_or_empty(&owner, "preferred_name"),
                row_opt_str(&owner, "color"),
            );

            let secret_vin = clean_opt(req.vin.as_deref());
            let vin_last = clean_opt(req.vin_last.as_deref())
                .or_else(|| secret_vin.as_deref().and_then(derive_last4));
            let bucket = req.bucket.unwrap_or(Bucket::OtherAsset);
            let counts = req.counts_toward_net_worth.unwrap_or(false);
            let business = req.business.unwrap_or(owner_is_entity);

            let mut row = Map::new();
            row.insert("nickname".to_string(), Value::from(nick));
            row.insert("year".to_string(), req.year.map_or(Value::Null, Value::from));
            row.insert(
                "make".to_string(),
                clean_opt(req.make.as_deref()).map_or(Value::Null, Value::from),
            );
            row.insert(
                "model".to_string(),
                clean_opt(req.model.as_deref()).map_or(Value::Null, Value::from),
            );
            row.insert(
                "vin".to_string(),
                secret_vin.as_deref().map_or(Value::Null, Value::from),
            );
            row.insert(
                "vin_last".to_string(),
                vin_last.as_deref().map_or(Value::Null, Value::from),
            );
            row.insert(
                "plate".to_string(),
                clean_opt(req.plate.as_deref()).map_or(Value::Null, Value::from),
            );
            row.insert(
                "plate_region".to_string(),
                clean_opt(req.plate_region.as_deref()).map_or(Value::Null, Value::from),
            );
            row.insert(
                "owner_person_id".to_string(),
                Value::from(req.owner_person_id),
            );
            row.insert("bucket".to_string(), Value::from(bucket.as_str()));
            row.insert("counts_toward_net_worth".to_string(), Value::from(counts));
            row.insert("business".to_string(), Value::from(business));
            row.insert(
                "notes".to_string(),
                clean_opt(req.notes.as_deref()).map_or(Value::Null, Value::from),
            );
            row.insert("version".to_string(), Value::from(1));

            let inserted = tx.insert("vehicle", row).map_err(map_kit_err)?;
            let built =
                build_single_vehicle_row_in_txn(&tx, &inserted, owner_display, true, today)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(built)
        }

        /// Updates a vehicle record, enforcing optimistic concurrency on `version`.
        pub fn update_vehicle(&mut self, req: UpdateVehicle) -> Result<VehicleRow, BookError> {
            let nick = req.nickname.trim();
            if nick.is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            if let Some(y) = req.year {
                if !(1886..=2999).contains(&y) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
            }
            let today = self.today()?;
            let db = self.db_ref()?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;

            let existing = tx
                .get_by_pk("vehicle", &Value::from(req.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("vehicle {} not found", req.id)))?;
            let current_version = row_i64(&existing, "version").unwrap_or(1);
            if current_version != req.expected_version {
                return Err(BookError::Conflict);
            }
            let next_version = next_version(current_version)?;

            let owner = tx
                .get_by_pk("person", &Value::from(req.owner_person_id))
                .map_err(map_kit_err)?
                .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
            let owner_display = (
                row_str_or_empty(&owner, "preferred_name"),
                row_opt_str(&owner, "color"),
            );

            let new_vin = clean_opt(req.vin.as_deref());
            let mut patch = Map::new();
            patch.insert("nickname".to_string(), Value::from(nick));
            patch.insert("year".to_string(), req.year.map_or(Value::Null, Value::from));
            patch.insert(
                "make".to_string(),
                clean_opt(req.make.as_deref()).map_or(Value::Null, Value::from),
            );
            patch.insert(
                "model".to_string(),
                clean_opt(req.model.as_deref()).map_or(Value::Null, Value::from),
            );
            if req.clear_vin {
                patch.insert("vin".to_string(), Value::Null);
                patch.insert("vin_last".to_string(), Value::Null);
            } else if let Some(ref sec) = new_vin {
                patch.insert("vin".to_string(), Value::from(sec.as_str()));
                let vl = clean_opt(req.vin_last.as_deref()).or_else(|| derive_last4(sec));
                patch.insert("vin_last".to_string(), vl.as_deref().map_or(Value::Null, Value::from));
            } else if let Some(vl) = clean_opt(req.vin_last.as_deref()) {
                patch.insert("vin_last".to_string(), Value::from(vl));
            }
            patch.insert(
                "plate".to_string(),
                clean_opt(req.plate.as_deref()).map_or(Value::Null, Value::from),
            );
            patch.insert(
                "plate_region".to_string(),
                clean_opt(req.plate_region.as_deref()).map_or(Value::Null, Value::from),
            );
            patch.insert(
                "owner_person_id".to_string(),
                Value::from(req.owner_person_id),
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
            tx.update("vehicle", &Value::from(req.id), patch)
                .map_err(map_kit_err)?;

            self.refresh_today_snapshot_if_present_in_txn(&mut tx, today)?;
            let updated_row = tx
                .get_by_pk("vehicle", &Value::from(req.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("vehicle {} missing", req.id)))?;
            let built =
                build_single_vehicle_row_in_txn(&tx, &updated_row, owner_display, false, today)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(built)
        }

        /// Deletes a vehicle and its child rows/links atomically.
        pub fn delete_vehicle(&mut self, vehicle_id: i64) -> Result<(), BookError> {
            let today = self.today()?;
            let db = self.db_ref()?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("vehicle", &Value::from(vehicle_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("vehicle {vehicle_id} not found")));
            }
            // Clear optional vehicle_id on policy_coverage rows before deleting vehicle.
            for cov in tx.all_rows("policy_coverage").map_err(map_kit_err)? {
                if row_i64(&cov, "vehicle_id") == Some(vehicle_id) {
                    if let Some(cid) = row_i64(&cov, "id") {
                        let mut p = Map::new();
                        p.insert("vehicle_id".to_string(), Value::Null);
                        tx.update("policy_coverage", &Value::from(cid), p)
                            .map_err(map_kit_err)?;
                    }
                }
            }
            for child in [
                "vehicle_odometer",
                "vehicle_value_observation",
                "vehicle_warranty",
                "policy_vehicle_link",
            ] {
                let ids: Vec<i64> = tx
                    .all_rows(child)
                    .map_err(map_kit_err)?
                    .into_iter()
                    .filter(|r| row_i64(r, "vehicle_id") == Some(vehicle_id))
                    .filter_map(|r| row_i64(&r, "id"))
                    .collect();
                for cid in ids {
                    tx.delete(child, &Value::from(cid)).map_err(map_kit_err)?;
                }
            }
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "vehicle", vehicle_id)?;
            tx.delete("vehicle", &Value::from(vehicle_id))
                .map_err(map_kit_err)?;
            self.refresh_today_snapshot_if_present_in_txn(&mut tx, today)?;
            tx.commit().map_err(map_kit_err)
        }

        /// Appends an odometer reading to a vehicle (`SPEC.md` section 12).
        pub fn add_vehicle_odometer(
            &mut self,
            req: VehicleOdometerInput,
        ) -> Result<VehicleOdometerRecord, BookError> {
            if req.miles < 0 {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let db = self.db_ref()?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("vehicle", &Value::from(req.vehicle_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("vehicle {} not found", req.vehicle_id)));
            }
            let rec_at = next_recorded_at_for(&tx, "vehicle_odometer")?;
            let mut row = Map::new();
            row.insert("vehicle_id".to_string(), Value::from(req.vehicle_id));
            row.insert("miles".to_string(), Value::from(req.miles));
            row.insert("as_of".to_string(), Value::from(req.as_of.to_string()));
            row.insert("recorded_at".to_string(), Value::from(rec_at));
            let ins = tx.insert("vehicle_odometer", row).map_err(map_kit_err)?;
            let id = row_req_i64(&ins, "vehicle_odometer", "id")?;
            tx.commit().map_err(map_kit_err)?;
            Ok(VehicleOdometerRecord {
                id,
                vehicle_id: req.vehicle_id,
                miles: req.miles,
                as_of: req.as_of,
                recorded_at: rec_at,
            })
        }

        /// Appends a vehicle value observation without auto-enabling `counts_toward_net_worth`
        /// (`SPEC.md` section 12: vehicle value defaults OFF).
        pub fn save_vehicle_value(
            &mut self,
            req: VehicleValueEdit,
        ) -> Result<VehicleRow, BookError> {
            validate_opt_nonneg(req.amount)?;
            let today = self.today()?;
            let db = self.db_ref()?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;

            let existing = tx
                .get_by_pk("vehicle", &Value::from(req.vehicle_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("vehicle {} not found", req.vehicle_id)))?;
            let current_version = row_i64(&existing, "version").unwrap_or(1);
            if current_version != req.expected_version {
                return Err(BookError::Conflict);
            }
            let next_version = next_version(current_version)?;
            let counts = row_bool(&existing, "counts_toward_net_worth");

            let rec_at = next_recorded_at_for(&tx, "vehicle_value_observation")?;
            let mut obs = Map::new();
            obs.insert("vehicle_id".to_string(), Value::from(req.vehicle_id));
            obs.insert("amount".to_string(), req.amount.map_or(Value::Null, Value::from));
            obs.insert("as_of".to_string(), Value::from(req.as_of.to_string()));
            obs.insert("recorded_at".to_string(), Value::from(rec_at));
            obs.insert("source".to_string(), Value::from("manual"));
            tx.insert("vehicle_value_observation", obs)
                .map_err(map_kit_err)?;

            let mut patch = Map::new();
            patch.insert("version".to_string(), Value::from(next_version));
            tx.update("vehicle", &Value::from(req.vehicle_id), patch)
                .map_err(map_kit_err)?;

            if counts && req.as_of == today {
                let settings = load_settings_in_txn(&tx)?;
                let obs = self.cached_observations_in_exclusive_tx(&tx)?;
                let scales = self.cached_currency_scales_in_txn(&tx)?;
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

            let updated = tx
                .get_by_pk("vehicle", &Value::from(req.vehicle_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("vehicle {} missing", req.vehicle_id)))?;
            let owner_person_id = row_i64(&updated, "owner_person_id").unwrap_or(0);
            let owner_display = tx
                .get_by_pk("person", &Value::from(owner_person_id))
                .map_err(map_kit_err)?
                .map(|p| (row_str_or_empty(&p, "preferred_name"), row_opt_str(&p, "color")))
                .unwrap_or_else(|| (String::new(), None));
            let built =
                build_single_vehicle_row_in_txn(&tx, &updated, owner_display, false, today)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(built)
        }

        /// Replaces a vehicle's warranties and returns each row with computed `remaining_miles`.
        pub fn set_vehicle_warranties(
            &mut self,
            vehicle_id: i64,
            warranties: Vec<VehicleWarrantyInput>,
        ) -> Result<Vec<VehicleWarrantyRecord>, BookError> {
            for w in &warranties {
                if w.name.trim().is_empty() {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                validate_opt_nonneg(w.mileage_cap)?;
            }
            let today = self.today()?;
            let db = self.db_ref()?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("vehicle", &Value::from(vehicle_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("vehicle {vehicle_id} not found")));
            }

            let old_ids: Vec<i64> = tx
                .all_rows("vehicle_warranty")
                .map_err(map_kit_err)?
                .into_iter()
                .filter(|r| row_i64(r, "vehicle_id") == Some(vehicle_id))
                .filter_map(|r| row_i64(&r, "id"))
                .collect();
            for oid in old_ids {
                tx.delete("vehicle_warranty", &Value::from(oid))
                    .map_err(map_kit_err)?;
            }

            let cur_miles = load_latest_vehicle_odometer_for(&tx, vehicle_id, today)?
                .map(|(m, _)| m);
            let mut out = Vec::with_capacity(warranties.len());
            for w in warranties {
                let name = w.name.trim().to_string();
                let notes = clean_opt(w.notes.as_deref());
                let mut row = Map::new();
                row.insert("vehicle_id".to_string(), Value::from(vehicle_id));
                row.insert("name".to_string(), Value::from(name.as_str()));
                row.insert(
                    "end_date".to_string(),
                    w.end_date.map_or(Value::Null, |d| Value::from(d.to_string())),
                );
                row.insert(
                    "mileage_cap".to_string(),
                    w.mileage_cap.map_or(Value::Null, Value::from),
                );
                row.insert(
                    "notes".to_string(),
                    notes.as_deref().map_or(Value::Null, Value::from),
                );
                let ins = tx.insert("vehicle_warranty", row).map_err(map_kit_err)?;
                let id = row_req_i64(&ins, "vehicle_warranty", "id")?;
                out.push(VehicleWarrantyRecord {
                    id,
                    vehicle_id,
                    name,
                    end_date: w.end_date,
                    mileage_cap: w.mileage_cap,
                    remaining_miles: warranty_remaining_miles(w.mileage_cap, cur_miles),
                    notes,
                });
            }
            out.sort_by_cached_key(|a| (a.name.to_lowercase(), a.id));
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Lists vehicles with latest odometer, latest value, linked policy IDs, and warranties.
        pub fn list_vehicles(
            &self,
            person_id: Option<i64>,
            include_entities: Option<bool>,
        ) -> Result<Vec<VehicleRow>, BookError> {
            let today = self.today()?;
            let db = self.db_ref()?;
            let tx = db.begin().map_err(map_kit_err)?;
            let settings = load_settings_in_txn(&tx)?;
            let eff_entities = include_entities.unwrap_or(settings.include_entities);
            let ctx = load_vehicle_context(&tx, today)?;

            let mut out = Vec::new();
            for raw in tx.all_rows("vehicle").map_err(map_kit_err)? {
                if row_bool(&raw, "business") && !eff_entities {
                    continue;
                }
                if let Some(pid) = person_id {
                    if row_i64(&raw, "owner_person_id").unwrap_or(0) != pid {
                        continue;
                    }
                }
                out.push(build_vehicle_row(&raw, &ctx, today)?);
            }
            out.sort_by_cached_key(|a| (a.nickname.to_lowercase(), a.id));
            Ok(out)
        }

        /// Lists historical cash-value observations for `policy_id`, newest first.
        pub fn list_policy_cash_values(
            &self,
            policy_id: i64,
            limit: Option<usize>,
        ) -> Result<Vec<super::PolicyCashValueRecord>, BookError> {
            let db = self.db_ref()?;
            let tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("policy", &Value::from(policy_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("policy {policy_id} not found")));
            }
            if limit == Some(0) {
                return Ok(Vec::new());
            }
            let mut out = Vec::new();
            for row in tx
                .all_rows("policy_cash_value_observation")
                .map_err(map_kit_err)?
            {
                if row_i64(&row, "policy_id") != Some(policy_id) {
                    continue;
                }
                let Some(as_of) = parse_row_date(&row, "as_of")? else {
                    continue;
                };
                out.push(super::PolicyCashValueRecord {
                    id: row_i64(&row, "id").unwrap_or(0),
                    policy_id,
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

        /// Lists historical odometer readings for `vehicle_id`, newest first.
        pub fn list_vehicle_odometers(
            &self,
            vehicle_id: i64,
            limit: Option<usize>,
        ) -> Result<Vec<VehicleOdometerRecord>, BookError> {
            let db = self.db_ref()?;
            let tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("vehicle", &Value::from(vehicle_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("vehicle {vehicle_id} not found")));
            }
            if limit == Some(0) {
                return Ok(Vec::new());
            }
            let mut out = Vec::new();
            for row in tx.all_rows("vehicle_odometer").map_err(map_kit_err)? {
                if row_i64(&row, "vehicle_id") != Some(vehicle_id) {
                    continue;
                }
                let Some(as_of) = parse_row_date(&row, "as_of")? else {
                    continue;
                };
                let Some(miles) = row_i64(&row, "miles") else {
                    continue;
                };
                out.push(VehicleOdometerRecord {
                    id: row_i64(&row, "id").unwrap_or(0),
                    vehicle_id,
                    miles,
                    as_of,
                    recorded_at: row_i64(&row, "recorded_at").unwrap_or(0),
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

        /// Lists historical valuation observations for `vehicle_id`, newest first.
        pub fn list_vehicle_values(
            &self,
            vehicle_id: i64,
            limit: Option<usize>,
        ) -> Result<Vec<super::VehicleValueRecord>, BookError> {
            let db = self.db_ref()?;
            let tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("vehicle", &Value::from(vehicle_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("vehicle {vehicle_id} not found")));
            }
            if limit == Some(0) {
                return Ok(Vec::new());
            }
            let mut out = Vec::new();
            for row in tx
                .all_rows("vehicle_value_observation")
                .map_err(map_kit_err)?
            {
                if row_i64(&row, "vehicle_id") != Some(vehicle_id) {
                    continue;
                }
                let Some(as_of) = parse_row_date(&row, "as_of")? else {
                    continue;
                };
                out.push(super::VehicleValueRecord {
                    id: row_i64(&row, "id").unwrap_or(0),
                    vehicle_id,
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
    }
}
