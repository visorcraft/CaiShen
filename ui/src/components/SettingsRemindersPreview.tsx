// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { DEFAULT_AGENDA_SETTINGS } from "@/hooks/appDefaults";
import { useI18n } from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";

export const MIN_HORIZON_SCALE_DAYS = 30;
export const MAX_PREVIEW_LEAD_DAYS = 3650;

export type ReminderHorizonCategoryId =
  | "document_expiry_days"
  | "policy_renewal_days"
  | "warranty_days"
  | "promo_rate_days"
  | "signup_bonus_days"
  | "annual_fee_days"
  | "tax_installment_days"
  | "rate_lock_days"
  | "manual_premium_days";

export interface RemindersHorizonInput {
  document_expiry_days?: number | string | null;
  policy_renewal_days?: number | string | null;
  warranty_days?: number | string | null;
  warranty_miles?: number | string | null;
  promo_rate_days?: number | string | null;
  signup_bonus_days?: number | string | null;
  annual_fee_days?: number | string | null;
  tax_installment_days?: number | string | null;
  rate_lock_days?: number | string | null;
  manual_premium_days?: number | string | null;
  notifications_enabled?: boolean;
}

export interface ReminderHorizonRow {
  id: ReminderHorizonCategoryId;
  labelKey: StaticMessageId;
  days: number | null;
  defaultDays: number;
  barPct: number;
  valid: boolean;
  clamped: boolean;
  sampleDueDate: string | null;
}

export interface RemindersHorizonPreview {
  rows: ReminderHorizonRow[];
  scaleMaxDays: number;
  validCount: number;
  invalidCount: number;
  warrantyMiles: number | null;
  warrantyMilesValid: boolean;
  today: string | null;
}

interface ReminderCategorySpec {
  readonly id: ReminderHorizonCategoryId;
  readonly labelKey: StaticMessageId;
  readonly defaultDays: number;
}

const REMINDER_CATEGORY_SPECS: readonly ReminderCategorySpec[] = [
  {
    id: "document_expiry_days",
    labelKey: "ag-setting-document-expiry-days",
    defaultDays: DEFAULT_AGENDA_SETTINGS.document_expiry_days,
  },
  {
    id: "policy_renewal_days",
    labelKey: "ag-setting-policy-renewal-days",
    defaultDays: DEFAULT_AGENDA_SETTINGS.policy_renewal_days,
  },
  {
    id: "warranty_days",
    labelKey: "ag-setting-warranty-days",
    defaultDays: DEFAULT_AGENDA_SETTINGS.warranty_days,
  },
  {
    id: "promo_rate_days",
    labelKey: "ag-setting-promo-rate-days",
    defaultDays: DEFAULT_AGENDA_SETTINGS.promo_rate_days,
  },
  {
    id: "signup_bonus_days",
    labelKey: "ag-setting-signup-bonus-days",
    defaultDays: DEFAULT_AGENDA_SETTINGS.signup_bonus_days,
  },
  {
    id: "annual_fee_days",
    labelKey: "ag-setting-annual-fee-days",
    defaultDays: DEFAULT_AGENDA_SETTINGS.annual_fee_days,
  },
  {
    id: "tax_installment_days",
    labelKey: "ag-setting-tax-installment-days",
    defaultDays: DEFAULT_AGENDA_SETTINGS.tax_installment_days,
  },
  {
    id: "rate_lock_days",
    labelKey: "ag-setting-rate-lock-days",
    defaultDays: DEFAULT_AGENDA_SETTINGS.rate_lock_days,
  },
  {
    id: "manual_premium_days",
    labelKey: "ag-setting-manual-premium-days",
    defaultDays: DEFAULT_AGENDA_SETTINGS.manual_premium_days,
  },
];

function parseNonNegIntInput(raw: number | string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || !Number.isInteger(raw) || raw < 0 || !Number.isSafeInteger(raw)) {
      return null;
    }
    return raw;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 0) return null;
  return parsed;
}

function parseStrictIsoDateUtc(raw?: string | null): { year: number; month: number; day: number; iso: string } | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  if (!Number.isFinite(ms)) return null;
  const dt = new Date(ms);
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() + 1 !== month ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day, iso: trimmed };
}

export function addUtcCivilDays(isoDate: string, days: number): string | null {
  const base = parseStrictIsoDateUtc(isoDate);
  if (!base || !Number.isFinite(days) || !Number.isInteger(days)) {
    return null;
  }
  const dt = new Date(Date.UTC(base.year, base.month - 1, base.day + days));
  if (!Number.isFinite(dt.getTime())) {
    return null;
  }
  const y = String(dt.getUTCFullYear()).padStart(4, "0");
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function buildRemindersHorizonPreview(
  thresholds: RemindersHorizonInput,
  today?: string,
): RemindersHorizonPreview {
  const parsedToday = parseStrictIsoDateUtc(today);
  const parsedRows = REMINDER_CATEGORY_SPECS.map((spec) => {
    const parsed = parseNonNegIntInput(thresholds[spec.id]);
    if (parsed === null) {
      return {
        spec,
        days: null as number | null,
        valid: false,
        clamped: false,
      };
    }
    const clamped = parsed > MAX_PREVIEW_LEAD_DAYS;
    const days = clamped ? MAX_PREVIEW_LEAD_DAYS : parsed;
    return {
      spec,
      days,
      valid: true,
      clamped,
    };
  });

  let maxDays = MIN_HORIZON_SCALE_DAYS;
  let validCount = 0;
  let invalidCount = 0;
  for (const item of parsedRows) {
    if (item.valid && item.days !== null) {
      validCount += 1;
      if (item.days > maxDays) {
        maxDays = item.days;
      }
    } else {
      invalidCount += 1;
    }
  }

  const rows: ReminderHorizonRow[] = parsedRows.map((item) => {
    const barPct =
      item.valid && item.days !== null
        ? Math.min(100, Math.max(0, Math.round((item.days / maxDays) * 100)))
        : 0;
    const sampleDueDate =
      parsedToday && item.valid && item.days !== null
        ? addUtcCivilDays(parsedToday.iso, item.days)
        : null;
    return {
      id: item.spec.id,
      labelKey: item.spec.labelKey,
      days: item.days,
      defaultDays: item.spec.defaultDays,
      barPct,
      valid: item.valid,
      clamped: item.clamped,
      sampleDueDate,
    };
  });

  const parsedMiles = parseNonNegIntInput(thresholds.warranty_miles);

  return {
    rows,
    scaleMaxDays: maxDays,
    validCount,
    invalidCount,
    warrantyMiles: parsedMiles,
    warrantyMilesValid: parsedMiles !== null,
    today: parsedToday?.iso ?? null,
  };
}

export function isDraftAtRecommendedDefaults(
  draft: RemindersHorizonInput & { notifications_enabled: boolean },
): boolean {
  return (
    parseNonNegIntInput(draft.document_expiry_days) === DEFAULT_AGENDA_SETTINGS.document_expiry_days &&
    parseNonNegIntInput(draft.policy_renewal_days) === DEFAULT_AGENDA_SETTINGS.policy_renewal_days &&
    parseNonNegIntInput(draft.warranty_days) === DEFAULT_AGENDA_SETTINGS.warranty_days &&
    parseNonNegIntInput(draft.warranty_miles) === DEFAULT_AGENDA_SETTINGS.warranty_miles &&
    parseNonNegIntInput(draft.promo_rate_days) === DEFAULT_AGENDA_SETTINGS.promo_rate_days &&
    parseNonNegIntInput(draft.signup_bonus_days) === DEFAULT_AGENDA_SETTINGS.signup_bonus_days &&
    parseNonNegIntInput(draft.annual_fee_days) === DEFAULT_AGENDA_SETTINGS.annual_fee_days &&
    parseNonNegIntInput(draft.tax_installment_days) === DEFAULT_AGENDA_SETTINGS.tax_installment_days &&
    parseNonNegIntInput(draft.rate_lock_days) === DEFAULT_AGENDA_SETTINGS.rate_lock_days &&
    parseNonNegIntInput(draft.manual_premium_days) === DEFAULT_AGENDA_SETTINGS.manual_premium_days &&
    draft.notifications_enabled === DEFAULT_AGENDA_SETTINGS.notifications_enabled
  );
}

export interface SettingsRemindersPreviewCardProps {
  draft: RemindersHorizonInput & { notifications_enabled: boolean };
  today?: string;
  disabled?: boolean;
  onRestoreDefaults: () => void;
}

export const SettingsRemindersPreviewCard = memo(function SettingsRemindersPreviewCard({
  draft,
  today,
  disabled = false,
  onRestoreDefaults,
}: SettingsRemindersPreviewCardProps) {
  const { t, formatDate, formatInt } = useI18n();

  const preview = useMemo(
    () => buildRemindersHorizonPreview(draft, today),
    [draft, today],
  );
  const atDefaults = useMemo(() => isDraftAtRecommendedDefaults(draft), [draft]);

  return (
    <section
      className="settings-card settings-reminders-preview-card"
      data-testid="settings-reminders-preview-card"
      aria-labelledby="settings-reminders-preview-heading"
    >
      <div className="settings-reminders-preview-header">
        <div className="settings-reminders-preview-title-group">
          <h3
            id="settings-reminders-preview-heading"
            className="settings-card-title"
          >
            {t("settings-reminders-preview-title")}
          </h3>
          <p className="field-hint">{t("settings-reminders-preview-desc")}</p>
        </div>
        <div className="settings-reminders-preview-badges">
          <span
            className="settings-reminders-preview-scale mono-num"
            data-testid="settings-reminders-preview-scale"
          >
            {t("settings-reminders-preview-scale", { days: preview.scaleMaxDays })}
          </span>
          <span
            className={
              draft.notifications_enabled
                ? "badge badge--fresh"
                : "badge badge--aging"
            }
            data-testid="settings-reminders-os-status"
          >
            {draft.notifications_enabled
              ? t("settings-reminders-preview-os-enabled")
              : t("settings-reminders-preview-os-paused")}
          </span>
        </div>
      </div>

      <div
        className="settings-reminders-preview-list"
        role="list"
        data-testid="settings-reminders-preview-list"
      >
        {preview.rows.map((row) => {
          let triggerText: string;
          if (!row.valid || row.days === null) {
            triggerText = t("settings-reminders-preview-invalid");
          } else if (row.sampleDueDate) {
            const formattedDate = formatDate(row.sampleDueDate);
            triggerText =
              row.days === 0
                ? t("settings-reminders-preview-trigger-same-day", {
                    date: formattedDate,
                  })
                : t("settings-reminders-preview-trigger-with-date", {
                    days: row.days,
                    date: formattedDate,
                  });
          } else {
            triggerText =
              row.days === 0
                ? t("settings-reminders-preview-trigger-same-day-no-date")
                : t("settings-reminders-preview-trigger-no-date", {
                    days: row.days,
                  });
          }

          return (
            <div
              key={row.id}
              className="settings-reminders-preview-row"
              role="listitem"
              data-testid={`settings-reminders-preview-row-${row.id}`}
            >
              <div className="settings-reminders-preview-row-top">
                <span className="settings-reminders-preview-label">
                  {t(row.labelKey)}
                </span>
                <span
                  className={
                    row.valid
                      ? "settings-reminders-preview-days mono-num"
                      : "settings-reminders-preview-days settings-reminders-preview-days--invalid mono-num"
                  }
                  data-testid={`settings-reminders-preview-days-${row.id}`}
                >
                  {row.valid && row.days !== null
                    ? t("settings-reminders-preview-days-badge", { days: row.days })
                    : t("settings-reminders-preview-invalid")}
                </span>
              </div>
              <div
                className="settings-reminders-preview-bar-track"
                aria-hidden="true"
              >
                <div
                  className={
                    row.valid
                      ? "settings-reminders-preview-bar-fill"
                      : "settings-reminders-preview-bar-fill settings-reminders-preview-bar-fill--invalid"
                  }
                  style={{ width: `${row.barPct}%` }}
                  data-bar-pct={String(row.barPct)}
                  data-testid={`settings-reminders-preview-bar-${row.id}`}
                />
              </div>
              <div
                className="settings-reminders-preview-date"
                data-utc-date={row.sampleDueDate ?? ""}
                data-testid={`settings-reminders-preview-date-${row.id}`}
              >
                {triggerText}
              </div>
            </div>
          );
        })}
      </div>

      {preview.warrantyMilesValid && preview.warrantyMiles !== null && (
        <div
          className="settings-reminders-preview-miles mono-num"
          data-testid="settings-reminders-preview-miles"
        >
          {t("settings-reminders-preview-warranty-miles", {
            miles: formatInt(preview.warrantyMiles),
          })}
        </div>
      )}

      <p
        className="settings-reminders-preview-coalesce"
        data-testid="settings-reminders-coalesce-hint"
      >
        {t("settings-reminders-preview-coalesce-hint")}
      </p>

      <div className="settings-reminders-preview-footer">
        <button
          type="button"
          className="btn-secondary"
          disabled={disabled || atDefaults}
          data-testid="settings-reminders-restore-defaults-btn"
          onClick={onRestoreDefaults}
        >
          {t("settings-reminders-restore-defaults")}
        </button>
        <span className="field-hint">
          {t("settings-reminders-restore-defaults-hint")}
        </span>
      </div>
    </section>
  );
});
