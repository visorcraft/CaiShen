// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { civilDaysBetween, formatInteger, parseStrictBigInt } from "@/i18n/format";
import type { LoyaltyActivityDto, LoyaltyProgramDto } from "@/ipc/types";
import { LOYALTY_EXPIRY_SOON_DAYS } from "./LoyaltyExpiryCountdownPill";
import { MaskedValue } from "./MaskedValue";

export type LoyaltyCategory = "airline" | "hotel" | "bank" | "other";

export interface LoyaltyCategoryCounts {
  airline: number;
  hotel: number;
  bank: number;
  other: number;
}

export interface LoyaltyTopProgram {
  id: number;
  name: string;
  balance: bigint;
  unit: string;
}

export interface LoyaltyKpiMetrics {
  totalPrograms: number;
  categoryCounts: LoyaltyCategoryCounts;
  /** Exact BigInt sum of known points/miles balances across programs (null when none known). */
  totalPoints: bigint | null;
  knownBalanceCount: number;
  unknownBalanceCount: number;
  /** Programs with strict UTC `civilDaysBetween(todayIso, next_expiration_on)` in `0..=60`. */
  expiringSoonCount: number;
  /** Programs with strict UTC `civilDaysBetween(todayIso, next_expiration_on) < 0`. */
  expiredCount: number;
  /** Program with highest known BigInt balance (null when none known). */
  topProgram: LoyaltyTopProgram | null;
}

/**
 * Classifies a `LoyaltyProgramDto.kind` (or arbitrary category string) into one of the
 * four display categories: `"airline"`, `"hotel"`, `"bank"`, or `"other"`.
 */
export function classifyLoyaltyCategory(category: string | null | undefined): LoyaltyCategory {
  const normalized = category?.trim().toLowerCase() ?? "";
  switch (normalized) {
    case "airline":
    case "airlines":
    case "flight":
    case "flights":
    case "miles":
      return "airline";
    case "hotel":
    case "hotels":
    case "lodging":
      return "hotel";
    case "card_program":
    case "bank":
    case "bank_program":
    case "card":
    case "credit_card":
      return "bank";
    default:
      return "other";
  }
}

/**
 * Computes exact BigInt KPI metrics across loyalty programs:
 * - Category counts across airline, hotel, bank, and other.
 * - Exact BigInt sum of known points balances (unknowns excluded cleanly, never treated as 0).
 * - Strict UTC 60-day expiry window (`0 <= civilDaysBetween(todayIso, next_expiration_on) <= 60`)
 *   plus expired count (`< 0`).
 * - Top program by exact BigInt balance.
 */
export function computeLoyaltyKpis(
  programs: readonly LoyaltyProgramDto[],
  todayIso: string,
): LoyaltyKpiMetrics {
  const categoryCounts: LoyaltyCategoryCounts = {
    airline: 0,
    hotel: 0,
    bank: 0,
    other: 0,
  };

  let pointsSum = 0n;
  let knownBalanceCount = 0;
  let unknownBalanceCount = 0;
  let expiringSoonCount = 0;
  let expiredCount = 0;
  let topProgram: LoyaltyTopProgram | null = null;

  for (const program of programs) {
    const cat = classifyLoyaltyCategory(program.kind);
    categoryCounts[cat] += 1;

    const parsedBalance =
      program.balance != null ? parseStrictBigInt(program.balance) : null;
    if (parsedBalance !== null) {
      pointsSum += parsedBalance;
      knownBalanceCount += 1;
      if (topProgram === null || parsedBalance > topProgram.balance) {
        topProgram = {
          id: program.id,
          name: program.name,
          balance: parsedBalance,
          unit: program.unit,
        };
      }
    } else {
      unknownBalanceCount += 1;
    }

    if (program.next_expiration_on) {
      const daysUntilExpiry = civilDaysBetween(todayIso, program.next_expiration_on);
      if (daysUntilExpiry !== null) {
        if (daysUntilExpiry < 0) {
          expiredCount += 1;
        } else if (daysUntilExpiry <= LOYALTY_EXPIRY_SOON_DAYS) {
          expiringSoonCount += 1;
        }
      }
    }
  }

  return {
    totalPrograms: programs.length,
    categoryCounts,
    totalPoints: knownBalanceCount > 0 ? pointsSum : null,
    knownBalanceCount,
    unknownBalanceCount,
    expiringSoonCount,
    expiredCount,
    topProgram,
  };
}

export interface LoyaltyRedemptionEntryMetric {
  id: number;
  programId: number;
  points: bigint;
  /** Realized value in minor units (e.g. USD cents) parsed from an unambiguous `$amount` note, or null. */
  proceedsMinor: bigint | null;
  /** Realized cents-per-point in hundredths of a cent (e.g. `185n` -> `"1.85"`), or null. */
  cppHundredths: bigint | null;
}

export interface LoyaltyRedemptionsSummary {
  redemptionCount: number;
  /** Exact BigInt sum of redeemed/sold points (absolute magnitude). */
  totalPointsRedeemed: bigint;
  /** Number of redemption entries with a known monetary proceeds value. */
  valuedCount: number;
  /** Exact BigInt sum of realized proceeds in minor units across valued redemptions (null when none). */
  totalProceedsMinor: bigint | null;
  /** Exact BigInt sum of redeemed points across valued redemptions (denominator for weighted avg cpp). */
  valuedPointsTotal: bigint;
  /** Weighted average cents-per-point in hundredths of a cent (null when no valued redemptions). */
  averageCppHundredths: bigint | null;
  /** Per-activity metrics keyed by `LoyaltyActivityDto.id`. */
  byActivityId: ReadonlyMap<number, LoyaltyRedemptionEntryMetric>;
}

const NOTE_USD_AMOUNT_RE = /(?:^|[\s([:])\$(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d+))?(?=[\s)\],.;!?]|$)/g;
const MAX_MINOR_UNIT_SCALE = 18;
const DEFAULT_MINOR_SCALE = 2;

function resolveMinorScale(scale: number): number {
  return Number.isInteger(scale) && scale >= 0 && scale <= MAX_MINOR_UNIT_SCALE
    ? scale
    : DEFAULT_MINOR_SCALE;
}

/**
 * Extracts a single unambiguous `$amount` from an activity note into exact BigInt minor units.
 * Returns `null` if no amount is found, multiple amounts are present (ambiguous), fractional digits
 * exceed `scale`, or the parsed amount is not strictly positive.
 */
export function parseProceedsMinorFromNotes(
  notes: string | null | undefined,
  scale = DEFAULT_MINOR_SCALE,
): bigint | null {
  if (!notes) return null;
  const safeScale = resolveMinorScale(scale);
  const matches = Array.from(notes.matchAll(NOTE_USD_AMOUNT_RE));
  if (matches.length !== 1) return null;
  const match = matches[0]!;
  const wholeRaw = (match[1] ?? "").replace(/,/g, "");
  const fracRaw = match[2] ?? "";
  if (!/^\d+$/.test(wholeRaw)) return null;
  if (fracRaw.length > safeScale) return null;
  const scaleFactor = 10n ** BigInt(safeScale);
  const whole = BigInt(wholeRaw);
  const fracPadded = fracRaw.padEnd(safeScale, "0");
  const frac = safeScale > 0 && fracPadded.length > 0 ? BigInt(fracPadded) : 0n;
  const minor = whole * scaleFactor + frac;
  return minor > 0n ? minor : null;
}

/**
 * Computes exact realized cents-per-point in hundredths of a cent (e.g. `185n` = `1.85 cpp`)
 * using exact BigInt half-away-from-zero rounding. Returns `null` when `points <= 0n` or
 * `proceedsMinor <= 0n` (zero-points division safe).
 */
export function computeCentsPerPointHundredths(
  proceedsMinor: bigint,
  points: bigint,
  scale = DEFAULT_MINOR_SCALE,
): bigint | null {
  if (points <= 0n || proceedsMinor <= 0n) return null;
  const safeScale = resolveMinorScale(scale);
  let numerator = proceedsMinor * 100n;
  let denominator = points;
  if (safeScale < 2) {
    numerator *= 10n ** BigInt(2 - safeScale);
  } else if (safeScale > 2) {
    denominator *= 10n ** BigInt(safeScale - 2);
  }
  return (numerator + denominator / 2n) / denominator;
}

/**
 * Formats exact BigInt hundredths-of-a-cent (`185n`) as `"1.85"` without JS floating point math.
 */
export function formatCentsPerPointValue(cppHundredths: bigint, locale: string): string {
  const neg = cppHundredths < 0n;
  const abs = neg ? -cppHundredths : cppHundredths;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, "0");
  return `${neg ? "-" : ""}${formatInteger(locale, whole)}.${frac}`;
}

/**
 * Computes exact BigInt redeemed/sold points rollup and realized cents-per-point (`cpp`) telemetry
 * across `LoyaltyActivityDto` entries (`kind === "redeem"`).
 */
export function computeLoyaltyRedemptionsSummary(
  activities: readonly LoyaltyActivityDto[],
  options?: {
    programIds?: ReadonlySet<number>;
    scale?: number;
  },
): LoyaltyRedemptionsSummary {
  const scale = options?.scale ?? DEFAULT_MINOR_SCALE;
  const programIds = options?.programIds;
  const byActivityId = new Map<number, LoyaltyRedemptionEntryMetric>();

  let redemptionCount = 0;
  let totalPointsRedeemed = 0n;
  let valuedCount = 0;
  let proceedsSum = 0n;
  let valuedPointsTotal = 0n;

  for (const act of activities) {
    if (act.kind !== "redeem") continue;
    if (programIds && !programIds.has(act.program_id)) continue;

    const parsedDelta = parseStrictBigInt(act.delta_points);
    if (parsedDelta === null) continue;
    const points = parsedDelta < 0n ? -parsedDelta : parsedDelta;
    if (points <= 0n) continue;

    redemptionCount += 1;
    totalPointsRedeemed += points;

    const proceedsMinor = parseProceedsMinorFromNotes(act.notes, scale);
    const cppHundredths =
      proceedsMinor !== null
        ? computeCentsPerPointHundredths(proceedsMinor, points, scale)
        : null;

    if (proceedsMinor !== null) {
      valuedCount += 1;
      proceedsSum += proceedsMinor;
      valuedPointsTotal += points;
    }

    byActivityId.set(act.id, {
      id: act.id,
      programId: act.program_id,
      points,
      proceedsMinor,
      cppHundredths,
    });
  }

  const totalProceedsMinor = valuedCount > 0 ? proceedsSum : null;
  const averageCppHundredths =
    totalProceedsMinor !== null && valuedPointsTotal > 0n
      ? computeCentsPerPointHundredths(totalProceedsMinor, valuedPointsTotal, scale)
      : null;

  return {
    redemptionCount,
    totalPointsRedeemed,
    valuedCount,
    totalProceedsMinor,
    valuedPointsTotal,
    averageCppHundredths,
    byActivityId,
  };
}

export interface LoyaltyRedemptionsSummaryBarProps {
  summary: LoyaltyRedemptionsSummary;
  reportingCurrency?: string;
  reportingScale?: number;
  maskAmounts?: boolean;
}

export const LoyaltyRedemptionsSummaryBar = memo(function LoyaltyRedemptionsSummaryBar({
  summary,
  reportingCurrency = "USD",
  reportingScale = 2,
  maskAmounts = false,
}: LoyaltyRedemptionsSummaryBarProps) {
  const { locale, t, formatMoney } = useI18n();
  if (summary.redemptionCount === 0) return null;

  return (
    <div
      className="loy-redemptions-summary"
      role="region"
      aria-label={t("loy-sold-summary-aria")}
      data-testid="loy-redemptions-summary"
    >
      <span className="loy-redemptions-summary-title">{t("loy-sold-summary-title")}</span>
      <div className="loy-redemptions-summary-items">
        <span className="loy-redemptions-stat">
          <span className="loy-redemptions-stat-label">{t("loy-sold-points-label")}</span>
          <MaskedValue
            as="strong"
            value={formatInteger(locale, summary.totalPointsRedeemed)}
            masked={maskAmounts}
            className="mono-num"
            testId="loy-redemptions-points"
          />
        </span>
        <span className="loy-redemptions-count field-hint" data-testid="loy-redemptions-count">
          {t("loy-sold-count", { count: summary.redemptionCount })}
        </span>
        {summary.totalProceedsMinor !== null && (
          <span className="loy-redemptions-stat">
            <span className="loy-redemptions-stat-label">{t("loy-sold-proceeds-label")}</span>
            <MaskedValue
              as="strong"
              value={formatMoney(
                summary.totalProceedsMinor.toString(),
                reportingCurrency,
                reportingScale,
              )}
              masked={maskAmounts}
              className="mono-num"
              testId="loy-redemptions-proceeds"
            />
          </span>
        )}
        {summary.averageCppHundredths !== null && (
          <span className="loy-redemptions-stat">
            <span className="loy-redemptions-stat-label">{t("loy-cpp-label")}</span>
            <MaskedValue
              value={t("loy-cpp-value", {
                cpp: formatCentsPerPointValue(summary.averageCppHundredths, locale),
              })}
              masked={maskAmounts}
              className="loy-cpp-pill mono-num"
              testId="loy-redemptions-cpp"
            />
          </span>
        )}
      </div>
    </div>
  );
});

export interface LoyaltyKpiStripProps {
  programs: readonly LoyaltyProgramDto[];
  today: string;
  maskAmounts?: boolean;
  redemptions?: LoyaltyRedemptionsSummary;
  reportingCurrency?: string;
  reportingScale?: number;
}

export const LoyaltyKpiStrip = memo(function LoyaltyKpiStrip({
  programs,
  today,
  maskAmounts = false,
  redemptions,
  reportingCurrency = "USD",
  reportingScale = 2,
}: LoyaltyKpiStripProps) {
  const { locale, t } = useI18n();
  const dash = t("balance-unknown-dash");

  const kpis = useMemo(() => computeLoyaltyKpis(programs, today), [programs, today]);

  const expiringCardClass =
    kpis.expiredCount > 0
      ? "kpi-card kpi-card--stale"
      : kpis.expiringSoonCount > 0
        ? "kpi-card kpi-card--aging"
        : "kpi-card";

  const breakdownParts: string[] = [];
  if (kpis.categoryCounts.airline > 0) {
    breakdownParts.push(t("loy-kpi-breakdown-airline", { count: kpis.categoryCounts.airline }));
  }
  if (kpis.categoryCounts.hotel > 0) {
    breakdownParts.push(t("loy-kpi-breakdown-hotel", { count: kpis.categoryCounts.hotel }));
  }
  if (kpis.categoryCounts.bank > 0) {
    breakdownParts.push(t("loy-kpi-breakdown-bank", { count: kpis.categoryCounts.bank }));
  }
  if (kpis.categoryCounts.other > 0) {
    breakdownParts.push(t("loy-kpi-breakdown-other", { count: kpis.categoryCounts.other }));
  }

  return (
    <section
      data-testid="loy-kpi-strip"
      className="kpi-strip loy-kpi-strip"
      aria-label={t("loy-kpi-aria")}
    >
      <div className="kpi-card" data-testid="loy-kpi-programs">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("loy-kpi-programs")}</span>
        </div>
        <div className="kpi-card-value mono-num" data-testid="loy-kpi-programs-value">
          {formatInteger(locale, kpis.totalPrograms)}
        </div>
        <div className="kpi-card-sub" data-testid="loy-kpi-programs-breakdown">
          <span>
            {breakdownParts.length > 0 ? breakdownParts.join(" · ") : t("loy-kpi-programs-empty")}
          </span>
        </div>
      </div>

      <div className="kpi-card" data-testid="loy-kpi-points">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("loy-kpi-points")}</span>
        </div>
        <MaskedValue
          as="div"
          value={kpis.totalPoints !== null ? formatInteger(locale, kpis.totalPoints) : dash}
          masked={maskAmounts && kpis.totalPoints !== null}
          className="kpi-card-value mono-num"
          testId="loy-kpi-points-value"
        />
        <div className="kpi-card-sub">
          <span>{t("loy-kpi-known-count", { count: kpis.knownBalanceCount })}</span>
          {kpis.unknownBalanceCount > 0 && (
            <span className="kpi-card-excluded" data-testid="loy-kpi-unknown">
              {t("loy-kpi-unknown-count", { count: kpis.unknownBalanceCount })}
            </span>
          )}
        </div>
      </div>

      <div className={expiringCardClass} data-testid="loy-kpi-expiring">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("loy-kpi-expiring")}</span>
          {kpis.expiredCount > 0 ? (
            <span
              className="kpi-tone-badge kpi-tone-badge--stale"
              data-testid="loy-kpi-expired-badge"
            >
              {t("loy-kpi-expired-count", { count: kpis.expiredCount })}
            </span>
          ) : kpis.expiringSoonCount > 0 ? (
            <span
              className="kpi-tone-badge kpi-tone-badge--aging"
              data-testid="loy-kpi-expiring-badge"
            >
              {t("loy-kpi-expiring-due")}
            </span>
          ) : null}
        </div>
        <div className="kpi-card-value mono-num" data-testid="loy-kpi-expiring-value">
          {formatInteger(locale, kpis.expiringSoonCount)}
        </div>
        <div className="kpi-card-sub">
          {kpis.expiredCount > 0 && kpis.expiringSoonCount > 0 ? (
            <span
              className="kpi-tone-badge kpi-tone-badge--aging"
              data-testid="loy-kpi-expiring-badge"
            >
              {t("loy-kpi-expiring-due")}
            </span>
          ) : kpis.expiredCount === 0 && kpis.expiringSoonCount === 0 ? (
            <span>{t("loy-kpi-expiring-none")}</span>
          ) : null}
        </div>
      </div>

      <div className="kpi-card" data-testid="loy-kpi-top-program">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("loy-kpi-top-program")}</span>
        </div>
        <div
          className="kpi-card-value"
          data-testid="loy-kpi-top-program-value"
          title={maskAmounts ? undefined : kpis.topProgram?.name}
          style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
        >
          {kpis.topProgram ? (
            <MaskedValue value={kpis.topProgram.name} masked={maskAmounts} />
          ) : (
            dash
          )}
        </div>
        <div className="kpi-card-sub">
          {kpis.topProgram ? (
            <MaskedValue
              value={`${formatInteger(locale, kpis.topProgram.balance)} ${kpis.topProgram.unit}`}
              masked={maskAmounts}
              className="mono-num"
              testId="loy-kpi-top-program-points"
            />
          ) : (
            <span>{t("loy-kpi-top-none")}</span>
          )}
        </div>
      </div>

      {redemptions && redemptions.redemptionCount > 0 && (
        <LoyaltyRedemptionsSummaryBar
          summary={redemptions}
          reportingCurrency={reportingCurrency}
          reportingScale={reportingScale}
          maskAmounts={maskAmounts}
        />
      )}
    </section>
  );
});
