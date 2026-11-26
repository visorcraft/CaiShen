use std::sync::Mutex;

use caishen_core::{AgendaItem, AgendaKind, AgendaSettings, AgendaView, UpdateAgendaSettings};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::commands::{map_book_error, parse_optional_date, DesktopService, IpcError};

/// OS notification dispatch abstraction for mirroring derived agenda items (`SPEC.md` section 18).
///
/// Stale balances are never passed to this dispatcher.
pub trait NotificationDispatcher: Send + Sync {
    fn send(&self, item_key: &str, title: &str, body: &str) -> Result<(), String>;
}

/// Native desktop OS notification backend powered by `notify-rust`.
pub struct OsNotificationDispatcher;

impl NotificationDispatcher for OsNotificationDispatcher {
    fn send(&self, _item_key: &str, title: &str, body: &str) -> Result<(), String> {
        notify_rust::Notification::new()
            .appname("Cai Shen")
            .summary(title)
            .body(body)
            .show()
            .map(|_| ())
            .map_err(|err| err.to_string())
    }
}

/// Recorded notification entry captured by [`RecordingNotificationDispatcher`] in tests.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecordedNotification {
    pub item_key: String,
    pub title: String,
    pub body: String,
}

/// Headless recording dispatcher used by integration tests to verify notification mirroring
/// without popping OS toast windows.
#[derive(Debug, Default)]
pub struct RecordingNotificationDispatcher {
    sent: Mutex<Vec<RecordedNotification>>,
}

impl RecordingNotificationDispatcher {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn snapshot(&self) -> Vec<RecordedNotification> {
        self.sent
            .lock()
            .expect("recording notifier lock poisoned")
            .clone()
    }
}

impl NotificationDispatcher for RecordingNotificationDispatcher {
    fn send(&self, item_key: &str, title: &str, body: &str) -> Result<(), String> {
        self.sent
            .lock()
            .expect("recording notifier lock poisoned")
            .push(RecordedNotification {
                item_key: item_key.to_string(),
                title: title.to_string(),
                body: body.to_string(),
            });
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgendaSettingsDto {
    pub document_expiry_days: i64,
    pub policy_renewal_days: i64,
    pub warranty_days: i64,
    pub warranty_miles: i64,
    pub promo_rate_days: i64,
    pub signup_bonus_days: i64,
    pub annual_fee_days: i64,
    pub tax_installment_days: i64,
    pub rate_lock_days: i64,
    pub manual_premium_days: i64,
    pub notifications_enabled: bool,
    pub version: i64,
}

impl From<AgendaSettings> for AgendaSettingsDto {
    fn from(s: AgendaSettings) -> Self {
        Self {
            document_expiry_days: s.document_expiry_days,
            policy_renewal_days: s.policy_renewal_days,
            warranty_days: s.warranty_days,
            warranty_miles: s.warranty_miles,
            promo_rate_days: s.promo_rate_days,
            signup_bonus_days: s.signup_bonus_days,
            annual_fee_days: s.annual_fee_days,
            tax_installment_days: s.tax_installment_days,
            rate_lock_days: s.rate_lock_days,
            manual_premium_days: s.manual_premium_days,
            notifications_enabled: s.notifications_enabled,
            version: s.version,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateAgendaSettingsReq {
    pub expected_version: i64,
    pub document_expiry_days: i64,
    pub policy_renewal_days: i64,
    pub warranty_days: i64,
    pub warranty_miles: i64,
    pub promo_rate_days: i64,
    pub signup_bonus_days: i64,
    pub annual_fee_days: i64,
    pub tax_installment_days: i64,
    pub rate_lock_days: i64,
    pub manual_premium_days: i64,
    pub notifications_enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgendaItemDto {
    pub item_key: String,
    pub kind: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle: Option<String>,
    pub source_table: String,
    pub source_id: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub person_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub person_name: Option<String>,
    pub owner_ids: Vec<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub due_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub days_remaining: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remaining_miles: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mileage_cap: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_odometer_miles: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub percent_used_bps: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub amount_minor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub currency: Option<String>,
    pub overdue: bool,
}

impl From<AgendaItem> for AgendaItemDto {
    fn from(item: AgendaItem) -> Self {
        Self {
            item_key: item.item_key,
            kind: item.kind.as_str().to_string(),
            title: item.title,
            subtitle: item.subtitle,
            source_table: item.source_table,
            source_id: item.source_id,
            person_id: item.person_id,
            person_name: item.person_name,
            owner_ids: item.owner_ids,
            due_on: item.due_on.map(|d| d.to_string()),
            days_remaining: item.days_remaining,
            remaining_miles: item.remaining_miles,
            mileage_cap: item.mileage_cap,
            current_odometer_miles: item.current_odometer_miles,
            percent_used_bps: item.percent_used_bps,
            amount_minor: item.amount_minor.map(|v| v.to_string()),
            currency: item.currency,
            overdue: item.overdue,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgendaViewDto {
    pub as_of: String,
    pub settings: AgendaSettingsDto,
    pub items: Vec<AgendaItemDto>,
}

impl From<AgendaView> for AgendaViewDto {
    fn from(view: AgendaView) -> Self {
        Self {
            as_of: view.as_of.to_string(),
            settings: AgendaSettingsDto::from(view.settings),
            items: view.items.into_iter().map(AgendaItemDto::from).collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NotificationSyncDto {
    pub notifications_enabled: bool,
    pub evaluated_count: usize,
    pub dispatched_count: usize,
    pub dispatched_keys: Vec<String>,
}

fn format_notification_text(item: &AgendaItem) -> (String, String) {
    let label = match item.kind {
        AgendaKind::DocumentExpiration => "Document expiration",
        AgendaKind::PolicyRenewal => "Policy renewal",
        AgendaKind::WarrantyDate => "Warranty expiration",
        AgendaKind::WarrantyMileage => "Warranty mileage",
        AgendaKind::PromoRateEnd => "Promo rate ending",
        AgendaKind::SignupBonusDeadline => "Signup bonus deadline",
        AgendaKind::AnnualFeeDue => "Annual fee due",
        AgendaKind::TaxInstallmentDue => "Estimated tax due",
        AgendaKind::RateLockEnd => "Utility rate lock ending",
        AgendaKind::ManualPremiumDue => "Manual premium due",
        AgendaKind::ContributionRoom90 => "Contribution room at 90%",
        AgendaKind::ContributionRoom100 => "Contribution room at 100%",
    };
    let title = format!("{label}: {}", item.title);
    let mut parts = Vec::new();
    if let Some(sub) = item.subtitle.as_deref() {
        parts.push(sub.to_string());
    }
    if let Some(due) = item.due_on {
        parts.push(format!("Due {due}"));
    }
    if let Some(miles) = item.remaining_miles {
        if item.kind == AgendaKind::WarrantyMileage {
            parts.push(format!("{miles} mi remaining"));
        }
    }
    if let Some(bps) = item.percent_used_bps {
        parts.push(format!("{}% used", bps / 100));
    }
    let body = if parts.is_empty() {
        item.title.clone()
    } else {
        parts.join(" · ")
    };
    (title, body)
}

impl DesktopService {
    pub fn get_agenda(
        &self,
        as_of: Option<String>,
        person_id: Option<i64>,
    ) -> Result<AgendaViewDto, IpcError> {
        if let Some(res) = self.try_hosted("get_agenda", serde_json::json!({ "as_of": &as_of, "person_id": &person_id })) {
            return res;
        }
        let parsed_as_of = parse_optional_date(as_of.as_deref())?;
        let guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let today = match parsed_as_of {
            Some(d) => d,
            None => book.today().map_err(map_book_error)?,
        };
        let mut view = book.agenda_view(today).map_err(map_book_error)?;
        if let Some(pid) = person_id {
            view.items
                .retain(|item| item.person_id == Some(pid) || item.owner_ids.contains(&pid));
        }
        Ok(AgendaViewDto::from(view))
    }

    pub fn get_agenda_settings(&self) -> Result<AgendaSettingsDto, IpcError> {
        if let Some(res) = self.try_hosted("get_agenda_settings", serde_json::Value::Null) {
            return res;
        }
        let guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let settings = book.agenda_settings().map_err(map_book_error)?;
        Ok(AgendaSettingsDto::from(settings))
    }

    pub fn update_agenda_settings(
        &self,
        req: UpdateAgendaSettingsReq,
    ) -> Result<AgendaSettingsDto, IpcError> {
        if let Some(res) = self.try_hosted("update_agenda_settings", serde_json::json!({ "req": &req })) {
            return res;
        }
        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
        let saved = book
            .update_agenda_settings(UpdateAgendaSettings {
                expected_version: req.expected_version,
                document_expiry_days: req.document_expiry_days,
                policy_renewal_days: req.policy_renewal_days,
                warranty_days: req.warranty_days,
                warranty_miles: req.warranty_miles,
                promo_rate_days: req.promo_rate_days,
                signup_bonus_days: req.signup_bonus_days,
                annual_fee_days: req.annual_fee_days,
                tax_installment_days: req.tax_installment_days,
                rate_lock_days: req.rate_lock_days,
                manual_premium_days: req.manual_premium_days,
                notifications_enabled: req.notifications_enabled,
            })
            .map_err(map_book_error)?;
        guard.dispatched_agenda_keys.clear();
        Ok(AgendaSettingsDto::from(saved))
    }

    /// Mirrors current derived agenda items to OS notifications when `notifications_enabled` is on.
    ///
    /// Deduplicates by `item_key` for the current unlock session and NEVER notifies on staleness.
    pub fn sync_agenda_notifications(
        &self,
        as_of: Option<String>,
    ) -> Result<NotificationSyncDto, IpcError> {
        if let Some(res) = self.try_hosted("sync_agenda_notifications", serde_json::json!({ "as_of": &as_of })) {
            return res;
        }
        let parsed_as_of = parse_optional_date(as_of.as_deref())?;
        let mut guard = self.state.lock().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let today = match parsed_as_of {
            Some(d) => d,
            None => book.today().map_err(map_book_error)?,
        };
        let view = book.agenda_view(today).map_err(map_book_error)?;
        let evaluated_count = view.items.len();
        if !view.settings.notifications_enabled {
            return Ok(NotificationSyncDto {
                notifications_enabled: false,
                evaluated_count,
                dispatched_count: 0,
                dispatched_keys: Vec::new(),
            });
        }

        let mut dispatched_keys = Vec::new();
        for item in &view.items {
            if guard.dispatched_agenda_keys.contains(&item.item_key) {
                continue;
            }
            let (title, body) = format_notification_text(item);
            // Best-effort OS delivery; headless servers without a notification daemon still keep app responsive.
            if self.notifier.send(&item.item_key, &title, &body).is_ok() {
                guard.dispatched_agenda_keys.insert(item.item_key.clone());
                dispatched_keys.push(item.item_key.clone());
            }
        }

        Ok(NotificationSyncDto {
            notifications_enabled: true,
            evaluated_count,
            dispatched_count: dispatched_keys.len(),
            dispatched_keys,
        })
    }
}

#[tauri::command(rename_all = "snake_case")]
pub fn get_agenda(
    state: State<'_, DesktopService>,
    as_of: Option<String>,
    person_id: Option<i64>,
) -> Result<AgendaViewDto, IpcError> {
    state.get_agenda(as_of, person_id)
}

#[tauri::command(rename_all = "snake_case")]
pub fn get_agenda_settings(
    state: State<'_, DesktopService>,
) -> Result<AgendaSettingsDto, IpcError> {
    state.get_agenda_settings()
}

#[tauri::command(rename_all = "snake_case")]
pub fn update_agenda_settings(
    state: State<'_, DesktopService>,
    req: UpdateAgendaSettingsReq,
) -> Result<AgendaSettingsDto, IpcError> {
    state.update_agenda_settings(req)
}

#[tauri::command(rename_all = "snake_case")]
pub fn sync_agenda_notifications(
    state: State<'_, DesktopService>,
    as_of: Option<String>,
) -> Result<NotificationSyncDto, IpcError> {
    state.sync_agenda_notifications(as_of)
}
