use caishen_core::{
    decode_base64, encode_base64, AttachmentMetaRow, CustomColumnDefRow, CustomColumnValueRow,
    NewAttachment, NewCustomColumnDef, SetCustomColumnValueChecked, UpdateCustomColumnDef,
};
use serde::{Deserialize, Deserializer, Serialize};
use tauri::State;

use crate::commands::{map_book_error, run_blocking, DesktopService, DesktopState, IpcError};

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
        let guard = self.state().read().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        Ok(book.attachment_blob_read_count())
    }

    pub fn reset_attachment_blob_read_count(&self) -> Result<(), IpcError> {
        let guard = self.state().read().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        book.reset_attachment_blob_read_count();
        Ok(())
    }

    pub fn list_custom_column_defs(
        &self,
        register: Option<String>,
    ) -> Result<Vec<CustomColumnDefDto>, IpcError> {
        if let Some(res) = self.try_hosted("list_custom_column_defs", serde_json::json!({ "register": &register })) {
            return res;
        }
        let guard = self.state().read().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let rows = book
            .list_custom_column_defs(register.as_deref())
            .map_err(map_book_error)?;
        Ok(rows.into_iter().map(CustomColumnDefDto::from).collect())
    }

    pub fn create_custom_column_def(
        &self,
        req: CreateCustomColumnDefReq,
    ) -> Result<CustomColumnDefDto, IpcError> {
        if let Some(res) = self.try_hosted("create_custom_column_def", serde_json::json!({ "req": &req })) {
            return res;
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .create_custom_column_def(NewCustomColumnDef {
                register: req.register,
                name: req.name,
                col_type: req.col_type,
                sort_order: req.sort_order,
            })
            .map_err(map_book_error)?;
        Ok(CustomColumnDefDto::from(saved))
    }

    pub fn update_custom_column_def(
        &self,
        req: UpdateCustomColumnDefReq,
    ) -> Result<CustomColumnDefDto, IpcError> {
        if let Some(res) = self.try_hosted("update_custom_column_def", serde_json::json!({ "req": &req })) {
            return res;
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .update_custom_column_def(UpdateCustomColumnDef {
                id: req.id,
                expected_version: req.expected_version,
                name: req.name,
                sort_order: req.sort_order,
            })
            .map_err(map_book_error)?;
        Ok(CustomColumnDefDto::from(saved))
    }

    pub fn delete_custom_column_def(&self, id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted("delete_custom_column_def", serde_json::json!({ "id": &id })) {
            return res;
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        book.delete_custom_column_def(id).map_err(map_book_error)
    }

    pub fn list_custom_column_values(
        &self,
        register: String,
        record_id: Option<i64>,
    ) -> Result<Vec<CustomColumnValueDto>, IpcError> {
        if let Some(res) = self.try_hosted("list_custom_column_values", serde_json::json!({ "register": &register, "record_id": &record_id })) {
            return res;
        }
        let guard = self.state().read().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let rows = book
            .list_custom_column_values(&register, record_id)
            .map_err(map_book_error)?;
        Ok(rows.into_iter().map(CustomColumnValueDto::from).collect())
    }

    pub fn set_custom_column_value(
        &self,
        req: SetCustomColumnValueReq,
    ) -> Result<Option<CustomColumnValueDto>, IpcError> {
        if let Some(res) = self.try_hosted("set_custom_column_value", serde_json::json!({ "req": &req })) {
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
        if let Some(res) = self.try_hosted("list_attachments_meta", serde_json::json!({ "record_table": &record_table, "record_id": &record_id })) {
            return res;
        }
        let guard = self.state().read().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let rows = book
            .list_attachments_meta(record_table.as_deref(), record_id)
            .map_err(map_book_error)?;
        Ok(rows.into_iter().map(AttachmentMetaDto::from).collect())
    }

    pub fn add_attachment(&self, req: AddAttachmentReq) -> Result<AttachmentMetaDto, IpcError> {
        if let Some(res) = self.try_hosted("add_attachment", serde_json::json!({ "req": &req })) {
            return res;
        }
        let bytes = decode_base64(&req.bytes_base64).map_err(map_book_error)?;
        let guard = self.state().read().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .add_attachment_shared(NewAttachment {
                record_table: req.record_table,
                record_id: req.record_id,
                filename: req.filename,
                mime_type: req.mime_type,
                bytes,
                notes: req.notes,
            })
            .map_err(map_book_error)?;
        Ok(AttachmentMetaDto::from(saved))
    }

    pub fn read_attachment_bytes(
        &self,
        attachment_id: i64,
    ) -> Result<AttachmentPayloadDto, IpcError> {
        if let Some(res) = self.try_hosted("read_attachment_bytes", serde_json::json!({ "attachment_id": &attachment_id })) {
            return res;
        }
        let guard = self.state().read().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let payload = book
            .read_attachment_bytes(attachment_id)
            .map_err(map_book_error)?;
        Ok(AttachmentPayloadDto {
            meta: AttachmentMetaDto::from(payload.meta),
            bytes_base64: encode_base64(&payload.bytes),
        })
    }

    pub fn delete_attachment(&self, attachment_id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted("delete_attachment", serde_json::json!({ "attachment_id": &attachment_id })) {
            return res;
        }
        let mut guard = self.state().write().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        book.delete_attachment(attachment_id).map_err(map_book_error)
    }
}

#[tauri::command(rename_all = "snake_case")]
pub async fn list_custom_column_defs(
    state: State<'_, DesktopService>,
    register: Option<String>,
) -> Result<Vec<CustomColumnDefDto>, IpcError> {
    run_blocking(state, move |svc| svc.list_custom_column_defs(register)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn create_custom_column_def(
    state: State<'_, DesktopService>,
    req: CreateCustomColumnDefReq,
) -> Result<CustomColumnDefDto, IpcError> {
    run_blocking(state, move |svc| svc.create_custom_column_def(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn update_custom_column_def(
    state: State<'_, DesktopService>,
    req: UpdateCustomColumnDefReq,
) -> Result<CustomColumnDefDto, IpcError> {
    run_blocking(state, move |svc| svc.update_custom_column_def(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn delete_custom_column_def(
    state: State<'_, DesktopService>,
    id: i64,
) -> Result<(), IpcError> {
    run_blocking(state, move |svc| svc.delete_custom_column_def(id)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn list_custom_column_values(
    state: State<'_, DesktopService>,
    register: String,
    record_id: Option<i64>,
) -> Result<Vec<CustomColumnValueDto>, IpcError> {
    run_blocking(state, move |svc| {
        svc.list_custom_column_values(register, record_id)
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn set_custom_column_value(
    state: State<'_, DesktopService>,
    req: SetCustomColumnValueReq,
) -> Result<Option<CustomColumnValueDto>, IpcError> {
    run_blocking(state, move |svc| svc.set_custom_column_value(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn list_attachments_meta(
    state: State<'_, DesktopService>,
    record_table: Option<String>,
    record_id: Option<i64>,
) -> Result<Vec<AttachmentMetaDto>, IpcError> {
    run_blocking(state, move |svc| {
        svc.list_attachments_meta(record_table, record_id)
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn add_attachment(
    state: State<'_, DesktopService>,
    req: AddAttachmentReq,
) -> Result<AttachmentMetaDto, IpcError> {
    run_blocking(state, move |svc| svc.add_attachment(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn read_attachment_bytes(
    state: State<'_, DesktopService>,
    attachment_id: i64,
) -> Result<AttachmentPayloadDto, IpcError> {
    run_blocking(state, move |svc| svc.read_attachment_bytes(attachment_id)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn delete_attachment(
    state: State<'_, DesktopService>,
    attachment_id: i64,
) -> Result<(), IpcError> {
    run_blocking(state, move |svc| svc.delete_attachment(attachment_id)).await
}
