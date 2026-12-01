// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useId } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";

export interface RemindersSettingsDraft {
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

type NumericReminderKey = Exclude<keyof RemindersSettingsDraft, "notifications_enabled">;

const REMINDER_NUMERIC_FIELDS: readonly {
  readonly key: NumericReminderKey;
  readonly labelKey: StaticMessageId;
  readonly settingsTestId: string;
}[] = [
  { key: "document_expiry_days", labelKey: "ag-setting-document-expiry-days", settingsTestId: "settings-rem-doc-days" },
  { key: "policy_renewal_days", labelKey: "ag-setting-policy-renewal-days", settingsTestId: "settings-rem-policy-days" },
  { key: "warranty_days", labelKey: "ag-setting-warranty-days", settingsTestId: "settings-rem-warranty-days" },
  { key: "warranty_miles", labelKey: "ag-setting-warranty-miles", settingsTestId: "settings-rem-warranty-miles" },
  { key: "promo_rate_days", labelKey: "ag-setting-promo-rate-days", settingsTestId: "settings-rem-promo-days" },
  { key: "signup_bonus_days", labelKey: "ag-setting-signup-bonus-days", settingsTestId: "settings-rem-sub-days" },
  { key: "annual_fee_days", labelKey: "ag-setting-annual-fee-days", settingsTestId: "settings-rem-af-days" },
  { key: "tax_installment_days", labelKey: "ag-setting-tax-installment-days", settingsTestId: "settings-rem-tax-days" },
  { key: "rate_lock_days", labelKey: "ag-setting-rate-lock-days", settingsTestId: "settings-rem-ratelock-days" },
  { key: "manual_premium_days", labelKey: "ag-setting-manual-premium-days", settingsTestId: "settings-rem-manual-prem-days" },
];

export interface RemindersSettingsFieldsProps {
  draft: RemindersSettingsDraft;
  onChange: (updater: (prev: RemindersSettingsDraft) => RemindersSettingsDraft) => void;
  disabled?: boolean;
  gridClassName?: string;
  includeSettingsTestIds?: boolean;
}

export const RemindersSettingsFields = memo(function RemindersSettingsFields({
  draft,
  onChange,
  disabled = false,
  gridClassName = "settings-form-grid",
  includeSettingsTestIds = false,
}: RemindersSettingsFieldsProps) {
  const { t } = useI18n();
  const notifHelpId = useId();

  return (
    <>
      <div className={gridClassName}>
        {REMINDER_NUMERIC_FIELDS.map((field) => (
          <label key={field.key} className="field">
            <span className="field-label">{t(field.labelKey)}</span>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              className="mono-num"
              data-testid={includeSettingsTestIds ? field.settingsTestId : undefined}
              value={draft[field.key]}
              disabled={disabled}
              onChange={(e) => {
                const next = e.target.value;
                onChange((prev) => ({
                  ...prev,
                  [field.key]: next,
                }));
              }}
            />
          </label>
        ))}
      </div>

      <div className="field">
        <label className="checkbox-row">
          <input
            type="checkbox"
            aria-describedby={notifHelpId}
            data-testid={includeSettingsTestIds ? "settings-rem-notifications" : undefined}
            checked={draft.notifications_enabled}
            disabled={disabled}
            onChange={(e) => {
              const next = e.target.checked;
              onChange((prev) => ({
                ...prev,
                notifications_enabled: next,
              }));
            }}
          />
          <span>{t("ag-setting-notifications-enabled")}</span>
        </label>
        <div id={notifHelpId} className="field-hint">
          {t("ag-setting-notifications-help")}
        </div>
      </div>
    </>
  );
});
