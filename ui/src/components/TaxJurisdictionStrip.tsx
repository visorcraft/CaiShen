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
import { MaskedMoneyValue } from "./MaskedValue";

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
        <MaskedMoneyValue
          valueMinor={breakdown.totalCreditedMinor.toString()}
          currency={reportingCurrency}
          scale={reportingScale}
          maskAmounts={maskAmounts}
          focusable={false}
          className="tax-jurisdiction-amount"
          testId="tax-jurisdiction-credited-all"
        />
        {breakdown.totalFeeMinor > 0n && !maskAmounts && (
          <span
            className="tax-jurisdiction-fee mono-num"
            title={t("tax-fee-on-top-tooltip")}
            data-testid="tax-jurisdiction-fee-all"
          >
            {t("tax-jurisdiction-fee-on-top", {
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
            <MaskedMoneyValue
              valueMinor={item.creditedMinor.toString()}
              currency={reportingCurrency}
              scale={reportingScale}
              maskAmounts={maskAmounts}
              focusable={false}
              className="tax-jurisdiction-amount"
              testId={`tax-jurisdiction-credited-${item.bucket}`}
            />
            {item.feeMinor > 0n && !maskAmounts && (
              <span
                className="tax-jurisdiction-fee mono-num"
                title={t("tax-fee-on-top-tooltip")}
                data-testid={`tax-jurisdiction-fee-${item.bucket}`}
              >
                {t("tax-jurisdiction-fee-on-top", {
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
