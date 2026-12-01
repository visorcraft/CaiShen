// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { parseStrictBigInt } from "@/i18n/format";
import type {
  AccountRowDto,
  EducationCourseDto,
  EducationFundingDto,
  MinorUnitsString,
  RetirementEducationRowDto,
} from "@/ipc/types";
import { isClosedOnDate } from "./StatusFilterBar";
import { creditsBpsToEditable } from "./formHelpers";
import { reportingAmountForAccount } from "./spreadsheet/sheetActions";
import { MaskedValue } from "./MaskedValue";

const DEFAULT_GRADED_WEIGHT_BPS = 10_000n;

/**
 * Standard 4.0 letter-grade scale stored in tenths (`40` = 4.0, `37` = 3.7, ..., `0` = 0.0)
 * so weighted GPA computation uses exact BigInt arithmetic with zero floating-point drift.
 */
const LETTER_GRADE_TENTHS: Readonly<Record<string, bigint>> = {
  "A+": 40n,
  A: 40n,
  "A-": 37n,
  "B+": 33n,
  B: 30n,
  "B-": 27n,
  "C+": 23n,
  C: 20n,
  "C-": 17n,
  "D+": 13n,
  D: 10n,
  "D-": 7n,
  F: 0n,
};

export interface EducationStudentKpiMetrics {
  /** Sum of completed course credits in basis points (`10_000` = 1.0 credit). */
  completedCreditsBps: number;
  completedCreditsDisplay: string;
  completedCourseCount: number;

  /** Sum of in-progress course credits in basis points (`10_000` = 1.0 credit). */
  inProgressCreditsBps: number;
  inProgressCreditsDisplay: string;
  inProgressCourseCount: number;

  /** Weighted GPA in hundredths (`385` = 3.85), or `null` when no graded completed courses exist. */
  gpaHundredths: number | null;
  gpaDisplay: string | null;
  gradedCourseCount: number;

  /** Exact BigInt sum of non-tuition funding entries in `reportingCurrency`. */
  totalFundingMinor: MinorUnitsString;
  fundingEntryCount: number;
  fundingOtherCurrencyCount: number;

  /** Exact BigInt sum of known open 529/education account balances in `reportingCurrency`, or `null` when none known. */
  educationBalanceMinor: MinorUnitsString | null;
  balanceAccountCount: number;
  balanceExcludedCount: number;
}

/**
 * Maps a standard letter grade to exact tenths on a 4.0 scale (`A`/`A+` = 40n, `A-` = 37n, ..., `F` = 0n).
 * Returns `null` for non-GPA marks such as `P`, `NP`, `W`, `CR`, or blank strings.
 */
export function gradeMarkToTenths(gradeMark: string | null | undefined): bigint | null {
  if (!gradeMark) {
    return null;
  }
  const normalized = gradeMark.trim().toUpperCase();
  if (!normalized) {
    return null;
  }
  return Object.prototype.hasOwnProperty.call(LETTER_GRADE_TENTHS, normalized)
    ? LETTER_GRADE_TENTHS[normalized]!
    : null;
}

function formatGpaHundredths(hundredths: bigint): string {
  const isNeg = hundredths < 0n;
  const abs = isNeg ? -hundredths : hundredths;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, "0");
  return `${isNeg ? "-" : ""}${whole.toString()}.${frac}`;
}

export interface WeightedGpaSummary {
  /** Weighted GPA in hundredths (`385` = 3.85), or `null` when no graded completed courses exist. */
  gpaHundredths: number | null;
  gpaDisplay: string | null;
  gradedCourseCount: number;
}

/**
 * Computes credit-weighted GPA across completed letter-graded courses using exact BigInt
 * arithmetic (ignoring non-completed, pass/fail, withdrawn, ungraded, and explicit 0-credit courses).
 */
export function computeWeightedGpa(
  courses: readonly EducationCourseDto[],
): WeightedGpaSummary {
  let weightedGradeSum = 0n;
  let gradedWeightTotal = 0n;
  let gradedCourseCount = 0;

  for (const course of courses) {
    if (course.status !== "completed") {
      continue;
    }
    const gradeTenths = gradeMarkToTenths(course.grade_mark);
    if (gradeTenths === null) {
      continue;
    }
    const hasExplicitZeroCredits =
      typeof course.credits_bps === "number" &&
      Number.isFinite(course.credits_bps) &&
      Math.round(course.credits_bps) <= 0;
    if (hasExplicitZeroCredits) {
      continue;
    }
    const validCreditsBps =
      typeof course.credits_bps === "number" &&
      Number.isFinite(course.credits_bps) &&
      course.credits_bps > 0
        ? Math.round(course.credits_bps)
        : 0;
    const weight = validCreditsBps > 0 ? BigInt(validCreditsBps) : DEFAULT_GRADED_WEIGHT_BPS;
    weightedGradeSum += gradeTenths * weight;
    gradedWeightTotal += weight;
    gradedCourseCount += 1;
  }

  if (gradedCourseCount === 0 || gradedWeightTotal <= 0n) {
    return { gpaHundredths: null, gpaDisplay: null, gradedCourseCount: 0 };
  }

  const gpaHundredthsBig = (weightedGradeSum * 10n + gradedWeightTotal / 2n) / gradedWeightTotal;
  return {
    gpaHundredths: Number(gpaHundredthsBig),
    gpaDisplay: formatGpaHundredths(gpaHundredthsBig),
    gradedCourseCount,
  };
}

function extractAccount(item: RetirementEducationRowDto | AccountRowDto): AccountRowDto {
  return "account" in item ? item.account : item;
}

/**
 * Computes exact per-student (or household) education KPIs:
 * - Completed and in-progress credits using exact integer `credits_bps` (`10_000` = 1.0 credit).
 * - Weighted cumulative GPA across completed letter-graded courses using exact BigInt math
 *   (ignoring pass/fail, withdrawn, and ungraded courses).
 * - Exact BigInt sum of funding & aid entries (scholarships, grants, 529 withdrawals, out-of-pocket)
 *   matching `reportingCurrency` (excluding tuition charges and other currencies).
 * - Exact BigInt sum of known open 529/education account balances in `reportingCurrency`,
 *   excluding unknown (`null`) balances and missing-FX accounts cleanly.
 */
export function computeEducationStudentKpis(
  courses: readonly EducationCourseDto[],
  funding: readonly EducationFundingDto[],
  educationAccounts: readonly (RetirementEducationRowDto | AccountRowDto)[],
  reportingCurrency: string,
  _reportingScale?: number,
  today?: string,
): EducationStudentKpiMetrics {
  let completedCreditsBps = 0;
  let completedCourseCount = 0;
  let inProgressCreditsBps = 0;
  let inProgressCourseCount = 0;

  for (const course of courses) {
    const validCreditsBps =
      typeof course.credits_bps === "number" &&
      Number.isFinite(course.credits_bps) &&
      course.credits_bps > 0
        ? Math.round(course.credits_bps)
        : 0;

    if (course.status === "completed") {
      completedCourseCount += 1;
      completedCreditsBps += validCreditsBps;
    } else if (course.status === "in_progress") {
      inProgressCourseCount += 1;
      inProgressCreditsBps += validCreditsBps;
    }
  }

  const { gpaHundredths, gpaDisplay, gradedCourseCount } = computeWeightedGpa(courses);

  const targetCurrency = reportingCurrency.trim().toUpperCase();
  let fundingSum = 0n;
  let fundingEntryCount = 0;
  let fundingOtherCurrencyCount = 0;

  for (const entry of funding) {
    if (entry.kind === "tuition") {
      continue;
    }
    const entryCurrency = entry.currency_code.trim().toUpperCase();
    if (entryCurrency !== targetCurrency) {
      fundingOtherCurrencyCount += 1;
      continue;
    }
    const parsed = parseStrictBigInt(entry.amount_minor);
    if (parsed !== null) {
      fundingSum += parsed;
      fundingEntryCount += 1;
    }
  }

  let balanceSum = 0n;
  let balanceAccountCount = 0;
  let balanceExcludedCount = 0;

  for (const item of educationAccounts) {
    const acc = extractAccount(item);
    if (isClosedOnDate(acc.closed_on, today)) {
      continue;
    }
    const reportingBalStr = reportingAmountForAccount(acc, reportingCurrency);
    const reportingBal = reportingBalStr !== null ? parseStrictBigInt(reportingBalStr) : null;
    if (reportingBal !== null) {
      balanceSum += reportingBal;
      balanceAccountCount += 1;
    } else {
      balanceExcludedCount += 1;
    }
  }

  return {
    completedCreditsBps,
    completedCreditsDisplay: creditsBpsToEditable(completedCreditsBps) || "0",
    completedCourseCount,
    inProgressCreditsBps,
    inProgressCreditsDisplay: creditsBpsToEditable(inProgressCreditsBps) || "0",
    inProgressCourseCount,
    gpaHundredths,
    gpaDisplay,
    gradedCourseCount,
    totalFundingMinor: fundingSum.toString(),
    fundingEntryCount,
    fundingOtherCurrencyCount,
    educationBalanceMinor: balanceAccountCount > 0 ? balanceSum.toString() : null,
    balanceAccountCount,
    balanceExcludedCount,
  };
}

export interface EducationStudentKpiStripProps {
  courses: readonly EducationCourseDto[];
  funding: readonly EducationFundingDto[];
  educationAccounts: readonly (RetirementEducationRowDto | AccountRowDto)[];
  reportingCurrency: string;
  reportingScale: number;
  today?: string;
  maskAmounts?: boolean;
}

export const EducationStudentKpiStrip = memo(function EducationStudentKpiStrip({
  courses,
  funding,
  educationAccounts,
  reportingCurrency,
  reportingScale,
  today = "",
  maskAmounts = false,
}: EducationStudentKpiStripProps) {
  const { t, formatMoney } = useI18n();

  const metrics = useMemo(
    () =>
      computeEducationStudentKpis(
        courses,
        funding,
        educationAccounts,
        reportingCurrency,
        reportingScale,
        today,
      ),
    [courses, educationAccounts, funding, reportingCurrency, reportingScale, today],
  );

  const formattedFunding = formatMoney(
    metrics.totalFundingMinor,
    reportingCurrency,
    reportingScale,
  );
  const formattedBalance =
    metrics.educationBalanceMinor !== null
      ? formatMoney(metrics.educationBalanceMinor, reportingCurrency, reportingScale)
      : t("balance-unknown-dash");

  return (
    <section
      data-testid="edu-kpi-strip"
      className="kpi-strip edu-kpi-strip"
      aria-label={t("edu-kpi-aria")}
    >
      <div className="kpi-card" data-testid="edu-kpi-credits">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("edu-kpi-credits")}</span>
        </div>
        <div className="kpi-card-value mono-num" data-testid="edu-kpi-credits-value">
          {metrics.completedCreditsDisplay}
        </div>
        <div className="kpi-card-sub">
          <span>{t("edu-kpi-courses-count", { count: metrics.completedCourseCount })}</span>
        </div>
      </div>

      <div className="kpi-card" data-testid="edu-kpi-in-progress">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("edu-kpi-in-progress")}</span>
        </div>
        <div className="kpi-card-value mono-num" data-testid="edu-kpi-in-progress-value">
          {metrics.inProgressCreditsDisplay}
        </div>
        <div className="kpi-card-sub">
          <span>{t("edu-kpi-courses-count", { count: metrics.inProgressCourseCount })}</span>
        </div>
      </div>

      <div className="kpi-card" data-testid="edu-kpi-gpa">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("edu-kpi-gpa")}</span>
        </div>
        <div className="kpi-card-value mono-num" data-testid="edu-kpi-gpa-value">
          {metrics.gpaDisplay ?? t("balance-unknown-dash")}
        </div>
        <div className="kpi-card-sub">
          <span>{t("edu-kpi-graded-count", { count: metrics.gradedCourseCount })}</span>
        </div>
      </div>

      <div className="kpi-card" data-testid="edu-kpi-funding">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("edu-kpi-funding")}</span>
        </div>
        <MaskedValue
          as="div"
          value={formattedFunding}
          masked={maskAmounts}
          className="kpi-card-value mono-num"
          testId="edu-kpi-funding-value"
        />
        <div className="kpi-card-sub">
          <span>{t("edu-kpi-entries-count", { count: metrics.fundingEntryCount })}</span>
          {metrics.fundingOtherCurrencyCount > 0 && (
            <span className="kpi-card-excluded" data-testid="edu-kpi-funding-excluded">
              {t("edu-kpi-excluded", { count: metrics.fundingOtherCurrencyCount })}
            </span>
          )}
        </div>
      </div>

      <div className="kpi-card" data-testid="edu-kpi-balance">
        <div className="kpi-card-header">
          <span className="kpi-card-label">{t("edu-kpi-balance")}</span>
        </div>
        <MaskedValue
          as="div"
          value={formattedBalance}
          masked={maskAmounts && metrics.educationBalanceMinor !== null}
          className="kpi-card-value mono-num"
          testId="edu-kpi-balance-value"
        />
        <div className="kpi-card-sub">
          <span>{t("edu-kpi-accounts-count", { count: metrics.balanceAccountCount })}</span>
          {metrics.balanceExcludedCount > 0 && (
            <span className="kpi-card-excluded" data-testid="edu-kpi-balance-excluded">
              {t("edu-kpi-excluded", { count: metrics.balanceExcludedCount })}
            </span>
          )}
        </div>
      </div>
    </section>
  );
});
