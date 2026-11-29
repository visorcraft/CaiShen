// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";

/** Minimum passphrase length in Unicode scalar values (matches caishen-core). */
export const MIN_PASSPHRASE_CHARS = 8;

export type PassphraseStrengthTier = "empty" | "too-short" | "fair" | "good" | "strong";

export interface PassphraseStrengthResult {
  charCount: number;
  meetsMinimum: boolean;
  tier: PassphraseStrengthTier;
  segments: 0 | 1 | 2 | 3 | 4;
}

/** Whole-string repeat of a block no longer than 4 scalars. */
function isShortRepeat(scalars: readonly string[]): boolean {
  const count = scalars.length;
  const maxPeriod = Math.min(4, Math.floor(count / 2));
  for (let period = 1; period <= maxPeriod; period += 1) {
    let repeated = true;
    for (let index = period; index < count; index += 1) {
      if (scalars[index] !== scalars[index % period]) {
        repeated = false;
        break;
      }
    }
    if (repeated) {
      return true;
    }
  }
  return false;
}

/**
 * Advisory strength from Unicode scalar values (`Array.from` length), matching
 * Rust `.chars().count()`. Classes use Unicode properties; combining marks are
 * not a class. Short repeats and fewer than 6 distinct scalars stay at fair.
 * caishen-core still owns the 8-scalar acceptance rule.
 */
export function evaluatePassphraseStrength(passphrase: string): PassphraseStrengthResult {
  const scalars = Array.from(passphrase);
  const charCount = scalars.length;
  if (charCount === 0) {
    return {
      charCount: 0,
      meetsMinimum: false,
      tier: "empty",
      segments: 0,
    };
  }
  if (charCount < MIN_PASSPHRASE_CHARS) {
    return {
      charCount,
      meetsMinimum: false,
      tier: "too-short",
      segments: 1,
    };
  }

  const uniqueCount = new Set(scalars).size;
  const repetitive = isShortRepeat(scalars);
  let classes = 0;
  if (/\p{Ll}/u.test(passphrase)) classes += 1;
  if (/[\p{Lu}\p{Lt}]/u.test(passphrase)) classes += 1;
  if (/[\p{Lo}\p{Lm}]/u.test(passphrase)) classes += 1;
  if (/\p{N}/u.test(passphrase)) classes += 1;
  if (/[\p{P}\p{S}]/u.test(passphrase)) classes += 1;
  if (/\s/u.test(passphrase)) classes += 1;

  // Low diversity cannot reach good or strong, including long single-glyph runs.
  if (uniqueCount < 6 || repetitive) {
    return {
      charCount,
      meetsMinimum: true,
      tier: "fair",
      segments: 2,
    };
  }

  if (
    (charCount >= 20 && uniqueCount >= 8) ||
    (charCount >= 14 && classes >= 2) ||
    (charCount >= 12 && classes >= 3)
  ) {
    return {
      charCount,
      meetsMinimum: true,
      tier: "strong",
      segments: 4,
    };
  }

  let score = 0;
  if (charCount >= 12) score += 1;
  if (charCount >= 16) score += 1;
  if (classes >= 2) score += 1;
  if (classes >= 3) score += 1;

  if (score >= 2) {
    return {
      charCount,
      meetsMinimum: true,
      tier: "good",
      segments: 3,
    };
  }

  return {
    charCount,
    meetsMinimum: true,
    tier: "fair",
    segments: 2,
  };
}

export interface PassphraseStrengthMeterProps {
  passphrase: string;
  confirmPassphrase?: string;
  showMatchCheck?: boolean;
  testId?: string;
}

const SEGMENT_INDICES = [0, 1, 2, 3] as const;

export const PassphraseStrengthMeter = memo(function PassphraseStrengthMeter({
  passphrase,
  confirmPassphrase = "",
  showMatchCheck = false,
  testId = "passphrase-strength-meter",
}: PassphraseStrengthMeterProps) {
  const { t } = useI18n();
  const result = useMemo(() => evaluatePassphraseStrength(passphrase), [passphrase]);

  const tierLabel = useMemo(() => {
    switch (result.tier) {
      case "too-short":
        return t("passphrase-strength-too-short", {
          count: result.charCount,
          min: MIN_PASSPHRASE_CHARS,
        });
      case "fair":
        return t("passphrase-strength-fair");
      case "good":
        return t("passphrase-strength-good");
      case "strong":
        return t("passphrase-strength-strong");
      case "empty":
      default:
        return "";
    }
  }, [result.charCount, result.tier, t]);

  const matchesConfirm = passphrase.length > 0 && passphrase === confirmPassphrase;

  return (
    <div
      className="passphrase-meter"
      data-testid={testId}
      data-strength-tier={result.tier}
    >
      <div className="passphrase-meter-row">
        <div
          className="passphrase-meter-bars"
          role="progressbar"
          aria-label={t("passphrase-strength-aria")}
          aria-valuemin={0}
          aria-valuemax={4}
          aria-valuenow={result.segments}
          aria-valuetext={tierLabel || undefined}
          data-testid={`${testId}-bar`}
        >
          {SEGMENT_INDICES.map((idx) => {
            const filled = idx < result.segments;
            const segTierClass = filled
              ? `passphrase-meter-seg--${result.tier}`
              : "passphrase-meter-seg--empty";
            return (
              <span
                key={idx}
                className={`passphrase-meter-seg ${segTierClass}`}
                aria-hidden="true"
                data-testid={`${testId}-seg-${idx}`}
                data-filled={filled ? "true" : "false"}
              />
            );
          })}
        </div>
        {tierLabel && (
          <span
            className={`passphrase-meter-label passphrase-meter-label--${result.tier}`}
            aria-live="polite"
            data-testid={`${testId}-label`}
          >
            {tierLabel}
          </span>
        )}
      </div>

      <div className="passphrase-meter-checks">
        <span
          className={
            result.meetsMinimum
              ? "passphrase-check passphrase-check--ok"
              : "passphrase-check"
          }
          data-testid={`${testId}-check-min`}
          data-met={result.meetsMinimum ? "true" : "false"}
        >
          <span className="passphrase-check-icon" aria-hidden="true">
            {result.meetsMinimum ? "✓" : "○"}
          </span>
          <span>{t("passphrase-check-min-chars", { min: MIN_PASSPHRASE_CHARS })}</span>
        </span>

        {showMatchCheck && (
          <span
            className={
              matchesConfirm
                ? "passphrase-check passphrase-check--ok"
                : "passphrase-check"
            }
            data-testid={`${testId}-check-match`}
            data-met={matchesConfirm ? "true" : "false"}
          >
            <span className="passphrase-check-icon" aria-hidden="true">
              {matchesConfirm ? "✓" : "○"}
            </span>
            <span>{t("passphrase-check-match")}</span>
          </span>
        )}
      </div>
    </div>
  );
});
