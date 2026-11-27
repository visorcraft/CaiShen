use caishen_core::{
    Date, NewPinnedLink, NewTaxInstallment, NewTaxPayment, NewTaxYear, PinnedLinkRow,
    TaxInstallmentRow, TaxPaymentRow, TaxYearRow, UpdatePinnedLink, UpdateTaxInstallment,
    UpdateTaxPayment,
};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::commands::{
    map_book_error, parse_optional_minor_str, run_blocking, DesktopService, IpcError,
};

fn parse_required_minor_str(value: &str) -> Result<i64, IpcError> {
    value
        .trim()
        .parse::<i64>()
        .map_err(|_| IpcError::new("invalid_constraint"))
}

fn parse_required_date(value: &str) -> Result<Date, IpcError> {
    Date::parse_iso(value.trim()).ok_or_else(|| IpcError::new("invalid_constraint"))
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TaxInstallmentDto {
    pub id: i64,
    pub tax_year_id: i64,
    pub period_label: String,
    pub due_date: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub amount_due_minor: Option<String>,
    pub linked_net_minor: String,
    pub unlinked_applied_minor: String,
    pub allocated_net_minor: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remainder_minor: Option<String>,
    pub settled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub version: i64,
}

impl From<TaxInstallmentRow> for TaxInstallmentDto {
    fn from(r: TaxInstallmentRow) -> Self {
        Self {
            id: r.id,
            tax_year_id: r.tax_year_id,
            period_label: r.period_label,
            due_date: r.due_date.to_string(),
            amount_due_minor: r.amount_due.map(|v| v.to_string()),
            linked_net_minor: r.linked_net_minor.to_string(),
            unlinked_applied_minor: r.unlinked_applied_minor.to_string(),
            allocated_net_minor: r.allocated_net_minor.to_string(),
            remainder_minor: r.remainder_minor.map(|v| v.to_string()),
            settled: r.settled,
            notes: r.notes,
            version: r.version,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TaxPaymentDto {
    pub id: i64,
    pub tax_year_id: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub installment_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub installment_label: Option<String>,
    pub paid_on: String,
    pub amount_minor: String,
    pub processor_fee_minor: String,
    pub net_minor: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub method_account_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub method_account_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub processor_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub site_url: Option<String>,
    pub has_confirmation_number: bool,
    pub has_eft_number: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub version: i64,
}

impl From<TaxPaymentRow> for TaxPaymentDto {
    fn from(r: TaxPaymentRow) -> Self {
        Self {
            id: r.id,
            tax_year_id: r.tax_year_id,
            installment_id: r.installment_id,
            installment_label: r.installment_label,
            paid_on: r.paid_on.to_string(),
            amount_minor: r.amount.to_string(),
            processor_fee_minor: r.processor_fee.to_string(),
            net_minor: r.net_minor.to_string(),
            method_account_id: r.method_account_id,
            method_account_name: r.method_account_name,
            processor_name: r.processor_name,
            site_url: r.site_url,
            has_confirmation_number: r.has_confirmation_number,
            has_eft_number: r.has_eft_number,
            notes: r.notes,
            version: r.version,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PinnedLinkDto {
    pub id: i64,
    pub label: String,
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tax_year_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub person_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub person_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub version: i64,
}

impl From<PinnedLinkRow> for PinnedLinkDto {
    fn from(r: PinnedLinkRow) -> Self {
        Self {
            id: r.id,
            label: r.label,
            url: r.url,
            tax_year_id: r.tax_year_id,
            person_id: r.person_id,
            person_name: r.person_name,
            notes: r.notes,
            version: r.version,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TaxYearDto {
    pub id: i64,
    pub year: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub person_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub person_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub version: i64,
    pub known_due_minor: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_due_minor: Option<String>,
    pub has_unknown_installments: bool,
    pub total_gross_paid_minor: String,
    pub total_fees_minor: String,
    pub total_net_paid_minor: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remaining_due_minor: Option<String>,
    pub year_credit_minor: String,
    pub months_left: i64,
    pub installments: Vec<TaxInstallmentDto>,
    pub payments: Vec<TaxPaymentDto>,
    pub pinned_links: Vec<PinnedLinkDto>,
}

impl From<TaxYearRow> for TaxYearDto {
    fn from(r: TaxYearRow) -> Self {
        Self {
            id: r.id,
            year: r.year,
            person_id: r.person_id,
            person_name: r.person_name,
            label: r.label,
            notes: r.notes,
            version: r.version,
            known_due_minor: r.known_due_minor.to_string(),
            total_due_minor: r.total_due_minor.map(|v| v.to_string()),
            has_unknown_installments: r.has_unknown_installments,
            total_gross_paid_minor: r.total_gross_paid_minor.to_string(),
            total_fees_minor: r.total_fees_minor.to_string(),
            total_net_paid_minor: r.total_net_paid_minor.to_string(),
            remaining_due_minor: r.remaining_due_minor.map(|v| v.to_string()),
            year_credit_minor: r.year_credit_minor.to_string(),
            months_left: r.months_left,
            installments: r
                .installments
                .into_iter()
                .map(TaxInstallmentDto::from)
                .collect(),
            payments: r.payments.into_iter().map(TaxPaymentDto::from).collect(),
            pinned_links: r
                .pinned_links
                .into_iter()
                .map(PinnedLinkDto::from)
                .collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateTaxYearReq {
    pub year: i32,
    #[serde(default)]
    pub person_id: Option<i64>,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default = "default_true")]
    pub seed_us_quarterly: bool,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AddTaxInstallmentReq {
    pub tax_year_id: i64,
    pub period_label: String,
    pub due_date: String,
    #[serde(default)]
    pub amount_due_minor: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateTaxInstallmentReq {
    pub id: i64,
    pub expected_version: i64,
    pub period_label: String,
    pub due_date: String,
    #[serde(default)]
    pub amount_due_minor: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AddTaxPaymentReq {
    pub tax_year_id: i64,
    #[serde(default)]
    pub installment_id: Option<i64>,
    pub paid_on: String,
    pub amount_minor: String,
    #[serde(default)]
    pub processor_fee_minor: Option<String>,
    #[serde(default)]
    pub method_account_id: Option<i64>,
    #[serde(default)]
    pub processor_name: Option<String>,
    #[serde(default)]
    pub site_url: Option<String>,
    #[serde(default)]
    pub confirmation_number: Option<String>,
    #[serde(default)]
    pub eft_number: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

impl std::fmt::Debug for AddTaxPaymentReq {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AddTaxPaymentReq")
            .field("tax_year_id", &self.tax_year_id)
            .field("paid_on", &self.paid_on)
            .field("amount_minor", &self.amount_minor)
            .field(
                "confirmation_number",
                &self.confirmation_number.as_ref().map(|_| "[REDACTED]"),
            )
            .field("eft_number", &self.eft_number.as_ref().map(|_| "[REDACTED]"))
            .finish_non_exhaustive()
    }
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateTaxPaymentReq {
    pub id: i64,
    pub expected_version: i64,
    #[serde(default)]
    pub installment_id: Option<i64>,
    pub paid_on: String,
    pub amount_minor: String,
    #[serde(default)]
    pub processor_fee_minor: Option<String>,
    #[serde(default)]
    pub method_account_id: Option<i64>,
    #[serde(default)]
    pub processor_name: Option<String>,
    #[serde(default)]
    pub site_url: Option<String>,
    #[serde(default)]
    pub confirmation_number: Option<String>,
    #[serde(default)]
    pub clear_confirmation_number: bool,
    #[serde(default)]
    pub eft_number: Option<String>,
    #[serde(default)]
    pub clear_eft_number: bool,
    #[serde(default)]
    pub notes: Option<String>,
}

impl std::fmt::Debug for UpdateTaxPaymentReq {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("UpdateTaxPaymentReq")
            .field("id", &self.id)
            .field("expected_version", &self.expected_version)
            .field("paid_on", &self.paid_on)
            .field(
                "confirmation_number",
                &self.confirmation_number.as_ref().map(|_| "[REDACTED]"),
            )
            .field("eft_number", &self.eft_number.as_ref().map(|_| "[REDACTED]"))
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreatePinnedLinkReq {
    pub label: String,
    pub url: String,
    #[serde(default)]
    pub tax_year_id: Option<i64>,
    #[serde(default)]
    pub person_id: Option<i64>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdatePinnedLinkReq {
    pub id: i64,
    pub expected_version: i64,
    pub label: String,
    pub url: String,
    #[serde(default)]
    pub tax_year_id: Option<i64>,
    #[serde(default)]
    pub person_id: Option<i64>,
    #[serde(default)]
    pub notes: Option<String>,
}

impl DesktopService {
    pub fn list_tax_years(&self) -> Result<Vec<TaxYearDto>, IpcError> {
        if let Some(res) = self.try_hosted("list_tax_years", serde_json::Value::Null) {
            return res;
        }
        let guard = self.state().read().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let rows = book.list_tax_years().map_err(map_book_error)?;
        Ok(rows.into_iter().map(TaxYearDto::from).collect())
    }

    pub fn get_tax_year(&self, id: i64) -> Result<TaxYearDto, IpcError> {
        if let Some(res) = self.try_hosted("get_tax_year", serde_json::json!({ "id": &id })) {
            return res;
        }
        let guard = self.state().read().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let row = book.get_tax_year(id).map_err(map_book_error)?;
        Ok(TaxYearDto::from(row))
    }

    pub fn create_tax_year(&self, req: CreateTaxYearReq) -> Result<TaxYearDto, IpcError> {
        if let Some(res) = self.try_hosted("create_tax_year", serde_json::json!({ "req": &req })) {
            return res;
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let created = book
            .create_tax_year(NewTaxYear {
                year: req.year,
                person_id: req.person_id,
                label: req.label,
                seed_us_quarterly: req.seed_us_quarterly,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(TaxYearDto::from(created))
    }

    pub fn delete_tax_year(&self, id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted("delete_tax_year", serde_json::json!({ "id": &id })) {
            return res;
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        book.delete_tax_year(id).map_err(map_book_error)
    }

    pub fn add_tax_installment(
        &self,
        req: AddTaxInstallmentReq,
    ) -> Result<TaxInstallmentDto, IpcError> {
        if let Some(res) = self.try_hosted("add_tax_installment", serde_json::json!({ "req": &req })) {
            return res;
        }
        let due_date = parse_required_date(&req.due_date)?;
        let amount_due = parse_optional_minor_str(req.amount_due_minor.as_deref())?;
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .add_tax_installment(NewTaxInstallment {
                tax_year_id: req.tax_year_id,
                period_label: req.period_label,
                due_date,
                amount_due,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(TaxInstallmentDto::from(saved))
    }

    pub fn update_tax_installment(
        &self,
        req: UpdateTaxInstallmentReq,
    ) -> Result<TaxInstallmentDto, IpcError> {
        if let Some(res) = self.try_hosted("update_tax_installment", serde_json::json!({ "req": &req })) {
            return res;
        }
        let due_date = parse_required_date(&req.due_date)?;
        let amount_due = parse_optional_minor_str(req.amount_due_minor.as_deref())?;
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .update_tax_installment(UpdateTaxInstallment {
                id: req.id,
                expected_version: req.expected_version,
                period_label: req.period_label,
                due_date,
                amount_due,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(TaxInstallmentDto::from(saved))
    }

    pub fn delete_tax_installment(&self, id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted("delete_tax_installment", serde_json::json!({ "id": &id })) {
            return res;
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        book.delete_tax_installment(id).map_err(map_book_error)
    }

    pub fn add_tax_payment(&self, req: AddTaxPaymentReq) -> Result<TaxPaymentDto, IpcError> {
        if let Some(res) = self.try_hosted("add_tax_payment", serde_json::json!({ "req": &req })) {
            return res;
        }
        let paid_on = parse_required_date(&req.paid_on)?;
        let amount = parse_required_minor_str(&req.amount_minor)?;
        let processor_fee =
            parse_optional_minor_str(req.processor_fee_minor.as_deref())?.unwrap_or(0);
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .add_tax_payment(NewTaxPayment {
                tax_year_id: req.tax_year_id,
                installment_id: req.installment_id,
                paid_on,
                amount,
                processor_fee,
                method_account_id: req.method_account_id,
                processor_name: req.processor_name,
                site_url: req.site_url,
                confirmation_number: req.confirmation_number,
                eft_number: req.eft_number,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(TaxPaymentDto::from(saved))
    }

    pub fn update_tax_payment(&self, req: UpdateTaxPaymentReq) -> Result<TaxPaymentDto, IpcError> {
        if let Some(res) = self.try_hosted("update_tax_payment", serde_json::json!({ "req": &req })) {
            return res;
        }
        let paid_on = parse_required_date(&req.paid_on)?;
        let amount = parse_required_minor_str(&req.amount_minor)?;
        let processor_fee =
            parse_optional_minor_str(req.processor_fee_minor.as_deref())?.unwrap_or(0);
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .update_tax_payment(UpdateTaxPayment {
                id: req.id,
                expected_version: req.expected_version,
                installment_id: req.installment_id,
                paid_on,
                amount,
                processor_fee,
                method_account_id: req.method_account_id,
                processor_name: req.processor_name,
                site_url: req.site_url,
                confirmation_number: req.confirmation_number,
                clear_confirmation_number: req.clear_confirmation_number,
                eft_number: req.eft_number,
                clear_eft_number: req.clear_eft_number,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(TaxPaymentDto::from(saved))
    }

    pub fn delete_tax_payment(&self, id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted("delete_tax_payment", serde_json::json!({ "id": &id })) {
            return res;
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        book.delete_tax_payment(id).map_err(map_book_error)
    }

    pub fn list_pinned_links(
        &self,
        tax_year_id: Option<i64>,
    ) -> Result<Vec<PinnedLinkDto>, IpcError> {
        if let Some(res) = self.try_hosted("list_pinned_links", serde_json::json!({ "tax_year_id": &tax_year_id })) {
            return res;
        }
        let guard = self.state().read().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let rows = book.list_pinned_links(tax_year_id).map_err(map_book_error)?;
        Ok(rows.into_iter().map(PinnedLinkDto::from).collect())
    }

    pub fn create_pinned_link(&self, req: CreatePinnedLinkReq) -> Result<PinnedLinkDto, IpcError> {
        if let Some(res) = self.try_hosted("create_pinned_link", serde_json::json!({ "req": &req })) {
            return res;
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .create_pinned_link(NewPinnedLink {
                label: req.label,
                url: req.url,
                tax_year_id: req.tax_year_id,
                person_id: req.person_id,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(PinnedLinkDto::from(saved))
    }

    pub fn update_pinned_link(&self, req: UpdatePinnedLinkReq) -> Result<PinnedLinkDto, IpcError> {
        if let Some(res) = self.try_hosted("update_pinned_link", serde_json::json!({ "req": &req })) {
            return res;
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .update_pinned_link(UpdatePinnedLink {
                id: req.id,
                expected_version: req.expected_version,
                label: req.label,
                url: req.url,
                tax_year_id: req.tax_year_id,
                person_id: req.person_id,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(PinnedLinkDto::from(saved))
    }

    pub fn delete_pinned_link(&self, id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted("delete_pinned_link", serde_json::json!({ "id": &id })) {
            return res;
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        book.delete_pinned_link(id).map_err(map_book_error)
    }
}

#[tauri::command(rename_all = "snake_case")]
pub async fn list_tax_years(
    state: State<'_, DesktopService>,
) -> Result<Vec<TaxYearDto>, IpcError> {
    run_blocking(state, |svc| svc.list_tax_years()).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn get_tax_year(
    state: State<'_, DesktopService>,
    id: i64,
) -> Result<TaxYearDto, IpcError> {
    run_blocking(state, move |svc| svc.get_tax_year(id)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn create_tax_year(
    state: State<'_, DesktopService>,
    req: CreateTaxYearReq,
) -> Result<TaxYearDto, IpcError> {
    run_blocking(state, move |svc| svc.create_tax_year(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn delete_tax_year(
    state: State<'_, DesktopService>,
    id: i64,
) -> Result<(), IpcError> {
    run_blocking(state, move |svc| svc.delete_tax_year(id)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn add_tax_installment(
    state: State<'_, DesktopService>,
    req: AddTaxInstallmentReq,
) -> Result<TaxInstallmentDto, IpcError> {
    run_blocking(state, move |svc| svc.add_tax_installment(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn update_tax_installment(
    state: State<'_, DesktopService>,
    req: UpdateTaxInstallmentReq,
) -> Result<TaxInstallmentDto, IpcError> {
    run_blocking(state, move |svc| svc.update_tax_installment(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn delete_tax_installment(
    state: State<'_, DesktopService>,
    id: i64,
) -> Result<(), IpcError> {
    run_blocking(state, move |svc| svc.delete_tax_installment(id)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn add_tax_payment(
    state: State<'_, DesktopService>,
    req: AddTaxPaymentReq,
) -> Result<TaxPaymentDto, IpcError> {
    run_blocking(state, move |svc| svc.add_tax_payment(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn update_tax_payment(
    state: State<'_, DesktopService>,
    req: UpdateTaxPaymentReq,
) -> Result<TaxPaymentDto, IpcError> {
    run_blocking(state, move |svc| svc.update_tax_payment(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn delete_tax_payment(
    state: State<'_, DesktopService>,
    id: i64,
) -> Result<(), IpcError> {
    run_blocking(state, move |svc| svc.delete_tax_payment(id)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn list_pinned_links(
    state: State<'_, DesktopService>,
    tax_year_id: Option<i64>,
) -> Result<Vec<PinnedLinkDto>, IpcError> {
    run_blocking(state, move |svc| svc.list_pinned_links(tax_year_id)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn create_pinned_link(
    state: State<'_, DesktopService>,
    req: CreatePinnedLinkReq,
) -> Result<PinnedLinkDto, IpcError> {
    run_blocking(state, move |svc| svc.create_pinned_link(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn update_pinned_link(
    state: State<'_, DesktopService>,
    req: UpdatePinnedLinkReq,
) -> Result<PinnedLinkDto, IpcError> {
    run_blocking(state, move |svc| svc.update_pinned_link(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn delete_pinned_link(
    state: State<'_, DesktopService>,
    id: i64,
) -> Result<(), IpcError> {
    run_blocking(state, move |svc| svc.delete_pinned_link(id)).await
}
