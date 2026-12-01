// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { EducationScreen } from "@/components/EducationScreen";
import {
  computeEducationStudentKpis,
  gradeMarkToTenths,
} from "@/components/EducationStudentKpiStrip";
import type {
  EducationCourseDto,
  EducationFundingDto,
  EducationOverviewDto,
  PersonDto,
  RetirementEducationRowDto,
  RetirementEducationViewDto,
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
    subject: "Math",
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

function makeFunding(overrides: Partial<EducationFundingDto> & { id: number }): EducationFundingDto {
  return {
    person_id: 1,
    person_name: "qa-verify-student-a",
    recorded_on: "2026-08-20",
    academic_term: "Fall 2026",
    kind: "scholarship",
    title: `Award ${overrides.id}`,
    source_or_institution: "Foundation",
    from_account_id: null,
    from_account_name: null,
    amount_minor: "100000",
    currency_code: "USD",
    confirmation_number: null,
    notes: null,
    version: 1,
    ...overrides,
  };
}

function makeEduAccountRow(
  overrides: Partial<Parameters<typeof makeQaRow>[0]> & { id: number; name: string },
  beneficiaryIds: number[] = [],
): RetirementEducationRowDto {
  return {
    account: makeQaRow({
      kind: "education",
      subtype: "529",
      bucket: "education",
      currency: "USD",
      currency_scale: 2,
      balance_minor: "2500000",
      converted_balance_minor: "2500000",
      last_checked: "2026-11-20",
      staleness: "fresh",
      ...overrides,
    }),
    subtype_id: null,
    subtype_label: "529 Plan",
    has_account_number: false,
    custodian_person_id: null,
    custodian_name: null,
    accepts_employer_contributions: false,
    beneficiaries: beneficiaryIds.map((pid, idx) => ({
      id: idx + 1,
      account_id: overrides.id,
      person_id: pid,
      person_name: PEOPLE.find((p) => p.id === pid)?.preferred_name ?? `Person ${pid}`,
      percent_bps: 10000,
    })),
    ytd_employee_contributions_minor: "0",
    shared_owner_room_minor: null,
  };
}

describe("Iteration 059: Education Per-Student Rollup KPI Strip", () => {
  describe("pure calculation: computeEducationStudentKpis", () => {
    it("maps standard letter grades to exact tenths and ignores P/NP/W/ungraded marks", () => {
      expect(gradeMarkToTenths("A+")).toBe(40n);
      expect(gradeMarkToTenths("a")).toBe(40n);
      expect(gradeMarkToTenths("A-")).toBe(37n);
      expect(gradeMarkToTenths("B+")).toBe(33n);
      expect(gradeMarkToTenths("B")).toBe(30n);
      expect(gradeMarkToTenths("B-")).toBe(27n);
      expect(gradeMarkToTenths("C+")).toBe(23n);
      expect(gradeMarkToTenths("C")).toBe(20n);
      expect(gradeMarkToTenths("C-")).toBe(17n);
      expect(gradeMarkToTenths("D+")).toBe(13n);
      expect(gradeMarkToTenths("D")).toBe(10n);
      expect(gradeMarkToTenths("D-")).toBe(7n);
      expect(gradeMarkToTenths("F")).toBe(0n);
      expect(gradeMarkToTenths("P")).toBeNull();
      expect(gradeMarkToTenths("NP")).toBeNull();
      expect(gradeMarkToTenths("W")).toBeNull();
      expect(gradeMarkToTenths("")).toBeNull();
      expect(gradeMarkToTenths(null)).toBeNull();
    });

    it("computes completed credits, in-progress credits, and credit-weighted GPA accurately", () => {
      const courses: EducationCourseDto[] = [
        // 4.0 credits * 4.0 (A) = 16.0
        makeCourse({ id: 1, status: "completed", credits_bps: 40_000, grade_mark: "A" }),
        // 3.5 credits * 3.7 (A-) = 12.95
        makeCourse({ id: 2, status: "completed", credits_bps: 35_000, grade_mark: "A-" }),
        // 3.0 credits * 3.3 (B+) = 9.9
        makeCourse({ id: 3, status: "completed", credits_bps: 30_000, grade_mark: "B+" }),
        // Pass/Fail completed course: counts toward completed credits (2.0), ignored for GPA
        makeCourse({ id: 4, status: "completed", credits_bps: 20_000, grade_mark: "P" }),
        // Ungraded completed course: counts toward completed credits (1.0), ignored for GPA
        makeCourse({ id: 5, status: "completed", credits_bps: 10_000, grade_mark: null }),
        // In-progress courses: 3.0 + 1.5 = 4.5 credits; ignored for GPA even if grade_mark set
        makeCourse({ id: 6, status: "in_progress", credits_bps: 30_000, grade_mark: "B" }),
        makeCourse({ id: 7, status: "in_progress", credits_bps: 15_000, grade_mark: null }),
        // Planned & dropped courses: ignored from completed/in-progress credits and GPA
        makeCourse({ id: 8, status: "planned", credits_bps: 30_000, grade_mark: null }),
        makeCourse({ id: 9, status: "dropped", credits_bps: 30_000, grade_mark: "W" }),
      ];

      // Total completed credits: 4 + 3.5 + 3 + 2 + 1 = 13.5
      // Weighted GPA: (4*4.0 + 3.5*3.7 + 3*3.3) / (4 + 3.5 + 3) = 38.85 / 10.5 = 3.70
      const res = computeEducationStudentKpis(courses, [], [], "USD", 2, "2026-11-26");
      expect(res.completedCreditsBps).toBe(135_000);
      expect(res.completedCreditsDisplay).toBe("13.5");
      expect(res.completedCourseCount).toBe(5);
      expect(res.inProgressCreditsBps).toBe(45_000);
      expect(res.inProgressCreditsDisplay).toBe("4.5");
      expect(res.inProgressCourseCount).toBe(2);
      expect(res.gradedCourseCount).toBe(3);
      expect(res.gpaHundredths).toBe(370);
      expect(res.gpaDisplay).toBe("3.70");
    });

    it("returns null GPA when no graded completed courses exist", () => {
      const courses: EducationCourseDto[] = [
        makeCourse({ id: 1, status: "completed", credits_bps: 30_000, grade_mark: "P" }),
        makeCourse({ id: 2, status: "in_progress", credits_bps: 30_000, grade_mark: "A" }),
      ];
      const res = computeEducationStudentKpis(courses, [], [], "USD", 2, "2026-11-26");
      expect(res.gpaHundredths).toBeNull();
      expect(res.gpaDisplay).toBeNull();
      expect(res.gradedCourseCount).toBe(0);
    });

    it("computes exact BigInt funding and 529 balance above MAX_SAFE_INTEGER and excludes unknown/closed/tuition", () => {
      const huge = "9007199254740993"; // 2^53 + 1 (> Number.MAX_SAFE_INTEGER)
      const funding: EducationFundingDto[] = [
        makeFunding({ id: 1, kind: "scholarship", amount_minor: huge, currency_code: "USD" }),
        makeFunding({ id: 2, kind: "grant", amount_minor: "50000", currency_code: "USD" }),
        makeFunding({ id: 3, kind: "withdrawal_529", amount_minor: "25000", currency_code: "USD" }),
        // Tuition is a charge, excluded from funding & aid total
        makeFunding({ id: 4, kind: "tuition", amount_minor: "999999", currency_code: "USD" }),
        // Other currency excluded from reportingCurrency sum
        makeFunding({ id: 5, kind: "scholarship", amount_minor: "10000", currency_code: "EUR" }),
      ];

      const accounts: RetirementEducationRowDto[] = [
        makeEduAccountRow({
          id: 101,
          name: "529 Primary",
          balance_minor: huge,
          converted_balance_minor: huge,
        }),
        makeEduAccountRow({
          id: 102,
          name: "529 Secondary",
          balance_minor: "12345",
          converted_balance_minor: "12345",
        }),
        // Unknown balance must be excluded cleanly, never treated as 0
        makeEduAccountRow({
          id: 103,
          name: "529 Unknown",
          balance_minor: null,
          converted_balance_minor: null,
          staleness: "unknown",
        }),
        // Closed account ignored
        makeEduAccountRow({
          id: 104,
          name: "529 Closed",
          balance_minor: "88888",
          converted_balance_minor: "88888",
          closed_on: "2026-01-01",
        }),
      ];

      const res = computeEducationStudentKpis([], funding, accounts, "USD", 2, "2026-11-26");
      expect(res.totalFundingMinor).toBe("9007199254815993");
      expect(res.fundingEntryCount).toBe(3);
      expect(res.fundingOtherCurrencyCount).toBe(1);
      expect(res.educationBalanceMinor).toBe("9007199254753338");
      expect(res.balanceAccountCount).toBe(2);
      expect(res.balanceExcludedCount).toBe(1);
    });
  });

  describe("EducationScreen UI integration", () => {
    function buildFixture() {
      const rows: RetirementEducationRowDto[] = [
        makeEduAccountRow(
          {
            id: 201,
            name: "Student A 529",
            balance_minor: "1500000",
            converted_balance_minor: "1500000",
            owner_ids: [1],
            owner_names: ["qa-verify-student-a"],
          },
          [1],
        ),
        makeEduAccountRow(
          {
            id: 202,
            name: "Student B 529",
            balance_minor: "3200000",
            converted_balance_minor: "3200000",
            owner_ids: [2],
            owner_names: ["qa-verify-student-b"],
          },
          [2],
        ),
      ];

      const view: RetirementEducationViewDto = {
        rows,
        footer: {
          visible_total_minor: "4700000",
          household_total_minor: "4700000",
          visible_excluded_count: 0,
          household_excluded_count: 0,
          credit_limit_total_minor: "0",
          pending_total_minor: "0",
          annual_fee_total_minor: "0",
        },
        snapshot: null,
      };

      const overview: EducationOverviewDto = {
        person_id: null,
        profiles: [],
        courses: [
          makeCourse({
            id: 1,
            person_id: 1,
            person_name: "qa-verify-student-a",
            status: "completed",
            credits_bps: 30_000,
            grade_mark: "A",
          }),
          makeCourse({
            id: 2,
            person_id: 1,
            person_name: "qa-verify-student-a",
            status: "in_progress",
            credits_bps: 40_000,
            grade_mark: null,
          }),
          makeCourse({
            id: 3,
            person_id: 2,
            person_name: "qa-verify-student-b",
            status: "completed",
            credits_bps: 40_000,
            grade_mark: "B",
          }),
        ],
        funding: [
          makeFunding({
            id: 1,
            person_id: 1,
            person_name: "qa-verify-student-a",
            kind: "scholarship",
            amount_minor: "250000",
            currency_code: "USD",
          }),
          makeFunding({
            id: 2,
            person_id: 2,
            person_name: "qa-verify-student-b",
            kind: "grant",
            amount_minor: "500000",
            currency_code: "USD",
          }),
        ],
        per_person: [],
        total_courses_completed: 2,
        total_courses_in_progress: 1,
        total_courses_planned: 0,
        total_courses_dropped: 0,
        total_completed_credits_bps: 70_000,
        total_funding_by_currency: [],
      };

      return { view, overview };
    }

    it("renders KPI strip in both Boxes and Spreadsheet modes, updates on student switch, and masks amounts", async () => {
      const user = userEvent.setup();
      const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
      const { view, overview } = buildFixture();
      const onDataUpdated = vi.fn().mockResolvedValue(undefined);
      const onLockedError = vi.fn();
      const onSelectRow = vi.fn();

      const { rerender } = render(
        <I18nProvider>
          <ContextMenuProvider>
            <EducationScreen
              client={backend.client}
              view={view}
              people={PEOPLE}
              educationOverview={overview}
              viewMode="boxes"
              maskAmounts={false}
              today="2026-11-26"
              lockEpoch={1}
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={onDataUpdated}
              onLockedError={onLockedError}
              onSelectRow={onSelectRow}
            />
          </ContextMenuProvider>
        </I18nProvider>,
      );

      // All students aggregate in Boxes mode
      const strip = screen.getByTestId("edu-kpi-strip");
      expect(within(strip).getByTestId("edu-kpi-credits-value")).toHaveTextContent("7");
      expect(within(strip).getByTestId("edu-kpi-in-progress-value")).toHaveTextContent("4");
      // Weighted GPA across A (3 cr * 4.0 = 12) and B (4 cr * 3.0 = 12) = 24 / 7 = 3.43
      expect(within(strip).getByTestId("edu-kpi-gpa-value")).toHaveTextContent("3.43");
      expect(within(strip).getByTestId("edu-kpi-funding-value")).toHaveTextContent("$7,500.00");
      expect(within(strip).getByTestId("edu-kpi-balance-value")).toHaveTextContent("$47,000.00");
      expect(within(strip).getByTestId("edu-kpi-funding-value")).not.toHaveClass("amount-masked");
      expect(within(strip).getByTestId("edu-kpi-balance-value")).not.toHaveClass("amount-masked");

      // Switch to Student A via person filter chip -> KPIs update live
      const chips = screen.getByTestId("edu-accounts-person-chips");
      await user.click(within(chips).getByRole("button", { name: "qa-verify-student-a" }));
      expect(within(strip).getByTestId("edu-kpi-credits-value")).toHaveTextContent("3");
      expect(within(strip).getByTestId("edu-kpi-in-progress-value")).toHaveTextContent("4");
      expect(within(strip).getByTestId("edu-kpi-gpa-value")).toHaveTextContent("4.00");
      expect(within(strip).getByTestId("edu-kpi-funding-value")).toHaveTextContent("$2,500.00");
      expect(within(strip).getByTestId("edu-kpi-balance-value")).toHaveTextContent("$15,000.00");

      // Switch to Spreadsheet mode + maskAmounts=true -> KPI strip remains visible and masks monetary KPIs
      rerender(
        <I18nProvider>
          <ContextMenuProvider>
            <EducationScreen
              client={backend.client}
              view={view}
              people={PEOPLE}
              educationOverview={overview}
              viewMode="spreadsheet"
              maskAmounts={true}
              today="2026-11-26"
              lockEpoch={1}
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={onDataUpdated}
              onLockedError={onLockedError}
              onSelectRow={onSelectRow}
            />
          </ContextMenuProvider>
        </I18nProvider>,
      );

      const sheetStrip = screen.getByTestId("edu-kpi-strip");
      expect(screen.getByTestId("education-spreadsheet-wrap")).toBeInTheDocument();
      expect(within(sheetStrip).getByTestId("edu-kpi-funding-value")).toHaveClass("amount-masked");
      expect(within(sheetStrip).getByTestId("edu-kpi-balance-value")).toHaveClass("amount-masked");
      expect(within(sheetStrip).getByTestId("edu-kpi-credits-value")).not.toHaveClass("amount-masked");
      expect(within(sheetStrip).getByTestId("edu-kpi-gpa-value")).not.toHaveClass("amount-masked");

      // Switch to School & courses tab -> KPI strip stays visible and synced with student chips
      await user.click(screen.getByTestId("edu-tab-school"));
      expect(screen.getByTestId("edu-kpi-strip")).toBeInTheDocument();
      expect(screen.getByTestId("education-courses-spreadsheet")).toBeInTheDocument();
      const schoolChips = screen.getByTestId("edu-person-chips");
      await user.click(within(schoolChips).getByRole("button", { name: "qa-verify-student-b" }));
      expect(screen.getByTestId("edu-kpi-credits-value")).toHaveTextContent("4");
      expect(screen.getByTestId("edu-kpi-in-progress-value")).toHaveTextContent("0");
      expect(screen.getByTestId("edu-kpi-gpa-value")).toHaveTextContent("3.00");
      const fundingVal = screen.getByTestId("edu-kpi-funding-value");
      const balanceVal = screen.getByTestId("edu-kpi-balance-value");
      expect(fundingVal).toHaveTextContent("••••");
      expect(balanceVal).toHaveTextContent("••••");
      fireEvent.mouseEnter(fundingVal);
      expect(fundingVal).toHaveTextContent("$5,000.00");
      fireEvent.mouseEnter(balanceVal);
      expect(balanceVal).toHaveTextContent("$32,000.00");
    });
  });
});
