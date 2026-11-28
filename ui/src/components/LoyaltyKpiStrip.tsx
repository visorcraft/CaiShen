// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { civilDaysBetween, formatInteger, parseStrictBigInt } from "@/i18n/format";
import type { LoyaltyProgramDto } from "@/ipc/types";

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
        } else if (daysUntilExpiry <= 60) {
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

export interface LoyaltyKpiStripProps {
  programs: readonly LoyaltyProgramDto[];
  today: string;
  maskAmounts?: boolean;
}

export const LoyaltyKpiStrip = memo(function LoyaltyKpiStrip({
  programs,
  today,
  maskAmounts = false,
}: LoyaltyKpiStripProps) {
  const { locale, t } = useI18n();
  const dash = t("balance-unknown-dash");

  const kpis = useMemo(() => computeLoyaltyKpis(programs, today), [programs, today]);

  const pointsValueClass = maskAmounts
    ? "kpi-card-value mono-num amount-masked"
    : "kpi-card-value mono-num";

  const topPointsClass = maskAmounts ? "mono-num amount-masked" : "mono-num";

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
        <div className={pointsValueClass} data-testid="loy-kpi-points-value">
          {kpis.totalPoints !== null ? formatInteger(locale, kpis.totalPoints) : dash}
        </div>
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
        </div>
        <div className="kpi-card-value mono-num" data-testid="loy-kpi-expiring-value">
          {formatInteger(locale, kpis.expiringSoonCount)}
        </div>
        <div className="kpi-card-sub">
          {kpis.expiredCount > 0 && (
            <span
              className="kpi-tone-badge kpi-tone-badge--stale"
              data-testid="loy-kpi-expired-badge"
            >
              {t("loy-kpi-expired-count", { count: kpis.expiredCount })}
            </span>
          )}
          {kpis.expiringSoonCount > 0 ? (
            <span
              className="kpi-tone-badge kpi-tone-badge--aging"
              data-testid="loy-kpi-expiring-badge"
            >
              {t("loy-kpi-expiring-due")}
            </span>
          ) : (
            kpis.expiredCount === 0 && <span>{t("loy-kpi-expiring-none")}</span>
          )}
        </div>
      </div>

      <div className="kpi-card" data-testid="loy-kpi-top-program">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("loy-kpi-top-program")}</span>
        </div>
        <div
          className="kpi-card-value"
          data-testid="loy-kpi-top-program-value"
          title={kpis.topProgram?.name}
          style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
        >
          {kpis.topProgram ? kpis.topProgram.name : dash}
        </div>
        <div className="kpi-card-sub">
          {kpis.topProgram ? (
            <span className={topPointsClass} data-testid="loy-kpi-top-program-points">
              {`${formatInteger(locale, kpis.topProgram.balance)} ${kpis.topProgram.unit}`}
            </span>
          ) : (
            <span>{t("loy-kpi-top-none")}</span>
          )}
        </div>
      </div>
    </section>
  );
});
