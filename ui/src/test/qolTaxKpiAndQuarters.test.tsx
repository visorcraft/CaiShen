// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import {
  classifyEffectiveFeeTone,
  computeTaxPaymentsKpis,
  formatEffectiveFeeRateBps,
  inferTaxPaymentQuarter,
} from "@/components/TaxPaymentsKpiStrip";
import { createMockBackend } from "./mockTransport";

describe("TaxPaymentsKpiStrip pure exact-BigInt math", () => {
  it("strictly enforces processor-fee-on-top rule (totalOutlay = totalCredited + totalFees) and computes exact fee bps and Q1-Q4 breakdown", () => {
    const kpis = computeTaxPaymentsKpis(
      [
        {
          amount_minor: "500000", // $5,000.00 credited
          processor_fee_minor: "9100", // $91.00 fee (1.82%)
          installment_label: "Q1",
          paid_on: "2026-04-10",
        },
        {
          amount_minor: "500000", // $5,000.00 credited
          processor_fee_minor: "9100", // $91.00 fee (1.82%)
          installment_label: "Q2",
          paid_on: "2026-06-12",
        },
        {
          amount_minor: "250000", // $2,500.00 credited (2nd Q2 payment)
          processor_fee_minor: "0",
          installment_label: "Q2",
          paid_on: "2026-06-14",
        },
        {
          amount_minor: "400000", // $4,000.00 credited (Q4 paid in Jan next year)
          processor_fee_minor: "0",
          installment_label: "Q4",
          paid_on: "2027-01-10",
        },
      ],
      "USD",
      2,
    );

    // Processor fee NEVER reduces credited tax
    expect(kpis.totalCreditedMinor).toBe(1650000n);
    expect(kpis.totalFeesMinor).toBe(18200n);
    expect(kpis.totalOutlayMinor).toBe(1668200n);
    expect(kpis.totalOutlayMinor).toBe(kpis.totalCreditedMinor + kpis.totalFeesMinor);

    // (18200 * 10000 + 825000) / 1650000 = 182825000 / 1650000 = 110n -> 1.10%
    expect(kpis.effectiveFeeRateBps).toBe(110n);
    expect(formatEffectiveFeeRateBps(kpis.effectiveFeeRateBps)).toBe("1.10%");
    expect(kpis.effectiveFeeTone).toBe("info");

    // Q1-Q4 breakdown
    expect(kpis.q1).toEqual({ quarter: 1, count: 1, quarterMinor: 500000n });
    expect(kpis.q2).toEqual({ quarter: 2, count: 2, quarterMinor: 750000n });
    expect(kpis.q3).toEqual({ quarter: 3, count: 0, quarterMinor: 0n });
    expect(kpis.q4).toEqual({ quarter: 4, count: 1, quarterMinor: 400000n });
  });

  it("handles huge BigInt amounts above Number.MAX_SAFE_INTEGER without float precision loss", () => {
    const hugeCredited = "900719925474099300"; // > 9e17 (> MAX_SAFE_INTEGER)
    const hugeFee = "18014398509481986"; // exactly 2.00%
    const kpis = computeTaxPaymentsKpis(
      [
        {
          amount_minor: hugeCredited,
          processor_fee_minor: hugeFee,
          installment_label: "Q1",
          paid_on: "2026-04-15",
        },
      ],
      "USD",
      2,
    );

    expect(kpis.totalCreditedMinor).toBe(900719925474099300n);
    expect(kpis.totalFeesMinor).toBe(18014398509481986n);
    expect(kpis.totalOutlayMinor).toBe(918734323983581286n);
    expect(kpis.effectiveFeeRateBps).toBe(200n);
    expect(formatEffectiveFeeRateBps(kpis.effectiveFeeRateBps)).toBe("2.00%");
    expect(kpis.effectiveFeeTone).toBe("info");
  });

  it("classifies fee tones: 0 bps -> fresh, <= 200 bps -> info, > 200 bps -> aging, empty -> unknown", () => {
    const empty = computeTaxPaymentsKpis([], "USD", 2);
    expect(empty.totalCreditedMinor).toBe(0n);
    expect(empty.totalFeesMinor).toBe(0n);
    expect(empty.totalOutlayMinor).toBe(0n);
    expect(empty.effectiveFeeRateBps).toBeNull();
    expect(empty.effectiveFeeTone).toBe("unknown");
    expect(formatEffectiveFeeRateBps(empty.effectiveFeeRateBps)).toBe("-");

    const zeroFee = computeTaxPaymentsKpis(
      [{ amount_minor: "100000", processor_fee_minor: "0", installment_label: "Q1", paid_on: "2026-04-15" }],
      "USD",
      2,
    );
    expect(zeroFee.effectiveFeeRateBps).toBe(0n);
    expect(zeroFee.effectiveFeeTone).toBe("fresh");
    expect(formatEffectiveFeeRateBps(zeroFee.effectiveFeeRateBps)).toBe("0.00%");

    const highFee = computeTaxPaymentsKpis(
      [{ amount_minor: "100000", processor_fee_minor: "2500", installment_label: "Q1", paid_on: "2026-04-15" }],
      "USD",
      2,
    );
    expect(highFee.effectiveFeeRateBps).toBe(250n);
    expect(highFee.effectiveFeeTone).toBe("aging");
    expect(formatEffectiveFeeRateBps(highFee.effectiveFeeRateBps)).toBe("2.50%");

    expect(classifyEffectiveFeeTone(null)).toBe("unknown");
    expect(classifyEffectiveFeeTone(0n)).toBe("fresh");
    expect(classifyEffectiveFeeTone(200n)).toBe("info");
    expect(classifyEffectiveFeeTone(201n)).toBe("aging");
  });

  it("infers quarter from installment_label first and falls back to paid_on month when unlinked", () => {
    expect(inferTaxPaymentQuarter({ installment_label: "Q4", paid_on: "2027-01-12" })).toBe(4);
    expect(inferTaxPaymentQuarter({ installment_label: "2026 Q3 est", paid_on: "2026-08-30" })).toBe(3);
    expect(inferTaxPaymentQuarter({ installment_label: null, paid_on: "2026-02-15" })).toBe(1);
    expect(inferTaxPaymentQuarter({ installment_label: null, paid_on: "2026-05-01" })).toBe(2);
    expect(inferTaxPaymentQuarter({ installment_label: null, paid_on: "2026-08-01" })).toBe(3);
    expect(inferTaxPaymentQuarter({ installment_label: null, paid_on: "2026-11-26" })).toBe(4);
    expect(inferTaxPaymentQuarter({ installment_label: null, paid_on: "" })).toBeNull();
  });
});

describe("TaxScreen KPI Strip & Q1-Q4 Status Pills UI", () => {
  it("renders KPI strip and Q1-Q4 pills in both Boxes and Spreadsheet modes, toggles quarter filtering, and masks amounts when privacy mask is enabled", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-07-01",
    });

    render(<App client={backend.client} />);

    // Navigate to Tax payments screen
    await user.click(await screen.findByRole("button", { name: /^Tax payments/i }));
    await screen.findByTestId("tax-screen");

    // Create 2026 tax year (seeds Q1..Q4)
    const createForm = screen.getByTestId("tax-create-year-form");
    await user.click(within(createForm).getByRole("button", { name: "Create tax year" }));

    // KPI strip & Q1-Q4 pills render immediately with zero payments
    const kpiStrip = await screen.findByTestId("tax-kpi-strip");
    expect(within(kpiStrip).getByTestId("tax-kpi-credited-value")).toHaveTextContent("$0.00");
    expect(within(kpiStrip).getByTestId("tax-kpi-fees-value")).toHaveTextContent("$0.00");
    expect(within(kpiStrip).getByTestId("tax-kpi-outlay-value")).toHaveTextContent("$0.00");
    expect(within(kpiStrip).getByTestId("tax-kpi-fee-rate-value")).toHaveTextContent("-");

    const pillBar = screen.getByTestId("tax-quarter-pills");
    expect(within(pillBar).getByTestId("tax-quarter-pill-1")).toHaveTextContent("No payments");
    expect(within(pillBar).getByTestId("tax-quarter-pill-2")).toHaveTextContent("No payments");
    expect(within(pillBar).getByTestId("tax-quarter-pill-3")).toHaveTextContent("No payments");
    expect(within(pillBar).getByTestId("tax-quarter-pill-4")).toHaveTextContent("No payments");

    // Switch to Payments tab and record Q1 ($2,000 + $36.40 fee = 1.82%) and Q2 ($1,000 + $0 fee)
    await user.click(screen.getByRole("tab", { name: /Payments/i }));
    const payForm = await screen.findByTestId("tax-pay-form");

    // Payment 1 -> Q1 (installment id 1)
    await user.selectOptions(within(payForm).getByLabelText("Linked installment (optional)"), "1");
    await user.clear(within(payForm).getByLabelText("Paid on (YYYY-MM-DD)"));
    await user.type(within(payForm).getByLabelText("Paid on (YYYY-MM-DD)"), "2026-04-10");
    await user.type(within(payForm).getByLabelText("Tax paid (IRS)"), "2000.00");
    await user.type(
      within(payForm).getByLabelText("Processor fee (added on top, does not reduce IRS credit)"),
      "36.40",
    );
    await user.click(within(payForm).getByRole("button", { name: "Save" }));
    await screen.findByTestId("tax-pay-row-1");

    // Payment 2 -> Q2 (installment id 2)
    await user.selectOptions(within(payForm).getByLabelText("Linked installment (optional)"), "2");
    await user.clear(within(payForm).getByLabelText("Paid on (YYYY-MM-DD)"));
    await user.type(within(payForm).getByLabelText("Paid on (YYYY-MM-DD)"), "2026-06-12");
    await user.type(within(payForm).getByLabelText("Tax paid (IRS)"), "1000.00");
    await user.click(within(payForm).getByRole("button", { name: "Save" }));
    await screen.findByTestId("tax-pay-row-2");

    // Verify KPI strip totals: Credited $3,000.00, Fees $36.40, Outlay $3,036.40, Fee Rate 1.21%
    expect(screen.getByTestId("tax-kpi-credited-value")).toHaveTextContent("$3,000.00");
    expect(screen.getByTestId("tax-kpi-fees-value")).toHaveTextContent("$36.40");
    expect(screen.getByTestId("tax-kpi-outlay-value")).toHaveTextContent("$3,036.40");
    expect(screen.getByTestId("tax-kpi-fee-rate-value")).toHaveTextContent("1.21%");
    expect(screen.getByTestId("tax-kpi-fee-rate-badge")).toHaveTextContent("Low fee");

    // Verify Q1 & Q2 paid pills with credited subtotals; Q3 & Q4 unpaid
    const q1Pill = screen.getByTestId("tax-quarter-pill-1");
    const q2Pill = screen.getByTestId("tax-quarter-pill-2");
    const q3Pill = screen.getByTestId("tax-quarter-pill-3");
    const q4Pill = screen.getByTestId("tax-quarter-pill-4");

    expect(q1Pill).toHaveClass("tax-quarter-pill--paid");
    expect(q1Pill).toHaveTextContent("Paid");
    expect(screen.getByTestId("tax-quarter-amount-1")).toHaveTextContent("$2,000.00");

    expect(q2Pill).toHaveClass("tax-quarter-pill--paid");
    expect(screen.getByTestId("tax-quarter-amount-2")).toHaveTextContent("$1,000.00");

    expect(q3Pill).not.toHaveClass("tax-quarter-pill--paid");
    expect(q3Pill).toHaveTextContent("No payments");
    expect(q4Pill).not.toHaveClass("tax-quarter-pill--paid");

    // Click Q1 pill -> filters Boxes view to Q1 only while KPI strip stays full-year
    await user.click(q1Pill);
    expect(q1Pill).toHaveAttribute("aria-pressed", "true");
    expect(q1Pill).toHaveClass("tax-quarter-pill--selected");
    expect(screen.getByTestId("tax-pay-row-1")).toBeInTheDocument();
    expect(screen.queryByTestId("tax-pay-row-2")).not.toBeInTheDocument();
    expect(screen.getByTestId("tax-kpi-credited-value")).toHaveTextContent("$3,000.00");

    // Click Q2 pill -> switches filter to Q2 only
    await user.click(q2Pill);
    expect(q1Pill).toHaveAttribute("aria-pressed", "false");
    expect(q2Pill).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("tax-pay-row-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("tax-pay-row-2")).toBeInTheDocument();

    // Switch to Spreadsheet mode -> KPI strip, pills, and active Q2 filter persist cleanly
    const viewToggle = screen.getByTestId("tax-view-mode");
    await user.click(within(viewToggle).getByRole("button", { name: /Spreadsheet/i }));
    expect(screen.getByTestId("tax-kpi-strip")).toBeInTheDocument();
    expect(screen.getByTestId("tax-quarter-pills")).toBeInTheDocument();
    expect(screen.getByTestId("tax-payments-spreadsheet")).toBeInTheDocument();
    expect(screen.queryByTestId("tax-pay-sheet-row-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("tax-pay-sheet-row-2")).toBeInTheDocument();

    // Clicking Q2 again clears filter back to All (both rows visible in Spreadsheet)
    await user.click(q2Pill);
    expect(q2Pill).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("tax-pay-sheet-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("tax-pay-sheet-row-2")).toBeInTheDocument();

    // Toggle global privacy mask -> all KPI values, fee rate, and quarter amounts get amount-masked
    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));
    expect(screen.getByTestId("tax-kpi-credited-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("tax-kpi-fees-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("tax-kpi-outlay-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("tax-kpi-fee-rate-value")).toHaveClass("amount-masked");
    expect(screen.queryByTestId("tax-kpi-fee-rate-badge")).not.toBeInTheDocument();
    expect(screen.getByTestId("tax-quarter-amount-1")).toHaveClass("amount-masked");
    expect(screen.getByTestId("tax-quarter-amount-2")).toHaveClass("amount-masked");
  });
});
