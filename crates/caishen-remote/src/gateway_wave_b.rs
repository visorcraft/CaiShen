use caishen_core::{
    AccountOwnerInput, AuditLogEntry, AuditLogFilter, BalanceObservationRecord,
    BookHealthReport, BookSettingsSummary, Date, EducationCourseRow,
    EducationFundingCurrencyTotals, EducationFundingRow, EducationOverview,
    EducationPersonSummary, EducationProfileRow, NewEducationCourse, NewEducationFunding,
    NewEducationProfile, NewSignupBonus, NewSignupBonusRequirement, Patch, PersonDetail,
    SignupBonusRequirementView, SignupBonusView, UpdateAccount, UpdateBookSettings,
    UpdateEducationCourse, UpdateEducationFunding, UpdateEducationProfile, UpdatePerson,
    UpdateSignupBonus, UpsertSignupBonusRequirement,
};
use serde::Deserialize;
use serde_json::{json, Value};
use zeroize::Zeroize;

use crate::gateway::{
    account_row_dto, map_remote_error, opt_bool, opt_date_str, opt_i64, opt_minor_str, opt_str,
    parse_opt_bucket, parse_opt_date, parse_opt_minor, parse_req_date, parse_req_minor, req_i64,
    req_str, to_ipc_value, with_opt_number, AccountRowRpc, RemoteIpcError, ZeroizeJsonGuard,
};
use crate::Client;

fn parse_patch_str(v: &Value, key: &str) -> Result<Patch<String>, RemoteIpcError> {
    match v.get(key) {
        None => Ok(Patch::Keep),
        Some(Value::Null) => Ok(Patch::Clear),
        Some(Value::String(s)) => Ok(Patch::Set(s.clone())),
        Some(_) => Err(RemoteIpcError::new("invalid_constraint")),
    }
}

fn parse_patch_i64(v: &Value, key: &str) -> Result<Patch<i64>, RemoteIpcError> {
    match v.get(key) {
        None => Ok(Patch::Keep),
        Some(Value::Null) => Ok(Patch::Clear),
        Some(Value::Number(n)) => n
            .as_i64()
            .map(Patch::Set)
            .ok_or_else(|| RemoteIpcError::new("invalid_constraint")),
        Some(_) => Err(RemoteIpcError::new("invalid_constraint")),
    }
}

fn parse_patch_minor(
    v: &Value,
    key: &str,
    alias: Option<&str>,
) -> Result<Patch<i64>, RemoteIpcError> {
    let raw = v.get(key).or_else(|| alias.and_then(|a| v.get(a)));
    match raw {
        None => Ok(Patch::Keep),
        Some(Value::Null) => Ok(Patch::Clear),
        Some(Value::Number(n)) => n
            .as_i64()
            .map(Patch::Set)
            .ok_or_else(|| RemoteIpcError::new("invalid_money")),
        Some(Value::String(s)) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                Ok(Patch::Clear)
            } else {
                trimmed
                    .parse::<i64>()
                    .map(Patch::Set)
                    .map_err(|_| RemoteIpcError::new("invalid_money"))
            }
        }
        Some(_) => Err(RemoteIpcError::new("invalid_money")),
    }
}

fn parse_patch_date(v: &Value, key: &str) -> Result<Patch<Date>, RemoteIpcError> {
    match v.get(key) {
        None => Ok(Patch::Keep),
        Some(Value::Null) => Ok(Patch::Clear),
        Some(Value::String(raw)) => {
            let s = raw.trim();
            if s.is_empty() {
                Ok(Patch::Clear)
            } else {
                Date::parse_iso(s)
                    .map(Patch::Set)
                    .ok_or_else(|| RemoteIpcError::new("invalid_date"))
            }
        }
        Some(_) => Err(RemoteIpcError::new("invalid_date")),
    }
}

fn signup_bonus_req_dto(r: SignupBonusRequirementView) -> Value {
    json!({
        "id": r.id,
        "bonus_id": r.bonus_id,
        "sort_order": r.sort_order,
        "kind": r.kind,
        "label": r.label,
        "target_amount_minor": opt_minor_str(r.target_amount_minor),
        "current_amount_minor": r.current_amount_minor.to_string(),
        "currency_code": r.currency_code,
        "target_count": r.target_count,
        "current_count": r.current_count,
        "unit_label": r.unit_label,
        "window_days": r.window_days,
        "deadline_on": opt_date_str(r.deadline_on),
        "effective_deadline_on": opt_date_str(r.effective_deadline_on),
        "days_remaining": r.days_remaining,
        "progress_bps": r.progress_bps,
        "completed": r.completed,
        "satisfied": r.satisfied,
        "notes": r.notes,
    })
}

fn signup_bonus_dto(b: SignupBonusView) -> Value {
    json!({
        "id": b.id,
        "account_id": b.account_id,
        "account_name": b.account_name,
        "account_kind": b.account_kind,
        "account_currency": b.account_currency,
        "title": b.title,
        "status": b.status,
        "started_on": b.started_on.to_string(),
        "window_days": b.window_days,
        "deadline_on": opt_date_str(b.deadline_on),
        "effective_deadline_on": opt_date_str(b.effective_deadline_on),
        "days_remaining": b.days_remaining,
        "reward_kind": b.reward_kind,
        "reward_cash_minor": opt_minor_str(b.reward_cash_minor),
        "reward_currency": b.reward_currency,
        "reward_points": opt_minor_str(b.reward_points),
        "reward_unit": b.reward_unit,
        "reward_text": b.reward_text,
        "received_on": opt_date_str(b.received_on),
        "notes": b.notes,
        "version": b.version,
        "requirements": b
            .requirements
            .into_iter()
            .map(signup_bonus_req_dto)
            .collect::<Vec<_>>(),
        "all_requirements_met": b.all_requirements_met,
        "earliest_open_deadline": opt_date_str(b.earliest_open_deadline),
    })
}

fn education_course_dto(c: EducationCourseRow) -> Value {
    json!({
        "id": c.id,
        "person_id": c.person_id,
        "person_name": c.person_name,
        "profile_id": c.profile_id,
        "school_name": c.school_name,
        "grade_or_term": c.grade_or_term,
        "subject": c.subject,
        "course_name": c.course_name,
        "status": c.status,
        "estimated_completion_on": opt_date_str(c.estimated_completion_on),
        "completed_on": opt_date_str(c.completed_on),
        "credits_bps": c.credits_bps,
        "grade_mark": c.grade_mark,
        "notes": c.notes,
        "version": c.version,
    })
}

fn education_funding_dto(f: EducationFundingRow) -> Value {
    json!({
        "id": f.id,
        "person_id": f.person_id,
        "person_name": f.person_name,
        "recorded_on": f.recorded_on.to_string(),
        "academic_term": f.academic_term,
        "kind": f.kind,
        "title": f.title,
        "source_or_institution": f.source_or_institution,
        "from_account_id": f.from_account_id,
        "from_account_name": f.from_account_name,
        "amount_minor": f.amount_minor.to_string(),
        "currency_code": f.currency_code,
        "confirmation_number": f.confirmation_number,
        "notes": f.notes,
        "version": f.version,
    })
}

fn education_funding_totals_dto(t: EducationFundingCurrencyTotals) -> Value {
    json!({
        "currency_code": t.currency_code,
        "scholarship_minor": t.scholarship_minor.to_string(),
        "grant_minor": t.grant_minor.to_string(),
        "withdrawal_529_minor": t.withdrawal_529_minor.to_string(),
        "out_of_pocket_minor": t.out_of_pocket_minor.to_string(),
        "tuition_minor": t.tuition_minor.to_string(),
        "total_funding_minor": t.total_funding_minor.to_string(),
        "net_out_of_pocket_gap_minor": t.net_out_of_pocket_gap_minor.to_string(),
    })
}

fn education_person_summary_dto(s: EducationPersonSummary) -> Value {
    json!({
        "person_id": s.person_id,
        "person_name": s.person_name,
        "profile_count": s.profile_count,
        "courses_completed": s.courses_completed,
        "courses_in_progress": s.courses_in_progress,
        "courses_planned": s.courses_planned,
        "courses_dropped": s.courses_dropped,
        "completed_credits_bps": s.completed_credits_bps,
        "funding_by_currency": s
            .funding_by_currency
            .into_iter()
            .map(education_funding_totals_dto)
            .collect::<Vec<_>>(),
    })
}

fn education_overview_dto(o: EducationOverview) -> Value {
    json!({
        "person_id": o.person_id,
        "profiles": o.profiles,
        "courses": o
            .courses
            .into_iter()
            .map(education_course_dto)
            .collect::<Vec<_>>(),
        "funding": o
            .funding
            .into_iter()
            .map(education_funding_dto)
            .collect::<Vec<_>>(),
        "per_person": o
            .per_person
            .into_iter()
            .map(education_person_summary_dto)
            .collect::<Vec<_>>(),
        "total_courses_completed": o.total_courses_completed,
        "total_courses_in_progress": o.total_courses_in_progress,
        "total_courses_planned": o.total_courses_planned,
        "total_courses_dropped": o.total_courses_dropped,
        "total_completed_credits_bps": o.total_completed_credits_bps,
        "total_funding_by_currency": o
            .total_funding_by_currency
            .into_iter()
            .map(education_funding_totals_dto)
            .collect::<Vec<_>>(),
    })
}

fn balance_observation_dto(r: BalanceObservationRecord) -> Value {
    json!({
        "id": r.id,
        "account_id": r.account_id,
        "amount_minor": opt_minor_str(r.amount_minor),
        "currency_code": r.currency_code,
        "as_of": r.as_of.to_string(),
        "recorded_at": r.recorded_at,
        "source": r.source,
        "correction_of": r.correction_of,
    })
}

pub(crate) fn dispatch_wave_b(
    client: &Client,
    command: &str,
    args: ZeroizeJsonGuard,
) -> Result<Value, RemoteIpcError> {
    match command {
        "list_balance_observations" => {
            let account_id = req_i64(&args, "account_id")?;
            let limit = match opt_i64(&args, "limit") {
                Some(n) if n < 0 => return Err(RemoteIpcError::new("invalid_constraint")),
                Some(n) => Some(n as usize),
                None => None,
            };
            let rows: Vec<BalanceObservationRecord> = client
                .rpc(
                    "list_balance_observations",
                    json!({ "account_id": account_id, "limit": limit }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Array(
                rows.into_iter().map(balance_observation_dto).collect(),
            ))
        }
        // ---- Account Notes & Lifecycle (6) ----
        "update_account_notes" => {
            let resp: AccountRowRpc = client
                .rpc(
                    "update_account_notes",
                    json!({
                        "account_id": req_i64(&args, "account_id")?,
                        "notes": opt_str(&args, "notes"),
                        "expected_version": req_i64(&args, "expected_version")?,
                        "include_numbers": true,
                    }),
                )
                .map_err(map_remote_error)?;
            Ok(with_opt_number(
                account_row_dto(resp.row),
                "account_number",
                resp.account_number.as_deref(),
            ))
        }
        "update_account" => {
            let account_id = req_i64(&args, "account_id")?;
            let p = args
                .get("patch")
                .filter(|v| v.is_object())
                .ok_or_else(|| RemoteIpcError::new("invalid_constraint"))?;
            let owners = match p.get("owners") {
                None | Some(Value::Null) => None,
                Some(v) => Some(
                    Vec::<AccountOwnerInput>::deserialize(v)
                        .map_err(|_| RemoteIpcError::new("invalid_constraint"))?,
                ),
            };
            let patch = UpdateAccount {
                expected_version: req_i64(p, "expected_version")?,
                name: opt_str(p, "name"),
                kind: opt_str(p, "kind"),
                subtype: parse_patch_str(p, "subtype")?,
                institution_id: parse_patch_i64(p, "institution_id")?,
                login_id: parse_patch_i64(p, "login_id")?,
                login_url: parse_patch_str(p, "login_url")?,
                login_username: parse_patch_str(p, "login_username")?,
                currency: opt_str(p, "currency"),
                opened_on: parse_patch_date(p, "opened_on")?,
                closed_on: parse_patch_date(p, "closed_on")?,
                counts_toward_net_worth: opt_bool(p, "counts_toward_net_worth"),
                bucket: parse_opt_bucket(p, "bucket")?,
                business: opt_bool(p, "business"),
                notes: parse_patch_str(p, "notes")?,
                last4: parse_patch_str(p, "last4")?,
                account_number: parse_patch_str(p, "account_number")?,
                due_day: parse_patch_i64(p, "due_day")?,
                statement_close_day: parse_patch_i64(p, "statement_close_day")?,
                credit_limit: parse_patch_minor(p, "credit_limit_minor", Some("credit_limit"))?,
                pending_amount: parse_patch_minor(
                    p,
                    "pending_amount_minor",
                    Some("pending_amount"),
                )?,
                annual_fee: parse_patch_minor(p, "annual_fee_minor", Some("annual_fee"))?,
                autopay_kind: parse_patch_str(p, "autopay_kind")?,
                pay_from_account_id: parse_patch_i64(p, "pay_from_account_id")?,
                owners,
            };
            let resp: AccountRowRpc = client
                .rpc(
                    "update_account",
                    json!({
                        "account_id": account_id,
                        "patch": patch,
                        "include_numbers": true,
                    }),
                )
                .map_err(map_remote_error)?;
            Ok(with_opt_number(
                account_row_dto(resp.row),
                "account_number",
                resp.account_number.as_deref(),
            ))
        }
        "set_account_secret_note" => {
            let payload = ZeroizeJsonGuard(json!({
                "account_id": req_i64(&args, "account_id")?,
                "secret_note": opt_str(&args, "secret_note"),
                "expected_version": req_i64(&args, "expected_version")?,
                "include_numbers": true,
            }));
            let resp: AccountRowRpc = client
                .rpc_typed("set_account_secret_note", &*payload)
                .map_err(map_remote_error)?;
            Ok(with_opt_number(
                account_row_dto(resp.row),
                "account_number",
                resp.account_number.as_deref(),
            ))
        }
        "close_account" => {
            let closed_on = parse_req_date(&args, "closed_on")?;
            let resp: AccountRowRpc = client
                .rpc(
                    "close_account",
                    json!({
                        "account_id": req_i64(&args, "account_id")?,
                        "closed_on": closed_on,
                        "expected_version": req_i64(&args, "expected_version")?,
                        "include_numbers": true,
                    }),
                )
                .map_err(map_remote_error)?;
            Ok(with_opt_number(
                account_row_dto(resp.row),
                "account_number",
                resp.account_number.as_deref(),
            ))
        }
        "reopen_account" => {
            let resp: AccountRowRpc = client
                .rpc(
                    "reopen_account",
                    json!({
                        "account_id": req_i64(&args, "account_id")?,
                        "expected_version": req_i64(&args, "expected_version")?,
                        "include_numbers": true,
                    }),
                )
                .map_err(map_remote_error)?;
            Ok(with_opt_number(
                account_row_dto(resp.row),
                "account_number",
                resp.account_number.as_deref(),
            ))
        }
        "delete_account" => {
            let _: Value = client
                .rpc(
                    "delete_account",
                    json!({
                        "account_id": req_i64(&args, "account_id")?,
                        "expected_version": req_i64(&args, "expected_version")?,
                    }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }

        // ---- People CRUD (5) ----
        "get_person" => {
            let detail: PersonDetail = client
                .rpc(
                    "get_person",
                    json!({ "person_id": req_i64(&args, "person_id")? }),
                )
                .map_err(map_remote_error)?;
            to_ipc_value(detail)
        }
        "update_person" => {
            let person_id = req_i64(&args, "person_id")?;
            let p = args
                .get("patch")
                .filter(|v| v.is_object())
                .ok_or_else(|| RemoteIpcError::new("invalid_constraint"))?;
            let mut patch = UpdatePerson {
                legal_name: opt_str(p, "legal_name"),
                preferred_name: opt_str(p, "preferred_name"),
                kind: opt_str(p, "kind"),
                color: parse_patch_str(p, "color")?,
                relationship: parse_patch_str(p, "relationship")?,
                dob: parse_patch_date(p, "dob")?,
                phone: parse_patch_str(p, "phone")?,
                email: parse_patch_str(p, "email")?,
                address: parse_patch_str(p, "address")?,
                tax_id: parse_patch_str(p, "tax_id")?,
                tax_id_kind: parse_patch_str(p, "tax_id_kind")?,
                archived: opt_bool(p, "archived"),
            };
            let payload = ZeroizeJsonGuard(json!({ "person_id": person_id, "patch": &patch }));
            let res: Result<PersonDetail, RemoteIpcError> = client
                .rpc_typed("update_person", &*payload)
                .map_err(map_remote_error);
            if let Patch::Set(ref mut s) = patch.tax_id {
                s.zeroize();
            }
            to_ipc_value(res?)
        }
        "archive_person" => {
            let detail: PersonDetail = client
                .rpc(
                    "archive_person",
                    json!({ "person_id": req_i64(&args, "person_id")? }),
                )
                .map_err(map_remote_error)?;
            to_ipc_value(detail)
        }
        "unarchive_person" => {
            let detail: PersonDetail = client
                .rpc(
                    "unarchive_person",
                    json!({ "person_id": req_i64(&args, "person_id")? }),
                )
                .map_err(map_remote_error)?;
            to_ipc_value(detail)
        }
        "delete_person" => {
            let _: Value = client
                .rpc(
                    "delete_person",
                    json!({ "person_id": req_i64(&args, "person_id")? }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }

        // ---- Sign-Up Bonuses (8) ----
        "list_signup_bonuses" => {
            let rows: Vec<SignupBonusView> = client
                .rpc(
                    "list_signup_bonuses",
                    json!({
                        "account_id": opt_i64(&args, "account_id"),
                        "status": opt_str(&args, "status"),
                    }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Array(rows.into_iter().map(signup_bonus_dto).collect()))
        }
        "get_signup_bonus" => {
            let row: SignupBonusView = client
                .rpc(
                    "get_signup_bonus",
                    json!({ "bonus_id": req_i64(&args, "bonus_id")? }),
                )
                .map_err(map_remote_error)?;
            Ok(signup_bonus_dto(row))
        }
        "create_signup_bonus" => {
            let inp = args.get("input").unwrap_or(&args);
            let raw_reqs = inp
                .get("requirements")
                .and_then(Value::as_array)
                .map(Vec::as_slice)
                .unwrap_or(&[]);
            let mut requirements = Vec::with_capacity(raw_reqs.len());
            for item in raw_reqs {
                requirements.push(NewSignupBonusRequirement {
                    sort_order: opt_i64(item, "sort_order"),
                    kind: req_str(item, "kind")?,
                    label: opt_str(item, "label"),
                    target_amount_minor: parse_opt_minor(item, "target_amount_minor")?,
                    current_amount_minor: parse_opt_minor(item, "current_amount_minor")?,
                    currency_code: opt_str(item, "currency_code"),
                    target_count: opt_i64(item, "target_count"),
                    current_count: opt_i64(item, "current_count"),
                    unit_label: opt_str(item, "unit_label"),
                    window_days: opt_i64(item, "window_days"),
                    deadline_on: parse_opt_date(item, "deadline_on")?,
                    completed: opt_bool(item, "completed"),
                    notes: opt_str(item, "notes"),
                });
            }
            let input = NewSignupBonus {
                account_id: req_i64(inp, "account_id")?,
                title: req_str(inp, "title")?,
                status: opt_str(inp, "status"),
                started_on: parse_req_date(inp, "started_on")?,
                window_days: opt_i64(inp, "window_days"),
                deadline_on: parse_opt_date(inp, "deadline_on")?,
                reward_kind: req_str(inp, "reward_kind")?,
                reward_cash_minor: parse_opt_minor(inp, "reward_cash_minor")?,
                reward_currency: opt_str(inp, "reward_currency"),
                reward_points: parse_opt_minor(inp, "reward_points")?,
                reward_unit: opt_str(inp, "reward_unit"),
                reward_text: opt_str(inp, "reward_text"),
                received_on: parse_opt_date(inp, "received_on")?,
                notes: opt_str(inp, "notes"),
                requirements,
            };
            let row: SignupBonusView = client
                .rpc("create_signup_bonus", json!({ "input": input }))
                .map_err(map_remote_error)?;
            Ok(signup_bonus_dto(row))
        }
        "update_signup_bonus" => {
            let bonus_id = req_i64(&args, "bonus_id")?;
            let p = args
                .get("patch")
                .filter(|v| v.is_object())
                .ok_or_else(|| RemoteIpcError::new("invalid_constraint"))?;
            let patch = UpdateSignupBonus {
                expected_version: opt_i64(p, "expected_version"),
                account_id: opt_i64(p, "account_id"),
                title: opt_str(p, "title"),
                status: opt_str(p, "status"),
                started_on: parse_opt_date(p, "started_on")?,
                window_days: parse_patch_i64(p, "window_days")?,
                deadline_on: parse_patch_date(p, "deadline_on")?,
                reward_kind: opt_str(p, "reward_kind"),
                reward_cash_minor: parse_patch_minor(p, "reward_cash_minor", None)?,
                reward_currency: parse_patch_str(p, "reward_currency")?,
                reward_points: parse_patch_minor(p, "reward_points", None)?,
                reward_unit: parse_patch_str(p, "reward_unit")?,
                reward_text: parse_patch_str(p, "reward_text")?,
                received_on: parse_patch_date(p, "received_on")?,
                notes: parse_patch_str(p, "notes")?,
            };
            let row: SignupBonusView = client
                .rpc(
                    "update_signup_bonus",
                    json!({ "bonus_id": bonus_id, "patch": patch }),
                )
                .map_err(map_remote_error)?;
            Ok(signup_bonus_dto(row))
        }
        "delete_signup_bonus" => {
            let _: Value = client
                .rpc(
                    "delete_signup_bonus",
                    json!({ "bonus_id": req_i64(&args, "bonus_id")? }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "upsert_signup_bonus_requirement" => {
            let bonus_id = req_i64(&args, "bonus_id")?;
            let inp = args
                .get("input")
                .filter(|v| v.is_object())
                .ok_or_else(|| RemoteIpcError::new("invalid_constraint"))?;
            let input = UpsertSignupBonusRequirement {
                id: opt_i64(inp, "id"),
                sort_order: opt_i64(inp, "sort_order"),
                kind: req_str(inp, "kind")?,
                label: opt_str(inp, "label"),
                target_amount_minor: parse_opt_minor(inp, "target_amount_minor")?,
                current_amount_minor: parse_opt_minor(inp, "current_amount_minor")?,
                currency_code: opt_str(inp, "currency_code"),
                target_count: opt_i64(inp, "target_count"),
                current_count: opt_i64(inp, "current_count"),
                unit_label: opt_str(inp, "unit_label"),
                window_days: opt_i64(inp, "window_days"),
                deadline_on: parse_opt_date(inp, "deadline_on")?,
                completed: opt_bool(inp, "completed"),
                notes: opt_str(inp, "notes"),
            };
            let row: SignupBonusView = client
                .rpc(
                    "upsert_signup_bonus_requirement",
                    json!({ "bonus_id": bonus_id, "input": input }),
                )
                .map_err(map_remote_error)?;
            Ok(signup_bonus_dto(row))
        }
        "update_signup_bonus_requirement_progress" => {
            let row: SignupBonusView = client
                .rpc(
                    "update_signup_bonus_requirement_progress",
                    json!({
                        "requirement_id": req_i64(&args, "requirement_id")?,
                        "current_amount_minor": parse_opt_minor(&args, "current_amount_minor")?,
                        "current_count": opt_i64(&args, "current_count"),
                        "completed": opt_bool(&args, "completed"),
                    }),
                )
                .map_err(map_remote_error)?;
            Ok(signup_bonus_dto(row))
        }
        "delete_signup_bonus_requirement" => {
            let row: SignupBonusView = client
                .rpc(
                    "delete_signup_bonus_requirement",
                    json!({ "requirement_id": req_i64(&args, "requirement_id")? }),
                )
                .map_err(map_remote_error)?;
            Ok(signup_bonus_dto(row))
        }

        // ---- Education / School & Courses (13) ----
        "get_education_overview" => {
            let ov: EducationOverview = client
                .rpc(
                    "get_education_overview",
                    json!({ "person_id": opt_i64(&args, "person_id") }),
                )
                .map_err(map_remote_error)?;
            Ok(education_overview_dto(ov))
        }
        "list_education_profiles" => {
            let rows: Vec<EducationProfileRow> = client
                .rpc(
                    "list_education_profiles",
                    json!({ "person_id": opt_i64(&args, "person_id") }),
                )
                .map_err(map_remote_error)?;
            to_ipc_value(rows)
        }
        "create_education_profile" => {
            let inp = args.get("input").unwrap_or(&args);
            let mut input = NewEducationProfile {
                person_id: req_i64(inp, "person_id")?,
                school_name: req_str(inp, "school_name")?,
                student_id: opt_str(inp, "student_id"),
                current_grade: opt_str(inp, "current_grade"),
                portal_url: opt_str(inp, "portal_url"),
                portal_username: opt_str(inp, "portal_username"),
                portal_password: opt_str(inp, "portal_password"),
                grade_schedule_notes: opt_str(inp, "grade_schedule_notes"),
                notes: opt_str(inp, "notes"),
            };
            let payload = ZeroizeJsonGuard(json!({ "input": &input }));
            let res: Result<EducationProfileRow, RemoteIpcError> = client
                .rpc_typed("create_education_profile", &*payload)
                .map_err(map_remote_error);
            if let Some(ref mut pw) = input.portal_password {
                pw.zeroize();
            }
            to_ipc_value(res?)
        }
        "update_education_profile" => {
            let profile_id = req_i64(&args, "profile_id")?;
            let p = args
                .get("patch")
                .filter(|v| v.is_object())
                .ok_or_else(|| RemoteIpcError::new("invalid_constraint"))?;
            let mut patch = UpdateEducationProfile {
                expected_version: opt_i64(p, "expected_version"),
                person_id: opt_i64(p, "person_id"),
                school_name: opt_str(p, "school_name"),
                student_id: parse_patch_str(p, "student_id")?,
                current_grade: parse_patch_str(p, "current_grade")?,
                portal_url: parse_patch_str(p, "portal_url")?,
                portal_username: parse_patch_str(p, "portal_username")?,
                portal_password: parse_patch_str(p, "portal_password")?,
                grade_schedule_notes: parse_patch_str(p, "grade_schedule_notes")?,
                notes: parse_patch_str(p, "notes")?,
            };
            let payload = ZeroizeJsonGuard(json!({ "profile_id": profile_id, "patch": &patch }));
            let res: Result<EducationProfileRow, RemoteIpcError> = client
                .rpc_typed("update_education_profile", &*payload)
                .map_err(map_remote_error);
            if let Patch::Set(ref mut pw) = patch.portal_password {
                pw.zeroize();
            }
            to_ipc_value(res?)
        }
        "delete_education_profile" => {
            let _: Value = client
                .rpc(
                    "delete_education_profile",
                    json!({ "profile_id": req_i64(&args, "profile_id")? }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "list_education_courses" => {
            let rows: Vec<EducationCourseRow> = client
                .rpc(
                    "list_education_courses",
                    json!({
                        "person_id": opt_i64(&args, "person_id"),
                        "profile_id": opt_i64(&args, "profile_id"),
                        "status": opt_str(&args, "status"),
                    }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Array(
                rows.into_iter().map(education_course_dto).collect(),
            ))
        }
        "create_education_course" => {
            let inp = args.get("input").unwrap_or(&args);
            let input = NewEducationCourse {
                person_id: req_i64(inp, "person_id")?,
                profile_id: opt_i64(inp, "profile_id"),
                grade_or_term: opt_str(inp, "grade_or_term"),
                subject: opt_str(inp, "subject"),
                course_name: req_str(inp, "course_name")?,
                status: opt_str(inp, "status"),
                estimated_completion_on: parse_opt_date(inp, "estimated_completion_on")?,
                completed_on: parse_opt_date(inp, "completed_on")?,
                credits_bps: opt_i64(inp, "credits_bps"),
                grade_mark: opt_str(inp, "grade_mark"),
                notes: opt_str(inp, "notes"),
            };
            let row: EducationCourseRow = client
                .rpc("create_education_course", json!({ "input": input }))
                .map_err(map_remote_error)?;
            Ok(education_course_dto(row))
        }
        "update_education_course" => {
            let course_id = req_i64(&args, "course_id")?;
            let p = args
                .get("patch")
                .filter(|v| v.is_object())
                .ok_or_else(|| RemoteIpcError::new("invalid_constraint"))?;
            let patch = UpdateEducationCourse {
                expected_version: opt_i64(p, "expected_version"),
                person_id: opt_i64(p, "person_id"),
                profile_id: parse_patch_i64(p, "profile_id")?,
                grade_or_term: parse_patch_str(p, "grade_or_term")?,
                subject: parse_patch_str(p, "subject")?,
                course_name: opt_str(p, "course_name"),
                status: opt_str(p, "status"),
                estimated_completion_on: parse_patch_date(p, "estimated_completion_on")?,
                completed_on: parse_patch_date(p, "completed_on")?,
                credits_bps: parse_patch_i64(p, "credits_bps")?,
                grade_mark: parse_patch_str(p, "grade_mark")?,
                notes: parse_patch_str(p, "notes")?,
            };
            let row: EducationCourseRow = client
                .rpc(
                    "update_education_course",
                    json!({ "course_id": course_id, "patch": patch }),
                )
                .map_err(map_remote_error)?;
            Ok(education_course_dto(row))
        }
        "delete_education_course" => {
            let _: Value = client
                .rpc(
                    "delete_education_course",
                    json!({ "course_id": req_i64(&args, "course_id")? }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }
        "list_education_funding" => {
            let rows: Vec<EducationFundingRow> = client
                .rpc(
                    "list_education_funding",
                    json!({
                        "person_id": opt_i64(&args, "person_id"),
                        "kind": opt_str(&args, "kind"),
                    }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Array(
                rows.into_iter().map(education_funding_dto).collect(),
            ))
        }
        "create_education_funding" => {
            let inp = args.get("input").unwrap_or(&args);
            let input = NewEducationFunding {
                person_id: req_i64(inp, "person_id")?,
                recorded_on: parse_req_date(inp, "recorded_on")?,
                academic_term: opt_str(inp, "academic_term"),
                kind: req_str(inp, "kind")?,
                title: req_str(inp, "title")?,
                source_or_institution: opt_str(inp, "source_or_institution"),
                from_account_id: opt_i64(inp, "from_account_id"),
                amount_minor: parse_req_minor(inp, "amount_minor")?,
                currency_code: req_str(inp, "currency_code")?,
                confirmation_number: opt_str(inp, "confirmation_number"),
                notes: opt_str(inp, "notes"),
            };
            let row: EducationFundingRow = client
                .rpc("create_education_funding", json!({ "input": input }))
                .map_err(map_remote_error)?;
            Ok(education_funding_dto(row))
        }
        "update_education_funding" => {
            let funding_id = req_i64(&args, "funding_id")?;
            let p = args
                .get("patch")
                .filter(|v| v.is_object())
                .ok_or_else(|| RemoteIpcError::new("invalid_constraint"))?;
            let patch = UpdateEducationFunding {
                expected_version: opt_i64(p, "expected_version"),
                person_id: opt_i64(p, "person_id"),
                recorded_on: parse_opt_date(p, "recorded_on")?,
                academic_term: parse_patch_str(p, "academic_term")?,
                kind: opt_str(p, "kind"),
                title: opt_str(p, "title"),
                source_or_institution: parse_patch_str(p, "source_or_institution")?,
                from_account_id: parse_patch_i64(p, "from_account_id")?,
                amount_minor: parse_opt_minor(p, "amount_minor")?,
                currency_code: opt_str(p, "currency_code"),
                confirmation_number: parse_patch_str(p, "confirmation_number")?,
                notes: parse_patch_str(p, "notes")?,
            };
            let row: EducationFundingRow = client
                .rpc(
                    "update_education_funding",
                    json!({ "funding_id": funding_id, "patch": patch }),
                )
                .map_err(map_remote_error)?;
            Ok(education_funding_dto(row))
        }
        "delete_education_funding" => {
            let _: Value = client
                .rpc(
                    "delete_education_funding",
                    json!({ "funding_id": req_i64(&args, "funding_id")? }),
                )
                .map_err(map_remote_error)?;
            Ok(Value::Null)
        }

        // ---- Book Settings, Audit Log & Health (3) ----
        "update_book_settings" => {
            let p = args.get("patch").unwrap_or(&args);
            let patch = UpdateBookSettings::deserialize(p)
                .map_err(|_| RemoteIpcError::new("invalid_constraint"))?;
            let tz_changed = patch.time_zone.is_some();
            let summary: BookSettingsSummary = client
                .rpc("update_book_settings", json!({ "patch": patch }))
                .map_err(map_remote_error)?;
            client.update_cached_book_status(summary.clone());
            if tz_changed {
                let _ = client.refresh_cached_status();
            }
            to_ipc_value(summary)
        }
        "list_audit_log" => {
            let filter: Option<AuditLogFilter> = match args.get("filter") {
                None | Some(Value::Null) => None,
                Some(v) => Some(
                    AuditLogFilter::deserialize(v)
                        .map_err(|_| RemoteIpcError::new("invalid_constraint"))?,
                ),
            };
            let entries: Vec<AuditLogEntry> = client
                .rpc("list_audit_log", json!({ "filter": filter }))
                .map_err(map_remote_error)?;
            to_ipc_value(entries)
        }
        "book_health_check" => {
            let report: BookHealthReport = client
                .rpc("book_health_check", Value::Null)
                .map_err(map_remote_error)?;
            to_ipc_value(report)
        }

        unknown => Err(RemoteIpcError::with_details(
            "internal",
            json!({ "detail": format!("unsupported hosted command: {unknown}") }),
        )),
    }
}
