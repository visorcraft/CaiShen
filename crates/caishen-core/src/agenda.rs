use serde::{Deserialize, Serialize};

use crate::time::Date;

/// Derived agenda item category (`SPEC.md` section 18).
///
/// Stale balances and loyalty expirations are intentionally absent from this enum.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AgendaKind {
    DocumentExpiration,
    PolicyRenewal,
    WarrantyDate,
    WarrantyMileage,
    PromoRateEnd,
    SignupBonusDeadline,
    AnnualFeeDue,
    TaxInstallmentDue,
    RateLockEnd,
    ManualPremiumDue,
    ContributionRoom90,
    ContributionRoom100,
}

impl AgendaKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::DocumentExpiration => "document_expiration",
            Self::PolicyRenewal => "policy_renewal",
            Self::WarrantyDate => "warranty_date",
            Self::WarrantyMileage => "warranty_mileage",
            Self::PromoRateEnd => "promo_rate_end",
            Self::SignupBonusDeadline => "signup_bonus_deadline",
            Self::AnnualFeeDue => "annual_fee_due",
            Self::TaxInstallmentDue => "tax_installment_due",
            Self::RateLockEnd => "rate_lock_end",
            Self::ManualPremiumDue => "manual_premium_due",
            Self::ContributionRoom90 => "contribution_room_90",
            Self::ContributionRoom100 => "contribution_room_100",
        }
    }
}

/// Book-level agenda lead times and notification toggle (`SPEC.md` section 18).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgendaSettings {
    pub document_expiry_days: i64,
    pub policy_renewal_days: i64,
    pub warranty_days: i64,
    pub warranty_miles: i64,
    pub promo_rate_days: i64,
    pub signup_bonus_days: i64,
    pub annual_fee_days: i64,
    pub tax_installment_days: i64,
    pub rate_lock_days: i64,
    pub manual_premium_days: i64,
    pub notifications_enabled: bool,
    pub version: i64,
}

impl Default for AgendaSettings {
    fn default() -> Self {
        Self {
            document_expiry_days: 180,
            policy_renewal_days: 45,
            warranty_days: 60,
            warranty_miles: 1000,
            promo_rate_days: 45,
            signup_bonus_days: 45,
            annual_fee_days: 45,
            tax_installment_days: 21,
            rate_lock_days: 60,
            manual_premium_days: 21,
            notifications_enabled: true,
            version: 1,
        }
    }
}

/// Input for updating book-level agenda lead times and notification mirroring.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateAgendaSettings {
    pub expected_version: i64,
    pub document_expiry_days: i64,
    pub policy_renewal_days: i64,
    pub warranty_days: i64,
    pub warranty_miles: i64,
    pub promo_rate_days: i64,
    pub signup_bonus_days: i64,
    pub annual_fee_days: i64,
    pub tax_installment_days: i64,
    pub rate_lock_days: i64,
    pub manual_premium_days: i64,
    pub notifications_enabled: bool,
}

/// One derived agenda item (`SPEC.md` section 18). Never contains secret field values.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgendaItem {
    pub item_key: String,
    pub kind: AgendaKind,
    pub title: String,
    pub subtitle: Option<String>,
    pub source_table: String,
    pub source_id: i64,
    pub person_id: Option<i64>,
    pub person_name: Option<String>,
    pub owner_ids: Vec<i64>,
    pub due_on: Option<Date>,
    pub days_remaining: Option<i64>,
    pub remaining_miles: Option<i64>,
    pub mileage_cap: Option<i64>,
    pub current_odometer_miles: Option<i64>,
    pub percent_used_bps: Option<i64>,
    pub amount_minor: Option<i64>,
    pub currency: Option<String>,
    pub overdue: bool,
}

/// Combined agenda evaluation response with evaluation date and active lead-time settings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgendaView {
    pub as_of: Date,
    pub settings: AgendaSettings,
    pub items: Vec<AgendaItem>,
}

/// Computes the next annual-fee anniversary strictly after `opened_on` on or after `today`.
///
/// Clamps Feb 29 to Feb 28 in non-leap years.
pub fn next_annual_fee_anniversary(opened_on: Date, today: Date) -> Date {
    let anniversary_in_year = |year: i32| -> Date {
        let (_, last) = Date::month_bounds(year, opened_on.month())
            .expect("valid month from Date::month()");
        let day = opened_on.day().min(last.day());
        Date::from_ymd(year, opened_on.month(), day)
    };
    let mut year = today.year().max(opened_on.year());
    loop {
        let candidate = anniversary_in_year(year);
        if candidate >= today && candidate > opened_on {
            return candidate;
        }
        year += 1;
    }
}

#[cfg(feature = "engine")]
mod engine_agenda {
    use serde_json::{Map, Value};

    use crate::book::map_kit_err;
    use crate::time::Date;
    use crate::{Book, BookError, ConstraintKind, RegisterFilter};

    use super::{
        next_annual_fee_anniversary, AgendaItem, AgendaKind, AgendaSettings, AgendaView,
        UpdateAgendaSettings,
    };

    fn get_i64(row: &mongreldb_kit::Row, col: &str) -> Option<i64> {
        row.values.get(col).and_then(Value::as_i64)
    }

    fn get_bool(row: &mongreldb_kit::Row, col: &str) -> Option<bool> {
        row.values.get(col).and_then(Value::as_bool)
    }

    fn settings_from_row(row: &mongreldb_kit::Row) -> AgendaSettings {
        let defaults = AgendaSettings::default();
        AgendaSettings {
            document_expiry_days: get_i64(row, "document_expiry_days")
                .unwrap_or(defaults.document_expiry_days),
            policy_renewal_days: get_i64(row, "policy_renewal_days")
                .unwrap_or(defaults.policy_renewal_days),
            warranty_days: get_i64(row, "warranty_days").unwrap_or(defaults.warranty_days),
            warranty_miles: get_i64(row, "warranty_miles").unwrap_or(defaults.warranty_miles),
            promo_rate_days: get_i64(row, "promo_rate_days").unwrap_or(defaults.promo_rate_days),
            signup_bonus_days: get_i64(row, "signup_bonus_days")
                .unwrap_or(defaults.signup_bonus_days),
            annual_fee_days: get_i64(row, "annual_fee_days").unwrap_or(defaults.annual_fee_days),
            tax_installment_days: get_i64(row, "tax_installment_days")
                .unwrap_or(defaults.tax_installment_days),
            rate_lock_days: get_i64(row, "rate_lock_days").unwrap_or(defaults.rate_lock_days),
            manual_premium_days: get_i64(row, "manual_premium_days")
                .unwrap_or(defaults.manual_premium_days),
            notifications_enabled: get_bool(row, "notifications_enabled")
                .unwrap_or(defaults.notifications_enabled),
            version: get_i64(row, "version").unwrap_or(1),
        }
    }

    fn validate_update(input: &UpdateAgendaSettings) -> Result<(), BookError> {
        let lead_times = [
            input.document_expiry_days,
            input.policy_renewal_days,
            input.warranty_days,
            input.warranty_miles,
            input.promo_rate_days,
            input.signup_bonus_days,
            input.annual_fee_days,
            input.tax_installment_days,
            input.rate_lock_days,
            input.manual_premium_days,
        ];
        if lead_times.iter().any(|&v| v < 0) {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        Ok(())
    }

    fn account_open_on(closed_on: Option<Date>, today: Date) -> bool {
        closed_on.is_none_or(|c| c > today)
    }

    impl Book {
        /// Reads book-level agenda lead times and notification toggle (`SPEC.md` section 18).
        pub fn agenda_settings(&self) -> Result<AgendaSettings, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let tx = db.begin().map_err(map_kit_err)?;
            let row = tx
                .get_by_pk("agenda_settings", &Value::from(1))
                .map_err(map_kit_err)?;
            Ok(row
                .as_ref()
                .map(settings_from_row)
                .unwrap_or_default())
        }

        /// Updates book-level agenda lead times and notification mirroring with optimistic concurrency.
        pub fn update_agenda_settings(
            &mut self,
            input: UpdateAgendaSettings,
        ) -> Result<AgendaSettings, BookError> {
            validate_update(&input)?;
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let existing = tx
                .get_by_pk("agenda_settings", &Value::from(1))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other("agenda_settings row missing".to_string()))?;
            let current_version = get_i64(&existing, "version").unwrap_or(1);
            if current_version != input.expected_version {
                return Err(BookError::Conflict);
            }

            let mut patch = Map::new();
            patch.insert(
                "document_expiry_days".to_string(),
                Value::from(input.document_expiry_days),
            );
            patch.insert(
                "policy_renewal_days".to_string(),
                Value::from(input.policy_renewal_days),
            );
            patch.insert("warranty_days".to_string(), Value::from(input.warranty_days));
            patch.insert(
                "warranty_miles".to_string(),
                Value::from(input.warranty_miles),
            );
            patch.insert(
                "promo_rate_days".to_string(),
                Value::from(input.promo_rate_days),
            );
            patch.insert(
                "signup_bonus_days".to_string(),
                Value::from(input.signup_bonus_days),
            );
            patch.insert(
                "annual_fee_days".to_string(),
                Value::from(input.annual_fee_days),
            );
            patch.insert(
                "tax_installment_days".to_string(),
                Value::from(input.tax_installment_days),
            );
            patch.insert(
                "rate_lock_days".to_string(),
                Value::from(input.rate_lock_days),
            );
            patch.insert(
                "manual_premium_days".to_string(),
                Value::from(input.manual_premium_days),
            );
            patch.insert(
                "notifications_enabled".to_string(),
                Value::from(input.notifications_enabled),
            );
            patch.insert("version".to_string(), Value::from(current_version + 1));

            let updated = tx
                .update("agenda_settings", &Value::from(1), patch)
                .map_err(map_kit_err)?;
            let out = settings_from_row(&updated);
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Evaluates the derived agenda as of civil date `today` (`SPEC.md` section 18).
        ///
        /// Strictly excludes stale/unknown balances, loyalty `next_expiration_on`, and prose notes.
        pub fn agenda(&self, today: Date) -> Result<Vec<AgendaItem>, BookError> {
            let settings = self.agenda_settings()?;
            let book_settings = self.settings()?;
            let reporting_currency = book_settings.reporting_currency;
            let mut items = Vec::new();

            // 1. Document expiration (default 180 days).
            for doc in self.list_identity_documents(None)? {
                if let Some(expires_on) = doc.expires_on {
                    let days_remaining = expires_on.days_since(today);
                    if days_remaining <= settings.document_expiry_days {
                        let subtitle = match doc.issuing_region.as_deref() {
                            Some(region) => Some(format!("{} ({region})", doc.doc_type)),
                            None => Some(doc.doc_type.clone()),
                        };
                        items.push(AgendaItem {
                            item_key: format!("document_expiration:{}", doc.id),
                            kind: AgendaKind::DocumentExpiration,
                            title: doc.person_name.clone(),
                            subtitle,
                            source_table: "identity_document".to_string(),
                            source_id: doc.id,
                            person_id: Some(doc.person_id),
                            person_name: Some(doc.person_name),
                            owner_ids: vec![doc.person_id],
                            due_on: Some(expires_on),
                            days_remaining: Some(days_remaining),
                            remaining_miles: None,
                            mileage_cap: None,
                            current_odometer_miles: None,
                            percent_used_bps: None,
                            amount_minor: None,
                            currency: None,
                            overdue: days_remaining < 0,
                        });
                    }
                }
            }

            // 2. Policy renewal (default 45 days) & manual premium (no_autopay_warning + next_premium_on inside 21 days; empty date never fires).
            for policy in self.list_policies(None, Some(true))? {
                let primary_owner_id = policy.owners.first().map(|o| o.person_id);
                let primary_owner_name = policy.owners.first().map(|o| o.preferred_name.clone());
                if let Some(renewal_date) = policy.renewal_date {
                    let days_remaining = renewal_date.days_since(today);
                    if days_remaining <= settings.policy_renewal_days {
                        items.push(AgendaItem {
                            item_key: format!("policy_renewal:{}", policy.id),
                            kind: AgendaKind::PolicyRenewal,
                            title: policy.carrier_name.clone(),
                            subtitle: Some(policy.policy_type.clone()),
                            source_table: "policy".to_string(),
                            source_id: policy.id,
                            person_id: primary_owner_id,
                            person_name: primary_owner_name.clone(),
                            owner_ids: policy.owner_ids.clone(),
                            due_on: Some(renewal_date),
                            days_remaining: Some(days_remaining),
                            remaining_miles: None,
                            mileage_cap: None,
                            current_odometer_miles: None,
                            percent_used_bps: None,
                            amount_minor: policy.premium_amount,
                            currency: policy.premium_amount.map(|_| reporting_currency.clone()),
                            overdue: days_remaining < 0,
                        });
                    }
                }

                if policy.no_autopay_warning {
                    if let Some(next_premium_on) = policy.next_premium_on {
                        let days_remaining = next_premium_on.days_since(today);
                        if days_remaining <= settings.manual_premium_days {
                            items.push(AgendaItem {
                                item_key: format!("manual_premium_due:{}", policy.id),
                                kind: AgendaKind::ManualPremiumDue,
                                title: policy.carrier_name.clone(),
                                subtitle: Some(policy.policy_type.clone()),
                                source_table: "policy".to_string(),
                                source_id: policy.id,
                                person_id: primary_owner_id,
                                person_name: primary_owner_name,
                                owner_ids: policy.owner_ids.clone(),
                                due_on: Some(next_premium_on),
                                days_remaining: Some(days_remaining),
                                remaining_miles: None,
                                mileage_cap: None,
                                current_odometer_miles: None,
                                percent_used_bps: None,
                                amount_minor: policy.premium_amount,
                                currency: policy.premium_amount.map(|_| reporting_currency.clone()),
                                overdue: days_remaining < 0,
                            });
                        }
                    }
                }
            }

            // 3. Vehicle warranty date (default 60 days) and remaining miles (< 1,000 miles).
            for vehicle in self.list_vehicles(None, Some(true))? {
                for warranty in vehicle.warranties {
                    if let Some(end_date) = warranty.end_date {
                        let days_remaining = end_date.days_since(today);
                        if days_remaining <= settings.warranty_days {
                            items.push(AgendaItem {
                                item_key: format!("warranty_date:{}", warranty.id),
                                kind: AgendaKind::WarrantyDate,
                                title: vehicle.nickname.clone(),
                                subtitle: Some(warranty.name.clone()),
                                source_table: "vehicle_warranty".to_string(),
                                source_id: warranty.id,
                                person_id: Some(vehicle.owner_person_id),
                                person_name: Some(vehicle.owner_name.clone()),
                                owner_ids: vec![vehicle.owner_person_id],
                                due_on: Some(end_date),
                                days_remaining: Some(days_remaining),
                                remaining_miles: warranty.remaining_miles,
                                mileage_cap: warranty.mileage_cap,
                                current_odometer_miles: vehicle.current_odometer_miles,
                                percent_used_bps: None,
                                amount_minor: None,
                                currency: None,
                                overdue: days_remaining < 0,
                            });
                        }
                    }

                    if let Some(remaining_miles) = warranty.remaining_miles {
                        if remaining_miles < settings.warranty_miles {
                            items.push(AgendaItem {
                                item_key: format!("warranty_mileage:{}", warranty.id),
                                kind: AgendaKind::WarrantyMileage,
                                title: vehicle.nickname.clone(),
                                subtitle: Some(warranty.name.clone()),
                                source_table: "vehicle_warranty".to_string(),
                                source_id: warranty.id,
                                person_id: Some(vehicle.owner_person_id),
                                person_name: Some(vehicle.owner_name.clone()),
                                owner_ids: vec![vehicle.owner_person_id],
                                due_on: warranty.end_date,
                                days_remaining: warranty.end_date.map(|d| d.days_since(today)),
                                remaining_miles: Some(remaining_miles),
                                mileage_cap: warranty.mileage_cap,
                                current_odometer_miles: vehicle.current_odometer_miles,
                                percent_used_bps: None,
                                amount_minor: None,
                                currency: None,
                                overdue: remaining_miles <= 0,
                            });
                        }
                    }
                }
            }

            // 4. Cards: promo_apr_ends_on (NEVER notes/secret_note), signup bonus in_progress deadline,
            //    and annual-fee date (explicit annual_fee_due_on, or open-date anniversary when annual_fee > 0).
            let all_open_filter = RegisterFilter {
                include_closed: true,
                include_entities: Some(true),
                as_of: Some(today),
                ..Default::default()
            };
            for card in self.list_cards(all_open_filter.clone())? {
                if !account_open_on(card.account.closed_on, today) {
                    continue;
                }
                let primary_owner_id = card.account.owners.first().map(|o| o.person_id);
                let primary_owner_name =
                    card.account.owners.first().map(|o| o.preferred_name.clone());

                if let Some(promo_end) = card.promo_apr_ends_on {
                    let days_remaining = promo_end.days_since(today);
                    if days_remaining <= settings.promo_rate_days {
                        items.push(AgendaItem {
                            item_key: format!("promo_rate_end:{}", card.account.id),
                            kind: AgendaKind::PromoRateEnd,
                            title: card.account.name.clone(),
                            subtitle: card.network.clone().or_else(|| card.product.clone()),
                            source_table: "account".to_string(),
                            source_id: card.account.id,
                            person_id: primary_owner_id,
                            person_name: primary_owner_name.clone(),
                            owner_ids: card.account.owner_ids.clone(),
                            due_on: Some(promo_end),
                            days_remaining: Some(days_remaining),
                            remaining_miles: None,
                            mileage_cap: None,
                            current_odometer_miles: None,
                            percent_used_bps: None,
                            amount_minor: None,
                            currency: Some(card.account.currency.clone()),
                            overdue: days_remaining < 0,
                        });
                    }
                }

                if card.signup_bonus_status == "in_progress" {
                    if let Some(deadline) = card.signup_bonus_deadline {
                        let days_remaining = deadline.days_since(today);
                        if days_remaining <= settings.signup_bonus_days {
                            items.push(AgendaItem {
                                item_key: format!("signup_bonus_deadline:{}", card.account.id),
                                kind: AgendaKind::SignupBonusDeadline,
                                title: card.account.name.clone(),
                                subtitle: card.signup_bonus_reward_text.clone(),
                                source_table: "account".to_string(),
                                source_id: card.account.id,
                                person_id: primary_owner_id,
                                person_name: primary_owner_name.clone(),
                                owner_ids: card.account.owner_ids.clone(),
                                due_on: Some(deadline),
                                days_remaining: Some(days_remaining),
                                remaining_miles: None,
                                mileage_cap: None,
                                current_odometer_miles: None,
                                percent_used_bps: None,
                                amount_minor: card.signup_bonus_spend_required,
                                currency: Some(card.account.currency.clone()),
                                overdue: days_remaining < 0,
                            });
                        }
                    }
                }

                let fee_date = card.annual_fee_due_on.or_else(|| {
                    if card.account.annual_fee.is_some_and(|fee| fee > 0) {
                        card.account
                            .opened_on
                            .map(|opened| next_annual_fee_anniversary(opened, today))
                    } else {
                        None
                    }
                });
                if let Some(due_on) = fee_date {
                    let days_remaining = due_on.days_since(today);
                    if days_remaining <= settings.annual_fee_days {
                        items.push(AgendaItem {
                            item_key: format!("annual_fee_due:{}", card.account.id),
                            kind: AgendaKind::AnnualFeeDue,
                            title: card.account.name.clone(),
                            subtitle: card.product.clone().or_else(|| card.network.clone()),
                            source_table: "account".to_string(),
                            source_id: card.account.id,
                            person_id: primary_owner_id,
                            person_name: primary_owner_name,
                            owner_ids: card.account.owner_ids.clone(),
                            due_on: Some(due_on),
                            days_remaining: Some(days_remaining),
                            remaining_miles: None,
                            mileage_cap: None,
                            current_odometer_miles: None,
                            percent_used_bps: None,
                            amount_minor: card.account.annual_fee,
                            currency: Some(card.account.currency.clone()),
                            overdue: days_remaining < 0,
                        });
                    }
                }
            }

            // 5. Cash accounts: structured promo_ends_on (NEVER notes/secret_note).
            for cash in self.list_cash_accounts(all_open_filter)? {
                if !account_open_on(cash.account.closed_on, today) {
                    continue;
                }
                if let Some(promo_end) = cash.promo_ends_on {
                    let days_remaining = promo_end.days_since(today);
                    if days_remaining <= settings.promo_rate_days {
                        let primary_owner_id = cash.account.owners.first().map(|o| o.person_id);
                        let primary_owner_name =
                            cash.account.owners.first().map(|o| o.preferred_name.clone());
                        items.push(AgendaItem {
                            item_key: format!("promo_rate_end:{}", cash.account.id),
                            kind: AgendaKind::PromoRateEnd,
                            title: cash.account.name.clone(),
                            subtitle: cash.promo_text.clone(),
                            source_table: "account".to_string(),
                            source_id: cash.account.id,
                            person_id: primary_owner_id,
                            person_name: primary_owner_name,
                            owner_ids: cash.account.owner_ids.clone(),
                            due_on: Some(promo_end),
                            days_remaining: Some(days_remaining),
                            remaining_miles: None,
                            mileage_cap: None,
                            current_odometer_miles: None,
                            percent_used_bps: None,
                            amount_minor: None,
                            currency: Some(cash.account.currency.clone()),
                            overdue: days_remaining < 0,
                        });
                    }
                }
            }

            // 6. Estimated-tax installments: unsettled or unknown amount_due inside 21 days.
            for ty in self.list_tax_years()? {
                let owner_ids = ty.person_id.into_iter().collect::<Vec<_>>();
                for inst in ty.installments {
                    if inst.settled {
                        continue;
                    }
                    let days_remaining = inst.due_date.days_since(today);
                    if days_remaining <= settings.tax_installment_days {
                        let title = match ty.label.as_deref() {
                            Some(lbl) => format!("{} {lbl}", ty.year),
                            None => format!("{}", ty.year),
                        };
                        items.push(AgendaItem {
                            item_key: format!("tax_installment_due:{}", inst.id),
                            kind: AgendaKind::TaxInstallmentDue,
                            title,
                            subtitle: Some(inst.period_label.clone()),
                            source_table: "tax_installment".to_string(),
                            source_id: inst.id,
                            person_id: ty.person_id,
                            person_name: ty.person_name.clone(),
                            owner_ids: owner_ids.clone(),
                            due_on: Some(inst.due_date),
                            days_remaining: Some(days_remaining),
                            remaining_miles: None,
                            mileage_cap: None,
                            current_odometer_miles: None,
                            percent_used_bps: None,
                            amount_minor: inst.remainder_minor,
                            currency: Some(reporting_currency.clone()),
                            overdue: days_remaining < 0,
                        });
                    }
                }
            }

            // 7. Utility service rate-lock end (default 60 days).
            for svc in self.list_services()? {
                if let Some(lock_end) = svc.rate_lock_ends_on {
                    let days_remaining = lock_end.days_since(today);
                    if days_remaining <= settings.rate_lock_days {
                        items.push(AgendaItem {
                            item_key: format!("rate_lock_end:{}", svc.id),
                            kind: AgendaKind::RateLockEnd,
                            title: svc.name.clone(),
                            subtitle: Some(svc.provider_name.clone()),
                            source_table: "service".to_string(),
                            source_id: svc.id,
                            person_id: None,
                            person_name: None,
                            owner_ids: Vec::new(),
                            due_on: Some(lock_end),
                            days_remaining: Some(days_remaining),
                            remaining_miles: None,
                            mileage_cap: None,
                            current_odometer_miles: None,
                            percent_used_bps: None,
                            amount_minor: None,
                            currency: None,
                            overdue: days_remaining < 0,
                        });
                    }
                }
            }

            // 8. Contribution room at 90% and at 100% (for today's tax year).
            let contrib = self.contributions_overview(today.year())?;
            for room in contrib.rooms {
                if !room.limit_amount.is_some_and(|l| l > 0) {
                    continue;
                }
                let kind = if room.at_100_percent {
                    Some(AgendaKind::ContributionRoom100)
                } else if room.at_90_percent {
                    Some(AgendaKind::ContributionRoom90)
                } else {
                    None
                };
                if let Some(kind) = kind {
                    items.push(AgendaItem {
                        item_key: format!(
                            "{}:{}:{}:{}",
                            kind.as_str(),
                            room.person_id,
                            room.subtype_id,
                            room.tax_year
                        ),
                        kind,
                        title: room.person_name.clone(),
                        subtitle: Some(format!("{} ({})", room.subtype_label, room.tax_year)),
                        source_table: "contribution_limit".to_string(),
                        source_id: room.limit_id.unwrap_or(room.subtype_id),
                        person_id: Some(room.person_id),
                        person_name: Some(room.person_name),
                        owner_ids: vec![room.person_id],
                        due_on: None,
                        days_remaining: None,
                        remaining_miles: None,
                        mileage_cap: None,
                        current_odometer_miles: None,
                        percent_used_bps: room.percent_used_bps,
                        amount_minor: room.remaining_room_minor,
                        currency: Some(reporting_currency.clone()),
                        overdue: room.over_limit,
                    });
                }
            }

            items.sort_by(|a, b| {
                (
                    a.due_on.is_none(),
                    a.days_remaining.unwrap_or(i64::MAX),
                    a.remaining_miles.unwrap_or(i64::MAX),
                    a.kind.as_str(),
                    a.item_key.as_str(),
                )
                    .cmp(&(
                        b.due_on.is_none(),
                        b.days_remaining.unwrap_or(i64::MAX),
                        b.remaining_miles.unwrap_or(i64::MAX),
                        b.kind.as_str(),
                        b.item_key.as_str(),
                    ))
            });

            Ok(items)
        }

        /// Evaluates the agenda alongside the active lead-time and notification settings.
        pub fn agenda_view(&self, today: Date) -> Result<AgendaView, BookError> {
            let settings = self.agenda_settings()?;
            let items = self.agenda(today)?;
            Ok(AgendaView {
                as_of: today,
                settings,
                items,
            })
        }
    }
}
