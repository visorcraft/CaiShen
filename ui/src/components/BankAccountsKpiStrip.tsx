// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { parseStrictBigInt } from "@/i18n/format";
import type { CashAccountRowDto, MinorUnitsString } from "@/ipc/types";
import { isClosedOnDate } from "./StatusFilterBar";
import { formatBpsPercent } from "./formHelpers";
import { reportingAmountForAccount } from "./spreadsheet/sheetActions";
import { MaskedValue } from "./MaskedValue";

export interface BankEstimatedInterestSummary {
  /** Exact BigInt sum of estimated annual interest in reportingCurrency minor units. */
  annualMinor: bigint;
  /** Exact BigInt half-away-from-zero monthly equivalent: (annualMinor + 6n) / 12n. */
  monthlyMinor: bigint;
  /** Count of open accounts contributing positive estimated annual interest. */
  earningCount: number;
  /** Count of open accounts with positive APY skipped due to missing FX or unknown balance. */
  excludedCount: number;
}

/**
 * Returns the effective integer APY in basis points for a bank/cash account,
 * or 0 when absent, non-integer, or non-positive.
 */
export function getEffectiveBankApyBps(row: CashAccountRowDto): number {
  if (row.apy_bps == null || !Number.isInteger(row.apy_bps) || row.apy_bps <= 0) {
    return 0;
  }
  return row.apy_bps;
}

/**
 * Exact BigInt estimated annual interest in minor units with half-away-from-zero
 * rounding: `(balanceMinor * BigInt(effectiveApyBps) + 5000n) / 10000n`.
 * Returns `0n` for non-positive balances or non-positive/non-integer APY.
 * Zero JavaScript floating-point arithmetic.
 */
export function computeEstimatedAnnualInterestMinor(
  balanceMinor: bigint,
  effectiveApyBps: number,
): bigint {
  if (balanceMinor <= 0n || !Number.isInteger(effectiveApyBps) || effectiveApyBps <= 0) {
    return 0n;
  }
  return (balanceMinor * BigInt(effectiveApyBps) + 5000n) / 10000n;
}

/**
 * Computes exact BigInt estimated annual interest for a single open bank account
 * in its native currency minor units. Returns `0n` for closed accounts, unknown or
 * non-positive balances, or accounts without positive APY.
 */
export function computeAccountEstimatedAnnualInterestMinor(
  row: CashAccountRowDto,
  today: string,
): bigint {
  if (isClosedOnDate(row.account.closed_on, today)) {
    return 0n;
  }
  const apyBps = getEffectiveBankApyBps(row);
  if (apyBps <= 0 || row.account.balance_minor == null) {
    return 0n;
  }
  const balanceMinor = parseStrictBigInt(row.account.balance_minor);
  if (balanceMinor === null || balanceMinor <= 0n) {
    return 0n;
  }
  return computeEstimatedAnnualInterestMinor(balanceMinor, apyBps);
}

/**
 * Sums exact BigInt estimated annual interest across visible open bank accounts
 * with known positive balance (in `baseCurrency`, skipping accounts missing FX
 * conversion just like Total Cash) and positive effective APY.
 * Also computes exact half-away-from-zero monthly equivalent `(annualMinor + 6n) / 12n`.
 */
export function computeBankEstimatedInterestSummary(
  rows: readonly CashAccountRowDto[],
  baseCurrency: string,
  today: string,
): BankEstimatedInterestSummary {
  let annualMinor = 0n;
  let earningCount = 0;
  let excludedCount = 0;

  for (const row of rows) {
    if (isClosedOnDate(row.account.closed_on, today)) {
      continue;
    }
    const apyBps = getEffectiveBankApyBps(row);
    if (apyBps <= 0) {
      continue;
    }
    const reportingBalStr = reportingAmountForAccount(row.account, baseCurrency);
    if (reportingBalStr === null) {
      excludedCount += 1;
      continue;
    }
    const balanceMinor = parseStrictBigInt(reportingBalStr);
    if (balanceMinor === null || balanceMinor <= 0n) {
      continue;
    }
    const estAnnual = computeEstimatedAnnualInterestMinor(balanceMinor, apyBps);
    if (estAnnual > 0n) {
      annualMinor += estAnnual;
      earningCount += 1;
    }
  }

  const monthlyMinor = annualMinor > 0n ? (annualMinor + 6n) / 12n : 0n;

  return {
    annualMinor,
    monthlyMinor,
    earningCount,
    excludedCount,
  };
}

export interface BankAccountsKpiMetrics {
  /** Exact BigInt sum of known bank/cash balances in reportingCurrency (null when none known). */
  totalCashMinor: MinorUnitsString | null;
  totalCount: number;
  totalExcludedCount: number;
  unknownCount: number;
  otherCurrencyCount: number;
  /** Exact BigInt sum of known checking balances in reportingCurrency (null when none known). */
  checkingMinor: MinorUnitsString | null;
  checkingCount: number;
  checkingExcludedCount: number;
  /** Exact BigInt sum of known savings/CD/money-market balances in reportingCurrency (null when none known). */
  savingsMinor: MinorUnitsString | null;
  savingsCount: number;
  savingsExcludedCount: number;
  /** Exact BigInt sum of known gift_card/cash/other balances in reportingCurrency (null when none known). */
  giftCashMinor: MinorUnitsString | null;
  giftCashCount: number;
  giftCashExcludedCount: number;
  /** Highest positive APY in basis points across visible accounts, or null when none set. */
  topApyBps: number | null;
  topApyAccountName: string | null;
  topApyHighYield: boolean;
}

/** 3.00% APY. Shared with the bank accounts yield filter. */
export const HIGH_YIELD_MIN_BPS = 300;

/**
 * Computes exact BigInt KPI summary metrics across visible bank/cash accounts.
 * - Unknown balances (balance_minor === null) are strictly excluded (NEVER treated as 0).
 * - Accounts in another currency without an FX conversion in `reportingCurrency` are also excluded.
 */
export function computeBankAccountsKpiMetrics(
  rows: readonly CashAccountRowDto[],
  reportingCurrency: string,
  _reportingScale?: number,
): BankAccountsKpiMetrics {
  let totalSum = 0n;
  let totalCount = 0;
  let totalExcludedCount = 0;
  let unknownCount = 0;
  let otherCurrencyCount = 0;

  let checkingSum = 0n;
  let checkingCount = 0;
  let checkingExcludedCount = 0;

  let savingsSum = 0n;
  let savingsCount = 0;
  let savingsExcludedCount = 0;

  let giftCashSum = 0n;
  let giftCashCount = 0;
  let giftCashExcludedCount = 0;

  let topApyBps: number | null = null;
  let topApyAccountName: string | null = null;

  for (const row of rows) {
    const acc = row.account;
    const kind = acc.kind.trim().toLowerCase();
    const reportingBalStr = reportingAmountForAccount(acc, reportingCurrency);
    const reportingBal = reportingBalStr !== null ? parseStrictBigInt(reportingBalStr) : null;

    if (reportingBal !== null) {
      totalSum += reportingBal;
      totalCount += 1;
      if (kind === "checking") {
        checkingSum += reportingBal;
        checkingCount += 1;
      } else if (kind === "savings" || kind === "cd" || kind === "money_market") {
        savingsSum += reportingBal;
        savingsCount += 1;
      } else {
        giftCashSum += reportingBal;
        giftCashCount += 1;
      }
    } else {
      totalExcludedCount += 1;
      if (acc.balance_minor == null) {
        unknownCount += 1;
      } else {
        otherCurrencyCount += 1;
      }
      if (kind === "checking") {
        checkingExcludedCount += 1;
      } else if (kind === "savings" || kind === "cd" || kind === "money_market") {
        savingsExcludedCount += 1;
      } else {
        giftCashExcludedCount += 1;
      }
    }

    if (row.apy_bps != null && Number.isFinite(row.apy_bps) && row.apy_bps > 0) {
      if (topApyBps === null || row.apy_bps > topApyBps) {
        topApyBps = row.apy_bps;
        topApyAccountName = acc.name;
      }
    }
  }

  return {
    totalCashMinor: totalCount > 0 ? totalSum.toString() : null,
    totalCount,
    totalExcludedCount,
    unknownCount,
    otherCurrencyCount,
    checkingMinor: checkingCount > 0 ? checkingSum.toString() : null,
    checkingCount,
    checkingExcludedCount,
    savingsMinor: savingsCount > 0 ? savingsSum.toString() : null,
    savingsCount,
    savingsExcludedCount,
    giftCashMinor: giftCashCount > 0 ? giftCashSum.toString() : null,
    giftCashCount,
    giftCashExcludedCount,
    topApyBps,
    topApyAccountName,
    topApyHighYield: topApyBps !== null && topApyBps >= HIGH_YIELD_MIN_BPS,
  };
}

export interface BankAccountsKpiStripProps {
  rows: readonly CashAccountRowDto[];
  reportingCurrency: string;
  reportingScale: number;
  today?: string;
  maskAmounts?: boolean;
}

export const BankAccountsKpiStrip = memo(function BankAccountsKpiStrip({
  rows,
  reportingCurrency,
  reportingScale,
  today = "",
  maskAmounts = false,
}: BankAccountsKpiStripProps) {
  const { t, formatMoney } = useI18n();
  const dash = t("balance-unknown-dash");

  const metrics = useMemo(
    () => computeBankAccountsKpiMetrics(rows, reportingCurrency, reportingScale),
    [reportingCurrency, reportingScale, rows],
  );

  const interestSummary = useMemo(
    () => computeBankEstimatedInterestSummary(rows, reportingCurrency, today),
    [reportingCurrency, rows, today],
  );

  const formattedTotal =
    metrics.totalCashMinor !== null
      ? formatMoney(metrics.totalCashMinor, reportingCurrency, reportingScale)
      : dash;
  const formattedChecking =
    metrics.checkingMinor !== null
      ? formatMoney(metrics.checkingMinor, reportingCurrency, reportingScale)
      : dash;
  const formattedSavings =
    metrics.savingsMinor !== null
      ? formatMoney(metrics.savingsMinor, reportingCurrency, reportingScale)
      : dash;
  const formattedGiftCash =
    metrics.giftCashMinor !== null
      ? formatMoney(metrics.giftCashMinor, reportingCurrency, reportingScale)
      : dash;
  const formattedTopApy =
    metrics.topApyBps !== null ? formatBpsPercent(metrics.topApyBps) || dash : dash;
  const hasEstInterest = interestSummary.earningCount > 0 && interestSummary.annualMinor > 0n;
  const formattedEstAnnual = hasEstInterest
    ? formatMoney(interestSummary.annualMinor.toString(), reportingCurrency, reportingScale)
    : dash;
  const formattedEstMonthly = hasEstInterest
    ? formatMoney(interestSummary.monthlyMinor.toString(), reportingCurrency, reportingScale)
    : null;

  return (
    <section
      className="kpi-strip bank-kpi-strip"
      aria-label={t("bank-kpi-aria")}
      data-testid="bank-kpi-strip"
    >
      <div className="kpi-card" data-testid="bank-kpi-total">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("bank-kpi-total")}</span>
        </div>
        <MaskedValue
          as="div"
          value={formattedTotal}
          masked={maskAmounts && metrics.totalCashMinor !== null}
          className="kpi-card-value mono-num"
          testId="bank-kpi-total-value"
        />
        <div className="kpi-card-sub">
          <span>{t("bank-kpi-accounts-counted", { count: metrics.totalCount })}</span>
          {metrics.totalExcludedCount > 0 && (
            <span className="kpi-card-excluded" data-testid="bank-kpi-total-excluded">
              {t("bank-kpi-unknown-excluded", { count: metrics.totalExcludedCount })}
            </span>
          )}
        </div>
      </div>

      <div className="kpi-card" data-testid="bank-kpi-checking">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("bank-kpi-checking")}</span>
        </div>
        <MaskedValue
          as="div"
          value={formattedChecking}
          masked={maskAmounts && metrics.checkingMinor !== null}
          className="kpi-card-value mono-num"
          testId="bank-kpi-checking-value"
        />
        <div className="kpi-card-sub">
          <span>{t("bank-kpi-accounts-counted", { count: metrics.checkingCount })}</span>
          {metrics.checkingExcludedCount > 0 && (
            <span className="kpi-card-excluded" data-testid="bank-kpi-checking-excluded">
              {t("bank-kpi-unknown-excluded", { count: metrics.checkingExcludedCount })}
            </span>
          )}
        </div>
      </div>

      <div className="kpi-card" data-testid="bank-kpi-savings">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("bank-kpi-savings")}</span>
        </div>
        <MaskedValue
          as="div"
          value={formattedSavings}
          masked={maskAmounts && metrics.savingsMinor !== null}
          className="kpi-card-value mono-num"
          testId="bank-kpi-savings-value"
        />
        <div className="kpi-card-sub">
          <span>{t("bank-kpi-accounts-counted", { count: metrics.savingsCount })}</span>
          {metrics.savingsExcludedCount > 0 && (
            <span className="kpi-card-excluded" data-testid="bank-kpi-savings-excluded">
              {t("bank-kpi-unknown-excluded", { count: metrics.savingsExcludedCount })}
            </span>
          )}
        </div>
      </div>

      <div className="kpi-card" data-testid="bank-kpi-gift-cash">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("bank-kpi-gift-cash")}</span>
        </div>
        <MaskedValue
          as="div"
          value={formattedGiftCash}
          masked={maskAmounts && metrics.giftCashMinor !== null}
          className="kpi-card-value mono-num"
          testId="bank-kpi-gift-cash-value"
        />
        <div className="kpi-card-sub">
          <span>{t("bank-kpi-accounts-counted", { count: metrics.giftCashCount })}</span>
          {metrics.giftCashExcludedCount > 0 && (
            <span className="kpi-card-excluded" data-testid="bank-kpi-gift-cash-excluded">
              {t("bank-kpi-unknown-excluded", { count: metrics.giftCashExcludedCount })}
            </span>
          )}
        </div>
      </div>

      <div
        className={metrics.topApyHighYield ? "kpi-card kpi-card--fresh" : "kpi-card"}
        data-testid="bank-kpi-top-apy"
        data-high-yield={metrics.topApyHighYield ? "true" : "false"}
      >
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("bank-kpi-top-apy")}</span>
          {metrics.topApyHighYield && (
            <span
              className="kpi-tone-badge kpi-tone-badge--fresh"
              data-testid="bank-kpi-top-apy-badge"
            >
              {t("bank-kpi-high-yield")}
            </span>
          )}
        </div>
        <div className="kpi-card-value mono-num" data-testid="bank-kpi-top-apy-value">
          {formattedTopApy}
        </div>
        <div className="kpi-card-sub">
          <span data-testid="bank-kpi-top-apy-sub">
            {metrics.topApyAccountName ?? t("bank-kpi-no-apy")}
          </span>
        </div>
      </div>

      <div
        className={!maskAmounts && hasEstInterest ? "kpi-card kpi-card--fresh" : "kpi-card"}
        data-testid="bank-kpi-est-interest"
      >
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("bank-kpi-est-interest")}</span>
        </div>
        <MaskedValue
          as="div"
          value={formattedEstAnnual}
          masked={maskAmounts && hasEstInterest}
          className="kpi-card-value mono-num"
          testId="bank-kpi-est-interest-value"
        />
        <div className="kpi-card-sub" data-testid="bank-kpi-est-interest-sub">
          {hasEstInterest && formattedEstMonthly !== null ? (
            <>
              <MaskedValue
                value={t("bank-kpi-est-interest-monthly", { amount: formattedEstMonthly })}
                dotsText={t("bank-kpi-est-interest-monthly", { amount: "••••" })}
                masked={maskAmounts}
                className="mono-num"
                testId="bank-kpi-est-interest-monthly"
              />
              <span aria-hidden="true">·</span>
              <span data-testid="bank-kpi-est-interest-earning">
                {t("bank-kpi-est-interest-earning", { count: interestSummary.earningCount })}
              </span>
            </>
          ) : (
            <span>{t("bank-kpi-no-est-interest")}</span>
          )}
        </div>
      </div>
    </section>
  );
});
