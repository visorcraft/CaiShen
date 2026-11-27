use caishen_core::{
    Bucket, Date, NewPolicy, NewVehicle, PolicyBeneficiaryInput, PolicyBeneficiaryRecord,
    PolicyCashValueEdit, PolicyCoverageInput, PolicyCoverageRecord, PolicyRow, UpdatePolicy,
    UpdateVehicle, VehicleOdometerInput, VehicleOdometerRecord, VehicleRow, VehicleValueEdit,
    VehicleWarrantyInput, VehicleWarrantyRecord,
};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::commands::{
    map_book_error, parse_optional_date, parse_optional_minor_str, run_blocking, DesktopService,
    IpcError, SnapshotDto,
};

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PolicyVehicleFilterDto {
    #[serde(default)]
    pub person_id: Option<i64>,
    #[serde(default)]
    pub include_entities: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PolicyCoverageInputDto {
    pub name: String,
    #[serde(default)]
    pub limit_amount_minor: Option<String>,
    #[serde(default)]
    pub deductible_amount_minor: Option<String>,
    #[serde(default)]
    pub premium_allocation_minor: Option<String>,
    #[serde(default)]
    pub vehicle_id: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PolicyCoverageDto {
    pub id: i64,
    pub policy_id: i64,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit_amount_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deductible_amount_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub premium_allocation_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vehicle_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vehicle_nickname: Option<String>,
}

impl From<PolicyCoverageRecord> for PolicyCoverageDto {
    fn from(c: PolicyCoverageRecord) -> Self {
        Self {
            id: c.id,
            policy_id: c.policy_id,
            name: c.name,
            limit_amount_minor: c.limit_amount.map(|v| v.to_string()),
            deductible_amount_minor: c.deductible_amount.map(|v| v.to_string()),
            premium_allocation_minor: c.premium_allocation.map(|v| v.to_string()),
            vehicle_id: c.vehicle_id,
            vehicle_nickname: c.vehicle_nickname,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PolicyBeneficiaryInputDto {
    pub person_id: i64,
    #[serde(default)]
    pub percent_bps: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PolicyBeneficiaryDto {
    pub id: i64,
    pub policy_id: i64,
    pub person_id: i64,
    pub person_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub percent_bps: Option<i64>,
}

impl From<PolicyBeneficiaryRecord> for PolicyBeneficiaryDto {
    fn from(b: PolicyBeneficiaryRecord) -> Self {
        Self {
            id: b.id,
            policy_id: b.policy_id,
            person_id: b.person_id,
            person_name: b.person_name,
            percent_bps: b.percent_bps,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PolicyRowDto {
    pub id: i64,
    pub policy_type: String,
    pub carrier_name: String,
    pub has_policy_number: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last4: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub term_start: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub term_end: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub renewal_date: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub premium_amount_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub premium_cadence: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_premium_on: Option<String>,
    pub autopay: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pay_from_account_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pay_from_account_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_email: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_phone: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_company: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub login_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub login_username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub login_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub linked_property_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub linked_property_nickname: Option<String>,
    pub linked_vehicle_ids: Vec<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub death_benefit_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cash_value_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cash_value_as_of: Option<String>,
    pub cash_value_bucket: String,
    pub cash_value_counts_toward_net_worth: bool,
    pub no_autopay_warning: bool,
    pub business: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub version: i64,
    pub owner_ids: Vec<i64>,
    pub owner_names: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub primary_owner_color: Option<String>,
    pub is_joint: bool,
    pub coverages: Vec<PolicyCoverageDto>,
    pub beneficiaries: Vec<PolicyBeneficiaryDto>,
}

impl From<PolicyRow> for PolicyRowDto {
    fn from(r: PolicyRow) -> Self {
        let owner_names = r.owners.iter().map(|o| o.preferred_name.clone()).collect();
        let primary_owner_color = r.owners.first().and_then(|o| o.color.clone());
        Self {
            id: r.id,
            policy_type: r.policy_type,
            carrier_name: r.carrier_name,
            has_policy_number: r.has_policy_number,
            last4: r.last4,
            term_start: r.term_start.map(|d| d.to_string()),
            term_end: r.term_end.map(|d| d.to_string()),
            renewal_date: r.renewal_date.map(|d| d.to_string()),
            premium_amount_minor: r.premium_amount.map(|v| v.to_string()),
            premium_cadence: r.premium_cadence,
            next_premium_on: r.next_premium_on.map(|d| d.to_string()),
            autopay: r.autopay,
            pay_from_account_id: r.pay_from_account_id,
            pay_from_account_name: r.pay_from_account_name,
            agent_name: r.agent_name,
            agent_email: r.agent_email,
            agent_phone: r.agent_phone,
            agent_company: r.agent_company,
            login_id: r.login_id,
            login_username: r.login_username,
            login_url: r.login_url,
            linked_property_id: r.linked_property_id,
            linked_property_nickname: r.linked_property_nickname,
            linked_vehicle_ids: r.linked_vehicle_ids,
            death_benefit_minor: r.death_benefit.map(|v| v.to_string()),
            cash_value_minor: r.cash_value_minor.map(|v| v.to_string()),
            cash_value_as_of: r.cash_value_as_of.map(|d| d.to_string()),
            cash_value_bucket: r.cash_value_bucket.as_str().to_string(),
            cash_value_counts_toward_net_worth: r.cash_value_counts_toward_net_worth,
            no_autopay_warning: r.no_autopay_warning,
            business: r.business,
            notes: r.notes,
            version: r.version,
            owner_ids: r.owner_ids,
            owner_names,
            primary_owner_color,
            is_joint: r.is_joint,
            coverages: r.coverages.into_iter().map(PolicyCoverageDto::from).collect(),
            beneficiaries: r
                .beneficiaries
                .into_iter()
                .map(PolicyBeneficiaryDto::from)
                .collect(),
        }
    }
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreatePolicyReq {
    pub policy_type: String,
    pub carrier_name: String,
    #[serde(default)]
    pub policy_number: Option<String>,
    #[serde(default)]
    pub last4: Option<String>,
    pub primary_owner_id: i64,
    #[serde(default)]
    pub additional_owner_ids: Vec<i64>,
    #[serde(default)]
    pub term_start: Option<String>,
    #[serde(default)]
    pub term_end: Option<String>,
    #[serde(default)]
    pub renewal_date: Option<String>,
    #[serde(default)]
    pub premium_amount_minor: Option<String>,
    #[serde(default)]
    pub premium_cadence: Option<String>,
    #[serde(default)]
    pub next_premium_on: Option<String>,
    #[serde(default)]
    pub autopay: bool,
    #[serde(default)]
    pub pay_from_account_id: Option<i64>,
    #[serde(default)]
    pub agent_name: Option<String>,
    #[serde(default)]
    pub agent_email: Option<String>,
    #[serde(default)]
    pub agent_phone: Option<String>,
    #[serde(default)]
    pub agent_company: Option<String>,
    #[serde(default)]
    pub login_url: Option<String>,
    #[serde(default)]
    pub login_username: Option<String>,
    #[serde(default)]
    pub linked_property_id: Option<i64>,
    #[serde(default)]
    pub linked_vehicle_ids: Vec<i64>,
    #[serde(default)]
    pub death_benefit_minor: Option<String>,
    #[serde(default)]
    pub cash_value_bucket: Option<String>,
    #[serde(default)]
    pub cash_value_counts_toward_net_worth: Option<bool>,
    #[serde(default)]
    pub no_autopay_warning: bool,
    #[serde(default)]
    pub business: Option<bool>,
    #[serde(default)]
    pub notes: Option<String>,
}

impl std::fmt::Debug for CreatePolicyReq {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CreatePolicyReq")
            .field("policy_type", &self.policy_type)
            .field("carrier_name", &self.carrier_name)
            .field(
                "policy_number",
                &self.policy_number.as_ref().map(|_| "[REDACTED]"),
            )
            .field("last4", &self.last4)
            .finish_non_exhaustive()
    }
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdatePolicyReq {
    pub id: i64,
    pub expected_version: i64,
    pub policy_type: String,
    pub carrier_name: String,
    #[serde(default)]
    pub policy_number: Option<String>,
    #[serde(default)]
    pub clear_policy_number: bool,
    #[serde(default)]
    pub last4: Option<String>,
    pub primary_owner_id: i64,
    #[serde(default)]
    pub additional_owner_ids: Vec<i64>,
    #[serde(default)]
    pub term_start: Option<String>,
    #[serde(default)]
    pub term_end: Option<String>,
    #[serde(default)]
    pub renewal_date: Option<String>,
    #[serde(default)]
    pub premium_amount_minor: Option<String>,
    #[serde(default)]
    pub premium_cadence: Option<String>,
    #[serde(default)]
    pub next_premium_on: Option<String>,
    #[serde(default)]
    pub autopay: bool,
    #[serde(default)]
    pub pay_from_account_id: Option<i64>,
    #[serde(default)]
    pub agent_name: Option<String>,
    #[serde(default)]
    pub agent_email: Option<String>,
    #[serde(default)]
    pub agent_phone: Option<String>,
    #[serde(default)]
    pub agent_company: Option<String>,
    #[serde(default)]
    pub login_url: Option<String>,
    #[serde(default)]
    pub login_username: Option<String>,
    #[serde(default)]
    pub linked_property_id: Option<i64>,
    #[serde(default)]
    pub linked_vehicle_ids: Vec<i64>,
    #[serde(default)]
    pub death_benefit_minor: Option<String>,
    pub cash_value_bucket: String,
    pub cash_value_counts_toward_net_worth: bool,
    #[serde(default)]
    pub no_autopay_warning: bool,
    pub business: bool,
    #[serde(default)]
    pub notes: Option<String>,
}

impl std::fmt::Debug for UpdatePolicyReq {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("UpdatePolicyReq")
            .field("id", &self.id)
            .field("expected_version", &self.expected_version)
            .field("policy_type", &self.policy_type)
            .field(
                "policy_number",
                &self.policy_number.as_ref().map(|_| "[REDACTED]"),
            )
            .field("last4", &self.last4)
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetPolicyCoveragesReq {
    pub policy_id: i64,
    pub coverages: Vec<PolicyCoverageInputDto>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetPolicyBeneficiariesReq {
    pub policy_id: i64,
    pub beneficiaries: Vec<PolicyBeneficiaryInputDto>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SavePolicyCashValueReq {
    pub policy_id: i64,
    pub expected_version: i64,
    #[serde(default)]
    pub amount_minor: Option<String>,
    pub as_of: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SavePolicyCashValueResponseDto {
    pub row: PolicyRowDto,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snapshot: Option<SnapshotDto>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VehicleWarrantyInputDto {
    pub name: String,
    #[serde(default)]
    pub end_date: Option<String>,
    #[serde(default)]
    pub mileage_cap: Option<i64>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VehicleWarrantyDto {
    pub id: i64,
    pub vehicle_id: i64,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub end_date: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mileage_cap: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remaining_miles: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
}

impl From<VehicleWarrantyRecord> for VehicleWarrantyDto {
    fn from(w: VehicleWarrantyRecord) -> Self {
        Self {
            id: w.id,
            vehicle_id: w.vehicle_id,
            name: w.name,
            end_date: w.end_date.map(|d| d.to_string()),
            mileage_cap: w.mileage_cap,
            remaining_miles: w.remaining_miles,
            notes: w.notes,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VehicleOdometerDto {
    pub id: i64,
    pub vehicle_id: i64,
    pub miles: i64,
    pub as_of: String,
    pub recorded_at: i64,
}

impl From<VehicleOdometerRecord> for VehicleOdometerDto {
    fn from(o: VehicleOdometerRecord) -> Self {
        Self {
            id: o.id,
            vehicle_id: o.vehicle_id,
            miles: o.miles,
            as_of: o.as_of.to_string(),
            recorded_at: o.recorded_at,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VehicleRowDto {
    pub id: i64,
    pub nickname: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub year: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub make: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    pub has_vin: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vin_last: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plate: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plate_region: Option<String>,
    pub owner_person_id: i64,
    pub owner_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub owner_color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_odometer_miles: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_odometer_as_of: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value_as_of: Option<String>,
    pub bucket: String,
    pub counts_toward_net_worth: bool,
    pub business: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub version: i64,
    pub linked_policy_ids: Vec<i64>,
    pub warranties: Vec<VehicleWarrantyDto>,
}

impl From<VehicleRow> for VehicleRowDto {
    fn from(v: VehicleRow) -> Self {
        Self {
            id: v.id,
            nickname: v.nickname,
            year: v.year,
            make: v.make,
            model: v.model,
            has_vin: v.has_vin,
            vin_last: v.vin_last,
            plate: v.plate,
            plate_region: v.plate_region,
            owner_person_id: v.owner_person_id,
            owner_name: v.owner_name,
            owner_color: v.owner_color,
            current_odometer_miles: v.current_odometer_miles,
            current_odometer_as_of: v.current_odometer_as_of.map(|d| d.to_string()),
            value_minor: v.value_minor.map(|m| m.to_string()),
            value_as_of: v.value_as_of.map(|d| d.to_string()),
            bucket: v.bucket.as_str().to_string(),
            counts_toward_net_worth: v.counts_toward_net_worth,
            business: v.business,
            notes: v.notes,
            version: v.version,
            linked_policy_ids: v.linked_policy_ids,
            warranties: v.warranties.into_iter().map(VehicleWarrantyDto::from).collect(),
        }
    }
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateVehicleReq {
    pub nickname: String,
    #[serde(default)]
    pub year: Option<i64>,
    #[serde(default)]
    pub make: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub vin: Option<String>,
    #[serde(default)]
    pub vin_last: Option<String>,
    #[serde(default)]
    pub plate: Option<String>,
    #[serde(default)]
    pub plate_region: Option<String>,
    pub owner_person_id: i64,
    #[serde(default)]
    pub bucket: Option<String>,
    #[serde(default)]
    pub counts_toward_net_worth: Option<bool>,
    #[serde(default)]
    pub business: Option<bool>,
    #[serde(default)]
    pub notes: Option<String>,
}

impl std::fmt::Debug for CreateVehicleReq {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CreateVehicleReq")
            .field("nickname", &self.nickname)
            .field("vin", &self.vin.as_ref().map(|_| "[REDACTED]"))
            .field("vin_last", &self.vin_last)
            .finish_non_exhaustive()
    }
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateVehicleReq {
    pub id: i64,
    pub expected_version: i64,
    pub nickname: String,
    #[serde(default)]
    pub year: Option<i64>,
    #[serde(default)]
    pub make: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub vin: Option<String>,
    #[serde(default)]
    pub clear_vin: bool,
    #[serde(default)]
    pub vin_last: Option<String>,
    #[serde(default)]
    pub plate: Option<String>,
    #[serde(default)]
    pub plate_region: Option<String>,
    pub owner_person_id: i64,
    pub bucket: String,
    pub counts_toward_net_worth: bool,
    pub business: bool,
    #[serde(default)]
    pub notes: Option<String>,
}

impl std::fmt::Debug for UpdateVehicleReq {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("UpdateVehicleReq")
            .field("id", &self.id)
            .field("expected_version", &self.expected_version)
            .field("nickname", &self.nickname)
            .field("vin", &self.vin.as_ref().map(|_| "[REDACTED]"))
            .field("vin_last", &self.vin_last)
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AddVehicleOdometerReq {
    pub vehicle_id: i64,
    pub miles: i64,
    pub as_of: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SaveVehicleValueReq {
    pub vehicle_id: i64,
    pub expected_version: i64,
    #[serde(default)]
    pub amount_minor: Option<String>,
    pub as_of: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SaveVehicleValueResponseDto {
    pub row: VehicleRowDto,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snapshot: Option<SnapshotDto>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetVehicleWarrantiesReq {
    pub vehicle_id: i64,
    pub warranties: Vec<VehicleWarrantyInputDto>,
}

impl DesktopService {
    pub fn list_policies(
        &self,
        filter: Option<PolicyVehicleFilterDto>,
    ) -> Result<Vec<PolicyRowDto>, IpcError> {
        if let Some(res) = self.try_hosted("list_policies", serde_json::json!({ "filter": &filter })) {
            return res;
        }
        let f = filter.unwrap_or_default();
        let guard = self.state().read().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let rows = book
            .list_policies(f.person_id, f.include_entities)
            .map_err(map_book_error)?;
        Ok(rows.into_iter().map(PolicyRowDto::from).collect())
    }

    pub fn create_policy(&self, req: CreatePolicyReq) -> Result<PolicyRowDto, IpcError> {
        if let Some(res) = self.try_hosted("create_policy", serde_json::json!({ "req": &req })) {
            return res;
        }
        let cash_value_bucket = match req.cash_value_bucket.as_deref() {
            None | Some("") => None,
            Some(s) => Some(
                Bucket::from_str_name(s).ok_or_else(|| IpcError::new("invalid_constraint"))?,
            ),
        };
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let created = book
            .create_policy(NewPolicy {
                policy_type: req.policy_type,
                carrier_name: req.carrier_name,
                policy_number: req.policy_number,
                last4: req.last4,
                primary_owner_id: req.primary_owner_id,
                additional_owner_ids: req.additional_owner_ids,
                term_start: parse_optional_date(req.term_start.as_deref())?,
                term_end: parse_optional_date(req.term_end.as_deref())?,
                renewal_date: parse_optional_date(req.renewal_date.as_deref())?,
                premium_amount: parse_optional_minor_str(req.premium_amount_minor.as_deref())?,
                premium_cadence: req.premium_cadence,
                next_premium_on: parse_optional_date(req.next_premium_on.as_deref())?,
                autopay: req.autopay,
                pay_from_account_id: req.pay_from_account_id,
                agent_name: req.agent_name,
                agent_email: req.agent_email,
                agent_phone: req.agent_phone,
                agent_company: req.agent_company,
                login_url: req.login_url,
                login_username: req.login_username,
                linked_property_id: req.linked_property_id,
                linked_vehicle_ids: req.linked_vehicle_ids,
                death_benefit: parse_optional_minor_str(req.death_benefit_minor.as_deref())?,
                cash_value_bucket,
                cash_value_counts_toward_net_worth: req.cash_value_counts_toward_net_worth,
                no_autopay_warning: req.no_autopay_warning,
                business: req.business,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(PolicyRowDto::from(created))
    }

    pub fn update_policy(&self, req: UpdatePolicyReq) -> Result<PolicyRowDto, IpcError> {
        if let Some(res) = self.try_hosted("update_policy", serde_json::json!({ "req": &req })) {
            return res;
        }
        let cash_value_bucket = Bucket::from_str_name(&req.cash_value_bucket)
            .ok_or_else(|| IpcError::new("invalid_constraint"))?;
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let updated = book
            .update_policy(UpdatePolicy {
                id: req.id,
                expected_version: req.expected_version,
                policy_type: req.policy_type,
                carrier_name: req.carrier_name,
                policy_number: req.policy_number,
                clear_policy_number: req.clear_policy_number,
                last4: req.last4,
                primary_owner_id: req.primary_owner_id,
                additional_owner_ids: req.additional_owner_ids,
                term_start: parse_optional_date(req.term_start.as_deref())?,
                term_end: parse_optional_date(req.term_end.as_deref())?,
                renewal_date: parse_optional_date(req.renewal_date.as_deref())?,
                premium_amount: parse_optional_minor_str(req.premium_amount_minor.as_deref())?,
                premium_cadence: req.premium_cadence,
                next_premium_on: parse_optional_date(req.next_premium_on.as_deref())?,
                autopay: req.autopay,
                pay_from_account_id: req.pay_from_account_id,
                agent_name: req.agent_name,
                agent_email: req.agent_email,
                agent_phone: req.agent_phone,
                agent_company: req.agent_company,
                login_url: req.login_url,
                login_username: req.login_username,
                linked_property_id: req.linked_property_id,
                linked_vehicle_ids: req.linked_vehicle_ids,
                death_benefit: parse_optional_minor_str(req.death_benefit_minor.as_deref())?,
                cash_value_bucket,
                cash_value_counts_toward_net_worth: req.cash_value_counts_toward_net_worth,
                no_autopay_warning: req.no_autopay_warning,
                business: req.business,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(PolicyRowDto::from(updated))
    }

    pub fn delete_policy(&self, policy_id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted("delete_policy", serde_json::json!({ "policy_id": &policy_id })) {
            return res;
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        book.delete_policy(policy_id).map_err(map_book_error)
    }

    pub fn set_policy_coverages(
        &self,
        req: SetPolicyCoveragesReq,
    ) -> Result<Vec<PolicyCoverageDto>, IpcError> {
        if let Some(res) = self.try_hosted("set_policy_coverages", serde_json::json!({ "req": &req })) {
            return res;
        }
        let mut inputs = Vec::with_capacity(req.coverages.len());
        for c in req.coverages {
            inputs.push(PolicyCoverageInput {
                name: c.name,
                limit_amount: parse_optional_minor_str(c.limit_amount_minor.as_deref())?,
                deductible_amount: parse_optional_minor_str(c.deductible_amount_minor.as_deref())?,
                premium_allocation: parse_optional_minor_str(
                    c.premium_allocation_minor.as_deref(),
                )?,
                vehicle_id: c.vehicle_id,
            });
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .set_policy_coverages(req.policy_id, inputs)
            .map_err(map_book_error)?;
        Ok(saved.into_iter().map(PolicyCoverageDto::from).collect())
    }

    pub fn set_policy_beneficiaries(
        &self,
        req: SetPolicyBeneficiariesReq,
    ) -> Result<Vec<PolicyBeneficiaryDto>, IpcError> {
        if let Some(res) = self.try_hosted("set_policy_beneficiaries", serde_json::json!({ "req": &req })) {
            return res;
        }
        let inputs = req
            .beneficiaries
            .into_iter()
            .map(|b| PolicyBeneficiaryInput {
                person_id: b.person_id,
                percent_bps: b.percent_bps,
            })
            .collect();
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .set_policy_beneficiaries(req.policy_id, inputs)
            .map_err(map_book_error)?;
        Ok(saved.into_iter().map(PolicyBeneficiaryDto::from).collect())
    }

    pub fn save_policy_cash_value(
        &self,
        req: SavePolicyCashValueReq,
    ) -> Result<SavePolicyCashValueResponseDto, IpcError> {
        if let Some(res) = self.try_hosted("save_policy_cash_value", serde_json::json!({ "req": &req })) {
            return res;
        }
        let amount = parse_optional_minor_str(req.amount_minor.as_deref())?;
        let as_of =
            Date::parse_iso(&req.as_of).ok_or_else(|| IpcError::new("invalid_constraint"))?;
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let today = book.today().map_err(map_book_error)?;
        let row = book
            .save_policy_cash_value(PolicyCashValueEdit {
                policy_id: req.policy_id,
                expected_version: req.expected_version,
                amount,
                as_of,
            })
            .map_err(map_book_error)?;
        let snapshot = book
            .snapshot_on(today)
            .map_err(map_book_error)?
            .map(SnapshotDto::from);
        Ok(SavePolicyCashValueResponseDto {
            row: PolicyRowDto::from(row),
            snapshot,
        })
    }

    pub fn list_vehicles(
        &self,
        filter: Option<PolicyVehicleFilterDto>,
    ) -> Result<Vec<VehicleRowDto>, IpcError> {
        if let Some(res) = self.try_hosted("list_vehicles", serde_json::json!({ "filter": &filter })) {
            return res;
        }
        let f = filter.unwrap_or_default();
        let guard = self.state().read().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let rows = book
            .list_vehicles(f.person_id, f.include_entities)
            .map_err(map_book_error)?;
        Ok(rows.into_iter().map(VehicleRowDto::from).collect())
    }

    pub fn create_vehicle(&self, req: CreateVehicleReq) -> Result<VehicleRowDto, IpcError> {
        if let Some(res) = self.try_hosted("create_vehicle", serde_json::json!({ "req": &req })) {
            return res;
        }
        let bucket = match req.bucket.as_deref() {
            None | Some("") => None,
            Some(s) => Some(
                Bucket::from_str_name(s).ok_or_else(|| IpcError::new("invalid_constraint"))?,
            ),
        };
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let created = book
            .create_vehicle(NewVehicle {
                nickname: req.nickname,
                year: req.year,
                make: req.make,
                model: req.model,
                vin: req.vin,
                vin_last: req.vin_last,
                plate: req.plate,
                plate_region: req.plate_region,
                owner_person_id: req.owner_person_id,
                bucket,
                counts_toward_net_worth: req.counts_toward_net_worth,
                business: req.business,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(VehicleRowDto::from(created))
    }

    pub fn update_vehicle(&self, req: UpdateVehicleReq) -> Result<VehicleRowDto, IpcError> {
        if let Some(res) = self.try_hosted("update_vehicle", serde_json::json!({ "req": &req })) {
            return res;
        }
        let bucket = Bucket::from_str_name(&req.bucket)
            .ok_or_else(|| IpcError::new("invalid_constraint"))?;
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let updated = book
            .update_vehicle(UpdateVehicle {
                id: req.id,
                expected_version: req.expected_version,
                nickname: req.nickname,
                year: req.year,
                make: req.make,
                model: req.model,
                vin: req.vin,
                clear_vin: req.clear_vin,
                vin_last: req.vin_last,
                plate: req.plate,
                plate_region: req.plate_region,
                owner_person_id: req.owner_person_id,
                bucket,
                counts_toward_net_worth: req.counts_toward_net_worth,
                business: req.business,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(VehicleRowDto::from(updated))
    }

    pub fn delete_vehicle(&self, vehicle_id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted("delete_vehicle", serde_json::json!({ "vehicle_id": &vehicle_id })) {
            return res;
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        book.delete_vehicle(vehicle_id).map_err(map_book_error)
    }

    pub fn add_vehicle_odometer(
        &self,
        req: AddVehicleOdometerReq,
    ) -> Result<VehicleOdometerDto, IpcError> {
        if let Some(res) = self.try_hosted("add_vehicle_odometer", serde_json::json!({ "req": &req })) {
            return res;
        }
        let as_of =
            Date::parse_iso(&req.as_of).ok_or_else(|| IpcError::new("invalid_constraint"))?;
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let rec = book
            .add_vehicle_odometer(VehicleOdometerInput {
                vehicle_id: req.vehicle_id,
                miles: req.miles,
                as_of,
            })
            .map_err(map_book_error)?;
        Ok(VehicleOdometerDto::from(rec))
    }

    pub fn save_vehicle_value(
        &self,
        req: SaveVehicleValueReq,
    ) -> Result<SaveVehicleValueResponseDto, IpcError> {
        if let Some(res) = self.try_hosted("save_vehicle_value", serde_json::json!({ "req": &req })) {
            return res;
        }
        let amount = parse_optional_minor_str(req.amount_minor.as_deref())?;
        let as_of =
            Date::parse_iso(&req.as_of).ok_or_else(|| IpcError::new("invalid_constraint"))?;
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let today = book.today().map_err(map_book_error)?;
        let row = book
            .save_vehicle_value(VehicleValueEdit {
                vehicle_id: req.vehicle_id,
                expected_version: req.expected_version,
                amount,
                as_of,
            })
            .map_err(map_book_error)?;
        let snapshot = book
            .snapshot_on(today)
            .map_err(map_book_error)?
            .map(SnapshotDto::from);
        Ok(SaveVehicleValueResponseDto {
            row: VehicleRowDto::from(row),
            snapshot,
        })
    }

    pub fn set_vehicle_warranties(
        &self,
        req: SetVehicleWarrantiesReq,
    ) -> Result<Vec<VehicleWarrantyDto>, IpcError> {
        if let Some(res) = self.try_hosted("set_vehicle_warranties", serde_json::json!({ "req": &req })) {
            return res;
        }
        let mut inputs = Vec::with_capacity(req.warranties.len());
        for w in req.warranties {
            inputs.push(VehicleWarrantyInput {
                name: w.name,
                end_date: parse_optional_date(w.end_date.as_deref())?,
                mileage_cap: w.mileage_cap,
                notes: w.notes,
            });
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .set_vehicle_warranties(req.vehicle_id, inputs)
            .map_err(map_book_error)?;
        Ok(saved.into_iter().map(VehicleWarrantyDto::from).collect())
    }
}

#[tauri::command(rename_all = "snake_case")]
pub async fn list_policies(
    state: State<'_, DesktopService>,
    filter: Option<PolicyVehicleFilterDto>,
) -> Result<Vec<PolicyRowDto>, IpcError> {
    run_blocking(state, move |svc| svc.list_policies(filter)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn create_policy(
    state: State<'_, DesktopService>,
    req: CreatePolicyReq,
) -> Result<PolicyRowDto, IpcError> {
    run_blocking(state, move |svc| svc.create_policy(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn update_policy(
    state: State<'_, DesktopService>,
    req: UpdatePolicyReq,
) -> Result<PolicyRowDto, IpcError> {
    run_blocking(state, move |svc| svc.update_policy(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn delete_policy(
    state: State<'_, DesktopService>,
    policy_id: i64,
) -> Result<(), IpcError> {
    run_blocking(state, move |svc| svc.delete_policy(policy_id)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn set_policy_coverages(
    state: State<'_, DesktopService>,
    req: SetPolicyCoveragesReq,
) -> Result<Vec<PolicyCoverageDto>, IpcError> {
    run_blocking(state, move |svc| svc.set_policy_coverages(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn set_policy_beneficiaries(
    state: State<'_, DesktopService>,
    req: SetPolicyBeneficiariesReq,
) -> Result<Vec<PolicyBeneficiaryDto>, IpcError> {
    run_blocking(state, move |svc| svc.set_policy_beneficiaries(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn save_policy_cash_value(
    state: State<'_, DesktopService>,
    req: SavePolicyCashValueReq,
) -> Result<SavePolicyCashValueResponseDto, IpcError> {
    run_blocking(state, move |svc| svc.save_policy_cash_value(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn list_vehicles(
    state: State<'_, DesktopService>,
    filter: Option<PolicyVehicleFilterDto>,
) -> Result<Vec<VehicleRowDto>, IpcError> {
    run_blocking(state, move |svc| svc.list_vehicles(filter)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn create_vehicle(
    state: State<'_, DesktopService>,
    req: CreateVehicleReq,
) -> Result<VehicleRowDto, IpcError> {
    run_blocking(state, move |svc| svc.create_vehicle(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn update_vehicle(
    state: State<'_, DesktopService>,
    req: UpdateVehicleReq,
) -> Result<VehicleRowDto, IpcError> {
    run_blocking(state, move |svc| svc.update_vehicle(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn delete_vehicle(
    state: State<'_, DesktopService>,
    vehicle_id: i64,
) -> Result<(), IpcError> {
    run_blocking(state, move |svc| svc.delete_vehicle(vehicle_id)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn add_vehicle_odometer(
    state: State<'_, DesktopService>,
    req: AddVehicleOdometerReq,
) -> Result<VehicleOdometerDto, IpcError> {
    run_blocking(state, move |svc| svc.add_vehicle_odometer(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn save_vehicle_value(
    state: State<'_, DesktopService>,
    req: SaveVehicleValueReq,
) -> Result<SaveVehicleValueResponseDto, IpcError> {
    run_blocking(state, move |svc| svc.save_vehicle_value(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn set_vehicle_warranties(
    state: State<'_, DesktopService>,
    req: SetVehicleWarrantiesReq,
) -> Result<Vec<VehicleWarrantyDto>, IpcError> {
    run_blocking(state, move |svc| svc.set_vehicle_warranties(req)).await
}
