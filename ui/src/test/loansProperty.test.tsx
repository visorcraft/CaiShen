import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Commit 3: Loans and Property screen", () => {
  it("computes equity = value minus linked loan, saves property value & clear-to-unknown, and updates loan payoff plan", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 30,
          name: "qa-verify-mortgage",
          kind: "loan",
          subtype: "mortgage",
          bucket: "liability",
          balance_minor: "20000000", // $200,000 owed
          converted_balance_minor: "20000000",
          staleness: "fresh",
          last_checked: "2026-11-26",
          credit_limit_minor: null,
          annual_fee_minor: null,
        }),
      ],
    });

    await backend.client.createVehicle({ nickname: "qa-verify-vehicle", owner_person_id: 1 });
    render(<App client={backend.client} />);

    // Open Assets & property screen (defaults to Properties tab)
    await user.click(await screen.findByRole("button", { name: /^Assets & property/i }));

    // Add a property linked to qa-verify-mortgage with HOA & tax
    const formPanel = await screen.findByTestId("property-form-panel");
    await user.type(within(formPanel).getByLabelText("Nickname"), "qa-verify-home");
    await user.selectOptions(within(formPanel).getByLabelText("Linked loan"), "30");
    await user.type(within(formPanel).getByLabelText("HOA dues"), "250.00");
    await user.type(within(formPanel).getByLabelText("Property tax"), "6000.00");
    await user.click(within(formPanel).getByRole("button", { name: "Save" }));

    // Property starts with unknown value -> excluded count = 1
    const propRow = await screen.findByTestId("property-row-1");
    expect(within(propRow).getByTestId("property-value-1")).toHaveTextContent("-");
    expect(screen.getByTestId("prop-footer-excluded")).toHaveTextContent("1");

    // Save property value $500,000 -> Equity = $500,000 - $200,000 = $300,000, Net worth = $300,000!
    const property = within(propRow);
    const updateProperty = property.getByRole("button", { name: "Update value" });
    expect(property.queryByLabelText(/Property value/i)).not.toBeInTheDocument();
    await user.click(updateProperty);
    await user.keyboard("{Escape}");
    expect(updateProperty).toHaveFocus();
    expect(property.queryByLabelText(/Property value/i)).not.toBeInTheDocument();
    await user.click(updateProperty);
    await user.type(property.getByLabelText(/Property value/i), "$500,000.00");
    await user.click(within(propRow).getByRole("button", { name: "Save value" }));

    await waitFor(() => {
      expect(within(propRow).getByTestId("property-value-1")).toHaveTextContent("$500,000.00");
      expect(within(propRow).getByTestId("property-loan-1")).toHaveTextContent("$200,000.00");
      expect(within(propRow).getByTestId("property-equity-1")).toHaveTextContent("$300,000.00");
      expect(screen.getByTestId("prop-footer-equity")).toHaveTextContent("$300,000.00");
      expect(screen.getByTestId("snapshot-total")).toHaveTextContent("$300,000.00");
      expect(screen.getByTestId("prop-footer-excluded")).toHaveTextContent("0");
    });

    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));
    expect(propRow.textContent).not.toContain("$250.00");
    expect(propRow.textContent).toContain("(Monthly)");
    for (const id of ["property-value-1", "property-loan-1", "property-equity-1", "prop-footer-equity", "snapshot-total"]) {
      const metric = screen.getByTestId(id);
      expect(metric.matches(".amount-masked") || metric.querySelector(".amount-masked") !== null).toBe(true);
    }
    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));

    expect(property.queryByLabelText(/Property value/i)).not.toBeInTheDocument();
    await user.click(updateProperty);
    await user.click(property.getByRole("button", { name: "Clear value" }));
    await waitFor(() => expect(within(propRow).getByTestId("property-value-1")).toHaveTextContent("-"));
    expect(property.queryByLabelText(/Property value/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /Vehicles/i }));
    const vehicle = within(await screen.findByTestId("vehicle-row-1"));
    const updateVehicle = vehicle.getByRole("button", { name: "Update value" });
    expect(vehicle.queryByLabelText(/Vehicle value/i)).not.toBeInTheDocument();
    await user.click(updateVehicle);
    await user.type(vehicle.getByLabelText(/Vehicle value/i), "5000");
    await user.click(vehicle.getByRole("button", { name: "Cancel" }));
    expect(vehicle.queryByLabelText(/Vehicle value/i)).not.toBeInTheDocument();
    await user.click(updateVehicle);
    expect(vehicle.getByLabelText(/Vehicle value/i)).toHaveValue("");
    await user.type(vehicle.getByLabelText(/Vehicle value/i), "5000");
    await user.click(vehicle.getByRole("button", { name: "Save value" }));
    await waitFor(() => expect(vehicle.getByText("$5,000.00")).toBeInTheDocument());
    expect(vehicle.queryByLabelText(/Vehicle value/i)).not.toBeInTheDocument();
    await user.click(updateVehicle);
    await user.click(vehicle.getByRole("button", { name: "Clear value" }));
    await waitFor(() => expect(vehicle.queryByText("$5,000.00")).not.toBeInTheDocument());

    // Switch to Loans tab and save loan rate + payoff plan
    await user.click(screen.getByRole("tab", { name: /Loans/i }));
    const loanRow = await screen.findByTestId("loan-row-30");
    await user.type(within(loanRow).getByLabelText(/Interest rate/i), "6.25");
    await user.type(within(loanRow).getByLabelText(/Payoff payment/i), "2500.00");
    await user.selectOptions(within(loanRow).getByLabelText(/Payoff cadence/i), "monthly");
    await user.type(within(loanRow).getByLabelText(/Payoff target date/i), "2036-11-26");
    await user.click(within(loanRow).getByRole("button", { name: "Save loan details" }));

    await waitFor(() => {
      expect(
        backend.calls.some(
          (c) =>
            c.command === "set_loan_detail" &&
            (c.args?.req as { interest_rate_bps?: number; payoff_payment_amount_minor?: string })
              ?.interest_rate_bps === 625 &&
            (c.args?.req as { payoff_payment_amount_minor?: string })
              ?.payoff_payment_amount_minor === "250000",
        ),
      ).toBe(true);
    });

    // Verify AddAccountDialog shows loan subtypes when kind = loan
    await user.click(screen.getByRole("button", { name: "Add account" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Kind"), "loan");
    const subtypeSelect = within(dialog).getByLabelText("Subtype (optional)") as HTMLSelectElement;
    expect(Array.from(subtypeSelect.options).map((o) => o.value)).toEqual([
      "",
      "mortgage",
      "auto",
      "student",
      "personal",
      "other",
    ]);
  });
});
