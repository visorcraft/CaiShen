// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ToastProvider } from "@/components/ToastProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  LOYALTY_EXPIRY_SOON_DAYS,
  LOYALTY_EXPIRY_UPCOMING_DAYS,
  classifyLoyaltyExpiryCountdown,
  daysUntilLoyaltyExpiry,
} from "@/components/LoyaltyExpiryCountdownPill";
import { LoyaltyScreen } from "@/components/LoyaltyScreen";
import { LoyaltySpreadsheet } from "@/components/spreadsheet";
import type { CaiShenClient } from "@/ipc/client";
import type { LoyaltyProgramDto, PersonDto } from "@/ipc/types";

const dummyClient = {} as unknown as CaiShenClient;

const qaPerson: PersonDto = {
  id: 1,
  legal_name: "qa-verify-owner",
  preferred_name: "qa-verify-owner",
  kind: "adult",
  color: "#2563eb",
  relationship: "self",
  archived: false,
};

function makeProgram(overrides: Partial<LoyaltyProgramDto> = {}): LoyaltyProgramDto {
  return {
    id: 1,
    name: "qa-verify-program",
    kind: "airline",
    unit: "miles",
    balance: "50000",
    balance_as_of: "2026-04-15",
    last_checked: "2026-04-15",
    staleness: "fresh",
    expiration_policy: null,
    next_expiration_on: null,
    next_expiration_amount: null,
    login_id: null,
    login_username: null,
    login_url: null,
    notes: null,
    version: 1,
    owner_ids: [1],
    owners: [
      {
        person_id: 1,
        preferred_name: "qa-verify-owner",
        color: "#2563eb",
        position: 0,
        share_weight: 100,
      },
    ],
    is_joint: false,
    linked_accounts: [],
    ...overrides,
  };
}

describe("Loyalty points expiration countdown helpers (strict UTC)", () => {
  it("computes exact UTC civil day deltas including leap-year Feb 29", () => {
    expect(daysUntilLoyaltyExpiry("2026-04-10", "2026-04-15")).toBe(-5);
    expect(daysUntilLoyaltyExpiry("2026-04-15", "2026-04-15")).toBe(0);
    expect(daysUntilLoyaltyExpiry("2026-04-29", "2026-04-15")).toBe(14);
    expect(daysUntilLoyaltyExpiry("2028-03-01", "2028-02-28")).toBe(2);
    expect(daysUntilLoyaltyExpiry("2028-02-29", "2028-02-28")).toBe(1);
    expect(daysUntilLoyaltyExpiry("2028-02-29", "2028-02-29")).toBe(0);
    expect(daysUntilLoyaltyExpiry("2027-03-01", "2027-02-28")).toBe(1);
    expect(daysUntilLoyaltyExpiry("2026-11-02", "2026-10-31")).toBe(2);
    expect(daysUntilLoyaltyExpiry(null, "2026-04-15")).toBeNull();
    expect(daysUntilLoyaltyExpiry("", "2026-04-15")).toBeNull();
    expect(daysUntilLoyaltyExpiry("   ", "2026-04-15")).toBeNull();
    expect(daysUntilLoyaltyExpiry("2026-02-29", "2026-04-15")).toBeNull();
    expect(daysUntilLoyaltyExpiry("not-a-date", "2026-04-15")).toBeNull();
  });

  it("classifies no-expiry, expired, today, soon (<=30d), upcoming (31..90d), and distant (>90d)", () => {
    expect(LOYALTY_EXPIRY_SOON_DAYS).toBe(30);
    expect(LOYALTY_EXPIRY_UPCOMING_DAYS).toBe(90);

    expect(classifyLoyaltyExpiryCountdown(null, "2026-04-15")).toEqual({
      status: "no-expiry",
      tone: "neutral",
      daysUntilExpiry: null,
    });
    expect(classifyLoyaltyExpiryCountdown("   ", "2026-04-15")).toEqual({
      status: "no-expiry",
      tone: "neutral",
      daysUntilExpiry: null,
    });

    expect(classifyLoyaltyExpiryCountdown("2026-04-10", "2026-04-15")).toEqual({
      status: "expired",
      tone: "urgent",
      daysUntilExpiry: -5,
    });
    expect(classifyLoyaltyExpiryCountdown("2026-04-15", "2026-04-15")).toEqual({
      status: "today",
      tone: "warning",
      daysUntilExpiry: 0,
    });
    expect(classifyLoyaltyExpiryCountdown("2026-04-16", "2026-04-15")).toEqual({
      status: "soon",
      tone: "warning",
      daysUntilExpiry: 1,
    });
    expect(classifyLoyaltyExpiryCountdown("2026-05-15", "2026-04-15")).toEqual({
      status: "soon",
      tone: "warning",
      daysUntilExpiry: 30,
    });
    expect(classifyLoyaltyExpiryCountdown("2026-05-16", "2026-04-15")).toEqual({
      status: "upcoming",
      tone: "info",
      daysUntilExpiry: 31,
    });
    expect(classifyLoyaltyExpiryCountdown("2026-07-14", "2026-04-15")).toEqual({
      status: "upcoming",
      tone: "info",
      daysUntilExpiry: 90,
    });
    expect(classifyLoyaltyExpiryCountdown("2026-07-15", "2026-04-15")).toEqual({
      status: "distant",
      tone: "neutral",
      daysUntilExpiry: 91,
    });
    expect(classifyLoyaltyExpiryCountdown("invalid-date", "2026-04-15")).toBeNull();
  });
});

describe("LoyaltyExpiryCountdownPill in Boxes and Spreadsheet views", () => {
  const today = "2026-04-15";
  const programs: LoyaltyProgramDto[] = [
    makeProgram({
      id: 1,
      name: "qa-verify-expired-miles",
      balance: "10000",
      next_expiration_on: "2026-04-10",
    }),
    makeProgram({
      id: 2,
      name: "qa-verify-today-points",
      balance: "20000",
      next_expiration_on: "2026-04-15",
    }),
    makeProgram({
      id: 3,
      name: "qa-verify-soon-points",
      balance: "30000",
      next_expiration_on: "2026-04-29",
    }),
    makeProgram({
      id: 4,
      name: "qa-verify-upcoming-points",
      balance: "40000",
      next_expiration_on: "2026-06-14",
    }),
    makeProgram({
      id: 5,
      name: "qa-verify-distant-points",
      balance: "50000",
      next_expiration_on: "2026-10-12",
    }),
    makeProgram({
      id: 6,
      name: "qa-verify-no-expiry-points",
      balance: "60000",
      expiration_policy: "Never expires",
      next_expiration_on: null,
    }),
  ];

  it("renders all expiration countdown states in LoyaltyScreen Boxes view", () => {
    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <LoyaltyScreen
              client={dummyClient}
              programs={programs}
              activities={[]}
              people={[qaPerson]}
              accounts={[]}
              viewMode="boxes"
              today={today}
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    const p1 = screen.getByTestId("loy-expiry-pill-1");
    expect(p1).toHaveTextContent("Expired (5d ago)");
    expect(p1).toHaveAttribute("data-expiry-status", "expired");
    expect(p1).toHaveAttribute("data-expiry-tone", "urgent");

    const p2 = screen.getByTestId("loy-expiry-pill-2");
    expect(p2).toHaveTextContent("Expires today");
    expect(p2).toHaveAttribute("data-expiry-status", "today");
    expect(p2).toHaveAttribute("data-expiry-tone", "warning");

    const p3 = screen.getByTestId("loy-expiry-pill-3");
    expect(p3).toHaveTextContent("Expires in 14d");
    expect(p3).toHaveAttribute("data-expiry-status", "soon");
    expect(p3).toHaveAttribute("data-expiry-tone", "warning");

    const p4 = screen.getByTestId("loy-expiry-pill-4");
    expect(p4).toHaveTextContent("Expires in 60d");
    expect(p4).toHaveAttribute("data-expiry-status", "upcoming");
    expect(p4).toHaveAttribute("data-expiry-tone", "info");

    const p5 = screen.getByTestId("loy-expiry-pill-5");
    expect(p5).toHaveTextContent("Expires in 180d");
    expect(p5).toHaveAttribute("data-expiry-status", "distant");
    expect(p5).toHaveAttribute("data-expiry-tone", "neutral");

    const p6 = screen.getByTestId("loy-expiry-pill-6");
    expect(p6).toHaveTextContent("No expiry");
    expect(p6).toHaveAttribute("data-expiry-status", "no-expiry");
    expect(p6).toHaveAttribute("data-expiry-tone", "neutral");
  });

  it("renders compact expiration countdown pills in LoyaltySpreadsheet and preserves tfoot totals", () => {
    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <LoyaltySpreadsheet
              client={dummyClient}
              rows={programs}
              today={today}
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("loy-sheet-expiry-pill-1")).toHaveTextContent("Expired (5d ago)");
    expect(screen.getByTestId("loy-sheet-expiry-pill-1")).toHaveClass(
      "loy-expiry-countdown-pill--compact",
    );
    expect(screen.getByTestId("loy-sheet-expiry-pill-2")).toHaveTextContent("Expires today");
    expect(screen.getByTestId("loy-sheet-expiry-pill-3")).toHaveTextContent("Expires in 14d");
    expect(screen.getByTestId("loy-sheet-expiry-pill-4")).toHaveTextContent("Expires in 60d");
    expect(screen.getByTestId("loy-sheet-expiry-pill-5")).toHaveTextContent("Expires in 180d");
    expect(screen.getByTestId("loy-sheet-expiry-pill-6")).toHaveTextContent("No expiry");

    // Total points tfoot remains intact: 10000+20000+30000+40000+50000+60000 = 210,000
    expect(screen.getByTestId("loy-sheet-total-points")).toHaveTextContent("210,000");
  });

  it("renders natural Thai translations for expiration countdown pills", () => {
    render(
      <I18nProvider initialLocale="th">
        <ToastProvider>
          <ContextMenuProvider>
            <LoyaltySpreadsheet
              client={dummyClient}
              rows={[programs[0]!, programs[1]!, programs[2]!, programs[5]!]}
              today={today}
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("loy-sheet-expiry-pill-1")).toHaveTextContent(
      "หมดอายุแล้ว (5 วันที่แล้ว)",
    );
    expect(screen.getByTestId("loy-sheet-expiry-pill-2")).toHaveTextContent("หมดอายุวันนี้");
    expect(screen.getByTestId("loy-sheet-expiry-pill-3")).toHaveTextContent("หมดอายุใน 14 วัน");
    expect(screen.getByTestId("loy-sheet-expiry-pill-6")).toHaveTextContent("ไม่มีวันหมดอายุ");
  });
});
