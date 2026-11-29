// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { ToastProvider } from "@/components/ToastProvider";
import { ContributionsScreen } from "@/components/ContributionsScreen";
import { EducationCoursesSpreadsheet } from "@/components/spreadsheet";
import type { CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  AccountSubtypeDto,
  ContributionEntryDto,
  ContributionRoomDto,
  ContributionsOverviewDto,
  EducationCourseDto,
  PersonDto,
} from "@/ipc/types";
import { makeQaRow } from "./mockTransport";

const dummyClient = {} as unknown as CaiShenClient;

function makeCourse(overrides: Partial<EducationCourseDto> = {}): EducationCourseDto {
  return {
    id: 1,
    person_id: 10,
    person_name: "qa-verify-student-a",
    school_name: "qa-verify-university",
    grade_or_term: "Fall 2026",
    subject: "Mathematics",
    course_name: "Calculus I",
    status: "completed",
    estimated_completion_on: "2026-12-15",
    completed_on: "2026-12-15",
    credits_bps: 40_000,
    grade_mark: "A",
    notes: null,
    version: 1,
    ...overrides,
  };
}

function makePerson(overrides: Partial<PersonDto> = {}): PersonDto {
  return {
    id: 1,
    legal_name: "qa-verify-owner-a",
    preferred_name: "qa-verify-owner-a",
    kind: "adult",
    color: "#2563eb",
    relationship: null,
    archived: false,
    ...overrides,
  };
}

function makeRoom(overrides: Partial<ContributionRoomDto> = {}): ContributionRoomDto {
  return {
    person_id: 1,
    person_name: "qa-verify-owner-a",
    subtype_id: 101,
    subtype_code: "401k",
    subtype_label: "401(k)",
    account_kind: "retirement",
    tax_year: 2026,
    limit_amount_minor: "9007199254741001",
    limit_seeded: false,
    limit_note: null,
    employee_used_minor: "9007199254740993",
    employer_total_minor: "100000",
    rollover_total_minor: "0",
    remaining_room_minor: "8",
    percent_used_bps: 10000,
    at_90_percent: true,
    at_100_percent: false,
    over_limit: false,
    accounts: [],
    ...overrides,
  };
}

function makeEntry(overrides: Partial<ContributionEntryDto> = {}): ContributionEntryDto {
  return {
    id: 1,
    account_id: 501,
    account_name: "qa-verify-401k-usd",
    account_kind: "retirement",
    subtype_id: 101,
    subtype_label: "401(k)",
    primary_owner_id: 1,
    primary_owner_name: "qa-verify-owner-a",
    contributed_on: "2026-03-15",
    tax_year: 2026,
    amount_minor: "9007199254740993",
    source: "employee",
    notes: "Payroll deferral",
    over_limit: false,
    shared_remaining_room_minor: null,
    version: 1,
    ...overrides,
  };
}

const SUBTYPES: AccountSubtypeDto[] = [
  { id: 101, account_kind: "retirement", code: "401k", label: "401(k)", seeded: true },
  { id: 102, account_kind: "retirement", code: "roth_ira", label: "Roth IRA", seeded: true },
];

describe("EducationCoursesSpreadsheet pinned tfoot summary row", () => {
  it("displays exact credits sum and credit-weighted GPA, updates live on filter, and falls back to dash when ungraded", () => {
    const rows: EducationCourseDto[] = [
      // Completed, 4.0 credits, A (4.0) -> weight 40000, grade 40n
      makeCourse({
        id: 1,
        course_name: "Calculus I",
        subject: "STEM",
        status: "completed",
        credits_bps: 40_000,
        grade_mark: "A",
      }),
      // Completed, 3.0 credits, B (3.0) -> weight 30000, grade 30n
      // Combined completed graded GPA: (40*40000 + 30*30000) / 70000 = 2500000 / 70000 = 35.714... -> 3.57
      makeCourse({
        id: 2,
        course_name: "Physics I",
        subject: "STEM",
        status: "completed",
        credits_bps: 30_000,
        grade_mark: "B",
      }),
      // Completed pass/fail, 2.0 credits -> counts toward total credits, ignored for GPA
      makeCourse({
        id: 3,
        course_name: "Lab Seminar",
        subject: "Seminar",
        status: "completed",
        credits_bps: 20_000,
        grade_mark: "P",
      }),
      // In progress, 3.5 credits, grade A -> counts toward total credits, ignored for completed GPA
      makeCourse({
        id: 4,
        course_name: "World History",
        subject: "Humanities",
        status: "in_progress",
        credits_bps: 35_000,
        grade_mark: "A",
      }),
    ];

    render(
      <I18nProvider>
        <ContextMenuProvider>
          <ToastProvider>
            <EducationCoursesSpreadsheet
              client={dummyClient}
              rows={rows}
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
            />
          </ToastProvider>
        </ContextMenuProvider>
      </I18nProvider>,
    );

    const tfoot = screen.getByTestId("edu-sheet-tfoot");
    expect(tfoot.tagName).toBe("TFOOT");
    expect(tfoot.className).toContain("spreadsheet-tfoot");
    expect(tfoot).toHaveTextContent("Total (4 rows)");

    const creditsCell = screen.getByTestId("edu-sheet-total-credits");
    expect(creditsCell.className).toContain("spreadsheet-td--num");
    expect(creditsCell.className).toContain("mono-num");
    expect(creditsCell).toHaveTextContent("12.5");

    const gpaCell = screen.getByTestId("edu-sheet-weighted-gpa");
    expect(gpaCell.className).toContain("spreadsheet-td--num");
    expect(gpaCell.className).toContain("mono-num");
    expect(gpaCell).toHaveTextContent("3.57");

    // Filter to STEM (Calculus I + Physics I = 7.0 credits, GPA 3.57)
    const searchInput = within(screen.getByTestId("edu-courses-sheet-toolbar")).getByRole(
      "searchbox",
    );
    fireEvent.change(searchInput, { target: { value: "STEM" } });

    expect(screen.getByTestId("edu-sheet-tfoot")).toHaveTextContent("Total (2 rows)");
    expect(screen.getByTestId("edu-sheet-total-credits")).toHaveTextContent("7.0");
    expect(screen.getByTestId("edu-sheet-weighted-gpa")).toHaveTextContent("3.57");

    // Filter to Humanities (in_progress only -> 3.5 credits, GPA "-")
    fireEvent.change(searchInput, { target: { value: "Humanities" } });
    expect(screen.getByTestId("edu-sheet-tfoot")).toHaveTextContent("Total (1 row)");
    expect(screen.getByTestId("edu-sheet-total-credits")).toHaveTextContent("3.5");
    expect(screen.getByTestId("edu-sheet-weighted-gpa")).toHaveTextContent("-");

    // Filter to non-matching query -> tfoot hides cleanly
    fireEvent.change(searchInput, { target: { value: "no-such-course" } });
    expect(screen.queryByTestId("edu-sheet-tfoot")).not.toBeInTheDocument();
  });
});

describe("ContributionsScreen Rooms & Entries pinned tfoot summary rows", () => {
  const people: PersonDto[] = [
    makePerson({ id: 1, preferred_name: "qa-verify-owner-a" }),
    makePerson({ id: 2, preferred_name: "qa-verify-owner-b", color: "#16a34a" }),
  ];

  const accounts: AccountRowDto[] = [
    makeQaRow({
      id: 501,
      name: "qa-verify-401k-usd",
      kind: "retirement",
      subtype: "401k",
      currency: "USD",
      currency_scale: 2,
      owner_ids: [1],
      owner_names: ["qa-verify-owner-a"],
    }),
    makeQaRow({
      id: 502,
      name: "qa-verify-roth-usd",
      kind: "retirement",
      subtype: "roth_ira",
      currency: "USD",
      currency_scale: 2,
      owner_ids: [2],
      owner_names: ["qa-verify-owner-b"],
    }),
    makeQaRow({
      id: 503,
      name: "qa-verify-pension-eur",
      kind: "retirement",
      subtype: "401k",
      currency: "EUR",
      currency_scale: 2,
      owner_ids: [2],
      owner_names: ["qa-verify-owner-b"],
    }),
  ];

  const overview: ContributionsOverviewDto = {
    tax_year: 2026,
    starter_notice_visible: false,
    rooms: [
      makeRoom({
        person_id: 1,
        person_name: "qa-verify-owner-a",
        subtype_id: 101,
        subtype_label: "401(k)",
        employee_used_minor: "9007199254740993",
        limit_amount_minor: "9007199254741001",
        remaining_room_minor: "8",
      }),
      makeRoom({
        person_id: 2,
        person_name: "qa-verify-owner-b",
        subtype_id: 102,
        subtype_label: "Roth IRA",
        employee_used_minor: "4",
        limit_amount_minor: "100",
        remaining_room_minor: "96",
      }),
    ],
    limits: [],
    entries: [
      makeEntry({
        id: 1,
        account_id: 501,
        account_name: "qa-verify-401k-usd",
        primary_owner_name: "qa-verify-owner-a",
        amount_minor: "9007199254740993",
      }),
      makeEntry({
        id: 2,
        account_id: 502,
        account_name: "qa-verify-roth-usd",
        primary_owner_name: "qa-verify-owner-b",
        subtype_id: 102,
        subtype_label: "Roth IRA",
        amount_minor: "4",
      }),
      // Foreign currency entry (EUR): must be excluded from USD reporting-currency sum
      makeEntry({
        id: 3,
        account_id: 503,
        account_name: "qa-verify-pension-eur",
        primary_owner_name: "qa-verify-owner-b",
        amount_minor: "500000",
      }),
    ],
  };

  function renderContributions(maskAmounts = false) {
    return render(
      <I18nProvider>
        <ContextMenuProvider>
          <ToastProvider>
            <ContributionsScreen
              client={dummyClient}
              overview={overview}
              taxYear={2026}
              onChangeTaxYear={vi.fn()}
              people={people}
              accounts={accounts}
              subtypes={SUBTYPES}
              viewMode="spreadsheet"
              maskAmounts={maskAmounts}
              today="2026-06-15"
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
            />
          </ToastProvider>
        </ContextMenuProvider>
      </I18nProvider>,
    );
  }

  it("displays exact BigInt > MAX_SAFE_INTEGER sums in Rooms & Entries tfoots and updates live on toolbar search", () => {
    renderContributions(false);

    // Rooms tab (active by default)
    const roomsTfoot = screen.getByTestId("contrib-rooms-sheet-tfoot");
    expect(roomsTfoot.tagName).toBe("TFOOT");
    expect(roomsTfoot.className).toContain("spreadsheet-tfoot");
    expect(roomsTfoot).toHaveTextContent("Total (2 rows)");

    const contributedCell = screen.getByTestId("contrib-rooms-sheet-total-contributed");
    const limitCell = screen.getByTestId("contrib-rooms-sheet-total-limit");
    const remainingCell = screen.getByTestId("contrib-rooms-sheet-total-remaining");

    for (const cell of [contributedCell, limitCell, remainingCell]) {
      expect(cell.className).toContain("spreadsheet-td--num");
      expect(cell.className).toContain("mono-num");
    }

    // 9007199254740993 + 4 = 9007199254740997 -> $90,071,992,547,409.97
    expect(contributedCell).toHaveTextContent("$90,071,992,547,409.97");
    // 9007199254741001 + 100 = 9007199254741101 -> $90,071,992,547,411.01
    expect(limitCell).toHaveTextContent("$90,071,992,547,411.01");
    // 8 + 96 = 104 -> $1.04
    expect(remainingCell).toHaveTextContent("$1.04");

    // Filter Rooms to Roth IRA only
    const roomsSearch = within(screen.getByTestId("ctr-rooms-sheet-toolbar")).getByRole(
      "searchbox",
    );
    fireEvent.change(roomsSearch, { target: { value: "Roth" } });

    expect(screen.getByTestId("contrib-rooms-sheet-tfoot")).toHaveTextContent("Total (1 row)");
    expect(screen.getByTestId("contrib-rooms-sheet-total-contributed")).toHaveTextContent("$0.04");
    expect(screen.getByTestId("contrib-rooms-sheet-total-limit")).toHaveTextContent("$1.00");
    expect(screen.getByTestId("contrib-rooms-sheet-total-remaining")).toHaveTextContent("$0.96");

    // Switch to Entries tab
    fireEvent.click(screen.getByRole("tab", { name: /Entries/i }));

    const entriesTfoot = screen.getByTestId("contrib-entries-sheet-tfoot");
    expect(entriesTfoot.tagName).toBe("TFOOT");
    expect(entriesTfoot.className).toContain("spreadsheet-tfoot");
    expect(entriesTfoot).toHaveTextContent("Total (3 rows)");

    const entriesAmountCell = screen.getByTestId("contrib-entries-sheet-total-amount");
    expect(entriesAmountCell.className).toContain("spreadsheet-td--num");
    expect(entriesAmountCell.className).toContain("mono-num");
    // Exact BigInt sum of USD entries only (EUR entry excluded): 9007199254740993 + 4 = 9007199254740997
    expect(entriesAmountCell).toHaveTextContent("$90,071,992,547,409.97");

    // Filter Entries to Roth IRA -> $0.04
    const entriesSearch = within(screen.getByTestId("ctr-entries-sheet-toolbar")).getByRole(
      "searchbox",
    );
    fireEvent.change(entriesSearch, { target: { value: "Roth" } });
    expect(screen.getByTestId("contrib-entries-sheet-tfoot")).toHaveTextContent("Total (1 row)");
    expect(screen.getByTestId("contrib-entries-sheet-total-amount")).toHaveTextContent("$0.04");

    // Filter Entries to EUR-only entry -> "-" (no matching reporting currency entries)
    fireEvent.change(entriesSearch, { target: { value: "pension-eur" } });
    expect(screen.getByTestId("contrib-entries-sheet-tfoot")).toHaveTextContent("Total (1 row)");
    expect(screen.getByTestId("contrib-entries-sheet-total-amount")).toHaveTextContent("-");
  });

  it("renders room used-percent cells once, including 50%, 0%, and unknown", () => {
    const pctOverview: ContributionsOverviewDto = {
      ...overview,
      rooms: [
        makeRoom({
          person_id: 1,
          person_name: "qa-verify-owner-a",
          subtype_id: 101,
          percent_used_bps: 10000,
        }),
        makeRoom({
          person_id: 1,
          person_name: "qa-verify-owner-a",
          subtype_id: 102,
          subtype_code: "roth_ira",
          subtype_label: "Roth IRA",
          percent_used_bps: 5000,
        }),
        makeRoom({
          person_id: 2,
          person_name: "qa-verify-owner-b",
          subtype_id: 101,
          percent_used_bps: 0,
        }),
        makeRoom({
          person_id: 2,
          person_name: "qa-verify-owner-b",
          subtype_id: 102,
          subtype_code: "roth_ira",
          subtype_label: "Roth IRA",
          percent_used_bps: null,
        }),
      ],
      entries: [],
    };

    render(
      <I18nProvider>
        <ContextMenuProvider>
          <ToastProvider>
            <ContributionsScreen
              client={dummyClient}
              overview={pctOverview}
              taxYear={2026}
              onChangeTaxYear={vi.fn()}
              people={people}
              accounts={accounts}
              subtypes={SUBTYPES}
              viewMode="spreadsheet"
              maskAmounts={false}
              today="2026-06-15"
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
            />
          </ToastProvider>
        </ContextMenuProvider>
      </I18nProvider>,
    );

    const cases: Array<[string, string]> = [
      ["ctr-room-pct-1-101", "100%"],
      ["ctr-room-pct-1-102", "50%"],
      ["ctr-room-pct-2-101", "0%"],
      ["ctr-room-pct-2-102", "-"],
    ];

    for (const [id, expected] of cases) {
      const cell = screen.getByTestId(id);
      expect(cell.className).toContain("spreadsheet-td--num");
      expect(cell.className).toContain("mono-num");
      expect(cell.textContent?.replace(/\s+/g, "")).toBe(expected);
      expect(cell.textContent).not.toMatch(/%%/);
    }
  });

  it("masks Rooms and Entries tfoot totals cleanly when maskAmounts is true", () => {
    renderContributions(true);

    for (const id of [
      "contrib-rooms-sheet-total-contributed",
      "contrib-rooms-sheet-total-limit",
      "contrib-rooms-sheet-total-remaining",
    ]) {
      const cell = screen.getByTestId(id);
      const masked = cell.querySelector(".amount-masked");
      expect(masked, `Expected .amount-masked inside ${id}`).not.toBeNull();
    }

    fireEvent.click(screen.getByRole("tab", { name: /Entries/i }));
    const entriesAmountCell = screen.getByTestId("contrib-entries-sheet-total-amount");
    expect(entriesAmountCell.querySelector(".amount-masked")).not.toBeNull();
  });
});
