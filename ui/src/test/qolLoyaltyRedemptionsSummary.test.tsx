// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  computeCentsPerPointHundredths,
  computeLoyaltyRedemptionsSummary,
  formatCentsPerPointValue,
  parseProceedsMinorFromNotes,
} from "@/components/LoyaltyKpiStrip";
import { LoyaltyScreen } from "@/components/LoyaltyScreen";
import type {
  LoyaltyActivityDto,
  LoyaltyProgramDto,
  PersonDto,
  ViewMode,
} from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

const PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "qa-verify-adult-1",
    preferred_name: "qa-verify-adult-1",
    kind: "adult",
    color: "#2b6cb0",
    archived: false,
  },
];

function makeProgram(
  overrides: Partial<LoyaltyProgramDto> & { id: number; name: string },
): LoyaltyProgramDto {
  return {
    kind: "card_program",
    unit: "points",
    balance: "50000",
    balance_as_of: "2026-11-26",
    last_checked: "2026-11-26",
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
        preferred_name: "qa-verify-adult-1",
        color: "#2b6cb0",
        position: 0,
        share_weight: 1,
      },
    ],
    is_joint: false,
    linked_accounts: [],
    ...overrides,
  };
}

function makeActivity(
  overrides: Partial<LoyaltyActivityDto> & { id: number; program_id: number },
): LoyaltyActivityDto {
  return {
    program_name: "qa-verify-program",
    activity_on: "2026-11-20",
    kind: "redeem",
    delta_points: "-25000",
    counterparty_program_id: null,
    counterparty_program_name: null,
    notes: null,
    ...overrides,
  };
}

describe("Loyalty redemptions & cpp pure exact-BigInt helpers", () => {
  it("parses single unambiguous dollar amounts from notes into exact BigInt minor units", () => {
    expect(parseProceedsMinorFromNotes("Flight redemption ($462.50)")).toBe(46250n);
    expect(parseProceedsMinorFromNotes("Cash out $1,250")).toBe(125000n);
    expect(parseProceedsMinorFromNotes("Huge cashout $9007199254740995.25")).toBe(
      900719925474099525n,
    );
    expect(parseProceedsMinorFromNotes("Award flight 747")).toBeNull();
    expect(parseProceedsMinorFromNotes("$500 fare + $50 tax")).toBeNull(); // ambiguous
    expect(parseProceedsMinorFromNotes("$0.00")).toBeNull();
    expect(parseProceedsMinorFromNotes(null)).toBeNull();
  });

  it("computes exact BigInt cpp above MAX_SAFE_INTEGER and handles zero-points division safely", () => {
    // 25,000 points -> $462.50 (46,250 cents) => 1.85 cpp
    expect(computeCentsPerPointHundredths(46250n, 25000n, 2)).toBe(185n);
    expect(formatCentsPerPointValue(185n, "en")).toBe("1.85");

    // Half-away-from-zero rounding: 100 cents / 3 points = 33.333... -> 3333n (33.33 cpp)
    expect(computeCentsPerPointHundredths(100n, 3n, 2)).toBe(3333n);
    // 200 cents / 3 points = 66.666... -> 6667n (66.67 cpp)
    expect(computeCentsPerPointHundredths(200n, 3n, 2)).toBe(6667n);

    // > Number.MAX_SAFE_INTEGER safety (2.00 cpp exact)
    const hugePoints = 9007199254740993n; // MAX_SAFE_INTEGER + 2
    const hugeProceeds = hugePoints * 2n;
    expect(computeCentsPerPointHundredths(hugeProceeds, hugePoints, 2)).toBe(200n);
    expect(formatCentsPerPointValue(200n, "en")).toBe("2.00");

    // Zero-points and non-positive safety
    expect(computeCentsPerPointHundredths(50000n, 0n, 2)).toBeNull();
    expect(computeCentsPerPointHundredths(50000n, -100n, 2)).toBeNull();
    expect(computeCentsPerPointHundredths(0n, 1000n, 2)).toBeNull();
  });

  it("aggregates total points redeemed, total proceeds, and weighted average cpp across redemptions only", () => {
    const activities: LoyaltyActivityDto[] = [
      makeActivity({
        id: 1,
        program_id: 1,
        kind: "earn",
        delta_points: "50000",
        notes: "Signup bonus $500",
      }),
      makeActivity({
        id: 2,
        program_id: 1,
        kind: "redeem",
        delta_points: "-25000",
        notes: "Flight redemption ($462.50)", // 1.85 cpp
      }),
      makeActivity({
        id: 3,
        program_id: 2,
        kind: "redeem",
        delta_points: "-50000",
        notes: "Hotel stay $1,000.00", // 2.00 cpp
      }),
      makeActivity({
        id: 4,
        program_id: 2,
        kind: "redeem",
        delta_points: "-10000",
        notes: "Gift card without dollar value", // unvalued redemption
      }),
      makeActivity({
        id: 5,
        program_id: 2,
        kind: "redeem",
        delta_points: "0", // zero points -> skipped safely
        notes: "$100.00",
      }),
    ];

    const summary = computeLoyaltyRedemptionsSummary(activities);
    expect(summary.redemptionCount).toBe(3);
    expect(summary.totalPointsRedeemed).toBe(85000n);
    expect(summary.valuedCount).toBe(2);
    expect(summary.totalProceedsMinor).toBe(146250n); // $1,462.50
    expect(summary.valuedPointsTotal).toBe(75000n);
    // Weighted avg cpp: 146,250 cents / 75,000 points = 1.95 cpp
    expect(summary.averageCppHundredths).toBe(195n);
    expect(summary.byActivityId.get(2)?.cppHundredths).toBe(185n);
    expect(summary.byActivityId.get(3)?.cppHundredths).toBe(200n);
    expect(summary.byActivityId.get(4)?.cppHundredths).toBeNull();
    expect(summary.byActivityId.has(1)).toBe(false);
    expect(summary.byActivityId.has(5)).toBe(false);
  });
});

describe("LoyaltyScreen redemptions summary readout & per-entry cpp pills", () => {
  const PROGRAMS: LoyaltyProgramDto[] = [
    makeProgram({ id: 1, name: "qa-verify-bank-ur", kind: "card_program", balance: "120000" }),
    makeProgram({ id: 2, name: "qa-verify-sky-miles", kind: "airline", unit: "miles", balance: "45000" }),
  ];

  const ACTIVITIES: LoyaltyActivityDto[] = [
    makeActivity({
      id: 11,
      program_id: 1,
      program_name: "qa-verify-bank-ur",
      kind: "redeem",
      delta_points: "-25000",
      notes: "Statement credit $462.50",
    }),
    makeActivity({
      id: 12,
      program_id: 2,
      program_name: "qa-verify-sky-miles",
      kind: "redeem",
      delta_points: "-50000",
      notes: "Roundtrip flight ($1,000.00)",
    }),
    makeActivity({
      id: 13,
      program_id: 1,
      program_name: "qa-verify-bank-ur",
      kind: "earn",
      delta_points: "15000",
      notes: "Monthly spend",
    }),
  ];

  function renderLoyalty(opts?: { viewMode?: ViewMode; maskAmounts?: boolean }) {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    return render(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <LoyaltyScreen
            client={backend.client}
            programs={PROGRAMS}
            activities={ACTIVITIES}
            people={PEOPLE}
            accounts={[]}
            viewMode={opts?.viewMode ?? "boxes"}
            maskAmounts={opts?.maskAmounts ?? false}
            today="2026-11-26"
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );
  }

  it("renders summary readout in Boxes mode and per-entry cpp pills in Activity log", async () => {
    const user = userEvent.setup();
    renderLoyalty({ viewMode: "boxes" });

    const summary = screen.getByTestId("loy-redemptions-summary");
    expect(within(summary).getByTestId("loy-redemptions-points")).toHaveTextContent("75,000");
    expect(within(summary).getByTestId("loy-redemptions-count")).toHaveTextContent("2 redemptions");
    expect(within(summary).getByTestId("loy-redemptions-proceeds")).toHaveTextContent("$1,462.50");
    expect(within(summary).getByTestId("loy-redemptions-cpp")).toHaveTextContent("1.95 cpp");

    // Category filter updates summary dynamically to Airline only (50,000 pts, $1,000.00, 2.00 cpp)
    await user.click(screen.getByTestId("loy-category-pill-airline"));
    expect(screen.getByTestId("loy-redemptions-points")).toHaveTextContent("50,000");
    expect(screen.getByTestId("loy-redemptions-proceeds")).toHaveTextContent("$1,000.00");
    expect(screen.getByTestId("loy-redemptions-cpp")).toHaveTextContent("2.00 cpp");

    // Switch to Activity log tab: shows full summary + per-entry cpp pills
    await user.click(screen.getByRole("tab", { name: /Activity log/i }));
    expect(screen.getByTestId("loy-redemptions-summary")).toBeInTheDocument();
    expect(screen.getByTestId("loy-sale-cpp-11")).toHaveTextContent("1.85 cpp");
    expect(screen.getByTestId("loy-sale-cpp-12")).toHaveTextContent("2.00 cpp");
    expect(screen.queryByTestId("loy-sale-cpp-13")).not.toBeInTheDocument();
  });

  it("renders summary readout in Spreadsheet mode as well", () => {
    renderLoyalty({ viewMode: "spreadsheet" });
    expect(screen.getByTestId("loyalty-spreadsheet")).toBeInTheDocument();
    const summary = screen.getByTestId("loy-redemptions-summary");
    expect(within(summary).getByTestId("loy-redemptions-points")).toHaveTextContent("75,000");
    expect(within(summary).getByTestId("loy-redemptions-proceeds")).toHaveTextContent("$1,462.50");
    expect(within(summary).getByTestId("loy-redemptions-cpp")).toHaveTextContent("1.95 cpp");
  });

  it("masks points, proceeds, average cpp, and per-entry cpp when maskAmounts=true", async () => {
    const user = userEvent.setup();
    renderLoyalty({ viewMode: "boxes", maskAmounts: true });

    expect(screen.getByTestId("loy-redemptions-points")).toHaveClass("amount-masked");
    expect(screen.getByTestId("loy-redemptions-proceeds")).toHaveClass("amount-masked");
    expect(screen.getByTestId("loy-redemptions-cpp")).toHaveClass("amount-masked");

    await user.click(screen.getByRole("tab", { name: /Activity log/i }));
    expect(screen.getByTestId("loy-redemptions-points")).toHaveClass("amount-masked");
    expect(screen.getByTestId("loy-redemptions-proceeds")).toHaveClass("amount-masked");
    expect(screen.getByTestId("loy-redemptions-cpp")).toHaveClass("amount-masked");
    expect(screen.getByTestId("loy-sale-cpp-11")).toHaveClass("amount-masked");
    expect(screen.getByTestId("loy-sale-cpp-12")).toHaveClass("amount-masked");
  });
});
