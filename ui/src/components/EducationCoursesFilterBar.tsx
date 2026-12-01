// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";
import type { EducationCourseDto } from "@/ipc/types";

export interface CourseTermOption {
  readonly term: string;
  readonly count: number;
}

export function computeCourseTermOptions(
  courses: readonly EducationCourseDto[],
): CourseTermOption[] {
  const counts = new Map<string, number>();
  for (const course of courses) {
    const term = (course.grade_or_term ?? "").trim();
    if (!term) {
      continue;
    }
    counts.set(term, (counts.get(term) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([term, count]) => ({ term, count }))
    .sort((a, b) => a.term.localeCompare(b.term, undefined, { numeric: true, sensitivity: "base" }));
}

export type CourseStatusFilter = "all" | "enrolled" | "completed" | "planned" | "other";

export type CourseStatusBucket = Exclude<CourseStatusFilter, "all">;

export interface CourseStatusCounts {
  all: number;
  enrolled: number;
  completed: number;
  planned: number;
  other: number;
}

export function classifyCourseStatus(status: string | null | undefined): CourseStatusBucket {
  const normalized = (status ?? "").trim().toLowerCase();
  if (normalized === "in_progress" || normalized === "enrolled") {
    return "enrolled";
  }
  if (normalized === "completed") {
    return "completed";
  }
  if (normalized === "planned") {
    return "planned";
  }
  return "other";
}

export function computeCourseStatusCounts(
  courses: readonly EducationCourseDto[],
): CourseStatusCounts {
  const counts: CourseStatusCounts = {
    all: courses.length,
    enrolled: 0,
    completed: 0,
    planned: 0,
    other: 0,
  };
  for (const course of courses) {
    const bucket = classifyCourseStatus(course.status);
    counts[bucket] += 1;
  }
  return counts;
}

export function filterEducationCourses(
  courses: readonly EducationCourseDto[],
  statusFilter: CourseStatusFilter,
  searchQuery: string,
  termFilter: string | null = null,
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

export interface EducationCoursesFilterBarProps {
  courses: readonly EducationCourseDto[];
  filteredCount: number;
  statusFilter: CourseStatusFilter;
  onStatusFilterChange: (next: CourseStatusFilter) => void;
  termFilter?: string | null;
  onTermFilterChange?: (next: string | null) => void;
  searchQuery: string;
  onSearchQueryChange: (next: string) => void;
  hideSearch?: boolean;
  onClearFilters: () => void;
}

export const EducationCoursesFilterBar = memo(function EducationCoursesFilterBar({
  courses,
  filteredCount,
  statusFilter,
  onStatusFilterChange,
  termFilter = null,
  onTermFilterChange,
  searchQuery,
  onSearchQueryChange,
  hideSearch = false,
  onClearFilters,
}: EducationCoursesFilterBarProps) {
  const { t, formatInt } = useI18n();

  const counts = useMemo(() => computeCourseStatusCounts(courses), [courses]);
  const termOptions = useMemo(() => computeCourseTermOptions(courses), [courses]);

  if (courses.length === 0) {
    return null;
  }

  const normalizedTermFilter = termFilter ? termFilter.trim() : null;
  const hasActiveFilters =
    statusFilter !== "all" || normalizedTermFilter !== null || searchQuery.trim().length > 0;
  const showMeta = hasActiveFilters || filteredCount === 0;

  const displayedTerms =
    normalizedTermFilter && !termOptions.some((opt) => opt.term === normalizedTermFilter)
      ? [...termOptions, { term: normalizedTermFilter, count: 0 }]
      : termOptions;

  const statusChips: {
    id: CourseStatusFilter;
    labelKey: StaticMessageId;
    count: number;
  }[] = [
    { id: "all", labelKey: "edu-courses-filter-all", count: counts.all },
    { id: "enrolled", labelKey: "edu-courses-filter-enrolled", count: counts.enrolled },
    { id: "completed", labelKey: "edu-courses-filter-completed", count: counts.completed },
    { id: "planned", labelKey: "edu-courses-filter-planned", count: counts.planned },
  ];

  if (counts.other > 0 || statusFilter === "other") {
    statusChips.push({
      id: "other",
      labelKey: "edu-courses-filter-other",
      count: counts.other,
    });
  }

  return (
    <div className="budget-bills-filter-bar" data-testid="edu-courses-filter-bar">
      <div className="budget-bills-filter-controls">
        <div
          className="budget-filter-group"
          role="group"
          aria-label={t("edu-courses-filter-status-aria")}
          data-testid="edu-course-status-filter"
        >
          {statusChips.map((chip) => {
            const active = statusFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                className={active ? "sub-filter-pill sub-filter-pill--active" : "sub-filter-pill"}
                aria-pressed={active}
                data-testid={`edu-course-filter-${chip.id}`}
                onClick={() => onStatusFilterChange(chip.id)}
              >
                <span>{t(chip.labelKey)}</span>
                <span
                  className="sub-filter-count mono-num"
                  data-testid={`edu-course-filter-${chip.id}-count`}
                >
                  {formatInt(chip.count)}
                </span>
              </button>
            );
          })}
        </div>

        {!hideSearch && (
        <div className="register-quick-search-wrap">
          <input
            type="search"
            className={
              searchQuery
                ? "register-quick-search-input register-quick-search-input--has-clear"
                : "register-quick-search-input"
            }
            value={searchQuery}
            placeholder={t("edu-courses-filter-search-placeholder")}
            aria-label={t("edu-courses-filter-search-placeholder")}
            data-testid="edu-courses-search"
            data-screen-filter-input="true"
            onChange={(e) => onSearchQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && searchQuery) {
                e.preventDefault();
                e.stopPropagation();
                onSearchQueryChange("");
              }
            }}
          />
          {searchQuery && (
            <button
              type="button"
              className="register-quick-search-clear"
              aria-label={t("edu-courses-filter-search-clear")}
              title={t("edu-courses-filter-search-clear")}
              data-testid="edu-courses-search-clear"
              onClick={() => onSearchQueryChange("")}
            >
              &times;
            </button>
          )}
        </div>
        )}
      </div>

      {onTermFilterChange && displayedTerms.length > 0 && (
        <div
          className="budget-filter-group"
          role="group"
          aria-label={t("edu-courses-filter-term-aria")}
          data-testid="edu-course-term-filter"
        >
          <button
            type="button"
            className={
              normalizedTermFilter === null
                ? "sub-filter-pill sub-filter-pill--active"
                : "sub-filter-pill"
            }
            aria-pressed={normalizedTermFilter === null}
            data-testid="edu-course-term-all"
            onClick={() => onTermFilterChange(null)}
          >
            <span>{t("edu-courses-filter-all-terms")}</span>
            <span
              className="sub-filter-count mono-num"
              data-testid="edu-course-term-all-count"
            >
              {formatInt(courses.length)}
            </span>
          </button>
          {displayedTerms.map((opt, idx) => {
            const active = normalizedTermFilter === opt.term;
            return (
              <button
                key={opt.term}
                type="button"
                className={active ? "sub-filter-pill sub-filter-pill--active" : "sub-filter-pill"}
                aria-pressed={active}
                data-term={opt.term}
                data-testid={`edu-course-term-${idx}`}
                onClick={() => onTermFilterChange(active ? null : opt.term)}
              >
                <span>{opt.term}</span>
                <span
                  className="sub-filter-count mono-num"
                  data-testid={`edu-course-term-${idx}-count`}
                >
                  {formatInt(opt.count)}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {showMeta && (
        <div className="budget-bills-filter-meta">
          <span className="budget-bills-count mono-num" data-testid="edu-courses-count">
            {t("edu-courses-filter-showing-count", {
              shown: filteredCount,
              total: courses.length,
            })}
          </span>
          <button
            type="button"
            className="btn-sm"
            data-testid="edu-courses-clear-filters"
            onClick={onClearFilters}
          >
            {t("edu-courses-filter-clear")}
          </button>
        </div>
      )}
    </div>
  );
});
