use caishen_core::{
    is_card_kind, is_cash_kind, CardAuthorizedUserRecord, CardExtrasInput, CardPriorProductInput,
    CardPriorProductRecord, CardRewardRuleInput, CardRewardRuleRecord, CardRow, CashAccountRow,
    CashExtrasInput, RegisterFilter, CARD_KINDS, CASH_KINDS,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use zeroize::Zeroize;

use crate::commands::{
    desktop_commands, parse_optional_date, parse_optional_minor_str, parse_required_date,
    AccountRowDto, DesktopService, FooterDto, IpcError, RegisterFilterDto, SnapshotDto,
};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CardPriorProductInputDto {
    pub changed_on: String,
    pub prior_name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CardPriorProductDto {
    pub id: i64,
    pub account_id: i64,
    pub changed_on: String,
    pub prior_name: String,
}

impl From<CardPriorProductRecord> for CardPriorProductDto {
    fn from(r: CardPriorProductRecord) -> Self {
        Self {
            id: r.id,
            account_id: r.account_id,
            changed_on: r.changed_on.to_string(),
            prior_name: r.prior_name,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CardAuthorizedUserDto {
    pub id: i64,
    pub account_id: i64,
    pub person_id: i64,
    pub person_name: String,
}

impl From<CardAuthorizedUserRecord> for CardAuthorizedUserDto {
    fn from(r: CardAuthorizedUserRecord) -> Self {
        Self {
            id: r.id,
            account_id: r.account_id,
            person_id: r.person_id,
            person_name: r.person_name,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CardRewardRuleInputDto {
    pub category: String,
    pub rate_bps: i64,
    #[serde(default)]
    pub cap_amount_minor: Option<String>,
    #[serde(default)]
    pub ends_on: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CardRewardRuleDto {
    pub id: i64,
    pub account_id: i64,
    pub category: String,
    pub rate_bps: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cap_amount_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ends_on: Option<String>,
}

impl From<CardRewardRuleRecord> for CardRewardRuleDto {
    fn from(r: CardRewardRuleRecord) -> Self {
        Self {
            id: r.id,
            account_id: r.account_id,
            category: r.category,
            rate_bps: r.rate_bps,
            cap_amount_minor: r.cap_amount.map(|v| v.to_string()),
            ends_on: r.ends_on.map(|d| d.to_string()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CardRowDto {
    pub account: AccountRowDto,
    pub has_full_number: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub full_number: Option<String>,
    pub has_expiration: bool,
    pub has_cvv: bool,
    pub has_pin: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub network: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub product: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub annual_fee_due_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub promo_apr_ends_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payoff_payment_amount_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payoff_cadence: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payoff_target_date: Option<String>,
    pub signup_bonus_status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub signup_bonus_spend_required_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub signup_bonus_spend_so_far_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub signup_bonus_deadline: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub signup_bonus_reward_text: Option<String>,
    pub signup_bonus_urgent: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub signup_bonus_days_left: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub autopay_kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub autopay_day: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pay_from_account_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pay_from_account_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub debit_draws_from_account_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub debit_draws_from_account_name: Option<String>,
    pub prior_products: Vec<CardPriorProductDto>,
    pub authorized_users: Vec<CardAuthorizedUserDto>,
    pub reward_rules: Vec<CardRewardRuleDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub loyalty_program_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub loyalty_program_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub loyalty_program_unit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub loyalty_points_balance: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub loyalty_program_version: Option<i64>,
}

impl From<CardRow> for CardRowDto {
    fn from(r: CardRow) -> Self {
        Self {
            account: AccountRowDto::from(r.account),
            has_full_number: r.has_full_number,
            full_number: None,
            has_expiration: r.has_expiration,
            has_cvv: r.has_cvv,
            has_pin: r.has_pin,
            network: r.network,
            product: r.product,
            annual_fee_due_on: r.annual_fee_due_on.map(|d| d.to_string()),
            promo_apr_ends_on: r.promo_apr_ends_on.map(|d| d.to_string()),
            payoff_payment_amount_minor: r.payoff_payment_amount.map(|v| v.to_string()),
            payoff_cadence: r.payoff_cadence,
            payoff_target_date: r.payoff_target_date.map(|d| d.to_string()),
            signup_bonus_status: r.signup_bonus_status,
            signup_bonus_spend_required_minor: r.signup_bonus_spend_required.map(|v| v.to_string()),
            signup_bonus_spend_so_far_minor: r.signup_bonus_spend_so_far.map(|v| v.to_string()),
            signup_bonus_deadline: r.signup_bonus_deadline.map(|d| d.to_string()),
            signup_bonus_reward_text: r.signup_bonus_reward_text,
            signup_bonus_urgent: r.signup_bonus_urgent,
            signup_bonus_days_left: r.signup_bonus_days_left,
            autopay_kind: r.autopay_kind,
            autopay_day: r.autopay_day,
            pay_from_account_id: r.pay_from_account_id,
            pay_from_account_name: r.pay_from_account_name,
            debit_draws_from_account_id: r.debit_draws_from_account_id,
            debit_draws_from_account_name: r.debit_draws_from_account_name,
            prior_products: r
                .prior_products
                .into_iter()
                .map(CardPriorProductDto::from)
                .collect(),
            authorized_users: r
                .authorized_users
                .into_iter()
                .map(CardAuthorizedUserDto::from)
                .collect(),
            reward_rules: r
                .reward_rules
                .into_iter()
                .map(CardRewardRuleDto::from)
                .collect(),
            loyalty_program_id: r.loyalty_program_id,
            loyalty_program_name: r.loyalty_program_name,
            loyalty_program_unit: r.loyalty_program_unit,
            loyalty_points_balance: r.loyalty_points_balance.map(|v| v.to_string()),
            loyalty_program_version: r.loyalty_program_version,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CardsViewDto {
    pub rows: Vec<CardRowDto>,
    pub footer: FooterDto,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snapshot: Option<SnapshotDto>,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetCardExtrasReq {
    pub account_id: i64,
    #[serde(default)]
    pub full_number: Option<String>,
    #[serde(default)]
    pub clear_full_number: bool,
    #[serde(default)]
    pub expiration: Option<String>,
    #[serde(default)]
    pub clear_expiration: bool,
    #[serde(default)]
    pub cvv: Option<String>,
    #[serde(default)]
    pub clear_cvv: bool,
    #[serde(default)]
    pub pin: Option<String>,
    #[serde(default)]
    pub clear_pin: bool,
    #[serde(default)]
    pub last4: Option<String>,
    #[serde(default)]
    pub network: Option<String>,
    #[serde(default)]
    pub product: Option<String>,
    #[serde(default)]
    pub annual_fee_due_on: Option<String>,
    #[serde(default)]
    pub promo_apr_ends_on: Option<String>,
    #[serde(default)]
    pub payoff_payment_amount_minor: Option<String>,
    #[serde(default)]
    pub payoff_cadence: Option<String>,
    #[serde(default)]
    pub payoff_target_date: Option<String>,
    pub signup_bonus_status: String,
    #[serde(default)]
    pub signup_bonus_spend_required_minor: Option<String>,
    #[serde(default)]
    pub signup_bonus_spend_so_far_minor: Option<String>,
    #[serde(default)]
    pub signup_bonus_deadline: Option<String>,
    #[serde(default)]
    pub signup_bonus_reward_text: Option<String>,
    #[serde(default)]
    pub autopay_kind: Option<String>,
    #[serde(default)]
    pub autopay_day: Option<i64>,
    #[serde(default)]
    pub pay_from_account_id: Option<i64>,
    #[serde(default)]
    pub debit_draws_from_account_id: Option<i64>,
}

impl Drop for SetCardExtrasReq {
    fn drop(&mut self) {
        if let Some(ref mut v) = self.full_number {
            v.zeroize();
        }
        if let Some(ref mut v) = self.expiration {
            v.zeroize();
        }
        if let Some(ref mut v) = self.cvv {
            v.zeroize();
        }
        if let Some(ref mut v) = self.pin {
            v.zeroize();
        }
    }
}

impl std::fmt::Debug for SetCardExtrasReq {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SetCardExtrasReq")
            .field("account_id", &self.account_id)
            .field("full_number", &self.full_number.as_ref().map(|_| "[REDACTED]"))
            .field("expiration", &self.expiration.as_ref().map(|_| "[REDACTED]"))
            .field("cvv", &self.cvv.as_ref().map(|_| "[REDACTED]"))
            .field("pin", &self.pin.as_ref().map(|_| "[REDACTED]"))
            .field("last4", &self.last4)
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetCardPriorProductsReq {
    pub account_id: i64,
    pub items: Vec<CardPriorProductInputDto>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetCardAuthorizedUsersReq {
    pub account_id: i64,
    pub person_ids: Vec<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetCardRewardRulesReq {
    pub account_id: i64,
    pub rules: Vec<CardRewardRuleInputDto>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CashAccountRowDto {
    pub account: AccountRowDto,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub apy_bps: Option<i64>,
    pub has_account_number: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account_number: Option<String>,
    pub has_member_number: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub routing_number: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_balance_waive_fee_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub monthly_fee_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fee_waived_when: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub direct_deposit_req: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub overdraft_limit_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub promo_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub promo_ends_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub atm_rebate: Option<String>,
}

impl From<CashAccountRow> for CashAccountRowDto {
    fn from(r: CashAccountRow) -> Self {
        Self {
            account: AccountRowDto::from(r.account),
            apy_bps: r.apy_bps,
            has_account_number: r.has_account_number,
            account_number: None,
            has_member_number: r.has_member_number,
            routing_number: r.routing_number,
            min_balance_waive_fee_minor: r.min_balance_waive_fee.map(|v| v.to_string()),
            monthly_fee_minor: r.monthly_fee.map(|v| v.to_string()),
            fee_waived_when: r.fee_waived_when,
            direct_deposit_req: r.direct_deposit_req,
            overdraft_limit_minor: r.overdraft_limit.map(|v| v.to_string()),
            promo_text: r.promo_text,
            promo_ends_on: r.promo_ends_on.map(|d| d.to_string()),
            atm_rebate: r.atm_rebate,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CashAccountsViewDto {
    pub rows: Vec<CashAccountRowDto>,
    pub footer: FooterDto,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snapshot: Option<SnapshotDto>,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetCashAccountExtrasReq {
    pub account_id: i64,
    #[serde(default)]
    pub apy_bps: Option<i64>,
    #[serde(default)]
    pub account_number: Option<String>,
    #[serde(default)]
    pub clear_account_number: bool,
    #[serde(default)]
    pub last4: Option<String>,
    #[serde(default)]
    pub routing_number: Option<String>,
    #[serde(default)]
    pub member_number: Option<String>,
    #[serde(default)]
    pub clear_member_number: bool,
    #[serde(default)]
    pub min_balance_waive_fee_minor: Option<String>,
    #[serde(default)]
    pub monthly_fee_minor: Option<String>,
    #[serde(default)]
    pub fee_waived_when: Option<String>,
    #[serde(default)]
    pub direct_deposit_req: Option<String>,
    #[serde(default)]
    pub overdraft_limit_minor: Option<String>,
    #[serde(default)]
    pub promo_text: Option<String>,
    #[serde(default)]
    pub promo_ends_on: Option<String>,
    #[serde(default)]
    pub atm_rebate: Option<String>,
}

impl Drop for SetCashAccountExtrasReq {
    fn drop(&mut self) {
        if let Some(ref mut v) = self.account_number {
            v.zeroize();
        }
        if let Some(ref mut v) = self.member_number {
            v.zeroize();
        }
    }
}

impl std::fmt::Debug for SetCashAccountExtrasReq {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SetCashAccountExtrasReq")
            .field("account_id", &self.account_id)
            .field(
                "account_number",
                &self.account_number.as_ref().map(|_| "[REDACTED]"),
            )
            .field(
                "member_number",
                &self.member_number.as_ref().map(|_| "[REDACTED]"),
            )
            .field("last4", &self.last4)
            .finish_non_exhaustive()
    }
}

impl DesktopService {
    pub fn list_cards(&self, filter: Option<RegisterFilterDto>) -> Result<CardsViewDto, IpcError> {
        if let Some(res) = self.try_hosted_with("list_cards", || json!({ "filter": &filter })) {
            return res;
        }
        let mut core_filter = match filter {
            Some(dto) => dto.to_core()?,
            None => RegisterFilter::default(),
        };
        caishen_remote::gateway::restrict_filter_kinds(&mut core_filter, CARD_KINDS, is_card_kind);

        let (rows, footer, snapshot, numbers) = self.with_book_read(|book| {
            let (rows, footer, snapshot) = book.cards_view_snapshot(core_filter)?;
            let numbers = book.card_full_numbers()?;
            Ok((rows, footer, snapshot, numbers))
        })?;
        Ok(CardsViewDto {
            rows: rows
                .into_iter()
                .map(|r| {
                    let mut dto = CardRowDto::from(r);
                    let num = numbers.get(&dto.account.id).cloned();
                    dto.full_number = num.clone();
                    dto.account.account_number = num;
                    dto
                })
                .collect(),
            footer: FooterDto::from(footer),
            snapshot: snapshot.map(SnapshotDto::from),
        })
    }

    pub fn set_card_extras(&self, mut req: SetCardExtrasReq) -> Result<CardRowDto, IpcError> {
        if let Some(res) = self.try_hosted_with("set_card_extras", || json!({ "req": &req })) {
            return res;
        }
        let annual_fee_due_on = parse_optional_date(req.annual_fee_due_on.as_deref())?;
        let promo_apr_ends_on = parse_optional_date(req.promo_apr_ends_on.as_deref())?;
        let payoff_payment_amount =
            parse_optional_minor_str(req.payoff_payment_amount_minor.as_deref())?;
        let payoff_target_date = parse_optional_date(req.payoff_target_date.as_deref())?;
        let signup_bonus_spend_required =
            parse_optional_minor_str(req.signup_bonus_spend_required_minor.as_deref())?;
        let signup_bonus_spend_so_far =
            parse_optional_minor_str(req.signup_bonus_spend_so_far_minor.as_deref())?;
        let signup_bonus_deadline = parse_optional_date(req.signup_bonus_deadline.as_deref())?;
        let (updated, num) = self.with_book_write(|book| {
            let updated = book.set_card_extras(CardExtrasInput {
                account_id: req.account_id,
                full_number: req.full_number.take(),
                clear_full_number: req.clear_full_number,
                expiration: req.expiration.take(),
                clear_expiration: req.clear_expiration,
                cvv: req.cvv.take(),
                clear_cvv: req.clear_cvv,
                pin: req.pin.take(),
                clear_pin: req.clear_pin,
                last4: req.last4.take(),
                network: req.network.take(),
                product: req.product.take(),
                annual_fee_due_on,
                promo_apr_ends_on,
                payoff_payment_amount,
                payoff_cadence: req.payoff_cadence.take(),
                payoff_target_date,
                signup_bonus_status: std::mem::take(&mut req.signup_bonus_status),
                signup_bonus_spend_required,
                signup_bonus_spend_so_far,
                signup_bonus_deadline,
                signup_bonus_reward_text: req.signup_bonus_reward_text.take(),
                autopay_kind: req.autopay_kind.take(),
                autopay_day: req.autopay_day,
                pay_from_account_id: req.pay_from_account_id,
                debit_draws_from_account_id: req.debit_draws_from_account_id,
            })?;
            let num = book
                .reveal_secret("card_extras", updated.account.id, "full_number")
                .ok()
                .flatten();
            Ok((updated, num))
        })?;
        let mut dto = CardRowDto::from(updated);
        dto.full_number = num.clone();
        dto.account.account_number = num;
        Ok(dto)
    }

    pub fn set_card_prior_products(
        &self,
        req: SetCardPriorProductsReq,
    ) -> Result<Vec<CardPriorProductDto>, IpcError> {
        if let Some(res) =
            self.try_hosted_with("set_card_prior_products", || json!({ "req": &req }))
        {
            return res;
        }
        let mut items = Vec::with_capacity(req.items.len());
        for item in req.items {
            let changed_on = parse_required_date(&item.changed_on)?;
            items.push(CardPriorProductInput {
                changed_on,
                prior_name: item.prior_name,
            });
        }
        let saved =
            self.with_book_write(|book| book.set_card_prior_products(req.account_id, items))?;
        Ok(saved.into_iter().map(CardPriorProductDto::from).collect())
    }

    pub fn set_card_authorized_users(
        &self,
        req: SetCardAuthorizedUsersReq,
    ) -> Result<Vec<CardAuthorizedUserDto>, IpcError> {
        if let Some(res) =
            self.try_hosted_with("set_card_authorized_users", || json!({ "req": &req }))
        {
            return res;
        }
        let saved = self
            .with_book_write(|book| book.set_card_authorized_users(req.account_id, req.person_ids))?;
        Ok(saved.into_iter().map(CardAuthorizedUserDto::from).collect())
    }

    pub fn set_card_reward_rules(
        &self,
        req: SetCardRewardRulesReq,
    ) -> Result<Vec<CardRewardRuleDto>, IpcError> {
        if let Some(res) = self.try_hosted_with("set_card_reward_rules", || json!({ "req": &req }))
        {
            return res;
        }
        let mut rules = Vec::with_capacity(req.rules.len());
        for r in req.rules {
            rules.push(CardRewardRuleInput {
                category: r.category,
                rate_bps: r.rate_bps,
                cap_amount: parse_optional_minor_str(r.cap_amount_minor.as_deref())?,
                ends_on: parse_optional_date(r.ends_on.as_deref())?,
            });
        }
        let saved =
            self.with_book_write(|book| book.set_card_reward_rules(req.account_id, rules))?;
        Ok(saved.into_iter().map(CardRewardRuleDto::from).collect())
    }

    pub fn list_cash_accounts(
        &self,
        filter: Option<RegisterFilterDto>,
    ) -> Result<CashAccountsViewDto, IpcError> {
        if let Some(res) =
            self.try_hosted_with("list_cash_accounts", || json!({ "filter": &filter }))
        {
            return res;
        }
        let mut core_filter = match filter {
            Some(dto) => dto.to_core()?,
            None => RegisterFilter::default(),
        };
        caishen_remote::gateway::restrict_filter_kinds(&mut core_filter, CASH_KINDS, is_cash_kind);

        let (rows, footer, snapshot, numbers) = self.with_book_read(|book| {
            let (rows, footer, snapshot) = book.cash_accounts_view_snapshot(core_filter)?;
            let numbers = book.cash_account_numbers()?;
            Ok((rows, footer, snapshot, numbers))
        })?;
        Ok(CashAccountsViewDto {
            rows: rows
                .into_iter()
                .map(|r| {
                    let mut dto = CashAccountRowDto::from(r);
                    let num = numbers.get(&dto.account.id).cloned();
                    dto.account_number = num.clone();
                    dto.account.account_number = num;
                    dto
                })
                .collect(),
            footer: FooterDto::from(footer),
            snapshot: snapshot.map(SnapshotDto::from),
        })
    }

    pub fn set_cash_account_extras(
        &self,
        mut req: SetCashAccountExtrasReq,
    ) -> Result<CashAccountRowDto, IpcError> {
        if let Some(res) =
            self.try_hosted_with("set_cash_account_extras", || json!({ "req": &req }))
        {
            return res;
        }
        let min_balance_waive_fee =
            parse_optional_minor_str(req.min_balance_waive_fee_minor.as_deref())?;
        let monthly_fee = parse_optional_minor_str(req.monthly_fee_minor.as_deref())?;
        let overdraft_limit = parse_optional_minor_str(req.overdraft_limit_minor.as_deref())?;
        let promo_ends_on = parse_optional_date(req.promo_ends_on.as_deref())?;
        let (updated, num) = self.with_book_write(|book| {
            let updated = book.set_cash_account_extras(CashExtrasInput {
                account_id: req.account_id,
                apy_bps: req.apy_bps,
                account_number: req.account_number.take(),
                clear_account_number: req.clear_account_number,
                last4: req.last4.take(),
                routing_number: req.routing_number.take(),
                member_number: req.member_number.take(),
                clear_member_number: req.clear_member_number,
                min_balance_waive_fee,
                monthly_fee,
                fee_waived_when: req.fee_waived_when.take(),
                direct_deposit_req: req.direct_deposit_req.take(),
                overdraft_limit,
                promo_text: req.promo_text.take(),
                promo_ends_on,
                atm_rebate: req.atm_rebate.take(),
            })?;
            let num = book
                .reveal_secret("cash_account_extras", updated.account.id, "account_number")
                .ok()
                .flatten();
            Ok((updated, num))
        })?;
        let mut dto = CashAccountRowDto::from(updated);
        dto.account_number = num.clone();
        dto.account.account_number = num;
        Ok(dto)
    }
}

desktop_commands! {
    list_cards(filter: Option<RegisterFilterDto>) -> CardsViewDto;
    set_card_extras(req: SetCardExtrasReq) -> CardRowDto;
    set_card_prior_products(req: SetCardPriorProductsReq) -> Vec<CardPriorProductDto>;
    set_card_authorized_users(req: SetCardAuthorizedUsersReq) -> Vec<CardAuthorizedUserDto>;
    set_card_reward_rules(req: SetCardRewardRulesReq) -> Vec<CardRewardRuleDto>;
    list_cash_accounts(filter: Option<RegisterFilterDto>) -> CashAccountsViewDto;
    set_cash_account_extras(req: SetCashAccountExtrasReq) -> CashAccountRowDto;
}
