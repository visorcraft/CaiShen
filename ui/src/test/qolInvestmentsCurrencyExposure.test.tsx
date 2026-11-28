// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import {
  InvestmentsCurrencyStrip,
  computeCurrencyExposure,
} from "@/components/InvestmentsCurrencyStrip";
import { InvestmentsQuotesScreen } from "@/components/InvestmentsQuotesScreen";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type {
  FooterDto,
  InvestmentRowDto,
  InvestmentsViewDto,
  PersonDto,
} from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function makeInvRow(
  accountOverrides: Partial<Parameters<typeof makeQaRow>[0]> = {},
  extrasOverrides: Partial<Omit<InvestmentRowDto, "account">> = {},
): InvestmentRowDto {
  return {
    account: makeQaRow({
      kind: "brokerage",
      bucket: "invested",
      currency: "USD",
      currency_scale: 2,
      closed_on: null,
      ...accountOverrides,
    }),
    counterparty_name: null,
    inflow_reason: null,
    inflow_tax_year: null,
    inflow_status: null,
    inflow_received_on: null,
    missing_quote: false,
    ...extrasOverrides,
  };
}

const EMPTY_FOOTER: FooterDto = {
  visible_total_minor: "0",
  person_share_minor: null,
  household_total_minor: "0",
  visible_excluded_count: 0,
  household_excluded_count: 0,
  credit_limit_total_minor: "0",
  pending_total_minor: "0",
  annual_fee_total_minor: "0",
  open_card_balance_total_minor: "0",
};

const QA_PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "QA Verify One",
    preferred_name: "qa-verify-alice",
    kind: "adult",
    color: "#3b82f6",
    archived: false,
  },
  {
    id: 2,
    legal_name: "QA Verify Two",
    preferred_name: "qa-verify-bob",
    kind: "adult",
    color: "#10b981",
    archived: false,
  },
];

describe("computeCurrencyExposure (pure exact-BigInt math)", () => {
  it("groups open investment accounts by uppercase currency, computes exact BigInt totals and bps shares, tracks missing FX and unknown balances, and excludes closed accounts", () => {
    const rows: InvestmentRowDto[] = [
      // USD base currency: 2 open accounts -> $6,000.00 + $1,500.00 = $7,500.00 (75.0%)
      makeInvRow({
        id: 1,
        name: "qa-verify-usd-brokerage",
        currency: "usd",
        currency_scale: 2,
        balance_minor: "600000",
        converted_balance_minor: "600000",
      }),
      makeInvRow({
        id: 2,
        name: "qa-verify-usd-inflow",
        kind: "expected_inflow",
        currency: "USD",
        currency_scale: 2,
        balance_minor: "150000",
        converted_balance_minor: null, // base currency falls back to balance_minor
      }),
      // THB foreign currency: 1 convertible ($2,500.00 -> 25.0%) + 1 unknown balance
      makeInvRow({
        id: 3,
        name: "qa-verify-thb-brokerage",
        currency: "thb",
        currency_scale: 2,
        balance_minor: "8750000", // 87,500.00 THB
        converted_balance_minor: "250000", // $2,500.00
      }),
      makeInvRow({
        id: 4,
        name: "qa-verify-thb-unknown",
        currency: "THB",
        currency_scale: 2,
        balance_minor: null,
        converted_balance_minor: null,
      }),
      // BTC foreign currency with missing FX quote
      makeInvRow(
        {
          id: 5,
          name: "qa-verify-btc-wallet",
          kind: "crypto_wallet",
          currency: "btc",
          currency_scale: 8,
          balance_minor: "150000000", // 1.5 BTC
          converted_balance_minor: null,
        },
        { missing_quote: true },
      ),
      // Closed EUR account -> MUST be excluded from exposure
      makeInvRow({
        id: 6,
        name: "qa-verify-closed-eur",
        currency: "EUR",
        currency_scale: 2,
        balance_minor: "999900",
        converted_balance_minor: "1100000",
        closed_on: "2026-10-01",
      }),
    ];

    const summary = computeCurrencyExposure(rows, "usd", "2026-11-28");

    expect(summary.baseCurrency).toBe("USD");
    expect(summary.totalOpenAccounts).toBe(5);
    expect(summary.totalPositiveConvertedMinor).toBe("1000000");
    expect(summary.totalMissingFxCount).toBe(1);
    expect(summary.hasForeignCurrency).toBe(true);
    expect(summary.shouldDisplay).toBe(true);

    // Sorted by convertedTotalMinor desc (USD $7,500 -> THB $2,500 -> BTC missing FX)
    expect(summary.currencies.map((c) => c.currency)).toEqual(["USD", "THB", "BTC"]);

    const [usd, thb, btc] = summary.currencies;
    expect(usd).toMatchObject({
      currency: "USD",
      scale: 2,
      isBaseCurrency: true,
      accountCount: 2,
      knownBalanceCount: 2,
      unknownBalanceCount: 0,
      missingFxCount: 0,
      nativeTotalMinor: "750000",
      convertedTotalMinor: "750000",
      shareBps: 7500,
    });
    expect(thb).toMatchObject({
      currency: "THB",
      scale: 2,
      isBaseCurrency: false,
      accountCount: 2,
      knownBalanceCount: 1,
      unknownBalanceCount: 1,
      missingFxCount: 0,
      nativeTotalMinor: "8750000",
      convertedTotalMinor: "250000",
      shareBps: 2500,
    });
    expect(btc).toMatchObject({
      currency: "BTC",
      scale: 8,
      isBaseCurrency: false,
      accountCount: 1,
      knownBalanceCount: 1,
      unknownBalanceCount: 0,
      missingFxCount: 1,
      nativeTotalMinor: "150000000",
      convertedTotalMinor: null,
      shareBps: null,
    });
  });

  it("preserves exact BigInt precision beyond Number.MAX_SAFE_INTEGER with half-away-from-zero bps rounding", () => {
    const hugeBase = "9007199254740993"; // 2^53 + 1
    const hugeForeign = "9007199254740995"; // 2^53 + 3
    const rows: InvestmentRowDto[] = [
      makeInvRow({
        id: 1,
        currency: "USD",
        currency_scale: 2,
        balance_minor: hugeBase,
        converted_balance_minor: hugeBase,
      }),
      makeInvRow({
        id: 2,
        currency: "EUR",
        currency_scale: 2,
        balance_minor: "9007199254740999",
        converted_balance_minor: hugeForeign,
      }),
    ];

    const summary = computeCurrencyExposure(rows, "USD", "2026-11-28");

    expect(summary.totalPositiveConvertedMinor).toBe("18014398509481988");
    expect(summary.currencies[0]?.currency).toBe("EUR");
    expect(summary.currencies[0]?.nativeTotalMinor).toBe("9007199254740999");
    expect(summary.currencies[0]?.convertedTotalMinor).toBe(hugeForeign);
    expect(summary.currencies[0]?.shareBps).toBe(5000);
    expect(summary.currencies[1]?.currency).toBe("USD");
    expect(summary.currencies[1]?.nativeTotalMinor).toBe(hugeBase);
    expect(summary.currencies[1]?.shareBps).toBe(5000);
  });

  it("hides strip for single-base-currency portfolios but displays for single foreign-currency portfolios", () => {
    const singleBase = computeCurrencyExposure(
      [
        makeInvRow({ id: 1, currency: "USD", balance_minor: "100000", converted_balance_minor: "100000" }),
        makeInvRow({ id: 2, currency: "USD", balance_minor: "50000", converted_balance_minor: "50000" }),
      ],
      "USD",
      "2026-11-28",
    );
    expect(singleBase.currencies).toHaveLength(1);
    expect(singleBase.hasForeignCurrency).toBe(false);
    expect(singleBase.shouldDisplay).toBe(false);

    const singleForeign = computeCurrencyExposure(
      [
        makeInvRow({
          id: 1,
          currency: "THB",
          balance_minor: "3500000",
          converted_balance_minor: "100000",
        }),
      ],
      "USD",
      "2026-11-28",
    );
    expect(singleForeign.currencies).toHaveLength(1);
    expect(singleForeign.hasForeignCurrency).toBe(true);
    expect(singleForeign.shouldDisplay).toBe(true);
    expect(singleForeign.currencies[0]?.shareBps).toBe(10000);
  });

  it("excludes all closed accounts when today is omitted or on/after closed_on", () => {
    const rows: InvestmentRowDto[] = [
      makeInvRow({
        id: 1,
        currency: "THB",
        balance_minor: "100000",
        converted_balance_minor: "3000",
        closed_on: "2026-11-01",
      }),
    ];

    expect(computeCurrencyExposure(rows, "USD").shouldDisplay).toBe(false);
    expect(computeCurrencyExposure(rows, "USD", "2026-11-28").totalOpenAccounts).toBe(0);
    // Future closed_on relative to today is still open
    expect(computeCurrencyExposure(rows, "USD", "2026-10-15").totalOpenAccounts).toBe(1);
  });
});

describe("InvestmentsCurrencyStrip UI integration in InvestmentsQuotesScreen", () => {
  function setupMultiCurrencyBackend() {
    return createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      people: QA_PEOPLE,
      currencies: [
        { code: "USD", scale: 2 },
        { code: "THB", scale: 2 },
        { code: "QAUNIT", scale: 4 },
      ],
      quotes: [
        {
          id: 1,
          base_code: "THB",
          quote_currency: "USD",
          numerator: "1",
          denominator: "35",
          as_of: "2026-11-28",
        },
      ],
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-alice-usd-brokerage",
          kind: "brokerage",
          bucket: "invested",
          currency: "USD",
          currency_scale: 2,
          balance_minor: "750000", // $7,500.00
          converted_balance_minor: "750000",
          owner_ids: [1],
          owner_names: ["qa-verify-alice"],
          closed_on: null,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-bob-thb-brokerage",
          kind: "brokerage",
          bucket: "invested",
          currency: "THB",
          currency_scale: 2,
          balance_minor: "8750000", // THB 87,500.00
          converted_balance_minor: "250000", // $2,500.00
          owner_ids: [2],
          owner_names: ["qa-verify-bob"],
          closed_on: null,
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-bob-crypto-missing-fx",
          kind: "crypto_wallet",
          bucket: "invested",
          currency: "QAUNIT",
          currency_scale: 4,
          balance_minor: "20000", // 2.0000 QAUNIT
          converted_balance_minor: null,
          owner_ids: [2],
          owner_names: ["qa-verify-bob"],
          closed_on: null,
        }),
      ],
    });
  }

  it("renders multi-currency exposure strip in both Boxes and Spreadsheet modes, shows Missing FX indicator, and responds to person & kind filters", async () => {
    const user = userEvent.setup();
    const backend = setupMultiCurrencyBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Investments/i }));
    await screen.findByTestId("investments-screen");

    // Boxes mode: 3 currencies (USD 75.0%, THB 25.0%, QAUNIT missing FX)
    const strip = screen.getByTestId("inv-currency-strip");
    expect(within(strip).getByTestId("inv-currency-count")).toHaveTextContent("3 currencies");
    expect(within(strip).getByTestId("inv-currency-missing-fx-total")).toHaveTextContent(
      "Missing FX (1)",
    );

    expect(within(strip).getByTestId("inv-currency-native-USD")).toHaveTextContent("$7,500.00");
    expect(within(strip).getByTestId("inv-currency-share-USD")).toHaveTextContent("75.0%");
    expect(within(strip).getByTestId("inv-currency-seg-USD")).toHaveStyle({ width: "75.00%" });

    expect(within(strip).getByTestId("inv-currency-native-THB")).toHaveTextContent("87,500.00");
    expect(within(strip).getByTestId("inv-currency-converted-THB")).toHaveTextContent("$2,500.00");
    expect(within(strip).getByTestId("inv-currency-share-THB")).toHaveTextContent("25.0%");
    expect(within(strip).getByTestId("inv-currency-seg-THB")).toHaveStyle({ width: "25.00%" });

    expect(within(strip).getByTestId("inv-currency-missing-fx-QAUNIT")).toHaveTextContent(
      "Missing FX (1)",
    );

    // Switch to Spreadsheet mode: strip remains rendered with identical figures
    await user.click(screen.getByTestId("investments-view-mode-spreadsheet"));
    await screen.findByTestId("investments-spreadsheet");
    expect(screen.getByTestId("inv-currency-strip")).toBeInTheDocument();
    expect(screen.getByTestId("inv-currency-share-USD")).toHaveTextContent("75.0%");

    // Filter by Alice (only USD base currency) -> strip cleanly hides
    const personBar = screen.getByTestId("investments-person-filter");
    await user.click(within(personBar).getByRole("button", { name: /qa-verify-alice/i }));
    expect(screen.queryByTestId("inv-currency-strip")).not.toBeInTheDocument();

    // Filter by Bob (THB + QAUNIT) -> strip updates to 2 currencies (THB 100.0%, QAUNIT missing FX)
    await user.click(within(personBar).getByRole("button", { name: /qa-verify-bob/i }));
    const bobStrip = screen.getByTestId("inv-currency-strip");
    expect(within(bobStrip).getByTestId("inv-currency-count")).toHaveTextContent("2 currencies");
    expect(within(bobStrip).getByTestId("inv-currency-share-THB")).toHaveTextContent("100.0%");
    expect(within(bobStrip).queryByTestId("inv-currency-pill-USD")).not.toBeInTheDocument();

    // Also filter by kind: Crypto wallet -> only QAUNIT (foreign currency with missing FX)
    await user.click(screen.getByTestId("inv-kind-filter-crypto_wallet"));
    const cryptoStrip = screen.getByTestId("inv-currency-strip");
    expect(within(cryptoStrip).getByTestId("inv-currency-count")).toHaveTextContent("1 currency");
    expect(within(cryptoStrip).getByTestId("inv-currency-missing-fx-QAUNIT")).toHaveTextContent(
      "Missing FX (1)",
    );
  });

  it("redacts 100% of native totals, converted totals, and shares from the DOM when maskAmounts is enabled", async () => {
    const user = userEvent.setup();
    const backend = setupMultiCurrencyBackend();
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Investments/i }));
    await screen.findByTestId("investments-screen");

    // Enable privacy mask
    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));

    const strip = screen.getByTestId("inv-currency-strip");
    expect(strip).toHaveAttribute("data-masked", "true");
    expect(within(strip).getByTestId("inv-currency-masked-note")).toBeInTheDocument();
    expect(within(strip).getByTestId("inv-currency-seg-masked")).toHaveStyle({ width: "100%" });
    expect(within(strip).queryByTestId("inv-currency-seg-USD")).not.toBeInTheDocument();
    expect(within(strip).queryByTestId("inv-currency-seg-THB")).not.toBeInTheDocument();

    // Native, converted, and share nodes carry amount-masked and contain ZERO raw balances
    expect(within(strip).getByTestId("inv-currency-native-USD")).toHaveClass("amount-masked");
    expect(within(strip).getByTestId("inv-currency-native-THB")).toHaveClass("amount-masked");
    expect(within(strip).getByTestId("inv-currency-converted-THB")).toHaveClass("amount-masked");
    expect(within(strip).getByTestId("inv-currency-share-USD")).toHaveClass("amount-masked");
    expect(within(strip).getByTestId("inv-currency-share-THB")).toHaveClass("amount-masked");

    const rawText = strip.textContent ?? "";
    expect(rawText).not.toContain("7,500");
    expect(rawText).not.toContain("87,500");
    expect(rawText).not.toContain("2,500");
    expect(rawText).not.toContain("75.0%");
    expect(rawText).not.toContain("25.0%");
  });

  it("resets active currency pill highlight synchronously when lockEpoch increments", async () => {
    const user = userEvent.setup();
    const rows: InvestmentRowDto[] = [
      makeInvRow({ id: 1, currency: "USD", balance_minor: "500000", converted_balance_minor: "500000" }),
      makeInvRow({ id: 2, currency: "THB", balance_minor: "3500000", converted_balance_minor: "100000" }),
    ];

    const { rerender } = render(
      <I18nProvider>
        <InvestmentsCurrencyStrip
          rows={rows}
          reportingCurrency="USD"
          reportingScale={2}
          today="2026-11-28"
          lockEpoch={1}
        />
      </I18nProvider>,
    );

    const usdPill = screen.getByTestId("inv-currency-pill-USD");
    await user.click(usdPill);
    expect(usdPill).toHaveAttribute("data-active", "true");

    rerender(
      <I18nProvider>
        <InvestmentsCurrencyStrip
          rows={rows}
          reportingCurrency="USD"
          reportingScale={2}
          today="2026-11-28"
          lockEpoch={2}
        />
      </I18nProvider>,
    );

    expect(screen.getByTestId("inv-currency-pill-USD")).toHaveAttribute("data-active", "false");
  });

  it("renders cleanly inside standalone InvestmentsQuotesScreen with zero extra IPCs", () => {
    const backend = setupMultiCurrencyBackend();
    const view: InvestmentsViewDto = {
      rows: [
        makeInvRow({
          id: 10,
          name: "qa-verify-usd",
          currency: "USD",
          balance_minor: "400000",
          converted_balance_minor: "400000",
        }),
        makeInvRow({
          id: 11,
          name: "qa-verify-eur",
          currency: "EUR",
          balance_minor: "100000",
          converted_balance_minor: "100000",
        }),
      ],
      footer: EMPTY_FOOTER,
      snapshot: null,
    };

    render(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <InvestmentsQuotesScreen
              client={backend.client}
              view={view}
              people={QA_PEOPLE}
              currencies={[
                { code: "USD", scale: 2 },
                { code: "EUR", scale: 2 },
              ]}
              quotes={[]}
              today="2026-11-28"
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={vi.fn(async () => undefined)}
              onLockedError={vi.fn()}
              onSelectRow={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("inv-currency-strip")).toBeInTheDocument();
    expect(screen.getByTestId("inv-currency-share-USD")).toHaveTextContent("80.0%");
    expect(screen.getByTestId("inv-currency-share-EUR")).toHaveTextContent("20.0%");
  });
});
