use std::sync::{Arc, RwLock};

use caishen_core::{
    about_info, parse_minor_units, BeneficiaryInput, Book, BookError, CardAuthorizedUserRecord,
    CardExtrasInput, CardPriorProductInput, CardRewardRuleInput, CashExtrasInput, Date,
    ExpectedInflowDetail, LoanDetailInput, LoyaltyActivityInput, LoyaltyBalanceEdit,
    LoyaltyTransferInput, MoneyError, NewAccount, NewAttachment, NewBenefitsRecord, NewBudgetLine,
    NewContributionEntry, NewCreditScore, NewCustomColumnDef, NewEmployment, NewIdentityDocument,
    NewIncomeLine, NewLoyaltyProgram, NewPerson, NewPinnedLink, NewPolicy, NewProperty, NewQuote,
    NewService, NewTaxInstallment, NewTaxPayment, NewTaxYear, NewVehicle, PayrollSplitInput,
    PolicyBeneficiaryInput, PolicyCashValueEdit, PolicyCoverageInput, PropertyValueEdit,
    RegisterFilter, RetirementEducationDetailInput, SaveBalance,
    SetCustomColumnValue, UpdateAgendaSettings, UpdateBenefitsRecord, UpdateBudgetLine,
    UpdateContributionEntry, UpdateCreditScore, UpdateCustomColumnDef, UpdateEmployment,
    UpdateIdentityDocument, UpdateIncomeLine, UpdateLoyaltyProgram, UpdatePinnedLink, UpdatePolicy,
    UpdateProperty, UpdateService, UpdateTaxInstallment, UpdateTaxPayment, UpdateVehicle,
    UpsertContributionLimit, VehicleOdometerInput, VehicleValueEdit, VehicleWarrantyInput,
};
use serde::de::DeserializeOwned;
use serde_json::{json, Value};

#[derive(Debug, Clone)]
pub struct RpcError {
    pub status: u16,
    pub code: String,
    pub detail: Option<String>,
}

impl RpcError {
    pub fn bad_request(code: impl Into<String>, detail: impl Into<String>) -> Self {
        Self {
            status: 400,
            code: code.into(),
            detail: Some(detail.into()),
        }
    }

    pub fn from_book(err: BookError) -> Self {
        let (status, code, detail) = match err {
            BookError::Locked => (423, "locked", None),
            BookError::BookBusy => (423, "book_busy", None),
            BookError::Conflict => (409, "conflict", None),
            BookError::PersonInUse => (409, "person_in_use", None),
            BookError::SecretFieldNotFilterable => (400, "secret_field_not_filterable", None),
            BookError::InvalidConstraint(k) => (400, "invalid_constraint", Some(format!("{k:?}"))),
            BookError::Money(MoneyError::Overflow) => (400, "money_overflow", None),
            BookError::Money(MoneyError::BadRatio) => (400, "bad_ratio", None),
            BookError::ImportBlockedUnclassified => (409, "import_blocked_unclassified", None),
            BookError::ImportBlockedConflict => (409, "import_blocked_conflict", None),
            BookError::ImportAlreadyPopulated => (409, "import_already_populated", None),
            BookError::ImportParse(d) => (400, "import_parse", Some(d)),
            BookError::WrongPassphrase => (401, "wrong_passphrase", None),
            BookError::LossNotAcknowledged => (400, "loss_not_acknowledged", None),
            BookError::Passphrase(p) => (400, "passphrase_invalid", Some(p.to_string())),
            BookError::Migration(d) => (500, "migration", Some(d)),
            BookError::Other(d) => {
                if d.contains("not found") {
                    (404, "not_found", Some(d))
                } else {
                    (500, "internal", Some(d))
                }
            }
        };
        Self {
            status,
            code: code.to_string(),
            detail,
        }
    }

    pub fn to_json(&self) -> Value {
        match &self.detail {
            Some(d) => json!({ "code": self.code, "detail": d }),
            None => json!({ "code": self.code }),
        }
    }
}

pub fn is_mutating_rpc(method: &str) -> bool {
    !matches!(
        method,
        "get_about_info"
            | "book_status"
            | "today"
            | "snapshot_on"
            | "list_people"
            | "list_accounts"
            | "needs_review"
            | "footer"
            | "parse_money_input"
            | "search_book"
            | "reveal_secret"
            | "list_currencies"
            | "list_quotes"
            | "list_investments"
            | "list_account_subtypes"
            | "list_retirement_and_education"
            | "list_benefits_records"
            | "list_loans"
            | "list_properties"
            | "live_net_worth"
            | "list_snapshots"
            | "list_policies"
            | "list_vehicles"
            | "list_cards"
            | "list_cash_accounts"
            | "get_budget_view"
            | "list_services"
            | "contributions_overview"
            | "list_tax_years"
            | "get_tax_year"
            | "list_pinned_links"
            | "list_loyalty_programs"
            | "list_loyalty_activities"
            | "list_identity_documents"
            | "list_credit_scores"
            | "list_latest_credit_scores"
            | "get_agenda"
            | "get_agenda_settings"
            | "list_custom_column_defs"
            | "list_custom_column_values"
            | "list_attachments_meta"
            | "read_attachment_bytes"
            | "exportable_registers"
            | "export_csv"
    )
}

fn parse_params<T: DeserializeOwned>(params: Value) -> Result<T, RpcError> {
    serde_json::from_value(params)
        .map_err(|e| RpcError::bad_request("invalid_params", e.to_string()))
}

fn to_json<T: serde::Serialize>(val: T) -> Result<Value, RpcError> {
    serde_json::to_value(val).map_err(|e| RpcError {
        status: 500,
        code: "internal".to_string(),
        detail: Some(e.to_string()),
    })
}

fn opt_i64(params: &Value, key: &str) -> Option<i64> {
    params.get(key).and_then(Value::as_i64)
}

fn req_i64(params: &Value, key: &str) -> Result<i64, RpcError> {
    opt_i64(params, key).ok_or_else(|| RpcError::bad_request("invalid_params", format!("missing {key}")))
}

fn opt_bool(params: &Value, key: &str) -> Option<bool> {
    params.get(key).and_then(Value::as_bool)
}

fn opt_str<'a>(params: &'a Value, key: &str) -> Option<&'a str> {
    params.get(key).and_then(Value::as_str)
}

fn req_str<'a>(params: &'a Value, key: &str) -> Result<&'a str, RpcError> {
    opt_str(params, key).ok_or_else(|| RpcError::bad_request("invalid_params", format!("missing {key}")))
}

/// Dispatches an authenticated RPC method against the hosted [`Book`] handle.
pub fn dispatch_rpc(
    book_lock: &Arc<RwLock<Book>>,
    method: &str,
    params: Value,
) -> Result<Value, RpcError> {
    match method {
        // ---- Read-only queries (shared read lock) ----
        "get_about_info" => to_json(about_info()),
        "book_status" => {
            let book = book_lock.read().expect("book lock poisoned");
            let settings = book.settings().map_err(RpcError::from_book)?;
            to_json(settings)
        }
        "today" => {
            let book = book_lock.read().expect("book lock poisoned");
            let today = book.today().map_err(RpcError::from_book)?;
            to_json(today)
        }
        "snapshot_on" => {
            let as_of = match opt_str(&params, "as_of").and_then(Date::parse_iso) {
                Some(d) => d,
                None => {
                    let book = book_lock.read().expect("book lock poisoned");
                    book.today().map_err(RpcError::from_book)?
                }
            };
            let book = book_lock.read().expect("book lock poisoned");
            to_json(book.snapshot_on(as_of).map_err(RpcError::from_book)?)
        }
        "undo_edit" => {
            let edit: caishen_core::SessionEdit = parse_params(params)?;
            let session = caishen_core::Session::new();
            session.note_edit(edit);
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.undo_last(&session).map_err(RpcError::from_book)?)
        }
        "list_people" => {
            let book = book_lock.read().expect("book lock poisoned");
            to_json(book.list_people().map_err(RpcError::from_book)?)
        }
        "list_accounts" => {
            let filter: RegisterFilter = if params.is_null() {
                RegisterFilter::default()
            } else {
                parse_params(params)?
            };
            let book = book_lock.read().expect("book lock poisoned");
            let rows = book.list_accounts(filter.clone()).map_err(RpcError::from_book)?;
            let footer = book.footer(filter).map_err(RpcError::from_book)?;
            to_json(json!({ "rows": rows, "footer": footer }))
        }
        "needs_review" => {
            let book = book_lock.read().expect("book lock poisoned");
            let today = match opt_str(&params, "as_of").and_then(Date::parse_iso) {
                Some(d) => d,
                None => book.today().map_err(RpcError::from_book)?,
            };
            let rows = book.needs_review(today).map_err(RpcError::from_book)?;
            let footer = book.footer(RegisterFilter::default()).map_err(RpcError::from_book)?;
            to_json(json!({ "rows": rows, "footer": footer }))
        }
        "footer" => {
            let filter: RegisterFilter = if params.is_null() {
                RegisterFilter::default()
            } else {
                parse_params(params)?
            };
            let book = book_lock.read().expect("book lock poisoned");
            to_json(book.footer(filter).map_err(RpcError::from_book)?)
        }
        "parse_money_input" => {
            let raw = req_str(&params, "input")?;
            let scale = params.get("scale").and_then(Value::as_u64).unwrap_or(2) as u32;
            let cleaned = raw
                .trim()
                .trim_start_matches(['$', '€', '£', '¥', '฿'])
                .replace([',', ' '], "");
            let minor = parse_minor_units(&cleaned, scale)
                .map_err(|e| RpcError::from_book(BookError::Money(e)))?;
            to_json(json!({ "minor": minor.to_string() }))
        }
        "search_book" => {
            let q = req_str(&params, "query")?;
            let book = book_lock.read().expect("book lock poisoned");
            to_json(book.search(q).map_err(RpcError::from_book)?)
        }
        "reveal_secret" => {
            let entity = req_str(&params, "entity")?;
            let id = req_i64(&params, "id")?;
            let field = req_str(&params, "field")?;
            let book = book_lock.read().expect("book lock poisoned");
            let value = book
                .reveal_secret(entity, id, field)
                .map_err(RpcError::from_book)?;
            to_json(json!({ "value": value }))
        }
        "list_currencies" => {
            let book = book_lock.read().expect("book lock poisoned");
            to_json(book.list_currencies().map_err(RpcError::from_book)?)
        }
        "list_quotes" => {
            let book = book_lock.read().expect("book lock poisoned");
            to_json(book.list_quotes().map_err(RpcError::from_book)?)
        }
        "list_investments" => {
            let filter: RegisterFilter = if params.is_null() {
                RegisterFilter::default()
            } else {
                parse_params(params)?
            };
            let book = book_lock.read().expect("book lock poisoned");
            to_json(book.list_investments(filter).map_err(RpcError::from_book)?)
        }
        "list_account_subtypes" => {
            let kind = opt_str(&params, "account_kind");
            let book = book_lock.read().expect("book lock poisoned");
            to_json(book.list_account_subtypes(kind).map_err(RpcError::from_book)?)
        }
        "list_retirement_and_education" => {
            let filter: RegisterFilter = if params.is_null() {
                RegisterFilter::default()
            } else {
                parse_params(params)?
            };
            let book = book_lock.read().expect("book lock poisoned");
            to_json(
                book.list_retirement_and_education(filter)
                    .map_err(RpcError::from_book)?,
            )
        }
        "list_benefits_records" => {
            let person_id = opt_i64(&params, "person_id");
            let book = book_lock.read().expect("book lock poisoned");
            to_json(book.list_benefits_records(person_id).map_err(RpcError::from_book)?)
        }
        "list_loans" => {
            let filter: RegisterFilter = if params.is_null() {
                RegisterFilter::default()
            } else {
                parse_params(params)?
            };
            let book = book_lock.read().expect("book lock poisoned");
            to_json(book.list_loans(filter).map_err(RpcError::from_book)?)
        }
        "list_properties" => {
            let person_id = opt_i64(&params, "person_id");
            let include_closed = opt_bool(&params, "include_closed").unwrap_or(false);
            let include_entities = opt_bool(&params, "include_entities");
            let book = book_lock.read().expect("book lock poisoned");
            to_json(
                book.list_properties(person_id, include_closed, include_entities)
                    .map_err(RpcError::from_book)?,
            )
        }
        "live_net_worth" => {
            let person_id = opt_i64(&params, "person_id");
            let include_entities = opt_bool(&params, "include_entities").unwrap_or(true);
            let book = book_lock.read().expect("book lock poisoned");
            to_json(
                book.live_net_worth(person_id, include_entities)
                    .map_err(RpcError::from_book)?,
            )
        }
        "list_snapshots" => {
            let book = book_lock.read().expect("book lock poisoned");
            to_json(book.list_snapshots().map_err(RpcError::from_book)?)
        }
        "list_policies" => {
            let person_id = opt_i64(&params, "person_id");
            let include_entities = opt_bool(&params, "include_entities");
            let book = book_lock.read().expect("book lock poisoned");
            to_json(
                book.list_policies(person_id, include_entities)
                    .map_err(RpcError::from_book)?,
            )
        }
        "list_vehicles" => {
            let person_id = opt_i64(&params, "person_id");
            let include_entities = opt_bool(&params, "include_entities");
            let book = book_lock.read().expect("book lock poisoned");
            to_json(
                book.list_vehicles(person_id, include_entities)
                    .map_err(RpcError::from_book)?,
            )
        }
        "list_cards" => {
            let filter: RegisterFilter = if params.is_null() {
                RegisterFilter::default()
            } else {
                parse_params(params)?
            };
            let book = book_lock.read().expect("book lock poisoned");
            to_json(book.list_cards(filter).map_err(RpcError::from_book)?)
        }
        "list_cash_accounts" => {
            let filter: RegisterFilter = if params.is_null() {
                RegisterFilter::default()
            } else {
                parse_params(params)?
            };
            let book = book_lock.read().expect("book lock poisoned");
            to_json(book.list_cash_accounts(filter).map_err(RpcError::from_book)?)
        }
        "get_budget_view" => {
            let year = req_i64(&params, "year")? as i32;
            let month = req_i64(&params, "month")? as u8;
            let book = book_lock.read().expect("book lock poisoned");
            to_json(book.budget_view(year, month).map_err(RpcError::from_book)?)
        }
        "list_services" => {
            let book = book_lock.read().expect("book lock poisoned");
            to_json(book.list_services().map_err(RpcError::from_book)?)
        }
        "contributions_overview" => {
            let tax_year = req_i64(&params, "tax_year")? as i32;
            let book = book_lock.read().expect("book lock poisoned");
            to_json(
                book.contributions_overview(tax_year)
                    .map_err(RpcError::from_book)?,
            )
        }
        "list_tax_years" => {
            let book = book_lock.read().expect("book lock poisoned");
            to_json(book.list_tax_years().map_err(RpcError::from_book)?)
        }
        "get_tax_year" => {
            let id = req_i64(&params, "id")?;
            let book = book_lock.read().expect("book lock poisoned");
            to_json(book.get_tax_year(id).map_err(RpcError::from_book)?)
        }
        "list_pinned_links" => {
            let tax_year_id = opt_i64(&params, "tax_year_id");
            let book = book_lock.read().expect("book lock poisoned");
            to_json(book.list_pinned_links(tax_year_id).map_err(RpcError::from_book)?)
        }
        "list_loyalty_programs" => {
            let book = book_lock.read().expect("book lock poisoned");
            to_json(book.list_loyalty_programs().map_err(RpcError::from_book)?)
        }
        "list_loyalty_activities" => {
            let program_id = opt_i64(&params, "program_id");
            let book = book_lock.read().expect("book lock poisoned");
            to_json(
                book.list_loyalty_activities(program_id)
                    .map_err(RpcError::from_book)?,
            )
        }
        "list_identity_documents" => {
            let person_id = opt_i64(&params, "person_id");
            let book = book_lock.read().expect("book lock poisoned");
            to_json(
                book.list_identity_documents(person_id)
                    .map_err(RpcError::from_book)?,
            )
        }
        "list_credit_scores" => {
            let person_id = opt_i64(&params, "person_id");
            let book = book_lock.read().expect("book lock poisoned");
            to_json(book.list_credit_scores(person_id).map_err(RpcError::from_book)?)
        }
        "list_latest_credit_scores" => {
            let person_id = opt_i64(&params, "person_id");
            let book = book_lock.read().expect("book lock poisoned");
            to_json(
                book.list_latest_credit_scores(person_id)
                    .map_err(RpcError::from_book)?,
            )
        }
        "get_agenda" => {
            let person_id = opt_i64(&params, "person_id");
            let book = book_lock.read().expect("book lock poisoned");
            let today = match opt_str(&params, "as_of").and_then(Date::parse_iso) {
                Some(d) => d,
                None => book.today().map_err(RpcError::from_book)?,
            };
            let mut view = book.agenda_view(today).map_err(RpcError::from_book)?;
            if let Some(pid) = person_id {
                view.items
                    .retain(|i| i.person_id == Some(pid) || i.owner_ids.contains(&pid));
            }
            to_json(view)
        }
        "get_agenda_settings" => {
            let book = book_lock.read().expect("book lock poisoned");
            to_json(book.agenda_settings().map_err(RpcError::from_book)?)
        }
        "list_custom_column_defs" => {
            let reg = opt_str(&params, "register");
            let book = book_lock.read().expect("book lock poisoned");
            to_json(book.list_custom_column_defs(reg).map_err(RpcError::from_book)?)
        }
        "list_custom_column_values" => {
            let reg = req_str(&params, "register")?;
            let record_id = opt_i64(&params, "record_id");
            let book = book_lock.read().expect("book lock poisoned");
            to_json(
                book.list_custom_column_values(reg, record_id)
                    .map_err(RpcError::from_book)?,
            )
        }
        "list_attachments_meta" => {
            let record_table = opt_str(&params, "record_table");
            let record_id = opt_i64(&params, "record_id");
            let book = book_lock.read().expect("book lock poisoned");
            to_json(
                book.list_attachments_meta(record_table, record_id)
                    .map_err(RpcError::from_book)?,
            )
        }
        "read_attachment_bytes" => {
            let attachment_id = req_i64(&params, "attachment_id")?;
            let book = book_lock.read().expect("book lock poisoned");
            let payload = book
                .read_attachment_bytes(attachment_id)
                .map_err(RpcError::from_book)?;
            to_json(json!({
                "meta": payload.meta,
                "bytes_base64": caishen_core::encode_base64(&payload.bytes)
            }))
        }
        "exportable_registers" => {
            let book = book_lock.read().expect("book lock poisoned");
            let registers = book.exportable_registers().map_err(RpcError::from_book)?;
            let book_name = book
                .book_path()
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "caishen".to_string());
            to_json(json!({ "book_name": book_name, "registers": registers }))
        }
        "export_csv" => {
            let register = req_str(&params, "register")?;
            let include_secrets = opt_bool(&params, "include_secrets").unwrap_or(false);
            let book = book_lock.read().expect("book lock poisoned");
            if include_secrets {
                let confirmed = opt_bool(&params, "plaintext_confirmed").unwrap_or(false);
                let typed = opt_str(&params, "typed_book_name").map(str::trim).unwrap_or("");
                let book_name = book
                    .book_path()
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| "caishen".to_string());
                if !confirmed || typed.is_empty() || typed != book_name {
                    return Err(RpcError::bad_request(
                        "secrets_export_confirmation_required",
                        "typed book name and plaintext confirmation required",
                    ));
                }
            }
            let csv = book
                .export_csv(register, include_secrets)
                .map_err(RpcError::from_book)?;
            to_json(json!({ "register": register, "include_secrets": include_secrets, "csv": csv }))
        }

        // ---- Concurrent balance save (shared read lock + BackupGate) ----
        "save_balance" => {
            let cmd: SaveBalance = parse_params(params)?;
            let book = book_lock.read().expect("book lock poisoned");
            to_json(book.save_balance_shared(cmd).map_err(RpcError::from_book)?)
        }

        // ---- Mutating register RPCs (write lock) ----
        "create_person" => {
            let req: NewPerson = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.create_person(req).map_err(RpcError::from_book)?)
        }
        "create_account" => {
            let req: NewAccount = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.create_account(req).map_err(RpcError::from_book)?)
        }
        "upsert_currency" => {
            let code = req_str(&params, "code")?.to_string();
            let scale = req_i64(&params, "scale")? as u32;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.upsert_currency(&code, scale).map_err(RpcError::from_book)?)
        }
        "add_quote" => {
            let req: NewQuote = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.add_quote(req).map_err(RpcError::from_book)?)
        }
        "delete_quote" => {
            let id = req_i64(&params, "id")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.delete_quote(id).map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "set_receivable_detail" => {
            let account_id = req_i64(&params, "account_id")?;
            let counterparty_name = req_str(&params, "counterparty_name")?.to_string();
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(
                book.set_receivable_detail(account_id, &counterparty_name)
                    .map_err(RpcError::from_book)?,
            )
        }
        "set_expected_inflow_detail" => {
            let req: ExpectedInflowDetail = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.set_expected_inflow_detail(req).map_err(RpcError::from_book)?)
        }
        "add_account_subtype" => {
            let kind = req_str(&params, "account_kind")?.to_string();
            let code = req_str(&params, "code")?.to_string();
            let label = req_str(&params, "label")?.to_string();
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(
                book.add_account_subtype(&kind, &code, &label)
                    .map_err(RpcError::from_book)?,
            )
        }
        "set_retirement_education_detail" => {
            let req: RetirementEducationDetailInput = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(
                book.set_retirement_education_detail(req)
                    .map_err(RpcError::from_book)?,
            )
        }
        "set_account_beneficiaries" => {
            let account_id = req_i64(&params, "account_id")?;
            let list: Vec<BeneficiaryInput> =
                parse_params(params.get("beneficiaries").cloned().unwrap_or(Value::Null))?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(
                book.set_account_beneficiaries(account_id, list)
                    .map_err(RpcError::from_book)?,
            )
        }
        "create_benefits_record" => {
            let req: NewBenefitsRecord = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.create_benefits_record(req).map_err(RpcError::from_book)?)
        }
        "update_benefits_record" => {
            let req: UpdateBenefitsRecord = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.update_benefits_record(req).map_err(RpcError::from_book)?)
        }
        "delete_benefits_record" => {
            let id = req_i64(&params, "id")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.delete_benefits_record(id).map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "set_loan_detail" => {
            let req: LoanDetailInput = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.set_loan_detail(req).map_err(RpcError::from_book)?)
        }
        "create_property" => {
            let req: NewProperty = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.create_property(req).map_err(RpcError::from_book)?)
        }
        "update_property" => {
            let req: UpdateProperty = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.update_property(req).map_err(RpcError::from_book)?)
        }
        "save_property_value" => {
            let req: PropertyValueEdit = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.save_property_value(req).map_err(RpcError::from_book)?)
        }
        "snapshot_now" => {
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.snapshot_now().map_err(RpcError::from_book)?)
        }
        "delete_snapshot" => {
            let id = req_i64(&params, "id")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.delete_snapshot(id).map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "revise_snapshot" => {
            let as_of: Date =
                parse_params(params.get("as_of").cloned().unwrap_or(Value::Null))?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.revise_snapshot(as_of).map_err(RpcError::from_book)?)
        }
        "set_include_entities" => {
            let include = opt_bool(&params, "include")
                .ok_or_else(|| RpcError::bad_request("invalid_params", "missing include"))?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.set_include_entities(include).map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "create_policy" => {
            let req: NewPolicy = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.create_policy(req).map_err(RpcError::from_book)?)
        }
        "update_policy" => {
            let req: UpdatePolicy = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.update_policy(req).map_err(RpcError::from_book)?)
        }
        "delete_policy" => {
            let id = req_i64(&params, "id")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.delete_policy(id).map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "set_policy_coverages" => {
            let policy_id = req_i64(&params, "policy_id")?;
            let coverages: Vec<PolicyCoverageInput> =
                parse_params(params.get("coverages").cloned().unwrap_or(Value::Null))?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(
                book.set_policy_coverages(policy_id, coverages)
                    .map_err(RpcError::from_book)?,
            )
        }
        "set_policy_beneficiaries" => {
            let policy_id = req_i64(&params, "policy_id")?;
            let bens: Vec<PolicyBeneficiaryInput> =
                parse_params(params.get("beneficiaries").cloned().unwrap_or(Value::Null))?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(
                book.set_policy_beneficiaries(policy_id, bens)
                    .map_err(RpcError::from_book)?,
            )
        }
        "save_policy_cash_value" => {
            let req: PolicyCashValueEdit = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.save_policy_cash_value(req).map_err(RpcError::from_book)?)
        }
        "create_vehicle" => {
            let req: NewVehicle = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.create_vehicle(req).map_err(RpcError::from_book)?)
        }
        "update_vehicle" => {
            let req: UpdateVehicle = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.update_vehicle(req).map_err(RpcError::from_book)?)
        }
        "delete_vehicle" => {
            let id = req_i64(&params, "id")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.delete_vehicle(id).map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "add_vehicle_odometer" => {
            let req: VehicleOdometerInput = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.add_vehicle_odometer(req).map_err(RpcError::from_book)?)
        }
        "save_vehicle_value" => {
            let req: VehicleValueEdit = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.save_vehicle_value(req).map_err(RpcError::from_book)?)
        }
        "set_vehicle_warranties" => {
            let vehicle_id = req_i64(&params, "vehicle_id")?;
            let w: Vec<VehicleWarrantyInput> =
                parse_params(params.get("warranties").cloned().unwrap_or(Value::Null))?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(
                book.set_vehicle_warranties(vehicle_id, w)
                    .map_err(RpcError::from_book)?,
            )
        }
        "set_card_extras" => {
            let req: CardExtrasInput = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.set_card_extras(req).map_err(RpcError::from_book)?)
        }
        "set_card_prior_products" => {
            let account_id = req_i64(&params, "account_id")?;
            let list: Vec<CardPriorProductInput> =
                parse_params(params.get("prior_products").cloned().unwrap_or(Value::Null))?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(
                book.set_card_prior_products(account_id, list)
                    .map_err(RpcError::from_book)?,
            )
        }
        "set_card_authorized_users" => {
            let account_id = req_i64(&params, "account_id")?;
            let person_ids: Vec<i64> =
                parse_params(params.get("person_ids").cloned().unwrap_or(Value::Null))?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let out: Vec<CardAuthorizedUserRecord> = book
                .set_card_authorized_users(account_id, person_ids)
                .map_err(RpcError::from_book)?;
            to_json(out)
        }
        "set_card_reward_rules" => {
            let account_id = req_i64(&params, "account_id")?;
            let rules: Vec<CardRewardRuleInput> =
                parse_params(params.get("rules").cloned().unwrap_or(Value::Null))?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(
                book.set_card_reward_rules(account_id, rules)
                    .map_err(RpcError::from_book)?,
            )
        }
        "set_cash_account_extras" => {
            let req: CashExtrasInput = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.set_cash_account_extras(req).map_err(RpcError::from_book)?)
        }
        "set_stated_annual_after_tax_income" => {
            let amount = opt_i64(&params, "amount_minor");
            let expected_version = req_i64(&params, "expected_version")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            let res = book
                .set_stated_annual_after_tax_income(amount, expected_version)
                .map_err(RpcError::from_book)?;
            to_json(res)
        }
        "create_budget_line" => {
            let req: NewBudgetLine = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.create_budget_line(req).map_err(RpcError::from_book)?)
        }
        "update_budget_line" => {
            let req: UpdateBudgetLine = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.update_budget_line(req).map_err(RpcError::from_book)?)
        }
        "delete_budget_line" => {
            let id = req_i64(&params, "id")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.delete_budget_line(id).map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "copy_budget_line_from_source" => {
            let id = req_i64(&params, "id")?;
            let expected_version = req_i64(&params, "expected_version")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(
                book.copy_budget_line_from_source(id, expected_version)
                    .map_err(RpcError::from_book)?,
            )
        }
        "create_employment" => {
            let req: NewEmployment = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.create_employment(req).map_err(RpcError::from_book)?)
        }
        "update_employment" => {
            let req: UpdateEmployment = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.update_employment(req).map_err(RpcError::from_book)?)
        }
        "delete_employment" => {
            let id = req_i64(&params, "id")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.delete_employment(id).map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "set_payroll_splits" => {
            let employment_id = req_i64(&params, "employment_id")?;
            let splits: Vec<PayrollSplitInput> =
                parse_params(params.get("splits").cloned().unwrap_or(Value::Null))?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(
                book.set_payroll_splits(employment_id, splits)
                    .map_err(RpcError::from_book)?,
            )
        }
        "create_income_line" => {
            let req: NewIncomeLine = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.create_income_line(req).map_err(RpcError::from_book)?)
        }
        "update_income_line" => {
            let req: UpdateIncomeLine = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.update_income_line(req).map_err(RpcError::from_book)?)
        }
        "delete_income_line" => {
            let id = req_i64(&params, "id")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.delete_income_line(id).map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "create_service" => {
            let req: NewService = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.create_service(req).map_err(RpcError::from_book)?)
        }
        "update_service" => {
            let req: UpdateService = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.update_service(req).map_err(RpcError::from_book)?)
        }
        "delete_service" => {
            let id = req_i64(&params, "id")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.delete_service(id).map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "seed_starter_contribution_limits" => {
            let tax_year = req_i64(&params, "tax_year")? as i32;
            let mut book = book_lock.write().expect("book lock poisoned");
            let count = book
                .seed_starter_contribution_limits(tax_year)
                .map_err(RpcError::from_book)?;
            to_json(json!({ "seeded_count": count }))
        }
        "acknowledge_contribution_starter_notice" => {
            let tax_year = req_i64(&params, "tax_year")? as i32;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.acknowledge_contribution_starter_notice(tax_year)
                .map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "upsert_contribution_limit" => {
            let req: UpsertContributionLimit = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(
                book.upsert_contribution_limit(req)
                    .map_err(RpcError::from_book)?,
            )
        }
        "delete_contribution_limit" => {
            let id = req_i64(&params, "id")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.delete_contribution_limit(id).map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "add_contribution_entry" => {
            let req: NewContributionEntry = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.add_contribution_entry(req).map_err(RpcError::from_book)?)
        }
        "update_contribution_entry" => {
            let req: UpdateContributionEntry = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(
                book.update_contribution_entry(req)
                    .map_err(RpcError::from_book)?,
            )
        }
        "delete_contribution_entry" => {
            let id = req_i64(&params, "id")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.delete_contribution_entry(id).map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "create_tax_year" => {
            let req: NewTaxYear = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.create_tax_year(req).map_err(RpcError::from_book)?)
        }
        "delete_tax_year" => {
            let id = req_i64(&params, "id")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.delete_tax_year(id).map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "add_tax_installment" => {
            let req: NewTaxInstallment = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.add_tax_installment(req).map_err(RpcError::from_book)?)
        }
        "update_tax_installment" => {
            let req: UpdateTaxInstallment = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.update_tax_installment(req).map_err(RpcError::from_book)?)
        }
        "delete_tax_installment" => {
            let id = req_i64(&params, "id")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.delete_tax_installment(id).map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "add_tax_payment" => {
            let req: NewTaxPayment = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.add_tax_payment(req).map_err(RpcError::from_book)?)
        }
        "update_tax_payment" => {
            let req: UpdateTaxPayment = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.update_tax_payment(req).map_err(RpcError::from_book)?)
        }
        "delete_tax_payment" => {
            let id = req_i64(&params, "id")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.delete_tax_payment(id).map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "create_pinned_link" => {
            let req: NewPinnedLink = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.create_pinned_link(req).map_err(RpcError::from_book)?)
        }
        "update_pinned_link" => {
            let req: UpdatePinnedLink = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.update_pinned_link(req).map_err(RpcError::from_book)?)
        }
        "delete_pinned_link" => {
            let id = req_i64(&params, "id")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.delete_pinned_link(id).map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "create_loyalty_program" => {
            let req: NewLoyaltyProgram = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.create_loyalty_program(req).map_err(RpcError::from_book)?)
        }
        "update_loyalty_program" => {
            let req: UpdateLoyaltyProgram = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.update_loyalty_program(req).map_err(RpcError::from_book)?)
        }
        "delete_loyalty_program" => {
            let id = req_i64(&params, "id")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.delete_loyalty_program(id).map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "save_loyalty_balance" => {
            let req: LoyaltyBalanceEdit = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.save_loyalty_balance(req).map_err(RpcError::from_book)?)
        }
        "record_loyalty_activity" => {
            let req: LoyaltyActivityInput = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(
                book.record_loyalty_activity(req)
                    .map_err(RpcError::from_book)?,
            )
        }
        "transfer_loyalty_points" => {
            let req: LoyaltyTransferInput = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(
                book.transfer_loyalty_points(req)
                    .map_err(RpcError::from_book)?,
            )
        }
        "create_identity_document" => {
            let req: NewIdentityDocument = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(
                book.create_identity_document(req)
                    .map_err(RpcError::from_book)?,
            )
        }
        "update_identity_document" => {
            let req: UpdateIdentityDocument = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(
                book.update_identity_document(req)
                    .map_err(RpcError::from_book)?,
            )
        }
        "delete_identity_document" => {
            let id = req_i64(&params, "id")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.delete_identity_document(id).map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "add_credit_score" => {
            let req: NewCreditScore = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.add_credit_score(req).map_err(RpcError::from_book)?)
        }
        "update_credit_score" => {
            let req: UpdateCreditScore = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.update_credit_score(req).map_err(RpcError::from_book)?)
        }
        "delete_credit_score" => {
            let id = req_i64(&params, "id")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.delete_credit_score(id).map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "update_agenda_settings" => {
            let req: UpdateAgendaSettings = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(book.update_agenda_settings(req).map_err(RpcError::from_book)?)
        }
        "create_custom_column_def" => {
            let req: NewCustomColumnDef = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(
                book.create_custom_column_def(req)
                    .map_err(RpcError::from_book)?,
            )
        }
        "update_custom_column_def" => {
            let req: UpdateCustomColumnDef = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(
                book.update_custom_column_def(req)
                    .map_err(RpcError::from_book)?,
            )
        }
        "delete_custom_column_def" => {
            let id = req_i64(&params, "id")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.delete_custom_column_def(id).map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        "set_custom_column_value" => {
            let req: SetCustomColumnValue = parse_params(params)?;
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(
                book.set_custom_column_value(req)
                    .map_err(RpcError::from_book)?,
            )
        }
        "add_attachment" => {
            let record_table = req_str(&params, "record_table")?.to_string();
            let record_id = req_i64(&params, "record_id")?;
            let filename = req_str(&params, "filename")?.to_string();
            let mime_type = req_str(&params, "mime_type")?.to_string();
            let bytes_b64 = req_str(&params, "bytes_base64")?;
            let bytes = caishen_core::decode_base64(bytes_b64).map_err(RpcError::from_book)?;
            let notes = opt_str(&params, "notes").map(ToOwned::to_owned);
            let mut book = book_lock.write().expect("book lock poisoned");
            to_json(
                book.add_attachment(NewAttachment {
                    record_table,
                    record_id,
                    filename,
                    mime_type,
                    bytes,
                    notes,
                })
                .map_err(RpcError::from_book)?,
            )
        }
        "delete_attachment" => {
            let attachment_id = req_i64(&params, "attachment_id")?;
            let mut book = book_lock.write().expect("book lock poisoned");
            book.delete_attachment(attachment_id)
                .map_err(RpcError::from_book)?;
            Ok(Value::Null)
        }
        unknown => Err(RpcError {
            status: 404,
            code: "unknown_method".to_string(),
            detail: Some(format!("unknown RPC method: {unknown}")),
        }),
    }
}
