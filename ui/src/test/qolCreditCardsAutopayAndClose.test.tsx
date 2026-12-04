// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import {
  classifyAutopayBadge,
  classifyStatementCloseCountdown,
  daysUntilStatementClose,
  type AutopayClassifiableCard,
} from "@/components/CardAutopayAndCloseBadges";
import { createMockBackend, makeQaRow } from "./mockTransport";

function makeCard(
  accountOverrides: Partial<AutopayClassifiableCard["account"]> = {},
  cardOverrides: Partial<Omit<AutopayClassifiableCard, "account">> = {},
): AutopayClassifiableCard {
  return {
    autopay_kind: null,
    autopay_day: null,
    ...cardOverrides,
    account: {
      closed_on: null,
      balance_minor: "0",
      due_day: null,
      ...accountOverrides,
    },
  };
}

describe("daysUntilStatementClose & classifyStatementCloseCountdown (strict UTC civil-date math)", () => {
  it("handles same-day close (closeDay === todayDay -> 0) and within-month countdowns", () => {
    expect(daysUntilStatementClose(26, "2026-11-26")).toBe(0);
    expect(daysUntilStatementClose(27, "2026-11-26")).toBe(1);
    expect(daysUntilStatementClose(30, "2026-11-26")).toBe(4);
  });

  it("clamps day 31 in 30-day months and non-leap/leap February cleanly", () => {
    // 30-day month (April): day 31 clamps to April 30
    expect(daysUntilStatementClose(31, "2026-04-28")).toBe(2);
    expect(daysUntilStatementClose(31, "2026-04-30")).toBe(0);
    // 30-day month rollover: May 31 after April 30? Wait: from Mar 31 -> Apr 30 is 30 days;
    // from Apr 1 -> Apr 30 is 29 days.
    expect(daysUntilStatementClose(31, "2026-04-01")).toBe(29);
    // Non-leap February 2026: day 31 clamps to Feb 28
    expect(daysUntilStatementClose(31, "2026-02-25")).toBe(3);
    expect(daysUntilStatementClose(31, "2026-02-28")).toBe(0);
    expect(daysUntilStatementClose(29, "2026-02-27")).toBe(1);
    // Leap February 2028: day 31 clamps to Feb 29
    expect(daysUntilStatementClose(31, "2028-02-25")).toBe(4);
    expect(daysUntilStatementClose(31, "2028-02-29")).toBe(0);
    expect(daysUntilStatementClose(29, "2028-02-28")).toBe(1);
    // From Jan 31 with closeDay 30 -> rolls to Feb 28 (non-leap) or Feb 29 (leap)
    expect(daysUntilStatementClose(30, "2026-01-31")).toBe(28);
    expect(daysUntilStatementClose(30, "2028-01-31")).toBe(29);
  });

  it("handles month boundaries and Dec -> Jan year rollover", () => {
    expect(daysUntilStatementClose(5, "2026-11-26")).toBe(9);
    expect(daysUntilStatementClose(5, "2026-12-28")).toBe(8);
    expect(daysUntilStatementClose(1, "2026-12-31")).toBe(1);
  });

  it("returns null for invalid closeDay or invalid civil dates", () => {
    expect(daysUntilStatementClose(0, "2026-11-26")).toBeNull();
    expect(daysUntilStatementClose(32, "2026-11-26")).toBeNull();
    expect(daysUntilStatementClose(-1, "2026-11-26")).toBeNull();
    expect(daysUntilStatementClose(15.5, "2026-11-26")).toBeNull();
    expect(daysUntilStatementClose(null, "2026-11-26")).toBeNull();
    expect(daysUntilStatementClose(undefined, "2026-11-26")).toBeNull();
    expect(daysUntilStatementClose(15, "")).toBeNull();
    expect(daysUntilStatementClose(15, "2026-02-29")).toBeNull();
    expect(daysUntilStatementClose(15, "not-a-date")).toBeNull();
  });

  it("classifies statement close countdown into today (0), soon (1..=7), and later (>7)", () => {
    expect(classifyStatementCloseCountdown(26, "2026-11-26")).toEqual({
      status: "today",
      tone: "soon",
      daysUntilClose: 0,
    });
    expect(classifyStatementCloseCountdown(30, "2026-11-26")).toEqual({
      status: "soon",
      tone: "info",
      daysUntilClose: 4,
    });
    expect(classifyStatementCloseCountdown(3, "2026-11-26")).toEqual({
      status: "soon",
      tone: "info",
      daysUntilClose: 7,
    });
    expect(classifyStatementCloseCountdown(4, "2026-11-26")).toEqual({
      status: "later",
      tone: "normal",
      daysUntilClose: 8,
    });
  });
});

describe("classifyAutopayBadge pure classification", () => {
  it("classifies statement, minimum, and fixed autopay as positive Autopay badge", () => {
    expect(
      classifyAutopayBadge(
        makeCard({ balance_minor: "50000" }, { autopay_kind: "statement", autopay_day: 15 }),
        "2026-11-26",
      ),
    ).toEqual({
      status: "autopay",
      tone: "positive",
      autopayKind: "statement",
      autopayDay: 15,
      hasNonZeroBalance: true,
      elevatedRisk: false,
    });

    expect(
      classifyAutopayBadge(
        makeCard({}, { autopay_kind: "minimum", autopay_day: null }),
        "2026-11-26",
      )?.status,
    ).toBe("autopay");

    expect(
      classifyAutopayBadge(
        makeCard({}, { autopay_kind: "fixed", autopay_day: 20 }),
        "2026-11-26",
      )?.tone,
    ).toBe("positive");
  });

  it("classifies explicit none as warning Manual pay badge with elevatedRisk on balance or upcoming due day", () => {
    expect(
      classifyAutopayBadge(
        makeCard({ balance_minor: "42000", due_day: 15 }, { autopay_kind: "none" }),
        "2026-11-26",
      ),
    ).toEqual({
      status: "manual",
      tone: "warning",
      autopayKind: "none",
      autopayDay: null,
      hasNonZeroBalance: true,
      elevatedRisk: true,
    });

    // Zero balance and distant due day -> still manual warning, but not elevatedRisk
    expect(
      classifyAutopayBadge(
        makeCard({ balance_minor: "0", due_day: 15 }, { autopay_kind: "none" }),
        "2026-11-26",
      ),
    ).toEqual({
      status: "manual",
      tone: "warning",
      autopayKind: "none",
      autopayDay: null,
      hasNonZeroBalance: false,
      elevatedRisk: false,
    });

    // Zero balance but due within 7 days -> elevatedRisk
    expect(
      classifyAutopayBadge(
        makeCard({ balance_minor: "0", due_day: 30 }, { autopay_kind: "none" }),
        "2026-11-26",
      )?.elevatedRisk,
    ).toBe(true);
  });

  it("omits badge (returns null) when autopay_kind is unknown/unset or card is closed", () => {
    expect(classifyAutopayBadge(makeCard({}, { autopay_kind: null }))).toBeNull();
    expect(classifyAutopayBadge(makeCard({}, { autopay_kind: "" }))).toBeNull();
    expect(
      classifyAutopayBadge(
        makeCard({ closed_on: "2026-10-01", balance_minor: "0" }, { autopay_kind: "none" }),
        "2026-11-26",
      ),
    ).toBeNull();
    expect(
      classifyAutopayBadge(
        makeCard({ closed_on: "2026-10-01" }, { autopay_kind: "statement", autopay_day: 10 }),
      ),
    ).toBeNull();
  });
});

describe("Credit Cards Autopay badges & Statement-Close countdown pills (Boxes + Spreadsheet)", () => {
  async function setupBackend() {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-autopay-close-today",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "50000",
          converted_balance_minor: "50000",
          credit_limit_minor: "1000000",
          due_day: 20,
          statement_close_day: 26, // Closes today (0d)
          closed_on: null,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-manual-close-soon",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "125000",
          converted_balance_minor: "125000",
          credit_limit_minor: "800000",
          due_day: 28,
          statement_close_day: 30, // Closes in 4d
          closed_on: null,
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-unset-close-later",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "10000",
          converted_balance_minor: "10000",
          credit_limit_minor: "500000",
          due_day: 10,
          statement_close_day: 15, // 19d away -> Closes day 15
          closed_on: null,
        }),
        makeQaRow({
          id: 4,
          name: "qa-verify-closed-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "0",
          converted_balance_minor: "0",
          credit_limit_minor: "500000",
          due_day: 26,
          statement_close_day: 26,
          closed_on: "2026-10-01",
        }),
      ],
    });

    await backend.client.setCardExtras({
      account_id: 1,
      signup_bonus_status: "not_applicable",
      autopay_kind: "statement",
      autopay_day: 18,
    });
    await backend.client.setCardExtras({
      account_id: 2,
      signup_bonus_status: "not_applicable",
      autopay_kind: "none",
    });
    await backend.client.setCardExtras({
      account_id: 4,
      signup_bonus_status: "not_applicable",
      autopay_kind: "none",
    });

    return backend;
  }

  it("renders Autopay/Manual-pay badges and Statement-Close pills in BOTH Boxes and Spreadsheet views and omits them on closed cards", async () => {
    const user = userEvent.setup();
    const backend = await setupBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Credit cards/i }));
    await screen.findByTestId("credit-cards-screen");

    // Show All cards so closed card (id 4) is also mounted and verified.
    await user.click(screen.getByTestId("cards-status-filter-all"));

    // --- Boxes view assertions ---
    const ap1 = screen.getByTestId("card-autopay-badge-1");
    expect(ap1).toHaveTextContent("Autopay");
    expect(ap1).toHaveClass("card-autopay-badge", "card-autopay-badge--positive");
    expect(ap1).toHaveAttribute("data-autopay-status", "autopay");
    expect(ap1).toHaveAttribute("data-autopay-tone", "positive");

    const ap2 = screen.getByTestId("card-autopay-badge-2");
    expect(ap2).toHaveTextContent("Manual pay");
    expect(ap2).toHaveClass("card-autopay-badge", "card-autopay-badge--warning");
    expect(ap2).toHaveAttribute("data-autopay-status", "manual");
    expect(ap2).toHaveAttribute("data-autopay-tone", "warning");
    expect(ap2).toHaveAttribute("data-autopay-elevated", "true");

    // Unset autopay (id 3) and closed card (id 4) omit Autopay badge.
    expect(screen.queryByTestId("card-autopay-badge-3")).not.toBeInTheDocument();
    expect(screen.queryByTestId("card-autopay-badge-4")).not.toBeInTheDocument();

    // Statement-close pills in Boxes view
    const close1 = screen.getByTestId("card-close-pill-1");
    expect(close1).toHaveTextContent("Closes today");
    expect(close1).toHaveClass("card-close-countdown-pill", "card-close-countdown-pill--soon");
    expect(close1).toHaveAttribute("data-close-status", "today");

    const close2 = screen.getByTestId("card-close-pill-2");
    expect(close2).toHaveTextContent("Closes in 4d");
    expect(close2).toHaveClass("card-close-countdown-pill", "card-close-countdown-pill--info");
    expect(close2).toHaveAttribute("data-close-status", "soon");

    const close3 = screen.getByTestId("card-close-pill-3");
    expect(close3).toHaveTextContent("Closes day 15");
    expect(close3).toHaveClass("card-close-countdown-pill", "card-close-countdown-pill--normal");
    expect(close3).toHaveAttribute("data-close-status", "later");

    // Closed card (id 4) omits statement-close pill.
    expect(screen.queryByTestId("card-close-pill-4")).not.toBeInTheDocument();

    // --- Spreadsheet view assertions ---
    await user.click(screen.getByTestId("credit-cards-view-mode-spreadsheet"));
    const sheet = await screen.findByTestId("credit-cards-spreadsheet");

    const sheetAp1 = screen.getByTestId("sheet-card-autopay-badge-1");
    expect(sheetAp1).toHaveTextContent("Autopay");
    expect(sheetAp1).toHaveClass(
      "card-autopay-badge",
      "card-autopay-badge--positive",
      "card-autopay-badge--compact",
    );

    const sheetAp2 = screen.getByTestId("sheet-card-autopay-badge-2");
    expect(sheetAp2).toHaveTextContent("Manual pay");
    expect(sheetAp2).toHaveClass(
      "card-autopay-badge",
      "card-autopay-badge--warning",
      "card-autopay-badge--compact",
    );

    expect(screen.queryByTestId("sheet-card-autopay-badge-3")).not.toBeInTheDocument();
    expect(screen.queryByTestId("sheet-card-autopay-badge-4")).not.toBeInTheDocument();

    const sheetClose1 = screen.getByTestId("sheet-card-close-pill-1");
    expect(sheetClose1).toHaveTextContent("Closes today");
    expect(sheetClose1).toHaveClass(
      "card-close-countdown-pill",
      "card-close-countdown-pill--soon",
      "card-close-countdown-pill--compact",
    );

    const sheetClose2 = screen.getByTestId("sheet-card-close-pill-2");
    expect(sheetClose2).toHaveTextContent("Closes in 4d");
    expect(sheetClose2).toHaveClass(
      "card-close-countdown-pill",
      "card-close-countdown-pill--info",
      "card-close-countdown-pill--compact",
    );

    const sheetClose3 = screen.getByTestId("sheet-card-close-pill-3");
    expect(sheetClose3).toHaveTextContent("Closes day 15");
    expect(sheetClose3).toHaveClass(
      "card-close-countdown-pill",
      "card-close-countdown-pill--normal",
      "card-close-countdown-pill--compact",
    );

    expect(screen.queryByTestId("sheet-card-close-pill-4")).not.toBeInTheDocument();

    // Verify the column count and single-line .spreadsheet-action-group invariant.
    // 16 columns plus Expiration and CVV, which are visible while Privacy Mode is off.
    expect(sheet.querySelectorAll("thead th")).toHaveLength(18);
    expect(sheet.querySelector("td .btn-row")).toBeNull();
  });
});
