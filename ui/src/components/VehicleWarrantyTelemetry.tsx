// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { civilDaysBetween, formatInteger } from "@/i18n/format";

export type WarrantyMileageTone = "fresh" | "aging" | "stale";
export type WarrantyExpiryStatus = "expired" | "urgent" | "soon" | "active";

export interface VehicleWarrantyMileageMetrics {
  odometerMiles: number;
  warrantyMiles: number;
  usageBps: bigint;
  usagePct: number;
  fillPct: number;
  remainingMiles: number;
  overMiles: number;
  isOver: boolean;
  tone: WarrantyMileageTone;
}

export interface VehicleWarrantyExpiryMetrics {
  daysRemaining: number;
  status: WarrantyExpiryStatus;
}

export interface VehicleWarrantyMetrics {
  mileage: VehicleWarrantyMileageMetrics | null;
  expiry: VehicleWarrantyExpiryMetrics | null;
}

const WARRANTY_EXPIRY_SOON_DAYS = 60;
/** Mileage strictly below this percent of the cap is fresh. */
const WARRANTY_MILEAGE_FRESH_BELOW_PERCENT = 75n;
/** Mileage at or below this percent of the cap, and not fresh, is aging. */
const WARRANTY_MILEAGE_AGING_MAX_PERCENT = 90n;

/**
 * Pure helper computing vehicle warranty mileage usage metrics (exact BigInt
 * integer arithmetic) and strict UTC civil-date expiration countdown.
 *
 * Mileage tones:
 * - `< 75%` -> `"fresh"`
 * - `75%..=90%` -> `"aging"`
 * - `> 90%` (including `>= 100%`) -> `"stale"`
 *
 * Expiration statuses (strict UTC `civilDaysBetween(todayIso, warrantyEndsOn)`):
 * - `< 0` -> `"expired"`
 * - `0` -> `"urgent"`
 * - `1..=60` -> `"soon"`
 * - `> 60` -> `"active"`
 */
export function computeVehicleWarrantyMetrics(
  odometerMiles: number | null,
  warrantyMiles: number | null,
  warrantyEndsOn: string | null,
  todayIso: string,
): VehicleWarrantyMetrics {
  let mileage: VehicleWarrantyMileageMetrics | null = null;
  if (
    odometerMiles !== null &&
    warrantyMiles !== null &&
    Number.isFinite(odometerMiles) &&
    Number.isFinite(warrantyMiles) &&
    odometerMiles >= 0 &&
    warrantyMiles > 0
  ) {
    const odoInt = Math.trunc(odometerMiles);
    const capInt = Math.trunc(warrantyMiles);
    if (capInt > 0) {
      const odoBig = BigInt(odoInt);
      const capBig = BigInt(capInt);
      const usageBps = (odoBig * 20000n + capBig) / (capBig * 2n);
      const usagePct = Number((odoBig * 200n + capBig) / (capBig * 2n));
      const fillPct = Math.min(100, Math.max(0, usagePct));
      const remainingMiles = Math.max(0, capInt - odoInt);
      const overMiles = Math.max(0, odoInt - capInt);
      const isOver = odoInt > capInt;

      let tone: WarrantyMileageTone;
      if (odoBig * 100n < capBig * WARRANTY_MILEAGE_FRESH_BELOW_PERCENT) {
        tone = "fresh";
      } else if (odoBig * 100n <= capBig * WARRANTY_MILEAGE_AGING_MAX_PERCENT) {
        tone = "aging";
      } else {
        tone = "stale";
      }

      mileage = {
        odometerMiles: odoInt,
        warrantyMiles: capInt,
        usageBps,
        usagePct,
        fillPct,
        remainingMiles,
        overMiles,
        isOver,
        tone,
      };
    }
  }

  let expiry: VehicleWarrantyExpiryMetrics | null = null;
  if (warrantyEndsOn && todayIso) {
    const daysRemaining = civilDaysBetween(todayIso, warrantyEndsOn);
    if (daysRemaining !== null) {
      let status: WarrantyExpiryStatus;
      if (daysRemaining < 0) {
        status = "expired";
      } else if (daysRemaining === 0) {
        status = "urgent";
      } else if (daysRemaining <= WARRANTY_EXPIRY_SOON_DAYS) {
        status = "soon";
      } else {
        status = "active";
      }
      expiry = { daysRemaining, status };
    }
  }

  return { mileage, expiry };
}

function expiryStatusToBadgeClass(status: WarrantyExpiryStatus): string {
  switch (status) {
    case "expired":
    case "urgent":
      return "badge--stale";
    case "soon":
      return "badge--aging";
    case "active":
      return "badge--fresh";
  }
}

export interface VehicleWarrantyTelemetryProps {
  warrantyName?: string;
  odometerMiles: number | null | undefined;
  warrantyMiles: number | null | undefined;
  warrantyEndsOn: string | null | undefined;
  today: string;
  compact?: boolean;
  testIdPrefix?: string;
}

export const VehicleWarrantyTelemetry = memo(function VehicleWarrantyTelemetry({
  warrantyName,
  odometerMiles,
  warrantyMiles,
  warrantyEndsOn,
  today,
  compact = false,
  testIdPrefix,
}: VehicleWarrantyTelemetryProps) {
  const { locale, t, formatDate } = useI18n();

  const metrics = computeVehicleWarrantyMetrics(
    odometerMiles ?? null,
    warrantyMiles ?? null,
    warrantyEndsOn ?? null,
    today,
  );

  if (!metrics.mileage && !metrics.expiry) {
    return null;
  }

  const mileage = metrics.mileage;
  const expiry = metrics.expiry;

  const milesRatioLabel = mileage
    ? t("veh-warranty-miles-ratio", {
        current: formatInteger(locale, mileage.odometerMiles),
        cap: formatInteger(locale, mileage.warrantyMiles),
      })
    : "";

  const milesStatusLabel = mileage
    ? mileage.isOver
      ? t("veh-warranty-miles-over", {
          miles: formatInteger(locale, mileage.overMiles),
        })
      : t("veh-warranty-miles-left", {
          miles: formatInteger(locale, mileage.remainingMiles),
        })
    : "";

  const milesAriaLabel = warrantyName
    ? t("veh-warranty-miles-aria-named", { name: warrantyName })
    : t("veh-warranty-miles-aria");

  const milesReadoutFull = mileage ? `${milesRatioLabel} · ${milesStatusLabel}` : "";

  const expiryLabel = expiry
    ? expiry.status === "expired"
      ? t("veh-warranty-expired")
      : expiry.status === "urgent"
        ? t("veh-warranty-expires-today")
        : t("veh-warranty-expires-in-days", { days: expiry.daysRemaining })
    : "";

  const expiryClassName = expiry
    ? compact
      ? `promo-countdown-pill ${expiryStatusToBadgeClass(expiry.status)} promo-countdown-pill--${expiry.status} promo-countdown-pill--compact`
      : `promo-countdown-pill ${expiryStatusToBadgeClass(expiry.status)} promo-countdown-pill--${expiry.status}`
    : "";

  return (
    <div
      className={
        compact
          ? "vehicle-warranty-telemetry vehicle-warranty-telemetry--compact"
          : "vehicle-warranty-telemetry"
      }
      data-testid={testIdPrefix}
    >
      {mileage && (
        <div
          className={
            compact
              ? "util-meter util-meter--compact vehicle-warranty-meter"
              : "util-meter vehicle-warranty-meter"
          }
          title={milesReadoutFull}
        >
          <div className="util-meter-header vehicle-warranty-meta">
            <span
              className={
                mileage.isOver
                  ? "util-meter-value mono-num util-meter-value--over"
                  : "util-meter-value mono-num"
              }
            >
              {compact ? milesStatusLabel : milesReadoutFull}
            </span>
          </div>
          <div
            className="util-meter-track"
            role="progressbar"
            aria-valuenow={mileage.fillPct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuetext={milesReadoutFull}
            aria-label={milesAriaLabel}
            data-testid={testIdPrefix ? `${testIdPrefix}-miles-bar` : undefined}
            data-warranty-tone={mileage.tone}
            data-warranty-over={mileage.isOver ? "true" : "false"}
          >
            <div
              className={`util-meter-fill util-meter-fill--${mileage.tone}`}
              style={{ width: `${mileage.fillPct}%` }}
            />
          </div>
        </div>
      )}

      {expiry && (
        <span
          className={expiryClassName}
          title={warrantyEndsOn ? formatDate(warrantyEndsOn) : undefined}
          data-testid={testIdPrefix ? `${testIdPrefix}-expiry-pill` : undefined}
          data-warranty-expiry-status={expiry.status}
          data-warranty-expiry-days={String(expiry.daysRemaining)}
        >
          {expiryLabel}
        </span>
      )}
    </div>
  );
});
