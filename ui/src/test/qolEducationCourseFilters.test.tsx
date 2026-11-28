// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { EMPTY_FOOTER } from "@/hooks/appDefaults";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { EducationScreen } from "@/components/EducationScreen";
import {
  classifyCourseStatus,
  computeCourseStatusCounts,
  filterEducationCourses,
} from "@/components/EducationCoursesFilterBar";
import type {
  EducationCourseDto,
  EducationOverviewDto,
  PersonDto,
  RetirementEducationViewDto,
  ViewMode,
} from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

const PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "qa-verify-student-a",
    preferred_name: "qa-verify-student-a",
    kind: "minor",
    color: "#3b82f6",
    archived: false,
  },
  {
    id: 2,
    legal_name: "qa-verify-student-b",
    preferred_name: "qa-verify-student-b",
    kind: "minor",
    color: "#10b981",
    archived: false,
  },
];

function makeCourse(overrides: Partial<EducationCourseDto> & { id: number }): EducationCourseDto {
  return {
    person_id: 1,
    person_name: "qa-verify-student-a",
    profile_id: null,
    school_name: "qa-verify-academy",
    grade_or_term: "Fall 2026",
    subject: "Computer Science",
    course_name: `Course ${overrides.id}`,
    status: "completed",
    estimated_completion_on: null,
    completed_on: "2026-05-15",
    credits_bps: 30_000,
    grade_mark: "A",
    notes: null,
    version: 1,
    ...overrides,
  };
}

function makeOverview(courses: EducationCourseDto[]): EducationOverviewDto {
  const completed = courses.filter((c) => c.status === "completed").length;
  const inProgress = courses.filter((c) => c.status === "in_progress").length;
  const planned = courses.filter((c) => c.status === "planned").length;
  const dropped = courses.filter((c) => c.status === "dropped").length;
  return {
    profiles: [],
    courses,
    funding: [],
    per_person: [],
    total_courses_completed: completed,
    total_courses_in_progress: inProgress,
    total_courses_planned: planned,
    total_courses_dropped: dropped,
    total_completed_credits_bps: 0,
    total_funding_by_currency: [],
  };
}

const EMPTY_RET_VIEW: RetirementEducationViewDto = {
  rows: [],
  footer: EMPTY_FOOTER,
  snapshot: null,
};

const SAMPLE_COURSES: EducationCourseDto[] = [
  makeCourse({
    id: 101,
    course_name: "CS101 Intro to Algorithms",
    subject: "Computer Science",
    grade_or_term: "Fall 2025",
    status: "completed",
    credits_bps: 40_000,
    grade_mark: "A",
    notes: "Honors lab section",
  }),
  makeCourse({
    id: 102,
    course_name: "MATH201 Linear Algebra",
    subject: "Mathematics",
    grade_or_term: "Spring 2026",
    status: "completed",
    credits_bps: 30_000,
    grade_mark: "B",
    notes: "Matrix decompositions",
  }),
  makeCourse({
    id: 103,
    course_name: "PHYS150 Mechanics",
    subject: "Physics",
    grade_or_term: "Fall 2026",
    status: "in_progress",
    credits_bps: 40_000,
    grade_mark: null,
    completed_on: null,
    notes: "Weekly lab report",
  }),
  makeCourse({
    id: 104,
    course_name: "HIST210 Modern World",
    subject: "History",
    grade_or_term: "Spring 2027",
    status: "planned",
    credits_bps: 30_000,
    grade_mark: null,
    completed_on: null,
    notes: "Elective seminar",
  }),
  makeCourse({
    id: 105,
    course_name: "ART105 Studio Drawing",
    subject: "Art",
    grade_or_term: "Spring 2026",
    status: "dropped",
    credits_bps: 20_000,
    grade_mark: "W",
    completed_on: null,
    notes: "Schedule conflict",
  }),
];

function EducationHarness({
  courses,
  lockEpoch = 1,
  initialMode = "boxes",
}: {
  courses: EducationCourseDto[];
  lockEpoch?: number;
  initialMode?: ViewMode;
}) {
  const [viewMode, setViewMode] = useState<ViewMode>(initialMode);
  const [backend] = useState(() => createMockBackend({ unlocked: true, today: "2026-11-26" }));
  return (
    <I18nProvider>
      <ContextMenuProvider>
        <EducationScreen
          client={backend.client}
          view={EMPTY_RET_VIEW}
          people={PEOPLE}
          educationOverview={makeOverview(courses)}
          viewMode={viewMode}
          onChangeViewMode={setViewMode}
          today="2026-11-26"
          lockEpoch={lockEpoch}
          reportingCurrency="USD"
          reportingScale={2}
          onDataUpdated={async () => {}}
          onLockedError={vi.fn()}
          onSelectRow={vi.fn()}
        />
      </ContextMenuProvider>
    </I18nProvider>
  );
}

describe("Iteration 060: Education Courses Status Filter Chips & Quick Search", () => {
  it("classifies statuses and computes live counts accurately", () => {
    expect(classifyCourseStatus("in_progress")).toBe("enrolled");
    expect(classifyCourseStatus("enrolled")).toBe("enrolled");
    expect(classifyCourseStatus("completed")).toBe("completed");
    expect(classifyCourseStatus("planned")).toBe("planned");
    expect(classifyCourseStatus("dropped")).toBe("other");
    expect(classifyCourseStatus("withdrawn")).toBe("other");

    const counts = computeCourseStatusCounts(SAMPLE_COURSES);
    expect(counts).toEqual({
      all: 5,
      enrolled: 1,
      completed: 2,
      planned: 1,
      other: 1,
    });

    expect(filterEducationCourses(SAMPLE_COURSES, "completed", "linear").map((c) => c.id)).toEqual([
      102,
    ]);
  });

  it("hides the filter bar when no courses exist and filters Boxes + Spreadsheet while keeping KPI strip intact", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<EducationHarness courses={[]} />);
    await user.click(screen.getByTestId("edu-tab-school"));
    expect(screen.queryByTestId("edu-courses-filter-bar")).not.toBeInTheDocument();

    rerender(<EducationHarness courses={SAMPLE_COURSES} />);
    expect(screen.getByTestId("edu-courses-filter-bar")).toBeInTheDocument();

    // Live counts on status pills
    const statusGroup = screen.getByTestId("edu-course-status-filter");
    expect(statusGroup).toHaveAttribute("role", "group");
    expect(screen.getByTestId("edu-course-filter-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("edu-course-filter-all-count")).toHaveTextContent("5");
    expect(screen.getByTestId("edu-course-filter-enrolled-count")).toHaveTextContent("1");
    expect(screen.getByTestId("edu-course-filter-completed-count")).toHaveTextContent("2");
    expect(screen.getByTestId("edu-course-filter-planned-count")).toHaveTextContent("1");
    expect(screen.getByTestId("edu-course-filter-other-count")).toHaveTextContent("1");

    // Verify KPI strip baseline: 7 completed credits (4 + 3), 4 in-progress credits, GPA = (16 + 9)/7 = 3.57
    const strip = screen.getByTestId("edu-kpi-strip");
    expect(within(strip).getByTestId("edu-kpi-credits-value")).toHaveTextContent("7");
    expect(within(strip).getByTestId("edu-kpi-in-progress-value")).toHaveTextContent("4");
    expect(within(strip).getByTestId("edu-kpi-gpa-value")).toHaveTextContent("3.57");

    // Filter down to Planned in Boxes mode
    await user.click(screen.getByTestId("edu-course-filter-planned"));
    expect(screen.getByTestId("edu-course-filter-planned")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("edu-courses-count")).toHaveTextContent("Showing 1 of 5");
    expect(screen.getByTestId("edu-course-row-104")).toBeInTheDocument();
    expect(screen.queryByTestId("edu-course-row-101")).not.toBeInTheDocument();

    // KPI strip stays accurate on FULL student courses list even while filtered to Planned
    expect(within(strip).getByTestId("edu-kpi-credits-value")).toHaveTextContent("7");
    expect(within(strip).getByTestId("edu-kpi-in-progress-value")).toHaveTextContent("4");
    expect(within(strip).getByTestId("edu-kpi-gpa-value")).toHaveTextContent("3.57");

    // Switch to Spreadsheet mode -> filter persists and filters spreadsheet rows too
    await user.click(screen.getByTestId("education-view-mode-spreadsheet"));
    expect(screen.getByTestId("edu-courses-filter-bar")).toBeInTheDocument();
    expect(screen.getByTestId("edu-courses-count")).toHaveTextContent("Showing 1 of 5");
    expect(screen.getByTestId("edu-course-sheet-row-104")).toBeInTheDocument();
    expect(screen.queryByTestId("edu-course-sheet-row-101")).not.toBeInTheDocument();

    // Click Enrolled chip in Spreadsheet mode -> shows in_progress course 103
    await user.click(screen.getByTestId("edu-course-filter-enrolled"));
    expect(screen.getByTestId("edu-course-sheet-row-103")).toBeInTheDocument();
    expect(screen.queryByTestId("edu-course-sheet-row-104")).not.toBeInTheDocument();

    // Click Completed chip -> shows 101 and 102
    await user.click(screen.getByTestId("edu-course-filter-completed"));
    expect(screen.getByTestId("edu-courses-count")).toHaveTextContent("Showing 2 of 5");
    expect(screen.getByTestId("edu-course-sheet-row-101")).toBeInTheDocument();
    expect(screen.getByTestId("edu-course-sheet-row-102")).toBeInTheDocument();
  });

  it("supports quick search across course name, term, notes with x and Escape clear", async () => {
    const user = userEvent.setup();
    render(<EducationHarness courses={SAMPLE_COURSES} />);
    await user.click(screen.getByTestId("edu-tab-school"));

    const search = screen.getByTestId("edu-courses-search");

    // Search by course code/name (case-insensitive)
    await user.type(search, "cs101");
    expect(screen.getByTestId("edu-courses-count")).toHaveTextContent("Showing 1 of 5");
    expect(screen.getByTestId("edu-course-row-101")).toBeInTheDocument();
    expect(screen.queryByTestId("edu-course-row-102")).not.toBeInTheDocument();

    // Clear with inline x button
    await user.click(screen.getByTestId("edu-courses-search-clear"));
    expect(search).toHaveValue("");
    expect(screen.queryByTestId("edu-courses-count")).not.toBeInTheDocument();
    expect(screen.getByTestId("edu-course-row-102")).toBeInTheDocument();

    // Search by term and clear with Escape
    await user.type(search, "Spring 2027");
    expect(screen.getByTestId("edu-courses-count")).toHaveTextContent("Showing 1 of 5");
    expect(screen.getByTestId("edu-course-row-104")).toBeInTheDocument();
    expect(screen.queryByTestId("edu-course-row-101")).not.toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(search).toHaveValue("");
    expect(screen.getByTestId("edu-course-row-101")).toBeInTheDocument();

    // Search by notes
    await user.type(search, "CONFLICT");
    expect(screen.getByTestId("edu-courses-count")).toHaveTextContent("Showing 1 of 5");
    expect(screen.getByTestId("edu-course-row-105")).toBeInTheDocument();
  });

  it("shows 1-click Clear filters on 0 matches and resets filters cleanly on lockEpoch increment", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<EducationHarness courses={SAMPLE_COURSES} lockEpoch={1} />);
    await user.click(screen.getByTestId("edu-tab-school"));

    // Combine Planned + query that matches no planned course -> 0 matches
    await user.click(screen.getByTestId("edu-course-filter-planned"));
    await user.type(screen.getByTestId("edu-courses-search"), "CS101");
    expect(screen.getByTestId("edu-courses-count")).toHaveTextContent("Showing 0 of 5");
    expect(
      screen.getByText("No courses match the current search or filters."),
    ).toBeInTheDocument();

    // 1-click Clear filters restores all 5 courses
    await user.click(screen.getByTestId("edu-courses-clear-filters"));
    expect(screen.getByTestId("edu-courses-search")).toHaveValue("");
    expect(screen.getByTestId("edu-course-filter-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("edu-courses-count")).not.toBeInTheDocument();
    expect(screen.getByTestId("edu-course-row-101")).toBeInTheDocument();
    expect(screen.getByTestId("edu-course-row-105")).toBeInTheDocument();

    // Activate filters, then increment lockEpoch -> resets cleanly
    await user.click(screen.getByTestId("edu-course-filter-completed"));
    await user.type(screen.getByTestId("edu-courses-search"), "Linear");
    expect(screen.getByTestId("edu-courses-count")).toHaveTextContent("Showing 1 of 5");

    rerender(<EducationHarness courses={SAMPLE_COURSES} lockEpoch={2} />);
    expect(screen.getByTestId("edu-courses-search")).toHaveValue("");
    expect(screen.getByTestId("edu-course-filter-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("edu-courses-count")).not.toBeInTheDocument();
    expect(screen.getByTestId("edu-course-row-103")).toBeInTheDocument();
  });

  it("omits Other chip when no dropped/other courses exist", async () => {
    const user = userEvent.setup();
    const withoutDropped = SAMPLE_COURSES.filter((c) => c.status !== "dropped");
    render(<EducationHarness courses={withoutDropped} />);
    await user.click(screen.getByTestId("edu-tab-school"));

    expect(screen.getByTestId("edu-courses-filter-bar")).toBeInTheDocument();
    expect(screen.queryByTestId("edu-course-filter-other")).not.toBeInTheDocument();
    expect(screen.getByTestId("edu-course-filter-all-count")).toHaveTextContent("4");
  });
});
