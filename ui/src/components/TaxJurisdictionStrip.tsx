// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";
import {
  computeTaxJurisdictionBreakdown,
  type TaxJurisdictionBucket,
  type TaxJurisdictionResolveContext,
  type TaxPaymentJurisdictionInput,
} from "./taxFilters";

const MASKED_DOTS = "••••";

export function taxJurisdictionLabelKey(bucket: TaxJurisdictionBucket): StaticMessageId {
  switch (bucket) {
    case "federal":
      return "tax-jurisdiction-federal";
    case "state":
      return "tax-jurisdiction-state";
    case "local":
      return "tax-jurisdiction-local";
    case "other":
      return "tax-jurisdiction-other";
  }
}

export interface TaxJurisdictionStripProps {
  payments: readonly TaxPaymentJurisdictionInput[];
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
  selectedJurisdiction: TaxJurisdictionBucket | null;
  onSelectJurisdiction: (next: TaxJurisdictionBucket | null) => void;
  resolveContext?: TaxJurisdictionResolveContext;
}

export const TaxJurisdictionStrip = memo(function TaxJurisdictionStrip({
  payments,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
  selectedJurisdiction,
  onSelectJurisdiction,
  resolveContext,
}: TaxJurisdictionStripProps) {
  const { t, formatMoney } = useI18n();

  const breakdown = useMemo(
    () => computeTaxJurisdictionBreakdown(payments, reportingCurrency, resolveContext),
    [payments, reportingCurrency, resolveContext],
  );

  if (breakdown.totalCount === 0) {
    return null;
  }

  const allSelected = selectedJurisdiction === null;

  return (
    <div
      className="tax-jurisdiction-strip"
      role="group"
      aria-label={t("tax-jurisdiction-aria")}
      data-testid="tax-jurisdiction-strip"
    >
      <button
        type="button"
        className={
          allSelected
            ? "tax-jurisdiction-chip tax-jurisdiction-chip--active"
            : "tax-jurisdiction-chip"
        }
        aria-pressed={allSelected}
        data-testid="tax-jurisdiction-chip-all"
        onClick={() => onSelectJurisdiction(null)}
      >
        <span className="tax-jurisdiction-label">{t("tax-jurisdiction-all")}</span>
        <span
          className="tax-jurisdiction-count mono-num"
          data-testid="tax-jurisdiction-count-all"
        >
          {breakdown.totalCount}
        </span>
        <span
          className={
            maskAmounts
              ? "tax-jurisdiction-amount mono-num amount-masked"
              : "tax-jurisdiction-amount mono-num"
          }
          data-testid="tax-jurisdiction-credited-all"
          data-masked={maskAmounts ? "true" : undefined}
          data-mask-dots={maskAmounts ? "true" : undefined}
        >
          {maskAmounts
            ? MASKED_DOTS
            : formatMoney(
                breakdown.totalCreditedMinor.toString(),
                reportingCurrency,
                reportingScale,
              )}
        </span>
        {breakdown.totalFeeMinor > 0n && (
          <span
            className={
              maskAmounts
                ? "tax-jurisdiction-fee mono-num amount-masked"
                : "tax-jurisdiction-fee mono-num"
            }
            title={maskAmounts ? undefined : t("tax-fee-on-top-tooltip")}
            data-testid="tax-jurisdiction-fee-all"
            data-masked={maskAmounts ? "true" : undefined}
          >
            {maskAmounts
              ? t("tax-jurisdiction-fee-masked")
              : t("tax-jurisdiction-fee-on-top", {
                  fee: formatMoney(
                    breakdown.totalFeeMinor.toString(),
                    reportingCurrency,
                    reportingScale,
                  ),
                })}
          </span>
        )}
      </button>

      {breakdown.buckets.map((item) => {
        const isSelected = selectedJurisdiction === item.bucket;
        const label = t(taxJurisdictionLabelKey(item.bucket));
        return (
          <button
            key={item.bucket}
            type="button"
            className={
              isSelected
                ? "tax-jurisdiction-chip tax-jurisdiction-chip--active"
                : "tax-jurisdiction-chip"
            }
            aria-pressed={isSelected}
            data-testid={`tax-jurisdiction-chip-${item.bucket}`}
            onClick={() => onSelectJurisdiction(isSelected ? null : item.bucket)}
          >
            <span className="tax-jurisdiction-label">{label}</span>
            <span
              className="tax-jurisdiction-count mono-num"
              data-testid={`tax-jurisdiction-count-${item.bucket}`}
            >
              {item.count}
            </span>
            <span
              className={
                maskAmounts
                  ? "tax-jurisdiction-amount mono-num amount-masked"
                  : "tax-jurisdiction-amount mono-num"
              }
              data-testid={`tax-jurisdiction-credited-${item.bucket}`}
              data-masked={maskAmounts ? "true" : undefined}
              data-mask-dots={maskAmounts ? "true" : undefined}
            >
              {maskAmounts
                ? MASKED_DOTS
                : formatMoney(
                    item.creditedMinor.toString(),
                    reportingCurrency,
                    reportingScale,
                  )}
            </span>
            {item.feeMinor > 0n && (
              <span
                className={
                  maskAmounts
                    ? "tax-jurisdiction-fee mono-num amount-masked"
                    : "tax-jurisdiction-fee mono-num"
                }
                title={maskAmounts ? undefined : t("tax-fee-on-top-tooltip")}
                data-testid={`tax-jurisdiction-fee-${item.bucket}`}
                data-masked={maskAmounts ? "true" : undefined}
              >
                {maskAmounts
                  ? t("tax-jurisdiction-fee-masked")
                  : t("tax-jurisdiction-fee-on-top", {
                      fee: formatMoney(
                        item.feeMinor.toString(),
                        reportingCurrency,
                        reportingScale,
                      ),
                    })}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
});
