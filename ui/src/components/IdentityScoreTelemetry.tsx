/*
 * SPDX-FileCopyrightText: 2026 VisorCraft LLC
 * SPDX-License-Identifier: GPL-3.0-only
 */

import { memo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { civilDaysBetween } from "@/i18n/format";
import type { CreditScoreDto } from "@/ipc/types";

export const DOCUMENT_EXPIRY_SOON_DAYS = 180;

export type DocumentExpiryTone = "expired" | "urgent" | "soon" | "valid";

export interface DocumentExpiryClassification {
  tone: DocumentExpiryTone;
  daysRemaining: number;
  badgeClass: "badge--stale" | "badge--aging" | "badge--fresh";
}

/**
 * Classifies an identity document expiration date (`YYYY-MM-DD`) relative to `todayIso`
 * using strict UTC civil day math:
 * - `< 0`      -> `"expired"` (`.badge--stale`)
 * - `0`        -> `"urgent"`  (`.badge--stale`)
 * - `1..=180`  -> `"soon"`    (`.badge--aging`, catches the 6-month passport validity window)
 * - `> 180`    -> `"valid"`   (`.badge--fresh`)
 */
export function classifyDocumentExpiry(
  expiresOn: string | null | undefined,
  todayIso: string,
): DocumentExpiryClassification | null {
  if (!expiresOn || !expiresOn.trim() || !todayIso || !todayIso.trim()) {
    return null;
  }
  const daysRemaining = civilDaysBetween(todayIso, expiresOn);
  if (daysRemaining === null) {
    return null;
  }
  if (daysRemaining < 0) {
    return { tone: "expired", daysRemaining, badgeClass: "badge--stale" };
  }
  if (daysRemaining === 0) {
    return { tone: "urgent", daysRemaining: 0, badgeClass: "badge--stale" };
  }
  if (daysRemaining <= DOCUMENT_EXPIRY_SOON_DAYS) {
    return { tone: "soon", daysRemaining, badgeClass: "badge--aging" };
  }
  return { tone: "valid", daysRemaining, badgeClass: "badge--fresh" };
}

/**
 * Groups credit score observations by `(person_id, bureau)`, sorts each series
 * chronologically by `recorded_on` ascending with `id` ascending as tie-breaker,
 * and returns a map of `score.id -> integer delta` vs the immediately preceding
 * observation in the same series (`null` for the first observation in each series).
 */
export function computeCreditScoreDeltas(
  scores: readonly CreditScoreDto[],
): Map<number, number | null> {
  const result = new Map<number, number | null>();
  if (scores.length === 0) {
    return result;
  }

  const groups = new Map<string, CreditScoreDto[]>();
  for (const entry of scores) {
    const key = `${entry.person_id}\0${entry.bureau.trim().toLowerCase()}`;
    const bucket = groups.get(key);
    if (bucket) {
      bucket.push(entry);
    } else {
      groups.set(key, [entry]);
    }
  }

  for (const series of groups.values()) {
    series.sort((a, b) => {
      if (a.recorded_on < b.recorded_on) return -1;
      if (a.recorded_on > b.recorded_on) return 1;
      return a.id - b.id;
    });
    for (let i = 0; i < series.length; i += 1) {
      const current = series[i]!;
      if (i === 0) {
        result.set(current.id, null);
      } else {
        const previous = series[i - 1]!;
        result.set(current.id, current.score - previous.score);
      }
    }
  }

  return result;
}

export type CreditScoreBand = "strong" | "good" | "fair";

export interface CreditScoreBandClassification {
  band: CreditScoreBand;
  badgeClass: "badge--fresh" | "badge--info" | "badge--aging";
}

/**
 * Classifies a standard FICO / Vantage credit score into a subtle display band:
 * - `>= 740` -> `"strong"` (`.badge--fresh`)
 * - `670..=739` -> `"good"` (`.badge--info`)
 * - `< 670` -> `"fair"` (`.badge--aging`)
 */
export function classifyCreditScoreBand(score: number): CreditScoreBandClassification {
  if (score >= 740) {
    return { band: "strong", badgeClass: "badge--fresh" };
  }
  if (score >= 670) {
    return { band: "good", badgeClass: "badge--info" };
  }
  return { band: "fair", badgeClass: "badge--aging" };
}

export interface IdentityExpiryBadgeProps {
  expiresOn: string | null | undefined;
  today: string;
  compact?: boolean;
  testId?: string;
}

export const IdentityExpiryBadge = memo(function IdentityExpiryBadge({
  expiresOn,
  today,
  compact = false,
  testId,
}: IdentityExpiryBadgeProps) {
  const { t } = useI18n();
  const info = classifyDocumentExpiry(expiresOn, today);
  if (!info) {
    return null;
  }

  let label: string;
  switch (info.tone) {
    case "expired":
      label = t("id-expiry-expired-days", { days: Math.abs(info.daysRemaining) });
      break;
    case "urgent":
      label = t("id-expiry-today");
      break;
    case "soon":
      label = t("id-expiry-in-days", { days: info.daysRemaining });
      break;
    case "valid":
      label = t("id-expiry-valid-days", { days: info.daysRemaining });
      break;
  }

  return (
    <span
      className={`badge ${info.badgeClass} id-expiry-badge${compact ? " id-expiry-badge--compact" : ""}`}
      data-testid={testId}
      data-expiry-tone={info.tone}
      title={label}
    >
      {label}
    </span>
  );
});

export interface CreditScoreDeltaBadgeProps {
  delta: number | null | undefined;
  testId?: string;
}

export const CreditScoreDeltaBadge = memo(function CreditScoreDeltaBadge({
  delta,
  testId,
}: CreditScoreDeltaBadgeProps) {
  const { t } = useI18n();
  if (delta === null || delta === undefined || !Number.isFinite(delta)) {
    return null;
  }

  if (delta > 0) {
    const label = t("score-delta-up", { points: delta });
    return (
      <span
        className="badge badge--fresh nw-delta--up score-delta-pill mono-num"
        data-testid={testId}
        data-score-delta="up"
        title={label}
      >
        {label}
      </span>
    );
  }

  if (delta < 0) {
    const label = t("score-delta-down", { points: Math.abs(delta) });
    return (
      <span
        className="badge badge--stale nw-delta--down score-delta-pill mono-num"
        data-testid={testId}
        data-score-delta="down"
        title={label}
      >
        {label}
      </span>
    );
  }

  const flatText = t("score-delta-flat");
  const flatLabel = t("score-delta-flat-label");
  return (
    <span
      className="badge badge--unknown nw-delta--flat score-delta-pill mono-num"
      data-testid={testId}
      data-score-delta="flat"
      aria-label={flatLabel}
      title={flatLabel}
    >
      {flatText}
    </span>
  );
});
