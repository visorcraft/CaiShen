/*
 * SPDX-FileCopyrightText: 2026 VisorCraft LLC
 * SPDX-License-Identifier: GPL-3.0-only
 */

import { memo, useMemo, type CSSProperties } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { CreditScoreDto, PersonDto } from "@/ipc/types";
import { CreditScoreDeltaBadge } from "./IdentityScoreTelemetry";

export const SPARKLINE_DEFAULT_WIDTH = 160;
export const SPARKLINE_DEFAULT_HEIGHT = 40;
export const SPARKLINE_DEFAULT_PAD = 5;

export interface CreditScoreSparklinePoint {
  id: number;
  score: number;
  recordedOn: string;
}

export interface CreditScoreSeries {
  key: string;
  personId: number;
  personName: string;
  bureau: string;
  points: CreditScoreSparklinePoint[];
  earliestScore: number;
  previousScore: number | null;
  latestScore: number;
  earliestDate: string;
  latestDate: string;
  deltaFromPrevious: number | null;
  deltaFromEarliest: number;
  minScore: number;
  maxScore: number;
}

export interface SparklineCoordinate {
  x: number;
  y: number;
  score: number;
  recordedOn: string;
}

export interface SparklineGeometry {
  width: number;
  height: number;
  pad: number;
  coordinates: SparklineCoordinate[];
  polylinePoints: string;
  lastPoint: SparklineCoordinate | null;
}

const monthYearFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getMonthYearFormatter(locale: string): Intl.DateTimeFormat {
  let formatter = monthYearFormatterCache.get(locale);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, {
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
    monthYearFormatterCache.set(locale, formatter);
  }
  return formatter;
}

/**
 * Formats an ISO civil date (`YYYY-MM-DD`) as a short month + year label
 * strictly in UTC so local device time zones never shift the calendar month.
 */
export function formatSparklineMonthYear(isoDate: string, locale: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) {
    return isoDate;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== month - 1 ||
    utcDate.getUTCDate() !== day
  ) {
    return isoDate;
  }
  try {
    return getMonthYearFormatter(locale).format(utcDate);
  } catch {
    return isoDate;
  }
}

/**
 * Groups credit score observations by `(person_id, normalized bureau)`, sorts
 * each series chronologically by `recorded_on` ascending (`YYYY-MM-DD`, with
 * `id` ascending as tie-breaker), and computes trajectory summary metrics.
 *
 * Series with fewer than `minPoints` observations (default `2`) are omitted.
 */
export function groupCreditScoreSeries(
  scores: readonly CreditScoreDto[],
  minPoints = 2,
): CreditScoreSeries[] {
  if (scores.length === 0) {
    return [];
  }

  const threshold = Number.isFinite(minPoints) && minPoints > 0 ? Math.floor(minPoints) : 2;
  const groups = new Map<string, CreditScoreDto[]>();

  for (const entry of scores) {
    if (!Number.isFinite(entry.score)) {
      continue;
    }
    const normalizedBureau = entry.bureau.trim().toLowerCase();
    if (!normalizedBureau) {
      continue;
    }
    const key = `${entry.person_id}\0${normalizedBureau}`;
    const bucket = groups.get(key);
    if (bucket) {
      bucket.push(entry);
    } else {
      groups.set(key, [entry]);
    }
  }

  const result: CreditScoreSeries[] = [];
  for (const [key, entries] of groups.entries()) {
    if (entries.length < threshold) {
      continue;
    }
    const sorted = [...entries].sort((a, b) => {
      if (a.recorded_on < b.recorded_on) return -1;
      if (a.recorded_on > b.recorded_on) return 1;
      return a.id - b.id;
    });

    const earliest = sorted[0]!;
    const latest = sorted[sorted.length - 1]!;
    const previous = sorted.length >= 2 ? sorted[sorted.length - 2]! : null;

    let minScore = earliest.score;
    let maxScore = earliest.score;
    const points: CreditScoreSparklinePoint[] = [];
    for (const s of sorted) {
      if (s.score < minScore) minScore = s.score;
      if (s.score > maxScore) maxScore = s.score;
      points.push({
        id: s.id,
        score: s.score,
        recordedOn: s.recorded_on,
      });
    }

    result.push({
      key,
      personId: latest.person_id,
      personName: latest.person_name,
      bureau: latest.bureau.trim() || earliest.bureau.trim(),
      points,
      earliestScore: earliest.score,
      previousScore: previous ? previous.score : null,
      latestScore: latest.score,
      earliestDate: earliest.recorded_on,
      latestDate: latest.recorded_on,
      deltaFromPrevious: previous ? latest.score - previous.score : null,
      deltaFromEarliest: latest.score - earliest.score,
      minScore,
      maxScore,
    });
  }

  result.sort((a, b) => {
    const nameA = a.personName.toLowerCase();
    const nameB = b.personName.toLowerCase();
    if (nameA < nameB) return -1;
    if (nameA > nameB) return 1;
    if (a.personId !== b.personId) return a.personId - b.personId;
    const bureauA = a.bureau.toLowerCase();
    const bureauB = b.bureau.toLowerCase();
    if (bureauA < bureauB) return -1;
    if (bureauA > bureauB) return 1;
    return 0;
  });

  return result;
}

function roundCoord(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Computes bounded SVG polyline coordinates for a credit score series.
 * Handles flat series (`min === max`), 1-point, 2-point, and long series
 * safely without ever producing `NaN`.
 */
export function buildSparklineGeometry(
  points: readonly CreditScoreSparklinePoint[],
  width = SPARKLINE_DEFAULT_WIDTH,
  height = SPARKLINE_DEFAULT_HEIGHT,
  pad = SPARKLINE_DEFAULT_PAD,
): SparklineGeometry {
  const safeWidth = Number.isFinite(width) && width > 0 ? width : SPARKLINE_DEFAULT_WIDTH;
  const safeHeight = Number.isFinite(height) && height > 0 ? height : SPARKLINE_DEFAULT_HEIGHT;
  const maxPad = Math.max(0, Math.min(safeWidth, safeHeight) / 2 - 0.5);
  const safePad =
    Number.isFinite(pad) && pad >= 0 ? Math.min(pad, maxPad) : Math.min(SPARKLINE_DEFAULT_PAD, maxPad);

  const validPoints = points.filter((p) => Number.isFinite(p.score));
  if (validPoints.length === 0) {
    return {
      width: safeWidth,
      height: safeHeight,
      pad: safePad,
      coordinates: [],
      polylinePoints: "",
      lastPoint: null,
    };
  }

  let min = validPoints[0]!.score;
  let max = validPoints[0]!.score;
  for (const pt of validPoints) {
    if (pt.score < min) min = pt.score;
    if (pt.score > max) max = pt.score;
  }

  const innerW = Math.max(0, safeWidth - safePad * 2);
  const innerH = Math.max(0, safeHeight - safePad * 2);
  const span = max - min;
  const count = validPoints.length;

  const coordinates: SparklineCoordinate[] = validPoints.map((pt, index) => {
    const xRaw = count === 1 ? safePad + innerW / 2 : safePad + (index / (count - 1)) * innerW;
    const yRaw =
      span === 0
        ? safePad + innerH / 2
        : safePad + innerH - ((pt.score - min) / span) * innerH;
    return {
      x: roundCoord(xRaw),
      y: roundCoord(yRaw),
      score: pt.score,
      recordedOn: pt.recordedOn,
    };
  });

  const polylinePoints = coordinates.map((c) => `${c.x},${c.y}`).join(" ");
  const lastPoint = coordinates[coordinates.length - 1] ?? null;

  return {
    width: safeWidth,
    height: safeHeight,
    pad: safePad,
    coordinates,
    polylinePoints,
    lastPoint,
  };
}

export interface CreditScoreSparklineProps {
  series: CreditScoreSeries;
  accentColor: string;
  maskAmounts?: boolean;
}

export const CreditScoreSparkline = memo(function CreditScoreSparkline({
  series,
  accentColor,
  maskAmounts = false,
}: CreditScoreSparklineProps) {
  const { locale, t, formatDate } = useI18n();

  const geometry = useMemo(
    () =>
      buildSparklineGeometry(
        series.points,
        SPARKLINE_DEFAULT_WIDTH,
        SPARKLINE_DEFAULT_HEIGHT,
        SPARKLINE_DEFAULT_PAD,
      ),
    [series.points],
  );

  const dateRangeLabel = useMemo(() => {
    const startMonth = formatSparklineMonthYear(series.earliestDate, locale);
    const endMonth = formatSparklineMonthYear(series.latestDate, locale);
    if (startMonth === endMonth) {
      return `${formatDate(series.earliestDate)} - ${formatDate(series.latestDate)}`;
    }
    return `${startMonth} - ${endMonth}`;
  }, [formatDate, locale, series.earliestDate, series.latestDate]);

  const trendTone: "up" | "down" | "flat" =
    series.deltaFromEarliest > 0
      ? "up"
      : series.deltaFromEarliest < 0
        ? "down"
        : "flat";

  const ariaLabel = t("id-score-sparkline-aria", {
    person: series.personName,
    bureau: series.bureau,
    count: series.points.length,
    earliest: formatDate(series.earliestDate),
    latest: formatDate(series.latestDate),
    min: series.minScore,
    max: series.maxScore,
  });

  const cardStyle = { "--row-owner-accent": accentColor } as CSSProperties;

  return (
    <article
      className="credit-sparkline-card"
      style={cardStyle}
      data-testid={`credit-sparkline-card-${series.personId}-${series.bureau}`}
      data-trend-tone={trendTone}
    >
      <div className="credit-sparkline-header">
        <div className="credit-sparkline-identity">
          <span
            className="owner-dot"
            style={{ background: accentColor }}
            aria-hidden="true"
          />
          <strong className="credit-sparkline-person">{series.personName}</strong>
          <span className="tag-badge">{series.bureau}</span>
        </div>
        {!maskAmounts && (
          <CreditScoreDeltaBadge
            delta={series.deltaFromEarliest}
            testId={`credit-sparkline-delta-${series.personId}-${series.bureau}`}
          />
        )}
      </div>

      <div className="credit-sparkline-body">
        <div className="credit-sparkline-score-wrap">
          {maskAmounts ? (
            <span
              className="credit-sparkline-score mono-num amount-masked"
              data-mask-dots="true"
              data-testid={`credit-sparkline-score-${series.personId}-${series.bureau}`}
            >
              ••••
            </span>
          ) : (
            <span
              className="credit-sparkline-score mono-num"
              data-testid={`credit-sparkline-score-${series.personId}-${series.bureau}`}
            >
              {series.latestScore}
            </span>
          )}
          <span className="field-hint mono-num">
            {t("id-score-sparkline-obs-count", { count: series.points.length })}
          </span>
        </div>

        {maskAmounts ? (
          <div
            className="credit-sparkline-masked"
            data-testid={`credit-sparkline-masked-${series.personId}-${series.bureau}`}
          >
            {t("id-score-sparkline-masked")}
          </div>
        ) : (
          <svg
            className={`credit-sparkline-svg credit-sparkline-svg--${trendTone}`}
            viewBox={`0 0 ${geometry.width} ${geometry.height}`}
            role="img"
            aria-label={ariaLabel}
            data-testid={`credit-sparkline-svg-${series.personId}-${series.bureau}`}
          >
            <polyline
              className="credit-sparkline-line"
              points={geometry.polylinePoints}
              fill="none"
            />
            {geometry.lastPoint && (
              <circle
                className="credit-sparkline-dot"
                cx={geometry.lastPoint.x}
                cy={geometry.lastPoint.y}
                r={3}
              />
            )}
          </svg>
        )}
      </div>

      <div className="credit-sparkline-meta">
        {!maskAmounts && (
          <span
            className="field-hint mono-num"
            data-testid={`credit-sparkline-range-${series.personId}-${series.bureau}`}
          >
            {t("id-score-sparkline-range", {
              min: series.minScore,
              max: series.maxScore,
            })}
          </span>
        )}
        <span
          className="field-hint mono-num"
          data-testid={`credit-sparkline-dates-${series.personId}-${series.bureau}`}
        >
          {dateRangeLabel}
        </span>
      </div>
    </article>
  );
});

export interface CreditScoreSparklineStripProps {
  scores: readonly CreditScoreDto[];
  peopleById: ReadonlyMap<number, PersonDto>;
  maskAmounts?: boolean;
}

export const CreditScoreSparklineStrip = memo(function CreditScoreSparklineStrip({
  scores,
  peopleById,
  maskAmounts = false,
}: CreditScoreSparklineStripProps) {
  const { t } = useI18n();
  const seriesList = useMemo(() => groupCreditScoreSeries(scores), [scores]);

  if (seriesList.length === 0) {
    return null;
  }

  return (
    <div
      className="nw-chart-card credit-score-sparkline-strip"
      data-testid="credit-score-sparkline-strip"
    >
      <strong>{t("id-score-trends-title")}</strong>
      <div className="credit-sparkline-grid">
        {seriesList.map((series) => (
          <CreditScoreSparkline
            key={series.key}
            series={series}
            accentColor={peopleById.get(series.personId)?.color ?? "var(--color-joint-accent)"}
            maskAmounts={maskAmounts}
          />
        ))}
      </div>
    </div>
  );
});
