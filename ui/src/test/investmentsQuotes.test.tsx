import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { decimalRateToRationalStrings, formatRationalRate } from "@/i18n/format";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Commit 1: Investments & Quotes register and AddAccountDialog entity defaults", () => {
  it("converts decimal quote rates to exact reduced integer strings with BigInt only", () => {
    expect(decimalRateToRationalStrings("0.03")).toEqual({
      numerator: "3",
      denominator: "100",
    });
    expect(decimalRateToRationalStrings("60000")).toEqual({
      numerator: "60000",
      denominator: "1",
    });
    expect(decimalRateToRationalStrings("1.250")).toEqual({
      numerator: "5",
      denominator: "4",
    });
    expect(decimalRateToRationalStrings("0")).toBeNull();
    expect(decimalRateToRationalStrings("-2.5")).toBeNull();
    expect(decimalRateToRationalStrings("abc")).toBeNull();

    expect(formatRationalRate("3", "100")).toBe("0.03");
    expect(formatRationalRate("60000", "1")).toBe("60000");
    expect(formatRationalRate("1", "3")).toBe("1/3");
  });

  it("displays missing-quote exclusion, converts after adding manual quote, and toggles expected inflow open/received", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      currencies: [
        { code: "USD", scale: 2 },
        { code: "QAUNIT", scale: 4 },
      ],
      accounts: [
        makeQaRow({
          id: 10,
          name: "qa-verify-crypto-wallet",
          kind: "crypto_wallet",
          bucket: "invested",
          currency: "QAUNIT",
          currency_scale: 4,
          balance_minor: "20000", // 2.0000 QAUNIT
          converted_balance_minor: null,
          staleness: "fresh",
          last_checked: "2026-11-26",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
        makeQaRow({
          id: 11,
          name: "qa-verify-tax-refund",
          kind: "expected_inflow",
          bucket: "invested",
          currency: "USD",
          currency_scale: 2,
          balance_minor: "50000", // $500.00
          converted_balance_minor: "50000",
          staleness: "fresh",
          last_checked: "2026-11-26",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
        makeQaRow({
          id: 12,
          name: "qa-verify-loan-to-friend",
          kind: "receivable",
          bucket: "invested",
          currency: "USD",
          currency_scale: 2,
          balance_minor: "10000", // $100.00
          converted_balance_minor: "10000",
          staleness: "fresh",
          last_checked: "2026-11-26",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
      ],
    });

    render(<App client={backend.client} />);

    // Open Investments screen
    await user.click(await screen.findByRole("button", { name: /^Investments/i }));

    // Crypto wallet has native amount visible, missing quote badge, excluded count = 1, total = $600 ($500 + $100)
    const cryptoRow = await screen.findByTestId("inv-row-10");
    expect(within(cryptoRow).getByTestId("inv-native-10")).toHaveTextContent("2.0000 QAUNIT");
    expect(within(cryptoRow).getByTestId("inv-missing-quote-10")).toHaveTextContent(
      "Missing quote (excluded)",
    );
    expect(screen.getByTestId("footer-visible-total")).toHaveTextContent("$600.00");
    expect(screen.getByTestId("footer-excluded-count")).toHaveTextContent("1");

    const missingQuote = within(cryptoRow).getByRole("button", { name: "Missing quote (excluded)" });
    expect(missingQuote).toBe(screen.getByTestId("inv-missing-quote-10"));
    await user.click(missingQuote);
    expect(screen.getByTestId("inv-tab-quotes")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByLabelText("Base unit")).toHaveValue("QAUNIT");
    expect(screen.getByLabelText("Quote currency")).toHaveValue("USD");
    const rate = screen.getByLabelText("Rate (1 base in quote currency)");
    expect(rate).toHaveFocus();

    // Register a new user-defined unit via Currencies panel
    await user.type(screen.getByLabelText("Unit / currency code"), "QACOIN");
    await user.clear(screen.getByLabelText("Decimal scale"));
    await user.type(screen.getByLabelText("Decimal scale"), "6");
    await user.click(screen.getByRole("button", { name: "Register unit" }));

    await waitFor(() => {
      expect(screen.getByTestId("currency-list")).toHaveTextContent("QACOIN (10^6)");
    });

    await user.type(rate, "100.125");
    await user.click(screen.getByRole("button", { name: "Add quote" }));

    await waitFor(() => {
      expect(screen.getByTestId("inv-tab-quotes")).toHaveTextContent("1");
    });

    // Switch back to Accounts tab to confirm converted balance & totals
    await user.click(screen.getByTestId("inv-tab-accounts"));

    await waitFor(() => {
      expect(screen.queryByTestId("inv-missing-quote-10")).not.toBeInTheDocument();
      expect(screen.getByTestId("inv-converted-10")).toHaveTextContent("$200.25");
      expect(screen.getByTestId("footer-visible-total")).toHaveTextContent("$800.25");
      expect(screen.getByTestId("footer-excluded-count")).toHaveTextContent("0");
    });

    // Update receivable counterparty
    const recRow = screen.getByTestId("inv-row-12");
    await user.type(within(recRow).getByLabelText(/Counterparty/i), "qa-verify-counterparty");
    await user.click(within(recRow).getByRole("button", { name: "Save counterparty" }));
    await waitFor(() => {
      expect(
        backend.calls.some(
          (c) =>
            c.command === "set_receivable_detail" &&
            (c.args?.req as { counterparty_name?: string })?.counterparty_name ===
              "qa-verify-counterparty",
        ),
      ).toBe(true);
    });

    // Mark expected inflow as received
    const inflowRow = screen.getByTestId("inv-row-11");
    await user.selectOptions(within(inflowRow).getByLabelText(/Inflow status/i), "received");
    await user.click(within(inflowRow).getByRole("button", { name: "Save inflow" }));

    await waitFor(() => {
      expect(within(inflowRow).getByTestId("inv-inflow-badge-11")).toHaveTextContent(
        "Received (excluded)",
      );
      expect(screen.getByTestId("footer-visible-total")).toHaveTextContent("$300.25");
    });
  });

  it("discards cancelled investment notes and shows saved edits in the collapsed snippet", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      accounts: [makeQaRow({
        id: 10, kind: "brokerage", name: "qa-verify-investment", notes: "qa-verify-original",
      })],
    });
    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Investments/i }));
    const row = within(await screen.findByTestId("inv-row-10"));
    for (const action of ["Escape", "Cancel"]) {
      expect(row.getByTestId("inv-notes-snippet-10")).toHaveTextContent("qa-verify-original");
      await user.click(row.getByRole("button", { name: "Edit notes" }));
      const input = row.getByTestId("account-notes-input-10");
      expect(input).toHaveValue("qa-verify-original");
      await user.type(input, "-discard");
      if (action === "Escape") await user.keyboard("{Escape}");
      else await user.click(row.getByRole("button", { name: "Cancel" }));
      expect(input).not.toBeInTheDocument();
    }
    expect(backend.calls.some((call) => call.command === "update_account_notes")).toBe(false);
    await user.click(row.getByRole("button", { name: "Edit notes" }));
    const input = row.getByTestId("account-notes-input-10");
    await user.clear(input);
    await user.type(input, "qa-verify-saved");
    await user.click(row.getByTestId("account-notes-save-10"));
    expect(await row.findByTestId("inv-notes-snippet-10")).toHaveTextContent("qa-verify-saved");
    expect(input).not.toBeInTheDocument();
  });

  it("auto-defaults business flag to true when an entity owner is selected unless manually toggled", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      people: [
        {
          id: 1,
          legal_name: "qa-verify-adult",
          preferred_name: "qa-verify-adult",
          kind: "adult",
          color: "#2D7FF9",
          relationship: null,
          archived: false,
        },
        {
          id: 2,
          legal_name: "qa-verify-llc",
          preferred_name: "qa-verify-llc",
          kind: "entity",
          color: "#00A878",
          relationship: "business",
          archived: false,
        },
      ],
    });

    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: "Add account" }));
    const dialog = await screen.findByRole("dialog");
    const ownerSelect = within(dialog).getByLabelText("Primary owner");
    const businessCheckbox = within(dialog).getByLabelText("Business account") as HTMLInputElement;

    // Adult primary owner -> business defaults false
    expect(businessCheckbox.checked).toBe(false);

    // Switch primary owner to entity -> auto-defaults true
    await user.selectOptions(ownerSelect, "2");
    await waitFor(() => {
      expect(businessCheckbox.checked).toBe(true);
    });

    // User manually unchecks -> respects manual override even if owner changes back and forth
    await user.click(businessCheckbox);
    expect(businessCheckbox.checked).toBe(false);
    await user.selectOptions(ownerSelect, "1");
    await user.selectOptions(ownerSelect, "2");
    expect(businessCheckbox.checked).toBe(false);
  });
});
