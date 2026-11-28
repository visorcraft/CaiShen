// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import {
  memo,
  useCallback,
  useMemo,
  useState,
  type KeyboardEvent,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { parseStrictBigInt } from "@/i18n/format";
import type { SnapshotDto } from "@/ipc/types";
import { formatDeltaPctBps } from "./NetWorthDeltaKpiStrip";
import { localizeSnapshotBucket } from "./StalenessBadge";

export interface SnapshotBucketDiff {
  readonly fromMinor: bigint;
  readonly toMinor: bigint;
  readonly deltaMinor: bigint;
  /** Exact integer basis points (100n = 1.00%, 10000n = 100.00%), or null when fromMinor === 0n. */
  readonly pctBps: bigint | null;
}

export type SnapshotComparisonTone = "favorable" | "unfavorable" | "neutral";

export interface SnapshotComparisonRow {
  readonly key: string;
  readonly isTotal: boolean;
  readonly isLiability: boolean;
  readonly colorVar: string;
  readonly diff: SnapshotBucketDiff;
  readonly tone: SnapshotComparisonTone;
}

export interface SnapshotComparisonResult {
  readonly fromSnap: SnapshotDto;
  readonly toSnap: SnapshotDto;
  /** Exact UTC civil day span (`to - from`), or null if either date is not a valid YYYY-MM-DD civil date. */
  readonly daysBetween: number | null;
  readonly rows: readonly SnapshotComparisonRow[];
}

const CANONICAL_BUCKETS = [
  { key: "cash", colorVar: "var(--chart-cash)", isLiability: false },
  { key: "invested", colorVar: "var(--chart-invested)", isLiability: false },
  { key: "retirement", colorVar: "var(--chart-retirement)", isLiability: false },
  { key: "real_estate", colorVar: "var(--chart-real-estate)", isLiability: false },
  { key: "other_asset", colorVar: "var(--chart-other-asset)", isLiability: false },
  { key: "unallocated", colorVar: "var(--chart-unallocated)", isLiability: false },
  { key: "liability", colorVar: "var(--chart-liability)", isLiability: true },
] as const;

const MS_PER_UTC_DAY = 86_400_000;

function safeBigInt(raw: string | null | undefined): bigint {
  if (!raw) {
    return 0n;
  }
  return parseStrictBigInt(raw) ?? 0n;
}

function parseCivilDateUtcMs(isoDate: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) {
    return null;
  }
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day < 1 || day > maxDay) {
    return null;
  }
  return Date.UTC(year, month - 1, day);
}

/**
 * Computes exact BigInt delta and basis-point percentage change between two
 * minor-unit values using half-away-from-zero rounding and zero JS floats.
 */
export function computeSnapshotBucketDiff(
  fromVal: bigint,
  toVal: bigint,
): SnapshotBucketDiff {
  const deltaMinor = toVal - fromVal;
  if (fromVal === 0n) {
    return {
      fromMinor: fromVal,
      toMinor: toVal,
      deltaMinor,
      pctBps: null,
    };
  }
  const absFrom = fromVal < 0n ? -fromVal : fromVal;
  const absDelta = deltaMinor < 0n ? -deltaMinor : deltaMinor;
  const absBps = (absDelta * 10000n + absFrom / 2n) / absFrom;
  const pctBps = deltaMinor < 0n ? -absBps : absBps;
  return {
    fromMinor: fromVal,
    toMinor: toVal,
    deltaMinor,
    pctBps,
  };
}

function extractBucketTotals(snap: SnapshotDto): {
  totals: Map<string, bigint>;
  presentKeys: Set<string>;
} {
  const totals = new Map<string, bigint>();
  const presentKeys = new Set<string>();
  for (const item of snap.buckets) {
    const key = item.bucket.trim().toLowerCase();
    if (!key) {
      continue;
    }
    presentKeys.add(key);
    totals.set(key, (totals.get(key) ?? 0n) + safeBigInt(item.total_minor));
  }
  const unalloc = safeBigInt(snap.unallocated_minor);
  if (unalloc !== 0n) {
    presentKeys.add("unallocated");
    totals.set("unallocated", (totals.get("unallocated") ?? 0n) + unalloc);
  }
  return { totals, presentKeys };
}

function classifyTone(
  diff: SnapshotBucketDiff,
  isLiability: boolean,
): SnapshotComparisonTone {
  if (diff.deltaMinor === 0n) {
    return "neutral";
  }
  if (isLiability) {
    // CaiShen stores liabilities as signed negative minor units (<= 0n), where a
    // positive delta (e.g. -$15k -> -$10k, delta = +$5k) means debt decreased.
    // If both endpoints are non-negative (unsigned magnitude representation),
    // a negative delta means debt decreased.
    const positiveMagnitudeDebt = diff.fromMinor >= 0n && diff.toMinor >= 0n;
    if (positiveMagnitudeDebt) {
      return diff.deltaMinor < 0n ? "favorable" : "unfavorable";
    }
    return diff.deltaMinor > 0n ? "favorable" : "unfavorable";
  }
  return diff.deltaMinor > 0n ? "favorable" : "unfavorable";
}

/**
 * Computes a complete side-by-side comparison between two historical snapshots
 * across Net Worth and every real bucket present on either snapshot, plus the
 * exact UTC civil day span.
 */
export function computeSnapshotComparison(
  fromSnap: SnapshotDto,
  toSnap: SnapshotDto,
): SnapshotComparisonResult {
  const fromUtc = parseCivilDateUtcMs(fromSnap.as_of);
  const toUtc = parseCivilDateUtcMs(toSnap.as_of);
  const daysBetween =
    fromUtc !== null && toUtc !== null
      ? Math.round((toUtc - fromUtc) / MS_PER_UTC_DAY)
      : null;

  const fromBuckets = extractBucketTotals(fromSnap);
  const toBuckets = extractBucketTotals(toSnap);

  const rows: SnapshotComparisonRow[] = [];

  // 1. Net Worth total row
  const totalDiff = computeSnapshotBucketDiff(
    safeBigInt(fromSnap.total_minor),
    safeBigInt(toSnap.total_minor),
  );
  rows.push({
    key: "net_worth",
    isTotal: true,
    isLiability: false,
    colorVar: "var(--chart-total-line)",
    diff: totalDiff,
    tone: classifyTone(totalDiff, false),
  });

  // 2. Canonical buckets (assets first, then unallocated if non-zero, then liability)
  const seen = new Set<string>();
  const nonLiabilityCanonical = CANONICAL_BUCKETS.filter((b) => !b.isLiability);
  const liabilityCanonical = CANONICAL_BUCKETS.find((b) => b.isLiability)!;

  for (const spec of nonLiabilityCanonical) {
    seen.add(spec.key);
    const present =
      fromBuckets.presentKeys.has(spec.key) || toBuckets.presentKeys.has(spec.key);
    if (!present) {
      continue;
    }
    const diff = computeSnapshotBucketDiff(
      fromBuckets.totals.get(spec.key) ?? 0n,
      toBuckets.totals.get(spec.key) ?? 0n,
    );
    rows.push({
      key: spec.key,
      isTotal: false,
      isLiability: false,
      colorVar: spec.colorVar,
      diff,
      tone: classifyTone(diff, false),
    });
  }

  // 3. Any extra non-canonical buckets present on either snapshot
  const extraKeys = new Set<string>([
    ...fromBuckets.presentKeys,
    ...toBuckets.presentKeys,
  ]);
  extraKeys.delete(liabilityCanonical.key);
  for (const key of extraKeys) {
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const diff = computeSnapshotBucketDiff(
      fromBuckets.totals.get(key) ?? 0n,
      toBuckets.totals.get(key) ?? 0n,
    );
    rows.push({
      key,
      isTotal: false,
      isLiability: false,
      colorVar: "var(--chart-other-asset)",
      diff,
      tone: classifyTone(diff, false),
    });
  }

  // 4. Liability bucket last
  if (
    fromBuckets.presentKeys.has(liabilityCanonical.key) ||
    toBuckets.presentKeys.has(liabilityCanonical.key)
  ) {
    const diff = computeSnapshotBucketDiff(
      fromBuckets.totals.get(liabilityCanonical.key) ?? 0n,
      toBuckets.totals.get(liabilityCanonical.key) ?? 0n,
    );
    rows.push({
      key: liabilityCanonical.key,
      isTotal: false,
      isLiability: true,
      colorVar: liabilityCanonical.colorVar,
      diff,
      tone: classifyTone(diff, true),
    });
  }

  return {
    fromSnap,
    toSnap,
    daysBetween,
    rows,
  };
}

function toneToCssClass(
  tone: SnapshotComparisonTone,
): "nw-delta--up" | "nw-delta--down" | "nw-delta--flat" {
  if (tone === "favorable") return "nw-delta--up";
  if (tone === "unfavorable") return "nw-delta--down";
  return "nw-delta--flat";
}

export interface NetWorthSnapshotCompareProps {
  snapshots: readonly SnapshotDto[];
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
  lockEpoch?: number;
  /** Controlled open state (when toggle button lives in NetWorthScreen header). */
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
  /** Hide the built-in toggle button when the parent header renders it. */
  hideToggleButton?: boolean;
}

export const NetWorthSnapshotCompare = memo(function NetWorthSnapshotCompare({
  snapshots,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
  lockEpoch,
  open: controlledOpen,
  onOpenChange,
  hideToggleButton = false,
}: NetWorthSnapshotCompareProps) {
  const { t, formatDate, formatMoney } = useI18n();
  const dash = t("balance-unknown-dash");

  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const [selectedFromId, setSelectedFromId] = useState<number | null>(null);
  const [selectedToId, setSelectedToId] = useState<number | null>(null);
  const [prevLockEpoch, setPrevLockEpoch] = useState(lockEpoch);
  const [prevLatestId, setPrevLatestId] = useState<number | null>(null);

  const isControlled = controlledOpen !== undefined;
  const isOpen = isControlled ? controlledOpen : uncontrolledOpen;

  // Synchronous reset on lockEpoch change so no stale selections or open state linger.
  if (prevLockEpoch !== lockEpoch) {
    setPrevLockEpoch(lockEpoch);
    if (!isControlled && uncontrolledOpen) {
      setUncontrolledOpen(false);
    }
    if (selectedFromId !== null) {
      setSelectedFromId(null);
    }
    if (selectedToId !== null) {
      setSelectedToId(null);
    }
  }

  const setOpen = useCallback(
    (next: boolean) => {
      if (!isControlled) {
        setUncontrolledOpen(next);
      }
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange],
  );

  const chronological = useMemo(
    () =>
      [...snapshots].sort((a, b) =>
        a.as_of === b.as_of ? a.id - b.id : a.as_of.localeCompare(b.as_of),
      ),
    [snapshots],
  );

  const newestFirst = useMemo(
    () => [...chronological].reverse(),
    [chronological],
  );

  const dateCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const snap of chronological) {
      counts.set(snap.as_of, (counts.get(snap.as_of) ?? 0) + 1);
    }
    return counts;
  }, [chronological]);

  const byId = useMemo(() => {
    const map = new Map<number, SnapshotDto>();
    for (const snap of chronological) {
      map.set(snap.id, snap);
    }
    return map;
  }, [chronological]);

  const defaultFrom =
    chronological.length >= 2 ? chronological[chronological.length - 2]! : null;
  const defaultTo =
    chronological.length >= 2 ? chronological[chronological.length - 1]! : null;
  const latestId = defaultTo?.id ?? null;

  // Keep selections coherent when snapshots are added, revised, or deleted:
  // - If a new latest snapshot arrives while `selectedToId` was pinned to the
  //   previous latest snapshot, advance `selectedToId` to track the new latest.
  // - If either selected ID no longer exists in the current snapshot list,
  //   clear it back to default so the picker never holds a stale/nonexistent ID.
  if (prevLatestId !== latestId) {
    setPrevLatestId(latestId);
    if (
      selectedToId !== null &&
      ((prevLatestId !== null && selectedToId === prevLatestId) || !byId.has(selectedToId))
    ) {
      setSelectedToId(null);
    }
    if (selectedFromId !== null && !byId.has(selectedFromId)) {
      setSelectedFromId(null);
    }
  } else {
    if (selectedFromId !== null && !byId.has(selectedFromId)) {
      setSelectedFromId(null);
    }
    if (selectedToId !== null && !byId.has(selectedToId)) {
      setSelectedToId(null);
    }
  }

  const fromSnap =
    (selectedFromId !== null ? byId.get(selectedFromId) : undefined) ??
    defaultFrom;
  const toSnap =
    (selectedToId !== null ? byId.get(selectedToId) : undefined) ?? defaultTo;

  const comparison = useMemo(() => {
    if (!fromSnap || !toSnap) {
      return null;
    }
    return computeSnapshotComparison(fromSnap, toSnap);
  }, [fromSnap, toSnap]);

  const formatSignedMoney = useCallback(
    (minor: bigint): string => {
      const formatted = formatMoney(
        minor.toString(),
        reportingCurrency,
        reportingScale,
      );
      return minor > 0n ? `+${formatted}` : formatted;
    },
    [formatMoney, reportingCurrency, reportingScale],
  );

  const handleSwap = useCallback(() => {
    if (!fromSnap || !toSnap) {
      return;
    }
    setSelectedFromId(toSnap.id);
    setSelectedToId(fromSnap.id);
  }, [fromSnap, toSnap]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLElement>) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    },
    [setOpen],
  );

  if (chronological.length < 2 || !fromSnap || !toSnap || !comparison) {
    return null;
  }

  const formatOptionLabel = (snap: SnapshotDto): string => {
    const base = formatDate(snap.as_of);
    return (dateCounts.get(snap.as_of) ?? 0) > 1 ? `${base} (#${snap.id})` : base;
  };

  const renderMaskedDots = (testId: string) => (
    <span
      className="mono-num amount-masked"
      data-masked="true"
      data-mask-dots="true"
      data-testid={testId}
    >
      ••••
    </span>
  );

  const spanBadgeText =
    comparison.daysBetween === null
      ? null
      : comparison.daysBetween === 0
        ? t("nw-compare-same-day")
        : t("nw-compare-span-days", { days: Math.abs(comparison.daysBetween) });

  return (
    <div className="nw-compare-root">
      {!hideToggleButton && (
        <div className="nw-compare-toggle-row">
          <button
            type="button"
            className="btn-sm btn-subtle"
            data-testid="nw-compare-toggle-btn"
            aria-expanded={isOpen}
            aria-controls="nw-snapshot-compare-panel"
            onClick={() => setOpen(!isOpen)}
          >
            {t("nw-compare-toggle")}
          </button>
        </div>
      )}

      {isOpen && (
        <section
          id="nw-snapshot-compare-panel"
          className="nw-compare-panel"
          data-testid="nw-compare-panel"
          aria-label={t("nw-compare-aria")}
          onKeyDown={handleKeyDown}
        >
          <div className="nw-compare-header">
            <div className="nw-compare-title-group">
              <strong className="nw-compare-title">{t("nw-compare-title")}</strong>
              {spanBadgeText !== null && (
                <span
                  className="tag-badge mono-num"
                  data-testid="nw-compare-span-badge"
                >
                  {spanBadgeText}
                </span>
              )}
            </div>

            <div className="nw-compare-controls">
              <label className="nw-compare-picker">
                <span className="nw-compare-picker-label">{t("nw-compare-from")}</span>
                <select
                  className="nw-compare-select mono-num"
                  data-testid="nw-compare-from-select"
                  value={String(fromSnap.id)}
                  onChange={(e) => {
                    const nextId = Number(e.target.value);
                    if (Number.isFinite(nextId)) {
                      setSelectedFromId(nextId);
                    }
                  }}
                >
                  {newestFirst.map((snap) => (
                    <option key={snap.id} value={String(snap.id)}>
                      {formatOptionLabel(snap)}
                    </option>
                  ))}
                </select>
              </label>

              <button
                type="button"
                className="btn-sm btn-subtle"
                data-testid="nw-compare-swap-btn"
                onClick={handleSwap}
              >
                {t("nw-compare-swap")}
              </button>

              <label className="nw-compare-picker">
                <span className="nw-compare-picker-label">{t("nw-compare-to")}</span>
                <select
                  className="nw-compare-select mono-num"
                  data-testid="nw-compare-to-select"
                  value={String(toSnap.id)}
                  onChange={(e) => {
                    const nextId = Number(e.target.value);
                    if (Number.isFinite(nextId)) {
                      setSelectedToId(nextId);
                    }
                  }}
                >
                  {newestFirst.map((snap) => (
                    <option key={snap.id} value={String(snap.id)}>
                      {formatOptionLabel(snap)}
                    </option>
                  ))}
                </select>
              </label>

              <button
                type="button"
                className="btn-sm btn-subtle"
                data-testid="nw-compare-close-btn"
                onClick={() => setOpen(false)}
              >
                {t("nw-compare-close")}
              </button>
            </div>
          </div>

          <div className="nw-compare-table-wrap">
            <table className="nw-compare-table" data-testid="nw-compare-table">
              <thead>
                <tr>
                  <th scope="col">{t("nw-compare-col-category")}</th>
                  <th scope="col" className="nw-compare-th--num mono-num">
                    {t("nw-compare-col-from")} ({formatDate(fromSnap.as_of)})
                  </th>
                  <th scope="col" className="nw-compare-th--num mono-num">
                    {t("nw-compare-col-to")} ({formatDate(toSnap.as_of)})
                  </th>
                  <th scope="col" className="nw-compare-th--num">
                    {t("nw-compare-col-delta")}
                  </th>
                  <th scope="col" className="nw-compare-th--num">
                    {t("nw-compare-col-pct")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {comparison.rows.map((row) => {
                  const label = row.isTotal
                    ? t("nw-compare-row-net-worth")
                    : localizeSnapshotBucket(row.key, t);
                  const toneClass = toneToCssClass(row.tone);
                  const pctText =
                    row.diff.pctBps !== null
                      ? formatDeltaPctBps(row.diff.pctBps, row.diff.deltaMinor)
                      : dash;
                  const liabilityHint =
                    row.isLiability && row.tone !== "neutral"
                      ? row.tone === "favorable"
                        ? t("nw-compare-liability-down")
                        : t("nw-compare-liability-up")
                      : null;

                  return (
                    <tr
                      key={row.key}
                      className={
                        row.isTotal
                          ? "nw-compare-row nw-compare-row--total"
                          : "nw-compare-row"
                      }
                      data-testid={`nw-compare-row-${row.key}`}
                      data-tone={row.tone}
                    >
                      <td className="nw-compare-cell-label">
                        <span
                          className="nw-compare-dot"
                          style={{ backgroundColor: row.colorVar }}
                          aria-hidden="true"
                        />
                        <span>{label}</span>
                        {liabilityHint !== null && (
                          <span
                            className={`nw-compare-hint ${toneClass}`}
                            data-testid={`nw-compare-hint-${row.key}`}
                          >
                            {liabilityHint}
                          </span>
                        )}
                      </td>
                      <td className="nw-compare-td--num mono-num">
                        {maskAmounts ? (
                          renderMaskedDots(`nw-compare-from-${row.key}`)
                        ) : (
                          <span data-testid={`nw-compare-from-${row.key}`}>
                            {formatMoney(
                              row.diff.fromMinor.toString(),
                              reportingCurrency,
                              reportingScale,
                            )}
                          </span>
                        )}
                      </td>
                      <td className="nw-compare-td--num mono-num">
                        {maskAmounts ? (
                          renderMaskedDots(`nw-compare-to-${row.key}`)
                        ) : (
                          <span data-testid={`nw-compare-to-${row.key}`}>
                            {formatMoney(
                              row.diff.toMinor.toString(),
                              reportingCurrency,
                              reportingScale,
                            )}
                          </span>
                        )}
                      </td>
                      <td className={`nw-compare-td--num mono-num ${toneClass}`}>
                        {maskAmounts ? (
                          renderMaskedDots(`nw-compare-delta-${row.key}`)
                        ) : (
                          <span data-testid={`nw-compare-delta-${row.key}`}>
                            {formatSignedMoney(row.diff.deltaMinor)}
                          </span>
                        )}
                      </td>
                      <td
                        className={`nw-compare-td--num mono-num ${row.diff.pctBps !== null ? toneClass : "nw-delta--flat"}`}
                        data-testid={`nw-compare-pct-${row.key}`}
                      >
                        {pctText}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
});
