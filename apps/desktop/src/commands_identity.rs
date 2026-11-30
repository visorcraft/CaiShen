use caishen_core::{
    CreditScoreRow, IdentityDocumentRow, NewCreditScore, NewIdentityDocument, UpdateCreditScore,
    UpdateIdentityDocument,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use zeroize::Zeroize;

use crate::commands::{
    desktop_commands, parse_optional_date, parse_required_date, DesktopService, IpcError,
};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IdentityDocumentDto {
    pub id: i64,
    pub person_id: i64,
    pub person_name: String,
    pub doc_type: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub issuing_region: Option<String>,
    pub has_document_number: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub document_number: Option<String>,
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
            document_number: None,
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

impl Drop for CreateIdentityDocumentReq {
    fn drop(&mut self) {
        if let Some(ref mut num) = self.document_number {
            num.zeroize();
        }
    }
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

impl Drop for UpdateIdentityDocumentReq {
    fn drop(&mut self) {
        if let Some(ref mut num) = self.document_number {
            num.zeroize();
        }
    }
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
        if let Some(res) = self.try_hosted_with("list_identity_documents", || {
            json!({ "person_id": &person_id })
        }) {
            return res;
        }
        let (rows, numbers) = self.with_book_read(|book| {
            let rows = book.list_identity_documents(person_id)?;
            let numbers = book.identity_document_numbers()?;
            Ok((rows, numbers))
        })?;
        Ok(rows
            .into_iter()
            .map(|r| {
                let mut dto = IdentityDocumentDto::from(r);
                dto.document_number = numbers.get(&dto.id).cloned();
                dto
            })
            .collect())
    }

    pub fn create_identity_document(
        &self,
        mut req: CreateIdentityDocumentReq,
    ) -> Result<IdentityDocumentDto, IpcError> {
        if let Some(res) =
            self.try_hosted_with("create_identity_document", || json!({ "req": &req }))
        {
            return res;
        }
        let issued_on = parse_optional_date(req.issued_on.as_deref())?;
        let expires_on = parse_optional_date(req.expires_on.as_deref())?;
        let (saved, num) = self.with_book_write(|book| {
            let saved = book.create_identity_document(NewIdentityDocument {
                person_id: req.person_id,
                doc_type: std::mem::take(&mut req.doc_type),
                issuing_region: req.issuing_region.take(),
                document_number: req.document_number.take(),
                last4: req.last4.take(),
                license_class: req.license_class.take(),
                endorsements: req.endorsements.take(),
                restrictions: req.restrictions.take(),
                issued_on,
                expires_on,
                name_on_document: req.name_on_document.take(),
                notes: req.notes.take(),
            })?;
            let num = book
                .reveal_secret("identity_document", saved.id, "document_number")
                .ok()
                .flatten();
            Ok((saved, num))
        })?;
        let mut dto = IdentityDocumentDto::from(saved);
        dto.document_number = num;
        Ok(dto)
    }

    pub fn update_identity_document(
        &self,
        mut req: UpdateIdentityDocumentReq,
    ) -> Result<IdentityDocumentDto, IpcError> {
        if let Some(res) =
            self.try_hosted_with("update_identity_document", || json!({ "req": &req }))
        {
            return res;
        }
        let issued_on = parse_optional_date(req.issued_on.as_deref())?;
        let expires_on = parse_optional_date(req.expires_on.as_deref())?;
        let (saved, num) = self.with_book_write(|book| {
            let saved = book.update_identity_document(UpdateIdentityDocument {
                id: req.id,
                expected_version: req.expected_version,
                person_id: req.person_id,
                doc_type: std::mem::take(&mut req.doc_type),
                issuing_region: req.issuing_region.take(),
                document_number: req.document_number.take(),
                clear_document_number: req.clear_document_number,
                last4: req.last4.take(),
                license_class: req.license_class.take(),
                endorsements: req.endorsements.take(),
                restrictions: req.restrictions.take(),
                issued_on,
                expires_on,
                name_on_document: req.name_on_document.take(),
                notes: req.notes.take(),
            })?;
            let num = book
                .reveal_secret("identity_document", saved.id, "document_number")
                .ok()
                .flatten();
            Ok((saved, num))
        })?;
        let mut dto = IdentityDocumentDto::from(saved);
        dto.document_number = num;
        Ok(dto)
    }

    pub fn delete_identity_document(&self, id: i64) -> Result<(), IpcError> {
        if let Some(res) =
            self.try_hosted_with("delete_identity_document", || json!({ "id": &id }))
        {
            return res;
        }
        self.with_book_write(|book| book.delete_identity_document(id))
    }

    pub fn list_credit_scores(
        &self,
        person_id: Option<i64>,
    ) -> Result<Vec<CreditScoreDto>, IpcError> {
        if let Some(res) =
            self.try_hosted_with("list_credit_scores", || json!({ "person_id": &person_id }))
        {
            return res;
        }
        let rows = self.with_book_read(|book| book.list_credit_scores(person_id))?;
        Ok(rows.into_iter().map(CreditScoreDto::from).collect())
    }

    pub fn list_latest_credit_scores(
        &self,
        person_id: Option<i64>,
    ) -> Result<Vec<CreditScoreDto>, IpcError> {
        if let Some(res) = self.try_hosted_with("list_latest_credit_scores", || {
            json!({ "person_id": &person_id })
        }) {
            return res;
        }
        let rows = self.with_book_read(|book| book.list_latest_credit_scores(person_id))?;
        Ok(rows.into_iter().map(CreditScoreDto::from).collect())
    }

    pub fn add_credit_score(&self, req: AddCreditScoreReq) -> Result<CreditScoreDto, IpcError> {
        if let Some(res) = self.try_hosted_with("add_credit_score", || json!({ "req": &req })) {
            return res;
        }
        let recorded_on = parse_required_date(&req.recorded_on)?;
        let saved = self.with_book_write(|book| {
            book.add_credit_score(NewCreditScore {
                person_id: req.person_id,
                bureau: req.bureau,
                score: req.score,
                recorded_on,
                notes: req.notes,
            })
        })?;
        Ok(CreditScoreDto::from(saved))
    }

    pub fn update_credit_score(
        &self,
        req: UpdateCreditScoreReq,
    ) -> Result<CreditScoreDto, IpcError> {
        if let Some(res) = self.try_hosted_with("update_credit_score", || json!({ "req": &req })) {
            return res;
        }
        let recorded_on = parse_required_date(&req.recorded_on)?;
        let saved = self.with_book_write(|book| {
            book.update_credit_score(UpdateCreditScore {
                id: req.id,
                expected_version: req.expected_version,
                person_id: req.person_id,
                bureau: req.bureau,
                score: req.score,
                recorded_on,
                notes: req.notes,
            })
        })?;
        Ok(CreditScoreDto::from(saved))
    }

    pub fn delete_credit_score(&self, id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted_with("delete_credit_score", || json!({ "id": &id })) {
            return res;
        }
        self.with_book_write(|book| book.delete_credit_score(id))
    }
}

desktop_commands! {
    list_identity_documents(person_id: Option<i64>) -> Vec<IdentityDocumentDto>;
    create_identity_document(req: CreateIdentityDocumentReq) -> IdentityDocumentDto;
    update_identity_document(req: UpdateIdentityDocumentReq) -> IdentityDocumentDto;
    delete_identity_document(id: i64) -> ();
    list_credit_scores(person_id: Option<i64>) -> Vec<CreditScoreDto>;
    list_latest_credit_scores(person_id: Option<i64>) -> Vec<CreditScoreDto>;
    add_credit_score(req: AddCreditScoreReq) -> CreditScoreDto;
    update_credit_score(req: UpdateCreditScoreReq) -> CreditScoreDto;
    delete_credit_score(id: i64) -> ();
}
