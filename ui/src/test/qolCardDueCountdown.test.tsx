// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import {
  classifyDueCountdownTone,
  daysUntilMonthlyDueDay,
} from "@/i18n/format";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("daysUntilMonthlyDueDay pure UTC civil-date math", () => {
  it("computes same-day, tomorrow, and within-month countdowns accurately", () => {
    expect(daysUntilMonthlyDueDay(26, "2026-11-26")).toBe(0);
    expect(daysUntilMonthlyDueDay(27, "2026-11-26")).toBe(1);
    expect(daysUntilMonthlyDueDay(30, "2026-11-26")).toBe(4);
  });

  it("clamps month-end due days in non-leap and leap February", () => {
    expect(daysUntilMonthlyDueDay(31, "2026-02-25")).toBe(3);
    expect(daysUntilMonthlyDueDay(31, "2026-02-28")).toBe(0);
    expect(daysUntilMonthlyDueDay(31, "2028-02-25")).toBe(4);
    expect(daysUntilMonthlyDueDay(31, "2028-02-29")).toBe(0);
  });

  it("handles December to January year rollover", () => {
    expect(daysUntilMonthlyDueDay(5, "2026-12-28")).toBe(8);
    expect(daysUntilMonthlyDueDay(1, "2026-12-31")).toBe(1);
  });

  it("returns null for invalid due days or invalid civil dates", () => {
    expect(daysUntilMonthlyDueDay(0, "2026-11-26")).toBeNull();
    expect(daysUntilMonthlyDueDay(32, "2026-11-26")).toBeNull();
    expect(daysUntilMonthlyDueDay(-3, "2026-11-26")).toBeNull();
    expect(daysUntilMonthlyDueDay(15.5, "2026-11-26")).toBeNull();
    expect(daysUntilMonthlyDueDay(Number.NaN, "2026-11-26")).toBeNull();
    expect(daysUntilMonthlyDueDay(null, "2026-11-26")).toBeNull();
    expect(daysUntilMonthlyDueDay(undefined, "2026-11-26")).toBeNull();
    expect(daysUntilMonthlyDueDay(15, "")).toBeNull();
    expect(daysUntilMonthlyDueDay(15, "2026-02-30")).toBeNull();
    expect(daysUntilMonthlyDueDay(15, "not-a-date")).toBeNull();
  });

  it("classifies countdown tones into urgent (0 or fewer), soon (1..=5), and normal (>5)", () => {
    expect(classifyDueCountdownTone(0)).toBe("urgent");
    expect(classifyDueCountdownTone(-3)).toBe("urgent");
    expect(classifyDueCountdownTone(1)).toBe("soon");
    expect(classifyDueCountdownTone(5)).toBe("soon");
    expect(classifyDueCountdownTone(6)).toBe("normal");
    expect(classifyDueCountdownTone(25)).toBe("normal");
  });
});

describe("Credit card due-day countdown pills in Boxes and Spreadsheet views", () => {
  function setupBackend() {
    return createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-due-today",
          kind: "credit_card",
          bucket: "liability",
          due_day: 26,
          balance_minor: "50000",
          converted_balance_minor: "50000",
          credit_limit_minor: "1000000",
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-due-tomorrow",
          kind: "credit_card",
          bucket: "liability",
          due_day: 27,
          balance_minor: "40000",
          converted_balance_minor: "40000",
          credit_limit_minor: "1000000",
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-due-soon",
          kind: "credit_card",
          bucket: "liability",
          due_day: 30,
          balance_minor: "30000",
          converted_balance_minor: "30000",
          credit_limit_minor: "1000000",
        }),
        makeQaRow({
          id: 4,
          name: "qa-verify-due-normal",
          kind: "credit_card",
          bucket: "liability",
          due_day: 15,
          balance_minor: "20000",
          converted_balance_minor: "20000",
          credit_limit_minor: "1000000",
        }),
        makeQaRow({
          id: 5,
          name: "qa-verify-no-due-day",
          kind: "credit_card",
          bucket: "liability",
          due_day: null,
          balance_minor: "10000",
          converted_balance_minor: "10000",
          credit_limit_minor: "1000000",
        }),
        makeQaRow({
          id: 6,
          name: "qa-verify-closed-card",
          kind: "credit_card",
          bucket: "liability",
          due_day: 26,
          closed_on: "2026-10-01",
          balance_minor: "0",
          converted_balance_minor: "0",
          credit_limit_minor: "500000",
        }),
      ],
    });
  }

  it("renders countdown pills on open cards with due days and omits them on closed or no-due-day cards", async () => {
    const user = userEvent.setup();
    const backend = setupBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Credit cards/i }));
    await screen.findByTestId("credit-cards-screen");

    // Show All cards so closed card (id 6) is rendered alongside open cards.
    await user.click(screen.getByTestId("cards-status-filter-all"));

    // Boxes view assertions
    const pill1 = screen.getByTestId("card-due-countdown-1");
    expect(pill1).toHaveTextContent("Due today");
    expect(pill1).toHaveClass("due-countdown-pill", "due-countdown-pill--urgent");
    expect(pill1).toHaveAttribute("data-due-tone", "urgent");

    const pill2 = screen.getByTestId("card-due-countdown-2");
    expect(pill2).toHaveTextContent("Due tomorrow");
    expect(pill2).toHaveClass("due-countdown-pill", "due-countdown-pill--soon");
    expect(pill2).toHaveAttribute("data-due-tone", "soon");

    const pill3 = screen.getByTestId("card-due-countdown-3");
    expect(pill3).toHaveTextContent("Due in 4d");
    expect(pill3).toHaveClass("due-countdown-pill", "due-countdown-pill--soon");
    expect(pill3).toHaveAttribute("data-due-tone", "soon");

    // 2026-11-26 -> 2026-12-15 = 19 days
    const pill4 = screen.getByTestId("card-due-countdown-4");
    expect(pill4).toHaveTextContent("Due in 19d");
    expect(pill4).toHaveClass("due-countdown-pill", "due-countdown-pill--normal");
    expect(pill4).toHaveAttribute("data-due-tone", "normal");

    // Card with no due_day and closed card must NOT render countdown pills.
    expect(screen.queryByTestId("card-due-countdown-5")).not.toBeInTheDocument();
    expect(screen.queryByTestId("card-due-countdown-6")).not.toBeInTheDocument();

    // Switch to Spreadsheet view
    await user.click(screen.getByTestId("credit-cards-view-mode-spreadsheet"));
    await screen.findByTestId("credit-cards-spreadsheet");

    const sheetPill1 = screen.getByTestId("sheet-card-due-countdown-1");
    expect(sheetPill1).toHaveTextContent("Due today");
    expect(sheetPill1).toHaveClass(
      "due-countdown-pill",
      "due-countdown-pill--urgent",
      "due-countdown-pill--compact",
    );

    const sheetPill2 = screen.getByTestId("sheet-card-due-countdown-2");
    expect(sheetPill2).toHaveTextContent("Due tomorrow");
    expect(sheetPill2).toHaveClass(
      "due-countdown-pill",
      "due-countdown-pill--soon",
      "due-countdown-pill--compact",
    );

    const sheetPill3 = screen.getByTestId("sheet-card-due-countdown-3");
    expect(sheetPill3).toHaveTextContent("Due in 4d");
    expect(sheetPill3).toHaveClass(
      "due-countdown-pill",
      "due-countdown-pill--soon",
      "due-countdown-pill--compact",
    );

    const sheetPill4 = screen.getByTestId("sheet-card-due-countdown-4");
    expect(sheetPill4).toHaveTextContent("Due in 19d");
    expect(sheetPill4).toHaveClass(
      "due-countdown-pill",
      "due-countdown-pill--normal",
      "due-countdown-pill--compact",
    );

    expect(screen.queryByTestId("sheet-card-due-countdown-5")).not.toBeInTheDocument();
    expect(screen.queryByTestId("sheet-card-due-countdown-6")).not.toBeInTheDocument();
  });
});
