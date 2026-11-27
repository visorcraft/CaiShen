import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Commit 2: Retirement, Education & Benefits screen", () => {
  it("manages retirement/education custodian, secret account number reveal/copy, beneficiaries, custom subtypes, and non-balance benefits records", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      people: [
        {
          id: 1,
          legal_name: "qa-verify-parent",
          preferred_name: "qa-verify-parent",
          kind: "adult",
          color: "#2D7FF9",
          relationship: null,
          archived: false,
        },
        {
          id: 2,
          legal_name: "qa-verify-child",
          preferred_name: "qa-verify-child",
          kind: "minor",
          color: "#00A878",
          relationship: "child",
          archived: false,
        },
      ],
      accounts: [
        makeQaRow({
          id: 20,
          name: "qa-verify-529-plan",
          kind: "education",
          subtype: "529",
          bucket: "retirement",
          balance_minor: "250000", // $2,500.00
          converted_balance_minor: "250000",
          staleness: "fresh",
          last_checked: "2026-11-26",
          owner_ids: [2],
          owner_names: ["qa-verify-child"],
          primary_owner_color: "#00A878",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
      ],
    });

    render(<App client={backend.client} />);

    // Navigate to Education screen (529 & education accounts live here)
    await user.click(await screen.findByRole("button", { name: /^Education/i }));

    const eduRow = await screen.findByTestId("edu-acct-row-20");
    expect(eduRow).toHaveTextContent("Retirement");
    expect(eduRow).toHaveTextContent("529 Plan");
    expect(eduRow).toHaveTextContent("$0.00");

    // Set custodian, secret account number, last4, and employer contributions flag
    await user.selectOptions(within(eduRow).getByLabelText(/Custodian/i), "1");
    await user.type(
      within(eduRow).getByLabelText(/Set or update account number/i),
      "QA-SECRET-529-9999",
    );
    await user.clear(within(eduRow).getByLabelText(/Last 4/i));
    await user.type(within(eduRow).getByLabelText(/Last 4/i), "9999");
    await user.click(within(eduRow).getByRole("button", { name: "Save details" }));

    await waitFor(() => {
      expect(eduRow).toHaveTextContent("qa-verify-parent");
      expect(within(eduRow).getByTestId("edu-acct-number-20")).toHaveTextContent("••••••••");
    });

    // Reveal & copy secret account number
    await user.click(within(eduRow).getByRole("button", { name: "Reveal" }));
    await waitFor(() => {
      expect(within(eduRow).getByTestId("edu-acct-number-20")).toHaveTextContent(
        "QA-SECRET-529-9999",
      );
    });
    await user.click(within(eduRow).getByRole("button", { name: "Copy" }));
    await waitFor(() => {
      expect(screen.getByTestId("edu-banner")).toHaveTextContent(
        "Clipboard will clear automatically in 30 seconds",
      );
    });

    // Add beneficiary with 100% share
    await user.click(within(eduRow).getByRole("button", { name: "Add beneficiary" }));
    await user.type(within(eduRow).getByLabelText(/Share \(%\)/i), "100");
    await user.click(within(eduRow).getByRole("button", { name: "Save beneficiaries" }));

    await waitFor(() => {
      expect(eduRow).toHaveTextContent("qa-verify-parent (100%)");
    });
    expect(screen.getByTestId("footer-visible-total")).toHaveTextContent("$2,500.00");

    // Navigate to Retirement screen to add custom subtype
    await user.click(screen.getByRole("button", { name: /^Retirement/i }));
    const subtypesPanel = await screen.findByTestId("subtypes-panel");
    await user.type(within(subtypesPanel).getByLabelText("Subtype code"), "sep_ira");
    await user.type(within(subtypesPanel).getByLabelText("Subtype label"), "SEP IRA");
    await user.click(within(subtypesPanel).getByRole("button", { name: "Add subtype" }));

    await waitFor(() => {
      expect(screen.getByTestId("subtype-list")).toHaveTextContent("SEP IRA (sep_ira)");
    });

    // Navigate to dedicated Benefits screen: add, edit, and delete a benefits record (carries NO balance, never changes net worth $2,500)
    await user.click(screen.getByRole("button", { name: /^Benefits/i }));
    const benefitsPanel = await screen.findByTestId("benefits-panel");
    const benefitsList = screen.getByTestId("benefits-list");
    await user.type(within(benefitsPanel).getByLabelText("Program name"), "qa-verify-ssa");
    await user.type(
      within(benefitsPanel).getByLabelText("Portal URL (optional)"),
      "https://example.test/qa-ssa",
    );
    await user.click(within(benefitsPanel).getByRole("button", { name: "Add benefits record" }));

    const benefitRow = await within(benefitsList).findByTestId("benefit-row-1");
    expect(benefitRow).toHaveTextContent("qa-verify-ssa");

    // Edit benefits record
    await user.click(within(benefitRow).getByRole("button", { name: "Edit" }));
    const progInput = within(benefitsPanel).getByLabelText("Program name");
    await user.clear(progInput);
    await user.type(progInput, "qa-verify-ssa-updated");
    await user.click(within(benefitsPanel).getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(within(benefitsList).getByTestId("benefit-row-1")).toHaveTextContent(
        "qa-verify-ssa-updated",
      );
    });

    // Delete benefits record
    await user.click(
      within(within(benefitsList).getByTestId("benefit-row-1")).getByRole("button", {
        name: "Delete",
      }),
    );
    await waitFor(() => {
      expect(within(benefitsList).queryByTestId("benefit-row-1")).not.toBeInTheDocument();
    });

    // Net worth remains $2,500.00 (benefits never alter net worth)
    await user.click(screen.getByRole("button", { name: /^Net worth/i }));
    await waitFor(() => {
      expect(screen.getByTestId("nw-live-total")).toHaveTextContent("$2,500.00");
    });

    // Verify AddAccountDialog shows education -> bucket retirement & custom subtypes
    await user.click(screen.getByRole("button", { name: "Add account" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Kind"), "education");
    expect((within(dialog).getByLabelText("Bucket") as HTMLSelectElement).value).toBe("retirement");
    const subtypeSelect = within(dialog).getByLabelText("Subtype (optional)") as HTMLSelectElement;
    expect(Array.from(subtypeSelect.options).map((o) => o.value)).toContain("529");
  });
});
