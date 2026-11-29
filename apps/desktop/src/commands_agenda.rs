use std::collections::HashMap;
use std::sync::Mutex;

use caishen_core::{AgendaItem, AgendaSettings, AgendaView, UpdateAgendaSettings};
use caishen_remote::gateway::{self, AgendaNotificationSync};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::State;

use crate::commands::{
    desktop_commands, map_book_error, parse_optional_date, run_blocking, DesktopService, IpcError,
};

/// OS notification dispatch abstraction for mirroring derived agenda items (`SPEC.md` section 18).
///
/// Stale balances are never passed to this dispatcher.
pub trait NotificationDispatcher: Send + Sync {
    fn send(&self, item_key: &str, title: &str, body: &str) -> Result<(), String>;
}

/// Native desktop OS notification backend powered by `notify-rust`.
pub struct OsNotificationDispatcher;

/// Builds one CaiShen OS notification for an individual reminder or a coalesced summary.
///
/// Linux also sets the application icon and desktop-entry hint. Urgency and
/// replacement ids stay unset.
fn build_desktop_notification(title: &str, body: &str) -> notify_rust::Notification {
    let mut notification = notify_rust::Notification::new();
    notification.appname("CaiShen").summary(title).body(body);
    #[cfg(target_os = "linux")]
    notification
        .icon("org.visorcraft.caishen")
        .hint(notify_rust::Hint::DesktopEntry(
            "org.visorcraft.caishen".to_string(),
        ));
    notification
}

impl NotificationDispatcher for OsNotificationDispatcher {
    fn send(&self, _item_key: &str, title: &str, body: &str) -> Result<(), String> {
        build_desktop_notification(title, body)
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

impl DesktopService {
    pub fn get_agenda(
        &self,
        as_of: Option<String>,
        person_id: Option<i64>,
    ) -> Result<AgendaViewDto, IpcError> {
        if let Some(res) = self.try_hosted_with("get_agenda", || {
            json!({ "as_of": &as_of, "person_id": &person_id })
        }) {
            return res;
        }
        let parsed_as_of = parse_optional_date(as_of.as_deref())?;
        let mut view = self.with_book_read(|book| {
            let today = match parsed_as_of {
                Some(d) => d,
                None => book.today()?,
            };
            book.agenda_view(today)
        })?;
        if let Some(pid) = person_id {
            view.items
                .retain(|item| item.person_id == Some(pid) || item.owner_ids.contains(&pid));
        }
        Ok(AgendaViewDto::from(view))
    }

    pub fn get_agenda_settings(&self) -> Result<AgendaSettingsDto, IpcError> {
        if let Some(res) = self.try_hosted_null("get_agenda_settings") {
            return res;
        }
        let settings = self.with_book_read(|book| book.agenda_settings())?;
        Ok(AgendaSettingsDto::from(settings))
    }

    pub fn update_agenda_settings(
        &self,
        req: UpdateAgendaSettingsReq,
    ) -> Result<AgendaSettingsDto, IpcError> {
        if let Some(res) = self.try_hosted_with::<AgendaSettingsDto, _>(
            "update_agenda_settings",
            || json!({ "req": &req }),
        ) {
            return res;
        }
        let saved = self.with_book_write(|book| {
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
        })?;
        Ok(AgendaSettingsDto::from(saved))
    }

    /// Mirrors current derived agenda items to OS notifications when `notifications_enabled` is on.
    ///
    /// Works identically in both embedded and hosted modes, persists salted SHA-256 notification
    /// fingerprints across locks/restarts, coalesces bursts of >3 new items into one summary
    /// notification, releases `DesktopService.state` BEFORE calling OS D-Bus notifications, and
    /// NEVER notifies on staleness.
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
            let book_scope = format!("hosted:{}", client.url());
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
            return Ok(self.dispatch_agenda_view(&view, &book_scope, started_gen, labels.as_ref()));
        }

        let parsed_as_of = parse_optional_date(as_of.as_deref())?;
        // Read agenda view under shared read lock, then DROP state lock BEFORE D-Bus dispatch!
        let (view, book_path, started_gen) = {
            let guard = self.state().read().expect("desktop state lock poisoned");
            let started_gen = guard.session_gen;
            let book = guard.book.as_ref().ok_or_else(|| IpcError::new("locked"))?;
            let today = match parsed_as_of {
                Some(d) => d,
                None => book.today().map_err(map_book_error)?,
            };
            let view = book.agenda_view(today).map_err(map_book_error)?;
            let book_path = guard.book_path.clone();
            (view, book_path, started_gen)
        };
        let book_scope = embedded_book_scope(book_path.as_deref());
        Ok(self.dispatch_agenda_view(&view, &book_scope, started_gen, labels.as_ref()))
    }

    fn dispatch_agenda_view(
        &self,
        view: &AgendaView,
        book_scope: &str,
        started_gen: u64,
        labels: Option<&HashMap<String, String>>,
    ) -> NotificationSyncDto {
        let AgendaNotificationSync {
            notifications_enabled,
            evaluated_count,
            dispatched_count,
            dispatched_keys,
        } = gateway::dispatch_agenda_notifications(
            view,
            book_scope,
            self.agenda_notifications(),
            labels,
            || {
                self.state()
                    .read()
                    .expect("desktop state lock poisoned")
                    .session_gen
                    == started_gen
            },
            |key, title, body| self.notifier().send(key, title, body),
        );
        NotificationSyncDto {
            notifications_enabled,
            evaluated_count,
            dispatched_count,
            dispatched_keys,
        }
    }
}

fn embedded_book_scope(book_path: Option<&std::path::Path>) -> String {
    match book_path {
        Some(path) => {
            let resolved = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
            format!("local:{}", resolved.to_string_lossy())
        }
        None => "local:".to_string(),
    }
}

desktop_commands! {
    get_agenda(as_of: Option<String>, person_id: Option<i64>) -> AgendaViewDto;
    get_agenda_settings() -> AgendaSettingsDto;
    update_agenda_settings(req: UpdateAgendaSettingsReq) -> AgendaSettingsDto;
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

#[cfg(test)]
mod tests {
    use super::build_desktop_notification;

    #[cfg(target_os = "linux")]
    fn assert_linux_desktop_entry(notification: &notify_rust::Notification) {
        assert_eq!(notification.icon, "org.visorcraft.caishen");
        assert!(notification
            .hints
            .contains(&notify_rust::Hint::DesktopEntry(
                "org.visorcraft.caishen".to_string(),
            )));
    }

    #[cfg(not(target_os = "linux"))]
    fn assert_linux_desktop_entry(_notification: &notify_rust::Notification) {}

    #[test]
    fn individual_reminder_notification_carries_caishen_identity() {
        let notification = build_desktop_notification("qa-verify-warranty", "Due 2026-12-01");
        assert_eq!(notification.appname, "CaiShen");
        assert_eq!(notification.summary, "qa-verify-warranty");
        assert_eq!(notification.body, "Due 2026-12-01");
        assert_linux_desktop_entry(&notification);
    }

    #[test]
    fn coalesced_summary_notification_carries_caishen_identity() {
        let title = "CaiShen reminders (5)";
        let body = "qa-verify-a · qa-verify-b · qa-verify-c · +2 more";
        let notification = build_desktop_notification(title, body);
        assert_eq!(notification.appname, "CaiShen");
        assert_eq!(notification.summary, title);
        assert_eq!(notification.body, body);
        assert_linux_desktop_entry(&notification);
    }
}
