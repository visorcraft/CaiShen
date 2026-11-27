use std::collections::HashMap;
use std::sync::Mutex;

use caishen_core::{AgendaItem, AgendaKind, AgendaSettings, AgendaView, UpdateAgendaSettings};
use caishen_remote::gateway;
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::commands::{
    map_book_error, parse_optional_date, run_blocking, DesktopService, IpcError,
};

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

/// Formats an agenda notification title and body, preferring UI-supplied localized `labels`
/// (either per-item `item_title:<item_key>` / `item_body:<item_key>` or kind + suffix labels)
/// before falling back to neutral defaults.
pub(crate) fn format_notification_text(
    item: &AgendaItem,
    labels: Option<&HashMap<String, String>>,
) -> (String, String) {
    if let Some(map) = labels {
        let title_key = format!("item_title:{}", item.item_key);
        let body_key = format!("item_body:{}", item.item_key);
        if let (Some(t), Some(b)) = (map.get(&title_key), map.get(&body_key)) {
            return (t.clone(), b.clone());
        }
    }
    let default_label = match item.kind {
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
    let label = labels
        .and_then(|m| m.get(item.kind.as_str()).map(String::as_str))
        .unwrap_or(default_label);
    let due_prefix = labels
        .and_then(|m| m.get("due_prefix").map(String::as_str))
        .unwrap_or("Due");
    let miles_suffix = labels
        .and_then(|m| m.get("miles_remaining").map(String::as_str))
        .unwrap_or("mi remaining");
    let percent_suffix = labels
        .and_then(|m| m.get("percent_used").map(String::as_str))
        .unwrap_or("% used");

    let title = format!("{label}: {}", item.title);
    let mut parts = Vec::new();
    if let Some(sub) = item.subtitle.as_deref() {
        parts.push(sub.to_string());
    }
    if let Some(due) = item.due_on {
        parts.push(format!("{due_prefix} {due}"));
    }
    if let Some(miles) = item.remaining_miles {
        if item.kind == AgendaKind::WarrantyMileage {
            parts.push(format!("{miles} {miles_suffix}"));
        }
    }
    if let Some(bps) = item.percent_used_bps {
        parts.push(format!("{}{percent_suffix}", bps / 100));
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
        if let Some(res) = self.try_hosted(
            "get_agenda",
            serde_json::json!({ "as_of": &as_of, "person_id": &person_id }),
        ) {
            return res;
        }
        let parsed_as_of = parse_optional_date(as_of.as_deref())?;
        let guard = self.state().read().expect("desktop state lock poisoned");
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
        let guard = self.state().read().expect("desktop state lock poisoned");
        let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
        let settings = book.agenda_settings().map_err(map_book_error)?;
        Ok(AgendaSettingsDto::from(settings))
    }

    pub fn update_agenda_settings(
        &self,
        req: UpdateAgendaSettingsReq,
    ) -> Result<AgendaSettingsDto, IpcError> {
        if let Some(res) = self.try_hosted::<AgendaSettingsDto>(
            "update_agenda_settings",
            serde_json::json!({ "req": &req }),
        ) {
            if res.is_ok() {
                self.clear_dispatched_agenda_keys();
            }
            return res;
        }
        let saved = {
            let mut guard = self.state().write().expect("desktop state lock poisoned");
            let book = guard.book.as_mut().ok_or_else(|| IpcError::new("locked"))?;
            book.update_agenda_settings(UpdateAgendaSettings {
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
            .map_err(map_book_error)?
        };
        self.clear_dispatched_agenda_keys();
        Ok(AgendaSettingsDto::from(saved))
    }

    /// Mirrors current derived agenda items to OS notifications when `notifications_enabled` is on.
    ///
    /// Works identically in both embedded and hosted modes, deduplicates by `item_key` for the
    /// current unlock session, releases `DesktopService.state` BEFORE calling OS D-Bus
    /// notifications, and NEVER notifies on staleness.
    pub fn sync_agenda_notifications(
        &self,
        as_of: Option<String>,
    ) -> Result<NotificationSyncDto, IpcError> {
        self.sync_agenda_notifications_with_labels(as_of, None)
    }

    pub fn sync_agenda_notifications_with_labels(
        &self,
        as_of: Option<String>,
        labels: Option<HashMap<String, String>>,
    ) -> Result<NotificationSyncDto, IpcError> {
        // Hosted mode: snapshot client outside lock, fetch `AgendaView` from host, verify
        // session_gen under short read lock, then release ALL locks before calling `notifier.send`.
        if let Some((client, started_gen)) = self.snapshot_hosted_client()? {
            let view = match gateway::fetch_agenda_view(&client, as_of.as_deref()) {
                Ok(v) => v,
                Err(err) => {
                    self.handle_hosted_error(started_gen, &err);
                    return Err(IpcError {
                        code: err.code,
                        details: err.details,
                    });
                }
            };
            {
                let guard = self.state().read().expect("desktop state lock poisoned");
                if guard.session_gen != started_gen {
                    return Err(IpcError::new("locked"));
                }
            }
            return Ok(self.dispatch_agenda_view(&view, started_gen, labels.as_ref()));
        }

        let parsed_as_of = parse_optional_date(as_of.as_deref())?;
        // Read agenda view under shared read lock, then DROP state lock BEFORE D-Bus dispatch!
        let (view, started_gen) = {
            let guard = self.state().read().expect("desktop state lock poisoned");
            let started_gen = guard.session_gen;
            let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
            let today = match parsed_as_of {
                Some(d) => d,
                None => book.today().map_err(map_book_error)?,
            };
            let view = book.agenda_view(today).map_err(map_book_error)?;
            (view, started_gen)
        };
        Ok(self.dispatch_agenda_view(&view, started_gen, labels.as_ref()))
    }

    fn dispatch_agenda_view(
        &self,
        view: &AgendaView,
        started_gen: u64,
        labels: Option<&HashMap<String, String>>,
    ) -> NotificationSyncDto {
        let evaluated_count = view.items.len();
        if !view.settings.notifications_enabled {
            return NotificationSyncDto {
                notifications_enabled: false,
                evaluated_count,
                dispatched_count: 0,
                dispatched_keys: Vec::new(),
            };
        }

        let mut dispatched_keys = Vec::new();
        for item in &view.items {
            let still_same_session = self
                .state()
                .read()
                .expect("desktop state lock poisoned")
                .session_gen
                == started_gen;
            if !still_same_session {
                break;
            }
            let claimed_epoch = {
                let mut keys = self
                    .dispatched_agenda_keys()
                    .lock()
                    .expect("desktop agenda keys lock poisoned");
                if !keys.1.insert(item.item_key.clone()) {
                    continue;
                }
                keys.0
            };
            let (title, body) = format_notification_text(item, labels);
            // Best-effort OS delivery with ZERO locks held so D-Bus never stalls reads/writes/lock.
            match self.notifier().send(&item.item_key, &title, &body) {
                Ok(()) => {
                    let still_same_session = self
                        .state()
                        .read()
                        .expect("desktop state lock poisoned")
                        .session_gen
                        == started_gen;
                    if still_same_session {
                        dispatched_keys.push(item.item_key.clone());
                    } else {
                        let mut keys = self
                            .dispatched_agenda_keys()
                            .lock()
                            .expect("desktop agenda keys lock poisoned");
                        if keys.0 == claimed_epoch {
                            keys.1.remove(&item.item_key);
                        }
                        break;
                    }
                }
                Err(_) => {
                    let mut keys = self
                        .dispatched_agenda_keys()
                        .lock()
                        .expect("desktop agenda keys lock poisoned");
                    if keys.0 == claimed_epoch {
                        keys.1.remove(&item.item_key);
                    }
                }
            }
        }

        NotificationSyncDto {
            notifications_enabled: true,
            evaluated_count,
            dispatched_count: dispatched_keys.len(),
            dispatched_keys,
        }
    }
}

#[tauri::command(rename_all = "snake_case")]
pub async fn get_agenda(
    state: State<'_, DesktopService>,
    as_of: Option<String>,
    person_id: Option<i64>,
) -> Result<AgendaViewDto, IpcError> {
    run_blocking(state, move |svc| svc.get_agenda(as_of, person_id)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn get_agenda_settings(
    state: State<'_, DesktopService>,
) -> Result<AgendaSettingsDto, IpcError> {
    run_blocking(state, |svc| svc.get_agenda_settings()).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn update_agenda_settings(
    state: State<'_, DesktopService>,
    req: UpdateAgendaSettingsReq,
) -> Result<AgendaSettingsDto, IpcError> {
    run_blocking(state, move |svc| svc.update_agenda_settings(req)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sync_agenda_notifications(
    state: State<'_, DesktopService>,
    as_of: Option<String>,
    labels: Option<HashMap<String, String>>,
) -> Result<NotificationSyncDto, IpcError> {
    run_blocking(state, move |svc| {
        svc.sync_agenda_notifications_with_labels(as_of, labels)
    })
    .await
}
