// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { classifyPromoCountdown } from "@/components/BankPromoCountdownBadge";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("classifyPromoCountdown pure UTC civil-date math", () => {
  it("classifies expired (<0), urgent (0), tomorrow (1), soon (<=30), and active (>30) cleanly", () => {
    expect(classifyPromoCountdown("2026-11-20", "2026-11-26")).toEqual({
      status: "expired",
      daysRemaining: -6,
    });
    expect(classifyPromoCountdown("2026-11-25", "2026-11-26")).toEqual({
      status: "expired",
      daysRemaining: -1,
    });
    expect(classifyPromoCountdown("2026-11-26", "2026-11-26")).toEqual({
      status: "urgent",
      daysRemaining: 0,
    });
    expect(classifyPromoCountdown("2026-11-27", "2026-11-26")).toEqual({
      status: "soon",
      daysRemaining: 1,
    });
    expect(classifyPromoCountdown("2026-12-26", "2026-11-26")).toEqual({
      status: "soon",
      daysRemaining: 30,
    });
    expect(classifyPromoCountdown("2026-12-27", "2026-11-26")).toEqual({
      status: "active",
      daysRemaining: 31,
    });
  });

  it("handles leap years and year boundaries accurately in UTC", () => {
    expect(classifyPromoCountdown("2028-03-01", "2028-02-28")).toEqual({
      status: "soon",
      daysRemaining: 2,
    });
    expect(classifyPromoCountdown("2027-01-05", "2026-12-30")).toEqual({
      status: "soon",
      daysRemaining: 6,
    });
  });

  it("returns null for null, empty, or invalid civil dates", () => {
    expect(classifyPromoCountdown(null, "2026-11-26")).toBeNull();
    expect(classifyPromoCountdown(undefined, "2026-11-26")).toBeNull();
    expect(classifyPromoCountdown("", "2026-11-26")).toBeNull();
    expect(classifyPromoCountdown("2026-02-30", "2026-11-26")).toBeNull();
    expect(classifyPromoCountdown("not-a-date", "2026-11-26")).toBeNull();
    expect(classifyPromoCountdown("2026-12-01", "")).toBeNull();
    expect(classifyPromoCountdown("2026-12-01", "bad-today")).toBeNull();
  });
});

describe("Bank account promo APY & expiration countdown badges in Boxes and Spreadsheet views", () => {
  async function setupBackend() {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-promo-expired",
          kind: "savings",
          bucket: "cash",
          balance_minor: "1500000",
          converted_balance_minor: "1500000",
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-promo-today",
          kind: "savings",
          bucket: "cash",
          balance_minor: "1200000",
          converted_balance_minor: "1200000",
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-promo-tomorrow",
          kind: "savings",
          bucket: "cash",
          balance_minor: "900000",
          converted_balance_minor: "900000",
        }),
        makeQaRow({
          id: 4,
          name: "qa-verify-promo-soon",
          kind: "savings",
          bucket: "cash",
          balance_minor: "2500000",
          converted_balance_minor: "2500000",
        }),
        makeQaRow({
          id: 5,
          name: "qa-verify-promo-active-no-apy",
          kind: "checking",
          bucket: "cash",
          balance_minor: "500000",
          converted_balance_minor: "500000",
        }),
        makeQaRow({
          id: 6,
          name: "qa-verify-no-promo",
          kind: "checking",
          bucket: "cash",
          balance_minor: "300000",
          converted_balance_minor: "300000",
        }),
        makeQaRow({
          id: 7,
          name: "qa-verify-closed-promo",
          kind: "savings",
          bucket: "cash",
          closed_on: "2026-10-01",
          balance_minor: "0",
          converted_balance_minor: "0",
        }),
      ],
    });

    await backend.client.setCashAccountExtras({
      account_id: 1,
      apy_bps: 525,
      promo_text: "Teaser HYSA rate",
      promo_ends_on: "2026-11-20",
    });
    await backend.client.setCashAccountExtras({
      account_id: 2,
      apy_bps: 500,
      promo_ends_on: "2026-11-26",
    });
    await backend.client.setCashAccountExtras({
      account_id: 3,
      apy_bps: 480,
      promo_ends_on: "2026-11-27",
    });
    await backend.client.setCashAccountExtras({
      account_id: 4,
      apy_bps: 475,
      promo_text: "Introductory APY boost",
      promo_ends_on: "2026-12-10",
    });
    await backend.client.setCashAccountExtras({
      account_id: 5,
      apy_bps: null,
      promo_ends_on: "2027-01-15",
    });
    await backend.client.setCashAccountExtras({
      account_id: 6,
      apy_bps: 425,
      promo_ends_on: null,
    });
    await backend.client.setCashAccountExtras({
      account_id: 7,
      apy_bps: 510,
      promo_ends_on: "2026-12-05",
    });

    return backend;
  }

  it("renders promo countdown badges in Boxes and Spreadsheet views while skipping closed and non-promo accounts", async () => {
    const user = userEvent.setup();
    const backend = await setupBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Bank accounts/i }));
    await screen.findByTestId("bank-accounts-screen");

    // Show All accounts so closed account (id 7) is also mounted.
    await user.click(screen.getByTestId("cash-status-filter-all"));

    // Boxes view assertions
    const badge1 = screen.getByTestId("bank-promo-badge-1");
    expect(badge1).toHaveTextContent("5.25% promo · Expired");
    expect(badge1).toHaveClass("promo-countdown-pill", "badge--stale", "promo-countdown-pill--expired");
    expect(badge1).toHaveAttribute("data-promo-status", "expired");
    expect(badge1).toHaveAttribute("data-promo-days", "-6");

    const badge2 = screen.getByTestId("bank-promo-badge-2");
    expect(badge2).toHaveTextContent("5% promo · Ends today");
    expect(badge2).toHaveClass("promo-countdown-pill", "badge--stale", "promo-countdown-pill--urgent");
    expect(badge2).toHaveAttribute("data-promo-status", "urgent");

    const badge3 = screen.getByTestId("bank-promo-badge-3");
    expect(badge3).toHaveTextContent("4.8% promo · Ends tomorrow");
    expect(badge3).toHaveClass("promo-countdown-pill", "badge--aging", "promo-countdown-pill--soon");
    expect(badge3).toHaveAttribute("data-promo-status", "soon");

    // 2026-11-26 -> 2026-12-10 = 14d
    const badge4 = screen.getByTestId("bank-promo-badge-4");
    expect(badge4).toHaveTextContent("4.75% promo · Ends in 14d");
    expect(badge4).toHaveClass("promo-countdown-pill", "badge--aging", "promo-countdown-pill--soon");
    expect(badge4).toHaveAttribute("data-promo-status", "soon");
    expect(badge4).toHaveAttribute("data-promo-days", "14");

    // 2026-11-26 -> 2027-01-15 = 50d (> 30d active, no APY set -> full wording without rate prefix)
    const badge5 = screen.getByTestId("bank-promo-badge-5");
    expect(badge5).toHaveTextContent("Promo ends in 50d");
    expect(badge5).toHaveClass("promo-countdown-pill", "badge--fresh", "promo-countdown-pill--active");
    expect(badge5).toHaveAttribute("data-promo-status", "active");
    expect(badge5).toHaveAttribute("data-promo-days", "50");

    // Account without promo_ends_on and closed account MUST NOT render badges.
    expect(screen.queryByTestId("bank-promo-badge-6")).not.toBeInTheDocument();
    expect(screen.queryByTestId("bank-promo-badge-7")).not.toBeInTheDocument();

    // Switch to Spreadsheet view
    await user.click(screen.getByTestId("bank-accounts-view-mode-spreadsheet"));
    await screen.findByTestId("bank-accounts-spreadsheet");

    const sheetBadge1 = screen.getByTestId("sheet-bank-promo-badge-1");
    expect(sheetBadge1).toHaveTextContent("Expired");
    expect(sheetBadge1).toHaveClass(
      "promo-countdown-pill",
      "badge--stale",
      "promo-countdown-pill--expired",
      "promo-countdown-pill--compact",
    );

    const sheetBadge2 = screen.getByTestId("sheet-bank-promo-badge-2");
    expect(sheetBadge2).toHaveTextContent("Ends today");
    expect(sheetBadge2).toHaveClass(
      "promo-countdown-pill",
      "badge--stale",
      "promo-countdown-pill--urgent",
      "promo-countdown-pill--compact",
    );

    const sheetBadge3 = screen.getByTestId("sheet-bank-promo-badge-3");
    expect(sheetBadge3).toHaveTextContent("Ends tomorrow");
    expect(sheetBadge3).toHaveClass(
      "promo-countdown-pill",
      "badge--aging",
      "promo-countdown-pill--soon",
      "promo-countdown-pill--compact",
    );

    const sheetBadge4 = screen.getByTestId("sheet-bank-promo-badge-4");
    expect(sheetBadge4).toHaveTextContent("Ends in 14d");
    expect(sheetBadge4).toHaveClass(
      "promo-countdown-pill",
      "badge--aging",
      "promo-countdown-pill--soon",
      "promo-countdown-pill--compact",
    );

    const sheetBadge5 = screen.getByTestId("sheet-bank-promo-badge-5");
    expect(sheetBadge5).toHaveTextContent("Ends in 50d");
    expect(sheetBadge5).toHaveClass(
      "promo-countdown-pill",
      "badge--fresh",
      "promo-countdown-pill--active",
      "promo-countdown-pill--compact",
    );

    // Account without promo_ends_on and closed account MUST NOT render spreadsheet badges.
    expect(screen.queryByTestId("sheet-bank-promo-badge-6")).not.toBeInTheDocument();
    expect(screen.queryByTestId("sheet-bank-promo-badge-7")).not.toBeInTheDocument();

    // Verify inline balance cell remains intact and interactive on a promo row.
    expect(screen.getByTestId("bank-sheet-balance-4")).toBeInTheDocument();
  });
});
