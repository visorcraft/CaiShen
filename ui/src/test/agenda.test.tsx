import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Commit 12: Agenda screen, lead times, and OS notification mirroring", () => {
  it("renders derived agenda items chronologically, excludes stale balances & loyalty expirations, filters by person/category, mirrors OS notifications, and applies updated lead times", async () => {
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
          balance_minor: "1000000",
          converted_balance_minor: "1000000",
          last_checked: "2026-08-01",
          staleness: "stale",
          credit_limit_minor: null,
          annual_fee_minor: null,
          notes: "expires 2026-12-01 in prose note only",
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          is_joint: false,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-rewards-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "250000",
          converted_balance_minor: "250000",
          last_checked: "2026-11-26",
          staleness: "fresh",
          credit_limit_minor: "1000000",
          annual_fee_minor: "10000",
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          is_joint: false,
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-promo-savings",
          kind: "savings",
          bucket: "cash",
          balance_minor: "500000",
          converted_balance_minor: "500000",
          last_checked: "2026-11-26",
          staleness: "fresh",
          credit_limit_minor: null,
          annual_fee_minor: null,
          owner_ids: [2],
          owner_names: ["qa-verify-adult-2"],
          is_joint: false,
        }),
        makeQaRow({
          id: 4,
          name: "qa-verify-ira",
          kind: "retirement",
          subtype: "roth_ira",
          bucket: "retirement",
          balance_minor: "2000000",
          converted_balance_minor: "2000000",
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

    // Seed real book records across every SPEC §18 agenda source
    await backend.client.createIdentityDocument({
      person_id: 1,
      doc_type: "driver_license",
      issuing_region: "WA",
      expires_on: "2027-01-15", // +50 days (inside default 180d)
    });
    await backend.client.createIdentityDocument({
      person_id: 2,
      doc_type: "passport",
      issuing_region: "US",
      expires_on: "2028-06-01", // +553 days (outside 180d)
    });

    await backend.client.createPolicy({
      policy_type: "auto",
      carrier_name: "qa-verify-insurer",
      primary_owner_id: 1,
      premium_amount_minor: "120000",
      premium_cadence: "semiannual",
      autopay: false,
      no_autopay_warning: true,
      next_premium_on: "2026-12-05", // +9 days (manual_premium_due <= 21d)
      renewal_date: "2026-12-20", // +24 days (policy_renewal <= 45d)
    });
    // Manual policy WITHOUT next_premium_on must never emit manual_premium_due
    await backend.client.createPolicy({
      policy_type: "umbrella",
      carrier_name: "qa-verify-no-date-insurer",
      primary_owner_id: 2,
      autopay: false,
      no_autopay_warning: true,
      next_premium_on: null,
      renewal_date: "2027-08-01",
    });

    const vehicle = await backend.client.createVehicle({
      nickname: "qa-verify-sedan",
      owner_person_id: 2,
      make: "QA",
      model: "Sedan",
      year: 2024,
    });
    await backend.client.addVehicleOdometer({
      vehicle_id: vehicle.id,
      as_of: "2026-11-26",
      miles: 35400,
    });
    await backend.client.setVehicleWarranties({
      vehicle_id: vehicle.id,
      warranties: [
        {
          name: "qa-verify-bumper",
          end_date: "2027-01-10", // +45 days (<= 60d)
          mileage_cap: 36000, // 600 mi remaining (< 1000 mi)
        },
      ],
    });

    await backend.client.setCardExtras({
      account_id: 2,
      network: "Visa",
      product: "QA Rewards",
      promo_apr_ends_on: "2026-12-15", // +19d
      signup_bonus_status: "in_progress",
      signup_bonus_spend_required_minor: "400000",
      signup_bonus_deadline: "2026-12-10", // +14d
      signup_bonus_reward_text: "60,000 pts",
      annual_fee_due_on: "2026-12-30", // +34d
    });

    await backend.client.setCashAccountExtras({
      account_id: 3,
      promo_text: "5.00% promo APY",
      promo_ends_on: "2026-12-18", // +22d
    });

    const taxYear = await backend.client.createTaxYear({
      year: 2026,
      person_id: 1,
      label: "qa-verify-fed",
      seed_us_quarterly: false,
    });
    await backend.client.addTaxInstallment({
      tax_year_id: taxYear.id,
      period_label: "Q4",
      due_date: "2026-12-10", // +14d (<= 21d)
      amount_due_minor: "250000",
    });

    await backend.client.createService({
      name: "qa-verify-electric",
      provider_name: "qa-verify-grid",
      rate_lock_ends_on: "2027-01-05", // +40d (<= 60d)
    });

    // Contribution room at 90% ($6,300 / $7,000)
    await backend.client.upsertContributionLimit({
      person_id: 1,
      subtype_id: 2, // roth_ira
      tax_year: 2026,
      limit_amount_minor: "700000",
    });
    await backend.client.addContributionEntry({
      account_id: 4,
      contributed_on: "2026-11-20",
      tax_year: 2026,
      amount_minor: "630000",
      source: "employee",
    });

    // Loyalty program expiring in 5 days - MUST NEVER enter Agenda or notifications!
    await backend.client.createLoyaltyProgram({
      name: "qa-verify-airline-miles",
      kind: "airline",
      unit: "miles",
      primary_owner_id: 1,
      next_expiration_on: "2026-12-01",
      next_expiration_amount: "50000",
    });

    render(<App client={backend.client} />);

    // Open Reminders screen
    await user.click(await screen.findByRole("button", { name: /^Reminders/i }));
    await screen.findByTestId("agenda-screen");

    // Policy exclusion note is available on demand.
    expect(screen.queryByTestId("ag-exclusion-note")).not.toBeInTheDocument();
    const info = screen.getByRole("button", { name: "About reminder exclusions" });
    expect(info).toHaveTextContent("?");
    expect(info).toHaveAttribute("aria-expanded", "false");
    await user.click(info);
    expect(info).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("ag-exclusion-note")).toHaveTextContent(
      /Stale balances remain in Needs review/i,
    );

    await user.keyboard("{Escape}");
    expect(info).toHaveFocus();
    expect(screen.queryByTestId("ag-exclusion-note")).not.toBeInTheDocument();
    await user.click(info);
    await user.click(screen.getByRole("heading", { name: "Reminders" }));
    expect(info).toHaveAttribute("aria-expanded", "false");

    const list = screen.getByTestId("ag-list");

    // Expected derived agenda items present (11 total)
    expect(within(list).getByTestId("ag-item-manual_premium_due:1")).toHaveTextContent(
      "$1,200.00",
    );
    expect(within(list).getByTestId("ag-item-signup_bonus_deadline:2")).toHaveTextContent(
      "$4,000.00",
    );
    expect(within(list).getByTestId("ag-item-tax_installment_due:1")).toHaveTextContent(
      "$2,500.00",
    );
    expect(within(list).getByTestId("ag-item-promo_rate_end:2")).toBeInTheDocument();
    expect(within(list).getByTestId("ag-item-promo_rate_end:3")).toBeInTheDocument();
    expect(within(list).getByTestId("ag-item-policy_renewal:1")).toBeInTheDocument();
    expect(within(list).getByTestId("ag-item-annual_fee_due:2")).toHaveTextContent("$100.00");
    expect(within(list).getByTestId("ag-item-rate_lock_end:1")).toHaveTextContent(
      "qa-verify-electric",
    );
    expect(within(list).getByTestId("ag-item-warranty_date:1")).toBeInTheDocument();
    expect(within(list).getByTestId("ag-item-warranty_mileage:1")).toHaveTextContent(
      "600 mi remaining",
    );
    expect(within(list).getByTestId("ag-item-document_expiration:1")).toBeInTheDocument();
    expect(
      within(list).getByTestId("ag-item-contribution_room_90:1:2:2026"),
    ).toHaveTextContent("90% of limit used");
    expect(
      within(list).getByTestId("ag-item-contribution_room_90:1:2:2026"),
    ).toHaveTextContent("$700.00");

    // Strictly excluded items NEVER appear in Agenda:
    // - stale balance account + prose note
    // - loyalty program next_expiration_on
    // - far-out passport (+553d)
    // - manual policy without next_premium_on
    expect(list).not.toHaveTextContent("qa-verify-stale-checking");
    expect(list).not.toHaveTextContent("qa-verify-airline-miles");
    expect(list).not.toHaveTextContent("qa-verify-no-date-insurer");
    expect(within(list).queryByTestId("ag-item-document_expiration:2")).not.toBeInTheDocument();

    // OS notification sync mirrored automatically on unlock (default ON)
    expect(screen.getByTestId("ag-notif-status")).toHaveTextContent("OS notifications: On");
    expect(
      backend.calls.some((c) => c.command === "sync_agenda_notifications"),
    ).toBe(true);

    // Person filter chip: adult-2 sees promo savings & vehicle warranties, NOT adult-1's doc or card
    const chips = screen.getByTestId("ag-person-chips");
    await user.click(within(chips).getByRole("button", { name: "qa-verify-adult-2" }));
    expect(within(list).getByTestId("ag-item-promo_rate_end:3")).toBeInTheDocument();
    expect(within(list).getByTestId("ag-item-warranty_mileage:1")).toBeInTheDocument();
    expect(within(list).queryByTestId("ag-item-document_expiration:1")).not.toBeInTheDocument();

    // Reset person chip & filter by Category = Tax installment due
    await user.click(within(chips).getByRole("button", { name: "All people" }));
    await user.selectOptions(screen.getByTestId("ag-kind-filter"), "tax_installment_due");
    expect(within(list).getByTestId("ag-item-tax_installment_due:1")).toBeInTheDocument();
    expect(within(list).queryByTestId("ag-item-document_expiration:1")).not.toBeInTheDocument();
    await user.selectOptions(screen.getByTestId("ag-kind-filter"), "all");

    // Switch to Lead times & notifications settings tab
    await user.click(screen.getByRole("tab", { name: /Lead times & notifications/i }));
    const form = await screen.findByTestId("ag-settings-form");

    // Tighten document_expiry_days from 180 -> 30 (removes +50d driver's license) & toggle OS notifications OFF
    const docDaysInput = within(form).getByLabelText("Document expiration (days)");
    await user.clear(docDaysInput);
    await user.type(docDaysInput, "30");
    await user.click(within(form).getByLabelText("Mirror reminders to OS notifications"));
    await user.click(within(form).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByTestId("ag-notif-status")).toHaveTextContent("OS notifications: Off");
    });

    // Manual sync reports notifications disabled
    await user.click(screen.getByTestId("ag-sync-notifications-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("ag-notif-sync-summary")).toHaveTextContent(
        /OS notifications are turned off/i,
      );
    });

    // Return to list tab: +50d document expiration is now filtered out by the 30-day lead time!
    await user.click(screen.getByRole("tab", { name: /Upcoming & overdue/i }));
    await waitFor(() => {
      expect(screen.queryByTestId("ag-item-document_expiration:1")).not.toBeInTheDocument();
    });
    expect(screen.getByTestId("ag-item-tax_installment_due:1")).toBeInTheDocument();
  });
});
