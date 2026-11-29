use std::fmt;

use serde::{Deserialize, Serialize};

use crate::time::Date;

/// One estimated-tax installment in a tax year.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Installment {
    pub due: Date,
    pub amount_due: Option<i64>,
    pub linked_net: i64,
}

/// Spills an unlinked net tax payment across installments in due-date order.
///
/// Skips installments whose `amount_due` is unknown (`None`) and installments that have no
/// remaining unpaid balance. Excess beyond all known amounts due is not added onto the last
/// installment; use [`year_credit`] for the year-level credit.
pub fn allocate_unlinked(installments: &mut [Installment], net: i64) {
    let mut remaining = net as i128;
    if remaining <= 0 {
        return;
    }

    let mut order: Vec<usize> = (0..installments.len()).collect();
    order.sort_by_key(|&idx| installments[idx].due);

    for idx in order {
        if remaining <= 0 {
            break;
        }
        let installment = &mut installments[idx];
        let Some(due) = installment.amount_due else {
            continue;
        };
        let owed = (due as i128) - (installment.linked_net as i128);
        if owed <= 0 {
            continue;
        }
        let applied = remaining.min(owed);
        installment.linked_net = ((installment.linked_net as i128) + applied) as i64;
        remaining -= applied;
    }
}

/// Computes the year-level tax credit: `max(0, net_paid - known_due)`.
///
/// `known_due` omits installments with unknown amounts due; `net_paid` includes every linked and
/// unlinked tax payment amount credited to the tax authority for the year (processor fees are
/// charged on top and do not reduce the credited tax amount).
pub fn year_credit(known_due: i64, net_paid: i64) -> i64 {
    let diff = (net_paid as i128) - (known_due as i128);
    if diff <= 0 {
        0
    } else {
        diff.min(i64::MAX as i128) as i64
    }
}

/// Starter US estimated-tax calendar for `year` (`SPEC.md` section 15):
/// Apr 15, Jun 15, Sep 15 of `year`, and Jan 15 of `year + 1`. Amounts start empty (unknown).
pub fn starter_us_tax_installments(year: i32) -> Vec<(String, Date)> {
    vec![
        ("Q1".to_string(), Date::from_ymd(year, 4, 15)),
        ("Q2".to_string(), Date::from_ymd(year, 6, 15)),
        ("Q3".to_string(), Date::from_ymd(year, 9, 15)),
        ("Q4".to_string(), Date::from_ymd(year + 1, 1, 15)),
    ]
}

/// Computes civil months left inclusive from `(as_of_year, as_of_month)` through `latest_due`.
/// Returns `0` when `latest_due` is absent or in an earlier month.
pub fn tax_months_left(as_of_year: i32, as_of_month: u8, latest_due: Option<Date>) -> i64 {
    let Some(due) = latest_due else {
        return 0;
    };
    let diff = (i64::from(due.year()) - i64::from(as_of_year)) * 12
        + (i64::from(due.month()) - i64::from(as_of_month))
        + 1;
    diff.max(0)
}

/// Input for creating a tax year (`person_id: None` means household jointly).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewTaxYear {
    pub year: i32,
    pub person_id: Option<i64>,
    pub label: Option<String>,
    pub seed_us_quarterly: bool,
    pub notes: Option<String>,
}

/// Input for updating an existing tax year with optimistic concurrency (`expected_version`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateTaxYear {
    pub id: i64,
    pub expected_version: i64,
    pub year: i32,
    pub person_id: Option<i64>,
    pub label: Option<String>,
    pub notes: Option<String>,
}

/// Input for adding a custom installment to a tax year.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewTaxInstallment {
    pub tax_year_id: i64,
    pub period_label: String,
    pub due_date: Date,
    pub amount_due: Option<i64>,
    pub notes: Option<String>,
}

/// Input for editing an installment with optimistic concurrency (`expected_version`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateTaxInstallment {
    pub id: i64,
    pub expected_version: i64,
    pub period_label: String,
    pub due_date: Date,
    pub amount_due: Option<i64>,
    pub notes: Option<String>,
}

/// Materialized installment row with linked and spilled net allocation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TaxInstallmentRow {
    pub id: i64,
    pub tax_year_id: i64,
    pub period_label: String,
    pub due_date: Date,
    pub amount_due: Option<i64>,
    pub linked_net_minor: i64,
    pub unlinked_applied_minor: i64,
    pub allocated_net_minor: i64,
    pub remainder_minor: Option<i64>,
    pub settled: bool,
    pub notes: Option<String>,
    pub version: i64,
}

/// Input for recording a tax payment (`confirmation_number` & `eft_number` are secret).
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewTaxPayment {
    pub tax_year_id: i64,
    pub installment_id: Option<i64>,
    pub paid_on: Date,
    pub amount: i64,
    pub processor_fee: i64,
    pub method_account_id: Option<i64>,
    pub processor_name: Option<String>,
    pub site_url: Option<String>,
    pub confirmation_number: Option<String>,
    pub eft_number: Option<String>,
    pub notes: Option<String>,
}

impl fmt::Debug for NewTaxPayment {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("NewTaxPayment")
            .field("tax_year_id", &self.tax_year_id)
            .field("installment_id", &self.installment_id)
            .field("paid_on", &self.paid_on)
            .field("amount", &self.amount)
            .field("processor_fee", &self.processor_fee)
            .field("method_account_id", &self.method_account_id)
            .field("processor_name", &self.processor_name)
            .field("site_url", &self.site_url)
            .field(
                "confirmation_number",
                &self.confirmation_number.as_ref().map(|_| "[REDACTED]"),
            )
            .field("eft_number", &self.eft_number.as_ref().map(|_| "[REDACTED]"))
            .field("notes", &self.notes)
            .finish()
    }
}

/// Input for editing a tax payment with optimistic concurrency (`expected_version`).
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateTaxPayment {
    pub id: i64,
    pub expected_version: i64,
    pub installment_id: Option<i64>,
    pub paid_on: Date,
    pub amount: i64,
    pub processor_fee: i64,
    pub method_account_id: Option<i64>,
    pub processor_name: Option<String>,
    pub site_url: Option<String>,
    pub confirmation_number: Option<String>,
    pub clear_confirmation_number: bool,
    pub eft_number: Option<String>,
    pub clear_eft_number: bool,
    pub notes: Option<String>,
}

impl fmt::Debug for UpdateTaxPayment {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("UpdateTaxPayment")
            .field("id", &self.id)
            .field("expected_version", &self.expected_version)
            .field("installment_id", &self.installment_id)
            .field("paid_on", &self.paid_on)
            .field("amount", &self.amount)
            .field("processor_fee", &self.processor_fee)
            .field("method_account_id", &self.method_account_id)
            .field("processor_name", &self.processor_name)
            .field("site_url", &self.site_url)
            .field(
                "confirmation_number",
                &self.confirmation_number.as_ref().map(|_| "[REDACTED]"),
            )
            .field("clear_confirmation_number", &self.clear_confirmation_number)
            .field("eft_number", &self.eft_number.as_ref().map(|_| "[REDACTED]"))
            .field("clear_eft_number", &self.clear_eft_number)
            .field("notes", &self.notes)
            .finish()
    }
}

/// Materialized non-secret tax payment row (secrets revealed only via `Book::reveal_secret`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TaxPaymentRow {
    pub id: i64,
    pub tax_year_id: i64,
    pub installment_id: Option<i64>,
    pub installment_label: Option<String>,
    pub paid_on: Date,
    pub amount: i64,
    pub processor_fee: i64,
    pub net_minor: i64,
    #[serde(default)]
    pub total_charged_minor: i64,
    pub method_account_id: Option<i64>,
    pub method_account_name: Option<String>,
    pub processor_name: Option<String>,
    pub site_url: Option<String>,
    pub has_confirmation_number: bool,
    pub has_eft_number: bool,
    pub notes: Option<String>,
    pub version: i64,
}

/// Input for creating a pinned link (e.g. 1098-T portal, `SPEC.md` section 15).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewPinnedLink {
    pub label: String,
    pub url: String,
    pub tax_year_id: Option<i64>,
    pub person_id: Option<i64>,
    pub notes: Option<String>,
}

/// Input for editing a pinned link with optimistic concurrency (`expected_version`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdatePinnedLink {
    pub id: i64,
    pub expected_version: i64,
    pub label: String,
    pub url: String,
    pub tax_year_id: Option<i64>,
    pub person_id: Option<i64>,
    pub notes: Option<String>,
}

/// Materialized pinned link row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PinnedLinkRow {
    pub id: i64,
    pub label: String,
    pub url: String,
    pub tax_year_id: Option<i64>,
    pub person_id: Option<i64>,
    pub person_name: Option<String>,
    pub notes: Option<String>,
    pub version: i64,
}

/// Complete computed view of one tax year (`SPEC.md` section 15).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TaxYearRow {
    pub id: i64,
    pub year: i32,
    pub person_id: Option<i64>,
    pub person_name: Option<String>,
    pub label: Option<String>,
    pub notes: Option<String>,
    pub version: i64,
    pub known_due_minor: i64,
    pub total_due_minor: Option<i64>,
    pub has_unknown_installments: bool,
    pub total_gross_paid_minor: i64,
    pub total_fees_minor: i64,
    pub total_net_paid_minor: i64,
    pub remaining_due_minor: Option<i64>,
    pub year_credit_minor: i64,
    pub months_left: i64,
    pub installments: Vec<TaxInstallmentRow>,
    pub payments: Vec<TaxPaymentRow>,
    pub pinned_links: Vec<PinnedLinkRow>,
}

#[cfg(feature = "engine")]
mod engine_tax {
    use std::collections::HashMap;

    use mongreldb_kit::{Row, Transaction};
    use serde_json::{Map, Value};

    use crate::accounts::{is_card_kind, is_cash_kind};
    use crate::book::map_kit_err;
    use crate::row_util::{
        checked_i64, clean_opt, load_people_names, next_version, row_has_nonempty_str,
        row_i64 as get_i64, row_opt_date as get_date, row_opt_str as get_str, row_str,
        row_str_or_empty,
    };
    use crate::time::Date;
    use crate::{Book, BookError, ConstraintKind};

    use super::{
        allocate_unlinked, starter_us_tax_installments, tax_months_left, year_credit, Installment,
        NewPinnedLink, NewTaxInstallment, NewTaxPayment, NewTaxYear, PinnedLinkRow,
        TaxInstallmentRow, TaxPaymentRow, TaxYearRow, UpdatePinnedLink, UpdateTaxInstallment,
        UpdateTaxPayment, UpdateTaxYear,
    };

    #[derive(Debug, Clone, PartialEq, Eq)]
    pub(crate) struct TaxYearBudgetSummary {
        pub label: String,
        pub remaining_due_minor: Option<i64>,
        pub months_left: i64,
    }

    fn validate_year(year: i32) -> Result<(), BookError> {
        if !(1900..=2200).contains(&year) {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        Ok(())
    }

    struct TaxContext {
        people: HashMap<i64, String>,
        accounts: HashMap<i64, String>,
        installments_by_year: HashMap<i64, Vec<Row>>,
        payments_by_year: HashMap<i64, Vec<Row>>,
        pinned_by_year: HashMap<i64, Vec<PinnedLinkRow>>,
    }

    fn lookup_person_name(
        tx: &Transaction<'_>,
        person_id: Option<i64>,
    ) -> Result<Option<String>, BookError> {
        let Some(pid) = person_id else {
            return Ok(None);
        };
        Ok(tx
            .get_by_pk("person", &Value::from(pid))
            .map_err(map_kit_err)?
            .map(|p| row_str_or_empty(&p, "preferred_name")))
    }

    fn load_installments_by_year(
        tx: &Transaction<'_>,
        sort: bool,
    ) -> Result<HashMap<i64, Vec<Row>>, BookError> {
        let mut by_year: HashMap<i64, Vec<Row>> = HashMap::new();
        for row in tx.all_rows("tax_installment").map_err(map_kit_err)? {
            if let Some(ty_id) = get_i64(&row, "tax_year_id") {
                by_year.entry(ty_id).or_default().push(row);
            }
        }
        if sort {
            for insts in by_year.values_mut() {
                insts.sort_by_cached_key(|r| {
                    (get_date(r, "due_date"), get_i64(r, "id").unwrap_or(0))
                });
            }
        }
        Ok(by_year)
    }

    fn load_payments_by_year(tx: &Transaction<'_>) -> Result<HashMap<i64, Vec<Row>>, BookError> {
        let mut by_year: HashMap<i64, Vec<Row>> = HashMap::new();
        for row in tx.all_rows("tax_payment").map_err(map_kit_err)? {
            if let Some(ty_id) = get_i64(&row, "tax_year_id") {
                by_year.entry(ty_id).or_default().push(row);
            }
        }
        Ok(by_year)
    }

    fn load_tax_context(tx: &Transaction<'_>) -> Result<TaxContext, BookError> {
        let people = load_people_names(tx)?;

        let mut accounts = HashMap::new();
        for row in tx.all_rows("account").map_err(map_kit_err)? {
            if let Some(id) = get_i64(&row, "id") {
                accounts.insert(id, row_str_or_empty(&row, "name"));
            }
        }

        let installments_by_year = load_installments_by_year(tx, true)?;
        let payments_by_year = load_payments_by_year(tx)?;

        let mut pinned_by_year: HashMap<i64, Vec<PinnedLinkRow>> = HashMap::new();
        for row in tx.all_rows("pinned_link").map_err(map_kit_err)? {
            if let Some(ty_id) = get_i64(&row, "tax_year_id") {
                let link = build_pinned_link_row(&row, &people);
                pinned_by_year.entry(ty_id).or_default().push(link);
            }
        }
        for links in pinned_by_year.values_mut() {
            links.sort_by(|a, b| (&a.label, a.id).cmp(&(&b.label, b.id)));
        }

        Ok(TaxContext {
            people,
            accounts,
            installments_by_year,
            payments_by_year,
            pinned_by_year,
        })
    }

    /// Scoped single-year context loader avoiding full `person` and `account` table scans on
    /// single-year reads and installment writes.
    fn load_tax_context_for_year(
        tx: &Transaction<'_>,
        ty_row: &Row,
    ) -> Result<TaxContext, BookError> {
        let ty_id = get_i64(ty_row, "id").unwrap_or(0);
        let mut people = HashMap::new();
        if let Some(pid) = get_i64(ty_row, "person_id") {
            if let Some(name) = lookup_person_name(tx, Some(pid))? {
                people.insert(pid, name);
            }
        }

        let mut insts: Vec<Row> = tx
            .all_rows("tax_installment")
            .map_err(map_kit_err)?
            .into_iter()
            .filter(|r| get_i64(r, "tax_year_id") == Some(ty_id))
            .collect();
        insts.sort_by_cached_key(|r| (get_date(r, "due_date"), get_i64(r, "id").unwrap_or(0)));
        let mut installments_by_year = HashMap::new();
        if !insts.is_empty() {
            installments_by_year.insert(ty_id, insts);
        }

        let mut accounts = HashMap::new();
        let mut year_payments = Vec::new();
        for row in tx.all_rows("tax_payment").map_err(map_kit_err)? {
            if get_i64(&row, "tax_year_id") != Some(ty_id) {
                continue;
            }
            if let Some(aid) = get_i64(&row, "method_account_id") {
                if let std::collections::hash_map::Entry::Vacant(e) = accounts.entry(aid) {
                    if let Some(acc) = tx
                        .get_by_pk("account", &Value::from(aid))
                        .map_err(map_kit_err)?
                    {
                        e.insert(row_str_or_empty(&acc, "name"));
                    }
                }
            }
            year_payments.push(row);
        }
        let mut payments_by_year = HashMap::new();
        if !year_payments.is_empty() {
            payments_by_year.insert(ty_id, year_payments);
        }

        let mut links = Vec::new();
        for row in tx.all_rows("pinned_link").map_err(map_kit_err)? {
            if get_i64(&row, "tax_year_id") != Some(ty_id) {
                continue;
            }
            if let Some(pid) = get_i64(&row, "person_id") {
                if let std::collections::hash_map::Entry::Vacant(e) = people.entry(pid) {
                    if let Some(name) = lookup_person_name(tx, Some(pid))? {
                        e.insert(name);
                    }
                }
            }
            links.push(build_pinned_link_row(&row, &people));
        }
        links.sort_by(|a, b| (&a.label, a.id).cmp(&(&b.label, b.id)));
        let mut pinned_by_year = HashMap::new();
        if !links.is_empty() {
            pinned_by_year.insert(ty_id, links);
        }

        Ok(TaxContext {
            people,
            accounts,
            installments_by_year,
            payments_by_year,
            pinned_by_year,
        })
    }

    fn build_pinned_link_row_with_name(row: &Row, person_name: Option<String>) -> PinnedLinkRow {
        PinnedLinkRow {
            id: get_i64(row, "id").unwrap_or(0),
            label: get_str(row, "label").unwrap_or_default(),
            url: get_str(row, "url").unwrap_or_default(),
            tax_year_id: get_i64(row, "tax_year_id"),
            person_id: get_i64(row, "person_id"),
            person_name,
            notes: get_str(row, "notes"),
            version: get_i64(row, "version").unwrap_or(1),
        }
    }

    fn build_pinned_link_row(row: &Row, people: &HashMap<i64, String>) -> PinnedLinkRow {
        let person_name = get_i64(row, "person_id").and_then(|pid| people.get(&pid).cloned());
        build_pinned_link_row_with_name(row, person_name)
    }

    fn build_single_tax_payment_row(
        prow: &Row,
        tax_year_id: i64,
        installment_label: Option<String>,
        method_account_name: Option<String>,
    ) -> Result<TaxPaymentRow, BookError> {
        let paid_on = get_date(prow, "paid_on")
            .ok_or_else(|| BookError::Other("tax_payment.paid_on missing".into()))?;
        let amount = get_i64(prow, "amount").unwrap_or(0);
        let fee = get_i64(prow, "processor_fee").unwrap_or(0);
        let net = amount;
        let total_charged_minor = checked_i64((amount as i128) + (fee as i128))?;
        Ok(TaxPaymentRow {
            id: get_i64(prow, "id").unwrap_or(0),
            tax_year_id,
            installment_id: get_i64(prow, "installment_id"),
            installment_label,
            paid_on,
            amount,
            processor_fee: fee,
            net_minor: net,
            total_charged_minor,
            method_account_id: get_i64(prow, "method_account_id"),
            method_account_name,
            processor_name: get_str(prow, "processor_name"),
            site_url: get_str(prow, "site_url"),
            has_confirmation_number: row_has_nonempty_str(prow, "confirmation_number"),
            has_eft_number: row_has_nonempty_str(prow, "eft_number"),
            notes: get_str(prow, "notes"),
            version: get_i64(prow, "version").unwrap_or(1),
        })
    }

    fn build_tax_year_row(
        ty_row: &Row,
        ctx: &TaxContext,
        as_of_year: i32,
        as_of_month: u8,
    ) -> Result<TaxYearRow, BookError> {
        let id = get_i64(ty_row, "id").unwrap_or(0);
        let year = get_i64(ty_row, "year").unwrap_or(0) as i32;
        let person_id = get_i64(ty_row, "person_id");
        let person_name = person_id.and_then(|pid| ctx.people.get(&pid).cloned());
        let label = get_str(ty_row, "label");
        let notes = get_str(ty_row, "notes");
        let version = get_i64(ty_row, "version").unwrap_or(1);

        let raw_insts = ctx
            .installments_by_year
            .get(&id)
            .map(Vec::as_slice)
            .unwrap_or(&[]);

        let mut inst_labels: HashMap<i64, String> = HashMap::with_capacity(raw_insts.len());
        for r in raw_insts {
            if let Some(iid) = get_i64(r, "id") {
                inst_labels.insert(iid, get_str(r, "period_label").unwrap_or_default());
            }
        }

        let raw_payments = ctx
            .payments_by_year
            .get(&id)
            .map(Vec::as_slice)
            .unwrap_or(&[]);
        let mut payments = Vec::with_capacity(raw_payments.len());
        let mut linked_net_by_inst: HashMap<i64, i128> = HashMap::new();
        let mut unlinked_net_total: i128 = 0;
        let mut total_gross: i128 = 0;
        let mut total_fees: i128 = 0;
        let mut total_net: i128 = 0;

        for prow in raw_payments {
            let pid = get_i64(prow, "id").unwrap_or(0);
            let inst_id = get_i64(prow, "installment_id");
            let paid_on = get_date(prow, "paid_on")
                .ok_or_else(|| BookError::Other("tax_payment.paid_on missing".into()))?;
            let amount = get_i64(prow, "amount").unwrap_or(0);
            let fee = get_i64(prow, "processor_fee").unwrap_or(0);
            let net = amount;
            let total_charged_minor = checked_i64((amount as i128) + (fee as i128))?;
            total_gross += total_charged_minor as i128;
            total_fees += fee as i128;
            total_net += net as i128;

            if let Some(iid) = inst_id {
                *linked_net_by_inst.entry(iid).or_default() += net as i128;
            } else {
                unlinked_net_total += net as i128;
            }

            let method_account_id = get_i64(prow, "method_account_id");
            let method_account_name = method_account_id
                .and_then(|aid| ctx.accounts.get(&aid))
                .cloned();
            let has_confirmation_number = row_has_nonempty_str(prow, "confirmation_number");
            let has_eft_number = row_has_nonempty_str(prow, "eft_number");

            payments.push(TaxPaymentRow {
                id: pid,
                tax_year_id: id,
                installment_id: inst_id,
                installment_label: inst_id.and_then(|iid| inst_labels.get(&iid).cloned()),
                paid_on,
                amount,
                processor_fee: fee,
                net_minor: net,
                total_charged_minor,
                method_account_id,
                method_account_name,
                processor_name: get_str(prow, "processor_name"),
                site_url: get_str(prow, "site_url"),
                has_confirmation_number,
                has_eft_number,
                notes: get_str(prow, "notes"),
                version: get_i64(prow, "version").unwrap_or(1),
            });
        }
        payments.sort_by(|a, b| b.paid_on.cmp(&a.paid_on).then_with(|| b.id.cmp(&a.id)));

        // Allocate linked + unlinked net payments across installments via `allocate_unlinked`.
        let mut calc: Vec<Installment> = Vec::with_capacity(raw_insts.len());
        let mut direct_nets: Vec<i64> = Vec::with_capacity(raw_insts.len());
        let mut known_due_sum: i128 = 0;
        let mut has_unknown_installments = false;
        let mut latest_due: Option<Date> = None;

        for r in raw_insts {
            let iid = get_i64(r, "id").unwrap_or(0);
            let due = get_date(r, "due_date")
                .ok_or_else(|| BookError::Other("tax_installment.due_date missing".into()))?;
            latest_due = Some(match latest_due {
                Some(prev) if prev >= due => prev,
                _ => due,
            });
            let amount_due = get_i64(r, "amount_due");
            match amount_due {
                Some(d) => known_due_sum += d as i128,
                None => has_unknown_installments = true,
            }
            let direct_net = checked_i64(linked_net_by_inst.get(&iid).copied().unwrap_or(0))?;
            direct_nets.push(direct_net);
            calc.push(Installment {
                due,
                amount_due,
                linked_net: direct_net,
            });
        }

        let unlinked_i64 = checked_i64(unlinked_net_total)?;
        allocate_unlinked(&mut calc, unlinked_i64);

        let mut installments = Vec::with_capacity(raw_insts.len());
        for (idx, r) in raw_insts.iter().enumerate() {
            let iid = get_i64(r, "id").unwrap_or(0);
            let direct_net = direct_nets[idx];
            let allocated = calc[idx].linked_net;
            let unlinked_applied = checked_i64((allocated as i128) - (direct_net as i128))?;
            let amount_due = calc[idx].amount_due;
            let (remainder_minor, settled) = match amount_due {
                None => (None, false),
                Some(due) => {
                    let rem = ((due as i128) - (allocated as i128)).max(0);
                    (Some(checked_i64(rem)?), allocated >= due)
                }
            };
            installments.push(TaxInstallmentRow {
                id: iid,
                tax_year_id: id,
                period_label: get_str(r, "period_label").unwrap_or_default(),
                due_date: calc[idx].due,
                amount_due,
                linked_net_minor: direct_net,
                unlinked_applied_minor: unlinked_applied,
                allocated_net_minor: allocated,
                remainder_minor,
                settled,
                notes: get_str(r, "notes"),
                version: get_i64(r, "version").unwrap_or(1),
            });
        }

        let known_due_minor = checked_i64(known_due_sum)?;
        let total_gross_paid_minor = checked_i64(total_gross)?;
        let total_fees_minor = checked_i64(total_fees)?;
        let total_net_paid_minor = checked_i64(total_net)?;
        let total_due_minor = if has_unknown_installments {
            None
        } else {
            Some(known_due_minor)
        };
        let year_credit_minor = year_credit(known_due_minor, total_net_paid_minor);
        let remaining_due_minor = if has_unknown_installments {
            None
        } else {
            let rem = ((known_due_minor as i128) - (total_net_paid_minor as i128)).max(0);
            Some(checked_i64(rem)?)
        };
        let months_left = tax_months_left(as_of_year, as_of_month, latest_due);
        let pinned_links = ctx.pinned_by_year.get(&id).cloned().unwrap_or_default();

        Ok(TaxYearRow {
            id,
            year,
            person_id,
            person_name,
            label,
            notes,
            version,
            known_due_minor,
            total_due_minor,
            has_unknown_installments,
            total_gross_paid_minor,
            total_fees_minor,
            total_net_paid_minor,
            remaining_due_minor,
            year_credit_minor,
            months_left,
            installments,
            payments,
            pinned_links,
        })
    }

    /// Pre-loaded tax data for budget-line summary evaluation (scans `tax_year`, `tax_installment`,
    /// `tax_payment` ONCE per `budget_view` instead of N+1 6-table scans).
    pub(crate) struct TaxBudgetContext {
        primary_tax_year_by_year: HashMap<i32, Row>,
        installments_by_year: HashMap<i64, Vec<Row>>,
        payments_by_year: HashMap<i64, Vec<Row>>,
    }

    pub(crate) fn load_tax_budget_context_in_txn(
        tx: &Transaction<'_>,
    ) -> Result<TaxBudgetContext, BookError> {
        let mut primary_tax_year_by_year: HashMap<i32, Row> = HashMap::new();
        for row in tx.all_rows("tax_year").map_err(map_kit_err)? {
            let Some(year) = get_i64(&row, "year").map(|v| v as i32) else {
                continue;
            };
            let key = (
                if get_i64(&row, "person_id").is_none() {
                    0u8
                } else {
                    1u8
                },
                get_i64(&row, "id").unwrap_or(0),
            );
            let replace = match primary_tax_year_by_year.get(&year) {
                None => true,
                Some(prev) => {
                    let prev_key = (
                        if get_i64(prev, "person_id").is_none() {
                            0u8
                        } else {
                            1u8
                        },
                        get_i64(prev, "id").unwrap_or(0),
                    );
                    key < prev_key
                }
            };
            if replace {
                primary_tax_year_by_year.insert(year, row);
            }
        }

        let installments_by_year = load_installments_by_year(tx, false)?;
        let payments_by_year = load_payments_by_year(tx)?;

        Ok(TaxBudgetContext {
            primary_tax_year_by_year,
            installments_by_year,
            payments_by_year,
        })
    }

    pub(crate) fn tax_year_budget_summary_from_ctx(
        ctx: &TaxBudgetContext,
        year: i32,
        as_of_year: i32,
        as_of_month: u8,
    ) -> Result<Option<TaxYearBudgetSummary>, BookError> {
        let Some(ty_row) = ctx.primary_tax_year_by_year.get(&year) else {
            return Ok(None);
        };
        let id = get_i64(ty_row, "id").unwrap_or(0);
        let label = get_str(ty_row, "label").unwrap_or_else(|| format!("Tax year {year}"));

        let mut known_due_sum: i128 = 0;
        let mut has_unknown_installments = false;
        let mut latest_due: Option<Date> = None;
        if let Some(insts) = ctx.installments_by_year.get(&id) {
            for r in insts {
                let due = get_date(r, "due_date")
                    .ok_or_else(|| BookError::Other("tax_installment.due_date missing".into()))?;
                latest_due = Some(match latest_due {
                    Some(prev) if prev >= due => prev,
                    _ => due,
                });
                match get_i64(r, "amount_due") {
                    Some(d) => known_due_sum += d as i128,
                    None => has_unknown_installments = true,
                }
            }
        }

        let mut total_net: i128 = 0;
        if let Some(payments) = ctx.payments_by_year.get(&id) {
            for prow in payments {
                let amount = get_i64(prow, "amount").unwrap_or(0);
                total_net += amount as i128;
            }
        }

        let known_due_minor = checked_i64(known_due_sum)?;
        let total_net_paid_minor = checked_i64(total_net)?;
        let remaining_due_minor = if has_unknown_installments {
            None
        } else {
            let rem = ((known_due_minor as i128) - (total_net_paid_minor as i128)).max(0);
            Some(checked_i64(rem)?)
        };
        let months_left = tax_months_left(as_of_year, as_of_month, latest_due);

        Ok(Some(TaxYearBudgetSummary {
            label,
            remaining_due_minor,
            months_left,
        }))
    }

    /// Lightweight tax-installment deadline summary for `agenda_view` (scans only `tax_year`,
    /// `tax_installment`, `tax_payment` once and reuses pre-loaded `people`).
    pub(crate) struct AgendaTaxInstallment {
        pub id: i64,
        pub year: i32,
        pub label: Option<String>,
        pub person_id: Option<i64>,
        pub person_name: Option<String>,
        pub period_label: String,
        pub due_date: Date,
        pub remainder_minor: Option<i64>,
        pub settled: bool,
    }

    pub(crate) fn compute_agenda_tax_installments_in_txn(
        tx: &Transaction<'_>,
        people: &HashMap<i64, String>,
    ) -> Result<Vec<AgendaTaxInstallment>, BookError> {
        let ty_rows = tx.all_rows("tax_year").map_err(map_kit_err)?;
        if ty_rows.is_empty() {
            return Ok(Vec::new());
        }

        let mut installments_by_year = load_installments_by_year(tx, true)?;
        let payments_by_year = load_payments_by_year(tx)?;

        let mut out = Vec::new();
        for ty_row in ty_rows {
            let id = get_i64(&ty_row, "id").unwrap_or(0);
            let Some(raw_insts) = installments_by_year.remove(&id) else {
                continue;
            };
            if raw_insts.is_empty() {
                continue;
            }
            let year = get_i64(&ty_row, "year").unwrap_or(0) as i32;
            let person_id = get_i64(&ty_row, "person_id");
            let person_name = person_id.and_then(|pid| people.get(&pid).cloned());
            let label = get_str(&ty_row, "label");

            let mut linked_net_by_inst: HashMap<i64, i128> = HashMap::new();
            let mut unlinked_net_total: i128 = 0;
            if let Some(raw_payments) = payments_by_year.get(&id) {
                for prow in raw_payments {
                    let amount = get_i64(prow, "amount").unwrap_or(0);
                    let net = amount;
                    if let Some(iid) = get_i64(prow, "installment_id") {
                        *linked_net_by_inst.entry(iid).or_default() += net as i128;
                    } else {
                        unlinked_net_total += net as i128;
                    }
                }
            }

            let mut calc: Vec<Installment> = Vec::with_capacity(raw_insts.len());
            for r in &raw_insts {
                let iid = get_i64(r, "id").unwrap_or(0);
                let due = get_date(r, "due_date")
                    .ok_or_else(|| BookError::Other("tax_installment.due_date missing".into()))?;
                let amount_due = get_i64(r, "amount_due");
                let direct_net = checked_i64(linked_net_by_inst.get(&iid).copied().unwrap_or(0))?;
                calc.push(Installment {
                    due,
                    amount_due,
                    linked_net: direct_net,
                });
            }
            let unlinked_i64 = checked_i64(unlinked_net_total)?;
            allocate_unlinked(&mut calc, unlinked_i64);

            for (idx, r) in raw_insts.iter().enumerate() {
                let iid = get_i64(r, "id").unwrap_or(0);
                let allocated = calc[idx].linked_net;
                let (remainder_minor, settled) = match calc[idx].amount_due {
                    None => (None, false),
                    Some(due) => {
                        let rem = ((due as i128) - (allocated as i128)).max(0);
                        (Some(checked_i64(rem)?), allocated >= due)
                    }
                };
                out.push(AgendaTaxInstallment {
                    id: iid,
                    year,
                    label: label.clone(),
                    person_id,
                    person_name: person_name.clone(),
                    period_label: get_str(r, "period_label").unwrap_or_default(),
                    due_date: calc[idx].due,
                    remainder_minor,
                    settled,
                });
            }
        }
        Ok(out)
    }

    fn validate_payment_method_account(
        tx: &Transaction<'_>,
        method_account_id: Option<i64>,
    ) -> Result<Option<String>, BookError> {
        let Some(acc_id) = method_account_id else {
            return Ok(None);
        };
        let acc = tx
            .get_by_pk("account", &Value::from(acc_id))
            .map_err(map_kit_err)?
            .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
        let kind = row_str(&acc, "kind").unwrap_or_default();
        if !is_cash_kind(kind) && !is_card_kind(kind) {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        Ok(Some(row_str_or_empty(&acc, "name")))
    }

    impl Book {
        /// Creates a tax year (household joint when `person_id` is `None`) and optionally seeds
        /// the starter US quarterly estimated-tax calendar with empty (unknown) amounts due.
        pub fn create_tax_year(&mut self, input: NewTaxYear) -> Result<TaxYearRow, BookError> {
            validate_year(input.year)?;
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;

            let mut people = HashMap::new();
            if let Some(pid) = input.person_id {
                let p = tx
                    .get_by_pk("person", &Value::from(pid))
                    .map_err(map_kit_err)?
                    .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                people.insert(pid, row_str_or_empty(&p, "preferred_name"));
            }

            // Enforce uniqueness of `(year, person_id)` including NULL (household joint).
            for row in tx.all_rows("tax_year").map_err(map_kit_err)? {
                if get_i64(&row, "year") == Some(i64::from(input.year))
                    && get_i64(&row, "person_id") == input.person_id
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Duplicate));
                }
            }

            let mut rec = Map::new();
            rec.insert("year".to_string(), Value::from(input.year));
            rec.insert(
                "person_id".to_string(),
                input.person_id.map_or(Value::Null, Value::from),
            );
            rec.insert(
                "label".to_string(),
                clean_opt(input.label).map_or(Value::Null, Value::from),
            );
            rec.insert(
                "notes".to_string(),
                clean_opt(input.notes).map_or(Value::Null, Value::from),
            );
            rec.insert("version".to_string(), Value::from(1));

            let inserted = tx.insert("tax_year", rec).map_err(map_kit_err)?;
            let ty_id = get_i64(&inserted, "id")
                .ok_or_else(|| BookError::Other("tax_year id missing".into()))?;

            let mut seeded_insts = Vec::new();
            if input.seed_us_quarterly {
                for (period_label, due_date) in starter_us_tax_installments(input.year) {
                    let mut inst = Map::new();
                    inst.insert("tax_year_id".to_string(), Value::from(ty_id));
                    inst.insert("period_label".to_string(), Value::from(period_label));
                    inst.insert("due_date".to_string(), Value::from(due_date.to_string()));
                    inst.insert("amount_due".to_string(), Value::Null);
                    inst.insert("version".to_string(), Value::from(1));
                    seeded_insts.push(tx.insert("tax_installment", inst).map_err(map_kit_err)?);
                }
            }

            let mut installments_by_year = HashMap::new();
            if !seeded_insts.is_empty() {
                installments_by_year.insert(ty_id, seeded_insts);
            }
            let ctx = TaxContext {
                people,
                accounts: HashMap::new(),
                installments_by_year,
                payments_by_year: HashMap::new(),
                pinned_by_year: HashMap::new(),
            };
            let out = build_tax_year_row(&inserted, &ctx, today.year(), today.month())?;
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Updates an existing tax year (`year`, `person_id`, `label`, `notes`) with optimistic
        /// concurrency (`expected_version`) and `(year, person_id)` uniqueness enforcement.
        pub fn update_tax_year(&mut self, input: UpdateTaxYear) -> Result<TaxYearRow, BookError> {
            validate_year(input.year)?;
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;

            let existing = tx
                .get_by_pk("tax_year", &Value::from(input.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("tax_year {} not found", input.id)))?;
            let current_version = get_i64(&existing, "version").unwrap_or(1);
            if current_version != input.expected_version {
                return Err(BookError::Conflict);
            }

            if let Some(pid) = input.person_id {
                if tx
                    .get_by_pk("person", &Value::from(pid))
                    .map_err(map_kit_err)?
                    .is_none()
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
                }
            }

            for row in tx.all_rows("tax_year").map_err(map_kit_err)? {
                if get_i64(&row, "id") == Some(input.id) {
                    continue;
                }
                if get_i64(&row, "year") == Some(i64::from(input.year))
                    && get_i64(&row, "person_id") == input.person_id
                {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Duplicate));
                }
            }

            let next_ver = next_version(current_version)?;
            let mut patch = Map::new();
            patch.insert("year".to_string(), Value::from(input.year));
            patch.insert(
                "person_id".to_string(),
                input.person_id.map_or(Value::Null, Value::from),
            );
            patch.insert(
                "label".to_string(),
                clean_opt(input.label).map_or(Value::Null, Value::from),
            );
            patch.insert(
                "notes".to_string(),
                clean_opt(input.notes).map_or(Value::Null, Value::from),
            );
            patch.insert("version".to_string(), Value::from(next_ver));

            let updated = tx
                .update("tax_year", &Value::from(input.id), patch)
                .map_err(map_kit_err)?;
            let ctx = load_tax_context_for_year(&tx, &updated)?;
            let out = build_tax_year_row(&updated, &ctx, today.year(), today.month())?;
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Deletes a tax year along with its child installments, payments, and pinned links.
        pub fn delete_tax_year(&mut self, id: i64) -> Result<(), BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            for row in tx.all_rows("tax_payment").map_err(map_kit_err)? {
                if get_i64(&row, "tax_year_id") == Some(id) {
                    if let Some(pid) = get_i64(&row, "id") {
                        crate::custom::delete_record_sidecars_in_txn(&mut tx, "tax_payment", pid)?;
                        tx.delete("tax_payment", &Value::from(pid))
                            .map_err(map_kit_err)?;
                    }
                }
            }
            for row in tx.all_rows("tax_installment").map_err(map_kit_err)? {
                if get_i64(&row, "tax_year_id") == Some(id) {
                    if let Some(iid) = get_i64(&row, "id") {
                        crate::custom::delete_record_sidecars_in_txn(
                            &mut tx,
                            "tax_installment",
                            iid,
                        )?;
                        tx.delete("tax_installment", &Value::from(iid))
                            .map_err(map_kit_err)?;
                    }
                }
            }
            for row in tx.all_rows("pinned_link").map_err(map_kit_err)? {
                if get_i64(&row, "tax_year_id") == Some(id) {
                    if let Some(lid) = get_i64(&row, "id") {
                        crate::custom::delete_record_sidecars_in_txn(&mut tx, "pinned_link", lid)?;
                        tx.delete("pinned_link", &Value::from(lid))
                            .map_err(map_kit_err)?;
                    }
                }
            }
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "tax_year", id)?;
            tx.delete("tax_year", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }

        /// Lists all tax years ordered newest year first.
        pub fn list_tax_years(&self) -> Result<Vec<TaxYearRow>, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;
            let tx = db.begin().map_err(map_kit_err)?;
            let ctx = load_tax_context(&tx)?;
            let mut out = Vec::new();
            for row in tx.all_rows("tax_year").map_err(map_kit_err)? {
                out.push(build_tax_year_row(&row, &ctx, today.year(), today.month())?);
            }
            out.sort_by(|a, b| {
                b.year
                    .cmp(&a.year)
                    .then_with(|| a.person_id.cmp(&b.person_id))
                    .then_with(|| a.id.cmp(&b.id))
            });
            Ok(out)
        }

        /// Loads one computed tax year by id.
        pub fn get_tax_year(&self, id: i64) -> Result<TaxYearRow, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;
            let tx = db.begin().map_err(map_kit_err)?;
            let row = tx
                .get_by_pk("tax_year", &Value::from(id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("tax_year {id} not found")))?;
            let ctx = load_tax_context_for_year(&tx, &row)?;
            build_tax_year_row(&row, &ctx, today.year(), today.month())
        }

        /// Adds a new installment to an existing tax year.
        pub fn add_tax_installment(
            &mut self,
            input: NewTaxInstallment,
        ) -> Result<TaxInstallmentRow, BookError> {
            if input.period_label.trim().is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            if let Some(due) = input.amount_due {
                if due < 0 {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
            }
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            let ty_row = tx
                .get_by_pk("tax_year", &Value::from(input.tax_year_id))
                .map_err(map_kit_err)?
                .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;

            let mut rec = Map::new();
            rec.insert("tax_year_id".to_string(), Value::from(input.tax_year_id));
            rec.insert(
                "period_label".to_string(),
                Value::from(input.period_label.trim()),
            );
            rec.insert(
                "due_date".to_string(),
                Value::from(input.due_date.to_string()),
            );
            rec.insert(
                "amount_due".to_string(),
                input.amount_due.map_or(Value::Null, Value::from),
            );
            rec.insert(
                "notes".to_string(),
                clean_opt(input.notes).map_or(Value::Null, Value::from),
            );
            rec.insert("version".to_string(), Value::from(1));

            let inserted = tx.insert("tax_installment", rec).map_err(map_kit_err)?;
            let id = get_i64(&inserted, "id")
                .ok_or_else(|| BookError::Other("tax_installment id missing".into()))?;
            let ctx = load_tax_context_for_year(&tx, &ty_row)?;
            let ty = build_tax_year_row(&ty_row, &ctx, today.year(), today.month())?;
            let row = ty
                .installments
                .into_iter()
                .find(|i| i.id == id)
                .ok_or_else(|| BookError::Other("inserted tax_installment missing".into()))?;
            tx.commit().map_err(map_kit_err)?;
            Ok(row)
        }

        /// Updates an existing installment with optimistic concurrency (`expected_version`).
        pub fn update_tax_installment(
            &mut self,
            input: UpdateTaxInstallment,
        ) -> Result<TaxInstallmentRow, BookError> {
            if input.period_label.trim().is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            if let Some(due) = input.amount_due {
                if due < 0 {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
            }
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            let existing = tx
                .get_by_pk("tax_installment", &Value::from(input.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| {
                    BookError::Other(format!("tax_installment {} not found", input.id))
                })?;
            let current_version = get_i64(&existing, "version").unwrap_or(1);
            if current_version != input.expected_version {
                return Err(BookError::Conflict);
            }
            let tax_year_id = get_i64(&existing, "tax_year_id")
                .ok_or_else(|| BookError::Other("tax_installment.tax_year_id missing".into()))?;
            let ty_row = tx
                .get_by_pk("tax_year", &Value::from(tax_year_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("tax_year {tax_year_id} not found")))?;

            let mut patch = Map::new();
            patch.insert(
                "period_label".to_string(),
                Value::from(input.period_label.trim()),
            );
            patch.insert(
                "due_date".to_string(),
                Value::from(input.due_date.to_string()),
            );
            patch.insert(
                "amount_due".to_string(),
                input.amount_due.map_or(Value::Null, Value::from),
            );
            patch.insert(
                "notes".to_string(),
                clean_opt(input.notes).map_or(Value::Null, Value::from),
            );
            patch.insert(
                "version".to_string(),
                Value::from(next_version(current_version)?),
            );

            tx.update("tax_installment", &Value::from(input.id), patch)
                .map_err(map_kit_err)?;
            let ctx = load_tax_context_for_year(&tx, &ty_row)?;
            let ty = build_tax_year_row(&ty_row, &ctx, today.year(), today.month())?;
            let row = ty
                .installments
                .into_iter()
                .find(|i| i.id == input.id)
                .ok_or_else(|| BookError::Other("updated tax_installment missing".into()))?;
            tx.commit().map_err(map_kit_err)?;
            Ok(row)
        }

        /// Deletes an installment (fails with FK restrict if payments are linked directly to it).
        pub fn delete_tax_installment(&mut self, id: i64) -> Result<(), BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "tax_installment", id)?;
            tx.delete("tax_installment", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }

        /// Records a tax payment (`amount > 0`, `processor_fee >= 0`, `amount + processor_fee`
        /// fits in `i64`, encrypted `confirmation_number` and `eft_number`).
        pub fn add_tax_payment(
            &mut self,
            input: NewTaxPayment,
        ) -> Result<TaxPaymentRow, BookError> {
            if input.amount <= 0
                || input.processor_fee < 0
                || checked_i64((input.amount as i128) + (input.processor_fee as i128)).is_err()
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;

            if tx
                .get_by_pk("tax_year", &Value::from(input.tax_year_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
            }

            let installment_label = if let Some(iid) = input.installment_id {
                let inst = tx
                    .get_by_pk("tax_installment", &Value::from(iid))
                    .map_err(map_kit_err)?
                    .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                if get_i64(&inst, "tax_year_id") != Some(input.tax_year_id) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                Some(row_str_or_empty(&inst, "period_label"))
            } else {
                None
            };
            let method_account_name =
                validate_payment_method_account(&tx, input.method_account_id)?;

            let mut rec = Map::new();
            rec.insert("tax_year_id".to_string(), Value::from(input.tax_year_id));
            rec.insert(
                "installment_id".to_string(),
                input.installment_id.map_or(Value::Null, Value::from),
            );
            rec.insert(
                "paid_on".to_string(),
                Value::from(input.paid_on.to_string()),
            );
            rec.insert("amount".to_string(), Value::from(input.amount));
            rec.insert(
                "processor_fee".to_string(),
                Value::from(input.processor_fee),
            );
            rec.insert(
                "method_account_id".to_string(),
                input.method_account_id.map_or(Value::Null, Value::from),
            );
            rec.insert(
                "processor_name".to_string(),
                clean_opt(input.processor_name).map_or(Value::Null, Value::from),
            );
            rec.insert(
                "site_url".to_string(),
                clean_opt(input.site_url).map_or(Value::Null, Value::from),
            );
            rec.insert(
                "confirmation_number".to_string(),
                clean_opt(input.confirmation_number).map_or(Value::Null, Value::from),
            );
            rec.insert(
                "eft_number".to_string(),
                clean_opt(input.eft_number).map_or(Value::Null, Value::from),
            );
            rec.insert(
                "notes".to_string(),
                clean_opt(input.notes).map_or(Value::Null, Value::from),
            );
            rec.insert("version".to_string(), Value::from(1));

            let inserted = tx.insert("tax_payment", rec).map_err(map_kit_err)?;
            let row = build_single_tax_payment_row(
                &inserted,
                input.tax_year_id,
                installment_label,
                method_account_name,
            )?;
            tx.commit().map_err(map_kit_err)?;
            Ok(row)
        }

        /// Updates an existing tax payment with optimistic concurrency (`expected_version`).
        pub fn update_tax_payment(
            &mut self,
            input: UpdateTaxPayment,
        ) -> Result<TaxPaymentRow, BookError> {
            if input.amount <= 0
                || input.processor_fee < 0
                || checked_i64((input.amount as i128) + (input.processor_fee as i128)).is_err()
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;

            let existing = tx
                .get_by_pk("tax_payment", &Value::from(input.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("tax_payment {} not found", input.id)))?;
            let current_version = get_i64(&existing, "version").unwrap_or(1);
            if current_version != input.expected_version {
                return Err(BookError::Conflict);
            }
            let tax_year_id = get_i64(&existing, "tax_year_id")
                .ok_or_else(|| BookError::Other("tax_payment.tax_year_id missing".into()))?;
            if tx
                .get_by_pk("tax_year", &Value::from(tax_year_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("tax_year {tax_year_id} not found")));
            }

            let installment_label = if let Some(iid) = input.installment_id {
                let inst = tx
                    .get_by_pk("tax_installment", &Value::from(iid))
                    .map_err(map_kit_err)?
                    .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                if get_i64(&inst, "tax_year_id") != Some(tax_year_id) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                Some(row_str_or_empty(&inst, "period_label"))
            } else {
                None
            };
            let method_account_name =
                validate_payment_method_account(&tx, input.method_account_id)?;

            let mut patch = Map::new();
            patch.insert(
                "installment_id".to_string(),
                input.installment_id.map_or(Value::Null, Value::from),
            );
            patch.insert(
                "paid_on".to_string(),
                Value::from(input.paid_on.to_string()),
            );
            patch.insert("amount".to_string(), Value::from(input.amount));
            patch.insert(
                "processor_fee".to_string(),
                Value::from(input.processor_fee),
            );
            patch.insert(
                "method_account_id".to_string(),
                input.method_account_id.map_or(Value::Null, Value::from),
            );
            patch.insert(
                "processor_name".to_string(),
                clean_opt(input.processor_name).map_or(Value::Null, Value::from),
            );
            patch.insert(
                "site_url".to_string(),
                clean_opt(input.site_url).map_or(Value::Null, Value::from),
            );
            if input.clear_confirmation_number {
                patch.insert("confirmation_number".to_string(), Value::Null);
            } else if let Some(conf) = clean_opt(input.confirmation_number) {
                patch.insert("confirmation_number".to_string(), Value::from(conf));
            }
            if input.clear_eft_number {
                patch.insert("eft_number".to_string(), Value::Null);
            } else if let Some(eft) = clean_opt(input.eft_number) {
                patch.insert("eft_number".to_string(), Value::from(eft));
            }
            patch.insert(
                "notes".to_string(),
                clean_opt(input.notes).map_or(Value::Null, Value::from),
            );
            patch.insert(
                "version".to_string(),
                Value::from(next_version(current_version)?),
            );

            let updated = tx
                .update("tax_payment", &Value::from(input.id), patch)
                .map_err(map_kit_err)?;
            let row = build_single_tax_payment_row(
                &updated,
                tax_year_id,
                installment_label,
                method_account_name,
            )?;
            tx.commit().map_err(map_kit_err)?;
            Ok(row)
        }

        /// Deletes a tax payment by id.
        pub fn delete_tax_payment(&mut self, id: i64) -> Result<(), BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "tax_payment", id)?;
            tx.delete("tax_payment", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }

        /// Lists pinned links, optionally filtered by `tax_year_id`.
        pub fn list_pinned_links(
            &self,
            tax_year_id: Option<i64>,
        ) -> Result<Vec<PinnedLinkRow>, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let tx = db.begin().map_err(map_kit_err)?;
            let people = load_people_names(&tx)?;
            let mut out = Vec::new();
            for row in tx.all_rows("pinned_link").map_err(map_kit_err)? {
                if let Some(filter_ty) = tax_year_id {
                    if get_i64(&row, "tax_year_id") != Some(filter_ty) {
                        continue;
                    }
                }
                out.push(build_pinned_link_row(&row, &people));
            }
            out.sort_by(|a, b| (&a.label, a.id).cmp(&(&b.label, b.id)));
            Ok(out)
        }

        /// Creates a pinned link (e.g., 1098-T college portal, `SPEC.md` section 15).
        pub fn create_pinned_link(
            &mut self,
            input: NewPinnedLink,
        ) -> Result<PinnedLinkRow, BookError> {
            let url = crate::validate_http_url(&input.url)?;
            if input.label.trim().is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            let mut rec = Map::new();
            rec.insert("label".to_string(), Value::from(input.label.trim()));
            rec.insert("url".to_string(), Value::from(url));
            rec.insert(
                "tax_year_id".to_string(),
                input.tax_year_id.map_or(Value::Null, Value::from),
            );
            rec.insert(
                "person_id".to_string(),
                input.person_id.map_or(Value::Null, Value::from),
            );
            rec.insert(
                "notes".to_string(),
                clean_opt(input.notes).map_or(Value::Null, Value::from),
            );
            rec.insert("version".to_string(), Value::from(1));

            let inserted = tx.insert("pinned_link", rec).map_err(map_kit_err)?;
            let person_name = lookup_person_name(&tx, input.person_id)?;
            let out = build_pinned_link_row_with_name(&inserted, person_name);
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Updates an existing pinned link with optimistic concurrency (`expected_version`).
        pub fn update_pinned_link(
            &mut self,
            input: UpdatePinnedLink,
        ) -> Result<PinnedLinkRow, BookError> {
            let url = crate::validate_http_url(&input.url)?;
            if input.label.trim().is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            let existing = tx
                .get_by_pk("pinned_link", &Value::from(input.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("pinned_link {} not found", input.id)))?;
            let current_version = get_i64(&existing, "version").unwrap_or(1);
            if current_version != input.expected_version {
                return Err(BookError::Conflict);
            }

            let mut patch = Map::new();
            patch.insert("label".to_string(), Value::from(input.label.trim()));
            patch.insert("url".to_string(), Value::from(url));
            patch.insert(
                "tax_year_id".to_string(),
                input.tax_year_id.map_or(Value::Null, Value::from),
            );
            patch.insert(
                "person_id".to_string(),
                input.person_id.map_or(Value::Null, Value::from),
            );
            patch.insert(
                "notes".to_string(),
                clean_opt(input.notes).map_or(Value::Null, Value::from),
            );
            patch.insert(
                "version".to_string(),
                Value::from(next_version(current_version)?),
            );

            let updated = tx
                .update("pinned_link", &Value::from(input.id), patch)
                .map_err(map_kit_err)?;
            let person_name = lookup_person_name(&tx, input.person_id)?;
            let out = build_pinned_link_row_with_name(&updated, person_name);
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Deletes a pinned link by id.
        pub fn delete_pinned_link(&mut self, id: i64) -> Result<(), BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let _write_guard = self.backup_gate.enter_write();
            let mut tx = db.begin().map_err(map_kit_err)?;
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "pinned_link", id)?;
            tx.delete("pinned_link", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }
    }
}

#[cfg(feature = "engine")]
pub(crate) use engine_tax::{
    compute_agenda_tax_installments_in_txn, load_tax_budget_context_in_txn,
    tax_year_budget_summary_from_ctx, TaxBudgetContext,
};
