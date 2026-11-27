use caishen_core::{
    CreditScoreRow, Date, IdentityDocumentRow, NewCreditScore, NewIdentityDocument,
    UpdateCreditScore, UpdateIdentityDocument,
};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::commands::{
    map_book_error, parse_optional_date, run_blocking, DesktopService, IpcError,
};

fn parse_required_date(value: &str) -> Result<Date, IpcError> {
    Date::parse_iso(value.trim()).ok_or_else(|| IpcError::new("invalid_constraint"))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IdentityDocumentDto {
    pub id: i64,
    pub person_id: i64,
    pub person_name: String,
    pub doc_type: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub issuing_region: Option<String>,
    pub has_document_number: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last4: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub license_class: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub endorsements: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub restrictions: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub issued_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub days_until_expiry: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name_on_document: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub version: i64,
}

impl From<IdentityDocumentRow> for IdentityDocumentDto {
    fn from(r: IdentityDocumentRow) -> Self {
        Self {
            id: r.id,
            person_id: r.person_id,
            person_name: r.person_name,
            doc_type: r.doc_type,
            issuing_region: r.issuing_region,
            has_document_number: r.has_document_number,
            last4: r.last4,
            license_class: r.license_class,
            endorsements: r.endorsements,
            restrictions: r.restrictions,
            issued_on: r.issued_on.map(|d| d.to_string()),
            expires_on: r.expires_on.map(|d| d.to_string()),
            days_until_expiry: r.days_until_expiry,
            name_on_document: r.name_on_document,
            notes: r.notes,
            version: r.version,
        }
    }
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateIdentityDocumentReq {
    pub person_id: i64,
    pub doc_type: String,
    #[serde(default)]
    pub issuing_region: Option<String>,
    #[serde(default)]
    pub document_number: Option<String>,
    #[serde(default)]
    pub last4: Option<String>,
    #[serde(default)]
    pub license_class: Option<String>,
    #[serde(default)]
    pub endorsements: Option<String>,
    #[serde(default)]
    pub restrictions: Option<String>,
    #[serde(default)]
    pub issued_on: Option<String>,
    #[serde(default)]
    pub expires_on: Option<String>,
    #[serde(default)]
    pub name_on_document: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

impl std::fmt::Debug for CreateIdentityDocumentReq {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CreateIdentityDocumentReq")
            .field("person_id", &self.person_id)
            .field("doc_type", &self.doc_type)
            .field(
                "document_number",
                &self.document_number.as_ref().map(|_| "[REDACTED]"),
            )
            .field("last4", &self.last4)
            .finish_non_exhaustive()
    }
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateIdentityDocumentReq {
    pub id: i64,
    pub expected_version: i64,
    pub person_id: i64,
    pub doc_type: String,
    #[serde(default)]
    pub issuing_region: Option<String>,
    #[serde(default)]
    pub document_number: Option<String>,
    #[serde(default)]
    pub clear_document_number: bool,
    #[serde(default)]
    pub last4: Option<String>,
    #[serde(default)]
    pub license_class: Option<String>,
    #[serde(default)]
    pub endorsements: Option<String>,
    #[serde(default)]
    pub restrictions: Option<String>,
    #[serde(default)]
    pub issued_on: Option<String>,
    #[serde(default)]
    pub expires_on: Option<String>,
    #[serde(default)]
    pub name_on_document: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

impl std::fmt::Debug for UpdateIdentityDocumentReq {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("UpdateIdentityDocumentReq")
            .field("id", &self.id)
            .field("expected_version", &self.expected_version)
            .field("person_id", &self.person_id)
            .field("doc_type", &self.doc_type)
            .field(
                "document_number",
                &self.document_number.as_ref().map(|_| "[REDACTED]"),
            )
            .field("last4", &self.last4)
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreditScoreDto {
    pub id: i64,
    pub person_id: i64,
    pub person_name: String,
    pub bureau: String,
    pub score: i64,
    pub recorded_on: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub version: i64,
}

impl From<CreditScoreRow> for CreditScoreDto {
    fn from(r: CreditScoreRow) -> Self {
        Self {
            id: r.id,
            person_id: r.person_id,
            person_name: r.person_name,
            bureau: r.bureau,
            score: r.score,
            recorded_on: r.recorded_on.to_string(),
            notes: r.notes,
            version: r.version,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AddCreditScoreReq {
    pub person_id: i64,
    pub bureau: String,
    pub score: i64,
    pub recorded_on: String,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateCreditScoreReq {
    pub id: i64,
    pub expected_version: i64,
    pub person_id: i64,
    pub bureau: String,
    pub score: i64,
    pub recorded_on: String,
    #[serde(default)]
    pub notes: Option<String>,
}

impl DesktopService {
    pub fn list_identity_documents(
        &self,
        person_id: Option<i64>,
    ) -> Result<Vec<IdentityDocumentDto>, IpcError> {
        if let Some(res) = self.try_hosted("list_identity_documents", serde_json::json!({ "person_id": &person_id })) {
            return res;
        }
        let guard = self.state().read().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let rows = book
            .list_identity_documents(person_id)
            .map_err(map_book_error)?;
        Ok(rows.into_iter().map(IdentityDocumentDto::from).collect())
    }

    pub fn create_identity_document(
        &self,
        req: CreateIdentityDocumentReq,
    ) -> Result<IdentityDocumentDto, IpcError> {
        if let Some(res) = self.try_hosted("create_identity_document", serde_json::json!({ "req": &req })) {
            return res;
        }
        let issued_on = parse_optional_date(req.issued_on.as_deref())?;
        let expires_on = parse_optional_date(req.expires_on.as_deref())?;
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .create_identity_document(NewIdentityDocument {
                person_id: req.person_id,
                doc_type: req.doc_type,
                issuing_region: req.issuing_region,
                document_number: req.document_number,
                last4: req.last4,
                license_class: req.license_class,
                endorsements: req.endorsements,
                restrictions: req.restrictions,
                issued_on,
                expires_on,
                name_on_document: req.name_on_document,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(IdentityDocumentDto::from(saved))
    }

    pub fn update_identity_document(
        &self,
        req: UpdateIdentityDocumentReq,
    ) -> Result<IdentityDocumentDto, IpcError> {
        if let Some(res) = self.try_hosted("update_identity_document", serde_json::json!({ "req": &req })) {
            return res;
        }
        let issued_on = parse_optional_date(req.issued_on.as_deref())?;
        let expires_on = parse_optional_date(req.expires_on.as_deref())?;
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .update_identity_document(UpdateIdentityDocument {
                id: req.id,
                expected_version: req.expected_version,
                person_id: req.person_id,
                doc_type: req.doc_type,
                issuing_region: req.issuing_region,
                document_number: req.document_number,
                clear_document_number: req.clear_document_number,
                last4: req.last4,
                license_class: req.license_class,
                endorsements: req.endorsements,
                restrictions: req.restrictions,
                issued_on,
                expires_on,
                name_on_document: req.name_on_document,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(IdentityDocumentDto::from(saved))
    }

    pub fn delete_identity_document(&self, id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted("delete_identity_document", serde_json::json!({ "id": &id })) {
            return res;
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        book.delete_identity_document(id).map_err(map_book_error)
    }

    pub fn list_credit_scores(
        &self,
        person_id: Option<i64>,
    ) -> Result<Vec<CreditScoreDto>, IpcError> {
        if let Some(res) = self.try_hosted("list_credit_scores", serde_json::json!({ "person_id": &person_id })) {
            return res;
        }
        let guard = self.state().read().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let rows = book.list_credit_scores(person_id).map_err(map_book_error)?;
        Ok(rows.into_iter().map(CreditScoreDto::from).collect())
    }

    pub fn list_latest_credit_scores(
        &self,
        person_id: Option<i64>,
    ) -> Result<Vec<CreditScoreDto>, IpcError> {
        if let Some(res) = self.try_hosted("list_latest_credit_scores", serde_json::json!({ "person_id": &person_id })) {
            return res;
        }
        let guard = self.state().read().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let rows = book
            .list_latest_credit_scores(person_id)
            .map_err(map_book_error)?;
        Ok(rows.into_iter().map(CreditScoreDto::from).collect())
    }

    pub fn add_credit_score(&self, req: AddCreditScoreReq) -> Result<CreditScoreDto, IpcError> {
        if let Some(res) = self.try_hosted("add_credit_score", serde_json::json!({ "req": &req })) {
            return res;
        }
        let recorded_on = parse_required_date(&req.recorded_on)?;
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .add_credit_score(NewCreditScore {
                person_id: req.person_id,
                bureau: req.bureau,
                score: req.score,
                recorded_on,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(CreditScoreDto::from(saved))
    }

    pub fn update_credit_score(
        &self,
        req: UpdateCreditScoreReq,
    ) -> Result<CreditScoreDto, IpcError> {
        if let Some(res) = self.try_hosted("update_credit_score", serde_json::json!({ "req": &req })) {
            return res;
        }
        let recorded_on = parse_required_date(&req.recorded_on)?;
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .update_credit_score(UpdateCreditScore {
                id: req.id,
                expected_version: req.expected_version,
                person_id: req.person_id,
                bureau: req.bureau,
                score: req.score,
                recorded_on,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(CreditScoreDto::from(saved))
    }

    pub fn delete_credit_score(&self, id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted("delete_credit_score", serde_json::json!({ "id": &id })) {
            return res;
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        book.delete_credit_score(id).map_err(map_book_error)
    }
}

#[tauri::command(rename_all = "snake_case")]
pub async fn list_identity_documents(
    state: State<'_, DesktopService>,
    person_id: Option<i64>,
) -> Result<Vec<IdentityDocumentDto>, IpcError> {
    run_blocking(state, move |svc| svc.list_identity_documents(person_id)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn create_identity_document(
    state: State<'_, DesktopService>,
    req: CreateIdentityDocumentReq,
) -> Result<IdentityDocumentDto, IpcError> {
    run_blocking(state, move |svc| svc.create_identity_document(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn update_identity_document(
    state: State<'_, DesktopService>,
    req: UpdateIdentityDocumentReq,
) -> Result<IdentityDocumentDto, IpcError> {
    run_blocking(state, move |svc| svc.update_identity_document(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn delete_identity_document(
    state: State<'_, DesktopService>,
    id: i64,
) -> Result<(), IpcError> {
    run_blocking(state, move |svc| svc.delete_identity_document(id)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn list_credit_scores(
    state: State<'_, DesktopService>,
    person_id: Option<i64>,
) -> Result<Vec<CreditScoreDto>, IpcError> {
    run_blocking(state, move |svc| svc.list_credit_scores(person_id)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn list_latest_credit_scores(
    state: State<'_, DesktopService>,
    person_id: Option<i64>,
) -> Result<Vec<CreditScoreDto>, IpcError> {
    run_blocking(state, move |svc| svc.list_latest_credit_scores(person_id)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn add_credit_score(
    state: State<'_, DesktopService>,
    req: AddCreditScoreReq,
) -> Result<CreditScoreDto, IpcError> {
    run_blocking(state, move |svc| svc.add_credit_score(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn update_credit_score(
    state: State<'_, DesktopService>,
    req: UpdateCreditScoreReq,
) -> Result<CreditScoreDto, IpcError> {
    run_blocking(state, move |svc| svc.update_credit_score(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn delete_credit_score(
    state: State<'_, DesktopService>,
    id: i64,
) -> Result<(), IpcError> {
    run_blocking(state, move |svc| svc.delete_credit_score(id)).await
}
