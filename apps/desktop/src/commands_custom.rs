use caishen_core::{
    decode_base64, encode_base64, AttachmentMetaRow, CustomColumnDefRow, CustomColumnValueRow,
    NewAttachment, NewCustomColumnDef, SetCustomColumnValueChecked, UpdateCustomColumnDef,
};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::json;

use crate::commands::{
    desktop_commands, map_book_error, DesktopService, DesktopState, IpcError,
};

fn deserialize_double_option_i64<'de, D>(de: D) -> Result<Option<Option<i64>>, D::Error>
where
    D: Deserializer<'de>,
{
    Option::<i64>::deserialize(de).map(Some)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CustomColumnDefDto {
    pub id: i64,
    pub register: String,
    pub name: String,
    pub col_type: String,
    pub sort_order: i64,
    pub version: i64,
}

impl From<CustomColumnDefRow> for CustomColumnDefDto {
    fn from(r: CustomColumnDefRow) -> Self {
        Self {
            id: r.id,
            register: r.register,
            name: r.name,
            col_type: r.col_type,
            sort_order: r.sort_order,
            version: r.version,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateCustomColumnDefReq {
    pub register: String,
    pub name: String,
    pub col_type: String,
    #[serde(default)]
    pub sort_order: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateCustomColumnDefReq {
    pub id: i64,
    pub expected_version: i64,
    pub name: String,
    #[serde(default)]
    pub sort_order: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CustomColumnValueDto {
    pub id: i64,
    pub column_def_id: i64,
    pub record_id: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value_text: Option<String>,
    pub version: i64,
}

impl From<CustomColumnValueRow> for CustomColumnValueDto {
    fn from(r: CustomColumnValueRow) -> Self {
        Self {
            id: r.id,
            column_def_id: r.column_def_id,
            record_id: r.record_id,
            value_text: r.value_text,
            version: r.version,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetCustomColumnValueReq {
    pub column_def_id: i64,
    pub record_id: i64,
    #[serde(default)]
    pub value_text: Option<String>,
    #[serde(default, alias = "expected_record_version")]
    pub expected_version: Option<i64>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option_i64"
    )]
    pub expected_cell_version: Option<Option<i64>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AttachmentMetaDto {
    pub id: i64,
    pub record_table: String,
    pub record_id: i64,
    pub filename: String,
    pub mime_type: String,
    pub byte_len: i64,
    pub created_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub version: i64,
}

impl From<AttachmentMetaRow> for AttachmentMetaDto {
    fn from(r: AttachmentMetaRow) -> Self {
        Self {
            id: r.id,
            record_table: r.record_table,
            record_id: r.record_id,
            filename: r.filename,
            mime_type: r.mime_type,
            byte_len: r.byte_len,
            created_at: r.created_at,
            notes: r.notes,
            version: r.version,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AddAttachmentReq {
    pub record_table: String,
    pub record_id: i64,
    pub filename: String,
    pub mime_type: String,
    pub bytes_base64: String,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AttachmentPayloadDto {
    pub meta: AttachmentMetaDto,
    pub bytes_base64: String,
}

impl DesktopService {
    pub fn attachment_blob_read_count(&self) -> Result<usize, IpcError> {
        self.with_book_read(|book| Ok(book.attachment_blob_read_count()))
    }

    pub fn reset_attachment_blob_read_count(&self) -> Result<(), IpcError> {
        self.with_book_read(|book| {
            book.reset_attachment_blob_read_count();
            Ok(())
        })
    }

    pub fn list_custom_column_defs(
        &self,
        register: Option<String>,
    ) -> Result<Vec<CustomColumnDefDto>, IpcError> {
        if let Some(res) =
            self.try_hosted_with("list_custom_column_defs", || json!({ "register": &register }))
        {
            return res;
        }
        let rows = self.with_book_read(|book| book.list_custom_column_defs(register.as_deref()))?;
        Ok(rows.into_iter().map(CustomColumnDefDto::from).collect())
    }

    pub fn create_custom_column_def(
        &self,
        req: CreateCustomColumnDefReq,
    ) -> Result<CustomColumnDefDto, IpcError> {
        if let Some(res) =
            self.try_hosted_with("create_custom_column_def", || json!({ "req": &req }))
        {
            return res;
        }
        let saved = self.with_book_write(|book| {
            book.create_custom_column_def(NewCustomColumnDef {
                register: req.register,
                name: req.name,
                col_type: req.col_type,
                sort_order: req.sort_order,
            })
        })?;
        Ok(CustomColumnDefDto::from(saved))
    }

    pub fn update_custom_column_def(
        &self,
        req: UpdateCustomColumnDefReq,
    ) -> Result<CustomColumnDefDto, IpcError> {
        if let Some(res) =
            self.try_hosted_with("update_custom_column_def", || json!({ "req": &req }))
        {
            return res;
        }
        let saved = self.with_book_write(|book| {
            book.update_custom_column_def(UpdateCustomColumnDef {
                id: req.id,
                expected_version: req.expected_version,
                name: req.name,
                sort_order: req.sort_order,
            })
        })?;
        Ok(CustomColumnDefDto::from(saved))
    }

    pub fn delete_custom_column_def(&self, id: i64) -> Result<(), IpcError> {
        if let Some(res) =
            self.try_hosted_with("delete_custom_column_def", || json!({ "id": &id }))
        {
            return res;
        }
        self.with_book_write(|book| book.delete_custom_column_def(id))
    }

    pub fn list_custom_column_values(
        &self,
        register: String,
        record_id: Option<i64>,
    ) -> Result<Vec<CustomColumnValueDto>, IpcError> {
        if let Some(res) = self.try_hosted_with("list_custom_column_values", || {
            json!({ "register": &register, "record_id": &record_id })
        }) {
            return res;
        }
        let rows = self
            .with_book_read(|book| book.list_custom_column_values(&register, record_id))?;
        Ok(rows.into_iter().map(CustomColumnValueDto::from).collect())
    }

    pub fn set_custom_column_value(
        &self,
        req: SetCustomColumnValueReq,
    ) -> Result<Option<CustomColumnValueDto>, IpcError> {
        if let Some(res) =
            self.try_hosted_with("set_custom_column_value", || json!({ "req": &req }))
        {
            return res;
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let DesktopState {
            ref mut book,
            ref session,
            ..
        } = *guard;
        let book = book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .set_custom_column_value_checked(
                SetCustomColumnValueChecked {
                    column_def_id: req.column_def_id,
                    record_id: req.record_id,
                    value_text: req.value_text,
                    expected_record_version: req.expected_version,
                    expected_cell_version: req.expected_cell_version,
                },
                Some(session),
            )
            .map_err(map_book_error)?;
        Ok(saved.map(CustomColumnValueDto::from))
    }

    pub fn list_attachments_meta(
        &self,
        record_table: Option<String>,
        record_id: Option<i64>,
    ) -> Result<Vec<AttachmentMetaDto>, IpcError> {
        if let Some(res) = self.try_hosted_with("list_attachments_meta", || {
            json!({ "record_table": &record_table, "record_id": &record_id })
        }) {
            return res;
        }
        let rows = self
            .with_book_read(|book| book.list_attachments_meta(record_table.as_deref(), record_id))?;
        Ok(rows.into_iter().map(AttachmentMetaDto::from).collect())
    }

    pub fn add_attachment(&self, req: AddAttachmentReq) -> Result<AttachmentMetaDto, IpcError> {
        if let Some(res) = self.try_hosted_with("add_attachment", || json!({ "req": &req })) {
            return res;
        }
        caishen_remote::validate_base64_decoded_limit(
            &req.bytes_base64,
            caishen_remote::MAX_ATTACHMENT_DECODED_BYTES,
        )
        .map_err(|_| IpcError::new("invalid_constraint"))?;
        let bytes = decode_base64(&req.bytes_base64).map_err(map_book_error)?;
        if bytes.len() > caishen_remote::MAX_ATTACHMENT_DECODED_BYTES {
            return Err(IpcError::new("invalid_constraint"));
        }
        let saved = self.with_book_read(|book| {
            book.add_attachment_shared(NewAttachment {
                record_table: req.record_table,
                record_id: req.record_id,
                filename: req.filename,
                mime_type: req.mime_type,
                bytes,
                notes: req.notes,
            })
        })?;
        Ok(AttachmentMetaDto::from(saved))
    }

    pub fn read_attachment_bytes(
        &self,
        attachment_id: i64,
    ) -> Result<AttachmentPayloadDto, IpcError> {
        if let Some(res) = self.try_hosted_with("read_attachment_bytes", || {
            json!({ "attachment_id": &attachment_id })
        }) {
            return res;
        }
        let payload = self.with_book_read(|book| book.read_attachment_bytes(attachment_id))?;
        Ok(AttachmentPayloadDto {
            meta: AttachmentMetaDto::from(payload.meta),
            bytes_base64: encode_base64(&payload.bytes),
        })
    }

    pub fn delete_attachment(&self, attachment_id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted_with("delete_attachment", || {
            json!({ "attachment_id": &attachment_id })
        }) {
            return res;
        }
        self.with_book_write(|book| book.delete_attachment(attachment_id))
    }
}

desktop_commands! {
    list_custom_column_defs(register: Option<String>) -> Vec<CustomColumnDefDto>;
    create_custom_column_def(req: CreateCustomColumnDefReq) -> CustomColumnDefDto;
    update_custom_column_def(req: UpdateCustomColumnDefReq) -> CustomColumnDefDto;
    delete_custom_column_def(id: i64) -> ();
    list_custom_column_values(register: String, record_id: Option<i64>) -> Vec<CustomColumnValueDto>;
    set_custom_column_value(req: SetCustomColumnValueReq) -> Option<CustomColumnValueDto>;
    list_attachments_meta(record_table: Option<String>, record_id: Option<i64>) -> Vec<AttachmentMetaDto>;
    add_attachment(req: AddAttachmentReq) -> AttachmentMetaDto;
    read_attachment_bytes(attachment_id: i64) -> AttachmentPayloadDto;
    delete_attachment(attachment_id: i64) -> ();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_add_attachment_rejects_oversized_base64_before_decoding() {
        let tmp = tempfile::tempdir().unwrap();
        let svc = DesktopService::new(tmp.path().join("settings.json"));
        let oversized_chars = ((caishen_remote::MAX_ATTACHMENT_DECODED_BYTES / 3) + 2) * 4;
        let err = svc
            .add_attachment(AddAttachmentReq {
                record_table: "accounts".to_string(),
                record_id: 1,
                filename: "huge.bin".to_string(),
                mime_type: "application/octet-stream".to_string(),
                bytes_base64: "A".repeat(oversized_chars),
                notes: None,
            })
            .unwrap_err();
        assert_eq!(err.code, "invalid_constraint");
    }
}
