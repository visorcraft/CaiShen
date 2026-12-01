// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { EducationScreen } from "@/components/EducationScreen";
import {
  EducationFundingBreakdownBar,
  classifyEducationFundingSource,
  computeEducationFundingBreakdown,
  filterEducationFundingBySource,
} from "@/components/EducationFundingBreakdownBar";
import type {
  EducationFundingDto,
  EducationOverviewDto,
  PersonDto,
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

function makeFunding(
  overrides: Partial<EducationFundingDto> & { id: number },
): EducationFundingDto {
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

const EMPTY_VIEW: RetirementEducationViewDto = {
  rows: [],
  footer: {
    visible_total_minor: "0",
    household_total_minor: "0",
    visible_excluded_count: 0,
    household_excluded_count: 0,
    credit_limit_total_minor: "0",
    pending_total_minor: "0",
    annual_fee_total_minor: "0",
  },
  snapshot: null,
};

describe("Iteration 159: Education Funding Breakdown Proportional Bar", () => {
  describe("pure exact-BigInt helper: computeEducationFundingBreakdown", () => {
    it("handles empty, zero/negative, and tuition-only items cleanly", () => {
      expect(classifyEducationFundingSource("tuition")).toBeNull();
      expect(classifyEducationFundingSource("scholarship")).toBe("scholarship");
      expect(classifyEducationFundingSource("grant")).toBe("grant");
      expect(classifyEducationFundingSource("withdrawal_529")).toBe("withdrawal_529");
      expect(classifyEducationFundingSource("out_of_pocket")).toBe("out_of_pocket");
      expect(classifyEducationFundingSource("employer")).toBe("other");

      const empty = computeEducationFundingBreakdown([], "USD");
      expect(empty.hasData).toBe(false);
      expect(empty.segments).toEqual([]);
      expect(empty.totalMinor).toBe(0n);

      const nonFunding = computeEducationFundingBreakdown(
        [
          makeFunding({ id: 1, kind: "tuition", amount_minor: "500000" }),
          makeFunding({ id: 2, kind: "scholarship", amount_minor: "0" }),
          makeFunding({ id: 3, kind: "grant", amount_minor: "-100" }),
        ],
        "USD",
      );
      expect(nonFunding.hasData).toBe(false);
      expect(nonFunding.segments).toEqual([]);
    });

    it("preserves exact BigInt precision above Number.MAX_SAFE_INTEGER and half-away-from-zero bps rounding", () => {
      const hugeA = "9007199254740993"; // 2^53 + 1
      const hugeB = "9007199254740995"; // 2^53 + 3
      const items: EducationFundingDto[] = [
        makeFunding({ id: 1, kind: "scholarship", amount_minor: hugeA, currency_code: "USD" }),
        makeFunding({ id: 2, kind: "withdrawal_529", amount_minor: hugeB, currency_code: "USD" }),
        makeFunding({ id: 3, kind: "tuition", amount_minor: "9999999", currency_code: "USD" }),
        makeFunding({ id: 4, kind: "grant", amount_minor: "50000", currency_code: "EUR" }),
      ];

      const res = computeEducationFundingBreakdown(items, "USD");
      expect(res.hasData).toBe(true);
      expect(res.currency).toBe("USD");
      expect(res.totalMinor).toBe(18014398509481988n);
      expect(res.totalItemCount).toBe(2);
      expect(res.otherCurrencyCount).toBe(1);

      // Sorted descending by amountMinor: withdrawal_529 > scholarship
      expect(res.segments.map((s) => s.kind)).toEqual(["withdrawal_529", "scholarship"]);
      expect(res.segments[0]!.amountMinor).toBe(9007199254740995n);
      expect(res.segments[1]!.amountMinor).toBe(9007199254740993n);
      expect(res.segments[0]!.shareBps).toBe(5000n);
      expect(res.segments[1]!.shareBps).toBe(5000n);
    });

    it("computes exact half-away-from-zero bps for uneven splits (1/3, 2/3) and single foreign currency", () => {
      const items: EducationFundingDto[] = [
        makeFunding({ id: 1, kind: "grant", amount_minor: "100000", currency_code: "EUR" }),
        makeFunding({ id: 2, kind: "scholarship", amount_minor: "200000", currency_code: "EUR" }),
      ];

      // All items are EUR while baseCurrency is USD -> cleanly uses EUR with 0 other-currency exclusions
      const res = computeEducationFundingBreakdown(items, "USD");
      expect(res.hasData).toBe(true);
      expect(res.currency).toBe("EUR");
      expect(res.otherCurrencyCount).toBe(0);
      expect(res.totalMinor).toBe(300000n);
      expect(res.segments[0]!.kind).toBe("scholarship");
      expect(res.segments[0]!.shareBps).toBe(6667n);
      expect(res.segments[1]!.kind).toBe("grant");
      expect(res.segments[1]!.shareBps).toBe(3333n);

      expect(filterEducationFundingBySource(items, "grant").map((f) => f.id)).toEqual([1]);
      expect(filterEducationFundingBySource(items, "all")).toHaveLength(2);
    });
  });

  describe("EducationScreen integration, interactive filter, masking, and lockEpoch reset", () => {
    function buildOverview(): EducationOverviewDto {
      return {
        person_id: null,
        profiles: [],
        courses: [],
        funding: [
          makeFunding({
            id: 1,
            person_id: 1,
            person_name: "qa-verify-student-a",
            kind: "scholarship",
            title: "Merit Award",
            amount_minor: "600000",
            currency_code: "USD",
          }),
          makeFunding({
            id: 2,
            person_id: 1,
            person_name: "qa-verify-student-a",
            kind: "withdrawal_529",
            title: "Fall 529 Draw",
            amount_minor: "300000",
            currency_code: "USD",
          }),
          makeFunding({
            id: 3,
            person_id: 2,
            person_name: "qa-verify-student-b",
            kind: "out_of_pocket",
            title: "Books Cash",
            amount_minor: "100000",
            currency_code: "USD",
          }),
          makeFunding({
            id: 4,
            person_id: 1,
            person_name: "qa-verify-student-a",
            kind: "tuition",
            title: "Fall Tuition Bill",
            amount_minor: "900000",
            currency_code: "USD",
          }),
        ],
        per_person: [],
        total_courses_completed: 0,
        total_courses_in_progress: 0,
        total_courses_planned: 0,
        total_courses_dropped: 0,
        total_completed_credits_bps: 0,
        total_funding_by_currency: [],
      };
    }

    it("renders inside EducationScreen in both Boxes and Spreadsheet modes, filters funding entries, and resets synchronously on lockEpoch", async () => {
      const user = userEvent.setup();
      const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
      const overview = buildOverview();
      const onDataUpdated = vi.fn().mockResolvedValue(undefined);
      const onLockedError = vi.fn();
      const onSelectRow = vi.fn();

      const { rerender } = render(
        <I18nProvider>
          <ContextMenuProvider>
            <EducationScreen
              client={backend.client}
              view={EMPTY_VIEW}
              people={PEOPLE}
              educationOverview={overview}
              viewMode="boxes"
              maskAmounts={false}
              today="2026-11-28"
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

      // Visible on Accounts tab in Boxes mode with exact totals ($6,000 + $3,000 + $1,000 = $10,000)
      const bar = screen.getByTestId("edu-funding-breakdown-bar");
      expect(within(bar).getByTestId("edu-funding-breakdown-total")).toHaveTextContent("$10,000.00");
      expect(within(bar).getByTestId("edu-funding-breakdown-amount-scholarship")).toHaveTextContent(
        "$6,000.00",
      );
      expect(within(bar).getByTestId("edu-funding-breakdown-pct-scholarship")).toHaveTextContent(
        "60.0%",
      );
      expect(
        within(bar).getByTestId("edu-funding-breakdown-pct-withdrawal_529"),
      ).toHaveTextContent("30.0%");
      expect(
        within(bar).getByTestId("edu-funding-breakdown-pct-out_of_pocket"),
      ).toHaveTextContent("10.0%");

      // Switch to School tab and click Scholarship pill -> filters funding rows to Scholarship only
      await user.click(screen.getByTestId("edu-tab-school"));
      await user.click(screen.getByTestId("edu-funding-breakdown-pill-scholarship"));
      expect(screen.getByTestId("edu-funding-breakdown-bar")).toHaveAttribute(
        "data-active-kind",
        "scholarship",
      );
      expect(screen.getByTestId("edu-funding-row-1")).toBeInTheDocument();
      expect(screen.queryByTestId("edu-funding-row-2")).not.toBeInTheDocument();
      expect(screen.queryByTestId("edu-funding-row-3")).not.toBeInTheDocument();

      // Switch to Spreadsheet mode + increment lockEpoch -> bar remains visible and filter resets synchronously
      rerender(
        <I18nProvider>
          <ContextMenuProvider>
            <EducationScreen
              client={backend.client}
              view={EMPTY_VIEW}
              people={PEOPLE}
              educationOverview={overview}
              viewMode="spreadsheet"
              maskAmounts={false}
              today="2026-11-28"
              lockEpoch={2}
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={onDataUpdated}
              onLockedError={onLockedError}
              onSelectRow={onSelectRow}
            />
          </ContextMenuProvider>
        </I18nProvider>,
      );

      expect(screen.getByTestId("edu-funding-breakdown-bar")).toHaveAttribute(
        "data-active-kind",
        "all",
      );
      expect(screen.getByTestId("edu-funding-row-1")).toBeInTheDocument();
      expect(screen.getByTestId("edu-funding-row-2")).toBeInTheDocument();
      expect(screen.getByTestId("edu-funding-row-3")).toBeInTheDocument();
    });

    it("masks Education account totals, signup rewards, and mixed-currency funding while leaving labels and counts visible", async () => {
      const user = userEvent.setup();
      const account = makeQaRow({ kind: "education", name: "qa-verify-education", balance_minor: "100" });
      const { client } = createMockBackend({ unlocked: true, accounts: [account] });
      const bonus = await client.createSignupBonus({
        account_id: account.id, title: "qa-verify-reward", started_on: "2026-11-01",
        reward_kind: "cash", reward_cash_minor: "500", reward_currency: "USD", requirements: [],
      });
      for (const currency_code of ["USD", "EUR"]) {
        await client.createEducationFunding({
          person_id: 1, title: `qa-verify-${currency_code}`, kind: "scholarship",
          recorded_on: "2026-08-20", amount_minor: "12345", currency_code,
        });
      }
      const view = await client.listRetirementAndEducation();
      const overview = await client.getEducationOverview();
      render(
        <I18nProvider><ContextMenuProvider>
          <EducationScreen client={client} view={view} people={PEOPLE} educationOverview={overview}
            signupBonuses={[bonus]} maskAmounts={true} lockEpoch={1} reportingCurrency="USD"
            reportingScale={2} onDataUpdated={vi.fn()} onLockedError={vi.fn()} onSelectRow={vi.fn()} />
        </ContextMenuProvider></I18nProvider>,
      );
      const footer = within(screen.getByTestId("ledger-footer"));
      for (const total of ["visible", "household"]) {
        expect(footer.getByTestId(`footer-${total}-total`).querySelector(".metric-value")).toHaveClass("amount-masked");
      }
      expect(screen.getByTestId(`sub-bonus-reward-${bonus.id}`)).toHaveClass("amount-masked");
      await user.click(screen.getByTestId("edu-tab-school"));
      for (const metric of ["scholarships", "529", "out-of-pocket"]) {
        const value = screen.getByTestId(`edu-metric-${metric}`);
        expect(value).toHaveClass("amount-masked");
        expect(value).toHaveTextContent("••••");
        expect(value.previousElementSibling?.closest(".amount-masked")).toBeNull();
      }
      for (const metric of ["completed", "in-progress", "planned"]) {
        expect(screen.getByTestId(`edu-metric-${metric}`).closest(".amount-masked")).toBeNull();
      }
      for (const item of overview.funding) {
        const row = screen.getByTestId(`edu-funding-row-${item.id}`);
        const maskedAmount = row.querySelector(".amount-masked");
        expect(maskedAmount).not.toBeNull();
        expect(maskedAmount).toHaveTextContent("••••");
        expect(within(row).getByText(item.title).closest(".amount-masked")).toBeNull();
        expect(within(row).getByText(/2026/).closest(".amount-masked")).toBeNull();
      }
    });

    it("100% redacts all funding amounts and shares from the DOM when maskAmounts is true", () => {
      const overview = buildOverview();

      render(
        <I18nProvider>
          <EducationFundingBreakdownBar
            items={overview.funding}
            reportingCurrency="USD"
            reportingScale={2}
            maskAmounts={true}
            lockEpoch={1}
          />
        </I18nProvider>,
      );

      const bar = screen.getByTestId("edu-funding-breakdown-bar");
      expect(bar).toHaveAttribute("data-masked", "true");
      expect(within(bar).getByTestId("edu-funding-breakdown-seg-masked")).toBeInTheDocument();
      expect(
        within(bar).queryByTestId("edu-funding-breakdown-seg-scholarship"),
      ).not.toBeInTheDocument();
      expect(within(bar).queryByTestId("edu-funding-breakdown-total")).not.toBeInTheDocument();

      const amountEl = within(bar).getByTestId("edu-funding-breakdown-amount-scholarship");
      expect(amountEl).toHaveClass("amount-masked");
      expect(amountEl).toHaveTextContent("••••");

      const pctEl = within(bar).getByTestId("edu-funding-breakdown-pct-scholarship");
      expect(pctEl).toHaveClass("amount-masked");
      expect(pctEl).toHaveTextContent("••••");

      // Assert zero raw dollar amounts or exact percentages leak anywhere in HTML/attributes
      const html = bar.outerHTML;
      expect(html).not.toContain("6,000");
      expect(html).not.toContain("3,000");
      expect(html).not.toContain("1,000");
      expect(html).not.toContain("10,000");
      expect(html).not.toContain("60.0%");
      expect(html).not.toContain("30.0%");
      expect(html).not.toContain("10.0%");
      expect(html).not.toContain("data-share-bps");
    });
  });
});
