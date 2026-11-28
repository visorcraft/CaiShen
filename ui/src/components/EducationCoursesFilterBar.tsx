// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";
import type { EducationCourseDto } from "@/ipc/types";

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
): EducationCourseDto[] {
  const q = searchQuery.trim().toLowerCase();
  return courses.filter((course) => {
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
  searchQuery: string;
  onSearchQueryChange: (next: string) => void;
  onClearFilters: () => void;
}

export const EducationCoursesFilterBar = memo(function EducationCoursesFilterBar({
  courses,
  filteredCount,
  statusFilter,
  onStatusFilterChange,
  searchQuery,
  onSearchQueryChange,
  onClearFilters,
}: EducationCoursesFilterBarProps) {
  const { t, formatInt } = useI18n();

  const counts = useMemo(() => computeCourseStatusCounts(courses), [courses]);

  if (courses.length === 0) {
    return null;
  }

  const hasActiveFilters = statusFilter !== "all" || searchQuery.trim().length > 0;
  const showMeta = hasActiveFilters || filteredCount === 0;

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
      </div>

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
