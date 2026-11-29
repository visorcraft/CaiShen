// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { EMPTY_FOOTER } from "@/hooks/appDefaults";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { ToastProvider } from "@/components/ToastProvider";
import { EducationScreen } from "@/components/EducationScreen";
import {
  EducationDegreeProgressBar,
  computeCourseStatusCounts,
  computeCourseTermOptions,
  computeEducationDegreeProgress,
  filterEducationCourses,
  formatCreditsBps,
} from "@/components/EducationProgressAndFilters";
import type {
  EducationCourseDto,
  EducationOverviewDto,
  PersonDto,
  RetirementEducationViewDto,
  ViewMode,
} from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

const PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "qa-verify-student-a",
    preferred_name: "qa-verify-student-a",
    kind: "minor",
    color: "#3b82f6",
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
  return {
    profiles: [],
    courses,
    funding: [],
    per_person: [],
    total_courses_completed: courses.filter((c) => c.status === "completed").length,
    total_courses_in_progress: courses.filter((c) => c.status === "in_progress").length,
    total_courses_planned: courses.filter((c) => c.status === "planned").length,
    total_courses_dropped: courses.filter((c) => c.status === "dropped").length,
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
    id: 201,
    course_name: "CS101 Algorithms",
    subject: "Computer Science",
    grade_or_term: "Fall 2025",
    status: "completed",
    credits_bps: 40_000,
    grade_mark: "A",
  }),
  makeCourse({
    id: 202,
    course_name: "MATH201 Linear Algebra",
    subject: "Mathematics",
    grade_or_term: "Spring 2026",
    status: "completed",
    credits_bps: 30_000,
    grade_mark: "B",
  }),
  makeCourse({
    id: 203,
    course_name: "PHYS150 Mechanics",
    subject: "Physics",
    grade_or_term: "Fall 2026",
    status: "in_progress",
    credits_bps: 45_000,
    grade_mark: null,
    completed_on: null,
  }),
  makeCourse({
    id: 204,
    course_name: "HIST210 World History",
    subject: "History",
    grade_or_term: "Fall 2026",
    status: "planned",
    credits_bps: 35_000,
    grade_mark: null,
    completed_on: null,
  }),
  makeCourse({
    id: 205,
    course_name: "ART105 Drawing",
    subject: "Art",
    grade_or_term: "Spring 2026",
    status: "dropped",
    credits_bps: 20_000,
    grade_mark: "W",
    completed_on: null,
  }),
];

function EducationHarness({
  courses,
  lockEpoch = 1,
  initialMode = "boxes",
  view = EMPTY_RET_VIEW,
  showZeroBalances,
  onToggleShowZeroBalances,
}: {
  courses: EducationCourseDto[];
  lockEpoch?: number;
  initialMode?: ViewMode;
  view?: RetirementEducationViewDto;
  showZeroBalances?: boolean;
  onToggleShowZeroBalances?: (next: boolean) => void;
}) {
  const [viewMode, setViewMode] = useState<ViewMode>(initialMode);
  const [backend] = useState(() => createMockBackend({ unlocked: true, today: "2026-11-26" }));
  return (
    <I18nProvider>
      <ContextMenuProvider>
        <ToastProvider>
          <EducationScreen
            client={backend.client}
            view={view}
            showZeroBalances={showZeroBalances}
            onToggleShowZeroBalances={onToggleShowZeroBalances}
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
        </ToastProvider>
      </ContextMenuProvider>
    </I18nProvider>
  );
}

describe("Iteration 158: Education Degree Completion Progress Bar & Term/Status Filters", () => {
  it("hides known zero balances, keeps unknown balances, and clears person filters on reselect", async () => {
    const user = userEvent.setup();
    const { client } = createMockBackend({ unlocked: true, accounts: [
      makeQaRow({ id: 1, kind: "education", name: "qa-verify-zero", balance_minor: "0" }),
      makeQaRow({ id: 2, kind: "education", name: "qa-verify-unknown", balance_minor: null }),
    ] });
    const view = await client.listRetirementAndEducation();
    const props = { view, courses: SAMPLE_COURSES };
    const { rerender } = render(<EducationHarness {...props} />);
    const chip = screen.getByTestId("education-hide-zero-chip");
    await user.click(chip);
    expect(screen.getByTestId("education-hide-zero-chip-count")).toHaveTextContent("(1)");
    expect(screen.queryByTestId("edu-acct-row-1")).toBeNull();
    expect(screen.getByTestId("edu-acct-row-2")).toBeInTheDocument();
    await user.click(chip);
    expect(screen.getByTestId("edu-acct-row-1")).toBeInTheDocument();
    await user.click(chip);
    rerender(<EducationHarness {...props} lockEpoch={2} />);
    expect(chip).toHaveAttribute("aria-pressed", "false");
    await user.click(chip);
    rerender(<EducationHarness {...props} lockEpoch={2} showZeroBalances={false} />);
    expect(chip).toHaveAttribute("aria-pressed", "true");
    rerender(<EducationHarness {...props} lockEpoch={2} showZeroBalances={true} />);
    expect(chip).toHaveAttribute("aria-pressed", "false");
    const onToggle = vi.fn();
    rerender(<EducationHarness {...props} showZeroBalances={false} onToggleShowZeroBalances={onToggle} />);
    await user.click(chip);
    expect(onToggle).toHaveBeenCalledWith(true);
    expect(chip).toHaveAttribute("aria-pressed", "true");
    for (const tab of ["accounts", "school"]) {
      await user.click(screen.getByTestId(`edu-tab-${tab}`));
      const group = screen.getByTestId(tab === "accounts" ? "edu-accounts-person-chips" : "edu-person-chips");
      const person = within(group).getByRole("button", { name: PEOPLE[0]!.preferred_name });
      await user.click(person);
      expect(person).toHaveAttribute("aria-pressed", "true");
      await user.click(person);
      expect(within(group).getByRole("button", { name: "All household members" })).toHaveAttribute("aria-pressed", "true");
    }
  });

  it("computes exact degree progress, integer completionPct, weighted GPA, and term/status filtering", () => {
    expect(formatCreditsBps(0n)).toBe("0");
    expect(formatCreditsBps(70_000n)).toBe("7");
    expect(formatCreditsBps(45_000n)).toBe("4.5");
    expect(formatCreditsBps(32_500n)).toBe("3.25");

    // Without explicit target: completed=7.0, in_progress=4.5, planned=3.5 -> active total=15.0 (dropped excluded)
    // completionPct = round(7 / 15 * 100) = round(46.666...) = 47
    const progress = computeEducationDegreeProgress(SAMPLE_COURSES);
    expect(progress.completedCreditsBps).toBe(70_000n);
    expect(progress.inProgressCreditsBps).toBe(45_000n);
    expect(progress.plannedCreditsBps).toBe(35_000n);
    expect(progress.totalCreditsBps).toBe(150_000n);
    expect(progress.completedCredits).toBe("7");
    expect(progress.inProgressCredits).toBe("4.5");
    expect(progress.plannedCredits).toBe("3.5");
    expect(progress.totalCredits).toBe("15");
    expect(progress.targetCredits).toBeNull();
    expect(progress.hasExplicitTarget).toBe(false);
    expect(progress.completionPct).toBe(47);
    expect(progress.completedShareBps).toBe(4667n);
    expect(progress.inProgressShareBps).toBe(3000n);
    // Weighted GPA: (4.0 * 4 + 3.0 * 3) / 7 = 25 / 7 = 3.57
    expect(progress.weightedGpa.gpaDisplay).toBe("3.57");

    // With explicit target = 28 credits -> 7 / 28 = 25% exact
    const withTarget = computeEducationDegreeProgress(SAMPLE_COURSES, 28);
    expect(withTarget.hasExplicitTarget).toBe(true);
    expect(withTarget.targetCredits).toBe("28");
    expect(withTarget.completionPct).toBe(25);
    expect(withTarget.completedShareBps).toBe(2500n);

    // Distinct non-empty terms with live counts
    const termOptions = computeCourseTermOptions(SAMPLE_COURSES);
    expect(termOptions).toEqual([
      { term: "Fall 2025", count: 1 },
      { term: "Fall 2026", count: 2 },
      { term: "Spring 2026", count: 2 },
    ]);

    const statusCounts = computeCourseStatusCounts(SAMPLE_COURSES);
    expect(statusCounts).toEqual({
      all: 5,
      enrolled: 1,
      completed: 2,
      planned: 1,
      other: 1,
    });

    // Combined term + status filtering
    expect(filterEducationCourses(SAMPLE_COURSES, "Fall 2026", "all").map((c) => c.id)).toEqual([
      203, 204,
    ]);
    expect(
      filterEducationCourses(SAMPLE_COURSES, "Fall 2026", "enrolled").map((c) => c.id),
    ).toEqual([203]);
    expect(
      filterEducationCourses(SAMPLE_COURSES, "Spring 2026", "completed").map((c) => c.id),
    ).toEqual([202]);
    expect(
      filterEducationCourses(SAMPLE_COURSES, "Fall 2025", "planned").map((c) => c.id),
    ).toEqual([]);
  });

  it("renders degree progress bar with explicit target and hides cleanly when empty", () => {
    const { rerender } = render(
      <I18nProvider>
        <EducationDegreeProgressBar courses={[]} targetCredits={120} />
      </I18nProvider>,
    );
    expect(screen.queryByTestId("edu-degree-progress")).not.toBeInTheDocument();

    rerender(
      <I18nProvider>
        <EducationDegreeProgressBar courses={SAMPLE_COURSES} targetCredits={28} />
      </I18nProvider>,
    );
    const bar = screen.getByTestId("edu-degree-progress");
    expect(within(bar).getByTestId("edu-degree-progress-pct")).toHaveTextContent("25% complete");
    expect(within(bar).getByTestId("edu-degree-progress-gpa")).toHaveTextContent("GPA 3.57");
    expect(within(bar).getByTestId("edu-degree-progress-target")).toHaveTextContent(
      "of 28 credits",
    );
    const progressbar = within(bar).getByRole("progressbar");
    expect(progressbar).toHaveAttribute("aria-valuenow", "25");
    expect(progressbar).toHaveAttribute("aria-valuemin", "0");
    expect(progressbar).toHaveAttribute("aria-valuemax", "100");
  });

  it("renders degree progress bar + term/status filter pills syncing BOTH Boxes and Spreadsheet (+ pinned tfoot), with Clear filters and lockEpoch reset", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<EducationHarness courses={SAMPLE_COURSES} lockEpoch={1} />);

    // Open School & courses tab
    await user.click(screen.getByTestId("edu-tab-school"));

    // Degree progress bar visible in Boxes mode
    const progressBar = screen.getByTestId("edu-degree-progress");
    expect(within(progressBar).getByTestId("edu-degree-progress-pct")).toHaveTextContent(
      "47% complete",
    );
    expect(within(progressBar).getByTestId("edu-degree-progress-gpa")).toHaveTextContent(
      "GPA 3.57",
    );
    expect(within(progressBar).getByTestId("edu-degree-progress-completed")).toHaveTextContent(
      "Completed: 7",
    );
    expect(within(progressBar).getByTestId("edu-degree-progress-in-progress")).toHaveTextContent(
      "In progress: 4.5",
    );
    expect(within(progressBar).getByTestId("edu-degree-progress-planned")).toHaveTextContent(
      "Planned: 3.5",
    );
    expect(within(progressBar).getByTestId("edu-degree-progress-bar")).toHaveAttribute(
      "aria-valuenow",
      "47",
    );

    // Term filter pills render with live counts
    const termGroup = screen.getByTestId("edu-course-term-filter");
    expect(termGroup).toHaveAttribute("role", "group");
    expect(screen.getByTestId("edu-course-term-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("edu-course-term-all-count")).toHaveTextContent("5");
    // Sorted terms: 0 = Fall 2025 (1), 1 = Fall 2026 (2), 2 = Spring 2026 (2)
    expect(screen.getByTestId("edu-course-term-1")).toHaveTextContent("Fall 2026");
    expect(screen.getByTestId("edu-course-term-1-count")).toHaveTextContent("2");

    // Click Fall 2026 term filter -> Boxes view shows 203 & 204 only
    await user.click(screen.getByTestId("edu-course-term-1"));
    expect(screen.getByTestId("edu-course-term-1")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("edu-courses-count")).toHaveTextContent("Showing 2 of 5");
    expect(screen.getByTestId("edu-course-row-203")).toBeInTheDocument();
    expect(screen.getByTestId("edu-course-row-204")).toBeInTheDocument();
    expect(screen.queryByTestId("edu-course-row-201")).not.toBeInTheDocument();

    // Switch to Spreadsheet mode -> degree progress bar stays visible and term filter syncs to Spreadsheet + tfoot!
    await user.click(screen.getByTestId("education-view-mode-spreadsheet"));
    expect(screen.getByTestId("edu-degree-progress")).toBeInTheDocument();
    expect(screen.getByTestId("edu-course-sheet-row-203")).toBeInTheDocument();
    expect(screen.getByTestId("edu-course-sheet-row-204")).toBeInTheDocument();
    expect(screen.queryByTestId("edu-course-sheet-row-201")).not.toBeInTheDocument();
    // Pinned tfoot reflects filtered rows: 2 rows, 4.5 + 3.5 = 8.0 credits, GPA "-"
    expect(screen.getByTestId("edu-sheet-tfoot")).toHaveTextContent("Total (2 rows)");
    expect(screen.getByTestId("edu-sheet-total-credits")).toHaveTextContent("8.0");
    expect(screen.getByTestId("edu-sheet-weighted-gpa")).toHaveTextContent("-");

    // Switch term to Spring 2026 (idx 2: 202 completed 3.0 B + 205 dropped 2.0 W)
    await user.click(screen.getByTestId("edu-course-term-2"));
    expect(screen.getByTestId("edu-sheet-tfoot")).toHaveTextContent("Total (2 rows)");
    expect(screen.getByTestId("edu-sheet-total-credits")).toHaveTextContent("5.0");
    expect(screen.getByTestId("edu-sheet-weighted-gpa")).toHaveTextContent("3.00");

    // Combine with Planned status -> 0 rows match -> empty state + Clear filters recovers all 5 rows
    await user.click(screen.getByTestId("edu-course-filter-planned"));
    expect(screen.getByTestId("edu-courses-count")).toHaveTextContent("Showing 0 of 5");
    expect(screen.queryByTestId("edu-sheet-tfoot")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("edu-courses-clear-filters"));
    expect(screen.getByTestId("edu-course-term-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("edu-course-filter-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("edu-sheet-tfoot")).toHaveTextContent("Total (5 rows)");
    expect(screen.getByTestId("edu-sheet-total-credits")).toHaveTextContent("17.0");
    expect(screen.getByTestId("edu-sheet-weighted-gpa")).toHaveTextContent("3.57");

    // Apply Fall 2026 + Enrolled, then bump lockEpoch -> synchronous reset!
    await user.click(screen.getByTestId("edu-course-term-1"));
    await user.click(screen.getByTestId("edu-course-filter-enrolled"));
    expect(screen.getByTestId("edu-courses-count")).toHaveTextContent("Showing 1 of 5");

    rerender(<EducationHarness courses={SAMPLE_COURSES} lockEpoch={2} />);
    expect(screen.getByTestId("edu-course-term-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("edu-course-filter-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("edu-courses-clear-filters")).not.toBeInTheDocument();
    expect(screen.getByTestId("edu-sheet-tfoot")).toHaveTextContent("Total (5 rows)");
  });
});
