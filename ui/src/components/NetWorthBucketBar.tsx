// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo, useState } from "react";
import type { ActiveScreen } from "@/hooks/appDefaults";
import { useI18n } from "@/i18n/I18nProvider";
import { parseStrictBigInt } from "@/i18n/format";
import type { MinorUnitsString, SnapshotBucketDto } from "@/ipc/types";
import { localizeSnapshotBucket } from "./StalenessBadge";
import { MaskedMoneyValue, MaskedPercentValue, MaskedValue } from "./MaskedValue";

export interface NetWorthBucketSource {
  readonly buckets: readonly SnapshotBucketDto[];
  readonly unallocated_minor?: MinorUnitsString | null;
}

export interface NetWorthBucketSegment {
  readonly key: string;
  readonly colorVar: string;
  readonly amountMinor: bigint;
  /** Exact share of total positive assets in integer basis points (10000n = 100.00%). */
  readonly shareBps: bigint;
  readonly targetScreen: ActiveScreen | null;
}

export interface NetWorthBucketBreakdown {
  readonly assetSegments: readonly NetWorthBucketSegment[];
  readonly totalAssetsMinor: bigint;
  /** Raw signed liability bucket total (typically <= 0n in CaiShen snapshots). */
  readonly liabilitiesMinor: bigint;
  /** Non-negative magnitude of liabilities. */
  readonly liabilitiesAbsMinor: bigint;
  /** Exact debt-to-assets ratio in basis points, or null when totalAssetsMinor <= 0n. */
  readonly debtToAssetBps: bigint | null;
  readonly hasData: boolean;
}

const CANONICAL_ASSET_BUCKETS = [
  { key: "cash", colorVar: "var(--chart-cash)", targetScreen: "bank-accounts" as ActiveScreen },
  { key: "invested", colorVar: "var(--chart-invested)", targetScreen: "investments" as ActiveScreen },
  { key: "retirement", colorVar: "var(--chart-retirement)", targetScreen: "retirement" as ActiveScreen },
  { key: "real_estate", colorVar: "var(--chart-real-estate)", targetScreen: "assets-property" as ActiveScreen },
  { key: "other_asset", colorVar: "var(--chart-other-asset)", targetScreen: "register" as ActiveScreen },
  { key: "unallocated", colorVar: "var(--chart-unallocated)", targetScreen: null },
] as const;

const LIABILITY_TARGET_SCREEN: ActiveScreen = "credit-cards";

function safeParseMinor(raw: string | null | undefined): bigint {
  if (!raw) {
    return 0n;
  }
  return parseStrictBigInt(raw) ?? 0n;
}

/**
 * Computes exact BigInt asset mix segments and debt-to-assets ratio in integer
 * basis points (100n = 1.00%, 10000n = 100.00%) with half-away-from-zero
 * rounding and zero floating-point math.
 */
export function computeNetWorthBucketBreakdown(
  source: NetWorthBucketSource | null | undefined,
): NetWorthBucketBreakdown {
  if (!source) {
    return {
      assetSegments: [],
      totalAssetsMinor: 0n,
      liabilitiesMinor: 0n,
      liabilitiesAbsMinor: 0n,
      debtToAssetBps: null,
      hasData: false,
    };
  }

  const bucketTotals = new Map<string, bigint>();
  for (const item of source.buckets) {
    const key = item.bucket.trim().toLowerCase();
    if (!key) {
      continue;
    }
    const val = safeParseMinor(item.total_minor);
    bucketTotals.set(key, (bucketTotals.get(key) ?? 0n) + val);
  }

  const unallocated = safeParseMinor(source.unallocated_minor);
  if (unallocated !== 0n) {
    bucketTotals.set("unallocated", (bucketTotals.get("unallocated") ?? 0n) + unallocated);
  }

  const liabilitiesMinor = bucketTotals.get("liability") ?? 0n;
  const liabilitiesAbsMinor = liabilitiesMinor < 0n ? -liabilitiesMinor : liabilitiesMinor;

  const rawAssets: Array<{
    key: string;
    colorVar: string;
    amountMinor: bigint;
    targetScreen: ActiveScreen | null;
  }> = [];
  const seenKeys = new Set<string>(["liability"]);

  for (const spec of CANONICAL_ASSET_BUCKETS) {
    seenKeys.add(spec.key);
    const val = bucketTotals.get(spec.key) ?? 0n;
    if (val > 0n) {
      rawAssets.push({
        key: spec.key,
        colorVar: spec.colorVar,
        amountMinor: val,
        targetScreen: spec.targetScreen,
      });
    }
  }

  for (const [key, val] of bucketTotals.entries()) {
    if (seenKeys.has(key)) {
      continue;
    }
    if (val > 0n) {
      rawAssets.push({
        key,
        colorVar: "var(--chart-other-asset)",
        amountMinor: val,
        targetScreen: null,
      });
    }
  }

  let totalAssetsMinor = 0n;
  for (const item of rawAssets) {
    totalAssetsMinor += item.amountMinor;
  }

  const assetSegments: NetWorthBucketSegment[] =
    totalAssetsMinor > 0n
      ? rawAssets.map((item) => ({
          ...item,
          shareBps: (item.amountMinor * 10000n + totalAssetsMinor / 2n) / totalAssetsMinor,
        }))
      : [];

  const debtToAssetBps =
    totalAssetsMinor > 0n
      ? (liabilitiesAbsMinor * 10000n + totalAssetsMinor / 2n) / totalAssetsMinor
      : null;

  return {
    assetSegments,
    totalAssetsMinor,
    liabilitiesMinor,
    liabilitiesAbsMinor,
    debtToAssetBps,
    hasData: assetSegments.length > 0 || liabilitiesAbsMinor > 0n,
  };
}

/**
 * Formats an exact BigInt basis-point share into a 1-decimal percentage string
 * (e.g. `42.5%`, `0.0%`, `100.0%`) using pure BigInt arithmetic.
 */
export function formatShareBps(bps: bigint): string {
  const absBps = bps < 0n ? -bps : bps;
  const tenths = (absBps + 5n) / 10n;
  const whole = tenths / 10n;
  const frac = tenths % 10n;
  const sign = bps < 0n ? "-" : "";
  return `${sign}${whole.toString()}.${frac.toString()}%`;
}

/**
 * Formats an exact BigInt basis-point share into a 2-decimal CSS width string
 * (e.g. `42.55%`) using pure BigInt arithmetic.
 */
export function formatBpsAsCssPercent(bps: bigint): string {
  const clamped = bps < 0n ? 0n : bps;
  const whole = clamped / 100n;
  const frac = clamped % 100n;
  return `${whole.toString()}.${frac.toString().padStart(2, "0")}%`;
}

export interface NetWorthBucketBarProps {
  source: NetWorthBucketSource;
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
  lockEpoch?: number;
  onNavigateToScreen?: (screen: ActiveScreen) => void;
}

export const NetWorthBucketBar = memo(function NetWorthBucketBar({
  source,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
  lockEpoch,
  onNavigateToScreen,
}: NetWorthBucketBarProps) {
  const { t, formatMoney } = useI18n();
  const [activeBucket, setActiveBucket] = useState<string | null>(null);
  const [prevLockEpoch, setPrevLockEpoch] = useState(lockEpoch);

  if (prevLockEpoch !== lockEpoch) {
    setPrevLockEpoch(lockEpoch);
    if (activeBucket !== null) {
      setActiveBucket(null);
    }
  }

  const breakdown = useMemo(() => computeNetWorthBucketBreakdown(source), [source]);

  if (!breakdown.hasData) {
    return null;
  }

  const renderAmount = (amountMinor: bigint, testId: string, focusable = true) => (
    <MaskedMoneyValue
      valueMinor={amountMinor.toString()}
      currency={reportingCurrency}
      scale={reportingScale}
      maskAmounts={maskAmounts}
      focusable={focusable}
      className="nw-bucket-pill-amount"
      testId={testId}
    />
  );

  return (
    <section
      className="nw-bucket-bar"
      data-testid="nw-bucket-bar"
      aria-label={t("nw-bucket-bar-aria")}
    >
      <div className="nw-bucket-bar-header">
        <strong className="nw-bucket-bar-title">{t("nw-bucket-bar-title")}</strong>
        {breakdown.liabilitiesAbsMinor > 0n && (
          <span
            className="nw-bucket-debt-pill mono-num"
            data-testid="nw-bucket-debt-ratio"
            data-debt-bps={maskAmounts ? undefined : (breakdown.debtToAssetBps?.toString() ?? "")}
          >
            <MaskedValue
              value={
                breakdown.debtToAssetBps !== null
                  ? t("nw-bucket-debt-ratio", { pct: formatShareBps(breakdown.debtToAssetBps) })
                  : t("nw-bucket-debt-only")
              }
              dotsText={t("nw-bucket-debt-ratio", { pct: "••••" })}
              masked={maskAmounts}
            />
          </span>
        )}
      </div>

      {breakdown.assetSegments.length > 0 && (
        <div
          className="nw-bucket-bar-track"
          data-testid="nw-bucket-bar-track"
          data-masked={maskAmounts ? "true" : undefined}
          role="presentation"
        >
          {maskAmounts ? (
            <span
              className="nw-bucket-seg nw-bucket-seg--masked"
              style={{ width: "100%" }}
              data-testid="nw-bucket-seg-masked"
              data-masked="true"
            />
          ) : (
            breakdown.assetSegments.map((seg) => {
              const label = localizeSnapshotBucket(seg.key, t);
              const pctText = formatShareBps(seg.shareBps);
              const isActive = activeBucket === seg.key;
              const isDim = activeBucket !== null && !isActive;
              const segTitle = `${label}: ${formatMoney(seg.amountMinor.toString(), reportingCurrency, reportingScale)} (${pctText})`;
              return (
                <span
                  key={seg.key}
                  className={[
                    "nw-bucket-seg",
                    isActive ? "nw-bucket-seg--active" : "",
                    isDim ? "nw-bucket-seg--dim" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  style={{
                    width: formatBpsAsCssPercent(seg.shareBps),
                    backgroundColor: seg.colorVar,
                  }}
                  data-testid={`nw-bucket-seg-${seg.key}`}
                  data-bucket={seg.key}
                  data-share-bps={seg.shareBps.toString()}
                  data-active={isActive ? "true" : "false"}
                  title={segTitle}
                  onMouseEnter={() => setActiveBucket(seg.key)}
                  onMouseLeave={() => setActiveBucket((prev) => (prev === seg.key ? null : prev))}
                />
              );
            })
          )}
        </div>
      )}

      <div className="nw-bucket-legend" data-testid="nw-bucket-legend">
        {breakdown.assetSegments.map((seg) => {
          const label = localizeSnapshotBucket(seg.key, t);
          const pctText = formatShareBps(seg.shareBps);
          const isActive = activeBucket === seg.key;
          const canNavigate = Boolean(onNavigateToScreen && seg.targetScreen);
          const pillClass = [
            "nw-bucket-pill",
            canNavigate ? "nw-bucket-pill--interactive" : "",
            isActive ? "nw-bucket-pill--active" : "",
          ]
            .filter(Boolean)
            .join(" ");

          const content = (
            <>
              <span
                className="nw-bucket-dot"
                style={{ backgroundColor: seg.colorVar }}
                aria-hidden="true"
              />
              <span className="nw-bucket-pill-label">{label}</span>
              {renderAmount(seg.amountMinor, `nw-bucket-amount-${seg.key}`, !canNavigate)}
              <MaskedPercentValue
                value={pctText}
                maskAmounts={maskAmounts}
                focusable={!canNavigate}
                className="nw-bucket-pill-pct"
                testId={`nw-bucket-pct-${seg.key}`}
              />
            </>
          );

          if (canNavigate && seg.targetScreen) {
            const target = seg.targetScreen;
            return (
              <button
                key={seg.key}
                type="button"
                className={pillClass}
                data-testid={`nw-bucket-pill-${seg.key}`}
                data-bucket={seg.key}
                data-active={isActive ? "true" : "false"}
                aria-label={
                  maskAmounts
                    ? t("nw-bucket-nav-hint", { bucket: label })
                    : `${t("nw-bucket-nav-hint", { bucket: label })} (${pctText})`
                }
                onMouseEnter={() => setActiveBucket(seg.key)}
                onMouseLeave={() => setActiveBucket((prev) => (prev === seg.key ? null : prev))}
                onFocus={() => setActiveBucket(seg.key)}
                onBlur={() => setActiveBucket((prev) => (prev === seg.key ? null : prev))}
                onClick={() => onNavigateToScreen?.(target)}
              >
                {content}
              </button>
            );
          }

          return (
            <div
              key={seg.key}
              className={pillClass}
              tabIndex={0}
              data-testid={`nw-bucket-pill-${seg.key}`}
              data-bucket={seg.key}
              data-active={isActive ? "true" : "false"}
              onMouseEnter={() => setActiveBucket(seg.key)}
              onMouseLeave={() => setActiveBucket((prev) => (prev === seg.key ? null : prev))}
              onFocus={() => setActiveBucket(seg.key)}
              onBlur={() => setActiveBucket((prev) => (prev === seg.key ? null : prev))}
            >
              {content}
            </div>
          );
        })}

        {breakdown.liabilitiesAbsMinor > 0n && (() => {
          const label = localizeSnapshotBucket("liability", t);
          const canNavigate = Boolean(onNavigateToScreen);
          const pillClass = [
            "nw-bucket-pill",
            "nw-bucket-pill--liability",
            canNavigate ? "nw-bucket-pill--interactive" : "",
          ]
            .filter(Boolean)
            .join(" ");

          const content = (
            <>
              <span
                className="nw-bucket-dot"
                style={{ backgroundColor: "var(--chart-liability)" }}
                aria-hidden="true"
              />
              <span className="nw-bucket-pill-label">{label}</span>
              {renderAmount(breakdown.liabilitiesMinor, "nw-bucket-amount-liability", !canNavigate)}
            </>
          );

          if (canNavigate) {
            return (
              <button
                key="liability"
                type="button"
                className={pillClass}
                data-testid="nw-bucket-pill-liability"
                data-bucket="liability"
                aria-label={t("nw-bucket-nav-hint", { bucket: label })}
                onClick={() => onNavigateToScreen?.(LIABILITY_TARGET_SCREEN)}
              >
                {content}
              </button>
            );
          }

          return (
            <div
              key="liability"
              className={pillClass}
              data-testid="nw-bucket-pill-liability"
              data-bucket="liability"
            >
              {content}
            </div>
          );
        })()}
      </div>
    </section>
  );
});
