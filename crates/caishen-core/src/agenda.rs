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
    use std::collections::HashMap;

    use mongreldb_kit::Row;
    use serde_json::{Map, Value};

    use crate::accounts::{is_card_kind, is_cash_kind, is_retirement_or_education_kind};
    use crate::book::{load_settings_in_txn, map_kit_err};
    use crate::contributions::{compute_agenda_contribution_rooms_in_txn, KnownAccountForContrib};
    use crate::policies::warranty_remaining_miles;
    use crate::snapshot::parse_row_date;
    use crate::tax::compute_agenda_tax_installments_in_txn;
    use crate::time::Date;
    use crate::{Book, BookError, ConstraintKind};

    use super::{
        next_annual_fee_anniversary, AgendaItem, AgendaKind, AgendaSettings, AgendaView,
        UpdateAgendaSettings,
    };

    fn get_i64(row: &Row, col: &str) -> Option<i64> {
        row.values.get(col).and_then(Value::as_i64)
    }

    fn get_bool(row: &Row, col: &str) -> Option<bool> {
        row.values.get(col).and_then(Value::as_bool)
    }

    fn get_str(row: &Row, col: &str) -> Option<String> {
        row.values
            .get(col)
            .and_then(Value::as_str)
            .map(ToOwned::to_owned)
    }

    fn get_date(row: &Row, col: &str) -> Option<Date> {
        row.values
            .get(col)
            .and_then(Value::as_str)
            .and_then(Date::parse_iso)
    }

    struct AgendaCardAccount {
        id: i64,
        name: String,
        currency: String,
        opened_on: Option<Date>,
        annual_fee: Option<i64>,
        owner_ids: Vec<i64>,
    }

    struct AgendaCashAccount {
        id: i64,
        name: String,
        currency: String,
        owner_ids: Vec<i64>,
    }

    struct AgendaRetEduAccount {
        id: i64,
        kind: String,
        subtype: Option<String>,
        primary_owner_id: Option<i64>,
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
            Ok(self.agenda_view(today)?.items)
        }

        /// Evaluates the agenda alongside the active lead-time and notification settings in ONE
        /// Kit read transaction, scanning only deadline-relevant tables once (0 balance/quote
        /// scans and 1 `account`/`person` scan).
        pub fn agenda_view(&self, today: Date) -> Result<AgendaView, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let tx = db.begin().map_err(map_kit_err)?;

            let settings = tx
                .get_by_pk("agenda_settings", &Value::from(1))
                .map_err(map_kit_err)?
                .as_ref()
                .map(settings_from_row)
                .unwrap_or_default();
            let book_settings = load_settings_in_txn(&tx)?;
            let reporting_currency = book_settings.reporting_currency;

            // Load people once for every agenda section.
            let mut people: HashMap<i64, String> = HashMap::new();
            for row in tx.all_rows("person").map_err(map_kit_err)? {
                if let Some(id) = get_i64(&row, "id") {
                    people.insert(id, get_str(&row, "preferred_name").unwrap_or_default());
                }
            }

            let mut items = Vec::new();

            // 1. Document expiration (default 180 days).
            if let Ok(doc_rows) = tx.all_rows("identity_document") {
                for row in doc_rows {
                    let Some(expires_on) = get_date(&row, "expires_on") else {
                        continue;
                    };
                    let days_remaining = expires_on.days_since(today);
                    if days_remaining <= settings.document_expiry_days {
                        let id = get_i64(&row, "id").unwrap_or(0);
                        let person_id = get_i64(&row, "person_id").unwrap_or(0);
                        let person_name = people.get(&person_id).cloned().unwrap_or_default();
                        let doc_type = get_str(&row, "doc_type").unwrap_or_default();
                        let subtitle = match get_str(&row, "issuing_region") {
                            Some(region) => Some(format!("{doc_type} ({region})")),
                            None => Some(doc_type),
                        };
                        items.push(AgendaItem {
                            item_key: format!("document_expiration:{id}"),
                            kind: AgendaKind::DocumentExpiration,
                            title: person_name.clone(),
                            subtitle,
                            source_table: "identity_document".to_string(),
                            source_id: id,
                            person_id: Some(person_id),
                            person_name: Some(person_name),
                            owner_ids: vec![person_id],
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

            // 2. Policy renewal (default 45 days) & manual premium (no_autopay_warning +
            //    next_premium_on inside 21 days; empty date never fires).
            if let Ok(policy_rows) = tx.all_rows("policy") {
                if !policy_rows.is_empty() {
                    let mut owners_by_pol: HashMap<i64, Vec<(i64, i64)>> = HashMap::new();
                    if let Ok(po_rows) = tx.all_rows("policy_owner") {
                        for row in po_rows {
                            if let (Some(pol_id), Some(pid)) =
                                (get_i64(&row, "policy_id"), get_i64(&row, "person_id"))
                            {
                                let pos = get_i64(&row, "position").unwrap_or(0);
                                owners_by_pol.entry(pol_id).or_default().push((pos, pid));
                            }
                        }
                    }
                    for list in owners_by_pol.values_mut() {
                        list.sort_unstable();
                    }

                    for row in policy_rows {
                        let renewal_date = parse_row_date(&row, "renewal_date")?;
                        let no_autopay_warning =
                            get_bool(&row, "no_autopay_warning").unwrap_or(false);
                        let next_premium_on = if no_autopay_warning {
                            parse_row_date(&row, "next_premium_on")?
                        } else {
                            None
                        };
                        let renewal_due = renewal_date
                            .map(|d| (d, d.days_since(today)))
                            .filter(|&(_, rem)| rem <= settings.policy_renewal_days);
                        let manual_due = next_premium_on
                            .map(|d| (d, d.days_since(today)))
                            .filter(|&(_, rem)| rem <= settings.manual_premium_days);
                        if renewal_due.is_none() && manual_due.is_none() {
                            continue;
                        }

                        let id = get_i64(&row, "id").unwrap_or(0);
                        let carrier_name = get_str(&row, "carrier_name").unwrap_or_default();
                        let policy_type = get_str(&row, "policy_type").unwrap_or_default();
                        let premium_amount = get_i64(&row, "premium_amount");
                        let owner_ids: Vec<i64> = owners_by_pol
                            .get(&id)
                            .map(|list| list.iter().map(|&(_, pid)| pid).collect())
                            .unwrap_or_default();
                        let primary_owner_id = owner_ids.first().copied();
                        let primary_owner_name =
                            primary_owner_id.and_then(|pid| people.get(&pid).cloned());

                        if let Some((due_on, days_remaining)) = renewal_due {
                            items.push(AgendaItem {
                                item_key: format!("policy_renewal:{id}"),
                                kind: AgendaKind::PolicyRenewal,
                                title: carrier_name.clone(),
                                subtitle: Some(policy_type.clone()),
                                source_table: "policy".to_string(),
                                source_id: id,
                                person_id: primary_owner_id,
                                person_name: primary_owner_name.clone(),
                                owner_ids: owner_ids.clone(),
                                due_on: Some(due_on),
                                days_remaining: Some(days_remaining),
                                remaining_miles: None,
                                mileage_cap: None,
                                current_odometer_miles: None,
                                percent_used_bps: None,
                                amount_minor: premium_amount,
                                currency: premium_amount.map(|_| reporting_currency.clone()),
                                overdue: days_remaining < 0,
                            });
                        }

                        if let Some((due_on, days_remaining)) = manual_due {
                            items.push(AgendaItem {
                                item_key: format!("manual_premium_due:{id}"),
                                kind: AgendaKind::ManualPremiumDue,
                                title: carrier_name,
                                subtitle: Some(policy_type),
                                source_table: "policy".to_string(),
                                source_id: id,
                                person_id: primary_owner_id,
                                person_name: primary_owner_name,
                                owner_ids,
                                due_on: Some(due_on),
                                days_remaining: Some(days_remaining),
                                remaining_miles: None,
                                mileage_cap: None,
                                current_odometer_miles: None,
                                percent_used_bps: None,
                                amount_minor: premium_amount,
                                currency: premium_amount.map(|_| reporting_currency.clone()),
                                overdue: days_remaining < 0,
                            });
                        }
                    }
                }
            }

            // 3. Vehicle warranty date (default 60 days) and remaining miles (< 1,000 miles).
            if let Ok(warranty_rows) = tx.all_rows("vehicle_warranty") {
                if !warranty_rows.is_empty() {
                    let mut vehicles: HashMap<i64, (String, i64)> = HashMap::new();
                    if let Ok(veh_rows) = tx.all_rows("vehicle") {
                        for row in veh_rows {
                            if let Some(id) = get_i64(&row, "id") {
                                vehicles.insert(
                                    id,
                                    (
                                        get_str(&row, "nickname").unwrap_or_default(),
                                        get_i64(&row, "owner_person_id").unwrap_or(0),
                                    ),
                                );
                            }
                        }
                    }

                    let mut latest_odom_keys: HashMap<i64, (Date, i64, i64, i64)> = HashMap::new();
                    if let Ok(odom_rows) = tx.all_rows("vehicle_odometer") {
                        for row in odom_rows {
                            let (Some(id), Some(veh_id), Some(miles)) = (
                                get_i64(&row, "id"),
                                get_i64(&row, "vehicle_id"),
                                get_i64(&row, "miles"),
                            ) else {
                                continue;
                            };
                            let Some(obs_date) = parse_row_date(&row, "as_of")? else {
                                continue;
                            };
                            if obs_date > today {
                                continue;
                            }
                            let rec = get_i64(&row, "recorded_at").unwrap_or(0);
                            let replace = match latest_odom_keys.get(&veh_id) {
                                None => true,
                                Some(&(d, r, oid, _)) => (obs_date, rec, id) > (d, r, oid),
                            };
                            if replace {
                                latest_odom_keys.insert(veh_id, (obs_date, rec, id, miles));
                            }
                        }
                    }

                    for row in warranty_rows {
                        let (Some(id), Some(veh_id)) =
                            (get_i64(&row, "id"), get_i64(&row, "vehicle_id"))
                        else {
                            continue;
                        };
                        let Some((nickname, owner_person_id)) = vehicles.get(&veh_id) else {
                            continue;
                        };
                        let current_odometer_miles =
                            latest_odom_keys.get(&veh_id).map(|&(_, _, _, m)| m);
                        let mileage_cap = get_i64(&row, "mileage_cap");
                        let remaining_miles =
                            warranty_remaining_miles(mileage_cap, current_odometer_miles);
                        let end_date = parse_row_date(&row, "end_date")?;
                        let date_due = end_date
                            .map(|d| (d, d.days_since(today)))
                            .filter(|&(_, rem)| rem <= settings.warranty_days);
                        let mileage_due = remaining_miles.filter(|&r| r < settings.warranty_miles);
                        if date_due.is_none() && mileage_due.is_none() {
                            continue;
                        }

                        let owner_name = people.get(owner_person_id).cloned().unwrap_or_default();
                        let warranty_name = get_str(&row, "name").unwrap_or_default();

                        if let Some((end_d, days_remaining)) = date_due {
                            items.push(AgendaItem {
                                item_key: format!("warranty_date:{id}"),
                                kind: AgendaKind::WarrantyDate,
                                title: nickname.clone(),
                                subtitle: Some(warranty_name.clone()),
                                source_table: "vehicle_warranty".to_string(),
                                source_id: id,
                                person_id: Some(*owner_person_id),
                                person_name: Some(owner_name.clone()),
                                owner_ids: vec![*owner_person_id],
                                due_on: Some(end_d),
                                days_remaining: Some(days_remaining),
                                remaining_miles,
                                mileage_cap,
                                current_odometer_miles,
                                percent_used_bps: None,
                                amount_minor: None,
                                currency: None,
                                overdue: days_remaining < 0,
                            });
                        }

                        if let Some(rem) = mileage_due {
                            items.push(AgendaItem {
                                item_key: format!("warranty_mileage:{id}"),
                                kind: AgendaKind::WarrantyMileage,
                                title: nickname.clone(),
                                subtitle: Some(warranty_name),
                                source_table: "vehicle_warranty".to_string(),
                                source_id: id,
                                person_id: Some(*owner_person_id),
                                person_name: Some(owner_name),
                                owner_ids: vec![*owner_person_id],
                                due_on: end_date,
                                days_remaining: end_date.map(|d| d.days_since(today)),
                                remaining_miles: Some(rem),
                                mileage_cap,
                                current_odometer_miles,
                                percent_used_bps: None,
                                amount_minor: None,
                                currency: None,
                                overdue: rem <= 0,
                            });
                        }
                    }
                }
            }

            // 4, 5, 8 (shared): scan `account_owner` and `account` ONCE across cards, cash,
            // and retirement/education contribution rooms.
            let mut owners_by_acc: HashMap<i64, Vec<(i64, i64)>> = HashMap::new();
            for row in tx.all_rows("account_owner").map_err(map_kit_err)? {
                if let (Some(acc_id), Some(pid)) =
                    (get_i64(&row, "account_id"), get_i64(&row, "person_id"))
                {
                    let pos = get_i64(&row, "position").unwrap_or(0);
                    owners_by_acc.entry(acc_id).or_default().push((pos, pid));
                }
            }
            for list in owners_by_acc.values_mut() {
                list.sort_unstable();
            }

            let mut open_cards: Vec<AgendaCardAccount> = Vec::new();
            let mut open_cash: Vec<AgendaCashAccount> = Vec::new();
            let mut ret_edu_accounts: Vec<AgendaRetEduAccount> = Vec::new();

            for row in tx.all_rows("account").map_err(map_kit_err)? {
                let Some(id) = get_i64(&row, "id") else {
                    continue;
                };
                let kind = row
                    .values
                    .get("kind")
                    .and_then(Value::as_str)
                    .unwrap_or_default();

                if is_retirement_or_education_kind(kind) {
                    let primary_owner_id = owners_by_acc
                        .get(&id)
                        .and_then(|list| list.first())
                        .map(|&(_, pid)| pid);
                    ret_edu_accounts.push(AgendaRetEduAccount {
                        id,
                        kind: kind.to_string(),
                        subtype: get_str(&row, "subtype"),
                        primary_owner_id,
                    });
                    continue;
                }

                let is_card = is_card_kind(kind);
                let is_cash = !is_card && is_cash_kind(kind);
                if !is_card && !is_cash {
                    continue;
                }

                let opened_on = parse_row_date(&row, "opened_on")?;
                if opened_on.is_some_and(|o| o > today) {
                    continue;
                }
                let closed_on = parse_row_date(&row, "closed_on")?;
                if !account_open_on(closed_on, today) {
                    continue;
                }

                let owner_ids: Vec<i64> = owners_by_acc
                    .get(&id)
                    .map(|list| list.iter().map(|&(_, pid)| pid).collect())
                    .unwrap_or_default();
                let name = get_str(&row, "name").unwrap_or_default();
                let currency = get_str(&row, "currency").unwrap_or_else(|| "USD".to_string());

                if is_card {
                    open_cards.push(AgendaCardAccount {
                        id,
                        name,
                        currency,
                        opened_on,
                        annual_fee: get_i64(&row, "annual_fee"),
                        owner_ids,
                    });
                } else {
                    open_cash.push(AgendaCashAccount {
                        id,
                        name,
                        currency,
                        owner_ids,
                    });
                }
            }

            // 4. Cards: promo_apr_ends_on (NEVER notes/secret_note), signup bonus in_progress
            //    deadline, and annual-fee date (explicit annual_fee_due_on, or open-date
            //    anniversary when annual_fee > 0).
            if !open_cards.is_empty() {
                let mut card_extras: HashMap<i64, Row> = HashMap::new();
                if let Ok(rows) = tx.all_rows("card_extras") {
                    for row in rows {
                        if let Some(acc_id) = get_i64(&row, "account_id") {
                            card_extras.insert(acc_id, row);
                        }
                    }
                }

                for card in open_cards {
                    let ex = card_extras.get(&card.id);
                    let promo_apr_ends_on = match ex {
                        Some(r) => parse_row_date(r, "promo_apr_ends_on")?,
                        None => None,
                    };
                    let signup_bonus_status = ex
                        .and_then(|r| r.values.get("signup_bonus_status").and_then(Value::as_str))
                        .unwrap_or("not_applicable");
                    let signup_bonus_deadline = if signup_bonus_status == "in_progress" {
                        match ex {
                            Some(r) => parse_row_date(r, "signup_bonus_deadline")?,
                            None => None,
                        }
                    } else {
                        None
                    };
                    let explicit_fee_due = match ex {
                        Some(r) => parse_row_date(r, "annual_fee_due_on")?,
                        None => None,
                    };
                    let fee_date = explicit_fee_due.or_else(|| {
                        if card.annual_fee.is_some_and(|fee| fee > 0) {
                            card.opened_on
                                .map(|opened| next_annual_fee_anniversary(opened, today))
                        } else {
                            None
                        }
                    });

                    let promo_due = promo_apr_ends_on
                        .map(|d| (d, d.days_since(today)))
                        .filter(|&(_, rem)| rem <= settings.promo_rate_days);
                    let sub_due = signup_bonus_deadline
                        .map(|d| (d, d.days_since(today)))
                        .filter(|&(_, rem)| rem <= settings.signup_bonus_days);
                    let fee_due = fee_date
                        .map(|d| (d, d.days_since(today)))
                        .filter(|&(_, rem)| rem <= settings.annual_fee_days);
                    if promo_due.is_none() && sub_due.is_none() && fee_due.is_none() {
                        continue;
                    }

                    let primary_owner_id = card.owner_ids.first().copied();
                    let primary_owner_name =
                        primary_owner_id.and_then(|pid| people.get(&pid).cloned());
                    let network = ex.and_then(|r| get_str(r, "network"));
                    let product = ex.and_then(|r| get_str(r, "product"));

                    if let Some((promo_end, days_remaining)) = promo_due {
                        items.push(AgendaItem {
                            item_key: format!("promo_rate_end:{}", card.id),
                            kind: AgendaKind::PromoRateEnd,
                            title: card.name.clone(),
                            subtitle: network.clone().or_else(|| product.clone()),
                            source_table: "account".to_string(),
                            source_id: card.id,
                            person_id: primary_owner_id,
                            person_name: primary_owner_name.clone(),
                            owner_ids: card.owner_ids.clone(),
                            due_on: Some(promo_end),
                            days_remaining: Some(days_remaining),
                            remaining_miles: None,
                            mileage_cap: None,
                            current_odometer_miles: None,
                            percent_used_bps: None,
                            amount_minor: None,
                            currency: Some(card.currency.clone()),
                            overdue: days_remaining < 0,
                        });
                    }

                    if let Some((deadline, days_remaining)) = sub_due {
                        let reward_text = ex.and_then(|r| get_str(r, "signup_bonus_reward_text"));
                        let spend_req = ex.and_then(|r| get_i64(r, "signup_bonus_spend_required"));
                        items.push(AgendaItem {
                            item_key: format!("signup_bonus_deadline:{}", card.id),
                            kind: AgendaKind::SignupBonusDeadline,
                            title: card.name.clone(),
                            subtitle: reward_text,
                            source_table: "account".to_string(),
                            source_id: card.id,
                            person_id: primary_owner_id,
                            person_name: primary_owner_name.clone(),
                            owner_ids: card.owner_ids.clone(),
                            due_on: Some(deadline),
                            days_remaining: Some(days_remaining),
                            remaining_miles: None,
                            mileage_cap: None,
                            current_odometer_miles: None,
                            percent_used_bps: None,
                            amount_minor: spend_req,
                            currency: Some(card.currency.clone()),
                            overdue: days_remaining < 0,
                        });
                    }

                    if let Some((due_on, days_remaining)) = fee_due {
                        items.push(AgendaItem {
                            item_key: format!("annual_fee_due:{}", card.id),
                            kind: AgendaKind::AnnualFeeDue,
                            title: card.name,
                            subtitle: product.or(network),
                            source_table: "account".to_string(),
                            source_id: card.id,
                            person_id: primary_owner_id,
                            person_name: primary_owner_name,
                            owner_ids: card.owner_ids,
                            due_on: Some(due_on),
                            days_remaining: Some(days_remaining),
                            remaining_miles: None,
                            mileage_cap: None,
                            current_odometer_miles: None,
                            percent_used_bps: None,
                            amount_minor: card.annual_fee,
                            currency: Some(card.currency),
                            overdue: days_remaining < 0,
                        });
                    }
                }
            }

            // 5. Cash accounts: structured promo_ends_on (NEVER notes/secret_note).
            if !open_cash.is_empty() {
                let mut cash_extras: HashMap<i64, Row> = HashMap::new();
                if let Ok(rows) = tx.all_rows("cash_account_extras") {
                    for row in rows {
                        if let Some(acc_id) = get_i64(&row, "account_id") {
                            cash_extras.insert(acc_id, row);
                        }
                    }
                }
                for cash in open_cash {
                    let Some(ex) = cash_extras.get(&cash.id) else {
                        continue;
                    };
                    let Some(promo_end) = parse_row_date(ex, "promo_ends_on")? else {
                        continue;
                    };
                    let days_remaining = promo_end.days_since(today);
                    if days_remaining <= settings.promo_rate_days {
                        let primary_owner_id = cash.owner_ids.first().copied();
                        let primary_owner_name =
                            primary_owner_id.and_then(|pid| people.get(&pid).cloned());
                        items.push(AgendaItem {
                            item_key: format!("promo_rate_end:{}", cash.id),
                            kind: AgendaKind::PromoRateEnd,
                            title: cash.name,
                            subtitle: get_str(ex, "promo_text"),
                            source_table: "account".to_string(),
                            source_id: cash.id,
                            person_id: primary_owner_id,
                            person_name: primary_owner_name,
                            owner_ids: cash.owner_ids,
                            due_on: Some(promo_end),
                            days_remaining: Some(days_remaining),
                            remaining_miles: None,
                            mileage_cap: None,
                            current_odometer_miles: None,
                            percent_used_bps: None,
                            amount_minor: None,
                            currency: Some(cash.currency),
                            overdue: days_remaining < 0,
                        });
                    }
                }
            }

            // 6. Estimated-tax installments: unsettled or unknown amount_due inside 21 days.
            for inst in compute_agenda_tax_installments_in_txn(&tx, &people)? {
                if inst.settled {
                    continue;
                }
                let days_remaining = inst.due_date.days_since(today);
                if days_remaining <= settings.tax_installment_days {
                    let title = match inst.label.as_deref() {
                        Some(lbl) => format!("{} {lbl}", inst.year),
                        None => format!("{}", inst.year),
                    };
                    let owner_ids = inst.person_id.into_iter().collect::<Vec<_>>();
                    items.push(AgendaItem {
                        item_key: format!("tax_installment_due:{}", inst.id),
                        kind: AgendaKind::TaxInstallmentDue,
                        title,
                        subtitle: Some(inst.period_label),
                        source_table: "tax_installment".to_string(),
                        source_id: inst.id,
                        person_id: inst.person_id,
                        person_name: inst.person_name,
                        owner_ids,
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

            // 7. Utility service rate-lock end (default 60 days).
            if let Ok(svc_rows) = tx.all_rows("service") {
                for row in svc_rows {
                    let Some(lock_end) = get_date(&row, "rate_lock_ends_on") else {
                        continue;
                    };
                    let days_remaining = lock_end.days_since(today);
                    if days_remaining <= settings.rate_lock_days {
                        let id = get_i64(&row, "id").unwrap_or(0);
                        items.push(AgendaItem {
                            item_key: format!("rate_lock_end:{id}"),
                            kind: AgendaKind::RateLockEnd,
                            title: get_str(&row, "name").unwrap_or_default(),
                            subtitle: Some(get_str(&row, "provider_name").unwrap_or_default()),
                            source_table: "service".to_string(),
                            source_id: id,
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
            let rooms = compute_agenda_contribution_rooms_in_txn(
                &tx,
                today.year(),
                &people,
                ret_edu_accounts.iter().map(|a| KnownAccountForContrib {
                    id: a.id,
                    kind: a.kind.as_str(),
                    subtype_code: a.subtype.as_deref(),
                    primary_owner_id: a.primary_owner_id,
                }),
            )?;
            for room in rooms {
                let kind = if room.at_100_percent {
                    AgendaKind::ContributionRoom100
                } else {
                    AgendaKind::ContributionRoom90
                };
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
                    source_id: room.limit_id,
                    person_id: Some(room.person_id),
                    person_name: Some(room.person_name),
                    owner_ids: vec![room.person_id],
                    due_on: None,
                    days_remaining: None,
                    remaining_miles: None,
                    mileage_cap: None,
                    current_odometer_miles: None,
                    percent_used_bps: room.percent_used_bps,
                    amount_minor: Some(room.remaining_room_minor),
                    currency: Some(reporting_currency.clone()),
                    overdue: room.over_limit,
                });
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

            Ok(AgendaView {
                as_of: today,
                settings,
                items,
            })
        }
    }
}
