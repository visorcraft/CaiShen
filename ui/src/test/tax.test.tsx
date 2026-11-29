import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Commit 9: Tax Payments, Pinned Links & Budget Tax Link", () => {
  it("seeds US quarterly installments with unknown amount_due (not settled), separates processor fees from net tax paid, tracks year_credit instead of negative remainder, masks/reveals/locks confirmation & EFT numbers, filters payment method accounts, and surfaces pinned links & remaining due on Budget without overwriting line amount", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "1000000",
          converted_balance_minor: "1000000",
          last_checked: "2026-11-26",
          staleness: "fresh",
          credit_limit_minor: null,
          annual_fee_minor: null,
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          is_joint: false,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "-100000",
          converted_balance_minor: "-100000",
          last_checked: "2026-11-26",
          staleness: "fresh",
          credit_limit_minor: "500000",
          annual_fee_minor: "0",
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          is_joint: false,
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-brokerage",
          kind: "brokerage",
          bucket: "invested",
          balance_minor: "2500000",
          converted_balance_minor: "2500000",
          last_checked: "2026-11-26",
          staleness: "fresh",
          credit_limit_minor: null,
          annual_fee_minor: null,
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          is_joint: false,
        }),
      ],
    });

    render(<App client={backend.client} />);

    // Open Tax payments screen
    await user.click(await screen.findByRole("button", { name: /^Tax payments/i }));
    await screen.findByTestId("tax-screen");

    // 1. Create 2026 household tax year with US quarterly installments seeded (default checked)
    const createForm = screen.getByTestId("tax-create-year-form");
    await user.click(within(createForm).getByRole("button", { name: "Create tax year" }));

    // Verify Q1..Q4 start with amount_due = Unknown and Not settled (NEVER $0 or Settled!)
    const q1 = await screen.findByTestId("tax-inst-row-1");
    expect(within(q1).getByTestId("tax-inst-due-1")).toHaveTextContent("Unknown");
    expect(within(q1).getByTestId("tax-inst-status-1")).toHaveTextContent("Not settled");
    expect(screen.getByTestId("tax-summary-total-due")).toHaveTextContent("Unknown");
    expect(screen.getByTestId("tax-summary-remaining")).toHaveTextContent("Unknown");

    const addForm = within(screen.getByTestId("tax-inst-form"));
    const addPeriod = addForm.getByLabelText("Period label");
    await user.type(addPeriod, "qa-verify-add-draft");

    await user.click(within(q1).getByRole("button", { name: "Edit" }));
    const firstEditor = within(q1).getByTestId("tax-inst-edit-form-1");
    const editPeriod = within(firstEditor).getByLabelText("Period label");
    expect(editPeriod).toHaveFocus();
    await user.type(editPeriod, " qa-verify-cancel-draft");
    await user.keyboard("{Escape}");
    expect(firstEditor).not.toBeInTheDocument();
    expect(q1).not.toHaveTextContent("qa-verify-cancel-draft");

    await user.click(within(q1).getByRole("button", { name: "Edit" }));
    const reopenedEditor = within(q1).getByTestId("tax-inst-edit-form-1");
    await user.click(within(reopenedEditor).getByRole("button", { name: "Cancel" }));
    expect(reopenedEditor).not.toBeInTheDocument();
    expect(addPeriod).toHaveValue("qa-verify-add-draft");

    // Set known amount due on all 4 installments ($1,000 each -> $4,000 total due)
    for (const instId of [1, 2, 3, 4]) {
      const row = screen.getByTestId(`tax-inst-row-${instId}`);
      await user.click(within(row).getByRole("button", { name: "Edit" }));
      const instForm = within(row).getByTestId(`tax-inst-edit-form-${instId}`);
      await user.clear(within(instForm).getByLabelText("Amount due (leave blank if unknown)"));
      await user.type(within(instForm).getByLabelText("Amount due (leave blank if unknown)"), "1000.00");
      await user.click(within(instForm).getByRole("button", { name: "Save" }));
      await waitFor(() => {
        expect(screen.getByTestId(`tax-inst-due-${instId}`)).toHaveTextContent("$1,000.00");
      });
    }
    expect(addPeriod).toHaveValue("qa-verify-add-draft");
    expect(addForm.getByLabelText("Amount due (leave blank if unknown)")).toHaveValue("");
    expect(screen.getByTestId("tax-summary-total-due")).toHaveTextContent("$4,000.00");
    expect(screen.getByTestId("tax-summary-remaining")).toHaveTextContent("$4,000.00");

    // 2. Switch to Payments tab: verify Method account filters out brokerage (cash & card only)
    await user.click(screen.getByRole("tab", { name: /Payments/i }));
    const payForm = await screen.findByTestId("tax-pay-form");
    const methodSelect = within(payForm).getByLabelText("Payment method account");
    expect(within(methodSelect).getByRole("option", { name: "qa-verify-checking" })).toBeInTheDocument();
    expect(within(methodSelect).getByRole("option", { name: "qa-verify-card" })).toBeInTheDocument();
    expect(
      within(methodSelect).queryByRole("option", { name: "qa-verify-brokerage" }),
    ).not.toBeInTheDocument();

    // Record unlinked tax paid $4,500 with $100 processor fee ON TOP -> IRS credit $4,500, Total Charged $4,600 (> $4,000 due -> $500 year credit, Q4 remainder $0 not -$500!)
    await user.type(within(payForm).getByLabelText("Tax paid (IRS)"), "4500.00");
    await user.type(
      within(payForm).getByLabelText("Processor fee (added on top, does not reduce IRS credit)"),
      "100.00",
    );
    await user.selectOptions(methodSelect, "2");
    await user.type(within(payForm).getByLabelText("Processor name"), "QA PayUSATax");
    await user.type(
      within(payForm).getByLabelText("Set or update confirmation number"),
      "CONF-SECRET-9900",
    );
    await user.type(within(payForm).getByLabelText("Set or update EFT number"), "EFT-SECRET-4400");
    await user.click(within(payForm).getByRole("button", { name: "Save" }));

    const payRow = await screen.findByTestId("tax-pay-row-1");
    expect(within(payRow).getByTestId("tax-pay-amount-1")).toHaveTextContent("$4,500.00");
    expect(within(payRow).getByTestId("tax-pay-fee-1")).toHaveTextContent("$100.00");
    expect(within(payRow).getByTestId("tax-pay-total-1")).toHaveTextContent("$4,600.00");
    expect(within(payRow).getByTestId("tax-pay-net-1")).toHaveTextContent("$4,500.00");
    expect(within(payRow).getByTestId("tax-pay-conf-1")).toHaveTextContent("••••••••");
    expect(within(payRow).getByTestId("tax-pay-eft-1")).toHaveTextContent("••••••••");

    // Reveal confirmation number
    await user.click(within(payRow).getByTestId("reveal-tax-conf-1"));
    await waitFor(() => {
      expect(within(payRow).getByTestId("tax-pay-conf-1")).toHaveTextContent("CONF-SECRET-9900");
    });

    // Summary reflects net $4,500, fee $100 separate, remaining $0, year credit $500!
    expect(screen.getByTestId("tax-summary-net-paid")).toHaveTextContent("$4,500.00");
    expect(screen.getByTestId("tax-summary-fees")).toHaveTextContent("$100.00");
    expect(screen.getByTestId("tax-summary-remaining")).toHaveTextContent("$0.00");
    expect(screen.getByTestId("tax-summary-credit")).toHaveTextContent("$500.00");

    // Verify Q4 remainder is $0.00 (never negative) and Settled
    await user.click(screen.getByRole("tab", { name: /Installments/i }));
    expect(screen.getByTestId("tax-inst-rem-4")).toHaveTextContent("$0.00");
    expect(screen.getByTestId("tax-inst-status-4")).toHaveTextContent("Settled");

    // 3. Add a Pinned Link (1098-T college portal)
    await user.click(screen.getByRole("tab", { name: /Pinned links/i }));
    const linkForm = await screen.findByTestId("tax-link-form");
    await user.type(within(linkForm).getByLabelText("Link label"), "qa-verify-1098t-portal");
    await user.type(within(linkForm).getByLabelText("URL"), "https://qa-verify-1098t.example.com");
    await user.click(within(linkForm).getByRole("button", { name: "Save" }));
    await screen.findByTestId("tax-pinned-link-1");

    // 4. Switch to Budget: link a $750/mo budget line to tax_year 2026 -> shows remaining due & months left without changing $750/mo, AND pinned link surfaces in Budget Links panel!
    await user.click(screen.getByRole("button", { name: /^Budget/i }));
    const bgtForm = await screen.findByTestId("budget-line-form");
    await user.type(within(bgtForm).getByLabelText("Line name"), "qa-verify-est-tax");
    await user.type(within(bgtForm).getByLabelText("Amount"), "750.00");
    await user.selectOptions(within(bgtForm).getByLabelText("Linked source type"), "tax_year");
    await user.type(within(bgtForm).getByLabelText("Linked tax year"), "2026");
    await user.click(within(bgtForm).getByRole("button", { name: "Save" }));

    const bgtRow = await screen.findByTestId("budget-line-row-1");
    expect(within(bgtRow).getByTestId("budget-line-monthly-1")).toHaveTextContent("$750.00");
    expect(within(bgtRow).getByTestId("budget-line-tax-summary-1")).toHaveTextContent("$0.00");
    expect(within(bgtRow).getByTestId("budget-line-tax-summary-1")).toHaveTextContent(/2 months left/);

    await user.click(screen.getByText(/Housing facts, contributions & quick links/i));
    expect(await screen.findByTestId("budget-links-panel")).toHaveTextContent(
      "qa-verify-1098t-portal",
    );

    // 5. Lock book -> revealed tax confirmation secret must be wiped
    await user.click(screen.getByRole("button", { name: "Lock book" }));
    await screen.findByText("Book locked");
    expect(screen.queryByText("CONF-SECRET-9900")).not.toBeInTheDocument();
  });
});
