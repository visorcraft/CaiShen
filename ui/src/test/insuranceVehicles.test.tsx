import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend } from "./mockTransport";

describe("Commit 5: Insurance and Vehicles screen", () => {
  it("manages policies (secret policy_number reveal/copy, NO AUTOPAY badge, death benefit excluded, cash value, coverages) and vehicles (secret VIN, odometer, warranties remaining miles, default-off net worth)", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
    });

    render(<App client={backend.client} />);

    // Open Insurance screen
    await user.click(await screen.findByRole("button", { name: /^Insurance/i }));

    // Add an insurance policy with secret policy_number, death benefit, next_premium_on, NO AUTOPAY warning
    const policyForm = await screen.findByTestId("policy-form-panel");
    await user.clear(within(policyForm).getByLabelText("Policy type"));
    await user.type(within(policyForm).getByLabelText("Policy type"), "life");
    await user.type(within(policyForm).getByLabelText("Carrier"), "qa-verify-life-carrier");
    await user.type(
      within(policyForm).getByLabelText("Set or update policy number"),
      "QA-POL-SECRET-8888",
    );
    await user.type(within(policyForm).getByLabelText("Last 4"), "8888");
    await user.type(within(policyForm).getByLabelText("Premium amount"), "1200.00");
    await user.type(within(policyForm).getByLabelText("Next premium date (YYYY-MM-DD)"), "2026-12-10");
    await user.type(
      within(policyForm).getByLabelText("Death benefit (excluded from net worth)"),
      "500000.00",
    );
    await user.click(
      within(policyForm).getByLabelText("NO AUTOPAY warning (manual payment required)"),
    );
    await user.click(within(policyForm).getByRole("button", { name: "Save" }));

    const policyRow = await screen.findByTestId("policy-row-1");
    expect(within(policyRow).getByTestId("policy-no-autopay-1")).toHaveTextContent(
      "NO AUTOPAY (manual pay)",
    );
    expect(within(policyRow).getByTestId("policy-death-benefit-1")).toHaveTextContent(
      "Excluded from net worth",
    );
    expect(within(policyRow).getByTestId("policy-secret-1")).toHaveTextContent("••••••••");

    // Reveal secret policy number
    await user.click(within(policyRow).getByRole("button", { name: "Reveal" }));
    await waitFor(() => {
      expect(within(policyRow).getByTestId("policy-secret-1")).toHaveTextContent(
        "QA-POL-SECRET-8888",
      );
    });

    // Save cash value ($15,000.00)
    await user.type(within(policyRow).getByLabelText(/Cash value/i), "15000.00");
    await user.click(within(policyRow).getByRole("button", { name: "Save cash value" }));
    await waitFor(() => {
      expect(within(policyRow).getByTestId("policy-cash-value-1")).toHaveTextContent("$15,000.00");
    });

    // Switch to Assets & property -> Vehicles tab
    await user.click(screen.getByRole("button", { name: /^Assets & property/i }));
    await user.click(await screen.findByRole("tab", { name: /Vehicles/i }));
    const vehForm = await screen.findByTestId("vehicle-form-panel");
    await user.type(within(vehForm).getByLabelText("Nickname"), "qa-verify-wagon");
    await user.type(within(vehForm).getByLabelText("Year"), "2024");
    await user.type(within(vehForm).getByLabelText("Make"), "QA");
    await user.type(within(vehForm).getByLabelText("Model"), "Wagon");
    await user.type(within(vehForm).getByLabelText("Set or update VIN"), "1QA234567890VIN99");
    await user.type(within(vehForm).getByLabelText("VIN last chars (searchable)"), "VIN99");
    await user.click(within(vehForm).getByRole("button", { name: "Save" }));

    const vehRow = await screen.findByTestId("vehicle-row-1");
    expect(within(vehRow).getByTestId("vehicle-nw-badge-1")).toHaveTextContent(
      "Excluded from net worth by default",
    );
    expect(within(vehRow).getByTestId("vehicle-vin-1")).toHaveTextContent("••••••••");

    // Reveal VIN
    await user.click(within(vehRow).getByRole("button", { name: "Reveal" }));
    await waitFor(() => {
      expect(within(vehRow).getByTestId("vehicle-vin-1")).toHaveTextContent("1QA234567890VIN99");
    });

    // Record odometer = 35,200 miles, add warranty with cap 36,000 -> Remaining: 800 mi
    await user.type(within(vehRow).getByLabelText(/Odometer miles/i), "35200");
    await user.click(within(vehRow).getByRole("button", { name: "Record odometer" }));
    await waitFor(() => {
      expect(within(vehRow).getByTestId("vehicle-odometer-1")).toHaveTextContent("35,200");
    });

    await user.click(within(vehRow).getByRole("button", { name: "Add warranty" }));
    await user.type(within(vehRow).getByLabelText(/Warranty name 1/i), "Basic");
    await user.type(within(vehRow).getByLabelText(/End date \(YYYY-MM-DD\) 1/i), "2027-01-10");
    await user.type(within(vehRow).getByLabelText(/Mileage cap 1/i), "36000");
    await user.click(within(vehRow).getByRole("button", { name: "Save warranties" }));

    await waitFor(() => {
      expect(within(vehRow).getByTestId("vehicle-warranties-summary-1")).toHaveTextContent(
        "Remaining: 800 mi",
      );
    });
  });
});
