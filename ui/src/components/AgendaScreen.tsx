import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { buildAgendaNotificationLabels } from "@/i18n/fieldLabels";
import { defaultCurrencyScale, formatInteger } from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import { normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type {
  AgendaItemDto,
  AgendaKind,
  AgendaSettingsDto,
  AgendaViewDto,
  NotificationSyncDto,
  PersonDto,
} from "@/ipc/types";

const AGENDA_KINDS: readonly {
  readonly kind: AgendaKind;
  readonly labelKey: StaticMessageId;
}[] = [
  { kind: "document_expiration", labelKey: "ag-kind-document-expiration" },
  { kind: "policy_renewal", labelKey: "ag-kind-policy-renewal" },
  { kind: "warranty_date", labelKey: "ag-kind-warranty-date" },
  { kind: "warranty_mileage", labelKey: "ag-kind-warranty-mileage" },
  { kind: "promo_rate_end", labelKey: "ag-kind-promo-rate-end" },
  { kind: "signup_bonus_deadline", labelKey: "ag-kind-signup-bonus-deadline" },
  { kind: "annual_fee_due", labelKey: "ag-kind-annual-fee-due" },
  { kind: "tax_installment_due", labelKey: "ag-kind-tax-installment-due" },
  { kind: "rate_lock_end", labelKey: "ag-kind-rate-lock-end" },
  { kind: "manual_premium_due", labelKey: "ag-kind-manual-premium-due" },
  { kind: "contribution_room_90", labelKey: "ag-kind-contribution-room-90" },
  { kind: "contribution_room_100", labelKey: "ag-kind-contribution-room-100" },
];

const SPEC_DEFAULT_SETTINGS = {
  document_expiry_days: "180",
  policy_renewal_days: "45",
  warranty_days: "60",
  warranty_miles: "1000",
  promo_rate_days: "45",
  signup_bonus_days: "45",
  annual_fee_days: "45",
  tax_installment_days: "21",
  rate_lock_days: "60",
  manual_premium_days: "21",
  notifications_enabled: true,
};

interface SettingsDraft {
  document_expiry_days: string;
  policy_renewal_days: string;
  warranty_days: string;
  warranty_miles: string;
  promo_rate_days: string;
  signup_bonus_days: string;
  annual_fee_days: string;
  tax_installment_days: string;
  rate_lock_days: string;
  manual_premium_days: string;
  notifications_enabled: boolean;
}

function settingsToDraft(s: AgendaSettingsDto): SettingsDraft {
  return {
    document_expiry_days: String(s.document_expiry_days),
    policy_renewal_days: String(s.policy_renewal_days),
    warranty_days: String(s.warranty_days),
    warranty_miles: String(s.warranty_miles),
    promo_rate_days: String(s.promo_rate_days),
    signup_bonus_days: String(s.signup_bonus_days),
    annual_fee_days: String(s.annual_fee_days),
    tax_installment_days: String(s.tax_installment_days),
    rate_lock_days: String(s.rate_lock_days),
    manual_premium_days: String(s.manual_premium_days),
    notifications_enabled: s.notifications_enabled,
  };
}

function parseNonNegativeInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < 0) {
    return null;
  }
  return value;
}

function formatPercentBps(bps: number): string {
  const negative = bps < 0;
  const abs = Math.abs(bps);
  const whole = Math.floor(abs / 100);
  const rem = abs % 100;
  const sign = negative ? "-" : "";
  if (rem === 0) {
    return `${sign}${whole}`;
  }
  const frac = String(rem).padStart(2, "0").replace(/0+$/, "");
  return `${sign}${whole}.${frac}`;
}

export interface AgendaScreenProps {
  client: CaiShenClient;
  view: AgendaViewDto;
  people: PersonDto[];
  lastNotificationSync: NotificationSyncDto | null;
  onNotificationSynced: (sync: NotificationSyncDto) => void;
  reportingCurrency: string;
  reportingScale: number;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
}

export function AgendaScreen({
  client,
  view,
  people,
  lastNotificationSync,
  onNotificationSynced,
  reportingCurrency,
  reportingScale,
  onDataUpdated,
  onLockedError,
}: AgendaScreenProps) {
  const { locale, t, formatDate, formatMoney, formatError } = useI18n();
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const peopleById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  const [tab, setTab] = useState<"list" | "settings">("list");
  const [filterPersonId, setFilterPersonId] = useState<number | null>(null);
  const [filterKind, setFilterKind] = useState<string>("all");
  const [banner, setBanner] = useState<{
    kind: "success" | "warning" | "error";
    text: string;
  } | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [draft, setDraft] = useState<SettingsDraft>(() => settingsToDraft(view.settings));
  const prevSettingsRef = useRef(view.settings);

  useEffect(() => {
    if (prevSettingsRef.current === view.settings) {
      return;
    }
    prevSettingsRef.current = view.settings;
    setDraft(settingsToDraft(view.settings));
  }, [view.settings]);

  const handleError = (err: unknown) => {
    const ipcErr = normalizeIpcError(err);
    if (ipcErr.code === "locked") {
      onLockedError();
      return;
    }
    setBanner({ kind: "error", text: formatError(ipcErr.code) });
  };

  const localizeKind = (kind: string): string => {
    const found = AGENDA_KINDS.find((k) => k.kind === kind);
    return found ? t(found.labelKey) : kind;
  };

  const visibleItems = useMemo(() => {
    return view.items.filter((item) => {
      if (filterPersonId !== null) {
        const matchesPerson =
          item.person_id === filterPersonId || item.owner_ids.includes(filterPersonId);
        if (!matchesPerson) {
          return false;
        }
      }
      if (filterKind !== "all" && item.kind !== filterKind) {
        return false;
      }
      return true;
    });
  }, [view.items, filterPersonId, filterKind]);

  const overdueCount = useMemo(
    () => visibleItems.filter((item) => item.overdue).length,
    [visibleItems],
  );

  const handleSyncNotifications = async () => {
    setSyncBusy(true);
    setBanner(null);
    try {
      const result = await client.syncAgendaNotifications(
        null,
        buildAgendaNotificationLabels(t),
      );
      onNotificationSynced(result);
      if (!result.notifications_enabled) {
        setBanner({
          kind: "warning",
          text: t("ag-notif-sync-disabled", { evaluated: result.evaluated_count }),
        });
      } else if (result.dispatched_count > 0) {
        setBanner({
          kind: "success",
          text: t("ag-notif-sync-result", {
            dispatched: result.dispatched_count,
            evaluated: result.evaluated_count,
          }),
        });
      } else {
        setBanner({
          kind: "success",
          text: t("ag-notif-sync-up-to-date", { evaluated: result.evaluated_count }),
        });
      }
    } catch (err) {
      handleError(err);
    } finally {
      setSyncBusy(false);
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    const documentExpiryDays = parseNonNegativeInt(draft.document_expiry_days);
    const policyRenewalDays = parseNonNegativeInt(draft.policy_renewal_days);
    const warrantyDays = parseNonNegativeInt(draft.warranty_days);
    const warrantyMiles = parseNonNegativeInt(draft.warranty_miles);
    const promoRateDays = parseNonNegativeInt(draft.promo_rate_days);
    const signupBonusDays = parseNonNegativeInt(draft.signup_bonus_days);
    const annualFeeDays = parseNonNegativeInt(draft.annual_fee_days);
    const taxInstallmentDays = parseNonNegativeInt(draft.tax_installment_days);
    const rateLockDays = parseNonNegativeInt(draft.rate_lock_days);
    const manualPremiumDays = parseNonNegativeInt(draft.manual_premium_days);

    if (
      documentExpiryDays === null ||
      policyRenewalDays === null ||
      warrantyDays === null ||
      warrantyMiles === null ||
      promoRateDays === null ||
      signupBonusDays === null ||
      annualFeeDays === null ||
      taxInstallmentDays === null ||
      rateLockDays === null ||
      manualPremiumDays === null
    ) {
      setBanner({ kind: "error", text: t("ag-settings-invalid-number") });
      return;
    }

    setSettingsBusy(true);
    setBanner(null);
    try {
      await client.updateAgendaSettings({
        expected_version: view.settings.version,
        document_expiry_days: documentExpiryDays,
        policy_renewal_days: policyRenewalDays,
        warranty_days: warrantyDays,
        warranty_miles: warrantyMiles,
        promo_rate_days: promoRateDays,
        signup_bonus_days: signupBonusDays,
        annual_fee_days: annualFeeDays,
        tax_installment_days: taxInstallmentDays,
        rate_lock_days: rateLockDays,
        manual_premium_days: manualPremiumDays,
        notifications_enabled: draft.notifications_enabled,
      });
      await onDataUpdated();
      setBanner({ kind: "success", text: t("ag-settings-saved") });
    } catch (err) {
      handleError(err);
    } finally {
      setSettingsBusy(false);
    }
  };

  const renderOwnerAccent = (item: AgendaItemDto): string => {
    if (item.owner_ids.length > 1) {
      return "var(--color-joint-accent)";
    }
    const pid = item.person_id ?? item.owner_ids[0];
    if (pid != null) {
      return peopleById.get(pid)?.color ?? "var(--color-joint-accent)";
    }
    return "var(--color-border-strong)";
  };

  const renderOwnerCell = (item: AgendaItemDto) => {
    if (item.owner_ids.length > 1) {
      const names = item.owner_ids
        .map((id) => peopleById.get(id)?.preferred_name)
        .filter((n): n is string => Boolean(n));
      return (
        <span className="inline-meta">
          <span className="badge badge--joint">{t("badge-joint")}</span>
          <span>{names.join(", ") || item.person_name || t("ag-owner-household")}</span>
        </span>
      );
    }
    const pid = item.person_id ?? item.owner_ids[0];
    if (pid != null) {
      const person = peopleById.get(pid);
      const label = item.person_name || person?.preferred_name || t("ag-owner-household");
      return (
        <span className="inline-meta">
          <span
            className="owner-dot"
            style={{ backgroundColor: person?.color ?? "var(--color-joint-accent)" }}
            aria-hidden="true"
          />
          <span>{label}</span>
        </span>
      );
    }
    return <span>{t("ag-owner-household")}</span>;
  };

  const renderTimingAndAmount = (item: AgendaItemDto) => {
    const parts: string[] = [];

    if (item.due_on) {
      parts.push(t("ag-due-date", { date: formatDate(item.due_on) }));
    }
    if (item.days_remaining != null) {
      if (item.days_remaining < 0) {
        parts.push(t("ag-days-overdue", { days: Math.abs(item.days_remaining) }));
      } else if (item.days_remaining === 0) {
        parts.push(t("ag-days-today"));
      } else {
        parts.push(t("ag-days-remaining", { days: item.days_remaining }));
      }
    }
    if (item.kind === "warranty_mileage" && item.remaining_miles != null) {
      if (item.remaining_miles <= 0) {
        parts.push(
          t("ag-miles-exceeded", { miles: formatInteger(locale, item.remaining_miles) }),
        );
      } else {
        parts.push(
          t("ag-miles-remaining", { miles: formatInteger(locale, item.remaining_miles) }),
        );
      }
      if (item.current_odometer_miles != null && item.mileage_cap != null) {
        parts.push(
          t("ag-miles-detail", {
            odometer: formatInteger(locale, item.current_odometer_miles),
            cap: formatInteger(locale, item.mileage_cap),
          }),
        );
      }
    }
    if (item.percent_used_bps != null) {
      parts.push(t("ag-percent-used", { percent: formatPercentBps(item.percent_used_bps) }));
    }
    if (item.amount_minor != null) {
      const currency = item.currency || reportingCurrency;
      const scale =
        currency === reportingCurrency ? reportingScale : defaultCurrencyScale(currency);
      const formattedAmount = formatMoney(item.amount_minor, currency, scale);
      if (item.kind === "contribution_room_90" || item.kind === "contribution_room_100") {
        parts.push(t("ag-amount-remaining-room", { amount: formattedAmount }));
      } else if (item.kind === "signup_bonus_deadline") {
        parts.push(t("ag-amount-spend-required", { amount: formattedAmount }));
      } else {
        parts.push(t("ag-amount-due", { amount: formattedAmount }));
      }
    }

    return parts;
  };

  return (
    <section className="screen-shell" data-testid="agenda-screen">
      <div className="screen-header">
        <div>
          <h2 className="screen-title">{t("ag-title")}</h2>
          <p className="screen-subtitle">{t("ag-subtitle")}</p>
        </div>
        <div className="tab-row" role="tablist" aria-label={t("ag-title")}>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={tab === "list"}
            onClick={() => setTab("list")}
          >
            {t("ag-tab-list")} ({visibleItems.length})
          </button>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={tab === "settings"}
            onClick={() => setTab("settings")}
          >
            {t("ag-tab-settings")}
          </button>
        </div>
      </div>

      {/* Explicit policy note: stale balances stay in Needs Review; loyalty expirations & prose notes excluded */}
      <div className="banner banner--info" data-testid="ag-exclusion-note">
        <span>{t("ag-exclusion-note")}</span>
      </div>

      {/* Summary & OS Notification Mirror Bar */}
      <div className="panel toolbar-row" data-testid="ag-summary-bar">
        <div className="inline-meta">
          {view.as_of && (
            <span className="badge badge--fresh" data-testid="ag-as-of">
              {t("ag-as-of", { date: formatDate(view.as_of) })}
            </span>
          )}
          <span className="badge" data-testid="ag-summary-total">
            {t("ag-summary-total", { count: visibleItems.length })}
          </span>
          {overdueCount > 0 && (
            <span className="badge badge--stale" data-testid="ag-summary-overdue">
              <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                <path d="M6 1L11 10H1L6 1Z" fill="currentColor" />
              </svg>
              <span>{t("ag-summary-overdue", { count: overdueCount })}</span>
            </span>
          )}
          <span
            className={`badge ${view.settings.notifications_enabled ? "badge--fresh" : "badge--unknown"}`}
            data-testid="ag-notif-status"
          >
            {view.settings.notifications_enabled
              ? t("ag-notif-status-on")
              : t("ag-notif-status-off")}
          </span>
        </div>

        <div className="inline-meta">
          {lastNotificationSync && (
            <span className="muted-text" data-testid="ag-notif-sync-summary">
              {!lastNotificationSync.notifications_enabled
                ? t("ag-notif-sync-disabled", {
                    evaluated: lastNotificationSync.evaluated_count,
                  })
                : lastNotificationSync.dispatched_count > 0
                  ? t("ag-notif-sync-result", {
                      dispatched: lastNotificationSync.dispatched_count,
                      evaluated: lastNotificationSync.evaluated_count,
                    })
                  : t("ag-notif-sync-up-to-date", {
                      evaluated: lastNotificationSync.evaluated_count,
                    })}
            </span>
          )}
          <button
            type="button"
            className="btn-sm"
            disabled={syncBusy}
            data-testid="ag-sync-notifications-btn"
            onClick={() => void handleSyncNotifications()}
          >
            {t("ag-notif-sync-action")}
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`banner banner--${banner.kind}`}
          role={banner.kind === "error" ? "alert" : "status"}
          data-testid="ag-banner"
        >
          <span>{banner.text}</span>
          <button
            type="button"
            className="btn-sm btn-subtle"
            onClick={() => setBanner(null)}
          >
            {t("settings-close")}
          </button>
        </div>
      )}

      {tab === "list" ? (
        <>
          {/* Filters: Person chips + Category selector */}
          <div className="toolbar-row">
            <div
              className="chip-group"
              role="group"
              aria-label={t("ag-filter-person-all")}
              data-testid="ag-person-chips"
            >
              <button
                type="button"
                className={`chip ${filterPersonId === null ? "chip--active" : ""}`}
                onClick={() => setFilterPersonId(null)}
              >
                {t("ag-filter-person-all")}
              </button>
              {activePeople.map((person) => (
                <button
                  key={person.id}
                  type="button"
                  className={`chip ${filterPersonId === person.id ? "chip--active" : ""}`}
                  onClick={() => setFilterPersonId(person.id)}
                >
                  <span
                    className="owner-dot"
                    style={{ backgroundColor: person.color }}
                    aria-hidden="true"
                  />
                  <span>{person.preferred_name}</span>
                </button>
              ))}
            </div>

            <label className="inline-meta">
              <span>{t("ag-filter-kind-label")}</span>
              <select
                aria-label={t("ag-filter-kind-label")}
                data-testid="ag-kind-filter"
                value={filterKind}
                onChange={(e) => setFilterKind(e.target.value)}
              >
                <option value="all">{t("ag-filter-kind-all")}</option>
                {AGENDA_KINDS.map((k) => (
                  <option key={k.kind} value={k.kind}>
                    {t(k.labelKey)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Read-only Derived Agenda List */}
          <div className="panel" data-testid="ag-list">
            {visibleItems.length === 0 ? (
              <p className="muted-text" data-testid="ag-empty">
                {t("ag-empty")}
              </p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <tbody>
                    {visibleItems.map((item) => {
                      const details = renderTimingAndAmount(item);
                      const rowStyle = {
                        "--owner-accent": renderOwnerAccent(item),
                      } as CSSProperties;
                      return (
                        <tr
                          key={item.item_key}
                          className="row-owner-bar"
                          style={rowStyle}
                          data-testid={`ag-item-${item.item_key}`}
                        >
                          <td>
                            <div className="inline-meta">
                              <span
                                className={`badge ${item.overdue ? "badge--stale" : "badge--aging"}`}
                                data-testid={`ag-status-${item.item_key}`}
                              >
                                {item.overdue ? (
                                  <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
                                    <path d="M6 1L11 10H1L6 1Z" fill="currentColor" />
                                  </svg>
                                ) : (
                                  <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
                                    <circle cx="6" cy="6" r="4.5" fill="currentColor" />
                                  </svg>
                                )}
                                <span>
                                  {item.overdue
                                    ? t("ag-status-overdue")
                                    : t("ag-status-upcoming")}
                                </span>
                              </span>
                              <span className="badge" data-testid={`ag-kind-${item.item_key}`}>
                                {localizeKind(item.kind)}
                              </span>
                            </div>
                          </td>
                          <td>
                            <strong>{item.title}</strong>
                            {item.subtitle && (
                              <div className="muted-text">{item.subtitle}</div>
                            )}
                          </td>
                          <td>{renderOwnerCell(item)}</td>
                          <td>
                            <div className="stack-xs">
                              {details.map((line, idx) => (
                                <span key={idx} className={idx === 0 ? "mono" : "muted-text"}>
                                  {line}
                                </span>
                              ))}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : (
        /* Lead times & OS notifications settings panel */
        <form
          className="panel"
          data-testid="ag-settings-form"
          onSubmit={(e) => void handleSaveSettings(e)}
        >
          <div className="screen-header">
            <div>
              <h3>{t("ag-settings-title")}</h3>
              <p className="muted-text">{t("ag-settings-subtitle")}</p>
            </div>
            <button
              type="button"
              className="btn-sm btn-subtle"
              data-testid="ag-settings-reset-btn"
              onClick={() => setDraft({ ...SPEC_DEFAULT_SETTINGS })}
            >
              {t("ag-settings-reset-defaults")}
            </button>
          </div>

          <div className="form-grid">
            <label className="field">
              <span>{t("ag-setting-document-expiry-days")}</span>
              <input
                type="number"
                min={0}
                step={1}
                value={draft.document_expiry_days}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, document_expiry_days: e.target.value }))
                }
              />
            </label>

            <label className="field">
              <span>{t("ag-setting-policy-renewal-days")}</span>
              <input
                type="number"
                min={0}
                step={1}
                value={draft.policy_renewal_days}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, policy_renewal_days: e.target.value }))
                }
              />
            </label>

            <label className="field">
              <span>{t("ag-setting-warranty-days")}</span>
              <input
                type="number"
                min={0}
                step={1}
                value={draft.warranty_days}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, warranty_days: e.target.value }))
                }
              />
            </label>

            <label className="field">
              <span>{t("ag-setting-warranty-miles")}</span>
              <input
                type="number"
                min={0}
                step={1}
                value={draft.warranty_miles}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, warranty_miles: e.target.value }))
                }
              />
            </label>

            <label className="field">
              <span>{t("ag-setting-promo-rate-days")}</span>
              <input
                type="number"
                min={0}
                step={1}
                value={draft.promo_rate_days}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, promo_rate_days: e.target.value }))
                }
              />
            </label>

            <label className="field">
              <span>{t("ag-setting-signup-bonus-days")}</span>
              <input
                type="number"
                min={0}
                step={1}
                value={draft.signup_bonus_days}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, signup_bonus_days: e.target.value }))
                }
              />
            </label>

            <label className="field">
              <span>{t("ag-setting-annual-fee-days")}</span>
              <input
                type="number"
                min={0}
                step={1}
                value={draft.annual_fee_days}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, annual_fee_days: e.target.value }))
                }
              />
            </label>

            <label className="field">
              <span>{t("ag-setting-tax-installment-days")}</span>
              <input
                type="number"
                min={0}
                step={1}
                value={draft.tax_installment_days}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, tax_installment_days: e.target.value }))
                }
              />
            </label>

            <label className="field">
              <span>{t("ag-setting-rate-lock-days")}</span>
              <input
                type="number"
                min={0}
                step={1}
                value={draft.rate_lock_days}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, rate_lock_days: e.target.value }))
                }
              />
            </label>

            <label className="field">
              <span>{t("ag-setting-manual-premium-days")}</span>
              <input
                type="number"
                min={0}
                step={1}
                value={draft.manual_premium_days}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, manual_premium_days: e.target.value }))
                }
              />
            </label>
          </div>

          <div className="field">
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={draft.notifications_enabled}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    notifications_enabled: e.target.checked,
                  }))
                }
              />
              <span>{t("ag-setting-notifications-enabled")}</span>
            </label>
            <p className="muted-text">{t("ag-setting-notifications-help")}</p>
          </div>

          <div className="form-actions">
            <button type="submit" className="btn-primary" disabled={settingsBusy}>
              {t("dialog-save")}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
