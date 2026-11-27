import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Commit 10: Loyalty Programs, Linked Card Points Cell & Atomic Transfer", () => {
  it("tracks unknown loyalty balances, links earner cards with program-labeled points cell independent of card debt & net worth, and runs atomic two-sided transfers", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 2,
          name: "qa-verify-travel-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "120000",
          converted_balance_minor: "120000",
          last_checked: "2026-11-26",
          staleness: "fresh",
          credit_limit_minor: "1000000",
          annual_fee_minor: "9500",
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          is_joint: false,
        }),
        makeQaRow({
          id: 3,
          name: "qa-verify-everyday-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "0",
          converted_balance_minor: "0",
          last_checked: "2026-11-26",
          staleness: "fresh",
          credit_limit_minor: "500000",
          annual_fee_minor: "0",
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          is_joint: false,
        }),
      ],
    });

    render(<App client={backend.client} />);

    // Open Loyalty programs screen
    await user.click(await screen.findByRole("button", { name: /^Loyalty programs/i }));
    await screen.findByTestId("loyalty-screen");

    // 1. Create Card Program linked to BOTH qa-verify-travel-card and qa-verify-everyday-card (shared pool)
    const progForm = screen.getByTestId("loy-program-form");
    await user.type(within(progForm).getByLabelText("Program name"), "qa-verify-ur");
    await user.click(within(progForm).getByLabelText("qa-verify-travel-card"));
    await user.click(within(progForm).getByLabelText("qa-verify-everyday-card"));
    await user.type(
      within(progForm).getByLabelText("Expiration policy"),
      "Never expires while card open",
    );
    await user.type(
      within(progForm).getByLabelText("Next expiration date (YYYY-MM-DD)"),
      "2027-06-01",
    );
    await user.click(within(progForm).getByRole("button", { name: "Save" }));

    // Program starts with Unknown balance (NOT 0)
    const prog1Row = await screen.findByTestId("loy-prog-row-1");
    expect(within(prog1Row).getByTestId("loy-prog-balance-1")).toHaveTextContent("Unknown");
    expect(within(prog1Row).getByTestId("loy-prog-cards-1")).toHaveTextContent(
      "qa-verify-travel-card",
    );

    // Save 50,000 points on prog 1
    await user.type(within(prog1Row).getByLabelText(/Points balance/i), "50000");
    await user.click(within(prog1Row).getByRole("button", { name: "Save balance" }));
    await waitFor(() => {
      expect(within(prog1Row).getByTestId("loy-prog-balance-1")).toHaveTextContent("50,000 points");
    });

    // Create second program (Airline miles) with 10,000 miles
    await user.type(within(progForm).getByLabelText("Program name"), "qa-verify-airline");
    await user.selectOptions(within(progForm).getByLabelText("Program kind"), "airline");
    await user.clear(within(progForm).getByLabelText("Unit (e.g. points, miles)"));
    await user.type(within(progForm).getByLabelText("Unit (e.g. points, miles)"), "miles");
    await user.click(within(progForm).getByRole("button", { name: "Save" }));

    const prog2Row = await screen.findByTestId("loy-prog-row-2");
    await user.type(within(prog2Row).getByLabelText(/Points balance/i), "10000");
    await user.click(within(prog2Row).getByRole("button", { name: "Save balance" }));
    await waitFor(() => {
      expect(within(prog2Row).getByTestId("loy-prog-balance-2")).toHaveTextContent("10,000 miles");
    });

    // 2. Switch to Credit cards: linked points cell is labeled with program name and edits points independently of debt!
    await user.click(screen.getByRole("button", { name: /^Credit cards/i }));
    const cardRow = await screen.findByTestId("card-row-2");
    const pointsCell = within(cardRow).getByTestId("card-loyalty-cell-2");
    expect(pointsCell).toHaveTextContent("qa-verify-ur (points)");
    expect(within(pointsCell).getByTestId("card-loyalty-val-2")).toHaveTextContent("50,000");

    // Edit points from card 2 cell -> 65,000; card debt stays $1,200.00 AND sibling card 3's input syncs immediately!
    const pointsInput = within(pointsCell).getByTestId("card-loyalty-input-2");
    await user.clear(pointsInput);
    await user.type(pointsInput, "65000");
    await user.click(within(pointsCell).getByRole("button", { name: "Save points" }));
    await waitFor(() => {
      expect(within(screen.getByTestId("card-row-2")).getByTestId("card-loyalty-val-2")).toHaveTextContent(
        "65,000",
      );
      expect(screen.getByTestId("card-loyalty-input-3")).toHaveValue("65000");
      expect(screen.getByTestId("card-loyalty-val-3")).toHaveTextContent("65,000");
    });
    expect(screen.getByTestId("card-row-2")).toHaveTextContent("$1,200.00");

    // Verify Net Worth excludes loyalty points (still -$1,200.00 total)
    await user.click(screen.getByRole("button", { name: /^Net worth/i }));
    await waitFor(() => {
      expect(screen.getByTestId("nw-live-total")).toHaveTextContent("-$1,200.00");
    });

    // 3. Switch back to Loyalty -> Transfer points: transfer 20,000 UR -> 25,000 airline miles (bonus ratio)
    await user.click(screen.getByRole("button", { name: /^Loyalty programs/i }));
    await user.click(await screen.findByRole("tab", { name: /Transfer points/i }));
    const transferForm = await screen.findByTestId("loy-transfer-form");
    await user.type(within(transferForm).getByLabelText("Points sent"), "20000");
    await user.clear(within(transferForm).getByLabelText("Points received"));
    await user.type(within(transferForm).getByLabelText("Points received"), "25000");
    await user.click(within(transferForm).getByRole("button", { name: "Transfer points" }));

    // Verify updated balances AND inline balance inputs on Programs tab (65,000 - 20,000 = 45,000; 10,000 + 25,000 = 35,000)
    await user.click(screen.getByRole("tab", { name: /Programs/i }));
    await waitFor(() => {
      expect(screen.getByTestId("loy-prog-balance-1")).toHaveTextContent("45,000 points");
      expect(screen.getByTestId("loy-prog-balance-2")).toHaveTextContent("35,000 miles");
      expect(within(screen.getByTestId("loy-prog-row-1")).getByLabelText(/Points balance/i)).toHaveValue(
        "45000",
      );
      expect(within(screen.getByTestId("loy-prog-row-2")).getByLabelText(/Points balance/i)).toHaveValue(
        "35000",
      );
    });

    // Verify both sides appear in Activity log
    await user.click(screen.getByRole("tab", { name: /Activity log/i }));
    const activityList = await screen.findByTestId("loy-activity-list");
    expect(activityList).toHaveTextContent("Transfer out");
    expect(activityList).toHaveTextContent("-20,000");
    expect(activityList).toHaveTextContent("Transfer in");
    expect(activityList).toHaveTextContent("25,000");
  });
});
