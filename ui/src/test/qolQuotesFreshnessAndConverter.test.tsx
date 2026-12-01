// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import {
  InvestmentsQuotesScreen,
  type InvestmentsQuotesScreenProps,
  classifyQuoteFreshness,
  convertAmountWithRationalRate,
  convertMinorWithRationalRate,
  getLatestQuotesByPair,
} from "@/components/InvestmentsQuotesScreen";
import type { QuoteDto } from "@/ipc/types";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("classifyQuoteFreshness (strict UTC civil dates)", () => {
  it("classifies 0..=7 days as fresh, 8..=30 days as aging, > 30 days as stale, and clamps future dates to 0", () => {
    expect(classifyQuoteFreshness("2026-11-26", "2026-11-26")).toEqual({
      daysOld: 0,
      tone: "fresh",
    });
    // Future date clamps cleanly to 0 -> fresh
    expect(classifyQuoteFreshness("2026-11-30", "2026-11-26")).toEqual({
      daysOld: 0,
      tone: "fresh",
    });
    expect(classifyQuoteFreshness("2026-11-19", "2026-11-26")).toEqual({
      daysOld: 7,
      tone: "fresh",
    });
    expect(classifyQuoteFreshness("2026-11-18", "2026-11-26")).toEqual({
      daysOld: 8,
      tone: "aging",
    });
    expect(classifyQuoteFreshness("2026-10-27", "2026-11-26")).toEqual({
      daysOld: 30,
      tone: "aging",
    });
    expect(classifyQuoteFreshness("2026-10-26", "2026-11-26")).toEqual({
      daysOld: 31,
      tone: "stale",
    });
    expect(classifyQuoteFreshness("2026-10-15", "2026-11-26")).toEqual({
      daysOld: 42,
      tone: "stale",
    });
    expect(classifyQuoteFreshness("not-a-date", "2026-11-26")).toBeNull();
    expect(classifyQuoteFreshness("2026-11-26", "bad")).toBeNull();
  });
});

describe("exact BigInt FX conversion helpers", () => {
  it("converts minor units with half-away-from-zero rounding across different currency scales", () => {
    // 100.00 EUR (scale 2) * 1.0850 (217/200) -> 108.50 USD (scale 2)
    expect(convertMinorWithRationalRate(10000n, 2, 2, 217n, 200n)).toBe(10850n);

    // 1.00 USD (scale 2) * 150.5 (301/2) -> 150.5 JPY (scale 0) -> rounds half-away-from-zero to 151 JPY
    expect(convertMinorWithRationalRate(100n, 2, 0, 301n, 2n)).toBe(151n);

    // Negative half-away-from-zero: -1.00 USD * 150.5 -> -151 JPY
    expect(convertMinorWithRationalRate(-100n, 2, 0, 301n, 2n)).toBe(-151n);

    // 1.0000 QAUNIT (scale 4) * 100 (100/1) -> 100.00 USD (scale 2)
    expect(convertMinorWithRationalRate(10000n, 4, 2, 100n, 1n)).toBe(10000n);

    // Invalid ratio or scale returns null
    expect(convertMinorWithRationalRate(100n, 2, 2, 1n, 0n)).toBeNull();
    expect(convertMinorWithRationalRate(100n, 2, 2, 0n, 1n)).toBeNull();
  });

  it("preserves exact BigInt precision for huge amounts well beyond Number.MAX_SAFE_INTEGER", () => {
    // 90,071,992,547,409.93 USD -> 9007199254740993n minor units (exceeds 2^53 - 1 = 9007199254740991)
    // Multiply by exact 1/1 -> must not lose the trailing 3!
    const hugeRes = convertAmountWithRationalRate({
      amountRaw: "90071992547409.93",
      baseScale: 2,
      quoteScale: 2,
      numerator: "1",
      denominator: "1",
    });
    expect(hugeRes).toEqual({
      baseMinor: "9007199254740993",
      quoteMinor: "9007199254740993",
    });

    // Multiply 9007199254740993n minor units by exact rate 2/1 -> 18014398509481986n
    const doubled = convertAmountWithRationalRate({
      amountRaw: "90071992547409.93",
      baseScale: 2,
      quoteScale: 2,
      numerator: "2",
      denominator: "1",
    });
    expect(doubled).toEqual({
      baseMinor: "9007199254740993",
      quoteMinor: "18014398509481986",
    });
  });

  it("selects only the latest quote per currency pair", () => {
    const quotes: QuoteDto[] = [
      { id: 1, base_code: "EUR", quote_currency: "USD", numerator: "105", denominator: "100", as_of: "2026-09-01" },
      { id: 2, base_code: "EUR", quote_currency: "USD", numerator: "1085", denominator: "1000", as_of: "2026-11-26" },
      { id: 3, base_code: "GBP", quote_currency: "USD", numerator: "125", denominator: "100", as_of: "2026-10-01" },
    ];
    const latest = getLatestQuotesByPair(quotes);
    expect(latest.map((q) => q.id)).toEqual([2, 3]);
  });
});

describe("InvestmentsQuotesScreen FX Quote aging badges and live conversion preview", () => {
  it("renders freshness badges, stale summary for >30d latest quotes, live quick converter, and Add Quote rate preview", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      currencies: [
        { code: "USD", scale: 2 },
        { code: "EUR", scale: 2 },
        { code: "GBP", scale: 2 },
        { code: "JPY", scale: 0 },
      ],
      quotes: [
        {
          id: 101,
          base_code: "EUR",
          quote_currency: "USD",
          numerator: "1085",
          denominator: "1000",
          as_of: "2026-11-26", // 0d -> fresh (Today)
        },
        {
          id: 102,
          base_code: "GBP",
          quote_currency: "USD",
          numerator: "127",
          denominator: "100",
          as_of: "2026-11-12", // 14d -> aging (14d ago)
        },
        {
          id: 103,
          base_code: "JPY",
          quote_currency: "USD",
          numerator: "65",
          denominator: "10000",
          as_of: "2026-10-15", // 42d -> stale (42d ago · Stale)
        },
      ],
    });

    render(<App client={backend.client} />);

    // Open Investments -> FX Quotes tab
    await user.click(await screen.findByRole("button", { name: /^Investments/i }));
    await user.click(await screen.findByTestId("inv-tab-quotes"));

    // Aging badges render with exact color+text classes
    const badgeFresh = await screen.findByTestId("quote-age-badge-101");
    expect(badgeFresh).toHaveTextContent("Today");
    expect(badgeFresh).toHaveClass("badge--fresh");

    const badgeAging = screen.getByTestId("quote-age-badge-102");
    expect(badgeAging).toHaveTextContent("14d ago");
    expect(badgeAging).toHaveClass("badge--aging");

    const badgeStale = screen.getByTestId("quote-age-badge-103");
    expect(badgeStale).toHaveTextContent("42d ago · Stale");
    expect(badgeStale).toHaveClass("badge--stale");

    // Stale summary pill appears in Quotes header (1 stale latest pair: JPY -> USD)
    const staleSummary = screen.getByTestId("quotes-stale-summary");
    expect(staleSummary).toHaveTextContent("1 stale FX quote (>30d)");
    expect(staleSummary).toHaveClass("badge--stale");

    // Quick converter defaults to 1000 of first sorted pair (EUR -> USD at 1.085 => $1,085.00)
    const converter = screen.getByTestId("quotes-converter");
    const amountInput = within(converter).getByTestId("quotes-converter-amount") as HTMLInputElement;
    const pairSelect = within(converter).getByTestId("quotes-converter-pair") as HTMLSelectElement;
    const resultEl = within(converter).getByTestId("quotes-converter-result");

    expect(amountInput.value).toBe("1000");
    expect(resultEl).toHaveTextContent("$1,085.00");

    // Typing a new amount updates converted output accurately
    await user.clear(amountInput);
    await user.type(amountInput, "250.50");
    // 250.50 * 1.085 = 271.7925 -> rounds half-away-from-zero to $271.79
    expect(resultEl).toHaveTextContent("$271.79");

    // Switching pair to GBP -> USD (1.27): 250.50 * 1.27 = 318.135 -> rounds half-away-from-zero to $318.14
    await user.selectOptions(pairSelect, "GBP->USD");
    expect(resultEl).toHaveTextContent("$318.14");

    // Typing a rate in Add FX quote form displays live inline preview
    expect(screen.queryByTestId("quotes-rate-preview")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Base unit"), "EUR");
    await user.type(screen.getByLabelText("Rate (1 base in quote currency)"), "1.0850");
    const ratePreview = await screen.findByTestId("quotes-rate-preview");
    expect(ratePreview).toHaveTextContent("Preview:");
    expect(ratePreview).toHaveTextContent("1,000.00");
    expect(ratePreview).toHaveTextContent("$1,085.00");
  });
});

async function renderInvestment(props: Pick<InvestmentsQuotesScreenProps, "readOnly" | "maskAmounts" | "signupBonuses"> = {}) {
  const currencies = [{ code: "USD", scale: 2 }, { code: "EUR", scale: 2 }];
  const backend = createMockBackend({
    unlocked: true,
    currencies,
    accounts: [makeQaRow({
      id: 10, kind: "brokerage", name: "qa-verify-investment", currency: "EUR",
      balance_minor: "12345", converted_balance_minor: null,
    })],
  });
  const view = await backend.client.listInvestments();
  render(
    <I18nProvider>
      <ToastProvider>
        <ContextMenuProvider>
          <InvestmentsQuotesScreen
            client={backend.client} view={view} currencies={currencies} quotes={[]}
            today="2026-11-26" reportingCurrency="USD" reportingScale={2}
            onDataUpdated={vi.fn(async () => undefined)} onLockedError={vi.fn()} onSelectRow={vi.fn()}
            {...props}
          />
        </ContextMenuProvider>
      </ToastProvider>
    </I18nProvider>,
  );
  return backend;
}

describe("Investment quote shortcuts and privacy", () => {
  it("keeps the entire draft when opening a missing quote for a different pair", async () => {
    const user = userEvent.setup();
    await renderInvestment();
    await user.click(screen.getByTestId("inv-tab-quotes"));
    await user.type(screen.getByLabelText("Base unit"), "GBP");
    await user.clear(screen.getByLabelText("Quote currency"));
    await user.type(screen.getByLabelText("Quote currency"), "JPY");
    await user.type(screen.getByLabelText(/Rate \(1 base/), "1.0850");
    fireEvent.change(screen.getByLabelText(/Quote date/), { target: { value: "2026-11-20" } });
    await user.click(screen.getByTestId("inv-tab-accounts"));
    await user.click(screen.getByTestId("inv-missing-quote-10"));
    expect(screen.getByLabelText("Base unit")).toHaveValue("GBP");
    expect(screen.getByLabelText("Quote currency")).toHaveValue("JPY");
    expect(screen.getByLabelText(/Rate \(1 base/)).toHaveValue("1.0850");
    expect(screen.getByLabelText(/Rate \(1 base/)).toHaveFocus();
    expect(screen.getByLabelText(/Quote date/)).toHaveValue("2026-11-20");
  });

  it("keeps the missing quote badge passive and blocks quote submission in read-only mode", async () => {
    const user = userEvent.setup();
    const backend = await renderInvestment({ readOnly: true });
    const badge = screen.getByTestId("inv-missing-quote-10");
    expect(badge.tagName).toBe("SPAN");
    await user.click(badge);
    expect(screen.getByTestId("inv-tab-accounts")).toHaveAttribute("aria-selected", "true");
    await user.click(screen.getByTestId("inv-tab-quotes"));
    await user.type(screen.getByLabelText("Base unit"), "EUR");
    await user.type(screen.getByLabelText(/Rate \(1 base/), "1.25");
    const add = screen.getByRole("button", { name: "Add quote" });
    expect(add).toBeDisabled();
    fireEvent.submit(add.closest("form")!);
    expect(backend.calls.some((call) => call.command === "add_quote")).toBe(false);
  });

  it("masks the investment footer total and the signup bonus cash reward", async () => {
    await renderInvestment({
      maskAmounts: true,
      signupBonuses: [{
        id: 1, account_id: 10, account_name: "qa-verify-investment", account_kind: "brokerage",
        account_currency: "EUR", title: "qa-verify-bonus", status: "open", started_on: "2026-11-01",
        reward_kind: "cash", reward_cash_minor: "2500", reward_currency: "EUR",
        version: 1, requirements: [], all_requirements_met: false,
      }],
    });
    const footer = within(screen.getByTestId("ledger-footer"));
    const visibleTotal = footer.getByTestId("footer-visible-total").querySelector(".amount-masked") as HTMLElement;
    expect(visibleTotal).toHaveTextContent("••••");
    fireEvent.mouseEnter(visibleTotal);
    expect(visibleTotal).toHaveTextContent("$0.00");
    expect(within(screen.getByTestId("sub-panel-10")).getByTestId("sub-bonus-reward-1")).toHaveClass("amount-masked");
  });
});
