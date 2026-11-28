import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { ActiveScreen } from "@/hooks/appDefaults";
import { useI18n } from "@/i18n/I18nProvider";
import { parseStrictBigInt } from "@/i18n/format";
import type { CaiShenClient } from "@/ipc/client";
import type {
  NetWorthFilterDto,
  NetWorthOverviewDto,
  PersonDto,
  SnapshotDto,
  SnapshotGapDto,
  ViewMode,
} from "@/ipc/types";
import { copyPlainText, useContextMenu } from "./ContextMenu";
import { EmptyState } from "./EmptyState";
import { NetWorthBucketBar } from "./NetWorthBucketBar";
import { NetWorthDeltaKpiStrip } from "./NetWorthDeltaKpiStrip";
import { NetWorthSnapshotCompare } from "./NetWorthSnapshotCompare";
import { PersonFilterBar } from "./PersonFilterBar";
import { ScreenHeader } from "./ScreenHeader";
import { localizeSnapshotBucket } from "./StalenessBadge";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import { confirmDeleteAction } from "./formHelpers";
import { NetWorthSpreadsheet, ViewModeToggle } from "./spreadsheet";
import { useScreenActions } from "./useScreenActions";

export type NetWorthTimeframe = "3m" | "6m" | "1y" | "ytd" | "all";

const TIMEFRAME_OPTIONS = [
  { key: "3m", labelKey: "nw-tf-3m" },
  { key: "6m", labelKey: "nw-tf-6m" },
  { key: "1y", labelKey: "nw-tf-1y" },
  { key: "ytd", labelKey: "nw-tf-ytd" },
  { key: "all", labelKey: "nw-tf-all" },
] as const;

interface CivilDateParts {
  year: number;
  month: number;
  day: number;
}

function daysInUtcMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

function parseCivilDate(isoDate: string): CivilDateParts | null {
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
  const maxDay = daysInUtcMonth(year, month);
  if (day < 1 || day > maxDay) {
    return null;
  }
  return { year, month, day };
}

function subtractUtcMonths(parts: CivilDateParts, months: number): string {
  const totalMonths = parts.year * 12 + (parts.month - 1) - months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (((totalMonths % 12) + 12) % 12) + 1;
  const maxDay = daysInUtcMonth(targetYear, targetMonth);
  const clampedDay = Math.min(parts.day, maxDay);
  return `${String(targetYear).padStart(4, "0")}-${String(targetMonth).padStart(2, "0")}-${String(clampedDay).padStart(2, "0")}`;
}

/**
 * Filters Net Worth snapshots by an exact UTC civil date cutoff for the
 * selected timeframe (`3m`, `6m`, `1y`, `ytd`, or `all`).
 */
export function filterSnapshotsByTimeframe(
  snapshots: readonly SnapshotDto[],
  timeframe: NetWorthTimeframe,
  todayIso: string,
): SnapshotDto[] {
  if (timeframe === "all") {
    return [...snapshots];
  }

  let refParts = parseCivilDate(todayIso);
  if (!refParts) {
    let latestIso: string | null = null;
    for (const snap of snapshots) {
      if (parseCivilDate(snap.as_of) && (latestIso === null || snap.as_of > latestIso)) {
        latestIso = snap.as_of;
      }
    }
    if (latestIso) {
      refParts = parseCivilDate(latestIso);
    }
  }

  if (!refParts) {
    return [...snapshots];
  }

  let cutoffIso: string;
  switch (timeframe) {
    case "ytd":
      cutoffIso = `${String(refParts.year).padStart(4, "0")}-01-01`;
      break;
    case "3m":
      cutoffIso = subtractUtcMonths(refParts, 3);
      break;
    case "6m":
      cutoffIso = subtractUtcMonths(refParts, 6);
      break;
    case "1y":
      cutoffIso = subtractUtcMonths(refParts, 12);
      break;
  }

  return snapshots.filter((snap) => snap.as_of >= cutoffIso);
}

const BUCKET_SERIES = [
  { key: "cash", color: "var(--chart-cash)" },
  { key: "invested", color: "var(--chart-invested)" },
  { key: "retirement", color: "var(--chart-retirement)" },
  { key: "real_estate", color: "var(--chart-real-estate)" },
  { key: "other_asset", color: "var(--chart-other-asset)" },
  { key: "unallocated", color: "var(--chart-unallocated)" },
  { key: "liability", color: "var(--chart-liability)" },
] as const;

const CHART_WIDTH = 760;
const CHART_HEIGHT = 260;
const PAD_LEFT = 86;
const PAD_RIGHT = 24;
const PAD_TOP = 20;
const PAD_BOTTOM = 34;
const PLOT_W = CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
const PLOT_H = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;

function safeBigInt(raw: string | null | undefined): bigint {
  if (!raw) return 0n;
  return parseStrictBigInt(raw) ?? 0n;
}

function snapshotBucketMap(snap: SnapshotDto): Map<string, bigint> {
  const map = new Map<string, bigint>();
  for (const b of snap.buckets) {
    map.set(b.bucket, (map.get(b.bucket) ?? 0n) + safeBigInt(b.total_minor));
  }
  const unalloc = safeBigInt(snap.unallocated_minor);
  if (unalloc !== 0n) {
    map.set("unallocated", (map.get("unallocated") ?? 0n) + unalloc);
  }
  return map;
}

interface NetWorthChartPoint {
  snap: SnapshotDto;
  cx: number;
  x: number;
  slotX: number;
  slotW: number;
  barW: number;
  totalY: number;
  total: bigint;
  assetsMinor: bigint;
  liabilitiesMinor: bigint;
  segments: Array<{
    key: string;
    color: string;
    y: number;
    height: number;
    value: bigint;
  }>;
}

interface NetWorthChartModel {
  zeroY: number;
  points: NetWorthChartPoint[];
  polylinePoints: string;
  guideTicks: Array<{ value: bigint; y: number; isZero: boolean }>;
  labelStride: number;
}

interface NetWorthHistoryChartProps {
  chartModel: NetWorthChartModel | null;
  hasUnallocated: boolean;
  isTimeframeEmpty: boolean;
  viewMode: ViewMode;
  timeframe: NetWorthTimeframe;
  filteredCount: number;
  timeframeBar: ReactNode;
  onResetTimeframe: () => void;
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts: boolean;
  lockEpoch?: number;
}

const NetWorthHistoryChart = memo(function NetWorthHistoryChart({
  chartModel,
  hasUnallocated,
  isTimeframeEmpty,
  viewMode,
  timeframe,
  filteredCount,
  timeframeBar,
  onResetTimeframe,
  reportingCurrency,
  reportingScale,
  maskAmounts,
  lockEpoch,
}: NetWorthHistoryChartProps) {
  const { t, formatMoney, formatDate } = useI18n();
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<number | null>(null);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const chartSvgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    setSelectedSnapshotId(null);
    setHoveredIdx(null);
  }, [lockEpoch]);

  useEffect(() => {
    setHoveredIdx(null);
  }, [timeframe, filteredCount, lockEpoch]);

  const activePointIndex = useMemo(() => {
    if (!chartModel) {
      return null;
    }
    if (hoveredIdx !== null && hoveredIdx >= 0 && hoveredIdx < chartModel.points.length) {
      return hoveredIdx;
    }
    if (selectedSnapshotId !== null) {
      const idx = chartModel.points.findIndex((pt) => pt.snap.id === selectedSnapshotId);
      if (idx >= 0) {
        return idx;
      }
    }
    return null;
  }, [chartModel, hoveredIdx, selectedSnapshotId]);

  const activeChartPoint =
    activePointIndex !== null && chartModel ? (chartModel.points[activePointIndex] ?? null) : null;
  const prevChartPoint =
    activePointIndex !== null && activePointIndex > 0 && chartModel
      ? (chartModel.points[activePointIndex - 1] ?? null)
      : null;

  const activeDeltaMinor =
    activeChartPoint && prevChartPoint ? activeChartPoint.total - prevChartPoint.total : null;

  const formatSignedMoney = (minor: bigint): string => {
    const formatted = formatMoney(minor.toString(), reportingCurrency, reportingScale);
    return minor > 0n ? `+${formatted}` : formatted;
  };

  const handleChartSvgKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    if (!chartModel || chartModel.points.length === 0) {
      return;
    }
    const count = chartModel.points.length;
    if (e.key === "Escape") {
      if (hoveredIdx !== null || selectedSnapshotId !== null) {
        e.preventDefault();
        setHoveredIdx(null);
        setSelectedSnapshotId(null);
      }
      return;
    }
    let nextIndex: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      nextIndex = activePointIndex === null ? 0 : Math.min(count - 1, activePointIndex + 1);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      nextIndex = activePointIndex === null ? count - 1 : Math.max(0, activePointIndex - 1);
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = count - 1;
    }
    if (nextIndex === null) {
      return;
    }
    e.preventDefault();
    setHoveredIdx(nextIndex);
  };

  const handleChartSvgBlur = (e: FocusEvent<SVGSVGElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setHoveredIdx(null);
    }
  };

  const handlePointKeyDown = (
    snapId: number,
    index: number,
    e: KeyboardEvent<SVGCircleElement>,
  ) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      if (selectedSnapshotId === snapId) {
        setSelectedSnapshotId(null);
        setHoveredIdx(null);
      } else {
        setSelectedSnapshotId(snapId);
        setHoveredIdx(index);
      }
      return;
    }
    if (e.key === "Escape") {
      if (selectedSnapshotId !== null || hoveredIdx !== null) {
        e.preventDefault();
        e.stopPropagation();
        setSelectedSnapshotId(null);
        setHoveredIdx(null);
      }
      return;
    }
    if (!chartModel || chartModel.points.length <= 1) {
      return;
    }
    const count = chartModel.points.length;
    let nextIndex: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      nextIndex = Math.min(count - 1, index + 1);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      nextIndex = Math.max(0, index - 1);
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = count - 1;
    }
    if (nextIndex === null) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const targetPoint = chartModel.points[nextIndex];
    if (targetPoint) {
      setHoveredIdx(nextIndex);
      setSelectedSnapshotId(targetPoint.snap.id);
      const circles = chartSvgRef.current?.querySelectorAll<SVGCircleElement>(".nw-chart-point");
      circles?.[nextIndex]?.focus();
    }
  };

  return (
    <section className="nw-chart-card" data-testid="nw-chart-section">
      <div className="nw-section-header">
        <strong>{t("nw-chart-title")}</strong>
        {viewMode === "boxes" && timeframeBar}
      </div>
      <div className="nw-legend">
        {BUCKET_SERIES.filter((s) => s.key !== "unallocated" || hasUnallocated).map((s) => (
          <span key={s.key} className="nw-legend-item">
            <span className="nw-legend-swatch" style={{ background: s.color }} aria-hidden="true" />
            <span>{localizeSnapshotBucket(s.key, t)}</span>
          </span>
        ))}
        <span className="nw-legend-item">
          <span className="nw-legend-swatch nw-legend-swatch--line" aria-hidden="true" />
          <span>{t("nw-chart-total-series")}</span>
        </span>
      </div>

      {!chartModel ? (
        isTimeframeEmpty && viewMode === "boxes" ? (
          <div className="nw-tf-empty-notice" data-testid="nw-tf-empty-notice">
            <span>{t("nw-tf-empty")}</span>
            <button
              type="button"
              className="btn-sm"
              data-testid="nw-tf-reset-btn"
              onClick={onResetTimeframe}
            >
              {t("nw-tf-show-all")}
            </button>
          </div>
        ) : (
          <EmptyState
            compact={true}
            message={isTimeframeEmpty ? t("nw-tf-empty") : t("nw-chart-empty")}
          />
        )
      ) : (
        <>
          <div className="nw-chart-readout-slot">
            {activeChartPoint ? (
              <div
                className="nw-chart-readout"
                role="status"
                aria-live="polite"
                data-testid="nw-chart-readout"
              >
                <strong
                  className="mono-num nw-chart-readout-date"
                  data-testid="nw-chart-readout-date"
                >
                  {formatDate(activeChartPoint.snap.as_of)}
                </strong>
                <span className="nw-chart-readout-metric mono-num">
                  <span className="nw-chart-readout-label">{t("snapshot-total")}:</span>{" "}
                  <strong
                    className={maskAmounts ? "amount-masked" : undefined}
                    data-testid="nw-chart-readout-total"
                  >
                    {formatMoney(
                      activeChartPoint.snap.total_minor,
                      reportingCurrency,
                      reportingScale,
                    )}
                  </strong>
                </span>
                <span className="nw-chart-readout-metric mono-num">
                  <span className="nw-chart-readout-label">
                    {t("nw-chart-readout-assets")}:
                  </span>{" "}
                  <span
                    className={maskAmounts ? "amount-masked" : undefined}
                    data-testid="nw-chart-readout-assets"
                  >
                    {formatMoney(
                      activeChartPoint.assetsMinor.toString(),
                      reportingCurrency,
                      reportingScale,
                    )}
                  </span>
                </span>
                <span className="nw-chart-readout-metric mono-num">
                  <span className="nw-chart-readout-label">
                    {t("nw-chart-readout-liabilities")}:
                  </span>{" "}
                  <span
                    className={maskAmounts ? "amount-masked" : undefined}
                    data-testid="nw-chart-readout-liabilities"
                  >
                    {formatMoney(
                      activeChartPoint.liabilitiesMinor.toString(),
                      reportingCurrency,
                      reportingScale,
                    )}
                  </span>
                </span>
                {activeDeltaMinor !== null && (
                  <span className="nw-chart-readout-metric mono-num">
                    <span className="nw-chart-readout-label">
                      {t("nw-chart-readout-change")}:
                    </span>{" "}
                    <strong
                      className={[
                        activeDeltaMinor > 0n
                          ? "nw-delta--up"
                          : activeDeltaMinor < 0n
                            ? "nw-delta--down"
                            : "nw-delta--flat",
                        maskAmounts ? "amount-masked" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      data-testid="nw-chart-readout-delta"
                    >
                      {formatSignedMoney(activeDeltaMinor)}
                    </strong>
                  </span>
                )}
                {activeChartPoint.segments.map((seg) => (
                  <span key={seg.key} className="tag-badge mono-num">
                    {localizeSnapshotBucket(seg.key, t)}:{" "}
                    <span className={maskAmounts ? "amount-masked" : undefined}>
                      {formatMoney(seg.value.toString(), reportingCurrency, reportingScale)}
                    </span>
                  </span>
                ))}
              </div>
            ) : (
              <div
                className="nw-chart-readout nw-chart-readout--idle"
                data-testid="nw-chart-readout-hint"
              >
                <span>{t("nw-chart-hover-hint")}</span>
              </div>
            )}
          </div>

          <svg
            ref={chartSvgRef}
            className="nw-chart-svg"
            viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
            role="img"
            tabIndex={0}
            aria-label={t("nw-chart-keyboard-aria")}
            data-testid="nw-chart-svg"
            onMouseLeave={() => setHoveredIdx(null)}
            onBlur={handleChartSvgBlur}
            onKeyDown={handleChartSvgKeyDown}
          >
            {/* Reference Y-axis guides + zero baseline */}
            {chartModel.guideTicks.map((tick) => (
              <g key={`guide-${tick.value.toString()}`}>
                <line
                  x1={PAD_LEFT}
                  y1={tick.y}
                  x2={CHART_WIDTH - PAD_RIGHT}
                  y2={tick.y}
                  stroke={tick.isZero ? "var(--separator-strong)" : "var(--separator)"}
                  strokeWidth={tick.isZero ? "1.5" : "1"}
                  strokeDasharray={tick.isZero ? undefined : "4 4"}
                />
                <text
                  x={PAD_LEFT - 8}
                  y={tick.y + 4}
                  textAnchor="end"
                  fontSize="10"
                  className={maskAmounts ? "mono-num amount-masked" : "mono-num"}
                  fill="var(--text-muted)"
                >
                  {formatMoney(tick.value.toString(), reportingCurrency, reportingScale)}
                </text>
              </g>
            ))}

            {/* Stacked bars per existing snapshot date */}
            {chartModel.points.map((pt, idx) => {
              const showAxisLabel =
                idx % chartModel.labelStride === 0 || idx === chartModel.points.length - 1;
              return (
                <g
                  key={pt.snap.id}
                  data-snapshot-bar={pt.snap.as_of}
                  className="nw-snapshot-bar"
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onClick={() =>
                    setSelectedSnapshotId((prev) => (prev === pt.snap.id ? null : pt.snap.id))
                  }
                >
                  {pt.segments.map((seg) => (
                    <rect
                      key={seg.key}
                      data-series={seg.key}
                      x={pt.x}
                      y={seg.y}
                      width={pt.barW}
                      height={seg.height}
                      fill={seg.color}
                      stroke="var(--surface-0)"
                      strokeWidth="1"
                    >
                      <title>
                        {maskAmounts
                          ? `${formatDate(pt.snap.as_of)} - ${localizeSnapshotBucket(seg.key, t)}`
                          : `${formatDate(pt.snap.as_of)} - ${localizeSnapshotBucket(seg.key, t)}: ${formatMoney(seg.value.toString(), reportingCurrency, reportingScale)}`}
                      </title>
                    </rect>
                  ))}
                  {showAxisLabel && (
                    <text
                      x={pt.cx}
                      y={CHART_HEIGHT - 10}
                      textAnchor="middle"
                      fontSize="11"
                      fill="var(--text-secondary)"
                    >
                      {formatDate(pt.snap.as_of)}
                    </text>
                  )}
                </g>
              );
            })}

            {/* Generous invisible vertical hit bands for smooth pointer scrubbing */}
            {chartModel.points.map((pt, idx) => (
              <rect
                key={`hit-band-${pt.snap.id}`}
                className="nw-chart-hit-band"
                data-testid={`nw-chart-hit-band-${idx}`}
                x={pt.slotX}
                y={PAD_TOP}
                width={pt.slotW}
                height={PLOT_H}
                fill="transparent"
                onMouseEnter={() => setHoveredIdx(idx)}
                onClick={() =>
                  setSelectedSnapshotId((prev) => (prev === pt.snap.id ? null : pt.snap.id))
                }
              />
            ))}

            {/* Interactive vertical crosshair for active snapshot */}
            {activeChartPoint && (
              <line
                className="nw-chart-crosshair"
                data-testid="nw-chart-crosshair"
                x1={activeChartPoint.cx}
                y1={PAD_TOP}
                x2={activeChartPoint.cx}
                y2={CHART_HEIGHT - PAD_BOTTOM}
                strokeDasharray="4 3"
                pointerEvents="none"
              />
            )}

            {/* Net worth total line connecting existing snapshot points */}
            {chartModel.points.length >= 2 && (
              <polyline
                data-testid="nw-chart-total-line"
                fill="none"
                stroke="var(--chart-total-line)"
                strokeWidth="2.5"
                points={chartModel.polylinePoints}
                pointerEvents="none"
              />
            )}

            {/* Outer halo ring highlighting active point */}
            {activeChartPoint && (
              <circle
                className="nw-chart-point-halo"
                data-testid="nw-chart-point-halo"
                cx={activeChartPoint.cx}
                cy={activeChartPoint.totalY}
                r="9.5"
                pointerEvents="none"
              />
            )}

            {chartModel.points.map((pt, index) => {
              const isSelected = selectedSnapshotId === pt.snap.id;
              const isActive = activePointIndex === index;
              const dotLabel = maskAmounts
                ? formatDate(pt.snap.as_of)
                : `${formatDate(pt.snap.as_of)} - ${t("snapshot-total")}: ${formatMoney(pt.snap.total_minor, reportingCurrency, reportingScale)}`;
              return (
                <g key={`total-${pt.snap.id}`}>
                  <circle
                    className="nw-chart-point"
                    data-testid={`nw-chart-total-dot-${pt.snap.as_of}`}
                    cx={pt.cx}
                    cy={pt.totalY}
                    r={isActive ? "6" : "4.5"}
                    fill="var(--accent)"
                    stroke="var(--chart-total-line)"
                    strokeWidth={isActive ? "2.5" : "2"}
                    tabIndex={0}
                    role="button"
                    aria-label={dotLabel}
                    aria-pressed={isSelected}
                    onMouseEnter={() => setHoveredIdx(index)}
                    onFocus={() => setHoveredIdx(index)}
                    onClick={() =>
                      setSelectedSnapshotId((prev) =>
                        prev === pt.snap.id ? null : pt.snap.id,
                      )
                    }
                    onKeyDown={(e) => handlePointKeyDown(pt.snap.id, index, e)}
                  >
                    <title>{dotLabel}</title>
                  </circle>
                  <circle
                    className="nw-chart-hit-target"
                    data-testid={`nw-chart-point-${index}`}
                    cx={pt.cx}
                    cy={pt.totalY}
                    r="14"
                    fill="transparent"
                    tabIndex={-1}
                    aria-hidden="true"
                    onMouseEnter={() => setHoveredIdx(index)}
                    onFocus={() => setHoveredIdx(index)}
                    onClick={() =>
                      setSelectedSnapshotId((prev) =>
                        prev === pt.snap.id ? null : pt.snap.id,
                      )
                    }
                    onKeyDown={(e) => handlePointKeyDown(pt.snap.id, index, e)}
                  />
                </g>
              );
            })}
          </svg>
        </>
      )}
    </section>
  );
});

export interface NetWorthScreenProps {
  client: CaiShenClient;
  overview: NetWorthOverviewDto;
  people: PersonDto[];
  filter: NetWorthFilterDto;
  onFilterChange: (next: NetWorthFilterDto) => void;
  viewMode?: ViewMode;
  onChangeViewMode?: (next: ViewMode) => void;
  maskAmounts?: boolean;
  confirmBeforeDelete?: boolean;
  reportingCurrency: string;
  reportingScale: number;
  lockEpoch?: number;
  onNavigateToScreen?: (screen: ActiveScreen) => void;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
}

export const NetWorthScreen = memo(function NetWorthScreen({
  client,
  overview,
  people,
  filter,
  onFilterChange,
  viewMode = "boxes",
  onChangeViewMode,
  maskAmounts = false,
  confirmBeforeDelete = true,
  reportingCurrency,
  reportingScale,
  lockEpoch,
  onNavigateToScreen,
  onDataUpdated,
  onLockedError,
}: NetWorthScreenProps) {
  const { t, formatMoney, formatDate } = useI18n();
  const { openContextMenu } = useContextMenu();
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const [showChartInSheet, setShowChartInSheet] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [prevLockEpoch, setPrevLockEpoch] = useState(lockEpoch);
  const [timeframe, setTimeframe] = useState<NetWorthTimeframe>("all");

  if (prevLockEpoch !== lockEpoch) {
    setPrevLockEpoch(lockEpoch);
    if (compareOpen) {
      setCompareOpen(false);
    }
  }
  const { handleError } = useScreenActions({
    client,
    onLockedError,
    onBanner: setBanner,
  });

  useEffect(() => {
    setTimeframe("all");
  }, [lockEpoch]);

  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const activePerson = useMemo(
    () => activePeople.find((p) => p.id === filter.person_id) ?? null,
    [activePeople, filter.person_id],
  );
  const effectiveIncludeEntities =
    filter.include_entities !== null && filter.include_entities !== undefined
      ? filter.include_entities
      : overview.live.include_entities;

  const currentNetWorthMinor = useMemo(
    () => (filter.person_id == null ? parseStrictBigInt(overview.live.total_minor) : null),
    [filter.person_id, overview.live.total_minor],
  );

  const filteredSnapshots = useMemo(
    () => filterSnapshotsByTimeframe(overview.snapshots, timeframe, overview.live.as_of),
    [overview.snapshots, timeframe, overview.live.as_of],
  );

  const isTimeframeEmpty =
    timeframe !== "all" && filteredSnapshots.length === 0 && overview.snapshots.length > 0;

  const chronological = useMemo(
    () =>
      [...filteredSnapshots].sort((a, b) =>
        a.as_of === b.as_of ? a.id - b.id : a.as_of.localeCompare(b.as_of),
      ),
    [filteredSnapshots],
  );

  const newestFirst = useMemo(() => [...chronological].reverse(), [chronological]);

  const hasUnallocated = useMemo(
    () => chronological.some((s) => safeBigInt(s.unallocated_minor) !== 0n),
    [chronological],
  );

  const chartModel = useMemo<NetWorthChartModel | null>(() => {
    if (chronological.length === 0) {
      return null;
    }

    let maxPos = 0n;
    let minNeg = 0n;

    const prepared = chronological.map((snap) => {
      const bMap = snapshotBucketMap(snap);
      let posSum = 0n;
      let negSum = 0n;
      for (const series of BUCKET_SERIES) {
        const val = bMap.get(series.key) ?? 0n;
        if (val > 0n) posSum += val;
        if (val < 0n) negSum += val;
      }
      const total = safeBigInt(snap.total_minor);
      if (posSum > maxPos) maxPos = posSum;
      if (total > maxPos) maxPos = total;
      if (negSum < minNeg) minNeg = negSum;
      if (total < minNeg) minNeg = total;
      return { snap, bMap, total, assetsMinor: posSum, liabilitiesMinor: negSum };
    });

    const span = maxPos - minNeg > 0n ? maxPos - minNeg : 1n;
    const toY = (val: bigint): number => {
      const frac = Number(((maxPos - val) * 10000n) / span) / 10000;
      return PAD_TOP + frac * PLOT_H;
    };

    const zeroY = toY(0n);
    const count = prepared.length;
    const slotW = PLOT_W / Math.max(count, 1);
    const barW = Math.min(44, Math.max(14, slotW * 0.55));

    const points = prepared.map((item, idx) => {
      const slotX = PAD_LEFT + slotW * idx;
      const cx = slotX + slotW / 2;
      const x = cx - barW / 2;
      let posAcc = 0n;
      let negAcc = 0n;

      const segments: Array<{
        key: string;
        color: string;
        y: number;
        height: number;
        value: bigint;
      }> = [];

      for (const series of BUCKET_SERIES) {
        const val = item.bMap.get(series.key) ?? 0n;
        if (val === 0n) continue;
        if (val > 0n) {
          const yTop = toY(posAcc + val);
          const yBot = toY(posAcc);
          segments.push({
            key: series.key,
            color: series.color,
            y: yTop,
            height: Math.max(1, yBot - yTop),
            value: val,
          });
          posAcc += val;
        } else {
          const yTop = toY(negAcc);
          const yBot = toY(negAcc + val);
          segments.push({
            key: series.key,
            color: series.color,
            y: yTop,
            height: Math.max(1, yBot - yTop),
            value: val,
          });
          negAcc += val;
        }
      }

      return {
        snap: item.snap,
        cx,
        x,
        slotX,
        slotW,
        barW,
        totalY: toY(item.total),
        total: item.total,
        assetsMinor: item.assetsMinor,
        liabilitiesMinor: item.liabilitiesMinor,
        segments,
      };
    });

    const polylinePoints = points.map((p) => `${p.cx.toFixed(1)},${p.totalY.toFixed(1)}`).join(" ");
    const guideTicks: Array<{ value: bigint; y: number; isZero: boolean }> = [];
    if (maxPos > 0n) {
      guideTicks.push({ value: maxPos, y: toY(maxPos), isZero: false });
    }
    guideTicks.push({ value: 0n, y: zeroY, isZero: true });
    if (minNeg < 0n) {
      guideTicks.push({ value: minNeg, y: toY(minNeg), isZero: false });
    }
    const labelStride = Math.max(1, Math.ceil(points.length / 8));
    return { zeroY, points, polylinePoints, guideTicks, labelStride };
  }, [chronological]);

  const formatGapReason = (reason: string): string => {
    if (reason === "unknown_balance") return t("nw-gap-reason-unknown");
    if (reason === "missing_quote") return t("nw-gap-reason-missing-quote");
    return reason;
  };

  const formatGapLabel = (gap: SnapshotGapDto): string => {
    if (gap.label && gap.label.trim()) {
      return gap.label;
    }
    if (gap.property_id != null) {
      return t("nw-gap-item-property", { id: gap.property_id });
    }
    if (gap.account_id != null) {
      return t("nw-gap-item-account", { id: gap.account_id });
    }
    return t("balance-unknown-dash");
  };

  const handleSnapshotNow = async () => {
    setBusy(true);
    setBanner(null);
    try {
      const snap = await client.snapshotNow();
      setBanner({
        kind: "success",
        text: t("nw-snapshot-created", { date: formatDate(snap.as_of) }),
      });
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleRevise = useCallback(
    async (asOf: string) => {
      setBusy(true);
      setBanner(null);
      try {
        const snap = await client.reviseSnapshot(asOf);
        setBanner({
          kind: "success",
          text: t("nw-snapshot-revised", { date: formatDate(snap.as_of) }),
        });
        await onDataUpdated();
      } catch (err) {
        handleError(err);
      } finally {
        setBusy(false);
      }
    },
    [client, formatDate, handleError, onDataUpdated, t],
  );

  const handleDelete = useCallback(
    async (snap: SnapshotDto) => {
      if (!confirmDeleteAction(confirmBeforeDelete, t("confirm-delete-prompt"))) {
        return;
      }
      setBusy(true);
      setBanner(null);
      try {
        await client.deleteSnapshot(snap.id);
        setBanner({
          kind: "success",
          text: t("nw-snapshot-deleted", { date: formatDate(snap.as_of) }),
        });
        await onDataUpdated();
      } catch (err) {
        handleError(err);
      } finally {
        setBusy(false);
      }
    },
    [client, confirmBeforeDelete, formatDate, handleError, onDataUpdated, t],
  );

  const handleResetTimeframe = useCallback(() => {
    setTimeframe("all");
  }, []);

  const handleSaveEntitiesDefault = async () => {
    setBusy(true);
    setBanner(null);
    try {
      await client.setIncludeEntities(effectiveIncludeEntities);
      setBanner({ kind: "success", text: t("nw-entities-default-saved") });
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };

  const timeframeBar = useMemo(
    () => (
      <div
        className="nw-timeframe-bar"
        role="group"
        aria-label={t("nw-timeframe-aria")}
        data-testid="nw-timeframe-bar"
      >
        {TIMEFRAME_OPTIONS.map((opt) => {
          const active = timeframe === opt.key;
          return (
            <button
              key={opt.key}
              type="button"
              className={
                active ? "nw-timeframe-btn nw-timeframe-btn--active" : "nw-timeframe-btn"
              }
              data-testid={opt.labelKey}
              aria-pressed={active}
              onClick={() => setTimeframe(opt.key)}
            >
              {t(opt.labelKey)}
            </button>
          );
        })}
      </div>
    ),
    [t, timeframe],
  );

  return (
    <section className="screen-shell screen-shell--fixed">
      <ScreenHeader
        title={t("nw-title")}
        subtitle={t("nw-subtitle")}
        actions={
          <div className="row-wrap">
            {onChangeViewMode && (
              <ViewModeToggle
                mode={viewMode}
                onChange={onChangeViewMode}
                testId="net-worth-view-mode"
              />
            )}
            {viewMode === "spreadsheet" && (
              <button
                type="button"
                className="btn-sm btn-subtle"
                data-testid="nw-toggle-chart-btn"
                onClick={() => setShowChartInSheet((prev) => !prev)}
              >
                {showChartInSheet ? t("nw-hide-chart") : t("nw-show-chart")}
              </button>
            )}
            {overview.snapshots.length >= 2 && (
              <button
                type="button"
                className="btn-sm btn-subtle"
                data-testid="nw-compare-toggle-btn"
                aria-expanded={compareOpen}
                aria-controls="nw-snapshot-compare-panel"
                onClick={() => setCompareOpen((prev) => !prev)}
              >
                {t("nw-compare-toggle")}
              </button>
            )}
            <button
              type="button"
              className="btn-primary"
              disabled={busy}
              onClick={() => void handleSnapshotNow()}
            >
              {t("nw-snapshot-now")}
            </button>
          </div>
        }
      />

      {/* Live Filters */}
      <div className="register-toolbar">
        <div className="register-toolbar-row">
          <PersonFilterBar
            people={activePeople}
            selectedPersonId={filter.person_id ?? null}
            allLabel={t("nw-filter-household")}
            ariaLabel={t("nav-people")}
            toggleOffOnReselect={true}
            chipDataAttr="nw-person"
            onSelectPerson={(personId) => onFilterChange({ ...filter, person_id: personId })}
          />

          <label className="checkbox-field checkbox-field--center">
            <input
              type="checkbox"
              checked={effectiveIncludeEntities}
              onChange={(e) =>
                onFilterChange({ ...filter, include_entities: e.target.checked })
              }
            />
            <span>{t("nw-include-entities")}</span>
          </label>

          {effectiveIncludeEntities !== overview.default_include_entities && (
            <button
              type="button"
              className="btn-sm"
              disabled={busy}
              onClick={() => void handleSaveEntitiesDefault()}
            >
              {t("nw-save-entities-default")}
            </button>
          )}
        </div>
        <div className="field-hint">{t("nw-filter-note")}</div>
      </div>

      <StatusBanner banner={banner} onDismiss={() => setBanner(null)} testId="nw-banner" />

      <div className="nw-scroll">
        <NetWorthDeltaKpiStrip
          currentNetWorthMinor={currentNetWorthMinor}
          snapshots={overview.snapshots}
          todayIso={overview.live.as_of}
          reportingCurrency={reportingCurrency}
          reportingScale={reportingScale}
          maskAmounts={maskAmounts}
        />

        <NetWorthBucketBar
          source={overview.live}
          reportingCurrency={reportingCurrency}
          reportingScale={reportingScale}
          maskAmounts={maskAmounts}
          lockEpoch={lockEpoch}
          onNavigateToScreen={onNavigateToScreen}
        />

        {overview.snapshots.length >= 2 && (
          <NetWorthSnapshotCompare
            snapshots={overview.snapshots}
            reportingCurrency={reportingCurrency}
            reportingScale={reportingScale}
            maskAmounts={maskAmounts}
            lockEpoch={lockEpoch}
            open={compareOpen}
            onOpenChange={setCompareOpen}
            hideToggleButton={true}
          />
        )}

        {viewMode === "spreadsheet" && (
          <NetWorthSpreadsheet
            overview={overview}
            snapshots={filteredSnapshots}
            allSnapshots={overview.snapshots}
            timeframeControls={timeframeBar}
            isTimeframeEmpty={isTimeframeEmpty}
            onResetTimeframe={handleResetTimeframe}
            activePerson={activePerson}
            effectiveIncludeEntities={effectiveIncludeEntities}
            reportingCurrency={reportingCurrency}
            reportingScale={reportingScale}
            maskAmounts={maskAmounts}
            busy={busy}
            onRevise={handleRevise}
            onDelete={handleDelete}
          />
        )}

        {/* Live Net Worth Summary (Boxes mode) */}
        {viewMode === "boxes" && (
        <section className="nw-chart-card" data-testid="nw-live-card">
          <div className="inv-card-header">
            <div className="review-card-title-row">
              <strong>
                {t("nw-live-heading", { date: formatDate(overview.live.as_of) })}
              </strong>
              <span className="tag-badge" data-testid="nw-live-scope">
                {activePerson
                  ? t("nw-live-scope-person", { person: activePerson.preferred_name })
                  : t("nw-live-scope-household")}
              </span>
              <span className="tag-badge">
                {effectiveIncludeEntities
                  ? t("nw-badge-entities-on")
                  : t("nw-badge-entities-off")}
              </span>
            </div>
            <div
              className={
                maskAmounts
                  ? "metric-value nw-live-total amount-masked"
                  : "metric-value nw-live-total"
              }
              data-testid="nw-live-total"
            >
              {formatMoney(overview.live.total_minor, reportingCurrency, reportingScale)}
            </div>
          </div>

          <div className="footer-metrics" data-testid="nw-live-buckets">
            {overview.live.buckets.map((b) => (
              <div key={b.bucket} className="metric-item" data-testid={`nw-live-bucket-${b.bucket}`}>
                <span className="metric-label">{localizeSnapshotBucket(b.bucket, t)}</span>
                <span
                  className={
                    maskAmounts ? "mono-num text-strong amount-masked" : "mono-num text-strong"
                  }
                >
                  {formatMoney(b.total_minor, reportingCurrency, reportingScale)}
                </span>
              </div>
            ))}
          </div>

          <div className="card-subsection">
            <strong>{t("nw-gaps-title")}</strong>
            {overview.live.gaps.length === 0 ? (
              <div className="field-hint">{t("nw-gaps-empty")}</div>
            ) : (
              <div className="chip-group nw-gaps-list" data-testid="nw-live-gaps">
                {overview.live.gaps.map((g, idx) => (
                  <span
                    key={`${g.account_id ?? "p"}-${g.property_id ?? "a"}-${idx}`}
                    className="status-badge status-badge--unknown"
                  >
                    {formatGapLabel(g)} · {formatGapReason(g.reason)}
                  </span>
                ))}
              </div>
            )}
          </div>
        </section>
        )}

        {/* SVG Stacked-Bucket Chart + Total Line */}
        {(viewMode === "boxes" || showChartInSheet) && (
          <NetWorthHistoryChart
            chartModel={chartModel}
            hasUnallocated={hasUnallocated}
            isTimeframeEmpty={isTimeframeEmpty}
            viewMode={viewMode}
            timeframe={timeframe}
            filteredCount={filteredSnapshots.length}
            timeframeBar={timeframeBar}
            onResetTimeframe={handleResetTimeframe}
            reportingCurrency={reportingCurrency}
            reportingScale={reportingScale}
            maskAmounts={maskAmounts}
            lockEpoch={lockEpoch}
          />
        )}

        {/* Stored Household Snapshots History (Boxes mode) */}
        {viewMode === "boxes" && (
        <section className="nw-chart-card" data-testid="nw-history-section">
          <strong>{t("nw-history-title")}</strong>
          {newestFirst.length === 0 ? (
            <EmptyState
              compact={true}
              message={isTimeframeEmpty ? t("nw-tf-empty") : t("nw-history-empty")}
            />
          ) : (
            <div className="nw-snapshot-list">
              {newestFirst.map((snap) => {
                const unalloc = safeBigInt(snap.unallocated_minor);
                return (
                  <article
                    key={snap.id}
                    className="nw-snapshot-row"
                    data-testid={`nw-snapshot-row-${snap.id}`}
                    onContextMenu={(e) =>
                      openContextMenu(e, [
                        {
                          id: "revise",
                          label: t("ctx-revise"),
                          disabled: busy,
                          onSelect: () => handleRevise(snap.as_of),
                        },
                        {
                          id: "copy-total",
                          label: t("ctx-copy-total"),
                          disabled: maskAmounts,
                          onSelect: () => {
                            if (maskAmounts) {
                              return;
                            }
                            void copyPlainText(
                              formatMoney(snap.total_minor, reportingCurrency, reportingScale),
                            );
                          },
                        },
                        { id: "div-del", kind: "divider" },
                        {
                          id: "delete",
                          label: t("ctx-delete"),
                          danger: true,
                          disabled: busy,
                          onSelect: () => handleDelete(snap),
                        },
                      ])
                    }
                  >
                    <div className="inv-card-header">
                      <div className="review-card-title-row">
                        <strong className="mono-num">{formatDate(snap.as_of)}</strong>
                        <span
                          className={`status-badge ${
                            snap.origin === "imported"
                              ? "status-badge--aging"
                              : "status-badge--fresh"
                          }`}
                          data-testid={`nw-origin-${snap.id}`}
                        >
                          {snap.origin === "imported"
                            ? t("nw-origin-imported")
                            : t("nw-origin-computed")}
                        </span>
                        {snap.revised && (
                          <span className="tag-badge" data-testid={`nw-revised-${snap.id}`}>
                            {t("nw-badge-revised")}
                          </span>
                        )}
                        <span className="tag-badge">
                          {snap.include_entities
                            ? t("nw-badge-entities-on")
                            : t("nw-badge-entities-off")}
                        </span>
                        {snap.gaps.length > 0 && (
                          <span className="status-badge status-badge--unknown">
                            {t("snapshot-gaps", { count: snap.gaps.length })}
                          </span>
                        )}
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <strong
                          className={maskAmounts ? "mono-num amount-masked" : "mono-num"}
                          data-testid={`nw-snap-total-${snap.id}`}
                        >
                          {formatMoney(snap.total_minor, reportingCurrency, reportingScale)}
                        </strong>
                        <button
                          type="button"
                          className="btn-sm"
                          disabled={busy}
                          onClick={() => void handleRevise(snap.as_of)}
                        >
                          {t("nw-action-revise")}
                        </button>
                        <button
                          type="button"
                          className="btn-sm btn-danger"
                          disabled={busy}
                          onClick={() => void handleDelete(snap)}
                        >
                          {t("nw-action-delete")}
                        </button>
                      </div>
                    </div>

                    <div className="snapshot-buckets">
                      {snap.buckets.map((b) => (
                        <span key={b.bucket} className="tag-badge mono-num">
                          {localizeSnapshotBucket(b.bucket, t)}:{" "}
                          <span className={maskAmounts ? "amount-masked" : undefined}>
                            {formatMoney(b.total_minor, reportingCurrency, reportingScale)}
                          </span>
                        </span>
                      ))}
                      {unalloc !== 0n && (
                        <span
                          className="tag-badge mono-num"
                          data-testid={`nw-unallocated-${snap.id}`}
                        >
                          {localizeSnapshotBucket("unallocated", t)}:{" "}
                          <span className={maskAmounts ? "amount-masked" : undefined}>
                            {formatMoney(snap.unallocated_minor, reportingCurrency, reportingScale)}
                          </span>
                        </span>
                      )}
                    </div>

                    {snap.gaps.length > 0 && (
                      <div className="chip-group">
                        {snap.gaps.map((g, idx) => (
                          <span
                            key={`${snap.id}-gap-${idx}`}
                            className="field-hint"
                          >
                            {formatGapLabel(g)} ({formatGapReason(g.reason)})
                          </span>
                        ))}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
        )}
      </div>
    </section>
  );
});
