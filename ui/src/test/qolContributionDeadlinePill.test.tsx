// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  ContributionDeadlinePill,
  computeContributionDeadlineStatus,
} from "@/components/ContributionDeadlinePill";
import { ContributionsScreen } from "@/components/ContributionsScreen";
import type {
  ContributionRoomDto,
  ContributionsOverviewDto,
  PersonDto,
  ViewMode,
} from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function makeRoom(overrides: Partial<ContributionRoomDto> = {}): ContributionRoomDto {
  return {
    person_id: 1,
    person_name: "qa-verify-adult-1",
    subtype_id: 2,
    account_kind: "retirement",
    subtype_code: "roth_ira",
    subtype_label: "Roth IRA",
    tax_year: 2026,
    limit_id: 10,
    limit_amount_minor: "700000",
    limit_note: null,
    limit_seeded: true,
    employee_used_minor: "350000",
    employer_total_minor: "0",
    rollover_total_minor: "0",
    remaining_room_minor: "350000",
    percent_used_bps: 5000,
    at_90_percent: false,
    at_100_percent: false,
    over_limit: false,
    accounts: [],
    ...overrides,
  };
}

function makeOverview(
  rooms: ContributionRoomDto[],
  taxYear = 2026,
): ContributionsOverviewDto {
  return {
    tax_year: taxYear,
    starter_notice_visible: false,
    rooms,
    limits: [],
    entries: [],
  };
}

const QA_PERSON: PersonDto = {
  id: 1,
  legal_name: "qa-verify-adult-1",
  preferred_name: "qa-verify-adult-1",
  kind: "adult",
  color: "#2D7FF9",
  relationship: null,
  archived: false,
};

describe("computeContributionDeadlineStatus (strict UTC civil-date math)", () => {
  it("classifies a closed prior tax year after Apr 15 of year+1", () => {
    const res = computeContributionDeadlineStatus(2024, "2025-04-16");
    expect(res).toEqual({
      status: "closed",
      tone: "neutral",
      taxYear: 2024,
      filingYear: 2025,
      calendarDeadline: "2024-12-31",
      filingDeadline: "2025-04-15",
      daysToCalendarEnd: -106,
      daysToFilingDeadline: -1,
    });
  });

  it("classifies prior-year IRA/HSA filing deadline today (YYYY-04-15) as urgent", () => {
    const res = computeContributionDeadlineStatus(2025, "2026-04-15");
    expect(res).toEqual({
      status: "filing-today",
      tone: "urgent",
      taxYear: 2025,
      filingYear: 2026,
      calendarDeadline: "2025-12-31",
      filingDeadline: "2026-04-15",
      daysToCalendarEnd: -105,
      daysToFilingDeadline: 0,
    });
  });

  it("classifies prior-year IRA/HSA grace window with <= 30d warning vs > 30d info and exact Feb 29 leap-year days", () => {
    // 30d left -> warning
    const warn30 = computeContributionDeadlineStatus(2025, "2026-03-16");
    expect(warn30?.status).toBe("filing-window");
    expect(warn30?.tone).toBe("warning");
    expect(warn30?.daysToFilingDeadline).toBe(30);

    // 1d left -> warning
    const warn1 = computeContributionDeadlineStatus(2025, "2026-04-14");
    expect(warn1?.status).toBe("filing-window");
    expect(warn1?.tone).toBe("warning");
    expect(warn1?.daysToFilingDeadline).toBe(1);

    // 31d left -> info
    const info31 = computeContributionDeadlineStatus(2025, "2026-03-15");
    expect(info31?.status).toBe("filing-window");
    expect(info31?.tone).toBe("info");
    expect(info31?.daysToFilingDeadline).toBe(31);

    // Leap year 2024: Feb 28 -> Apr 15 is 47 days (includes Feb 29); Feb 29 -> Apr 15 is 46 days
    const leapFeb28 = computeContributionDeadlineStatus(2023, "2024-02-28");
    expect(leapFeb28?.status).toBe("filing-window");
    expect(leapFeb28?.tone).toBe("info");
    expect(leapFeb28?.daysToFilingDeadline).toBe(47);

    const leapFeb29 = computeContributionDeadlineStatus(2023, "2024-02-29");
    expect(leapFeb29?.status).toBe("filing-window");
    expect(leapFeb29?.tone).toBe("info");
    expect(leapFeb29?.daysToFilingDeadline).toBe(46);

    // Non-leap year 2025: Feb 28 -> Apr 15 is 46 days
    const nonLeapFeb28 = computeContributionDeadlineStatus(2024, "2025-02-28");
    expect(nonLeapFeb28?.status).toBe("filing-window");
    expect(nonLeapFeb28?.tone).toBe("info");
    expect(nonLeapFeb28?.daysToFilingDeadline).toBe(46);
  });

  it("classifies current year-end soon (0..=60d) with <= 14d warning and 15..=60d info", () => {
    const dec31 = computeContributionDeadlineStatus(2026, "2026-12-31");
    expect(dec31?.status).toBe("year-end-soon");
    expect(dec31?.tone).toBe("warning");
    expect(dec31?.daysToCalendarEnd).toBe(0);

    const warn14 = computeContributionDeadlineStatus(2026, "2026-12-17");
    expect(warn14?.status).toBe("year-end-soon");
    expect(warn14?.tone).toBe("warning");
    expect(warn14?.daysToCalendarEnd).toBe(14);

    const info15 = computeContributionDeadlineStatus(2026, "2026-12-16");
    expect(info15?.status).toBe("year-end-soon");
    expect(info15?.tone).toBe("info");
    expect(info15?.daysToCalendarEnd).toBe(15);

    const info60 = computeContributionDeadlineStatus(2026, "2026-11-01");
    expect(info60?.status).toBe("year-end-soon");
    expect(info60?.tone).toBe("info");
    expect(info60?.daysToCalendarEnd).toBe(60);
  });

  it("classifies current year open (> 60d) as fresh and future tax years as neutral", () => {
    const open61 = computeContributionDeadlineStatus(2026, "2026-10-31");
    expect(open61?.status).toBe("open");
    expect(open61?.tone).toBe("fresh");
    expect(open61?.daysToCalendarEnd).toBe(61);

    const jan1 = computeContributionDeadlineStatus(2026, "2026-01-01");
    expect(jan1?.status).toBe("open");
    expect(jan1?.tone).toBe("fresh");
    expect(jan1?.daysToCalendarEnd).toBe(364);

    const future = computeContributionDeadlineStatus(2027, "2026-11-28");
    expect(future?.status).toBe("future");
    expect(future?.tone).toBe("neutral");
    expect(future?.calendarDeadline).toBe("2027-12-31");
    expect(future?.filingDeadline).toBe("2028-04-15");
  });

  it("returns null for invalid civil dates or out-of-range tax years", () => {
    expect(computeContributionDeadlineStatus(2025, "")).toBeNull();
    expect(computeContributionDeadlineStatus(2025, "2025-02-29")).toBeNull();
    expect(computeContributionDeadlineStatus(2025, "not-a-date")).toBeNull();
    expect(computeContributionDeadlineStatus(1900, "2026-03-01")).toBeNull();
    expect(computeContributionDeadlineStatus(2026.5, "2026-03-01")).toBeNull();
  });
});

describe("ContributionDeadlinePill rendering", () => {
  it("renders expected copy and data attributes for every deadline state", () => {
    const cases: Array<{
      taxYear: number;
      today: string;
      expectedStatus: string;
      expectedTone: string;
      expectedText: string;
    }> = [
      {
        taxYear: 2024,
        today: "2026-03-20",
        expectedStatus: "closed",
        expectedTone: "neutral",
        expectedText: "Window closed Apr 15, 2025",
      },
      {
        taxYear: 2025,
        today: "2026-04-15",
        expectedStatus: "filing-today",
        expectedTone: "urgent",
        expectedText: "IRA/HSA deadline today!",
      },
      {
        taxYear: 2025,
        today: "2026-03-20",
        expectedStatus: "filing-window",
        expectedTone: "warning",
        expectedText: "IRA/HSA window: 26d left (Apr 15, 2026)",
      },
      {
        taxYear: 2026,
        today: "2026-12-31",
        expectedStatus: "year-end-soon",
        expectedTone: "warning",
        expectedText: "Year-end today · IRA/HSA until Apr 15, 2027",
      },
      {
        taxYear: 2026,
        today: "2026-11-28",
        expectedStatus: "year-end-soon",
        expectedTone: "info",
        expectedText: "Year-end in 33d · IRA/HSA until Apr 15, 2027",
      },
      {
        taxYear: 2026,
        today: "2026-03-20",
        expectedStatus: "open",
        expectedTone: "fresh",
        expectedText: "Year-end in 286d · IRA/HSA until Apr 15, 2027",
      },
      {
        taxYear: 2027,
        today: "2026-03-20",
        expectedStatus: "future",
        expectedTone: "neutral",
        expectedText: "Tax year 2027 starts Jan 1, 2027",
      },
    ];

    for (const c of cases) {
      const { unmount } = render(
        <I18nProvider>
          <ContributionDeadlinePill taxYear={c.taxYear} today={c.today} />
        </I18nProvider>,
      );
      const pill = screen.getByTestId("contrib-deadline-pill");
      expect(pill).toHaveAttribute("data-deadline-status", c.expectedStatus);
      expect(pill).toHaveAttribute("data-deadline-tone", c.expectedTone);
      expect(pill).toHaveTextContent(c.expectedText);
      expect(pill).toHaveClass(`contrib-deadline-pill--${c.expectedTone}`);
      unmount();
    }
  });
});

describe("ContributionsScreen deadline pill integration", () => {
  it("renders in both Boxes and Spreadsheet views and updates dynamically when stepping tax years", async () => {
    const user = userEvent.setup();
    const today = "2026-03-20";
    const backend = createMockBackend({ unlocked: true, today });

    function Harness() {
      const [year, setYear] = useState(2026);
      const [viewMode, setViewMode] = useState<ViewMode>("boxes");
      return (
        <I18nProvider>
          <ContextMenuProvider>
            <ContributionsScreen
              client={backend.client}
              overview={makeOverview([makeRoom({ tax_year: year })], year)}
              taxYear={year}
              onChangeTaxYear={setYear}
              people={[QA_PERSON]}
              accounts={[]}
              subtypes={[]}
              viewMode={viewMode}
              onChangeViewMode={setViewMode}
              today={today}
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={async () => {}}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </I18nProvider>
      );
    }

    render(<Harness />);

    // 2026 on 2026-03-20 -> open (286d to year-end)
    let pill = screen.getByTestId("contrib-deadline-pill");
    expect(pill).toHaveAttribute("data-deadline-status", "open");
    expect(pill).toHaveAttribute("data-deadline-tone", "fresh");
    expect(pill).toHaveTextContent("Year-end in 286d · IRA/HSA until Apr 15, 2027");

    // Step Prev -> 2025 -> prior-year IRA/HSA grace window (26d left, warning)
    await user.click(screen.getByTestId("contrib-year-prev"));
    pill = screen.getByTestId("contrib-deadline-pill");
    expect(pill).toHaveAttribute("data-deadline-status", "filing-window");
    expect(pill).toHaveAttribute("data-deadline-tone", "warning");
    expect(pill).toHaveTextContent("IRA/HSA window: 26d left (Apr 15, 2026)");

    // Step Prev -> 2024 -> closed window
    await user.click(screen.getByTestId("contrib-year-prev"));
    pill = screen.getByTestId("contrib-deadline-pill");
    expect(pill).toHaveAttribute("data-deadline-status", "closed");
    expect(pill).toHaveAttribute("data-deadline-tone", "neutral");
    expect(pill).toHaveTextContent("Window closed Apr 15, 2025");

    // Switch to Spreadsheet view -> pill remains visible with identical status
    await user.click(screen.getByTestId("contributions-view-mode-spreadsheet"));
    expect(screen.getByTestId("contributions-rooms-spreadsheet")).toBeInTheDocument();
    pill = screen.getByTestId("contrib-deadline-pill");
    expect(pill).toHaveAttribute("data-deadline-status", "closed");
    expect(pill).toHaveTextContent("Window closed Apr 15, 2025");

    // Jump to Current (2026) and step Next -> 2027 -> future tax year
    await user.click(screen.getByTestId("contrib-year-current"));
    await user.click(screen.getByTestId("contrib-year-next"));
    pill = screen.getByTestId("contrib-deadline-pill");
    expect(pill).toHaveAttribute("data-deadline-status", "future");
    expect(pill).toHaveAttribute("data-deadline-tone", "neutral");
    expect(pill).toHaveTextContent("Tax year 2027 starts Jan 1, 2027");
  });
});
