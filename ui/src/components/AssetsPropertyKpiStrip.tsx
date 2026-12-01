// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { parseStrictBigInt } from "@/i18n/format";
import type {
  LoanRowDto,
  MinorUnitsString,
  PropertyRowDto,
  VehicleRowDto,
} from "@/ipc/types";
import { formatSharePercent } from "./spreadsheet/SpreadsheetPrimitives";
import { reportingAmountForAccount } from "./spreadsheet/sheetActions";
import { MaskedValue } from "./MaskedValue";

export type LtvTone = "fresh" | "aging" | "stale" | "unknown";

export interface AssetsPropertyKpiMetrics {
  /** Exact BigInt sum of known property values in reportingCurrency (null when none known). */
  propertiesValueMinor: MinorUnitsString | null;
  propertiesCount: number;
  propertiesExcludedCount: number;
  propertiesTotalCount: number;

  /** Exact BigInt sum of known vehicle values in reportingCurrency (null when none known). */
  vehiclesValueMinor: MinorUnitsString | null;
  vehiclesCount: number;
  vehiclesExcludedCount: number;
  vehiclesTotalCount: number;

  /** Exact BigInt sum of all known property + vehicle values (null when none known). */
  totalAssetValueMinor: MinorUnitsString | null;

  /** Exact BigInt sum of known loan balances in reportingCurrency (null when none known). */
  totalLoansMinor: MinorUnitsString | null;
  loansCount: number;
  loansExcludedCount: number;
  loansTotalCount: number;

  /** Exact BigInt (totalAssetValue - totalLoanDebt), null when neither assets nor loans have known values. */
  netEquityMinor: MinorUnitsString | null;
  equityExcludedCount: number;

  /**
   * Aggregate Loan-to-Value ratio in basis points (10000 = 100.00%),
   * computed with exact BigInt half-up rounding when totalAssetValue > 0n
   * and loan debt is known (or there are no loans). Null otherwise.
   */
  ltvBps: number | null;
  ltvTone: LtvTone;
}

/**
 * Classifies aggregate Loan-to-Value basis points into semantic tones:
 * - `<= 60%` (6000 bps): `fresh`
 * - `60% - 80%` (6001..=8000 bps): `aging`
 * - `> 80%` (> 8000 bps): `stale`
 * - `null`: `unknown`
 */
export function classifyLtvTone(ltvBps: number | null): LtvTone {
  if (ltvBps === null) {
    return "unknown";
  }
  if (ltvBps <= 6000) {
    return "fresh";
  }
  if (ltvBps <= 8000) {
    return "aging";
  }
  return "stale";
}

/**
 * Computes exact BigInt KPI summary metrics across visible properties, vehicles, and loans.
 * - Unknown (`null`) values and missing-FX foreign-currency loan balances are strictly
 *   excluded (NEVER treated as 0).
 * - Net Equity is `totalAssetValue - totalLoanDebt` in exact BigInt minor units.
 * - Aggregate LTV % is `(totalLoanDebt * 10000n + totalAssetValue / 2n) / totalAssetValue`
 *   when `totalAssetValue > 0n` and debt is known (or no loans exist).
 */
export function computeAssetsPropertyKpiMetrics(
  properties: readonly PropertyRowDto[],
  vehicles: readonly VehicleRowDto[],
  loans: readonly LoanRowDto[],
  reportingCurrency: string,
  _reportingScale?: number,
): AssetsPropertyKpiMetrics {
  let propertiesSum = 0n;
  let propertiesCount = 0;
  let propertiesExcludedCount = 0;

  for (const prop of properties) {
    const val = prop.value_minor != null ? parseStrictBigInt(prop.value_minor) : null;
    if (val !== null) {
      propertiesSum += val;
      propertiesCount += 1;
    } else {
      propertiesExcludedCount += 1;
    }
  }

  let vehiclesSum = 0n;
  let vehiclesCount = 0;
  let vehiclesExcludedCount = 0;

  for (const veh of vehicles) {
    const val = veh.value_minor != null ? parseStrictBigInt(veh.value_minor) : null;
    if (val !== null) {
      vehiclesSum += val;
      vehiclesCount += 1;
    } else {
      vehiclesExcludedCount += 1;
    }
  }

  let loansSum = 0n;
  let loansCount = 0;
  let loansExcludedCount = 0;

  for (const loan of loans) {
    const reportingBalStr = reportingAmountForAccount(loan.account, reportingCurrency);
    const reportingBal = reportingBalStr !== null ? parseStrictBigInt(reportingBalStr) : null;
    if (reportingBal !== null) {
      loansSum += reportingBal;
      loansCount += 1;
    } else {
      loansExcludedCount += 1;
    }
  }

  const hasKnownAssets = propertiesCount > 0 || vehiclesCount > 0;
  const totalAssetValue = propertiesSum + vehiclesSum;
  const hasKnownLoans = loansCount > 0;

  const netEquityMinor =
    hasKnownAssets || hasKnownLoans ? (totalAssetValue - loansSum).toString() : null;

  let ltvBps: number | null = null;
  if (hasKnownAssets && totalAssetValue > 0n && (hasKnownLoans || loans.length === 0)) {
    if (loansSum <= 0n) {
      ltvBps = 0;
    } else {
      ltvBps = Number((loansSum * 10000n + totalAssetValue / 2n) / totalAssetValue);
    }
  }

  return {
    propertiesValueMinor: propertiesCount > 0 ? propertiesSum.toString() : null,
    propertiesCount,
    propertiesExcludedCount,
    propertiesTotalCount: properties.length,
    vehiclesValueMinor: vehiclesCount > 0 ? vehiclesSum.toString() : null,
    vehiclesCount,
    vehiclesExcludedCount,
    vehiclesTotalCount: vehicles.length,
    totalAssetValueMinor: hasKnownAssets ? totalAssetValue.toString() : null,
    totalLoansMinor: hasKnownLoans ? loansSum.toString() : null,
    loansCount,
    loansExcludedCount,
    loansTotalCount: loans.length,
    netEquityMinor,
    equityExcludedCount: propertiesExcludedCount + vehiclesExcludedCount + loansExcludedCount,
    ltvBps,
    ltvTone: classifyLtvTone(ltvBps),
  };
}

export interface AssetsPropertyKpiStripProps {
  properties: readonly PropertyRowDto[];
  vehicles: readonly VehicleRowDto[];
  loans: readonly LoanRowDto[];
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
}

export const AssetsPropertyKpiStrip = memo(function AssetsPropertyKpiStrip({
  properties,
  vehicles,
  loans,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
}: AssetsPropertyKpiStripProps) {
  const { t, formatMoney } = useI18n();
  const dash = t("balance-unknown-dash");

  const metrics = useMemo(
    () =>
      computeAssetsPropertyKpiMetrics(
        properties,
        vehicles,
        loans,
        reportingCurrency,
        reportingScale,
      ),
    [loans, properties, reportingCurrency, reportingScale, vehicles],
  );

  const formattedProperties =
    metrics.propertiesValueMinor !== null
      ? formatMoney(metrics.propertiesValueMinor, reportingCurrency, reportingScale)
      : dash;
  const formattedVehicles =
    metrics.vehiclesValueMinor !== null
      ? formatMoney(metrics.vehiclesValueMinor, reportingCurrency, reportingScale)
      : dash;
  const formattedLoans =
    metrics.totalLoansMinor !== null
      ? formatMoney(metrics.totalLoansMinor, reportingCurrency, reportingScale)
      : dash;
  const formattedEquity =
    metrics.netEquityMinor !== null
      ? formatMoney(metrics.netEquityMinor, reportingCurrency, reportingScale)
      : dash;

  const equityCardClass =
    !maskAmounts && metrics.ltvTone !== "unknown"
      ? `kpi-card kpi-card--${metrics.ltvTone}`
      : "kpi-card";

  const ltvBadgeClass = [
    "kpi-tone-badge",
    !maskAmounts && metrics.ltvTone !== "unknown" ? `kpi-tone-badge--${metrics.ltvTone}` : "",
    "mono-num",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section
      className="kpi-strip assets-kpi-strip"
      aria-label={t("assets-kpi-aria")}
      data-testid="assets-kpi-strip"
    >
      <div className="kpi-card" data-testid="assets-kpi-properties">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("assets-kpi-properties")}</span>
        </div>
        <MaskedValue
          as="div"
          value={formattedProperties}
          masked={maskAmounts && metrics.propertiesValueMinor !== null}
          className="kpi-card-value mono-num"
          testId="assets-kpi-properties-value"
        />
        <div className="kpi-card-sub">
          <span>{t("assets-kpi-properties-counted", { count: metrics.propertiesCount })}</span>
          {metrics.propertiesExcludedCount > 0 && (
            <span className="kpi-card-excluded" data-testid="assets-kpi-properties-excluded">
              {t("assets-kpi-excluded", { count: metrics.propertiesExcludedCount })}
            </span>
          )}
        </div>
      </div>

      <div className="kpi-card" data-testid="assets-kpi-vehicles">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("assets-kpi-vehicles")}</span>
        </div>
        <MaskedValue
          as="div"
          value={formattedVehicles}
          masked={maskAmounts && metrics.vehiclesValueMinor !== null}
          className="kpi-card-value mono-num"
          testId="assets-kpi-vehicles-value"
        />
        <div className="kpi-card-sub">
          <span>{t("assets-kpi-vehicles-counted", { count: metrics.vehiclesCount })}</span>
          {metrics.vehiclesExcludedCount > 0 && (
            <span className="kpi-card-excluded" data-testid="assets-kpi-vehicles-excluded">
              {t("assets-kpi-excluded", { count: metrics.vehiclesExcludedCount })}
            </span>
          )}
        </div>
      </div>

      <div className="kpi-card" data-testid="assets-kpi-loans">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("assets-kpi-loans")}</span>
        </div>
        <MaskedValue
          as="div"
          value={formattedLoans}
          masked={maskAmounts && metrics.totalLoansMinor !== null}
          className="kpi-card-value mono-num"
          testId="assets-kpi-loans-value"
        />
        <div className="kpi-card-sub">
          <span>{t("assets-kpi-loans-counted", { count: metrics.loansCount })}</span>
          {metrics.loansExcludedCount > 0 && (
            <span className="kpi-card-excluded" data-testid="assets-kpi-loans-excluded">
              {t("assets-kpi-excluded", { count: metrics.loansExcludedCount })}
            </span>
          )}
        </div>
      </div>

      <div className={equityCardClass} data-testid="assets-kpi-equity">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("assets-kpi-equity")}</span>
          {metrics.ltvBps !== null && (
            <MaskedValue
              value={t("assets-kpi-ltv-pill", { pct: formatSharePercent(metrics.ltvBps, dash) })}
              dotsText={t("assets-kpi-ltv-pill", { pct: "••••" })}
              masked={maskAmounts}
              className={ltvBadgeClass}
              testId="assets-kpi-ltv"
            />
          )}
        </div>
        <MaskedValue
          as="div"
          value={formattedEquity}
          masked={maskAmounts && metrics.netEquityMinor !== null}
          className="kpi-card-value mono-num"
          testId="assets-kpi-equity-value"
        />
        <div className="kpi-card-sub">
          <span>{t("assets-kpi-equity-sub")}</span>
          {metrics.equityExcludedCount > 0 && (
            <span className="kpi-card-excluded" data-testid="assets-kpi-equity-excluded">
              {t("assets-kpi-excluded", { count: metrics.equityExcludedCount })}
            </span>
          )}
        </div>
      </div>
    </section>
  );
});
