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

    // Navigate to Retirement & benefits screen
    await user.click(await screen.findByRole("button", { name: /Retirement & benefits/i }));

    const eduRow = await screen.findByTestId("ret-row-20");
    expect(within(eduRow).getByTestId("ret-bucket-20")).toHaveTextContent("Retirement");
    expect(within(eduRow).getByTestId("ret-subtype-20")).toHaveTextContent("529 Plan");
    expect(within(eduRow).getByTestId("ret-ytd-20")).toHaveTextContent("$0.00");
    expect(within(eduRow).getByTestId("ret-room-20")).toHaveTextContent("No limit set");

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
      expect(within(eduRow).getByTestId("ret-custodian-20")).toHaveTextContent("qa-verify-parent");
      expect(within(eduRow).getByTestId("ret-acct-number-20")).toHaveTextContent("••••••••");
    });

    // Reveal & copy secret account number
    await user.click(within(eduRow).getByRole("button", { name: "Reveal" }));
    await waitFor(() => {
      expect(within(eduRow).getByTestId("ret-acct-number-20")).toHaveTextContent(
        "QA-SECRET-529-9999",
      );
    });
    await user.click(within(eduRow).getByRole("button", { name: "Copy" }));
    await waitFor(() => {
      expect(screen.getByTestId("ret-banner")).toHaveTextContent(
        "Clipboard will clear automatically in 30 seconds",
      );
    });

    // Add beneficiary with 100% share
    await user.click(within(eduRow).getByRole("button", { name: "Add beneficiary" }));
    await user.type(within(eduRow).getByLabelText(/Share \(%\)/i), "100");
    await user.click(within(eduRow).getByRole("button", { name: "Save beneficiaries" }));

    await waitFor(() => {
      expect(within(eduRow).getByTestId("ret-beneficiaries-summary-20")).toHaveTextContent(
        "qa-verify-parent (100%)",
      );
    });

    // Add custom subtype
    const subtypesPanel = screen.getByTestId("subtypes-panel");
    await user.type(within(subtypesPanel).getByLabelText("Subtype code"), "sep_ira");
    await user.type(within(subtypesPanel).getByLabelText("Subtype label"), "SEP IRA");
    await user.click(within(subtypesPanel).getByRole("button", { name: "Add subtype" }));

    await waitFor(() => {
      expect(screen.getByTestId("subtype-list")).toHaveTextContent("SEP IRA (sep_ira)");
    });

    // Add, edit, and delete a benefits record (carries NO balance, never changes net worth $2,500)
    const benefitsPanel = screen.getByTestId("benefits-panel");
    await user.type(within(benefitsPanel).getByLabelText("Program name"), "qa-verify-ssa");
    await user.type(
      within(benefitsPanel).getByLabelText("Portal URL (optional)"),
      "https://example.test/qa-ssa",
    );
    await user.click(within(benefitsPanel).getByRole("button", { name: "Add benefits record" }));

    const benefitRow = await within(benefitsPanel).findByTestId("benefit-row-1");
    expect(benefitRow).toHaveTextContent("qa-verify-ssa");
    expect(screen.getByTestId("footer-visible-total")).toHaveTextContent("$2,500.00");

    // Edit benefits record
    await user.click(within(benefitRow).getByRole("button", { name: "Edit" }));
    const progInput = within(benefitsPanel).getByLabelText("Program name");
    await user.clear(progInput);
    await user.type(progInput, "qa-verify-ssa-updated");
    await user.click(within(benefitsPanel).getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(within(benefitsPanel).getByTestId("benefit-row-1")).toHaveTextContent(
        "qa-verify-ssa-updated",
      );
    });

    // Delete benefits record
    await user.click(
      within(within(benefitsPanel).getByTestId("benefit-row-1")).getByRole("button", {
        name: "Delete",
      }),
    );
    await waitFor(() => {
      expect(within(benefitsPanel).queryByTestId("benefit-row-1")).not.toBeInTheDocument();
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
