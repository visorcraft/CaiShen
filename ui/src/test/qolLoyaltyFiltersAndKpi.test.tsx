// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  classifyLoyaltyCategory,
  computeLoyaltyKpis,
} from "@/components/LoyaltyKpiStrip";
import { LoyaltyScreen } from "@/components/LoyaltyScreen";
import type { LoyaltyProgramDto, PersonDto, ViewMode } from "@/ipc/types";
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
  {
    id: 2,
    legal_name: "qa-verify-adult-2",
    preferred_name: "qa-verify-adult-2",
    kind: "adult",
    color: "#2f855a",
    archived: false,
  },
];

function makeProgram(overrides: Partial<LoyaltyProgramDto> & { id: number; name: string }): LoyaltyProgramDto {
  return {
    kind: "card_program",
    unit: "points",
    balance: "0",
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
    owners: [{ person_id: 1, preferred_name: "qa-verify-adult-1", color: "#2b6cb0", position: 0, share_weight: 1 }],
    is_joint: false,
    linked_accounts: [],
    ...overrides,
  };
}

describe("LoyaltyKpiStrip pure helpers", () => {
  it("classifies loyalty program kinds cleanly into airline, hotel, bank, and other", () => {
    expect(classifyLoyaltyCategory("airline")).toBe("airline");
    expect(classifyLoyaltyCategory("Airline")).toBe("airline");
    expect(classifyLoyaltyCategory("hotel")).toBe("hotel");
    expect(classifyLoyaltyCategory("card_program")).toBe("bank");
    expect(classifyLoyaltyCategory("bank")).toBe("bank");
    expect(classifyLoyaltyCategory("other")).toBe("other");
    expect(classifyLoyaltyCategory("")).toBe("other");
    expect(classifyLoyaltyCategory(null)).toBe("other");
    expect(classifyLoyaltyCategory(undefined)).toBe("other");
  });

  it("computes exact BigInt points sum above MAX_SAFE_INTEGER, excludes unknowns, and checks strict UTC 60-day expiry", () => {
    const today = "2026-11-26";
    const programs: LoyaltyProgramDto[] = [
      makeProgram({
        id: 1,
        name: "qa-verify-huge-bank",
        kind: "card_program",
        unit: "points",
        balance: "9007199254740993", // Number.MAX_SAFE_INTEGER + 2
        next_expiration_on: "2026-11-26", // 0 days -> expiring soon
      }),
      makeProgram({
        id: 2,
        name: "qa-verify-airline-60d",
        kind: "airline",
        unit: "miles",
        balance: "5",
        next_expiration_on: "2027-01-25", // exactly 60 days from 2026-11-26 -> expiring soon
      }),
      makeProgram({
        id: 3,
        name: "qa-verify-hotel-61d",
        kind: "hotel",
        unit: "points",
        balance: null, // unknown balance -> excluded from sum, not treated as 0
        next_expiration_on: "2027-01-26", // 61 days -> NOT expiring soon
      }),
      makeProgram({
        id: 4,
        name: "qa-verify-expired-other",
        kind: "other",
        unit: "credits",
        balance: "100",
        next_expiration_on: "2026-11-25", // -1 day -> expired
      }),
    ];

    const kpis = computeLoyaltyKpis(programs, today);
    expect(kpis.totalPrograms).toBe(4);
    expect(kpis.categoryCounts).toEqual({ airline: 1, hotel: 1, bank: 1, other: 1 });
    expect(kpis.totalPoints).toBe(9007199254741098n);
    expect(kpis.knownBalanceCount).toBe(3);
    expect(kpis.unknownBalanceCount).toBe(1);
    expect(kpis.expiringSoonCount).toBe(2);
    expect(kpis.expiredCount).toBe(1);
    expect(kpis.topProgram).toEqual({
      id: 1,
      name: "qa-verify-huge-bank",
      balance: 9007199254740993n,
      unit: "points",
    });
  });

  it("returns null totalPoints and null topProgram when all balances are unknown", () => {
    const kpis = computeLoyaltyKpis(
      [makeProgram({ id: 1, name: "qa-verify-unknown", balance: null })],
      "2026-11-26",
    );
    expect(kpis.totalPoints).toBeNull();
    expect(kpis.knownBalanceCount).toBe(0);
    expect(kpis.unknownBalanceCount).toBe(1);
    expect(kpis.topProgram).toBeNull();
  });
});

describe("LoyaltyScreen category filter tabs, PersonFilterBar chips, and LoyaltyKpiStrip", () => {
  const SAMPLE_PROGRAMS: LoyaltyProgramDto[] = [
    makeProgram({
      id: 1,
      name: "qa-verify-bank-ur",
      kind: "card_program",
      unit: "points",
      balance: "120000",
      next_expiration_on: "2027-08-01",
      owner_ids: [1],
      owners: [{ person_id: 1, preferred_name: "qa-verify-adult-1", color: "#2b6cb0", position: 0, share_weight: 1 }],
    }),
    makeProgram({
      id: 2,
      name: "qa-verify-sky-miles",
      kind: "airline",
      unit: "miles",
      balance: "45000",
      next_expiration_on: "2026-12-15", // 19 days -> expiring soon
      owner_ids: [1],
      owners: [{ person_id: 1, preferred_name: "qa-verify-adult-1", color: "#2b6cb0", position: 0, share_weight: 1 }],
    }),
    makeProgram({
      id: 3,
      name: "qa-verify-stay-nights",
      kind: "hotel",
      unit: "points",
      balance: "80000",
      next_expiration_on: "2026-11-01", // expired
      owner_ids: [2],
      owners: [{ person_id: 2, preferred_name: "qa-verify-adult-2", color: "#2f855a", position: 0, share_weight: 1 }],
    }),
    makeProgram({
      id: 4,
      name: "qa-verify-coffee-stars",
      kind: "other",
      unit: "stars",
      balance: null,
      owner_ids: [2],
      owners: [{ person_id: 2, preferred_name: "qa-verify-adult-2", color: "#2f855a", position: 0, share_weight: 1 }],
    }),
  ];

  function renderLoyalty(opts?: {
    viewMode?: ViewMode;
    maskAmounts?: boolean;
    lockEpoch?: number;
    programs?: LoyaltyProgramDto[];
  }) {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    return render(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <LoyaltyScreen
            client={backend.client}
            programs={opts?.programs ?? SAMPLE_PROGRAMS}
            activities={[]}
            people={PEOPLE}
            accounts={[]}
            viewMode={opts?.viewMode ?? "boxes"}
            maskAmounts={opts?.maskAmounts ?? false}
            today="2026-11-26"
            lockEpoch={opts?.lockEpoch ?? 0}
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );
  }

  it("filters Boxes view by person and category while live-updating LoyaltyKpiStrip, and clears empty filters", async () => {
    const user = userEvent.setup();
    renderLoyalty({ viewMode: "boxes" });

    // Initial KPIs across all 4 programs
    expect(screen.getByTestId("loy-kpi-programs-value")).toHaveTextContent("4");
    expect(screen.getByTestId("loy-kpi-points-value")).toHaveTextContent("245,000");
    expect(screen.getByTestId("loy-kpi-unknown")).toHaveTextContent("1 unknown");
    expect(screen.getByTestId("loy-kpi-expiring-value")).toHaveTextContent("1");
    expect(screen.getByTestId("loy-kpi-expired-badge")).toHaveTextContent("1 expired");
    expect(screen.getByTestId("loy-kpi-top-program-value")).toHaveTextContent("qa-verify-bank-ur");

    // Filter by Airline category
    const airlinePill = screen.getByTestId("loy-category-pill-airline");
    expect(airlinePill).toHaveAttribute("aria-pressed", "false");
    await user.click(airlinePill);
    expect(airlinePill).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("loy-prog-row-2")).toBeInTheDocument();
    expect(screen.queryByTestId("loy-prog-row-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("loy-kpi-programs-value")).toHaveTextContent("1");
    expect(screen.getByTestId("loy-kpi-points-value")).toHaveTextContent("45,000");
    expect(screen.getByTestId("loy-kpi-top-program-value")).toHaveTextContent("qa-verify-sky-miles");

    // Combine with Person 2 (who has no airline programs) -> filtered-empty with Clear filters button
    const personBar = screen.getByTestId("loy-person-filter");
    await user.click(within(personBar).getByRole("button", { name: "qa-verify-adult-2" }));
    expect(screen.getByTestId("loy-filtered-empty")).toBeInTheDocument();
    expect(screen.getByTestId("loy-kpi-programs-value")).toHaveTextContent("0");
    expect(screen.getByTestId("loy-kpi-points-value")).toHaveTextContent("-");

    // Click Clear filters -> restores all 4 programs
    await user.click(screen.getByTestId("loy-clear-filters-btn"));
    expect(screen.getByTestId("loy-kpi-programs-value")).toHaveTextContent("4");
    expect(screen.getByTestId("loy-prog-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("loy-prog-row-3")).toBeInTheDocument();
  });

  it("filters Spreadsheet view and shows Clear filters button on empty match", async () => {
    const user = userEvent.setup();
    renderLoyalty({ viewMode: "spreadsheet" });

    expect(screen.getByTestId("loy-sheet-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("loy-sheet-row-3")).toBeInTheDocument();

    // Filter by Hotel -> only row 3 visible
    await user.click(screen.getByTestId("loy-category-pill-hotel"));
    expect(screen.getByTestId("loy-sheet-row-3")).toBeInTheDocument();
    expect(screen.queryByTestId("loy-sheet-row-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("loy-kpi-points-value")).toHaveTextContent("80,000");

    // Combine with Person 1 (who has no hotel programs) -> spreadsheet empty action shows clear button
    const personBar = screen.getByTestId("loy-person-filter");
    await user.click(within(personBar).getByRole("button", { name: "qa-verify-adult-1" }));
    const clearBtn = screen.getByTestId("loy-clear-filters-btn");
    await user.click(clearBtn);
    expect(screen.getByTestId("loy-sheet-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("loy-sheet-row-3")).toBeInTheDocument();
  });

  it("masks points in LoyaltyKpiStrip when maskAmounts=true", () => {
    renderLoyalty({ maskAmounts: true });
    expect(screen.getByTestId("loy-kpi-points-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("loy-kpi-top-program-points")).toHaveClass("amount-masked");
  });

  it("resets person and category filters cleanly when lockEpoch increments", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <LoyaltyScreen
            client={backend.client}
            programs={SAMPLE_PROGRAMS}
            activities={[]}
            people={PEOPLE}
            accounts={[]}
            viewMode="boxes"
            today="2026-11-26"
            lockEpoch={0}
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    const personBar = screen.getByTestId("loy-person-filter");
    await user.click(within(personBar).getByRole("button", { name: "qa-verify-adult-1" }));
    await user.click(screen.getByTestId("loy-category-pill-bank"));
    expect(screen.getByTestId("loy-kpi-programs-value")).toHaveTextContent("1");

    // Increment lockEpoch -> filters reset to All
    rerender(
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <LoyaltyScreen
            client={backend.client}
            programs={SAMPLE_PROGRAMS}
            activities={[]}
            people={PEOPLE}
            accounts={[]}
            viewMode="boxes"
            today="2026-11-26"
            lockEpoch={1}
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </ContextMenuProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("loy-category-pill-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("loy-kpi-programs-value")).toHaveTextContent("4");
  });
});
