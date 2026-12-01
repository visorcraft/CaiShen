// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { parseStrictBigInt } from "@/i18n/format";
import type { ContributionRoomDto } from "@/ipc/types";
import { MaskedPercentValue, MaskedValue } from "./MaskedValue";

export interface HouseholdContributionMetrics {
  /** Exact BigInt sum of employee contributions across all rooms in reporting minor units. */
  totalContributedMinor: bigint;
  /** Exact BigInt sum of annual limits/caps across capped rooms in reporting minor units. */
  totalCapMinor: bigint;
  /** Exact BigInt sum of positive remaining room across capped rooms in reporting minor units. */
  totalRemainingMinor: bigint;
  /** Exact BigInt sum of over-cap excess across rooms exceeding their cap. */
  totalOverCapMinor: bigint;
  /**
   * Exact BigInt overall progress in basis points (`10000n = 100.00%`), computed
   * as `((totalContributedMinor * 10000n + totalCapMinor / 2n) / totalCapMinor)`
   * with half-away-from-zero rounding when `totalCapMinor > 0n`, else `null`.
   */
  overallProgressBps: bigint | null;
  /** True when at least one room has an annual cap configured. */
  hasAnyCap: boolean;
  /** True when at least one room is over its annual cap. */
  anyOverCap: boolean;
  /** Number of rooms currently over their annual cap. */
  overCapRoomCount: number;
  /** Number of capped rooms that have reached or exceeded 100% of their cap. */
  maxedRoomCount: number;
  /** Number of rooms with a configured annual cap. */
  cappedRoomCount: number;
  /** Total number of rooms evaluated. */
  totalRoomCount: number;
}

/**
 * Pure exact-BigInt aggregation of household contribution rooms for the active
 * reporting currency. Never uses JS floating-point arithmetic.
 */
export function computeHouseholdContributionMetrics(
  rooms: readonly ContributionRoomDto[],
): HouseholdContributionMetrics {
  let totalContributedMinor = 0n;
  let totalCapMinor = 0n;
  let totalRemainingMinor = 0n;
  let totalOverCapMinor = 0n;
  let overCapRoomCount = 0;
  let maxedRoomCount = 0;
  let cappedRoomCount = 0;

  for (const room of rooms) {
    const used = parseStrictBigInt(room.employee_used_minor) ?? 0n;
    totalContributedMinor += used;

    const limit =
      room.limit_amount_minor != null ? parseStrictBigInt(room.limit_amount_minor) : null;

    if (limit !== null && limit >= 0n) {
      cappedRoomCount += 1;
      totalCapMinor += limit;

      const remaining =
        room.remaining_room_minor != null
          ? (parseStrictBigInt(room.remaining_room_minor) ?? limit - used)
          : limit - used;

      if (remaining > 0n) {
        totalRemainingMinor += remaining;
      }

      const roomOverCap = room.over_limit || remaining < 0n;
      if (roomOverCap) {
        overCapRoomCount += 1;
        if (remaining < 0n) {
          totalOverCapMinor += -remaining;
        } else if (used > limit) {
          totalOverCapMinor += used - limit;
        }
      }

      const roomMaxed = room.at_100_percent || roomOverCap || (limit > 0n && used >= limit);
      if (roomMaxed) {
        maxedRoomCount += 1;
      }
    } else if (room.over_limit) {
      overCapRoomCount += 1;
    }
  }

  let overallProgressBps: bigint | null = null;
  if (totalCapMinor > 0n) {
    const isNeg = totalContributedMinor < 0n;
    const absContributed = isNeg ? -totalContributedMinor : totalContributedMinor;
    const absBps = (absContributed * 10000n + totalCapMinor / 2n) / totalCapMinor;
    overallProgressBps = isNeg && absBps > 0n ? -absBps : absBps;
  }

  return {
    totalContributedMinor,
    totalCapMinor,
    totalRemainingMinor,
    totalOverCapMinor,
    overallProgressBps,
    hasAnyCap: cappedRoomCount > 0,
    anyOverCap: overCapRoomCount > 0,
    overCapRoomCount,
    maxedRoomCount,
    cappedRoomCount,
    totalRoomCount: rooms.length,
  };
}

/**
 * Formats an exact BigInt basis-point progress value into a 1-decimal percentage
 * string (e.g. `65.0%`, `100.0%`, `107.1%`) with half-away-from-zero rounding.
 */
export function formatContributionProgressBps(bps: bigint | null, dash = "-"): string {
  if (bps === null) {
    return dash;
  }
  const isNeg = bps < 0n;
  const absBps = isNeg ? -bps : bps;
  const absTenths = (absBps + 5n) / 10n;
  const whole = absTenths / 10n;
  const frac = absTenths % 10n;
  const sign = isNeg && absTenths > 0n ? "-" : "";
  return `${sign}${whole.toString()}.${frac.toString()}%`;
}

/**
 * Converts exact progress basis points to a clamped [0, 100] visual fill
 * percentage with 0.1% precision.
 */
export function clampContributionFillPercent(bps: bigint | null): number {
  if (bps === null || bps <= 0n) {
    return 0;
  }
  if (bps >= 10000n) {
    return 100;
  }
  const tenths = (bps * 10n + 50n) / 100n;
  return Number(tenths) / 10;
}

export interface ContributionsHeaderKpiProps {
  rooms: readonly ContributionRoomDto[];
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
}

export const ContributionsHeaderKpi = memo(function ContributionsHeaderKpi({
  rooms,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
}: ContributionsHeaderKpiProps) {
  const { t, formatMoney } = useI18n();
  const dash = t("balance-unknown-dash");

  const metrics = useMemo(() => computeHouseholdContributionMetrics(rooms), [rooms]);

  const formattedContributed = formatMoney(
    metrics.totalContributedMinor.toString(),
    reportingCurrency,
    reportingScale,
  );
  const formattedCap = metrics.hasAnyCap
    ? formatMoney(metrics.totalCapMinor.toString(), reportingCurrency, reportingScale)
    : dash;
  const formattedRemaining = metrics.hasAnyCap
    ? formatMoney(metrics.totalRemainingMinor.toString(), reportingCurrency, reportingScale)
    : dash;
  const formattedProgress = formatContributionProgressBps(metrics.overallProgressBps, dash);
  const fillPercent = clampContributionFillPercent(metrics.overallProgressBps);

  const remainingCardClass =
    !maskAmounts && metrics.anyOverCap ? "kpi-card kpi-card--stale" : "kpi-card";

  const progressTone: "fresh" | "info" | "stale" = metrics.anyOverCap
    ? "stale"
    : metrics.overallProgressBps !== null && metrics.overallProgressBps >= 10000n
      ? "fresh"
      : "info";

  const progressCardClass =
    maskAmounts || metrics.overallProgressBps === null
      ? "kpi-card"
      : `kpi-card kpi-card--${progressTone}`;

  const maxedText =
    metrics.cappedRoomCount > 0
      ? t("contrib-kpi-rooms-maxed", {
          maxed: metrics.maxedRoomCount,
          total: metrics.cappedRoomCount,
        })
      : t("contrib-kpi-no-caps");

  return (
    <section
      className="kpi-strip contrib-kpi-strip"
      data-testid="contrib-kpi-strip"
      aria-label={t("contrib-kpi-aria")}
    >
      <div className="kpi-card" data-testid="contrib-kpi-contributed">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("contrib-kpi-contributed")}</span>
        </div>
        <MaskedValue
          as="div"
          value={formattedContributed}
          masked={maskAmounts}
          className="kpi-card-value mono-num"
          testId="contrib-kpi-contributed-value"
        />
      </div>

      <div className="kpi-card" data-testid="contrib-kpi-cap">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("contrib-kpi-cap")}</span>
        </div>
        <MaskedValue
          as="div"
          value={formattedCap}
          masked={maskAmounts && metrics.hasAnyCap}
          className="kpi-card-value mono-num"
          testId="contrib-kpi-cap-value"
        />
      </div>

      <div className={remainingCardClass} data-testid="contrib-kpi-remaining">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("contrib-kpi-remaining")}</span>
          {!maskAmounts && metrics.anyOverCap && (
            <span
              className="kpi-tone-badge kpi-tone-badge--stale"
              data-testid="contrib-kpi-over-cap-pill"
            >
              {t("contrib-kpi-over-cap-pill", { count: metrics.overCapRoomCount })}
            </span>
          )}
        </div>
        <MaskedValue
          as="div"
          value={formattedRemaining}
          masked={maskAmounts && metrics.hasAnyCap}
          className="kpi-card-value mono-num"
          testId="contrib-kpi-remaining-value"
        />
      </div>

      <div className={progressCardClass} data-testid="contrib-kpi-progress">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("contrib-kpi-progress")}</span>
          <MaskedValue
            value={maxedText}
            masked={maskAmounts && metrics.cappedRoomCount > 0}
            className="field-hint"
            testId="contrib-kpi-maxed-count"
          />
        </div>
        <MaskedPercentValue
          as="div"
          value={formattedProgress}
          maskAmounts={maskAmounts && metrics.overallProgressBps !== null}
          className="kpi-card-value"
          testId="contrib-kpi-progress-value"
        />
        {maskAmounts ? (
          <div
            className="util-meter util-meter--masked"
            data-testid="contrib-household-bar"
            data-util-masked="true"
          >
            <div
              className="util-meter-track util-meter-track--masked"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={t("contrib-kpi-progress-aria")}
            >
              <div
                className="util-meter-fill util-meter-fill--masked"
                style={{ width: "0%" }}
              />
            </div>
          </div>
        ) : (
          <div
            className="util-meter"
            data-testid="contrib-household-bar"
            data-util-tone={progressTone}
          >
            <div
              className="util-meter-track"
              role="progressbar"
              aria-valuenow={fillPercent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuetext={formattedProgress}
              aria-label={t("contrib-kpi-progress-aria")}
            >
              <div
                className={`util-meter-fill util-meter-fill--${progressTone}`}
                style={{ width: `${fillPercent}%` }}
              />
            </div>
          </div>
        )}
      </div>
    </section>
  );
});
