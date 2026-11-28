import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Commit 11: Identity Documents & Credit Scores screen", () => {
  it("stores identity documents with masked secret document_number (auto-derived last4, reveal/lock wipe), filters by person chip, tracks latest-per-person-bureau credit scores without changing net worth", async () => {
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
      ],
    });

    render(<App client={backend.client} />);

    // Open Identity & scores screen
    await user.click(await screen.findByRole("button", { name: /^Identity & scores/i }));
    await screen.findByTestId("identity-scores-screen");

    // 1. Add Driver's license for adult-1 with secret document number (auto-derived last4 = 7890)
    const docForm = screen.getByTestId("id-doc-form");
    await user.type(within(docForm).getByLabelText("Issuing state / country"), "WA");
    await user.type(within(docForm).getByLabelText("Name on document"), "QA Verify Adult One");
    await user.type(
      within(docForm).getByLabelText("Set or update document number"),
      "WDL-SECRET-7890",
    );
    await user.type(within(docForm).getByLabelText("License class"), "C");
    await user.type(within(docForm).getByLabelText("Endorsements"), "M");
    await user.type(within(docForm).getByLabelText("Expires on (YYYY-MM-DD)"), "2028-04-01");
    await user.click(within(docForm).getByRole("button", { name: "Save" }));

    const docRow = await screen.findByTestId("id-doc-row-1");
    expect(within(docRow).getByTestId("id-doc-last4-pill-1")).toHaveTextContent("••••7890");
    expect(within(docRow).getByTestId("id-doc-secret-1")).toHaveTextContent("••••••••");

    // Reveal secret document number
    await user.click(within(docRow).getByTestId("reveal-id-doc-1"));
    await waitFor(() => {
      expect(within(docRow).getByTestId("id-doc-secret-1")).toHaveTextContent("WDL-SECRET-7890");
    });

    // Person chip filter hides adult-1's doc when adult-2 is selected
    const chips = screen.getByTestId("id-person-chips");
    await user.click(within(chips).getByRole("button", { name: "qa-verify-adult-2" }));
    expect(screen.queryByTestId("id-doc-row-1")).not.toBeInTheDocument();
    await user.click(within(chips).getByRole("button", { name: "All people" }));
    expect(screen.getByTestId("id-doc-row-1")).toBeInTheDocument();

    // 2. Switch to Credit scores tab: record two Experian scores (older 740, newer 780) + Equifax 760
    await user.click(screen.getByRole("tab", { name: /Credit scores/i }));
    const scoreForm = await screen.findByTestId("id-score-form");

    await user.clear(within(scoreForm).getByLabelText("Score"));
    await user.type(within(scoreForm).getByLabelText("Score"), "740");
    await user.clear(within(scoreForm).getByLabelText("Recorded on (YYYY-MM-DD)"));
    await user.type(within(scoreForm).getByLabelText("Recorded on (YYYY-MM-DD)"), "2026-06-01");
    await user.click(within(scoreForm).getByRole("button", { name: "Save" }));
    await screen.findByTestId("id-score-row-1");

    await user.type(within(scoreForm).getByLabelText("Score"), "780");
    await user.clear(within(scoreForm).getByLabelText("Recorded on (YYYY-MM-DD)"));
    await user.type(within(scoreForm).getByLabelText("Recorded on (YYYY-MM-DD)"), "2026-11-26");
    await user.click(within(scoreForm).getByRole("button", { name: "Save" }));
    await screen.findByTestId("id-score-row-2");

    await user.clear(within(scoreForm).getByLabelText("Bureau / model"));
    await user.type(within(scoreForm).getByLabelText("Bureau / model"), "Equifax");
    await user.type(within(scoreForm).getByLabelText("Score"), "760");
    await user.click(within(scoreForm).getByRole("button", { name: "Save" }));
    await screen.findByTestId("id-score-row-3");

    // Latest per (person, bureau) shows 780 for Experian (NOT 740) and 760 for Equifax
    expect(screen.getByTestId("id-latest-score-1-Experian")).toHaveTextContent("780");
    expect(screen.getByTestId("id-latest-score-1-Equifax")).toHaveTextContent("760");

    // Full history shows all 3 entries
    const history = screen.getByTestId("id-scores-history");
    expect(within(history).getByTestId("id-score-row-1")).toHaveTextContent("740");
    expect(within(history).getByTestId("id-score-row-2")).toHaveTextContent("780");
    expect(within(history).getByTestId("id-score-row-3")).toHaveTextContent("760");

    // 3. Net Worth remains strictly $5,000.00 (credit scores change zero totals)
    await user.click(screen.getByRole("button", { name: /^Net worth/i }));
    await waitFor(() => {
      expect(screen.getByTestId("nw-live-total")).toHaveTextContent("$5,000.00");
    });

    // 4. Lock book wipes revealed document number
    await user.click(screen.getByRole("button", { name: "Lock book" }));
    await screen.findByText("Book locked");
    expect(screen.queryByText("WDL-SECRET-7890")).not.toBeInTheDocument();
  });
});
