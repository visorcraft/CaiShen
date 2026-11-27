use caishen_core::{
    AgendaItem, AgendaSettings, AgendaView, AttachmentMetaRow, BudgetContributionFactRow,
    BudgetLineRow, BudgetView, ContributionAccountSummary, ContributionEntryRow,
    ContributionLimitRow, ContributionRoomRow, ContributionsOverview, CreditScoreRow,
    CustomColumnDefRow, CustomColumnValueRow, EmploymentRow, HousingFactRow, IdentityDocumentRow,
    IncomeLineRow, LoyaltyActivityInput, LoyaltyActivityRow, LoyaltyBalanceEdit, LoyaltyProgramRow,
    LoyaltyTransferInput, NewBudgetLine, NewContributionEntry, NewCreditScore,
    NewCustomColumnDef, NewEmployment, NewIdentityDocument, NewIncomeLine, NewLoyaltyProgram,
    NewPinnedLink, NewService, NewTaxInstallment, NewTaxPayment, NewTaxYear, PayrollSplitInput,
    PayrollSplitRecord, PinnedLinkRow, ServiceRow, SetCustomColumnValueChecked, TaxInstallmentRow,
    TaxPaymentRow, TaxYearRow, UpdateAgendaSettings, UpdateBudgetLine, UpdateContributionEntry,
    UpdateCreditScore, UpdateCustomColumnDef, UpdateEmployment, UpdateIdentityDocument,
    UpdateIncomeLine, UpdateLoyaltyProgram, UpdatePinnedLink, UpdateService, UpdateTaxInstallment,
    UpdateTaxPayment, UpsertContributionLimit,
};
use serde_json::{json, Value};

use crate::gateway::{
    map_remote_error, opt_bool, opt_date_str, opt_i32, opt_i64, opt_minor_str, opt_str,
    opt_vec_i64, parse_opt_date, parse_opt_minor, parse_req_date, parse_req_minor, req_i32,
    req_i64, req_str, req_u8, staleness_str, RemoteIpcError,
};
use crate::Client;

fn service_dto(s: ServiceRow) -> Value {
    json!({
        "id": s.id,
        "name": s.name,
        "provider_name": s.provider_name,
        "institution_id": s.institution_id,
        "has_account_number": s.has_account_number,
        "last4": s.last4,
        "login_id": s.login_id,
        "login_username": s.login_username,
        "login_url": s.login_url,
        "service_address": s.service_address,
        "property_id": s.property_id,
        "property_nickname": s.property_nickname,
        "started_on": opt_date_str(s.started_on),
        "rate_text": s.rate_text,
        "rate_detail": s.rate_detail,
        "rate_numeric_bps": s.rate_numeric_bps,
        "rate_lock_ends_on": opt_date_str(s.rate_lock_ends_on),
        "autopay": s.autopay,
        "pay_from_account_id": s.pay_from_account_id,
        "pay_from_account_name": s.pay_from_account_name,
        "autopay_day": s.autopay_day,
        "prepaid_through": opt_date_str(s.prepaid_through),
        "url": s.url,
        "notes": s.notes,
        "version": s.version,
    })
}

fn budget_line_dto(l: BudgetLineRow) -> Value {
    json!({
        "id": l.id,
        "name": l.name,
        "amount_minor": l.amount.to_string(),
        "amount_kind": l.amount_kind,
        "cadence": l.cadence,
        "times_per_year": l.times_per_year,
        "monthly_share_minor": l.monthly_share_minor.to_string(),
        "effective_monthly_minor": l.effective_monthly_minor.to_string(),
        "due_rule_kind": l.due_rule_kind,
        "due_day": l.due_day,
        "due_date": opt_date_str(l.due_date),
        "pay_from_account_id": l.pay_from_account_id,
        "pay_from_account_name": l.pay_from_account_name,
        "autopay": l.autopay,
        "url": l.url,
        "category": l.category,
        "tag": l.tag,
        "included": l.included,
        "prepaid_through": opt_date_str(l.prepaid_through),
        "effective_prepaid_through": opt_date_str(l.effective_prepaid_through),
        "prepaid_skips_this_month": l.prepaid_skips_this_month,
        "link_kind": l.link_kind,
        "linked_account_id": l.linked_account_id,
        "linked_property_id": l.linked_property_id,
        "linked_service_id": l.linked_service_id,
        "linked_policy_ids": l.linked_policy_ids,
        "linked_tax_year": l.linked_tax_year,
        "source_label": l.source_label,
        "source_amount_minor": opt_minor_str(l.source_amount_minor),
        "source_cadence": l.source_cadence,
        "source_monthly_minor": opt_minor_str(l.source_monthly_minor),
        "source_differs": l.source_differs,
        "payoff_target_date": opt_date_str(l.payoff_target_date),
        "linked_service_started_on": opt_date_str(l.linked_service_started_on),
        "linked_service_rate_text": l.linked_service_rate_text,
        "linked_service_rate_lock_ends_on": opt_date_str(l.linked_service_rate_lock_ends_on),
        "tax_remaining_due_minor": opt_minor_str(l.tax_remaining_due_minor),
        "tax_months_left": l.tax_months_left,
        "notes": l.notes,
        "version": l.version,
    })
}

fn payroll_split_dto(s: PayrollSplitRecord) -> Value {
    json!({
        "id": s.id,
        "employment_id": s.employment_id,
        "position": s.position,
        "account_id": s.account_id,
        "account_name": s.account_name,
        "split_kind": s.split_kind,
        "amount_or_bps": opt_minor_str(s.amount_or_bps),
    })
}

fn employment_dto(e: EmploymentRow) -> Value {
    json!({
        "id": e.id,
        "person_id": e.person_id,
        "person_name": e.person_name,
        "employer_name": e.employer_name,
        "job_title": e.job_title,
        "hired_on": e.hired_on.to_string(),
        "ended_on": opt_date_str(e.ended_on),
        "work_phone": e.work_phone,
        "work_address": e.work_address,
        "pay_amount_minor": e.pay_amount.to_string(),
        "pay_cadence": e.pay_cadence,
        "pay_times_per_year": e.pay_times_per_year,
        "pay_basis": e.pay_basis,
        "included": e.included,
        "monthly_share_minor": e.monthly_share_minor.to_string(),
        "counts_this_month": e.counts_this_month,
        "effective_monthly_minor": e.effective_monthly_minor.to_string(),
        "payroll_url": e.payroll_url,
        "retirement_plan_url": e.retirement_plan_url,
        "employee_deferral_bps": e.employee_deferral_bps,
        "retirement_account_id": e.retirement_account_id,
        "retirement_account_name": e.retirement_account_name,
        "match_description": e.match_description,
        "match_percent_bps": e.match_percent_bps,
        "annual_match_cap_minor": opt_minor_str(e.annual_match_cap),
        "notes": e.notes,
        "version": e.version,
        "splits": e.splits.into_iter().map(payroll_split_dto).collect::<Vec<_>>(),
    })
}

fn income_line_dto(i: IncomeLineRow) -> Value {
    json!({
        "id": i.id,
        "name": i.name,
        "person_id": i.person_id,
        "person_name": i.person_name,
        "amount_minor": i.amount.to_string(),
        "cadence": i.cadence,
        "times_per_year": i.times_per_year,
        "included": i.included,
        "monthly_share_minor": i.monthly_share_minor.to_string(),
        "effective_monthly_minor": i.effective_monthly_minor.to_string(),
        "notes": i.notes,
        "version": i.version,
    })
}

fn housing_fact_dto(h: HousingFactRow) -> Value {
    json!({
        "property_id": h.property_id,
        "nickname": h.nickname,
        "kind": h.kind,
        "hoa_amount_minor": opt_minor_str(h.hoa_amount),
        "hoa_cadence": h.hoa_cadence,
        "hoa_monthly_minor": opt_minor_str(h.hoa_monthly_minor),
        "property_tax_amount_minor": opt_minor_str(h.property_tax_amount),
        "property_tax_cadence": h.property_tax_cadence,
        "property_tax_monthly_minor": opt_minor_str(h.property_tax_monthly_minor),
        "home_policy_id": h.home_policy_id,
        "home_policy_carrier": h.home_policy_carrier,
        "home_policy_premium_minor": opt_minor_str(h.home_policy_premium),
        "home_policy_cadence": h.home_policy_cadence,
        "home_policy_monthly_minor": opt_minor_str(h.home_policy_monthly_minor),
    })
}

fn budget_contrib_dto(c: BudgetContributionFactRow) -> Value {
    json!({
        "account_id": c.account_id,
        "account_name": c.account_name,
        "account_kind": c.account_kind,
        "subtype": c.subtype,
        "primary_owner_id": c.primary_owner_id,
        "primary_owner_name": c.primary_owner_name,
        "planned_monthly_minor": c.planned_monthly_minor.to_string(),
        "ytd_employee_minor": opt_minor_str(c.ytd_employee_minor),
        "annual_limit_minor": opt_minor_str(c.annual_limit_minor),
        "shared_remaining_room_minor": opt_minor_str(c.shared_remaining_room_minor),
        "over_limit": c.over_limit,
    })
}

fn budget_view_dto(v: BudgetView) -> Value {
    json!({
        "year": v.year,
        "month": v.month,
        "month_start": v.month_start.to_string(),
        "month_end": v.month_end.to_string(),
        "income_monthly_minor": v.income_monthly_minor.to_string(),
        "bills_monthly_minor": v.bills_monthly_minor.to_string(),
        "after_bills_monthly_minor": v.after_bills_monthly_minor.to_string(),
        "spending_monthly_minor": v.spending_monthly_minor.to_string(),
        "after_spending_monthly_minor": v.after_spending_monthly_minor.to_string(),
        "annualized_income_minor": v.annualized_income_minor.to_string(),
        "annualized_bills_minor": v.annualized_bills_minor.to_string(),
        "annualized_after_bills_minor": v.annualized_after_bills_minor.to_string(),
        "annualized_spending_minor": v.annualized_spending_minor.to_string(),
        "stated_annual_after_tax_income_minor": opt_minor_str(v.stated_annual_after_tax_income_minor),
        "budget_settings_version": v.budget_settings_version,
        "lines": v.lines.into_iter().map(budget_line_dto).collect::<Vec<_>>(),
        "employments": v.employments.into_iter().map(employment_dto).collect::<Vec<_>>(),
        "income_lines": v.income_lines.into_iter().map(income_line_dto).collect::<Vec<_>>(),
        "housing_facts": v.housing_facts.into_iter().map(housing_fact_dto).collect::<Vec<_>>(),
        "services": v.services.into_iter().map(service_dto).collect::<Vec<_>>(),
        "contribution_facts": v.contribution_facts.into_iter().map(budget_contrib_dto).collect::<Vec<_>>(),
        "links": v.links,
    })
}

fn contrib_limit_dto(l: ContributionLimitRow) -> Value {
    json!({
        "id": l.id,
        "person_id": l.person_id,
        "person_name": l.person_name,
        "subtype_id": l.subtype_id,
        "account_kind": l.account_kind,
        "subtype_code": l.subtype_code,
        "subtype_label": l.subtype_label,
        "tax_year": l.tax_year,
        "limit_amount_minor": l.limit_amount.to_string(),
        "note": l.note,
        "seeded": l.seeded,
        "version": l.version,
    })
}

fn contrib_entry_dto(e: ContributionEntryRow) -> Value {
    json!({
        "id": e.id,
        "account_id": e.account_id,
        "account_name": e.account_name,
        "account_kind": e.account_kind,
        "subtype_id": e.subtype_id,
        "subtype_label": e.subtype_label,
        "primary_owner_id": e.primary_owner_id,
        "primary_owner_name": e.primary_owner_name,
        "contributed_on": e.contributed_on.to_string(),
        "tax_year": e.tax_year,
        "amount_minor": e.amount.to_string(),
        "source": e.source,
        "notes": e.notes,
        "over_limit": e.over_limit,
        "shared_remaining_room_minor": opt_minor_str(e.shared_remaining_room_minor),
        "version": e.version,
    })
}

fn contrib_acc_dto(a: ContributionAccountSummary) -> Value {
    json!({
        "account_id": a.account_id,
        "account_name": a.account_name,
        "ytd_employee_minor": a.ytd_employee_minor.to_string(),
        "ytd_employer_minor": a.ytd_employer_minor.to_string(),
        "ytd_rollover_minor": a.ytd_rollover_minor.to_string(),
    })
}

fn contrib_room_dto(r: ContributionRoomRow) -> Value {
    json!({
        "person_id": r.person_id,
        "person_name": r.person_name,
        "subtype_id": r.subtype_id,
        "account_kind": r.account_kind,
        "subtype_code": r.subtype_code,
        "subtype_label": r.subtype_label,
        "tax_year": r.tax_year,
        "limit_id": r.limit_id,
        "limit_amount_minor": opt_minor_str(r.limit_amount),
        "limit_note": r.limit_note,
        "limit_seeded": r.limit_seeded,
        "employee_used_minor": r.employee_used_minor.to_string(),
        "employer_total_minor": r.employer_total_minor.to_string(),
        "rollover_total_minor": r.rollover_total_minor.to_string(),
        "remaining_room_minor": opt_minor_str(r.remaining_room_minor),
        "percent_used_bps": r.percent_used_bps,
        "at_90_percent": r.at_90_percent,
        "at_100_percent": r.at_100_percent,
        "over_limit": r.over_limit,
        "accounts": r.accounts.into_iter().map(contrib_acc_dto).collect::<Vec<_>>(),
    })
}

fn tax_installment_dto(i: TaxInstallmentRow) -> Value {
    json!({
        "id": i.id,
        "tax_year_id": i.tax_year_id,
        "period_label": i.period_label,
        "due_date": i.due_date.to_string(),
        "amount_due_minor": opt_minor_str(i.amount_due),
        "linked_net_minor": i.linked_net_minor.to_string(),
        "unlinked_applied_minor": i.unlinked_applied_minor.to_string(),
        "allocated_net_minor": i.allocated_net_minor.to_string(),
        "remainder_minor": opt_minor_str(i.remainder_minor),
        "settled": i.settled,
        "notes": i.notes,
        "version": i.version,
    })
}

fn tax_payment_dto(p: TaxPaymentRow) -> Value {
    json!({
        "id": p.id,
        "tax_year_id": p.tax_year_id,
        "installment_id": p.installment_id,
        "installment_label": p.installment_label,
        "paid_on": p.paid_on.to_string(),
        "amount_minor": p.amount.to_string(),
        "processor_fee_minor": p.processor_fee.to_string(),
        "net_minor": p.net_minor.to_string(),
        "method_account_id": p.method_account_id,
        "method_account_name": p.method_account_name,
        "processor_name": p.processor_name,
        "site_url": p.site_url,
        "has_confirmation_number": p.has_confirmation_number,
        "has_eft_number": p.has_eft_number,
        "notes": p.notes,
        "version": p.version,
    })
}

fn tax_year_dto(t: TaxYearRow) -> Value {
    json!({
        "id": t.id,
        "year": t.year,
        "person_id": t.person_id,
        "person_name": t.person_name,
        "label": t.label,
        "notes": t.notes,
        "version": t.version,
        "known_due_minor": t.known_due_minor.to_string(),
        "total_due_minor": opt_minor_str(t.total_due_minor),
        "has_unknown_installments": t.has_unknown_installments,
        "total_gross_paid_minor": t.total_gross_paid_minor.to_string(),
        "total_fees_minor": t.total_fees_minor.to_string(),
        "total_net_paid_minor": t.total_net_paid_minor.to_string(),
        "remaining_due_minor": opt_minor_str(t.remaining_due_minor),
        "year_credit_minor": t.year_credit_minor.to_string(),
        "months_left": t.months_left,
        "installments": t.installments.into_iter().map(tax_installment_dto).collect::<Vec<_>>(),
        "payments": t.payments.into_iter().map(tax_payment_dto).collect::<Vec<_>>(),
        "pinned_links": t.pinned_links,
    })
}

fn loyalty_program_dto(p: LoyaltyProgramRow) -> Value {
    json!({
        "id": p.id,
        "name": p.name,
        "kind": p.kind,
        "unit": p.unit,
        "balance": opt_minor_str(p.balance),
        "balance_as_of": opt_date_str(p.balance_as_of),
        "last_checked": opt_date_str(p.last_checked),
        "staleness": staleness_str(p.staleness),
        "expiration_policy": p.expiration_policy,
        "next_expiration_on": opt_date_str(p.next_expiration_on),
        "next_expiration_amount": opt_minor_str(p.next_expiration_amount),
        "login_id": p.login_id,
        "login_username": p.login_username,
        "login_url": p.login_url,
        "notes": p.notes,
        "version": p.version,
        "owner_ids": p.owner_ids,
        "owners": p.owners,
        "is_joint": p.is_joint,
        "linked_accounts": p.linked_accounts,
    })
}

fn loyalty_activity_dto(a: LoyaltyActivityRow) -> Value {
    json!({
        "id": a.id,
        "program_id": a.program_id,
        "program_name": a.program_name,
        "activity_on": a.activity_on.to_string(),
        "kind": a.kind,
        "delta_points": a.delta_points.to_string(),
        "counterparty_program_id": a.counterparty_program_id,
        "counterparty_program_name": a.counterparty_program_name,
        "notes": a.notes,
    })
}

fn identity_doc_dto(d: IdentityDocumentRow) -> Value {
    json!({
        "id": d.id,
        "person_id": d.person_id,
        "person_name": d.person_name,
        "doc_type": d.doc_type,
        "issuing_region": d.issuing_region,
        "has_document_number": d.has_document_number,
        "last4": d.last4,
        "license_class": d.license_class,
        "endorsements": d.endorsements,
        "restrictions": d.restrictions,
        "issued_on": opt_date_str(d.issued_on),
        "expires_on": opt_date_str(d.expires_on),
        "days_until_expiry": d.days_until_expiry,
        "name_on_document": d.name_on_document,
        "notes": d.notes,
        "version": d.version,
    })
}

fn credit_score_dto(s: CreditScoreRow) -> Value {
    json!({
        "id": s.id,
        "person_id": s.person_id,
        "person_name": s.person_name,
        "bureau": s.bureau,
        "score": s.score,
        "recorded_on": s.recorded_on.to_string(),
        "notes": s.notes,
        "version": s.version,
    })
}

fn agenda_item_dto(i: AgendaItem) -> Value {
    json!({
        "item_key": i.item_key,
        "kind": i.kind.as_str(),
        "title": i.title,
        "subtitle": i.subtitle,
        "source_table": i.source_table,
        "source_id": i.source_id,
        "person_id": i.person_id,
        "person_name": i.person_name,
        "owner_ids": i.owner_ids,
        "due_on": opt_date_str(i.due_on),
        "days_remaining": i.days_remaining,
        "remaining_miles": i.remaining_miles,
        "mileage_cap": i.mileage_cap,
        "current_odometer_miles": i.current_odometer_miles,
        "percent_used_bps": i.percent_used_bps,
        "amount_minor": opt_minor_str(i.amount_minor),
        "currency": i.currency,
        "overdue": i.overdue,
    })
}

pub(crate) fn dispatch_ext(
    client: &Client,
    command: &str,
    args: Value,
) -> Result<Value, RemoteIpcError> {
    match command {
        "get_budget_view" => {
            let view: BudgetView = client
                .rpc(
                    "get_budget_view",
                    json!({ "year": req_i32(&args, "year")?, "month": req_u8(&args, "month")? }),
                )
                .map_err(map_remote_error)?;
            Ok(budget_view_dto(view))
        }
        "set_stated_annual_after_tax_income" => {
            let req = args.get("req").unwrap_or(&args);
            let amount = parse_opt_minor(req, "amount_minor")?;
            let expected_version = req_i64(req, "expected_version")?;
            let (saved, ver): (Option<i64>, i64) = client
                .rpc(
                    "set_stated_annual_after_tax_income",
                    json!({ "amount_minor": amount, "expected_version": expected_version }),
                )
                .map_err(map_remote_error)?;
            Ok(json!({ "amount_minor": opt_minor_str(saved), "version": ver }))
        }
        "create_budget_line" => {
            let req = args.get("req").unwrap_or(&args);
            let input = NewBudgetLine {
                name: req_str(req, "name")?,
                amount: parse_req_minor(req, "amount_minor")?,
                amount_kind: req_str(req, "amount_kind")?,
                cadence: req_str(req, "cadence")?,
                times_per_year: opt_i64(req, "times_per_year"),
                due_rule_kind: opt_str(req, "due_rule_kind"),
                due_day: opt_i64(req, "due_day"),
                due_date: parse_opt_date(req, "due_date")?,
                pay_from_account_id: opt_i64(req, "pay_from_account_id"),
                autopay: opt_bool(req, "autopay").unwrap_or(false),
                url: opt_str(req, "url"),
                category: req_str(req, "category")?,
                tag: opt_str(req, "tag"),
                included: opt_bool(req, "included").unwrap_or(true),
                prepaid_through: parse_opt_date(req, "prepaid_through")?,
                link_kind: opt_str(req, "link_kind"),
                linked_account_id: opt_i64(req, "linked_account_id"),
                linked_property_id: opt_i64(req, "linked_property_id"),
                linked_service_id: opt_i64(req, "linked_service_id"),
                linked_policy_ids: opt_vec_i64(req, "linked_policy_ids"),
                linked_tax_year: opt_i32(req, "linked_tax_year")?,
                notes: opt_str(req, "notes"),
            };
            let row: BudgetLineRow = client
                .rpc("create_budget_line", serde_json::to_value(input).unwrap())
                .map_err(map_remote_error)?;
            Ok(budget_line_dto(row))
        }
        "update_budget_line" => {
            let req = args.get("req").unwrap_or(&args);
            let input = UpdateBudgetLine {
                id: req_i64(req, "id")?,
                expected_version: req_i64(req, "expected_version")?,
                name: req_str(req, "name")?,
                amount: parse_req_minor(req, "amount_minor")?,
                amount_kind: req_str(req, "amount_kind")?,
                cadence: req_str(req, "cadence")?,
                times_per_year: opt_i64(req, "times_per_year"),
                due_rule_kind: opt_str(req, "due_rule_kind"),
                due_day: opt_i64(req, "due_day"),
                due_date: parse_opt_date(req, "due_date")?,
                pay_from_account_id: opt_i64(req, "pay_from_account_id"),
                autopay: opt_bool(req, "autopay").unwrap_or(false),
                url: opt_str(req, "url"),
                category: req_str(req, "category")?,
                tag: opt_str(req, "tag"),
                included: opt_bool(req, "included").unwrap_or(true),
                prepaid_through: parse_opt_date(req, "prepaid_through")?,
                link_kind: opt_str(req, "link_kind"),
                linked_account_id: opt_i64(req, "linked_account_id"),
                linked_property_id: opt_i64(req, "linked_property_id"),
                linked_service_id: opt_i64(req, "linked_service_id"),
                linked_policy_ids: opt_vec_i64(req, "linked_policy_ids"),
                linked_tax_year: opt_i32(req, "linked_tax_year")?,
                notes: opt_str(req, "notes"),
            };
            let row: BudgetLineRow = client
                .rpc("update_budget_line", serde_json::to_value(input).unwrap())
                .map_err(map_remote_error)?;
            Ok(budget_line_dto(row))
        }
        "delete_budget_line" => {
            let _: Value = client
                .rpc("delete_budget_line", json!({ "id": req_i64(&args, "id")? }))
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "copy_budget_line_from_source" => {
            let req = args.get("req").unwrap_or(&args);
            let row: BudgetLineRow = client
                .rpc(
                    "copy_budget_line_from_source",
                    json!({
                        "id": req_i64(req, "id")?,
                        "expected_version": req_i64(req, "expected_version")?,
                    }),
                )
                .map_err(map_remote_error)?;
            Ok(budget_line_dto(row))
        }
        "create_employment" => {
            let req = args.get("req").unwrap_or(&args);
            let input = NewEmployment {
                person_id: req_i64(req, "person_id")?,
                employer_name: req_str(req, "employer_name")?,
                job_title: opt_str(req, "job_title"),
                hired_on: parse_req_date(req, "hired_on")?,
                ended_on: parse_opt_date(req, "ended_on")?,
                work_phone: opt_str(req, "work_phone"),
                work_address: opt_str(req, "work_address"),
                pay_amount: parse_req_minor(req, "pay_amount_minor")?,
                pay_cadence: req_str(req, "pay_cadence")?,
                pay_times_per_year: opt_i64(req, "pay_times_per_year"),
                pay_basis: req_str(req, "pay_basis")?,
                included: opt_bool(req, "included").unwrap_or(true),
                payroll_url: opt_str(req, "payroll_url"),
                retirement_plan_url: opt_str(req, "retirement_plan_url"),
                employee_deferral_bps: opt_i64(req, "employee_deferral_bps"),
                retirement_account_id: opt_i64(req, "retirement_account_id"),
                match_description: opt_str(req, "match_description"),
                match_percent_bps: opt_i64(req, "match_percent_bps"),
                annual_match_cap: parse_opt_minor(req, "annual_match_cap_minor")?,
                notes: opt_str(req, "notes"),
            };
            let row: EmploymentRow = client
                .rpc("create_employment", serde_json::to_value(input).unwrap())
                .map_err(map_remote_error)?;
            Ok(employment_dto(row))
        }
        "update_employment" => {
            let req = args.get("req").unwrap_or(&args);
            let input = UpdateEmployment {
                id: req_i64(req, "id")?,
                expected_version: req_i64(req, "expected_version")?,
                person_id: req_i64(req, "person_id")?,
                employer_name: req_str(req, "employer_name")?,
                job_title: opt_str(req, "job_title"),
                hired_on: parse_req_date(req, "hired_on")?,
                ended_on: parse_opt_date(req, "ended_on")?,
                work_phone: opt_str(req, "work_phone"),
                work_address: opt_str(req, "work_address"),
                pay_amount: parse_req_minor(req, "pay_amount_minor")?,
                pay_cadence: req_str(req, "pay_cadence")?,
                pay_times_per_year: opt_i64(req, "pay_times_per_year"),
                pay_basis: req_str(req, "pay_basis")?,
                included: opt_bool(req, "included").unwrap_or(true),
                payroll_url: opt_str(req, "payroll_url"),
                retirement_plan_url: opt_str(req, "retirement_plan_url"),
                employee_deferral_bps: opt_i64(req, "employee_deferral_bps"),
                retirement_account_id: opt_i64(req, "retirement_account_id"),
                match_description: opt_str(req, "match_description"),
                match_percent_bps: opt_i64(req, "match_percent_bps"),
                annual_match_cap: parse_opt_minor(req, "annual_match_cap_minor")?,
                notes: opt_str(req, "notes"),
            };
            let row: EmploymentRow = client
                .rpc("update_employment", serde_json::to_value(input).unwrap())
                .map_err(map_remote_error)?;
            Ok(employment_dto(row))
        }
        "delete_employment" => {
            let _: Value = client
                .rpc("delete_employment", json!({ "id": req_i64(&args, "id")? }))
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "set_payroll_splits" => {
            let req = args.get("req").unwrap_or(&args);
            let employment_id = req_i64(req, "employment_id")?;
            let mut splits = Vec::new();
            for item in req
                .get("splits")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
            {
                splits.push(PayrollSplitInput {
                    account_id: req_i64(&item, "account_id")?,
                    split_kind: req_str(&item, "split_kind")?,
                    amount_or_bps: parse_opt_minor(&item, "amount_or_bps")?,
                });
            }
            let res: Vec<PayrollSplitRecord> = client
                .rpc(
                    "set_payroll_splits",
                    json!({ "employment_id": employment_id, "splits": splits }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Array(
                res.into_iter().map(payroll_split_dto).collect(),
            ))
        }
        "create_income_line" => {
            let req = args.get("req").unwrap_or(&args);
            let input = NewIncomeLine {
                name: req_str(req, "name")?,
                person_id: opt_i64(req, "person_id"),
                amount: parse_req_minor(req, "amount_minor")?,
                cadence: req_str(req, "cadence")?,
                times_per_year: opt_i64(req, "times_per_year"),
                included: opt_bool(req, "included").unwrap_or(true),
                notes: opt_str(req, "notes"),
            };
            let row: IncomeLineRow = client
                .rpc("create_income_line", serde_json::to_value(input).unwrap())
                .map_err(map_remote_error)?;
            Ok(income_line_dto(row))
        }
        "update_income_line" => {
            let req = args.get("req").unwrap_or(&args);
            let input = UpdateIncomeLine {
                id: req_i64(req, "id")?,
                expected_version: req_i64(req, "expected_version")?,
                name: req_str(req, "name")?,
                person_id: opt_i64(req, "person_id"),
                amount: parse_req_minor(req, "amount_minor")?,
                cadence: req_str(req, "cadence")?,
                times_per_year: opt_i64(req, "times_per_year"),
                included: opt_bool(req, "included").unwrap_or(true),
                notes: opt_str(req, "notes"),
            };
            let row: IncomeLineRow = client
                .rpc("update_income_line", serde_json::to_value(input).unwrap())
                .map_err(map_remote_error)?;
            Ok(income_line_dto(row))
        }
        "delete_income_line" => {
            let _: Value = client
                .rpc("delete_income_line", json!({ "id": req_i64(&args, "id")? }))
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "list_services" => {
            let rows: Vec<ServiceRow> =
                client.rpc("list_services", Value::Null).map_err(map_remote_error)?;
            Ok(Value::Array(rows.into_iter().map(service_dto).collect()))
        }
        "create_service" => {
            let req = args.get("req").unwrap_or(&args);
            let input = NewService {
                name: req_str(req, "name")?,
                provider_name: req_str(req, "provider_name")?,
                account_number: opt_str(req, "account_number"),
                last4: opt_str(req, "last4"),
                login_url: opt_str(req, "login_url"),
                login_username: opt_str(req, "login_username"),
                service_address: opt_str(req, "service_address"),
                property_id: opt_i64(req, "property_id"),
                started_on: parse_opt_date(req, "started_on")?,
                rate_text: opt_str(req, "rate_text"),
                rate_detail: opt_str(req, "rate_detail"),
                rate_numeric_bps: opt_i64(req, "rate_numeric_bps"),
                rate_lock_ends_on: parse_opt_date(req, "rate_lock_ends_on")?,
                autopay: opt_bool(req, "autopay").unwrap_or(false),
                pay_from_account_id: opt_i64(req, "pay_from_account_id"),
                autopay_day: opt_i64(req, "autopay_day"),
                prepaid_through: parse_opt_date(req, "prepaid_through")?,
                url: opt_str(req, "url"),
                notes: opt_str(req, "notes"),
            };
            let row: ServiceRow = client
                .rpc("create_service", serde_json::to_value(input).unwrap())
                .map_err(map_remote_error)?;
            Ok(service_dto(row))
        }
        "update_service" => {
            let req = args.get("req").unwrap_or(&args);
            let input = UpdateService {
                id: req_i64(req, "id")?,
                expected_version: req_i64(req, "expected_version")?,
                name: req_str(req, "name")?,
                provider_name: req_str(req, "provider_name")?,
                account_number: opt_str(req, "account_number"),
                clear_account_number: opt_bool(req, "clear_account_number").unwrap_or(false),
                last4: opt_str(req, "last4"),
                login_url: opt_str(req, "login_url"),
                login_username: opt_str(req, "login_username"),
                service_address: opt_str(req, "service_address"),
                property_id: opt_i64(req, "property_id"),
                started_on: parse_opt_date(req, "started_on")?,
                rate_text: opt_str(req, "rate_text"),
                rate_detail: opt_str(req, "rate_detail"),
                rate_numeric_bps: opt_i64(req, "rate_numeric_bps"),
                rate_lock_ends_on: parse_opt_date(req, "rate_lock_ends_on")?,
                autopay: opt_bool(req, "autopay").unwrap_or(false),
                pay_from_account_id: opt_i64(req, "pay_from_account_id"),
                autopay_day: opt_i64(req, "autopay_day"),
                prepaid_through: parse_opt_date(req, "prepaid_through")?,
                url: opt_str(req, "url"),
                notes: opt_str(req, "notes"),
            };
            let row: ServiceRow = client
                .rpc("update_service", serde_json::to_value(input).unwrap())
                .map_err(map_remote_error)?;
            Ok(service_dto(row))
        }
        "delete_service" => {
            let _: Value = client
                .rpc("delete_service", json!({ "id": req_i64(&args, "id")? }))
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "get_contributions_overview" => {
            let tax_year = req_i32(&args, "tax_year")?;
            let ov: ContributionsOverview = client
                .rpc("contributions_overview", json!({ "tax_year": tax_year }))
                .map_err(map_remote_error)?;
            Ok(json!({
                "tax_year": ov.tax_year,
                "starter_notice_visible": ov.starter_notice_visible,
                "rooms": ov.rooms.into_iter().map(contrib_room_dto).collect::<Vec<_>>(),
                "limits": ov.limits.into_iter().map(contrib_limit_dto).collect::<Vec<_>>(),
                "entries": ov.entries.into_iter().map(contrib_entry_dto).collect::<Vec<_>>(),
            }))
        }
        "seed_starter_contribution_limits" => {
            let tax_year = req_i32(&args, "tax_year")?;
            let res: Value = client
                .rpc(
                    "seed_starter_contribution_limits",
                    json!({ "tax_year": tax_year }),
                )
                .map_err(map_remote_error)?;
            let count = res.get("seeded_count").and_then(Value::as_u64).unwrap_or(0);
            Ok(json!({ "tax_year": tax_year, "inserted_count": count }))
        }
        "acknowledge_contribution_starter_notice" => {
            let _: Value = client
                .rpc(
                    "acknowledge_contribution_starter_notice",
                    json!({ "tax_year": req_i32(&args, "tax_year")? }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "upsert_contribution_limit" => {
            let req = args.get("req").unwrap_or(&args);
            let input = UpsertContributionLimit {
                person_id: req_i64(req, "person_id")?,
                subtype_id: req_i64(req, "subtype_id")?,
                tax_year: req_i32(req, "tax_year")?,
                limit_amount: parse_req_minor(req, "limit_amount_minor")?,
                note: opt_str(req, "note"),
            };
            let row: ContributionLimitRow = client
                .rpc(
                    "upsert_contribution_limit",
                    serde_json::to_value(input).unwrap(),
                )
                .map_err(map_remote_error)?;
            Ok(contrib_limit_dto(row))
        }
        "delete_contribution_limit" => {
            let _: Value = client
                .rpc("delete_contribution_limit", json!({ "id": req_i64(&args, "id")? }))
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "add_contribution_entry" => {
            let req = args.get("req").unwrap_or(&args);
            let input = NewContributionEntry {
                account_id: req_i64(req, "account_id")?,
                contributed_on: parse_req_date(req, "contributed_on")?,
                tax_year: req_i32(req, "tax_year")?,
                amount: parse_req_minor(req, "amount_minor")?,
                source: req_str(req, "source")?,
                notes: opt_str(req, "notes"),
            };
            let row: ContributionEntryRow = client
                .rpc("add_contribution_entry", serde_json::to_value(input).unwrap())
                .map_err(map_remote_error)?;
            Ok(contrib_entry_dto(row))
        }
        "update_contribution_entry" => {
            let req = args.get("req").unwrap_or(&args);
            let input = UpdateContributionEntry {
                id: req_i64(req, "id")?,
                expected_version: req_i64(req, "expected_version")?,
                account_id: req_i64(req, "account_id")?,
                contributed_on: parse_req_date(req, "contributed_on")?,
                tax_year: req_i32(req, "tax_year")?,
                amount: parse_req_minor(req, "amount_minor")?,
                source: req_str(req, "source")?,
                notes: opt_str(req, "notes"),
            };
            let row: ContributionEntryRow = client
                .rpc(
                    "update_contribution_entry",
                    serde_json::to_value(input).unwrap(),
                )
                .map_err(map_remote_error)?;
            Ok(contrib_entry_dto(row))
        }
        "delete_contribution_entry" => {
            let _: Value = client
                .rpc("delete_contribution_entry", json!({ "id": req_i64(&args, "id")? }))
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "list_tax_years" => {
            let list: Vec<TaxYearRow> = client
                .rpc("list_tax_years", Value::Null)
                .map_err(map_remote_error)?;
            Ok(Value::Array(list.into_iter().map(tax_year_dto).collect()))
        }
        "get_tax_year" => {
            let row: TaxYearRow = client
                .rpc("get_tax_year", json!({ "id": req_i64(&args, "id")? }))
                .map_err(map_remote_error)?;
            Ok(tax_year_dto(row))
        }
        "create_tax_year" => {
            let req = args.get("req").unwrap_or(&args);
            let input = NewTaxYear {
                year: req_i32(req, "year")?,
                person_id: opt_i64(req, "person_id"),
                label: opt_str(req, "label"),
                seed_us_quarterly: opt_bool(req, "seed_us_quarterly").unwrap_or(true),
                notes: opt_str(req, "notes"),
            };
            let row: TaxYearRow = client
                .rpc("create_tax_year", serde_json::to_value(input).unwrap())
                .map_err(map_remote_error)?;
            Ok(tax_year_dto(row))
        }
        "delete_tax_year" => {
            let _: Value = client
                .rpc("delete_tax_year", json!({ "id": req_i64(&args, "id")? }))
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "add_tax_installment" => {
            let req = args.get("req").unwrap_or(&args);
            let input = NewTaxInstallment {
                tax_year_id: req_i64(req, "tax_year_id")?,
                period_label: req_str(req, "period_label")?,
                due_date: parse_req_date(req, "due_date")?,
                amount_due: parse_opt_minor(req, "amount_due_minor")?,
                notes: opt_str(req, "notes"),
            };
            let row: TaxInstallmentRow = client
                .rpc("add_tax_installment", serde_json::to_value(input).unwrap())
                .map_err(map_remote_error)?;
            Ok(tax_installment_dto(row))
        }
        "update_tax_installment" => {
            let req = args.get("req").unwrap_or(&args);
            let input = UpdateTaxInstallment {
                id: req_i64(req, "id")?,
                expected_version: req_i64(req, "expected_version")?,
                period_label: req_str(req, "period_label")?,
                due_date: parse_req_date(req, "due_date")?,
                amount_due: parse_opt_minor(req, "amount_due_minor")?,
                notes: opt_str(req, "notes"),
            };
            let row: TaxInstallmentRow = client
                .rpc("update_tax_installment", serde_json::to_value(input).unwrap())
                .map_err(map_remote_error)?;
            Ok(tax_installment_dto(row))
        }
        "delete_tax_installment" => {
            let _: Value = client
                .rpc("delete_tax_installment", json!({ "id": req_i64(&args, "id")? }))
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "add_tax_payment" => {
            let req = args.get("req").unwrap_or(&args);
            let input = NewTaxPayment {
                tax_year_id: req_i64(req, "tax_year_id")?,
                installment_id: opt_i64(req, "installment_id"),
                paid_on: parse_req_date(req, "paid_on")?,
                amount: parse_req_minor(req, "amount_minor")?,
                processor_fee: parse_opt_minor(req, "processor_fee_minor")?.unwrap_or(0),
                method_account_id: opt_i64(req, "method_account_id"),
                processor_name: opt_str(req, "processor_name"),
                site_url: opt_str(req, "site_url"),
                confirmation_number: opt_str(req, "confirmation_number"),
                eft_number: opt_str(req, "eft_number"),
                notes: opt_str(req, "notes"),
            };
            let row: TaxPaymentRow = client
                .rpc("add_tax_payment", serde_json::to_value(input).unwrap())
                .map_err(map_remote_error)?;
            Ok(tax_payment_dto(row))
        }
        "update_tax_payment" => {
            let req = args.get("req").unwrap_or(&args);
            let input = UpdateTaxPayment {
                id: req_i64(req, "id")?,
                expected_version: req_i64(req, "expected_version")?,
                installment_id: opt_i64(req, "installment_id"),
                paid_on: parse_req_date(req, "paid_on")?,
                amount: parse_req_minor(req, "amount_minor")?,
                processor_fee: parse_opt_minor(req, "processor_fee_minor")?.unwrap_or(0),
                method_account_id: opt_i64(req, "method_account_id"),
                processor_name: opt_str(req, "processor_name"),
                site_url: opt_str(req, "site_url"),
                confirmation_number: opt_str(req, "confirmation_number"),
                clear_confirmation_number: opt_bool(req, "clear_confirmation_number")
                    .unwrap_or(false),
                eft_number: opt_str(req, "eft_number"),
                clear_eft_number: opt_bool(req, "clear_eft_number").unwrap_or(false),
                notes: opt_str(req, "notes"),
            };
            let row: TaxPaymentRow = client
                .rpc("update_tax_payment", serde_json::to_value(input).unwrap())
                .map_err(map_remote_error)?;
            Ok(tax_payment_dto(row))
        }
        "delete_tax_payment" => {
            let _: Value = client
                .rpc("delete_tax_payment", json!({ "id": req_i64(&args, "id")? }))
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "list_pinned_links" => {
            let res: Vec<PinnedLinkRow> = client
                .rpc(
                    "list_pinned_links",
                    json!({ "tax_year_id": opt_i64(&args, "tax_year_id") }),
                )
                .map_err(map_remote_error)?;
            Ok(serde_json::to_value(res).unwrap())
        }
        "create_pinned_link" => {
            let req = args.get("req").unwrap_or(&args);
            let input = NewPinnedLink {
                label: req_str(req, "label")?,
                url: req_str(req, "url")?,
                tax_year_id: opt_i64(req, "tax_year_id"),
                person_id: opt_i64(req, "person_id"),
                notes: opt_str(req, "notes"),
            };
            let row: PinnedLinkRow = client
                .rpc("create_pinned_link", serde_json::to_value(input).unwrap())
                .map_err(map_remote_error)?;
            Ok(serde_json::to_value(row).unwrap())
        }
        "update_pinned_link" => {
            let req = args.get("req").unwrap_or(&args);
            let input = UpdatePinnedLink {
                id: req_i64(req, "id")?,
                expected_version: req_i64(req, "expected_version")?,
                label: req_str(req, "label")?,
                url: req_str(req, "url")?,
                tax_year_id: opt_i64(req, "tax_year_id"),
                person_id: opt_i64(req, "person_id"),
                notes: opt_str(req, "notes"),
            };
            let row: PinnedLinkRow = client
                .rpc("update_pinned_link", serde_json::to_value(input).unwrap())
                .map_err(map_remote_error)?;
            Ok(serde_json::to_value(row).unwrap())
        }
        "delete_pinned_link" => {
            let _: Value = client
                .rpc("delete_pinned_link", json!({ "id": req_i64(&args, "id")? }))
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "list_loyalty_programs" => {
            let list: Vec<LoyaltyProgramRow> = client
                .rpc("list_loyalty_programs", Value::Null)
                .map_err(map_remote_error)?;
            Ok(Value::Array(
                list.into_iter().map(loyalty_program_dto).collect(),
            ))
        }
        "create_loyalty_program" => {
            let req = args.get("req").unwrap_or(&args);
            let input = NewLoyaltyProgram {
                name: req_str(req, "name")?,
                kind: req_str(req, "kind")?,
                unit: req_str(req, "unit")?,
                primary_owner_id: req_i64(req, "primary_owner_id")?,
                additional_owner_ids: opt_vec_i64(req, "additional_owner_ids"),
                linked_account_ids: opt_vec_i64(req, "linked_account_ids"),
                expiration_policy: opt_str(req, "expiration_policy"),
                next_expiration_on: parse_opt_date(req, "next_expiration_on")?,
                next_expiration_amount: parse_opt_minor(req, "next_expiration_amount")?,
                login_url: opt_str(req, "login_url"),
                login_username: opt_str(req, "login_username"),
                notes: opt_str(req, "notes"),
            };
            let row: LoyaltyProgramRow = client
                .rpc(
                    "create_loyalty_program",
                    serde_json::to_value(input).unwrap(),
                )
                .map_err(map_remote_error)?;
            Ok(loyalty_program_dto(row))
        }
        "update_loyalty_program" => {
            let req = args.get("req").unwrap_or(&args);
            let input = UpdateLoyaltyProgram {
                id: req_i64(req, "id")?,
                expected_version: req_i64(req, "expected_version")?,
                name: req_str(req, "name")?,
                kind: req_str(req, "kind")?,
                unit: req_str(req, "unit")?,
                primary_owner_id: req_i64(req, "primary_owner_id")?,
                additional_owner_ids: opt_vec_i64(req, "additional_owner_ids"),
                linked_account_ids: opt_vec_i64(req, "linked_account_ids"),
                expiration_policy: opt_str(req, "expiration_policy"),
                next_expiration_on: parse_opt_date(req, "next_expiration_on")?,
                next_expiration_amount: parse_opt_minor(req, "next_expiration_amount")?,
                login_url: opt_str(req, "login_url"),
                login_username: opt_str(req, "login_username"),
                notes: opt_str(req, "notes"),
            };
            let row: LoyaltyProgramRow = client
                .rpc(
                    "update_loyalty_program",
                    serde_json::to_value(input).unwrap(),
                )
                .map_err(map_remote_error)?;
            Ok(loyalty_program_dto(row))
        }
        "delete_loyalty_program" => {
            let _: Value = client
                .rpc("delete_loyalty_program", json!({ "id": req_i64(&args, "id")? }))
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "save_loyalty_balance" => {
            let req = args.get("req").unwrap_or(&args);
            let as_of = match parse_opt_date(req, "as_of")? {
                Some(d) => d,
                None => client.rpc("today", Value::Null).map_err(map_remote_error)?,
            };
            let input = LoyaltyBalanceEdit {
                program_id: req_i64(req, "program_id")?,
                expected_version: req_i64(req, "expected_version")?,
                balance: parse_opt_minor(req, "balance")?,
                as_of,
            };
            let row: LoyaltyProgramRow = client
                .rpc("save_loyalty_balance", serde_json::to_value(input).unwrap())
                .map_err(map_remote_error)?;
            Ok(loyalty_program_dto(row))
        }
        "record_loyalty_activity" => {
            let req = args.get("req").unwrap_or(&args);
            let input = LoyaltyActivityInput {
                program_id: req_i64(req, "program_id")?,
                expected_version: req_i64(req, "expected_version")?,
                activity_on: parse_req_date(req, "activity_on")?,
                kind: req_str(req, "kind")?,
                delta_points: parse_req_minor(req, "delta_points")?,
                notes: opt_str(req, "notes"),
            };
            let row: LoyaltyProgramRow = client
                .rpc(
                    "record_loyalty_activity",
                    serde_json::to_value(input).unwrap(),
                )
                .map_err(map_remote_error)?;
            Ok(loyalty_program_dto(row))
        }
        "transfer_loyalty_points" => {
            let req = args.get("req").unwrap_or(&args);
            let input = LoyaltyTransferInput {
                from_program_id: req_i64(req, "from_program_id")?,
                to_program_id: req_i64(req, "to_program_id")?,
                activity_on: parse_req_date(req, "activity_on")?,
                from_points: parse_req_minor(req, "from_points")?,
                to_points: parse_req_minor(req, "to_points")?,
                expected_from_version: req_i64(req, "expected_from_version")?,
                expected_to_version: req_i64(req, "expected_to_version")?,
                notes: opt_str(req, "notes"),
            };
            let (from_p, to_p): (LoyaltyProgramRow, LoyaltyProgramRow) = client
                .rpc(
                    "transfer_loyalty_points",
                    serde_json::to_value(input).unwrap(),
                )
                .map_err(map_remote_error)?;
            Ok(json!({
                "from_program": loyalty_program_dto(from_p),
                "to_program": loyalty_program_dto(to_p),
            }))
        }
        "list_loyalty_activities" => {
            let list: Vec<LoyaltyActivityRow> = client
                .rpc(
                    "list_loyalty_activities",
                    json!({ "program_id": opt_i64(&args, "program_id") }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Array(
                list.into_iter().map(loyalty_activity_dto).collect(),
            ))
        }
        "list_identity_documents" => {
            let list: Vec<IdentityDocumentRow> = client
                .rpc(
                    "list_identity_documents",
                    json!({ "person_id": opt_i64(&args, "person_id") }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Array(
                list.into_iter().map(identity_doc_dto).collect(),
            ))
        }
        "create_identity_document" => {
            let req = args.get("req").unwrap_or(&args);
            let input = NewIdentityDocument {
                person_id: req_i64(req, "person_id")?,
                doc_type: req_str(req, "doc_type")?,
                issuing_region: opt_str(req, "issuing_region"),
                document_number: opt_str(req, "document_number"),
                last4: opt_str(req, "last4"),
                license_class: opt_str(req, "license_class"),
                endorsements: opt_str(req, "endorsements"),
                restrictions: opt_str(req, "restrictions"),
                issued_on: parse_opt_date(req, "issued_on")?,
                expires_on: parse_opt_date(req, "expires_on")?,
                name_on_document: opt_str(req, "name_on_document"),
                notes: opt_str(req, "notes"),
            };
            let row: IdentityDocumentRow = client
                .rpc(
                    "create_identity_document",
                    serde_json::to_value(input).unwrap(),
                )
                .map_err(map_remote_error)?;
            Ok(identity_doc_dto(row))
        }
        "update_identity_document" => {
            let req = args.get("req").unwrap_or(&args);
            let input = UpdateIdentityDocument {
                id: req_i64(req, "id")?,
                expected_version: req_i64(req, "expected_version")?,
                person_id: req_i64(req, "person_id")?,
                doc_type: req_str(req, "doc_type")?,
                issuing_region: opt_str(req, "issuing_region"),
                document_number: opt_str(req, "document_number"),
                clear_document_number: opt_bool(req, "clear_document_number").unwrap_or(false),
                last4: opt_str(req, "last4"),
                license_class: opt_str(req, "license_class"),
                endorsements: opt_str(req, "endorsements"),
                restrictions: opt_str(req, "restrictions"),
                issued_on: parse_opt_date(req, "issued_on")?,
                expires_on: parse_opt_date(req, "expires_on")?,
                name_on_document: opt_str(req, "name_on_document"),
                notes: opt_str(req, "notes"),
            };
            let row: IdentityDocumentRow = client
                .rpc(
                    "update_identity_document",
                    serde_json::to_value(input).unwrap(),
                )
                .map_err(map_remote_error)?;
            Ok(identity_doc_dto(row))
        }
        "delete_identity_document" => {
            let _: Value = client
                .rpc("delete_identity_document", json!({ "id": req_i64(&args, "id")? }))
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "list_credit_scores" => {
            let list: Vec<CreditScoreRow> = client
                .rpc(
                    "list_credit_scores",
                    json!({ "person_id": opt_i64(&args, "person_id") }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Array(
                list.into_iter().map(credit_score_dto).collect(),
            ))
        }
        "list_latest_credit_scores" => {
            let list: Vec<CreditScoreRow> = client
                .rpc(
                    "list_latest_credit_scores",
                    json!({ "person_id": opt_i64(&args, "person_id") }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Array(
                list.into_iter().map(credit_score_dto).collect(),
            ))
        }
        "add_credit_score" => {
            let req = args.get("req").unwrap_or(&args);
            let input = NewCreditScore {
                person_id: req_i64(req, "person_id")?,
                bureau: req_str(req, "bureau")?,
                score: req_i64(req, "score")?,
                recorded_on: parse_req_date(req, "recorded_on")?,
                notes: opt_str(req, "notes"),
            };
            let row: CreditScoreRow = client
                .rpc("add_credit_score", serde_json::to_value(input).unwrap())
                .map_err(map_remote_error)?;
            Ok(credit_score_dto(row))
        }
        "update_credit_score" => {
            let req = args.get("req").unwrap_or(&args);
            let input = UpdateCreditScore {
                id: req_i64(req, "id")?,
                expected_version: req_i64(req, "expected_version")?,
                person_id: req_i64(req, "person_id")?,
                bureau: req_str(req, "bureau")?,
                score: req_i64(req, "score")?,
                recorded_on: parse_req_date(req, "recorded_on")?,
                notes: opt_str(req, "notes"),
            };
            let row: CreditScoreRow = client
                .rpc("update_credit_score", serde_json::to_value(input).unwrap())
                .map_err(map_remote_error)?;
            Ok(credit_score_dto(row))
        }
        "delete_credit_score" => {
            let _: Value = client
                .rpc("delete_credit_score", json!({ "id": req_i64(&args, "id")? }))
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "get_agenda" => {
            let view: AgendaView = client
                .rpc(
                    "get_agenda",
                    json!({
                        "as_of": opt_str(&args, "as_of"),
                        "person_id": opt_i64(&args, "person_id"),
                    }),
                )
                .map_err(map_remote_error)?;
            Ok(json!({
                "as_of": view.as_of.to_string(),
                "settings": view.settings,
                "items": view.items.into_iter().map(agenda_item_dto).collect::<Vec<_>>(),
            }))
        }
        "get_agenda_settings" => {
            let s: AgendaSettings = client
                .rpc("get_agenda_settings", Value::Null)
                .map_err(map_remote_error)?;
            Ok(serde_json::to_value(s).unwrap())
        }
        "update_agenda_settings" => {
            let req = args.get("req").unwrap_or(&args);
            let input: UpdateAgendaSettings = serde_json::from_value(req.clone())
                .map_err(|_| RemoteIpcError::new("invalid_constraint"))?;
            let s: AgendaSettings = client
                .rpc("update_agenda_settings", serde_json::to_value(input).unwrap())
                .map_err(map_remote_error)?;
            Ok(serde_json::to_value(s).unwrap())
        }
        "sync_agenda_notifications" => {
            let view: AgendaView = client
                .rpc("get_agenda", json!({ "as_of": opt_str(&args, "as_of") }))
                .map_err(map_remote_error)?;
            let count = view.items.len();
            Ok(json!({
                "notifications_enabled": view.settings.notifications_enabled,
                "evaluated_count": count,
                "dispatched_count": 0,
                "dispatched_keys": Vec::<String>::new(),
            }))
        }
        "list_custom_column_defs" => {
            let list: Vec<CustomColumnDefRow> = client
                .rpc(
                    "list_custom_column_defs",
                    json!({ "register": opt_str(&args, "register") }),
                )
                .map_err(map_remote_error)?;
            Ok(serde_json::to_value(list).unwrap())
        }
        "create_custom_column_def" => {
            let req = args.get("req").unwrap_or(&args);
            let input = NewCustomColumnDef {
                register: req_str(req, "register")?,
                name: req_str(req, "name")?,
                col_type: req_str(req, "col_type")?,
                sort_order: opt_i64(req, "sort_order").unwrap_or(0),
            };
            let row: CustomColumnDefRow = client
                .rpc(
                    "create_custom_column_def",
                    serde_json::to_value(input).unwrap(),
                )
                .map_err(map_remote_error)?;
            Ok(serde_json::to_value(row).unwrap())
        }
        "update_custom_column_def" => {
            let req = args.get("req").unwrap_or(&args);
            let input = UpdateCustomColumnDef {
                id: req_i64(req, "id")?,
                expected_version: req_i64(req, "expected_version")?,
                name: req_str(req, "name")?,
                sort_order: opt_i64(req, "sort_order").unwrap_or(0),
            };
            let row: CustomColumnDefRow = client
                .rpc(
                    "update_custom_column_def",
                    serde_json::to_value(input).unwrap(),
                )
                .map_err(map_remote_error)?;
            Ok(serde_json::to_value(row).unwrap())
        }
        "delete_custom_column_def" => {
            let _: Value = client
                .rpc("delete_custom_column_def", json!({ "id": req_i64(&args, "id")? }))
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "list_custom_column_values" => {
            let list: Vec<CustomColumnValueRow> = client
                .rpc(
                    "list_custom_column_values",
                    json!({
                        "register": req_str(&args, "register")?,
                        "record_id": opt_i64(&args, "record_id"),
                    }),
                )
                .map_err(map_remote_error)?;
            Ok(serde_json::to_value(list).unwrap())
        }
        "set_custom_column_value" => {
            let req = args.get("req").unwrap_or(&args);
            let expected_record_version =
                opt_i64(req, "expected_record_version").or_else(|| opt_i64(req, "expected_version"));
            let expected_cell_version = match req.get("expected_cell_version") {
                None => None,
                Some(Value::Null) => Some(None),
                Some(Value::Number(n)) => Some(Some(
                    n.as_i64()
                        .ok_or_else(|| RemoteIpcError::new("invalid_constraint"))?,
                )),
                Some(_) => return Err(RemoteIpcError::new("invalid_constraint")),
            };
            let input = SetCustomColumnValueChecked {
                column_def_id: req_i64(req, "column_def_id")?,
                record_id: req_i64(req, "record_id")?,
                value_text: opt_str(req, "value_text"),
                expected_record_version,
                expected_cell_version,
            };
            let mut payload = serde_json::to_value(&input).unwrap();
            if let Value::Object(ref mut map) = payload {
                match expected_cell_version {
                    None => {
                        map.remove("expected_cell_version");
                    }
                    Some(None) => {
                        map.insert("expected_cell_version".to_string(), Value::Null);
                    }
                    Some(Some(v)) => {
                        map.insert("expected_cell_version".to_string(), Value::from(v));
                    }
                }
            }
            let row: Option<CustomColumnValueRow> = client
                .rpc("set_custom_column_value", payload)
                .map_err(map_remote_error)?;
            Ok(serde_json::to_value(row).unwrap())
        }
        "list_attachments_meta" => {
            let list: Vec<AttachmentMetaRow> = client
                .rpc(
                    "list_attachments_meta",
                    json!({
                        "record_table": opt_str(&args, "record_table"),
                        "record_id": opt_i64(&args, "record_id"),
                    }),
                )
                .map_err(map_remote_error)?;
            Ok(serde_json::to_value(list).unwrap())
        }
        "add_attachment" => {
            let req = args.get("req").unwrap_or(&args);
            let row: AttachmentMetaRow = client
                .rpc("add_attachment", req.clone())
                .map_err(map_remote_error)?;
            Ok(serde_json::to_value(row).unwrap())
        }
        "read_attachment_bytes" => {
            let res: Value = client
                .rpc(
                    "read_attachment_bytes",
                    json!({ "attachment_id": req_i64(&args, "attachment_id")? }),
                )
                .map_err(map_remote_error)?;
            Ok(res)
        }
        "delete_attachment" => {
            let _: Value = client
                .rpc(
                    "delete_attachment",
                    json!({ "attachment_id": req_i64(&args, "attachment_id")? }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "list_exportable_registers" => {
            let res: Value = client
                .rpc("exportable_registers", Value::Null)
                .map_err(map_remote_error)?;
            Ok(res)
        }
        "export_register_csv" => {
            let req = args.get("req").unwrap_or(&args);
            let res: Value = client
                .rpc(
                    "export_csv",
                    json!({
                        "register": req_str(req, "register")?,
                        "include_secrets": opt_bool(req, "include_secrets").unwrap_or(false),
                        "typed_book_name": opt_str(req, "typed_book_name"),
                        "plaintext_confirmed": opt_bool(req, "plaintext_confirmed").unwrap_or(false),
                    }),
                )
                .map_err(map_remote_error)?;
            Ok(json!({
                "register": res["register"],
                "include_secrets": res["include_secrets"],
                "csv": res["csv"],
                "saved_path": Value::Null,
            }))
        }
        unknown => Err(RemoteIpcError::with_details(
            "internal",
            json!({ "detail": format!("unsupported hosted command: {unknown}") }),
        )),
    }
}
