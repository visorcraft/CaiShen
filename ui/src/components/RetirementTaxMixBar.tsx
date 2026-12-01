// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { parseStrictBigInt } from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import type { AccountRowDto, RetirementEducationRowDto } from "@/ipc/types";
import { formatBpsAsCssPercent, formatShareBps } from "./NetWorthBucketBar";
import { isClosedOnDate } from "./StatusFilterBar";
import { reportingAmountForAccount } from "./spreadsheet/sheetActions";
import {
  classifyRetirementTaxTreatment,
  type RetirementTaxTreatment,
} from "./retirementTaxonomy";
import { MaskedPercentValue, MaskedValue } from "./MaskedValue";
import { FilterPillBar, type FilterPillOption } from "./FilterPillBar";

export type { RetirementTaxTreatment };
export { classifyRetirementTaxTreatment };

export type RetirementTaxTreatmentFilter = "all" | RetirementTaxTreatment;

export interface RetirementFilterCounts {
  readonly all: number;
  readonly tax_deferred: number;
  readonly tax_free: number;
  readonly hsa_other: number;
}

export interface RetirementTaxMixSegment {
  readonly treatment: RetirementTaxTreatment;
  readonly colorVar: string;
  readonly accountCount: number;
  readonly knownCount: number;
  readonly excludedCount: number;
  /** Exact BigInt sum of known reporting-currency balances, or null when none are known. */
  readonly amountMinor: bigint | null;
  /** Exact BigInt positive sum used for proportional share calculation. */
  readonly positiveMinor: bigint;
  /** Exact integer basis-point share (0n..=10000n) of totalPositiveMinor, or null. */
  readonly shareBps: bigint | null;
}

export interface RetirementTaxMixSummary {
  readonly baseCurrency: string;
  readonly segments: readonly RetirementTaxMixSegment[];
  readonly byTreatment: Readonly<Record<RetirementTaxTreatment, RetirementTaxMixSegment>>;
  readonly totalOpenAccounts: number;
  readonly totalKnownAccounts: number;
  readonly totalExcludedAccounts: number;
  readonly unknownBalanceCount: number;
  readonly missingFxCount: number;
  readonly totalMinor: bigint | null;
  readonly totalPositiveMinor: bigint;
  readonly hasData: boolean;
}

const TREATMENT_ORDER: readonly RetirementTaxTreatment[] = [
  "tax_deferred",
  "tax_free",
  "hsa_other",
];

const TREATMENT_COLOR_VARS: Readonly<Record<RetirementTaxTreatment, string>> = {
  tax_deferred: "var(--chart-retirement)",
  tax_free: "var(--chart-invested)",
  hsa_other: "var(--chart-cash)",
};

const TREATMENT_LABEL_KEYS: Readonly<Record<RetirementTaxTreatment, StaticMessageId>> = {
  tax_deferred: "ret-filter-tax-deferred",
  tax_free: "ret-filter-tax-free",
  hsa_other: "ret-filter-hsa-other",
};

function extractAccount(row: RetirementEducationRowDto | AccountRowDto): AccountRowDto {
  return "account" in row ? row.account : row;
}

/**
 * Computes live per-treatment filter counts from already-loaded rows (zero extra IPCs).
 */
export function computeRetirementFilterCounts(
  rows: readonly (RetirementEducationRowDto | AccountRowDto)[],
): RetirementFilterCounts {
  let tax_deferred = 0;
  let tax_free = 0;
  let hsa_other = 0;
  for (const row of rows) {
    const treatment = classifyRetirementTaxTreatment(row);
    if (treatment === "tax_deferred") {
      tax_deferred += 1;
    } else if (treatment === "tax_free") {
      tax_free += 1;
    } else {
      hsa_other += 1;
    }
  }
  return {
    all: rows.length,
    tax_deferred,
    tax_free,
    hsa_other,
  };
}

/**
 * Filters retirement accounts by the active tax-treatment filter (zero extra IPCs).
 */
export function filterRetirementAccounts<T extends RetirementEducationRowDto | AccountRowDto>(
  rows: readonly T[],
  treatmentFilter: RetirementTaxTreatmentFilter,
): T[] {
  if (treatmentFilter === "all") {
    return [...rows];
  }
  return rows.filter((row) => classifyRetirementTaxTreatment(row) === treatmentFilter);
}

function exactShareBpsBigInt(partPositive: bigint, positiveTotal: bigint): bigint {
  if (positiveTotal <= 0n || partPositive <= 0n) {
    return 0n;
  }
  return (partPositive * 10000n + positiveTotal / 2n) / positiveTotal;
}

interface MutableTreatmentBucket {
  accountCount: number;
  knownCount: number;
  excludedCount: number;
  sumMinor: bigint;
  positiveMinor: bigint;
}

/**
 * Computes exact BigInt totals and half-away-from-zero `shareBps` per
 * tax-treatment across visible open retirement accounts (zero JS floats).
 * - Closed accounts (`isClosedOnDate(account.closed_on, today)`) are excluded.
 * - Uses `converted_balance_minor` when present, or `balance_minor` when in `baseCurrency`.
 * - Unknown balances and missing-FX foreign-currency accounts stay out of totals.
 */
export function computeRetirementTaxMix(
  rows: readonly (RetirementEducationRowDto | AccountRowDto)[],
  baseCurrency: string,
  today?: string | null,
): RetirementTaxMixSummary {
  const normalizedBase = (baseCurrency || "USD").trim().toUpperCase();
  const buckets: Record<RetirementTaxTreatment, MutableTreatmentBucket> = {
    tax_deferred: { accountCount: 0, knownCount: 0, excludedCount: 0, sumMinor: 0n, positiveMinor: 0n },
    tax_free: { accountCount: 0, knownCount: 0, excludedCount: 0, sumMinor: 0n, positiveMinor: 0n },
    hsa_other: { accountCount: 0, knownCount: 0, excludedCount: 0, sumMinor: 0n, positiveMinor: 0n },
  };

  let totalOpenAccounts = 0;
  let totalKnownAccounts = 0;
  let totalExcludedAccounts = 0;
  let unknownBalanceCount = 0;
  let missingFxCount = 0;
  let totalSum = 0n;
  let totalPositive = 0n;

  for (const row of rows) {
    const acc = extractAccount(row);
    if (isClosedOnDate(acc.closed_on, today)) {
      continue;
    }
    totalOpenAccounts += 1;

    const treatment = classifyRetirementTaxTreatment(row);
    const bucket = buckets[treatment];
    bucket.accountCount += 1;

    const reportingStr = reportingAmountForAccount(acc, normalizedBase);
    const reportingMinor = reportingStr !== null ? parseStrictBigInt(reportingStr) : null;

    if (reportingMinor !== null) {
      totalKnownAccounts += 1;
      totalSum += reportingMinor;
      bucket.knownCount += 1;
      bucket.sumMinor += reportingMinor;
      if (reportingMinor > 0n) {
        totalPositive += reportingMinor;
        bucket.positiveMinor += reportingMinor;
      }
    } else {
      totalExcludedAccounts += 1;
      bucket.excludedCount += 1;
      if (acc.balance_minor == null) {
        unknownBalanceCount += 1;
      } else {
        missingFxCount += 1;
      }
    }
  }

  const byTreatment = {} as Record<RetirementTaxTreatment, RetirementTaxMixSegment>;
  const segments: RetirementTaxMixSegment[] = [];

  for (const treatment of TREATMENT_ORDER) {
    const bucket = buckets[treatment];
    const shareBps =
      totalPositive > 0n && bucket.knownCount > 0 && bucket.positiveMinor > 0n
        ? exactShareBpsBigInt(bucket.positiveMinor, totalPositive)
        : bucket.knownCount > 0 && totalPositive > 0n
          ? 0n
          : null;

    const seg: RetirementTaxMixSegment = {
      treatment,
      colorVar: TREATMENT_COLOR_VARS[treatment],
      accountCount: bucket.accountCount,
      knownCount: bucket.knownCount,
      excludedCount: bucket.excludedCount,
      amountMinor: bucket.knownCount > 0 ? bucket.sumMinor : null,
      positiveMinor: bucket.positiveMinor,
      shareBps,
    };
    byTreatment[treatment] = seg;
    if (bucket.accountCount > 0) {
      segments.push(seg);
    }
  }

  return {
    baseCurrency: normalizedBase,
    segments,
    byTreatment,
    totalOpenAccounts,
    totalKnownAccounts,
    totalExcludedAccounts,
    unknownBalanceCount,
    missingFxCount,
    totalMinor: totalKnownAccounts > 0 ? totalSum : null,
    totalPositiveMinor: totalPositive,
    hasData: totalOpenAccounts > 0,
  };
}

export function getRetirementTreatmentLabelKey(
  treatment: RetirementTaxTreatment,
): StaticMessageId {
  return TREATMENT_LABEL_KEYS[treatment];
}

export interface RetirementFilterBarProps {
  value: RetirementTaxTreatmentFilter;
  onChange: (next: RetirementTaxTreatmentFilter) => void;
  counts: RetirementFilterCounts;
  testId?: string;
}

export const RetirementFilterBar = memo(function RetirementFilterBar({
  value,
  onChange,
  counts,
  testId = "retirement-treatment-filter",
}: RetirementFilterBarProps) {
  const { t } = useI18n();

  const options: readonly FilterPillOption<RetirementTaxTreatmentFilter>[] = [
    {
      id: "all",
      label: t("ret-filter-all"),
      count: counts.all,
      testId: "ret-filter-pill-all",
      countTestId: "ret-filter-count-all",
      dataAttributes: { "data-treatment-option": "all" },
    },
    {
      id: "tax_deferred",
      label: t("ret-filter-tax-deferred"),
      count: counts.tax_deferred,
      testId: "ret-filter-pill-tax_deferred",
      countTestId: "ret-filter-count-tax_deferred",
      dataAttributes: { "data-treatment-option": "tax_deferred" },
    },
    {
      id: "tax_free",
      label: t("ret-filter-tax-free"),
      count: counts.tax_free,
      testId: "ret-filter-pill-tax_free",
      countTestId: "ret-filter-count-tax_free",
      dataAttributes: { "data-treatment-option": "tax_free" },
    },
    {
      id: "hsa_other",
      label: t("ret-filter-hsa-other"),
      count: counts.hsa_other,
      testId: "ret-filter-pill-hsa_other",
      countTestId: "ret-filter-count-hsa_other",
      dataAttributes: { "data-treatment-option": "hsa_other" },
    },
  ];

  return (
    <FilterPillBar
      options={options}
      value={value}
      onChange={onChange}
      toggleOffValue="all"
      ariaLabel={t("ret-filter-aria")}
      testId={testId}
      className="ret-filter-bar"
      dataAttributes={{ "data-treatment-filter": value }}
    />
  );
});

export interface RetirementTaxMixBarProps {
  rows: readonly (RetirementEducationRowDto | AccountRowDto)[];
  reportingCurrency: string;
  reportingScale: number;
  today?: string | null;
  maskAmounts?: boolean;
  lockEpoch?: number;
  activeTreatment?: RetirementTaxTreatmentFilter;
  onSelectTreatment?: (next: RetirementTaxTreatmentFilter) => void;
}

export const RetirementTaxMixBar = memo(function RetirementTaxMixBar({
  rows,
  reportingCurrency,
  reportingScale,
  today,
  maskAmounts = false,
  lockEpoch = 0,
  activeTreatment = "all",
  onSelectTreatment,
}: RetirementTaxMixBarProps) {
  const { t, formatMoney } = useI18n();
  const dash = t("balance-unknown-dash");

  const [hoveredTreatment, setHoveredTreatment] = useState<RetirementTaxTreatment | null>(null);
  const [prevLockEpoch, setPrevLockEpoch] = useState(lockEpoch);

  if (prevLockEpoch !== lockEpoch) {
    setPrevLockEpoch(lockEpoch);
    if (hoveredTreatment !== null) {
      setHoveredTreatment(null);
    }
  }

  const summary = useMemo(
    () => computeRetirementTaxMix(rows, reportingCurrency, today),
    [reportingCurrency, rows, today],
  );

  if (!summary.hasData) {
    return null;
  }

  const barSegments = summary.segments.filter(
    (seg) => seg.shareBps !== null && seg.shareBps > 0n,
  );

  const highlightedTreatment: RetirementTaxTreatment | null =
    activeTreatment !== "all" ? activeTreatment : hoveredTreatment;

  const trackAriaLabel = maskAmounts
    ? t("ret-tax-mix-masked-note")
    : `${t("ret-tax-mix-title")}: ${barSegments
        .map((seg) => `${t(TREATMENT_LABEL_KEYS[seg.treatment])} ${formatShareBps(seg.shareBps!)}`)
        .join(", ")}`;

  const handleToggleTreatment = (treatment: RetirementTaxTreatment) => {
    if (!onSelectTreatment) {
      return;
    }
    onSelectTreatment(activeTreatment === treatment ? "all" : treatment);
  };

  return (
    <section
      className="ret-tax-mix-bar"
      aria-label={t("ret-tax-mix-aria")}
      data-testid="ret-tax-mix-bar"
      data-masked={maskAmounts ? "true" : "false"}
      data-active-treatment={activeTreatment}
    >
      <div className="ret-tax-mix-header">
        <div className="ret-tax-mix-title-group">
          <strong className="ret-tax-mix-title">{t("ret-tax-mix-title")}</strong>
          <span className="tag-badge mono-num" data-testid="ret-tax-mix-open-count">
            {t("ret-kpi-accounts-counted", { count: summary.totalOpenAccounts })}
          </span>
        </div>
        <div className="ret-tax-mix-header-meta">
          {maskAmounts && (
            <span className="ret-tax-mix-masked-note" data-testid="ret-tax-mix-masked-note">
              {t("ret-tax-mix-masked-note")}
            </span>
          )}
          {summary.totalExcludedAccounts > 0 && (
            <span
              className="status-badge status-badge--aging mono-num"
              data-testid="ret-tax-mix-excluded"
            >
              {t("ret-tax-mix-excluded", { count: summary.totalExcludedAccounts })}
            </span>
          )}
        </div>
      </div>

      {barSegments.length > 0 && (
        <div
          className="ret-tax-mix-track"
          role="img"
          aria-label={trackAriaLabel}
          data-testid="ret-tax-mix-track"
        >
          {maskAmounts ? (
            <div
              className="ret-tax-mix-seg ret-tax-mix-seg--masked"
              style={{ width: "100%" }}
              data-testid="ret-tax-mix-seg-masked"
            />
          ) : (
            barSegments.map((seg) => {
              const label = t(TREATMENT_LABEL_KEYS[seg.treatment]);
              const pctText = formatShareBps(seg.shareBps!);
              const isActive = highlightedTreatment === seg.treatment;
              const isDim = highlightedTreatment !== null && !isActive;
              const amountText =
                seg.amountMinor !== null
                  ? formatMoney(seg.amountMinor.toString(), reportingCurrency, reportingScale)
                  : dash;
              return (
                <div
                  key={seg.treatment}
                  className={[
                    "ret-tax-mix-seg",
                    onSelectTreatment ? "ret-tax-mix-seg--interactive" : "",
                    isActive ? "ret-tax-mix-seg--active" : "",
                    isDim ? "ret-tax-mix-seg--dim" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  style={{
                    width: formatBpsAsCssPercent(seg.shareBps!),
                    backgroundColor: seg.colorVar,
                  }}
                  title={`${label}: ${amountText} (${pctText})`}
                  data-testid={`ret-tax-mix-seg-${seg.treatment}`}
                  data-treatment={seg.treatment}
                  data-share-bps={seg.shareBps!.toString()}
                  data-active={isActive ? "true" : "false"}
                  onMouseEnter={() => setHoveredTreatment(seg.treatment)}
                  onMouseLeave={() =>
                    setHoveredTreatment((prev) => (prev === seg.treatment ? null : prev))
                  }
                  onClick={() => handleToggleTreatment(seg.treatment)}
                />
              );
            })
          )}
        </div>
      )}

      <div className="ret-tax-mix-legend" data-testid="ret-tax-mix-legend">
        {summary.segments.map((seg) => {
          const label = t(TREATMENT_LABEL_KEYS[seg.treatment]);
          const isSelected = activeTreatment === seg.treatment;
          const isActive = highlightedTreatment === seg.treatment;
          const amountFormatted =
            seg.amountMinor !== null
              ? formatMoney(seg.amountMinor.toString(), reportingCurrency, reportingScale)
              : dash;
          const shareFormatted = seg.shareBps !== null ? formatShareBps(seg.shareBps) : dash;

          return (
            <button
              key={seg.treatment}
              type="button"
              className={[
                "ret-tax-mix-pill",
                onSelectTreatment ? "ret-tax-mix-pill--interactive" : "",
                isActive ? "ret-tax-mix-pill--active" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              data-testid={`ret-tax-mix-pill-${seg.treatment}`}
              data-treatment={seg.treatment}
              data-active={isActive ? "true" : "false"}
              aria-pressed={isSelected}
              aria-label={t("ret-tax-mix-filter-hint", { treatment: label })}
              onMouseEnter={() => setHoveredTreatment(seg.treatment)}
              onMouseLeave={() =>
                setHoveredTreatment((prev) => (prev === seg.treatment ? null : prev))
              }
              onFocus={() => setHoveredTreatment(seg.treatment)}
              onBlur={() =>
                setHoveredTreatment((prev) => (prev === seg.treatment ? null : prev))
              }
              onClick={() => handleToggleTreatment(seg.treatment)}
            >
              <span
                className={
                  maskAmounts
                    ? "ret-tax-mix-dot ret-tax-mix-dot--masked"
                    : "ret-tax-mix-dot"
                }
                style={maskAmounts ? undefined : { backgroundColor: seg.colorVar }}
                aria-hidden="true"
              />
              <span className="ret-tax-mix-pill-label">{label}</span>
              <MaskedValue
                value={amountFormatted}
                masked={maskAmounts}
                focusable={false}
                className="mono-num ret-tax-mix-pill-amount"
                testId={`ret-tax-mix-amount-${seg.treatment}`}
              />
              {seg.shareBps !== null && (
                <MaskedPercentValue
                  value={shareFormatted}
                  maskAmounts={maskAmounts}
                  focusable={false}
                  className="ret-tax-mix-pill-pct"
                  testId={`ret-tax-mix-pct-${seg.treatment}`}
                />
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
});
