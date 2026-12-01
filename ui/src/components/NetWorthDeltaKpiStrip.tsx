// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { parseStrictBigInt } from "@/i18n/format";
import type { SnapshotDto } from "@/ipc/types";
import { MaskedMoneyValue, MaskedValue } from "./MaskedValue";

export interface NetWorthDeltaMetric {
  /** Exact BigInt delta in minor units (`current - baseline`). */
  deltaMinor: bigint;
  /** Exact BigInt percentage change in basis points (100n = 1.00%), or null if baseline is 0n. */
  pctBps: bigint | null;
  /** Baseline snapshot value in minor units. */
  baselineMinor: bigint;
  /** Civil date (`YYYY-MM-DD`) of the baseline snapshot. */
  baselineDate: string;
}

export interface NetWorthAllTimeHighMetric {
  /** Peak net worth in minor units across all snapshots and current value. */
  peakMinor: bigint;
  /** Civil date (`YYYY-MM-DD`) when the peak was reached. */
  peakDate: string;
  /** True when the current/latest net worth is at or above the all-time high. */
  isAtPeak: boolean;
  /** Signed delta below peak (`current - peak`, `<= 0n`). */
  deltaFromPeakMinor: bigint;
  /** Signed percentage below peak in basis points (`<= 0n`), or null if peak is 0n. */
  deltaFromPeakPctBps: bigint | null;
}

export interface NetWorthDeltas {
  vsPrior: NetWorthDeltaMetric | null;
  ytd: NetWorthDeltaMetric | null;
  allTimeHigh: NetWorthAllTimeHighMetric | null;
}

interface ParsedSnapshot {
  id: number;
  asOf: string;
  totalMinor: bigint;
}

/**
 * Computes exact BigInt percentage change in basis points (100n = 1.00%)
 * with half-away-from-zero rounding and `abs(denom)` so negative-to-positive
 * transitions remain sensible and division by zero never occurs.
 */
export function computeDeltaPctBps(delta: bigint, denom: bigint): bigint | null {
  if (denom === 0n) {
    return null;
  }
  const absDenom = denom < 0n ? -denom : denom;
  const absDelta = delta < 0n ? -delta : delta;
  const absBps = (absDelta * 10000n + absDenom / 2n) / absDenom;
  return delta < 0n ? -absBps : absBps;
}

/**
 * Formats an exact BigInt basis-point delta into a signed 1-decimal percentage
 * string (e.g. `+4.5%`, `-1.2%`, `0.0%`) using pure BigInt arithmetic.
 */
export function formatDeltaPctBps(pctBps: bigint, deltaMinor?: bigint): string {
  const isNeg = pctBps < 0n || (pctBps === 0n && deltaMinor !== undefined && deltaMinor < 0n);
  const isPos = pctBps > 0n || (pctBps === 0n && deltaMinor !== undefined && deltaMinor > 0n);
  const absBps = pctBps < 0n ? -pctBps : pctBps;
  const absTenths = (absBps + 5n) / 10n;
  const whole = absTenths / 10n;
  const frac = absTenths % 10n;
  const sign = isPos ? "+" : isNeg ? "-" : "";
  return `${sign}${whole.toString()}.${frac.toString()}%`;
}

function extractYear(isoDate: string): number | null {
  const match = /^(\d{4})-\d{2}-\d{2}$/.exec(isoDate.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  return Number.isInteger(year) ? year : null;
}

/**
 * Computes exact BigInt period-over-period Net Worth deltas:
 * - `vsPrior`: comparison against the most recent prior snapshot.
 * - `ytd`: comparison against the latest snapshot `<= (year - 1)-12-31`,
 *   falling back to the earliest snapshot on or after `year-01-01`.
 * - `allTimeHigh`: maximum net worth across all snapshots and `currentNetWorthMinor`.
 */
export function computeNetWorthDeltas(
  currentNetWorthMinor: bigint | null,
  snapshots: readonly SnapshotDto[],
  todayIso: string,
): NetWorthDeltas {
  const sorted: ParsedSnapshot[] = [];
  for (const snap of snapshots) {
    const parsed = parseStrictBigInt(snap.total_minor);
    if (parsed === null) {
      continue;
    }
    sorted.push({
      id: snap.id,
      asOf: snap.as_of,
      totalMinor: parsed,
    });
  }

  sorted.sort((a, b) => (a.asOf === b.asOf ? a.id - b.id : a.asOf.localeCompare(b.asOf)));

  const latestSnap = sorted.length > 0 ? sorted[sorted.length - 1]! : null;
  const effectiveCurrentMinor =
    currentNetWorthMinor !== null ? currentNetWorthMinor : (latestSnap?.totalMinor ?? null);
  const effectiveCurrentDate =
    currentNetWorthMinor !== null ? todayIso : (latestSnap?.asOf ?? null);

  // 1. vs. Prior Snapshot
  let vsPrior: NetWorthDeltaMetric | null = null;
  if (effectiveCurrentMinor !== null && sorted.length > 0) {
    let priorSnap: ParsedSnapshot | null = null;
    if (currentNetWorthMinor !== null) {
      // Find the most recent snapshot strictly before todayIso.
      for (let i = sorted.length - 1; i >= 0; i -= 1) {
        if (sorted[i]!.asOf < todayIso) {
          priorSnap = sorted[i]!;
          break;
        }
      }
      // If all snapshots are on or after todayIso and there are 2+, compare against second-to-last.
      if (!priorSnap && sorted.length >= 2) {
        priorSnap = sorted[sorted.length - 2]!;
      }
    } else if (sorted.length >= 2) {
      priorSnap = sorted[sorted.length - 2]!;
    }

    if (priorSnap) {
      const deltaMinor = effectiveCurrentMinor - priorSnap.totalMinor;
      vsPrior = {
        deltaMinor,
        pctBps: computeDeltaPctBps(deltaMinor, priorSnap.totalMinor),
        baselineMinor: priorSnap.totalMinor,
        baselineDate: priorSnap.asOf,
      };
    }
  }

  // 2. YTD Change
  let ytd: NetWorthDeltaMetric | null = null;
  const refYear =
    extractYear(todayIso) ?? (latestSnap ? extractYear(latestSnap.asOf) : null);

  if (effectiveCurrentMinor !== null && sorted.length > 0 && refYear !== null) {
    const prevYearEnd = `${String(refYear - 1).padStart(4, "0")}-12-31`;
    const yearStart = `${String(refYear).padStart(4, "0")}-01-01`;
    const yearEnd = `${String(refYear).padStart(4, "0")}-12-31`;

    // Prefer the most recent snapshot <= (year - 1)-12-31.
    let ytdBaseline: ParsedSnapshot | null = null;
    for (let i = sorted.length - 1; i >= 0; i -= 1) {
      if (sorted[i]!.asOf <= prevYearEnd) {
        ytdBaseline = sorted[i]!;
        break;
      }
    }

    // Else fall back to the earliest snapshot in the current year.
    if (!ytdBaseline) {
      for (let i = 0; i < sorted.length; i += 1) {
        const snap = sorted[i]!;
        if (snap.asOf >= yearStart && snap.asOf <= yearEnd) {
          ytdBaseline = snap;
          break;
        }
      }
    }

    if (ytdBaseline) {
      const hasDistinctComparison =
        currentNetWorthMinor !== null
          ? ytdBaseline.asOf < todayIso
          : latestSnap !== null &&
            (ytdBaseline.id !== latestSnap.id || ytdBaseline.asOf < latestSnap.asOf);

      if (hasDistinctComparison) {
        const deltaMinor = effectiveCurrentMinor - ytdBaseline.totalMinor;
        ytd = {
          deltaMinor,
          pctBps: computeDeltaPctBps(deltaMinor, ytdBaseline.totalMinor),
          baselineMinor: ytdBaseline.totalMinor,
          baselineDate: ytdBaseline.asOf,
        };
      }
    }
  }

  // 3. All-Time High
  let allTimeHigh: NetWorthAllTimeHighMetric | null = null;
  if (sorted.length > 0 || currentNetWorthMinor !== null) {
    let peakMinor: bigint | null = null;
    let peakDate = effectiveCurrentDate ?? todayIso;

    for (const snap of sorted) {
      if (peakMinor === null || snap.totalMinor >= peakMinor) {
        peakMinor = snap.totalMinor;
        peakDate = snap.asOf;
      }
    }

    if (currentNetWorthMinor !== null) {
      if (peakMinor === null || currentNetWorthMinor >= peakMinor) {
        peakMinor = currentNetWorthMinor;
        peakDate = todayIso;
      }
    }

    if (peakMinor !== null && effectiveCurrentMinor !== null) {
      const isAtPeak = effectiveCurrentMinor >= peakMinor;
      const deltaFromPeakMinor = isAtPeak ? 0n : effectiveCurrentMinor - peakMinor;
      const deltaFromPeakPctBps = isAtPeak
        ? 0n
        : computeDeltaPctBps(deltaFromPeakMinor, peakMinor);
      allTimeHigh = {
        peakMinor,
        peakDate,
        isAtPeak,
        deltaFromPeakMinor,
        deltaFromPeakPctBps,
      };
    }
  }

  return { vsPrior, ytd, allTimeHigh };
}

function deltaToneClass(delta: bigint): "nw-delta--up" | "nw-delta--down" | "nw-delta--flat" {
  if (delta > 0n) return "nw-delta--up";
  if (delta < 0n) return "nw-delta--down";
  return "nw-delta--flat";
}

function deltaBadgeToneClass(delta: bigint): string {
  if (delta > 0n) return "kpi-tone-badge kpi-tone-badge--fresh";
  if (delta < 0n) return "kpi-tone-badge kpi-tone-badge--stale";
  return "kpi-tone-badge";
}

export interface NetWorthDeltaKpiStripProps {
  currentNetWorthMinor: bigint | null;
  snapshots: readonly SnapshotDto[];
  todayIso: string;
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
}

export const NetWorthDeltaKpiStrip = memo(function NetWorthDeltaKpiStrip({
  currentNetWorthMinor,
  snapshots,
  todayIso,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
}: NetWorthDeltaKpiStripProps) {
  const { t, formatMoney, formatDate } = useI18n();
  const dash = t("balance-unknown-dash");

  const deltas = useMemo(
    () => computeNetWorthDeltas(currentNetWorthMinor, snapshots, todayIso),
    [currentNetWorthMinor, snapshots, todayIso],
  );

  const formatSignedMoney = (minor: bigint): string => {
    const formatted = formatMoney(minor.toString(), reportingCurrency, reportingScale);
    return minor > 0n ? `+${formatted}` : formatted;
  };

  const renderDeltaCard = (
    metric: NetWorthDeltaMetric | null,
    label: string,
    testId: string,
  ) => {
    const toneClass = metric && !maskAmounts ? deltaToneClass(metric.deltaMinor) : "nw-delta--flat";
    const valueClass = ["kpi-card-value", "mono-num", toneClass].filter(Boolean).join(" ");

    const pctText =
      metric && metric.pctBps !== null
        ? formatDeltaPctBps(metric.pctBps, metric.deltaMinor)
        : null;

    const badgeClass = metric
      ? [maskAmounts ? "kpi-tone-badge" : deltaBadgeToneClass(metric.deltaMinor), "mono-num"]
          .filter(Boolean)
          .join(" ")
      : "";

    return (
      <div className="kpi-card" data-testid={testId}>
        <div className="kpi-card-header">
          <span className="kpi-card-label">{label}</span>
          {metric && pctText !== null && (
            <MaskedValue
              value={pctText}
              masked={maskAmounts}
              className={badgeClass}
              testId={`${testId}-pct`}
            />
          )}
        </div>
        {metric ? (
          <MaskedValue
            as="div"
            value={formatSignedMoney(metric.deltaMinor)}
            masked={maskAmounts}
            className={valueClass}
            testId={`${testId}-value`}
          />
        ) : (
          <div className={valueClass} data-testid={`${testId}-value`}>
            {dash}
          </div>
        )}
        <div className="kpi-card-sub" data-testid={`${testId}-sub`}>
          {metric
            ? t("nw-kpi-since-date", { date: formatDate(metric.baselineDate) })
            : t("nw-kpi-needs-history")}
        </div>
      </div>
    );
  };

  const ath = deltas.allTimeHigh;

  const athFromPeakText =
    ath && !ath.isAtPeak
      ? ath.deltaFromPeakPctBps !== null
        ? `${formatSignedMoney(ath.deltaFromPeakMinor)} (${formatDeltaPctBps(ath.deltaFromPeakPctBps, ath.deltaFromPeakMinor)})`
        : formatSignedMoney(ath.deltaFromPeakMinor)
      : null;

  return (
    <section
      data-testid="nw-delta-kpi-strip"
      className="kpi-strip nw-delta-kpi-strip"
      aria-label={t("nw-kpi-aria")}
    >
      {renderDeltaCard(deltas.vsPrior, t("nw-kpi-vs-prior"), "nw-kpi-vs-prior")}
      {renderDeltaCard(deltas.ytd, t("nw-kpi-ytd"), "nw-kpi-ytd")}

      <div
        className={!maskAmounts && ath?.isAtPeak ? "kpi-card kpi-card--fresh" : "kpi-card"}
        data-testid="nw-kpi-ath"
      >
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("nw-kpi-ath")}</span>
          {!maskAmounts && ath?.isAtPeak && (
            <span
              className="kpi-tone-badge kpi-tone-badge--fresh"
              data-testid="nw-kpi-ath-badge"
            >
              {t("nw-kpi-at-peak")}
            </span>
          )}
        </div>
        {ath ? (
          <MaskedMoneyValue
            as="div"
            valueMinor={ath.peakMinor.toString()}
            currency={reportingCurrency}
            scale={reportingScale}
            maskAmounts={maskAmounts}
            className="kpi-card-value"
            testId="nw-kpi-ath-value"
          />
        ) : (
          <div className="kpi-card-value mono-num" data-testid="nw-kpi-ath-value">
            {dash}
          </div>
        )}
        <div className="kpi-card-sub" data-testid="nw-kpi-ath-sub">
          {ath ? (
            <>
              <span data-testid="nw-kpi-ath-date">{formatDate(ath.peakDate)}</span>
              {!maskAmounts && athFromPeakText !== null && (
                <MaskedValue
                  value={t("nw-kpi-from-peak", { delta: athFromPeakText })}
                  masked={maskAmounts}
                  className="nw-delta--down mono-num"
                  testId="nw-kpi-ath-from-peak"
                />
              )}
            </>
          ) : (
            t("nw-kpi-needs-history")
          )}
        </div>
      </div>
    </section>
  );
});
