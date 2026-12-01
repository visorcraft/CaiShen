use std::fmt;

use caishen_core::{
    AccountOwnerInput, Date, Patch, PersonDetail, UpdateAccount, UpdatePerson,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use zeroize::{Zeroize, Zeroizing};

use crate::commands::{
    desktop_commands, parse_optional_bucket, parse_optional_minor_str, parse_required_date,
    parse_required_minor_str, AccountRowDto, DesktopService, IpcError,
};

/// Accepts either a decimal integer string (`MinorUnitsString`) or a JSON integer (`i64`)
/// for money minor-unit IPC inputs, serializing canonically as a decimal string.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MinorIntArg(pub String);

impl MinorIntArg {
    pub fn from_i64(value: i64) -> Self {
        Self(value.to_string())
    }

    pub fn parse_required(&self) -> Result<i64, IpcError> {
        parse_required_minor_str(&self.0)
    }

    pub fn parse_optional(&self) -> Result<Option<i64>, IpcError> {
        parse_optional_minor_str(Some(&self.0))
    }
}

impl From<String> for MinorIntArg {
    fn from(value: String) -> Self {
        Self(value)
    }
}

impl From<&str> for MinorIntArg {
    fn from(value: &str) -> Self {
        Self(value.to_string())
    }
}

impl From<i64> for MinorIntArg {
    fn from(value: i64) -> Self {
        Self(value.to_string())
    }
}

impl Serialize for MinorIntArg {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.0)
    }
}

impl<'de> Deserialize<'de> for MinorIntArg {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Visitor;

        impl<'de> serde::de::Visitor<'de> for Visitor {
            type Value = MinorIntArg;

            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("a decimal integer string or 64-bit integer")
            }

            fn visit_i64<E: serde::de::Error>(self, v: i64) -> Result<Self::Value, E> {
                Ok(MinorIntArg(v.to_string()))
            }

            fn visit_u64<E: serde::de::Error>(self, v: u64) -> Result<Self::Value, E> {
                i64::try_from(v)
                    .map(|n| MinorIntArg(n.to_string()))
                    .map_err(|_| E::custom("integer out of i64 range"))
            }

            fn visit_str<E: serde::de::Error>(self, v: &str) -> Result<Self::Value, E> {
                Ok(MinorIntArg(v.to_string()))
            }

            fn visit_string<E: serde::de::Error>(self, v: String) -> Result<Self::Value, E> {
                Ok(MinorIntArg(v))
            }
        }

        deserializer.deserialize_any(Visitor)
    }
}

pub(crate) fn parse_opt_minor_arg(arg: Option<&MinorIntArg>) -> Result<Option<i64>, IpcError> {
    match arg {
        None => Ok(None),
        Some(v) => v.parse_optional(),
    }
}

pub(crate) fn parse_patch_minor_arg(p: Patch<MinorIntArg>) -> Result<Patch<i64>, IpcError> {
    match p {
        Patch::Keep => Ok(Patch::Keep),
        Patch::Clear => Ok(Patch::Clear),
        Patch::Set(v) => match v.parse_optional()? {
            Some(n) => Ok(Patch::Set(n)),
            None => Ok(Patch::Clear),
        },
    }
}

pub(crate) fn parse_patch_date_str(p: Patch<String>) -> Result<Patch<Date>, IpcError> {
    match p {
        Patch::Keep => Ok(Patch::Keep),
        Patch::Clear => Ok(Patch::Clear),
        Patch::Set(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                Ok(Patch::Clear)
            } else {
                Date::parse_iso(trimmed)
                    .map(Patch::Set)
                    .ok_or_else(|| IpcError::new("invalid_date"))
            }
        }
    }
}

#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateAccountPatch {
    pub expected_version: i64,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub subtype: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub institution_id: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub login_id: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub login_url: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub login_username: Patch<String>,
    #[serde(default)]
    pub currency: Option<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub opened_on: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub closed_on: Patch<String>,
    #[serde(default)]
    pub counts_toward_net_worth: Option<bool>,
    #[serde(default)]
    pub bucket: Option<String>,
    #[serde(default)]
    pub business: Option<bool>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub notes: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub last4: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub account_number: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub due_day: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub statement_close_day: Patch<i64>,
    #[serde(
        default,
        alias = "credit_limit",
        skip_serializing_if = "Patch::is_keep"
    )]
    pub credit_limit_minor: Patch<MinorIntArg>,
    #[serde(
        default,
        alias = "pending_amount",
        skip_serializing_if = "Patch::is_keep"
    )]
    pub pending_amount_minor: Patch<MinorIntArg>,
    #[serde(
        default,
        alias = "annual_fee",
        skip_serializing_if = "Patch::is_keep"
    )]
    pub annual_fee_minor: Patch<MinorIntArg>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub autopay_kind: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub pay_from_account_id: Patch<i64>,
    #[serde(default)]
    pub owners: Option<Vec<AccountOwnerInput>>,
}

impl fmt::Debug for UpdateAccountPatch {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("UpdateAccountPatch")
            .field("expected_version", &self.expected_version)
            .finish_non_exhaustive()
    }
}

#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdatePersonPatch {
    #[serde(default)]
    pub legal_name: Option<String>,
    #[serde(default)]
    pub preferred_name: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub color: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub relationship: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub dob: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub phone: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub email: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub address: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub tax_id: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub tax_id_kind: Patch<String>,
    #[serde(default)]
    pub archived: Option<bool>,
}

impl Drop for UpdatePersonPatch {
    fn drop(&mut self) {
        if let Patch::Set(ref mut v) = self.dob {
            v.zeroize();
        }
        if let Patch::Set(ref mut v) = self.tax_id {
            v.zeroize();
        }
    }
}

impl fmt::Debug for UpdatePersonPatch {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let redact = |p: &Patch<String>| match p {
            Patch::Keep => "Keep",
            Patch::Clear => "Clear",
            Patch::Set(_) => "Set(\"[REDACTED]\")",
        };
        f.debug_struct("UpdatePersonPatch")
            .field("legal_name", &self.legal_name)
            .field("preferred_name", &self.preferred_name)
            .field("kind", &self.kind)
            .field("dob", &redact(&self.dob))
            .field("tax_id", &redact(&self.tax_id))
            .field("archived", &self.archived)
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BalanceObservationDto {
    pub id: i64,
    pub account_id: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub amount_minor: Option<String>,
    pub currency_code: String,
    pub as_of: String,
    pub recorded_at: i64,
    pub source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub correction_of: Option<i64>,
}

impl From<caishen_core::BalanceObservationRecord> for BalanceObservationDto {
    fn from(r: caishen_core::BalanceObservationRecord) -> Self {
        Self {
            id: r.id,
            account_id: r.account_id,
            amount_minor: r.amount_minor.map(|v| v.to_string()),
            currency_code: r.currency_code,
            as_of: r.as_of.to_string(),
            recorded_at: r.recorded_at,
            source: r.source,
            correction_of: r.correction_of,
        }
    }
}

impl DesktopService {
    pub fn list_balance_observations(
        &self,
        account_id: i64,
        limit: Option<usize>,
    ) -> Result<Vec<BalanceObservationDto>, IpcError> {
        if let Some(res) = self.try_hosted_with("list_balance_observations", || {
            json!({
                "account_id": account_id,
                "limit": limit,
            })
        }) {
            return res;
        }
        let rows = self.with_book_read(|book| book.list_balance_observations(account_id, limit))?;
        Ok(rows.into_iter().map(BalanceObservationDto::from).collect())
    }

    // ---- Account Notes & Lifecycle (6) ----

    pub fn update_account_notes(
        &self,
        account_id: i64,
        notes: Option<String>,
        expected_version: i64,
    ) -> Result<AccountRowDto, IpcError> {
        if let Some(res) = self.try_hosted_with("update_account_notes", || {
            json!({
                "account_id": account_id,
                "notes": &notes,
                "expected_version": expected_version,
            })
        }) {
            return res;
        }
        let (updated, num) = self.with_book_write(|book| {
            let row = book.update_account(
                account_id,
                UpdateAccount {
                    expected_version,
                    notes: Patch::from_opt(notes),
                    ..Default::default()
                },
            )?;
            let num = book.account_number_for(row.id)?;
            Ok((row, num))
        })?;
        let mut dto = AccountRowDto::from(updated);
        dto.account_number = num;
        Ok(dto)
    }

    pub fn update_account(
        &self,
        account_id: i64,
        patch: UpdateAccountPatch,
    ) -> Result<AccountRowDto, IpcError> {
        if let Some(res) = self.try_hosted_with("update_account", || {
            json!({ "account_id": account_id, "patch": &patch })
        }) {
            return res;
        }
        let core_patch = UpdateAccount {
            expected_version: patch.expected_version,
            name: patch.name,
            kind: patch.kind,
            subtype: patch.subtype,
            institution_id: patch.institution_id,
            login_id: patch.login_id,
            login_url: patch.login_url,
            login_username: patch.login_username,
            currency: patch.currency,
            opened_on: parse_patch_date_str(patch.opened_on)?,
            closed_on: parse_patch_date_str(patch.closed_on)?,
            counts_toward_net_worth: patch.counts_toward_net_worth,
            bucket: parse_optional_bucket(patch.bucket.as_deref())?,
            business: patch.business,
            notes: patch.notes,
            last4: patch.last4,
            account_number: patch.account_number,
            due_day: patch.due_day,
            statement_close_day: patch.statement_close_day,
            credit_limit: parse_patch_minor_arg(patch.credit_limit_minor)?,
            pending_amount: parse_patch_minor_arg(patch.pending_amount_minor)?,
            annual_fee: parse_patch_minor_arg(patch.annual_fee_minor)?,
            autopay_kind: patch.autopay_kind,
            pay_from_account_id: patch.pay_from_account_id,
            owners: patch.owners,
        };
        let (updated, num) = self.with_book_write(|book| {
            let row = book.update_account(account_id, core_patch)?;
            let num = book.account_number_for(row.id)?;
            Ok((row, num))
        })?;
        let mut dto = AccountRowDto::from(updated);
        dto.account_number = num;
        Ok(dto)
    }

    pub fn set_account_secret_note(
        &self,
        account_id: i64,
        secret_note: Option<String>,
        expected_version: i64,
    ) -> Result<AccountRowDto, IpcError> {
        let mut secret_note = secret_note.map(Zeroizing::new);
        if let Some(res) = self.try_hosted_with("set_account_secret_note", || {
            json!({
                "account_id": account_id,
                "secret_note": secret_note.as_deref().map(String::as_str),
                "expected_version": expected_version,
            })
        }) {
            return res;
        }
        let raw = secret_note.take().map(|mut z| std::mem::take(&mut *z));
        let (updated, num) = self.with_book_write(|book| {
            let row = book.set_account_secret_note(account_id, raw, expected_version)?;
            let num = book.account_number_for(row.id)?;
            Ok((row, num))
        })?;
        let mut dto = AccountRowDto::from(updated);
        dto.account_number = num;
        Ok(dto)
    }

    pub fn close_account(
        &self,
        account_id: i64,
        closed_on: String,
        expected_version: i64,
    ) -> Result<AccountRowDto, IpcError> {
        if let Some(res) = self.try_hosted_with("close_account", || {
            json!({
                "account_id": account_id,
                "closed_on": &closed_on,
                "expected_version": expected_version,
            })
        }) {
            return res;
        }
        let parsed_date = parse_required_date(&closed_on)?;
        let (updated, num) = self.with_book_write(|book| {
            let row = book.close_account(account_id, parsed_date, expected_version)?;
            let num = book.account_number_for(row.id)?;
            Ok((row, num))
        })?;
        let mut dto = AccountRowDto::from(updated);
        dto.account_number = num;
        Ok(dto)
    }

    pub fn reopen_account(
        &self,
        account_id: i64,
        expected_version: i64,
    ) -> Result<AccountRowDto, IpcError> {
        if let Some(res) = self.try_hosted_with("reopen_account", || {
            json!({
                "account_id": account_id,
                "expected_version": expected_version,
            })
        }) {
            return res;
        }
        let (updated, num) = self.with_book_write(|book| {
            let row = book.reopen_account(account_id, expected_version)?;
            let num = book.account_number_for(row.id)?;
            Ok((row, num))
        })?;
        let mut dto = AccountRowDto::from(updated);
        dto.account_number = num;
        Ok(dto)
    }

    pub fn delete_account(
        &self,
        account_id: i64,
        expected_version: i64,
    ) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted_with("delete_account", || {
            json!({
                "account_id": account_id,
                "expected_version": expected_version,
            })
        }) {
            return res;
        }
        self.with_book_write(|book| book.delete_account(account_id, expected_version))?;
        Ok(())
    }

    // ---- People CRUD (5) ----

    pub fn get_person(&self, person_id: i64) -> Result<PersonDetail, IpcError> {
        if let Some(res) =
            self.try_hosted_with("get_person", || json!({ "person_id": person_id }))
        {
            return res;
        }
        self.with_book_read(|book| book.get_person(person_id))
    }

    pub fn update_person(
        &self,
        person_id: i64,
        mut patch: UpdatePersonPatch,
    ) -> Result<PersonDetail, IpcError> {
        if let Some(res) = self.try_hosted_with("update_person", || {
            json!({ "person_id": person_id, "patch": &patch })
        }) {
            return res;
        }
        let dob = parse_patch_date_str(std::mem::take(&mut patch.dob))?;
        let core_patch = UpdatePerson {
            legal_name: patch.legal_name.take(),
            preferred_name: patch.preferred_name.take(),
            kind: patch.kind.take(),
            color: std::mem::take(&mut patch.color),
            relationship: std::mem::take(&mut patch.relationship),
            dob,
            phone: std::mem::take(&mut patch.phone),
            email: std::mem::take(&mut patch.email),
            address: std::mem::take(&mut patch.address),
            tax_id: std::mem::take(&mut patch.tax_id),
            tax_id_kind: std::mem::take(&mut patch.tax_id_kind),
            archived: patch.archived.take(),
        };
        self.with_book_write(|book| book.update_person(person_id, core_patch))
    }

    pub fn archive_person(&self, person_id: i64) -> Result<PersonDetail, IpcError> {
        if let Some(res) =
            self.try_hosted_with("archive_person", || json!({ "person_id": person_id }))
        {
            return res;
        }
        self.with_book_write(|book| book.archive_person(person_id))
    }

    pub fn unarchive_person(&self, person_id: i64) -> Result<PersonDetail, IpcError> {
        if let Some(res) =
            self.try_hosted_with("unarchive_person", || json!({ "person_id": person_id }))
        {
            return res;
        }
        self.with_book_write(|book| book.unarchive_person(person_id))
    }

    pub fn delete_person(&self, person_id: i64) -> Result<(), IpcError> {
        if let Some(res) =
            self.try_hosted_with("delete_person", || json!({ "person_id": person_id }))
        {
            return res;
        }
        self.with_book_write(|book| book.delete_person(person_id))
    }
}

desktop_commands! {
    list_balance_observations(account_id: i64, limit: Option<usize>) -> Vec<BalanceObservationDto>;
    update_account_notes(account_id: i64, notes: Option<String>, expected_version: i64) -> AccountRowDto;
    update_account(account_id: i64, patch: UpdateAccountPatch) -> AccountRowDto;
    set_account_secret_note(account_id: i64, secret_note: Option<String>, expected_version: i64) -> AccountRowDto;
    close_account(account_id: i64, closed_on: String, expected_version: i64) -> AccountRowDto;
    reopen_account(account_id: i64, expected_version: i64) -> AccountRowDto;
    delete_account(account_id: i64, expected_version: i64) -> ();
    get_person(person_id: i64) -> PersonDetail;
    update_person(person_id: i64, patch: UpdatePersonPatch) -> PersonDetail;
    archive_person(person_id: i64) -> PersonDetail;
    unarchive_person(person_id: i64) -> PersonDetail;
    delete_person(person_id: i64) -> ();
}
