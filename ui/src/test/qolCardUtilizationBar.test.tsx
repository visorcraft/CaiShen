// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { I18nProvider } from "@/i18n/I18nProvider";
import {
  CreditCardUtilizationBar,
  clampUtilizationFillPercent,
  computeCardUtilizationBps,
} from "@/components/CreditCardUtilizationBar";
import { createMockBackend, makeQaRow } from "./mockTransport";

function renderWithI18n(ui: React.ReactElement) {
  return render(<I18nProvider initialLocale="en">{ui}</I18nProvider>);
}

describe("CreditCardUtilizationBar BigInt helpers", () => {
  it("computes exact utilization bps and clamps fill percentage to [0, 100]", () => {
    expect(computeCardUtilizationBps(null, "1000000")).toBeNull();
    expect(computeCardUtilizationBps("50000", null)).toBeNull();
    expect(computeCardUtilizationBps("50000", "0")).toBeNull();
    expect(computeCardUtilizationBps("50000", "-1000")).toBeNull();

    // 5.0% -> 500 bps -> 5.0%
    expect(computeCardUtilizationBps("50000", "1000000")).toBe(500n);
    expect(clampUtilizationFillPercent(500n)).toBe(5);

    // 18.4% -> 1840 bps -> 18.4%
    expect(computeCardUtilizationBps("184000", "1000000")).toBe(1840n);
    expect(clampUtilizationFillPercent(1840n)).toBe(18.4);

    // 105.0% over-limit -> 10500 bps, visual fill clamped to 100%
    expect(computeCardUtilizationBps("1050000", "1000000")).toBe(10500n);
    expect(clampUtilizationFillPercent(10500n)).toBe(100);

    // Negative credit balance -> negative bps, visual fill clamped to 0%
    expect(computeCardUtilizationBps("-120000", "1000000")).toBe(-1200n);
    expect(clampUtilizationFillPercent(-1200n)).toBe(0);
  });
});

describe("CreditCardUtilizationBar component", () => {
  it("renders semantic tones across <10% (fresh), 10-30% (info), 30-70% (aging), >70% (stale), and >100% (over-limit clamped to 100%)", () => {
    const cases = [
      {
        id: "fresh",
        balance: "50000",
        limit: "1000000",
        expectedText: "5.0%",
        expectedTone: "fresh",
        expectedWidth: "5%",
        expectedNow: "5",
        overLimit: false,
      },
      {
        id: "info",
        balance: "200000",
        limit: "1000000",
        expectedText: "20.0%",
        expectedTone: "info",
        expectedWidth: "20%",
        expectedNow: "20",
        overLimit: false,
      },
      {
        id: "aging",
        balance: "500000",
        limit: "1000000",
        expectedText: "50.0%",
        expectedTone: "aging",
        expectedWidth: "50%",
        expectedNow: "50",
        overLimit: false,
      },
      {
        id: "stale",
        balance: "850000",
        limit: "1000000",
        expectedText: "85.0%",
        expectedTone: "stale",
        expectedWidth: "85%",
        expectedNow: "85",
        overLimit: false,
      },
      {
        id: "over",
        balance: "1050000",
        limit: "1000000",
        expectedText: "105.0%",
        expectedTone: "stale",
        expectedWidth: "100%",
        expectedNow: "100",
        overLimit: true,
      },
    ];

    renderWithI18n(
      <div>
        {cases.map((c) => (
          <CreditCardUtilizationBar
            key={c.id}
            balanceMinor={c.balance}
            creditLimitMinor={c.limit}
            cardName={`qa-verify-${c.id}`}
            testId={`util-${c.id}`}
          />
        ))}
      </div>,
    );

    for (const c of cases) {
      const root = screen.getByTestId(`util-${c.id}`);
      expect(root).toHaveAttribute("data-util-tone", c.expectedTone);
      expect(root).toHaveAttribute("data-over-limit", c.overLimit ? "true" : "false");
      expect(root).toHaveTextContent(c.expectedText);

      const bar = within(root).getByRole("progressbar");
      expect(bar).toHaveAttribute("aria-valuenow", c.expectedNow);
      expect(bar).toHaveAttribute("aria-valuemin", "0");
      expect(bar).toHaveAttribute("aria-valuemax", "100");
      expect(bar).toHaveAttribute("aria-label", `qa-verify-${c.id} credit utilization`);

      const fill = bar.querySelector(`.util-meter-fill--${c.expectedTone}`) as HTMLElement | null;
      expect(fill).not.toBeNull();
      expect(fill?.style.width).toBe(c.expectedWidth);

      if (c.overLimit) {
        expect(root).toHaveTextContent("Over limit");
      } else {
        expect(root).not.toHaveTextContent("Over limit");
      }
    }
  });

  it("renders '-' without a progressbar when balance is unknown or limit is missing/zero", () => {
    renderWithI18n(
      <div>
        <CreditCardUtilizationBar
          balanceMinor={null}
          creditLimitMinor="1000000"
          testId="util-unknown-bal"
        />
        <CreditCardUtilizationBar
          balanceMinor="50000"
          creditLimitMinor={null}
          testId="util-missing-limit"
        />
        <CreditCardUtilizationBar
          balanceMinor="50000"
          creditLimitMinor="0"
          testId="util-zero-limit"
        />
      </div>,
    );

    for (const id of ["util-unknown-bal", "util-missing-limit", "util-zero-limit"]) {
      const el = screen.getByTestId(id);
      expect(el).toHaveTextContent("-");
      expect(within(el).queryByRole("progressbar")).not.toBeInTheDocument();
    }
  });

  it("masks text and hides proportional fill width and aria-valuenow when maskAmounts is true", () => {
    renderWithI18n(
      <CreditCardUtilizationBar
        balanceMinor="1050000"
        creditLimitMinor="1000000"
        cardName="qa-verify-secret-card"
        maskAmounts
        testId="util-masked"
      />,
    );

    const root = screen.getByTestId("util-masked");
    expect(root).toHaveAttribute("data-util-masked", "true");
    expect(root).not.toHaveAttribute("data-util-tone");
    expect(root).not.toHaveTextContent("Over limit");

    const valueEl = root.querySelector(".util-meter-value");
    expect(valueEl).toHaveClass("amount-masked");

    // Must not expose progressbar or aria-valuenow that leaks balance-to-limit ratio
    expect(within(root).queryByRole("progressbar")).not.toBeInTheDocument();
    expect(root.querySelector("[aria-valuenow]")).toBeNull();

    // Fill element must not carry an inline proportional width style
    const fill = root.querySelector(".util-meter-fill") as HTMLElement | null;
    expect(fill).not.toBeNull();
    expect(fill).toHaveClass("util-meter-fill--masked");
    expect(fill?.style.width).toBe("");
  });
});

describe("Credit card utilization bar in Boxes and Spreadsheet views", () => {
  function setupBackend() {
    return createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-low-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "50000",
          converted_balance_minor: "50000",
          credit_limit_minor: "1000000",
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-overlimit-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "1050000",
          converted_balance_minor: "1050000",
          credit_limit_minor: "1000000",
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-unknown-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: null,
          converted_balance_minor: null,
          credit_limit_minor: "500000",
        }),
      ],
    });
  }

  it("renders per-card utilization meters in both Boxes and Spreadsheet views and respects global maskAmounts", async () => {
    const user = userEvent.setup();
    const backend = setupBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Credit cards/i }));
    await screen.findByTestId("credit-cards-screen");

    // Boxes view: card 1 (5.0% fresh), card 2 (105.0% stale over-limit), card 3 (unknown -> no bar)
    const boxBar1 = screen.getByTestId("card-util-bar-1");
    expect(boxBar1).toHaveAttribute("data-util-tone", "fresh");
    expect(boxBar1).toHaveTextContent("5.0%");
    expect(within(boxBar1).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "5");

    const boxBar2 = screen.getByTestId("card-util-bar-2");
    expect(boxBar2).toHaveAttribute("data-util-tone", "stale");
    expect(boxBar2).toHaveAttribute("data-over-limit", "true");
    expect(boxBar2).toHaveTextContent("105.0%");
    expect(boxBar2).toHaveTextContent("Over limit");
    expect(within(boxBar2).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");

    expect(screen.queryByTestId("card-util-bar-3")).not.toBeInTheDocument();

    // Switch to Spreadsheet view: compact meters in Utilization column
    await user.click(screen.getByTestId("credit-cards-view-mode-spreadsheet"));
    await screen.findByTestId("credit-cards-spreadsheet");

    const sheetBar1 = screen.getByTestId("sheet-card-util-bar-1");
    expect(sheetBar1).toHaveClass("util-meter--compact");
    expect(sheetBar1).toHaveAttribute("data-util-tone", "fresh");
    expect(sheetBar1).toHaveTextContent("5.0%");
    expect(within(sheetBar1).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "5");

    const sheetBar2 = screen.getByTestId("sheet-card-util-bar-2");
    expect(sheetBar2).toHaveClass("util-meter--compact");
    expect(sheetBar2).toHaveAttribute("data-util-tone", "stale");
    expect(sheetBar2).toHaveAttribute("data-over-limit", "true");
    expect(sheetBar2).toHaveTextContent("105.0%");
    expect(within(sheetBar2).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");

    const sheetBar3 = screen.getByTestId("sheet-card-util-bar-3");
    expect(sheetBar3).toHaveTextContent("-");
    expect(within(sheetBar3).queryByRole("progressbar")).not.toBeInTheDocument();

    // Enable privacy mask: spreadsheet bars must mask text and hide progressbar / fill width
    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));
    const maskedSheetBar2 = screen.getByTestId("sheet-card-util-bar-2");
    expect(maskedSheetBar2).toHaveAttribute("data-util-masked", "true");
    expect(within(maskedSheetBar2).queryByRole("progressbar")).not.toBeInTheDocument();
    expect(maskedSheetBar2.querySelector(".util-meter-value")).toHaveClass("amount-masked");
  });
});
