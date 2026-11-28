// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import {
  classifyRetirementSubtype,
  computeRetirementKpiMetrics,
} from "@/components/RetirementKpiStrip";
import type { RetirementEducationRowDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function makeRetRow(
  accountOverrides: Partial<Parameters<typeof makeQaRow>[0]> = {},
  extrasOverrides: Partial<Omit<RetirementEducationRowDto, "account">> = {},
): RetirementEducationRowDto {
  return {
    account: makeQaRow({
      kind: "retirement",
      bucket: "retirement",
      currency: "USD",
      currency_scale: 2,
      ...accountOverrides,
    }),
    subtype_id: null,
    subtype_label: null,
    has_account_number: false,
    custodian_person_id: null,
    custodian_name: null,
    accepts_employer_contributions: false,
    beneficiaries: [],
    ytd_employee_contributions_minor: "0",
    shared_owner_room_minor: null,
    ...extrasOverrides,
  };
}

describe("computeRetirementKpiMetrics (exact BigInt math)", () => {
  it("classifies seeded and custom retirement subtypes into Tax-Deferred, Tax-Free (Roth), and HSA/Other", () => {
    expect(classifyRetirementSubtype("401k")).toBe("tax_deferred");
    expect(classifyRetirementSubtype("k401")).toBe("tax_deferred");
    expect(classifyRetirementSubtype("403b")).toBe("tax_deferred");
    expect(classifyRetirementSubtype("traditional_ira")).toBe("tax_deferred");
    expect(classifyRetirementSubtype("rollover")).toBe("tax_deferred");
    expect(classifyRetirementSubtype("sep_ira")).toBe("tax_deferred");
    expect(classifyRetirementSubtype("simple_ira")).toBe("tax_deferred");

    expect(classifyRetirementSubtype("roth_ira")).toBe("tax_free");
    expect(classifyRetirementSubtype("roth_401k")).toBe("tax_free");
    expect(classifyRetirementSubtype("roth_403b")).toBe("tax_free");

    expect(classifyRetirementSubtype("hsa")).toBe("hsa_other");
    expect(classifyRetirementSubtype("pension")).toBe("hsa_other");
    expect(classifyRetirementSubtype("other")).toBe("hsa_other");
    expect(classifyRetirementSubtype(null)).toBe("hsa_other");
  });

  it("sums subtype buckets with exact BigInt math, excludes unknown and missing-FX rows, and computes exact share bps", () => {
    const rows: RetirementEducationRowDto[] = [
      // Tax-deferred: 401(k) $4,500.00 + Traditional IRA $1,500.00 = $6,000.00 (60.0%)
      makeRetRow({
        id: 1,
        name: "qa-verify-401k",
        subtype: "401k",
        balance_minor: "450000",
        converted_balance_minor: "450000",
      }),
      makeRetRow({
        id: 2,
        name: "qa-verify-trad-ira",
        subtype: "traditional_ira",
        balance_minor: "150000",
        converted_balance_minor: "150000",
      }),
      // Tax-deferred with unknown balance (null): excluded, NEVER treated as 0
      makeRetRow({
        id: 3,
        name: "qa-verify-403b-unknown",
        subtype: "403b",
        balance_minor: null,
        converted_balance_minor: null,
      }),
      // Tax-free: Roth IRA $2,000.00 + Roth 401(k) $1,000.00 = $3,000.00 (30.0%)
      makeRetRow({
        id: 4,
        name: "qa-verify-roth-ira",
        subtype: "roth_ira",
        balance_minor: "200000",
        converted_balance_minor: "200000",
      }),
      makeRetRow({
        id: 5,
        name: "qa-verify-roth-401k",
        subtype: "roth_401k",
        balance_minor: "100000",
        converted_balance_minor: "100000",
      }),
      // HSA / Other: HSA $1,000.00 (10.0%)
      makeRetRow({
        id: 6,
        name: "qa-verify-hsa",
        subtype: "hsa",
        balance_minor: "100000",
        converted_balance_minor: "100000",
      }),
      // Missing FX foreign-currency pension: excluded via missingQuoteCount
      makeRetRow({
        id: 7,
        name: "qa-verify-pension-eur",
        subtype: "pension",
        currency: "EUR",
        currency_scale: 2,
        balance_minor: "50000",
        converted_balance_minor: null,
      }),
    ];

    const metrics = computeRetirementKpiMetrics(rows, "USD", 2);

    // Total = 450000 + 150000 + 200000 + 100000 + 100000 = 1000000 ($10,000.00)
    expect(metrics.totalRetirementMinor).toBe("1000000");
    expect(metrics.positiveTotalMinor).toBe("1000000");
    expect(metrics.totalCount).toBe(5);
    expect(metrics.totalExcludedCount).toBe(2);
    expect(metrics.unknownCount).toBe(1);
    expect(metrics.missingQuoteCount).toBe(1);

    expect(metrics.taxDeferredMinor).toBe("600000");
    expect(metrics.taxDeferredCount).toBe(2);
    expect(metrics.taxDeferredExcludedCount).toBe(1);
    expect(metrics.taxDeferredShareBps).toBe(6000);

    expect(metrics.taxFreeMinor).toBe("300000");
    expect(metrics.taxFreeCount).toBe(2);
    expect(metrics.taxFreeExcludedCount).toBe(0);
    expect(metrics.taxFreeShareBps).toBe(3000);

    expect(metrics.hsaOtherMinor).toBe("100000");
    expect(metrics.hsaOtherCount).toBe(1);
    expect(metrics.hsaOtherExcludedCount).toBe(1);
    expect(metrics.hsaOtherShareBps).toBe(1000);
  });

  it("preserves exact BigInt precision beyond Number.MAX_SAFE_INTEGER", () => {
    const huge = "9007199254740993";
    const rows: RetirementEducationRowDto[] = [
      makeRetRow({
        id: 1,
        subtype: "401k",
        balance_minor: huge,
        converted_balance_minor: huge,
      }),
      makeRetRow({
        id: 2,
        subtype: "roth_ira",
        balance_minor: "2",
        converted_balance_minor: "2",
      }),
    ];

    const metrics = computeRetirementKpiMetrics(rows, "USD", 2);
    expect(metrics.totalRetirementMinor).toBe("9007199254740995");
    expect(metrics.taxDeferredShareBps).toBe(10000);
  });

  it("returns null totals and null shares when all balances are unknown", () => {
    const metrics = computeRetirementKpiMetrics(
      [
        makeRetRow({
          id: 1,
          subtype: "401k",
          balance_minor: null,
          converted_balance_minor: null,
        }),
      ],
      "USD",
      2,
    );
    expect(metrics.totalRetirementMinor).toBeNull();
    expect(metrics.totalExcludedCount).toBe(1);
    expect(metrics.taxDeferredMinor).toBeNull();
    expect(metrics.taxDeferredShareBps).toBeNull();
  });
});

describe("RetirementKpiStrip & PersonFilterBar UI integration", () => {
  function setupBackend() {
    return createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      people: [
        {
          id: 1,
          legal_name: "qa-verify-alice",
          preferred_name: "qa-verify-alice",
          kind: "adult",
          color: "#2D7FF9",
          relationship: null,
          archived: false,
        },
        {
          id: 2,
          legal_name: "qa-verify-bob",
          preferred_name: "qa-verify-bob",
          kind: "adult",
          color: "#00A878",
          relationship: "spouse",
          archived: false,
        },
        {
          id: 3,
          legal_name: "qa-verify-kid",
          preferred_name: "qa-verify-kid",
          kind: "minor",
          color: "#D97706",
          relationship: "child",
          archived: false,
        },
      ],
      accounts: [
        // Alice: 401(k) $6,000.00
        makeQaRow({
          id: 101,
          name: "qa-verify-alice-401k",
          kind: "retirement",
          subtype: "401k",
          bucket: "retirement",
          balance_minor: "600000",
          converted_balance_minor: "600000",
          owner_ids: [1],
          owner_names: ["qa-verify-alice"],
          primary_owner_color: "#2D7FF9",
          is_joint: false,
        }),
        // Bob: Roth IRA $2,000.00
        makeQaRow({
          id: 102,
          name: "qa-verify-bob-roth",
          kind: "retirement",
          subtype: "roth_ira",
          bucket: "retirement",
          balance_minor: "200000",
          converted_balance_minor: "200000",
          owner_ids: [2],
          owner_names: ["qa-verify-bob"],
          primary_owner_color: "#00A878",
          is_joint: false,
        }),
        // Joint (Alice + Bob): HSA $2,000.00
        makeQaRow({
          id: 103,
          name: "qa-verify-joint-hsa",
          kind: "retirement",
          subtype: "hsa",
          bucket: "retirement",
          balance_minor: "200000",
          converted_balance_minor: "200000",
          owner_ids: [1, 2],
          owner_names: ["qa-verify-alice", "qa-verify-bob"],
          primary_owner_color: "#2D7FF9",
          is_joint: true,
        }),
        // Alice: Traditional IRA with unknown balance (excluded)
        makeQaRow({
          id: 104,
          name: "qa-verify-alice-unknown-ira",
          kind: "retirement",
          subtype: "traditional_ira",
          bucket: "retirement",
          balance_minor: null,
          converted_balance_minor: null,
          owner_ids: [1],
          owner_names: ["qa-verify-alice"],
          primary_owner_color: "#2D7FF9",
          is_joint: false,
        }),
      ],
    });
  }

  it("renders KPI strip and PersonFilterBar in both Boxes and Spreadsheet views, filters rows & KPIs by person (including joint), and recovers from empty person filter", async () => {
    const user = userEvent.setup();
    const backend = setupBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Retirement/i }));
    await screen.findByTestId("retirement-screen");

    // Initial All view: $10,000.00 total, 1 excluded
    const strip = screen.getByTestId("ret-kpi-strip");
    expect(within(strip).getByTestId("ret-kpi-total-value")).toHaveTextContent("$10,000.00");
    expect(within(strip).getByTestId("ret-kpi-total-excluded")).toHaveTextContent("1 excluded");
    expect(within(strip).getByTestId("ret-kpi-tax-deferred-value")).toHaveTextContent("$6,000.00");
    expect(within(strip).getByTestId("ret-kpi-tax-deferred-share")).toHaveTextContent("60.0%");
    expect(within(strip).getByTestId("ret-kpi-tax-deferred-excluded")).toHaveTextContent(
      "1 excluded",
    );
    expect(within(strip).getByTestId("ret-kpi-tax-free-value")).toHaveTextContent("$2,000.00");
    expect(within(strip).getByTestId("ret-kpi-tax-free-share")).toHaveTextContent("20.0%");
    expect(within(strip).getByTestId("ret-kpi-hsa-other-value")).toHaveTextContent("$2,000.00");
    expect(within(strip).getByTestId("ret-kpi-hsa-other-share")).toHaveTextContent("20.0%");

    // PersonFilterBar is visible in Boxes view
    const personFilter = screen.getByTestId("retirement-person-filter");
    await user.click(within(personFilter).getByRole("button", { name: "qa-verify-alice" }));

    // Alice owns 401(k) $6,000 + joint HSA $2,000 + unknown Trad IRA = $8,000 total (75% / 25%), 1 excluded
    expect(screen.getByTestId("ret-row-101")).toBeInTheDocument();
    expect(screen.getByTestId("ret-row-103")).toBeInTheDocument();
    expect(screen.getByTestId("ret-row-104")).toBeInTheDocument();
    expect(screen.queryByTestId("ret-row-102")).not.toBeInTheDocument();
    expect(within(strip).getByTestId("ret-kpi-total-value")).toHaveTextContent("$8,000.00");
    expect(within(strip).getByTestId("ret-kpi-tax-deferred-share")).toHaveTextContent("75.0%");
    expect(within(strip).getByTestId("ret-kpi-hsa-other-share")).toHaveTextContent("25.0%");
    expect(within(strip).getByTestId("ret-kpi-tax-free-value")).toHaveTextContent("-");

    // Switch to Spreadsheet view: KPI strip + PersonFilterBar stay visible and preserve Alice filter
    await user.click(screen.getByTestId("retirement-view-mode-spreadsheet"));
    await screen.findByTestId("retirement-spreadsheet");
    expect(screen.getByTestId("ret-kpi-strip")).toBeInTheDocument();
    expect(screen.getByTestId("retirement-person-filter")).toBeInTheDocument();
    expect(screen.getByTestId("ret-kpi-total-value")).toHaveTextContent("$8,000.00");
    expect(screen.getByTestId("ret-sheet-row-101")).toBeInTheDocument();
    expect(screen.getByTestId("ret-sheet-row-103")).toBeInTheDocument();
    expect(screen.queryByTestId("ret-sheet-row-102")).not.toBeInTheDocument();

    // Select Bob in Spreadsheet view: Bob owns Roth $2,000 + joint HSA $2,000 = $4,000 (50% / 50%), 0 excluded
    await user.click(within(screen.getByTestId("retirement-person-filter")).getByRole("button", { name: "qa-verify-bob" }));
    expect(screen.getByTestId("ret-kpi-total-value")).toHaveTextContent("$4,000.00");
    expect(screen.queryByTestId("ret-kpi-total-excluded")).not.toBeInTheDocument();
    expect(screen.getByTestId("ret-kpi-tax-free-share")).toHaveTextContent("50.0%");
    expect(screen.getByTestId("ret-kpi-hsa-other-share")).toHaveTextContent("50.0%");
    expect(screen.getByTestId("ret-sheet-row-102")).toBeInTheDocument();
    expect(screen.getByTestId("ret-sheet-row-103")).toBeInTheDocument();
    expect(screen.queryByTestId("ret-sheet-row-101")).not.toBeInTheDocument();

    // Select Kid (0 retirement accounts): shows filtered-empty notice with 1-click "Show everyone"
    await user.click(within(screen.getByTestId("retirement-person-filter")).getByRole("button", { name: "qa-verify-kid" }));
    expect(screen.getByTestId("ret-person-empty")).toBeInTheDocument();
    expect(screen.getByTestId("ret-person-empty")).toHaveTextContent("qa-verify-kid");
    expect(screen.getByTestId("ret-kpi-total-value")).toHaveTextContent("-");

    // Click 1-click Show everyone: restores all 4 rows and $10,000.00 total
    await user.click(screen.getByTestId("ret-clear-person-filter"));
    expect(screen.queryByTestId("ret-person-empty")).not.toBeInTheDocument();
    expect(screen.getByTestId("ret-kpi-total-value")).toHaveTextContent("$10,000.00");
    expect(screen.getByTestId("ret-sheet-row-101")).toBeInTheDocument();
    expect(screen.getByTestId("ret-sheet-row-102")).toBeInTheDocument();
  });

  it("masks all monetary values and share percentages cleanly when maskAmounts is enabled", async () => {
    const user = userEvent.setup();
    const backend = setupBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Retirement/i }));
    await screen.findByTestId("retirement-screen");

    const strip = screen.getByTestId("ret-kpi-strip");
    expect(within(strip).getByTestId("ret-kpi-total-value")).not.toHaveClass("amount-masked");
    expect(within(strip).getByTestId("ret-kpi-tax-deferred-share")).not.toHaveClass(
      "amount-masked",
    );

    // Toggle global privacy mask button
    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));

    expect(within(strip).getByTestId("ret-kpi-total-value")).toHaveClass("amount-masked");
    expect(within(strip).getByTestId("ret-kpi-tax-deferred-value")).toHaveClass("amount-masked");
    expect(within(strip).getByTestId("ret-kpi-tax-deferred-share")).toHaveClass("amount-masked");
    expect(within(strip).getByTestId("ret-kpi-tax-free-value")).toHaveClass("amount-masked");
    expect(within(strip).getByTestId("ret-kpi-tax-free-share")).toHaveClass("amount-masked");
    expect(within(strip).getByTestId("ret-kpi-hsa-other-value")).toHaveClass("amount-masked");
    expect(within(strip).getByTestId("ret-kpi-hsa-other-share")).toHaveClass("amount-masked");
  });
});
