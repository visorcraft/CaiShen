use caishen_core::{
    NewSignupBonus, NewSignupBonusRequirement, Patch, SignupBonusRequirementView, SignupBonusView,
    UpdateSignupBonus, UpsertSignupBonusRequirement,
};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::commands::{
    desktop_commands, parse_optional_date, parse_required_date, DesktopService, IpcError,
};
use crate::commands_accounts_people::{
    parse_opt_minor_arg, parse_patch_date_str, parse_patch_minor_arg, MinorIntArg,
};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SignupBonusRequirementViewDto {
    pub id: i64,
    pub bonus_id: i64,
    pub sort_order: i64,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_amount_minor: Option<String>,
    pub current_amount_minor: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub currency_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_count: Option<i64>,
    pub current_count: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unit_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub window_days: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deadline_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub effective_deadline_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub days_remaining: Option<i64>,
    pub progress_bps: i64,
    pub completed: bool,
    pub satisfied: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
}

impl From<SignupBonusRequirementView> for SignupBonusRequirementViewDto {
    fn from(r: SignupBonusRequirementView) -> Self {
        Self {
            id: r.id,
            bonus_id: r.bonus_id,
            sort_order: r.sort_order,
            kind: r.kind,
            label: r.label,
            target_amount_minor: r.target_amount_minor.map(|v| v.to_string()),
            current_amount_minor: r.current_amount_minor.to_string(),
            currency_code: r.currency_code,
            target_count: r.target_count,
            current_count: r.current_count,
            unit_label: r.unit_label,
            window_days: r.window_days,
            deadline_on: r.deadline_on.map(|d| d.to_string()),
            effective_deadline_on: r.effective_deadline_on.map(|d| d.to_string()),
            days_remaining: r.days_remaining,
            progress_bps: r.progress_bps,
            completed: r.completed,
            satisfied: r.satisfied,
            notes: r.notes,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SignupBonusViewDto {
    pub id: i64,
    pub account_id: i64,
    pub account_name: String,
    pub account_kind: String,
    pub account_currency: String,
    pub title: String,
    pub status: String,
    pub started_on: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub window_days: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deadline_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub effective_deadline_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub days_remaining: Option<i64>,
    pub reward_kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reward_cash_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reward_currency: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reward_points: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reward_unit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reward_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub received_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub version: i64,
    pub requirements: Vec<SignupBonusRequirementViewDto>,
    pub all_requirements_met: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub earliest_open_deadline: Option<String>,
}

impl From<SignupBonusView> for SignupBonusViewDto {
    fn from(b: SignupBonusView) -> Self {
        Self {
            id: b.id,
            account_id: b.account_id,
            account_name: b.account_name,
            account_kind: b.account_kind,
            account_currency: b.account_currency,
            title: b.title,
            status: b.status,
            started_on: b.started_on.to_string(),
            window_days: b.window_days,
            deadline_on: b.deadline_on.map(|d| d.to_string()),
            effective_deadline_on: b.effective_deadline_on.map(|d| d.to_string()),
            days_remaining: b.days_remaining,
            reward_kind: b.reward_kind,
            reward_cash_minor: b.reward_cash_minor.map(|v| v.to_string()),
            reward_currency: b.reward_currency,
            reward_points: b.reward_points.map(|v| v.to_string()),
            reward_unit: b.reward_unit,
            reward_text: b.reward_text,
            received_on: b.received_on.map(|d| d.to_string()),
            notes: b.notes,
            version: b.version,
            requirements: b
                .requirements
                .into_iter()
                .map(SignupBonusRequirementViewDto::from)
                .collect(),
            all_requirements_met: b.all_requirements_met,
            earliest_open_deadline: b.earliest_open_deadline.map(|d| d.to_string()),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateSignupBonusRequirementInput {
    #[serde(default)]
    pub sort_order: Option<i64>,
    pub kind: String,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub target_amount_minor: Option<MinorIntArg>,
    #[serde(default)]
    pub current_amount_minor: Option<MinorIntArg>,
    #[serde(default)]
    pub currency_code: Option<String>,
    #[serde(default)]
    pub target_count: Option<i64>,
    #[serde(default)]
    pub current_count: Option<i64>,
    #[serde(default)]
    pub unit_label: Option<String>,
    #[serde(default)]
    pub window_days: Option<i64>,
    #[serde(default)]
    pub deadline_on: Option<String>,
    #[serde(default)]
    pub completed: Option<bool>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateSignupBonusInput {
    pub account_id: i64,
    pub title: String,
    #[serde(default)]
    pub status: Option<String>,
    pub started_on: String,
    #[serde(default)]
    pub window_days: Option<i64>,
    #[serde(default)]
    pub deadline_on: Option<String>,
    pub reward_kind: String,
    #[serde(default)]
    pub reward_cash_minor: Option<MinorIntArg>,
    #[serde(default)]
    pub reward_currency: Option<String>,
    #[serde(default)]
    pub reward_points: Option<MinorIntArg>,
    #[serde(default)]
    pub reward_unit: Option<String>,
    #[serde(default)]
    pub reward_text: Option<String>,
    #[serde(default)]
    pub received_on: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub requirements: Vec<CreateSignupBonusRequirementInput>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateSignupBonusPatch {
    #[serde(default)]
    pub expected_version: Option<i64>,
    #[serde(default)]
    pub account_id: Option<i64>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub started_on: Option<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub window_days: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub deadline_on: Patch<String>,
    #[serde(default)]
    pub reward_kind: Option<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub reward_cash_minor: Patch<MinorIntArg>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub reward_currency: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub reward_points: Patch<MinorIntArg>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub reward_unit: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub reward_text: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub received_on: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub notes: Patch<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpsertSignupBonusRequirementInput {
    #[serde(default)]
    pub id: Option<i64>,
    #[serde(default)]
    pub sort_order: Option<i64>,
    pub kind: String,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub target_amount_minor: Option<MinorIntArg>,
    #[serde(default)]
    pub current_amount_minor: Option<MinorIntArg>,
    #[serde(default)]
    pub currency_code: Option<String>,
    #[serde(default)]
    pub target_count: Option<i64>,
    #[serde(default)]
    pub current_count: Option<i64>,
    #[serde(default)]
    pub unit_label: Option<String>,
    #[serde(default)]
    pub window_days: Option<i64>,
    #[serde(default)]
    pub deadline_on: Option<String>,
    #[serde(default)]
    pub completed: Option<bool>,
    #[serde(default)]
    pub notes: Option<String>,
}

impl DesktopService {
    pub fn list_signup_bonuses(
        &self,
        account_id: Option<i64>,
        status: Option<String>,
    ) -> Result<Vec<SignupBonusViewDto>, IpcError> {
        if let Some(res) = self.try_hosted_with("list_signup_bonuses", || {
            json!({ "account_id": account_id, "status": &status })
        }) {
            return res;
        }
        let rows =
            self.with_book_read(|book| book.list_signup_bonuses(account_id, status.as_deref()))?;
        Ok(rows.into_iter().map(SignupBonusViewDto::from).collect())
    }

    pub fn get_signup_bonus(&self, bonus_id: i64) -> Result<SignupBonusViewDto, IpcError> {
        if let Some(res) =
            self.try_hosted_with("get_signup_bonus", || json!({ "bonus_id": bonus_id }))
        {
            return res;
        }
        let row = self.with_book_read(|book| book.get_signup_bonus(bonus_id))?;
        Ok(SignupBonusViewDto::from(row))
    }

    pub fn create_signup_bonus(
        &self,
        input: CreateSignupBonusInput,
    ) -> Result<SignupBonusViewDto, IpcError> {
        if let Some(res) =
            self.try_hosted_with("create_signup_bonus", || json!({ "input": &input }))
        {
            if res.is_ok() {
                self.clear_dispatched_agenda_keys();
            }
            return res;
        }
        let mut requirements = Vec::with_capacity(input.requirements.len());
        for req in input.requirements {
            requirements.push(NewSignupBonusRequirement {
                sort_order: req.sort_order,
                kind: req.kind,
                label: req.label,
                target_amount_minor: parse_opt_minor_arg(req.target_amount_minor.as_ref())?,
                current_amount_minor: parse_opt_minor_arg(req.current_amount_minor.as_ref())?,
                currency_code: req.currency_code,
                target_count: req.target_count,
                current_count: req.current_count,
                unit_label: req.unit_label,
                window_days: req.window_days,
                deadline_on: parse_optional_date(req.deadline_on.as_deref())?,
                completed: req.completed,
                notes: req.notes,
            });
        }
        let core_input = NewSignupBonus {
            account_id: input.account_id,
            title: input.title,
            status: input.status,
            started_on: parse_required_date(&input.started_on)?,
            window_days: input.window_days,
            deadline_on: parse_optional_date(input.deadline_on.as_deref())?,
            reward_kind: input.reward_kind,
            reward_cash_minor: parse_opt_minor_arg(input.reward_cash_minor.as_ref())?,
            reward_currency: input.reward_currency,
            reward_points: parse_opt_minor_arg(input.reward_points.as_ref())?,
            reward_unit: input.reward_unit,
            reward_text: input.reward_text,
            received_on: parse_optional_date(input.received_on.as_deref())?,
            notes: input.notes,
            requirements,
        };
        let created = self.with_book_write(|book| book.create_signup_bonus(core_input))?;
        self.clear_dispatched_agenda_keys();
        Ok(SignupBonusViewDto::from(created))
    }

    pub fn update_signup_bonus(
        &self,
        bonus_id: i64,
        patch: UpdateSignupBonusPatch,
    ) -> Result<SignupBonusViewDto, IpcError> {
        if let Some(res) = self.try_hosted_with("update_signup_bonus", || {
            json!({ "bonus_id": bonus_id, "patch": &patch })
        }) {
            if res.is_ok() {
                self.clear_dispatched_agenda_keys();
            }
            return res;
        }
        let core_patch = UpdateSignupBonus {
            expected_version: patch.expected_version,
            account_id: patch.account_id,
            title: patch.title,
            status: patch.status,
            started_on: parse_optional_date(patch.started_on.as_deref())?,
            window_days: patch.window_days,
            deadline_on: parse_patch_date_str(patch.deadline_on)?,
            reward_kind: patch.reward_kind,
            reward_cash_minor: parse_patch_minor_arg(patch.reward_cash_minor)?,
            reward_currency: patch.reward_currency,
            reward_points: parse_patch_minor_arg(patch.reward_points)?,
            reward_unit: patch.reward_unit,
            reward_text: patch.reward_text,
            received_on: parse_patch_date_str(patch.received_on)?,
            notes: patch.notes,
        };
        let updated =
            self.with_book_write(|book| book.update_signup_bonus(bonus_id, core_patch))?;
        self.clear_dispatched_agenda_keys();
        Ok(SignupBonusViewDto::from(updated))
    }

    pub fn delete_signup_bonus(&self, bonus_id: i64) -> Result<(), IpcError> {
        if let Some(res) =
            self.try_hosted_with("delete_signup_bonus", || json!({ "bonus_id": bonus_id }))
        {
            if res.is_ok() {
                self.clear_dispatched_agenda_keys();
            }
            return res;
        }
        self.with_book_write(|book| book.delete_signup_bonus(bonus_id))?;
        self.clear_dispatched_agenda_keys();
        Ok(())
    }

    pub fn upsert_signup_bonus_requirement(
        &self,
        bonus_id: i64,
        input: UpsertSignupBonusRequirementInput,
    ) -> Result<SignupBonusViewDto, IpcError> {
        if let Some(res) = self.try_hosted_with("upsert_signup_bonus_requirement", || {
            json!({ "bonus_id": bonus_id, "input": &input })
        }) {
            if res.is_ok() {
                self.clear_dispatched_agenda_keys();
            }
            return res;
        }
        let core_input = UpsertSignupBonusRequirement {
            id: input.id,
            sort_order: input.sort_order,
            kind: input.kind,
            label: input.label,
            target_amount_minor: parse_opt_minor_arg(input.target_amount_minor.as_ref())?,
            current_amount_minor: parse_opt_minor_arg(input.current_amount_minor.as_ref())?,
            currency_code: input.currency_code,
            target_count: input.target_count,
            current_count: input.current_count,
            unit_label: input.unit_label,
            window_days: input.window_days,
            deadline_on: parse_optional_date(input.deadline_on.as_deref())?,
            completed: input.completed,
            notes: input.notes,
        };
        let updated = self
            .with_book_write(|book| book.upsert_signup_bonus_requirement(bonus_id, core_input))?;
        self.clear_dispatched_agenda_keys();
        Ok(SignupBonusViewDto::from(updated))
    }

    pub fn update_signup_bonus_requirement_progress(
        &self,
        requirement_id: i64,
        current_amount_minor: Option<MinorIntArg>,
        current_count: Option<i64>,
        completed: Option<bool>,
    ) -> Result<SignupBonusViewDto, IpcError> {
        if let Some(res) =
            self.try_hosted_with("update_signup_bonus_requirement_progress", || {
                json!({
                    "requirement_id": requirement_id,
                    "current_amount_minor": &current_amount_minor,
                    "current_count": current_count,
                    "completed": completed,
                })
            })
        {
            if res.is_ok() {
                self.clear_dispatched_agenda_keys();
            }
            return res;
        }
        let parsed_amount = parse_opt_minor_arg(current_amount_minor.as_ref())?;
        let updated = self.with_book_write(|book| {
            book.update_signup_bonus_requirement_progress(
                requirement_id,
                parsed_amount,
                current_count,
                completed,
            )
        })?;
        self.clear_dispatched_agenda_keys();
        Ok(SignupBonusViewDto::from(updated))
    }

    pub fn delete_signup_bonus_requirement(
        &self,
        requirement_id: i64,
    ) -> Result<SignupBonusViewDto, IpcError> {
        if let Some(res) = self.try_hosted_with("delete_signup_bonus_requirement", || {
            json!({ "requirement_id": requirement_id })
        }) {
            if res.is_ok() {
                self.clear_dispatched_agenda_keys();
            }
            return res;
        }
        let updated =
            self.with_book_write(|book| book.delete_signup_bonus_requirement(requirement_id))?;
        self.clear_dispatched_agenda_keys();
        Ok(SignupBonusViewDto::from(updated))
    }
}

desktop_commands! {
    list_signup_bonuses(account_id: Option<i64>, status: Option<String>) -> Vec<SignupBonusViewDto>;
    get_signup_bonus(bonus_id: i64) -> SignupBonusViewDto;
    create_signup_bonus(input: CreateSignupBonusInput) -> SignupBonusViewDto;
    update_signup_bonus(bonus_id: i64, patch: UpdateSignupBonusPatch) -> SignupBonusViewDto;
    delete_signup_bonus(bonus_id: i64) -> ();
    upsert_signup_bonus_requirement(bonus_id: i64, input: UpsertSignupBonusRequirementInput) -> SignupBonusViewDto;
    update_signup_bonus_requirement_progress(
        requirement_id: i64,
        current_amount_minor: Option<MinorIntArg>,
        current_count: Option<i64>,
        completed: Option<bool>
    ) -> SignupBonusViewDto;
    delete_signup_bonus_requirement(requirement_id: i64) -> SignupBonusViewDto;
}
