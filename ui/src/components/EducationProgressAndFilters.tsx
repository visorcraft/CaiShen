// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { EducationCourseDto } from "@/ipc/types";
import {
  classifyCourseStatus,
  computeCourseStatusCounts,
  computeCourseTermOptions,
  type CourseStatusFilter,
  type CourseTermOption,
} from "./EducationCoursesFilterBar";
import { computeWeightedGpa, type WeightedGpaSummary } from "./EducationStudentKpiStrip";
import { formatBpsAsCssPercent } from "./NetWorthBucketBar";

export { computeCourseStatusCounts, computeCourseTermOptions, type CourseTermOption };

export interface EducationDegreeProgress {
  /** Sum of completed course credits in basis points (`10_000n` = 1.0 credit). */
  readonly completedCreditsBps: bigint;
  /** Sum of in-progress course credits in basis points (`10_000n` = 1.0 credit). */
  readonly inProgressCreditsBps: bigint;
  /** Sum of planned course credits in basis points (`10_000n` = 1.0 credit). */
  readonly plannedCreditsBps: bigint;
  /** Sum of active (completed + in-progress + planned) course credits in basis points. */
  readonly totalCreditsBps: bigint;
  /** Optional explicit degree target credits in basis points, or null when unset. */
  readonly targetCreditsBps: bigint | null;
  readonly completedCredits: string;
  readonly inProgressCredits: string;
  readonly plannedCredits: string;
  readonly totalCredits: string;
  readonly targetCredits: string | null;
  readonly completedCourseCount: number;
  readonly inProgressCourseCount: number;
  readonly plannedCourseCount: number;
  /** Exact integer completion percentage (`0..=100`), computed with BigInt half-up rounding. */
  readonly completionPct: number;
  /** Completed segment share in basis points (`0n..=10_000n`) for CSS bar width. */
  readonly completedShareBps: bigint;
  /** In-progress segment share in basis points (`0n..=10_000n`), clamped so sum <= 10_000n. */
  readonly inProgressShareBps: bigint;
  readonly hasExplicitTarget: boolean;
  readonly weightedGpa: WeightedGpaSummary;
}

/**
 * Formats an exact BigInt credits-in-bps value (`10_000n` = `1` credit) into a clean
 * decimal string without floating-point conversion (`70_000n` -> `"7"`, `35_000n` -> `"3.5"`).
 */
export function formatCreditsBps(totalBps: bigint): string {
  const isNeg = totalBps < 0n;
  const abs = isNeg ? -totalBps : totalBps;
  const whole = abs / 10_000n;
  const rem = abs % 10_000n;
  const sign = isNeg && abs > 0n ? "-" : "";
  if (rem === 0n) {
    return `${sign}${whole.toString()}`;
  }
  const frac = rem.toString().padStart(4, "0").replace(/0+$/, "");
  return `${sign}${whole.toString()}.${frac}`;
}

function validPositiveCreditsBps(raw: number | null | undefined): bigint {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) {
    return 0n;
  }
  return BigInt(Math.round(raw));
}

function clampBps(value: bigint, max: bigint): bigint {
  if (value <= 0n) {
    return 0n;
  }
  return value > max ? max : value;
}

/**
 * Computes exact degree completion progress across a student's (or household's) courses
 * using integer BigInt basis-point arithmetic (`10_000n` = 1.0 credit) with zero float drift.
 *
 * Dropped/other courses are excluded from active degree credit progress.
 * When `targetCredits` (in whole/decimal credits, e.g. `120`) is omitted or `<= 0`,
 * the segmented bar uses total active tracked credits (`completed + in_progress + planned`)
 * as its proportional denominator.
 */
export function computeEducationDegreeProgress(
  courses: readonly EducationCourseDto[],
  targetCredits?: number | null,
): EducationDegreeProgress {
  let completedCreditsBps = 0n;
  let inProgressCreditsBps = 0n;
  let plannedCreditsBps = 0n;
  let completedCourseCount = 0;
  let inProgressCourseCount = 0;
  let plannedCourseCount = 0;

  for (const course of courses) {
    const bps = validPositiveCreditsBps(course.credits_bps);
    const bucket = classifyCourseStatus(course.status);
    if (bucket === "completed") {
      completedCourseCount += 1;
      completedCreditsBps += bps;
    } else if (bucket === "enrolled") {
      inProgressCourseCount += 1;
      inProgressCreditsBps += bps;
    } else if (bucket === "planned") {
      plannedCourseCount += 1;
      plannedCreditsBps += bps;
    }
  }

  const totalCreditsBps = completedCreditsBps + inProgressCreditsBps + plannedCreditsBps;
  const hasExplicitTarget =
    typeof targetCredits === "number" && Number.isFinite(targetCredits) && targetCredits > 0;
  const targetCreditsBps = hasExplicitTarget ? BigInt(Math.round(targetCredits * 10_000)) : null;
  const denominatorBps = targetCreditsBps ?? totalCreditsBps;

  let completionPct = 0;
  let completedShareBps = 0n;
  let inProgressShareBps = 0n;

  if (denominatorBps > 0n) {
    const rawPct = (completedCreditsBps * 100n + denominatorBps / 2n) / denominatorBps;
    completionPct = Number(rawPct > 100n ? 100n : rawPct < 0n ? 0n : rawPct);

    const rawCompletedShare =
      (completedCreditsBps * 10_000n + denominatorBps / 2n) / denominatorBps;
    completedShareBps = clampBps(rawCompletedShare, 10_000n);

    const remainingBps = 10_000n - completedShareBps;
    const rawInProgressShare =
      (inProgressCreditsBps * 10_000n + denominatorBps / 2n) / denominatorBps;
    inProgressShareBps = clampBps(rawInProgressShare, remainingBps);
  }

  const weightedGpa = computeWeightedGpa(courses);

  return {
    completedCreditsBps,
    inProgressCreditsBps,
    plannedCreditsBps,
    totalCreditsBps,
    targetCreditsBps,
    completedCredits: formatCreditsBps(completedCreditsBps),
    inProgressCredits: formatCreditsBps(inProgressCreditsBps),
    plannedCredits: formatCreditsBps(plannedCreditsBps),
    totalCredits: formatCreditsBps(totalCreditsBps),
    targetCredits: targetCreditsBps !== null ? formatCreditsBps(targetCreditsBps) : null,
    completedCourseCount,
    inProgressCourseCount,
    plannedCourseCount,
    completionPct,
    completedShareBps,
    inProgressShareBps,
    hasExplicitTarget,
    weightedGpa,
  };
}

/**
 * Filters education courses by optional term (`grade_or_term`), status bucket, and optional
 * free-text search query. Pure client-side helper requiring zero extra IPC calls.
 */
export function filterEducationCourses(
  courses: readonly EducationCourseDto[],
  termFilter: string | null,
  statusFilter: CourseStatusFilter,
  searchQuery = "",
): EducationCourseDto[] {
  const normalizedTerm = termFilter ? termFilter.trim() : "";
  const q = searchQuery.trim().toLowerCase();

  return courses.filter((course) => {
    if (normalizedTerm && (course.grade_or_term ?? "").trim() !== normalizedTerm) {
      return false;
    }
    if (statusFilter !== "all" && classifyCourseStatus(course.status) !== statusFilter) {
      return false;
    }
    if (!q) {
      return true;
    }
    const hay = [
      course.course_name,
      course.subject ?? "",
      course.grade_or_term ?? "",
      course.school_name ?? "",
      course.grade_mark ?? "",
      course.notes ?? "",
      course.person_name,
    ]
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });
}

export interface EducationDegreeProgressBarProps {
  courses: readonly EducationCourseDto[];
  targetCredits?: number | null;
}

export const EducationDegreeProgressBar = memo(function EducationDegreeProgressBar({
  courses,
  targetCredits = null,
}: EducationDegreeProgressBarProps) {
  const { t } = useI18n();

  const progress = useMemo(
    () => computeEducationDegreeProgress(courses, targetCredits),
    [courses, targetCredits],
  );

  if (courses.length === 0) {
    return null;
  }

  const completedWidth = formatBpsAsCssPercent(progress.completedShareBps);
  const inProgressWidth = formatBpsAsCssPercent(progress.inProgressShareBps);
  const showPct = progress.hasExplicitTarget || progress.totalCreditsBps > 0n;

  return (
    <section
      className="edu-degree-progress"
      aria-label={t("edu-degree-progress-aria")}
      data-testid="edu-degree-progress"
    >
      <div className="edu-degree-progress-header">
        <div className="edu-degree-progress-title-group">
          <span className="edu-degree-progress-title">{t("edu-degree-progress-title")}</span>
          {showPct && (
            <span
              className="tag-badge mono-num"
              data-testid="edu-degree-progress-pct"
            >
              {t("edu-degree-progress-pct", { pct: progress.completionPct })}
            </span>
          )}
        </div>
        <div className="edu-degree-progress-meta">
          {progress.weightedGpa.gpaDisplay !== null && (
            <span
              className="tag-badge mono-num"
              data-testid="edu-degree-progress-gpa"
            >
              {t("edu-degree-progress-gpa", { gpa: progress.weightedGpa.gpaDisplay })}
            </span>
          )}
          <span
            className="edu-degree-progress-target mono-num"
            data-testid="edu-degree-progress-target"
          >
            {progress.targetCredits !== null
              ? t("edu-degree-progress-of-target", { target: progress.targetCredits })
              : t("edu-degree-progress-total-tracked", { total: progress.totalCredits })}
          </span>
        </div>
      </div>

      <div
        className="edu-degree-progress-track"
        role="progressbar"
        aria-label={t("edu-degree-progress-aria")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress.completionPct}
        data-testid="edu-degree-progress-bar"
      >
        {progress.completedShareBps > 0n && (
          <div
            className="edu-degree-progress-seg edu-degree-progress-seg--completed"
            style={{ width: completedWidth }}
            data-testid="edu-degree-progress-seg-completed"
          />
        )}
        {progress.inProgressShareBps > 0n && (
          <div
            className="edu-degree-progress-seg edu-degree-progress-seg--in-progress"
            style={{ width: inProgressWidth }}
            data-testid="edu-degree-progress-seg-in-progress"
          />
        )}
      </div>

      <div className="edu-degree-progress-legend">
        <span className="edu-degree-progress-pill mono-num" data-testid="edu-degree-progress-completed">
          <span
            className="edu-degree-progress-dot edu-degree-progress-dot--completed"
            aria-hidden="true"
          />
          {t("edu-degree-progress-completed", { credits: progress.completedCredits })}
        </span>
        <span
          className="edu-degree-progress-pill mono-num"
          data-testid="edu-degree-progress-in-progress"
        >
          <span
            className="edu-degree-progress-dot edu-degree-progress-dot--in-progress"
            aria-hidden="true"
          />
          {t("edu-degree-progress-in-progress", { credits: progress.inProgressCredits })}
        </span>
        {progress.plannedCreditsBps > 0n && (
          <span className="edu-degree-progress-pill mono-num" data-testid="edu-degree-progress-planned">
            <span
              className="edu-degree-progress-dot edu-degree-progress-dot--planned"
              aria-hidden="true"
            />
            {t("edu-degree-progress-planned", { credits: progress.plannedCredits })}
          </span>
        )}
      </div>
    </section>
  );
});
