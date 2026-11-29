// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import {
  civilDaysBetween,
  describeRelativeAge,
  formatRelativeAge,
} from "@/i18n/format";
import { NeedsReviewScreen } from "@/components/NeedsReviewScreen";
import { RegisterGrid } from "@/components/RegisterGrid";
import { RowDetailDrawer } from "@/components/RowDetailDrawer";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("civilDaysBetween and describeRelativeAge (strict UTC civil dates)", () => {
  it("computes exact civil day differences across leap years and month/year boundaries", () => {
    expect(civilDaysBetween("2026-11-26", "2026-11-26")).toBe(0);
    expect(civilDaysBetween("2026-11-25", "2026-11-26")).toBe(1);
    expect(civilDaysBetween("2026-11-12", "2026-11-26")).toBe(14);
    // Leap year Feb 28 -> Mar 1 in 2024 (2 days) vs non-leap 2025 (1 day)
    expect(civilDaysBetween("2024-02-28", "2024-03-01")).toBe(2);
    expect(civilDaysBetween("2024-02-29", "2024-03-01")).toBe(1);
    expect(civilDaysBetween("2025-02-28", "2025-03-01")).toBe(1);
    // Across year boundary (2024 is leap year = 366 days)
    expect(civilDaysBetween("2024-01-01", "2025-01-01")).toBe(366);
    expect(civilDaysBetween("2025-01-01", "2026-01-01")).toBe(365);
    // Across US DST spring-forward and fall-back dates (strictly 1 day each)
    expect(civilDaysBetween("2026-03-07", "2026-03-09")).toBe(2);
    expect(civilDaysBetween("2026-10-31", "2026-11-02")).toBe(2);
    // Future date returns negative
    expect(civilDaysBetween("2026-12-01", "2026-11-26")).toBe(-5);
  });

  it("rejects invalid or malformed civil date strings", () => {
    expect(civilDaysBetween("", "2026-11-26")).toBeNull();
    expect(civilDaysBetween("2026-11-26", "")).toBeNull();
    expect(civilDaysBetween("2025-02-29", "2026-11-26")).toBeNull();
    expect(civilDaysBetween("2026-04-31", "2026-11-26")).toBeNull();
    expect(civilDaysBetween("2026-13-01", "2026-11-26")).toBeNull();
    expect(civilDaysBetween("2026-1-5", "2026-11-26")).toBeNull();
    expect(civilDaysBetween("not-a-date", "2026-11-26")).toBeNull();
  });

  it("classifies Today, Yesterday, days, months, years, future, and never descriptors", () => {
    const today = "2026-11-26";
    expect(describeRelativeAge(null, today)).toEqual({ kind: "never" });
    expect(describeRelativeAge("", today)).toEqual({ kind: "never" });
    expect(describeRelativeAge("2026-11-26", today)).toEqual({ kind: "today" });
    expect(describeRelativeAge("2026-11-25", today)).toEqual({ kind: "yesterday" });
    expect(describeRelativeAge("2026-11-12", today)).toEqual({ kind: "days", count: 14 });
    expect(describeRelativeAge("2026-10-12", today)).toEqual({ kind: "days", count: 45 });
    expect(describeRelativeAge("2026-08-20", today)).toEqual({ kind: "months", count: 3 });
    expect(describeRelativeAge("2024-10-01", today)).toEqual({ kind: "years", count: 2 });
    expect(describeRelativeAge("2026-12-01", today)).toEqual({ kind: "future", count: 5 });
    expect(describeRelativeAge("2026-11-12", null)).toBeNull();
    expect(describeRelativeAge("2026-02-30", today)).toBeNull();
  });

  it("formats relative ages via translator callback", () => {
    const t = ((id: string, args?: { count?: number }) => {
      if (id === "age-today") return "Today";
      if (id === "age-yesterday") return "Yesterday";
      if (id === "age-days-ago") return `${args?.count}d ago`;
      if (id === "age-months-ago") return `${args?.count}mo ago`;
      if (id === "age-years-ago") return `${args?.count}yr ago`;
      if (id === "age-in-days") return `in ${args?.count}d`;
      return "Never";
    }) as Parameters<typeof formatRelativeAge>[2];

    const today = "2026-11-26";
    expect(formatRelativeAge("2026-11-26", today, t)).toBe("Today");
    expect(formatRelativeAge("2026-11-25", today, t)).toBe("Yesterday");
    expect(formatRelativeAge("2026-11-12", today, t)).toBe("14d ago");
    expect(formatRelativeAge("2026-08-20", today, t)).toBe("3mo ago");
    expect(formatRelativeAge("2024-10-01", today, t)).toBe("2yr ago");
    expect(formatRelativeAge("2026-12-01", today, t)).toBe("in 5d");
    expect(formatRelativeAge(null, today, t)).toBe("Never");
  });
});

describe("Relative age labels across NeedsReviewScreen, RegisterGrid, and RowDetailDrawer", () => {
  const today = "2026-11-26";

  function buildSampleRows() {
    return [
      makeQaRow({
        id: 101,
        name: "qa-verify-today",
        last_checked: "2026-11-26",
        staleness: "fresh",
      }),
      makeQaRow({
        id: 102,
        name: "qa-verify-yesterday",
        last_checked: "2026-11-25",
        staleness: "fresh",
      }),
      makeQaRow({
        id: 103,
        name: "qa-verify-14d",
        last_checked: "2026-11-12",
        staleness: "aging",
      }),
      makeQaRow({
        id: 104,
        name: "qa-verify-3mo",
        last_checked: "2026-08-20",
        staleness: "stale",
      }),
      makeQaRow({
        id: 105,
        name: "qa-verify-2yr",
        last_checked: "2024-10-01",
        staleness: "stale",
      }),
      makeQaRow({
        id: 106,
        name: "qa-verify-never",
        last_checked: null,
        balance_minor: null,
        converted_balance_minor: null,
        staleness: "unknown",
      }),
    ];
  }

  it("renders relative age labels in NeedsReviewScreen Boxes mode", () => {
    const rows = buildSampleRows();
    const backend = createMockBackend({ unlocked: true, today, accounts: rows });

    render(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <NeedsReviewScreen
            client={backend.client}
            data={{
              today,
              rows,
              footer: {
                visible_total_minor: "0",
                person_share_minor: null,
                household_total_minor: "0",
                visible_excluded_count: 1,
                household_excluded_count: 1,
                credit_limit_total_minor: "0",
                pending_total_minor: "0",
                annual_fee_total_minor: "0",
                open_card_balance_total_minor: null,
              },
              snapshot: null,
            }}
            reportingCurrency="USD"
            reportingScale={2}
            viewMode="boxes"
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
            onSelectRow={() => {}}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    expect(within(screen.getByTestId("review-row-101")).getByText("(Today)")).toBeInTheDocument();
    expect(
      within(screen.getByTestId("review-row-102")).getByText("(Yesterday)"),
    ).toBeInTheDocument();
    expect(within(screen.getByTestId("review-row-103")).getByText("(14d ago)")).toBeInTheDocument();
    expect(within(screen.getByTestId("review-row-104")).getByText("(3mo ago)")).toBeInTheDocument();
    expect(within(screen.getByTestId("review-row-105")).getByText("(2yr ago)")).toBeInTheDocument();
    expect(
      within(screen.getByTestId("review-row-106")).getByText(/Never checked/i),
    ).toBeInTheDocument();
  });

  it("renders relative age pills and tooltips in NeedsReviewScreen Spreadsheet mode", () => {
    const rows = buildSampleRows();
    const backend = createMockBackend({ unlocked: true, today, accounts: rows });

    render(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <NeedsReviewScreen
            client={backend.client}
            data={{
              today,
              rows,
              footer: {
                visible_total_minor: "0",
                person_share_minor: null,
                household_total_minor: "0",
                visible_excluded_count: 1,
                household_excluded_count: 1,
                credit_limit_total_minor: "0",
                pending_total_minor: "0",
                annual_fee_total_minor: "0",
                open_card_balance_total_minor: null,
              },
              snapshot: null,
            }}
            reportingCurrency="USD"
            reportingScale={2}
            viewMode="spreadsheet"
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
            onSelectRow={() => {}}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    const row101 = screen.getByTestId("review-row-101");
    expect(within(row101).getByText("(Today)")).toBeInTheDocument();
    expect(within(row101).getByTitle(/\(Today\)/)).toBeInTheDocument();

    expect(
      within(screen.getByTestId("review-row-102")).getByText("(Yesterday)"),
    ).toBeInTheDocument();
    expect(within(screen.getByTestId("review-row-103")).getByText("(14d ago)")).toBeInTheDocument();
    expect(within(screen.getByTestId("review-row-104")).getByText("(3mo ago)")).toBeInTheDocument();
    expect(within(screen.getByTestId("review-row-105")).getByText("(2yr ago)")).toBeInTheDocument();
    expect(within(screen.getByTestId("review-row-106")).getByText("Never")).toBeInTheDocument();
  });

  it("renders a clean date with the relative age in the RegisterGrid cell tooltip", () => {
    const rows = buildSampleRows();
    const backend = createMockBackend({ unlocked: true, today, accounts: rows });

    render(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <RegisterGrid
            client={backend.client}
            registerTab="all"
            onRegisterTabChange={() => {}}
            view={{
              rows,
              footer: {
                visible_total_minor: "0",
                person_share_minor: null,
                household_total_minor: "0",
                visible_excluded_count: 1,
                household_excluded_count: 1,
                credit_limit_total_minor: "0",
                pending_total_minor: "0",
                annual_fee_total_minor: "0",
                open_card_balance_total_minor: null,
              },
              snapshot: null,
              filterable_fields: [],
            }}
            people={[]}
            filter={{}}
            onFilterChange={() => {}}
            onSaveLayout={() => {}}
            today={today}
            reportingCurrency="USD"
            reportingScale={2}
            density="normal"
            onDataUpdated={async () => {}}
            onSelectRow={() => {}}
            onLockedError={() => {}}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    const cell101 = document.getElementById("register-cell-101-last_checked");
    expect(cell101).not.toBeNull();
    expect(cell101).toHaveTextContent(/^Nov 26, 2026$/);
    expect(cell101).toHaveAttribute("title", "Today");

    const cell102 = document.getElementById("register-cell-102-last_checked");
    expect(cell102).toHaveAttribute("title", "Yesterday");
    expect(cell102).not.toHaveTextContent("Yesterday");

    const cell103 = document.getElementById("register-cell-103-last_checked");
    expect(cell103).toHaveAttribute("title", "14d ago");
    expect(cell103).not.toHaveTextContent("14d ago");

    const cell104 = document.getElementById("register-cell-104-last_checked");
    expect(cell104).toHaveAttribute("title", "3mo ago");
    expect(cell104).not.toHaveTextContent("3mo ago");

    const cell105 = document.getElementById("register-cell-105-last_checked");
    expect(cell105).toHaveAttribute("title", "2yr ago");
    expect(cell105).not.toHaveTextContent("2yr ago");

    const cell106 = document.getElementById("register-cell-106-last_checked");
    expect(cell106).toHaveTextContent(/^Never$/);
    expect(cell106).not.toHaveAttribute("title");
  });

  it("renders relative age and Never in RowDetailDrawer when today is available", () => {
    const rows = buildSampleRows();
    const backend = createMockBackend({ unlocked: true, today, accounts: rows });

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <RowDetailDrawer
          client={backend.client}
          row={rows[2]!}
          today={today}
          lockEpoch={1}
          onClose={() => {}}
          onLockedError={() => {}}
        />
      </I18nProvider>,
    );

    const lastChecked = screen.getByTestId("detail-last-checked");
    expect(lastChecked).toHaveTextContent("(14d ago)");
    expect(lastChecked).toHaveAttribute("title", expect.stringContaining("(14d ago)"));

    rerender(
      <I18nProvider initialLocale="en">
        <RowDetailDrawer
          client={backend.client}
          row={rows[5]!}
          today={today}
          lockEpoch={1}
          onClose={() => {}}
          onLockedError={() => {}}
        />
      </I18nProvider>,
    );

    expect(screen.getByTestId("detail-last-checked")).toHaveTextContent("Never");
  });
});
