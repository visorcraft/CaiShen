import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Commit 8: Contributions & Limits screen", () => {
  it("seeds starter US limits with dismissible Check-these-numbers notice, shares owner-subtype room across two Roth IRAs, ignores employer/rollover in room math, saves over-limit entries with warning badges, enforces entity/account dropdown filters, and updates Retirement & Budget screens live", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      people: [
        {
          id: 1,
          legal_name: "qa-verify-adult-1",
          preferred_name: "qa-verify-adult-1",
          kind: "adult",
          color: "#2D7FF9",
          relationship: null,
          archived: false,
        },
        {
          id: 2,
          legal_name: "qa-verify-entity-llc",
          preferred_name: "qa-verify-entity-llc",
          kind: "entity",
          color: "#7B61FF",
          relationship: null,
          archived: false,
        },
      ],
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "500000",
          converted_balance_minor: "500000",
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
          name: "qa-verify-roth-a",
          kind: "retirement",
          subtype: "roth_ira",
          bucket: "retirement",
          balance_minor: "1500000",
          converted_balance_minor: "1500000",
          last_checked: "2026-11-26",
          staleness: "fresh",
          credit_limit_minor: null,
          annual_fee_minor: null,
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          is_joint: false,
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-roth-b",
          kind: "retirement",
          subtype: "roth_ira",
          bucket: "retirement",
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
          id: 4,
          name: "qa-verify-529",
          kind: "education",
          subtype: "529",
          bucket: "retirement",
          balance_minor: "800000",
          converted_balance_minor: "800000",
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

    // Open Contributions screen
    await user.click(await screen.findByRole("button", { name: /^Contributions/i }));
    await screen.findByTestId("contributions-screen");

    // 529 education room shows "No limit set" initially
    expect(screen.getByTestId("ctr-room-limit-1-4")).toHaveTextContent("No limit set");

    // 1. Seed starter US limits -> triggers "Check these numbers" notice
    await user.click(screen.getByTestId("ctr-seed-starter-btn"));
    const notice = await screen.findByTestId("ctr-starter-notice");
    expect(notice).toHaveTextContent("Check these numbers");

    // Dismiss starter notice
    await user.click(screen.getByTestId("ctr-starter-notice-dismiss"));
    await waitFor(() => {
      expect(screen.queryByTestId("ctr-starter-notice")).not.toBeInTheDocument();
    });

    // 2. Annual limits tab: Owner dropdown MUST exclude entities; allow editing custom/529 limit
    await user.click(screen.getByRole("tab", { name: /Annual limits/i }));
    const limitForm = await screen.findByTestId("ctr-limit-form");
    const ownerSelect = within(limitForm).getByLabelText("Owner");
    expect(within(ownerSelect).getByRole("option", { name: "qa-verify-adult-1" })).toBeInTheDocument();
    expect(
      within(ownerSelect).queryByRole("option", { name: "qa-verify-entity-llc" }),
    ).not.toBeInTheDocument();

    // Set custom $10,000 limit on 529 (subtype id 4)
    await user.selectOptions(within(limitForm).getByLabelText("Account subtype"), "4");
    await user.type(within(limitForm).getByLabelText("Annual limit amount"), "10000.00");
    await user.type(within(limitForm).getByLabelText("Note"), "State tax deduction cap");
    await user.click(within(limitForm).getByRole("button", { name: "Save limit" }));
    await waitFor(() => {
      expect(screen.getByTestId("ctr-banner")).toHaveTextContent(/529 Plan/);
    });

    // 3. Ledger entries tab: Account dropdown MUST strictly filter to retirement & education only
    await user.click(screen.getByRole("tab", { name: /Ledger entries/i }));
    const entryForm = await screen.findByTestId("ctr-entry-form");
    const acctSelect = within(entryForm).getByLabelText("Retirement / education account");
    expect(
      within(acctSelect).queryByRole("option", { name: /qa-verify-checking/i }),
    ).not.toBeInTheDocument();
    expect(within(acctSelect).getByRole("option", { name: /qa-verify-roth-a/i })).toBeInTheDocument();
    expect(within(acctSelect).getByRole("option", { name: /qa-verify-roth-b/i })).toBeInTheDocument();

    // Post $4,000 employee to Roth A
    await user.selectOptions(acctSelect, "2");
    await user.type(within(entryForm).getByLabelText("Amount"), "4000.00");
    await user.click(within(entryForm).getByRole("button", { name: "Save" }));
    await screen.findByTestId("ctr-entry-row-1");

    // Post $2,500 employee to Roth B (total = $6,500 / $7,000 -> 92.85% -> at_90_percent warning)
    await user.selectOptions(acctSelect, "3");
    await user.type(within(entryForm).getByLabelText("Amount"), "2500.00");
    await user.click(within(entryForm).getByRole("button", { name: "Save" }));
    await screen.findByTestId("ctr-entry-row-2");

    // Post $1,000 employer + $5,000 rollover to Roth A (must NOT consume shared employee room!)
    await user.selectOptions(acctSelect, "2");
    await user.selectOptions(within(entryForm).getByLabelText("Source"), "employer");
    await user.type(within(entryForm).getByLabelText("Amount"), "1000.00");
    await user.click(within(entryForm).getByRole("button", { name: "Save" }));
    await screen.findByTestId("ctr-entry-row-3");

    await user.selectOptions(acctSelect, "2");
    await user.selectOptions(within(entryForm).getByLabelText("Source"), "rollover");
    await user.type(within(entryForm).getByLabelText("Amount"), "5000.00");
    await user.click(within(entryForm).getByRole("button", { name: "Save" }));
    await screen.findByTestId("ctr-entry-row-4");

    // Verify Shared room tab: Roth IRA room (person 1, subtype 2) shows $6,500 used, $500 remaining,
    // 90%+ warning badge, employer $1,000, rollover $5,000, and separate per-account YTDs!
    await user.click(screen.getByRole("tab", { name: /Shared room/i }));
    expect(screen.getByTestId("ctr-room-emp-1-2")).toHaveTextContent("$6,500.00");
    expect(screen.getByTestId("ctr-room-rem-1-2")).toHaveTextContent("$500.00");
    expect(screen.getByTestId("ctr-room-er-1-2")).toHaveTextContent("$1,000.00");
    expect(screen.getByTestId("ctr-room-ro-1-2")).toHaveTextContent("$5,000.00");
    expect(screen.getByTestId("ctr-room-warn-1-2")).toHaveTextContent("90%+ of annual limit used");
    expect(screen.getByTestId("ctr-room-acc-2")).toHaveTextContent("Employee: $4,000.00");
    expect(screen.getByTestId("ctr-room-acc-3")).toHaveTextContent("Employee: $2,500.00");

    // Post an over-limit $1,000 employee entry to Roth B -> saves cleanly & shows over-limit warning!
    await user.click(screen.getByRole("tab", { name: /Ledger entries/i }));
    const entryForm2 = await screen.findByTestId("ctr-entry-form");
    await user.selectOptions(
      within(entryForm2).getByLabelText("Retirement / education account"),
      "3",
    );
    await user.selectOptions(within(entryForm2).getByLabelText("Source"), "employee");
    await user.type(within(entryForm2).getByLabelText("Amount"), "1000.00");
    await user.click(within(entryForm2).getByRole("button", { name: "Save" }));
    const overEntry = await screen.findByTestId("ctr-entry-row-5");
    expect(within(overEntry).getByTestId("ctr-entry-over-limit-5")).toHaveTextContent(
      "Over limit (saved)",
    );

    // Room now shows Over annual limit (-$500.00 remaining)
    await user.click(screen.getByRole("tab", { name: /Shared room/i }));
    expect(screen.getByTestId("ctr-room-warn-1-2")).toHaveTextContent("Over annual limit");
    expect(screen.getByTestId("ctr-room-rem-1-2")).toHaveTextContent("-$500.00");

    // 4. Verify live YTD & shared room propagate to Retirement & benefits AND Budget -> Facts & links
    await user.click(screen.getByRole("button", { name: /Retirement & benefits/i }));
    await waitFor(() => {
      expect(screen.getByTestId("ret-ytd-2")).toHaveTextContent("$4,000.00");
      expect(screen.getByTestId("ret-ytd-3")).toHaveTextContent("$3,500.00");
      expect(screen.getByTestId("ret-room-2")).toHaveTextContent("-$500.00");
      expect(screen.getByTestId("ret-room-3")).toHaveTextContent("-$500.00");
    });

    await user.click(screen.getByRole("button", { name: /^Budget/i }));
    await user.click(await screen.findByRole("tab", { name: /Facts & links/i }));
    const contribFact2 = await screen.findByTestId("contrib-fact-2");
    expect(contribFact2).toHaveTextContent("$4,000.00");
    expect(contribFact2).toHaveTextContent("$7,000.00");
    expect(contribFact2).toHaveTextContent("-$500.00");
    expect(contribFact2).toHaveTextContent("Over limit");
  });
});
