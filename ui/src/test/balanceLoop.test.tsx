import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Create-book validation gate, needs-review loop, secrets, and lock curtain", () => {
  it("keeps Create button disabled until passphrase >= 8 chars matches and loss box is checked, and never shows a keychain checkbox", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: false });

    render(<App client={backend.client} />);

    // Unlock tab must have NO keychain checkbox
    expect(screen.queryByText(/keychain/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Create new book" }));

    const createBtn = screen.getByRole("button", { name: "Create encrypted book" });
    expect(createBtn).toBeDisabled();
    expect(
      screen.getByText("Choose a password you won't forget - there is no recovery path."),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText("Book location"), "/tmp/qa-verify-book");
    await user.type(screen.getByLabelText("Passphrase"), "too-sht");
    await user.type(screen.getByLabelText("Confirm passphrase"), "too-sht");
    expect(createBtn).toBeDisabled();
    expect(screen.getByText("Passphrase must be at least 8 characters.")).toBeInTheDocument();

    // Fix length == 8, mismatch first
    await user.clear(screen.getByLabelText("Passphrase"));
    await user.clear(screen.getByLabelText("Confirm passphrase"));
    await user.type(screen.getByLabelText("Passphrase"), "pass1234");
    await user.type(screen.getByLabelText("Confirm passphrase"), "pass5678");
    expect(createBtn).toBeDisabled();

    // Match 8-char passphrase, still unchecked loss box -> still disabled
    await user.clear(screen.getByLabelText("Confirm passphrase"));
    await user.type(screen.getByLabelText("Confirm passphrase"), "pass1234");
    await waitFor(() => {
      expect(createBtn).toBeDisabled();
    });

    // Check loss acknowledgement -> enabled!
    await user.click(screen.getByRole("checkbox"));
    await waitFor(() => {
      expect(createBtn).toBeEnabled();
    });

    await user.click(createBtn);
    await waitFor(() => {
      expect(screen.getByTestId("setup-wizard")).toBeInTheDocument();
    });

    expect(backend.calls.some((c) => c.command === "create_book")).toBe(true);
  });

  it("completes needs-review balance set, confirm unchanged, and clear-to-unknown with live footer and snapshot", async () => {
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
          last_checked: "2026-10-01",
          staleness: "stale",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: null,
          converted_balance_minor: null,
          last_checked: null,
          staleness: "unknown",
        }),
      ],
    });

    render(<App client={backend.client} />);

    const cardRow = await screen.findByTestId("review-row-2");
    expect(within(cardRow).getByText("Unknown")).toBeInTheDocument();

    const checkingRow = screen.getByTestId("review-row-1");
    expect(within(checkingRow).getByText("Stale")).toBeInTheDocument();

    // Enter "$1,000.00" owed on the credit card and save
    const cardInput = within(cardRow).getByRole("textbox");
    await user.type(cardInput, "$1,000.00");
    await user.click(within(cardRow).getByRole("button", { name: "Save" }));

    // Checking $10,000 - Card $1,000 = $9,000 net worth!
    await waitFor(() => {
      expect(screen.getByTestId("snapshot-total")).toHaveTextContent("$9,000.00");
    });

    // Confirm unchanged on checking row sends confirm_unchanged with no amount
    const refreshedChecking = screen.getByTestId("review-row-1");
    await user.click(within(refreshedChecking).getByRole("button", { name: "Confirm unchanged" }));

    await waitFor(() => {
      expect(screen.getByText("All balances are up to date.")).toBeInTheDocument();
    });

    const confirmCall = backend.calls.find(
      (c) =>
        c.command === "save_balance" &&
        (c.args?.req as { edit?: { kind?: string } })?.edit?.kind === "confirm_unchanged",
    );
    expect(confirmCall).toBeDefined();

    // Switch to Register and clear card balance to unknown -> total returns to $10,000 and excluded rises to 1
    await user.click(screen.getByRole("button", { name: /Register/i }));
    await user.click(screen.getByRole("button", { name: "Expand register summary" }));
    const balCell = await screen.findByTestId("balance-cell-2");
    await user.dblClick(balCell);
    const editor = await screen.findByTestId("balance-editor-2");
    await user.clear(editor);
    fireEvent.keyDown(editor, { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByTestId("footer-excluded-count")).toHaveTextContent("1");
      expect(screen.getByTestId("snapshot-total")).toHaveTextContent("$10,000.00");
    });
  });

  it("reveals secrets, displays auto-clear AND manual-clear clipboard notices, and wipes secrets on lock behind privacy curtain", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, autoClearSupported: true });

    render(<App client={backend.client} />);

    const cardRow = await screen.findByTestId("review-row-2");
    await user.click(within(cardRow).getByRole("button", { name: "Details" }));

    const drawer = await screen.findByTestId("row-detail-drawer");
    expect(within(drawer).getByTestId("secret-login-password")).toHaveTextContent("••••••••");

    // Reveal login password
    const revealButtons = within(drawer).getAllByRole("button", { name: "Reveal" });
    await user.click(revealButtons[0]!);
    await waitFor(() => {
      expect(within(drawer).getByTestId("secret-login-password")).toHaveTextContent(
        "qa-verify-secret-pw",
      );
    });

    // Copy with OS auto-clear supported
    const copyButtons = within(drawer).getAllByRole("button", { name: "Copy" });
    await user.click(copyButtons[0]!);
    await waitFor(() => {
      expect(within(drawer).getByTestId("clipboard-notice")).toHaveTextContent(
        "Clipboard will clear automatically in 30 seconds",
      );
    });

    // Copy when OS cannot auto-clear -> explicit warning shown
    backend.setAutoClearSupported(false);
    await user.click(copyButtons[1]!);
    await waitFor(() => {
      expect(within(drawer).getByTestId("clipboard-notice")).toHaveTextContent(
        "cannot clear the clipboard automatically after 30 seconds",
      );
    });

    // Close drawer, click Lock book -> calls lock_book, shows privacy curtain, clears secrets & rows
    await user.click(within(drawer).getByRole("button", { name: "Close details" }));
    await user.click(screen.getByRole("button", { name: "Lock book" }));

    const curtain = await screen.findByTestId("lock-privacy-curtain");
    expect(curtain).toBeInTheDocument();
    expect(screen.queryByText("qa-verify-secret-pw")).not.toBeInTheDocument();
    expect(screen.queryByText("qa-verify-card")).not.toBeInTheDocument();
    expect(backend.calls.some((c) => c.command === "lock_book")).toBe(true);

    // Proceed to unlock screen
    await user.click(within(curtain).getByRole("button", { name: "Enter passphrase to unlock" }));
    expect(await screen.findByRole("button", { name: "Unlock book" })).toBeInTheDocument();
  });

  it("removes rows from Needs review immediately on Confirm unchanged (Unknown) and Clear to unknown (Stale)", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-stale-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "250000",
          converted_balance_minor: "250000",
          last_checked: "2026-10-01",
          staleness: "stale",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-unknown-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: null,
          converted_balance_minor: null,
          last_checked: null,
          staleness: "unknown",
        }),
      ],
    });

    render(<App client={backend.client} />);

    // Both rows start in Needs review.
    const unknownRow = await screen.findByTestId("review-row-2");
    expect(within(unknownRow).getByText("Unknown")).toBeInTheDocument();
    const staleRow = screen.getByTestId("review-row-1");
    expect(within(staleRow).getByText("Stale")).toBeInTheDocument();
    expect(screen.getByTestId("review-count-badge")).toHaveTextContent("2");

    // 1. Click "Confirm unchanged" on the Unknown row -> row disappears from Needs review immediately!
    await user.click(within(unknownRow).getByRole("button", { name: "Confirm unchanged" }));
    await waitFor(() => {
      expect(screen.queryByTestId("review-row-2")).not.toBeInTheDocument();
      expect(screen.getByTestId("review-row-1")).toBeInTheDocument();
      expect(screen.getByTestId("review-count-badge")).toHaveTextContent("1");
      expect(screen.getByTestId("nav-count-needs-review")).toHaveTextContent("1");
    });

    // 2. Click "Clear to unknown" on the Stale row -> row disappears from Needs review immediately!
    await user.click(
      within(screen.getByTestId("review-row-1")).getByRole("button", { name: "Clear to unknown" }),
    );
    await waitFor(() => {
      expect(screen.queryByTestId("review-row-1")).not.toBeInTheDocument();
      expect(screen.getByText("All balances are up to date.")).toBeInTheDocument();
      expect(screen.getByTestId("review-count-badge")).toHaveTextContent("0");
      expect(screen.getByTestId("nav-count-needs-review")).toHaveTextContent("0");
    });

    // Register still shows BOTH accounts with blank/unknown balances and Unknown staleness badges.
    await user.click(screen.getByRole("button", { name: /^Register/i }));
    await screen.findByTestId("balance-cell-1");
    expect(screen.getByTestId("balance-cell-1")).toHaveTextContent("-");
    expect(screen.getByTestId("balance-cell-2")).toHaveTextContent("-");
    expect(document.getElementById("register-cell-1-staleness")).toHaveTextContent("Unknown");
    expect(document.getElementById("register-cell-2-staleness")).toHaveTextContent("Unknown");
  });

  it("populates all 17 left-sidebar badge counts immediately on unlock without clicking any other tab", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-sb-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "500000",
          converted_balance_minor: "500000",
          last_checked: "2026-10-01",
          staleness: "stale",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
        makeQaRow({
          id: 2,
          name: "qa-sb-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: null,
          converted_balance_minor: null,
          last_checked: null,
          staleness: "unknown",
          annual_fee_minor: null,
        }),
        makeQaRow({
          id: 3,
          name: "qa-sb-brokerage",
          kind: "brokerage",
          bucket: "invested",
          balance_minor: "1000000",
          converted_balance_minor: "1000000",
          last_checked: "2026-11-26",
          staleness: "fresh",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
        makeQaRow({
          id: 4,
          name: "qa-sb-ira",
          kind: "retirement",
          subtype: "roth_ira",
          bucket: "retirement",
          balance_minor: "800000",
          converted_balance_minor: "800000",
          last_checked: "2026-11-26",
          staleness: "fresh",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
        makeQaRow({
          id: 5,
          name: "qa-sb-loan",
          kind: "loan",
          subtype: "mortgage",
          bucket: "liability",
          balance_minor: "20000000",
          converted_balance_minor: "20000000",
          last_checked: "2026-11-26",
          staleness: "fresh",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
        makeQaRow({
          id: 6,
          name: "qa-sb-closed",
          kind: "checking",
          bucket: "cash",
          closed_on: "2026-09-01",
          balance_minor: "0",
          converted_balance_minor: "0",
          last_checked: "2026-09-01",
          staleness: "stale",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
      ],
      properties: [
        {
          id: 1,
          nickname: "qa-sb-home",
          kind: "primary_residence",
          street: null,
          locality: null,
          region: null,
          postal_code: null,
          country: null,
          acquired_on: "2024-01-01",
          closed_on: null,
          value_minor: "50000000",
          value_as_of: "2026-11-01",
          value_basis: null,
          hoa_amount_minor: null,
          hoa_cadence: null,
          property_tax_amount_minor: null,
          property_tax_cadence: null,
          linked_loan_id: 5,
          linked_loan_name: "qa-sb-loan",
          linked_loan_balance_minor: "20000000",
          linked_policy_id: null,
          equity_minor: "30000000",
          bucket: "real_estate",
          counts_toward_net_worth: true,
          business: false,
          notes: null,
          version: 1,
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          primary_owner_color: "#2D7FF9",
          is_joint: false,
        },
      ],
      policies: [
        {
          id: 1,
          policy_type: "home",
          carrier_name: "qa-carrier",
          has_policy_number: false,
          premium_amount_minor: "120000",
          premium_cadence: "annual",
          autopay: true,
          pay_from_account_id: null,
          pay_from_account_name: null,
          renewal_date: null,
          next_premium_on: null,
          linked_property_id: 1,
          linked_property_nickname: "qa-sb-home",
          cash_value_minor: null,
          cash_value_as_of: null,
          cash_value_bucket: "other_asset",
          cash_value_counts_toward_net_worth: false,
          no_autopay_warning: false,
          business: false,
          login_id: null,
          login_url: null,
          login_username: null,
          notes: null,
          version: 1,
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          primary_owner_color: "#2D7FF9",
          is_joint: false,
          linked_vehicle_ids: [],
          coverages: [],
          beneficiaries: [],
        },
      ],
      vehicles: [
        {
          id: 1,
          nickname: "qa-sb-car",
          owner_person_id: 1,
          owner_name: "qa-verify-adult-1",
          owner_color: "#2D7FF9",
          year: 2024,
          make: "Honda",
          model: "Civic",
          has_vin: false,
          plate: null,
          plate_region: null,
          current_odometer_miles: 12000,
          current_odometer_as_of: "2026-11-01",
          value_minor: null,
          value_as_of: null,
          bucket: "other_asset",
          counts_toward_net_worth: false,
          business: false,
          notes: null,
          version: 1,
          linked_policy_ids: [],
          warranties: [],
        },
      ],
      snapshots: [
        {
          id: 1,
          as_of: "2026-11-01",
          origin: "computed",
          revised: false,
          include_entities: true,
          unallocated_minor: "0",
          buckets: [],
          total_minor: "32300000",
          gaps: [],
        },
      ],
    });

    await backend.client.createBudgetLine({
      name: "qa-sb-internet",
      amount_minor: "7500",
      amount_kind: "fixed",
      cadence: "monthly",
      category: "utilities",
      autopay: true,
      included: true,
    });
    await backend.client.addContributionEntry({
      account_id: 4,
      contributed_on: "2026-04-10",
      tax_year: 2026,
      amount_minor: "250000",
      source: "employee",
    });
    await backend.client.createTaxYear({
      year: 2026,
      person_id: 1,
      label: "Federal",
      seed_us_quarterly: false,
    });
    await backend.client.createLoyaltyProgram({
      name: "qa-sb-miles",
      kind: "airline",
      unit: "miles",
      primary_owner_id: 1,
      additional_owner_ids: [],
      linked_account_ids: [],
    });
    await backend.client.createIdentityDocument({
      person_id: 1,
      doc_type: "passport",
      issuing_region: "US",
      expires_on: "2026-12-15",
    });
    await backend.client.addCreditScore({
      person_id: 1,
      bureau: "Experian",
      score: 790,
      recorded_on: "2026-11-01",
    });

    const beforeRender = backend.calls.length;
    render(<App client={backend.client} />);

    // Wait for initial unlock core load (WITHOUT clicking any other tab!).
    await waitFor(() => {
      expect(screen.getByTestId("nav-count-needs-review")).toHaveTextContent("2");
      expect(screen.getByTestId("nav-count-net-worth")).toHaveTextContent("1");
      expect(screen.getByTestId("nav-count-register")).toHaveTextContent("5");
      expect(screen.getByTestId("nav-count-credit-cards")).toHaveTextContent("1");
      expect(screen.getByTestId("nav-count-bank-accounts")).toHaveTextContent("1");
      expect(screen.getByTestId("nav-count-investments")).toHaveTextContent("1");
      expect(screen.getByTestId("nav-count-retirement")).toHaveTextContent("1");
      expect(screen.getByTestId("nav-count-education")).toHaveTextContent("0");
      expect(screen.getByTestId("nav-count-benefits")).toHaveTextContent("0");
      expect(screen.getByTestId("nav-count-assets-property")).toHaveTextContent("3");
      expect(screen.getByTestId("nav-count-insurance")).toHaveTextContent("1");
      expect(screen.getByTestId("nav-count-budget")).toHaveTextContent("1");
      expect(screen.getByTestId("nav-count-contributions")).toHaveTextContent("1");
      expect(screen.getByTestId("nav-count-tax")).toHaveTextContent("1");
      expect(screen.getByTestId("nav-count-loyalty")).toHaveTextContent("1");
      expect(screen.getByTestId("nav-count-identity")).toHaveTextContent("2");
      expect(screen.getByTestId("nav-count-agenda")).toHaveTextContent("1");
    });

    // Confirm lazy screen IPCs were NOT eagerly loaded on unlock.
    const unlockCommands = backend.calls.slice(beforeRender).map((c) => c.command);
    expect(unlockCommands).toContain("get_nav_counts");
    expect(unlockCommands).not.toContain("list_investments");
    expect(unlockCommands).not.toContain("get_budget_view");
    expect(unlockCommands).not.toContain("list_policies");
    expect(unlockCommands).not.toContain("list_tax_years");
  });
});
