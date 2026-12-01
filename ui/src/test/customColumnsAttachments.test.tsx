import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { uint8ToBase64 } from "@/components/AttachmentsDrawer";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Commit 13: Custom Columns & Attachments", () => {
  it("manages typed custom columns (CRUD, grid inline edit/sort/filter, ignored by net worth) and attachments with ZERO blob reads on grid paint or drawer open", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-alpha-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "500000", // $5,000.00
          converted_balance_minor: "500000",
          staleness: "fresh",
          last_checked: "2026-11-26",
          credit_limit_minor: null,
          annual_fee_minor: null,
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          is_joint: false,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-beta-savings",
          kind: "savings",
          bucket: "cash",
          balance_minor: "300000", // $3,000.00
          converted_balance_minor: "300000",
          staleness: "fresh",
          last_checked: "2026-11-26",
          credit_limit_minor: null,
          annual_fee_minor: null,
          owner_ids: [2],
          owner_names: ["qa-verify-adult-2"],
          is_joint: false,
        }),
      ],
    });

    // Pre-seed two encrypted attachments on account #1 BEFORE mounting the UI.
    const pdfBytes = new TextEncoder().encode("qa-verify-statement-bytes");
    await backend.client.addAttachment({
      record_table: "account",
      record_id: 1,
      filename: "qa-verify-statement.pdf",
      mime_type: "application/pdf",
      bytes_base64: uint8ToBase64(pdfBytes),
      notes: "November statement",
    });
    await backend.client.addAttachment({
      record_table: "account",
      record_id: 1,
      filename: "qa-verify-letter.txt",
      mime_type: "text/plain",
      bytes_base64: uint8ToBase64(new TextEncoder().encode("qa-verify-letter")),
    });

    render(<App client={backend.client} />);

    // Open Register screen -> paints grid with attachment metadata badges only.
    await user.click(await screen.findByRole("button", { name: /^Register/i }));
    await screen.findByTestId("register-grid");

    await waitFor(() => {
      expect(screen.getByTestId("row-attachments-btn-1")).toHaveTextContent(/^2$/);
    });
    // CRITICAL SPEC §5 / §19 invariant: grid paint NEVER calls read_attachment_bytes!
    expect(backend.calls.filter((c) => c.command === "read_attachment_bytes")).toHaveLength(0);

    // 1. Open Custom Columns editor modal & create Money ("Bonus Cap"), Text ("Tier Tag"), Boolean ("Verified"), URL ("Docs Link")
    await user.click(screen.getByRole("button", { name: "Table tools" }));
    await user.click(screen.getByTestId("register-custom-columns-btn"));
    const modal = await screen.findByTestId("custom-columns-modal");
    expect(within(modal).getByTestId("ccol-ignored-note")).toHaveTextContent(
      /ignored by net worth, budget, and all book totals/i,
    );

    const form = within(modal).getByTestId("ccol-form");
    // Money column (id 1)
    await user.type(within(form).getByLabelText("Column name"), "Bonus Cap");
    await user.selectOptions(within(form).getByLabelText("Column type"), "money");
    await user.click(within(form).getByRole("button", { name: "Save" }));
    await within(modal).findByTestId("ccol-def-row-1");

    // Text column (id 2)
    await user.type(within(form).getByLabelText("Column name"), "Tier Tag");
    await user.selectOptions(within(form).getByLabelText("Column type"), "text");
    await user.click(within(form).getByRole("button", { name: "Save" }));
    await within(modal).findByTestId("ccol-def-row-2");

    // Boolean column (id 3)
    await user.type(within(form).getByLabelText("Column name"), "Verified");
    await user.selectOptions(within(form).getByLabelText("Column type"), "boolean");
    await user.click(within(form).getByRole("button", { name: "Save" }));
    await within(modal).findByTestId("ccol-def-row-3");

    // URL column (id 4)
    await user.type(within(form).getByLabelText("Column name"), "Docs Link");
    await user.selectOptions(within(form).getByLabelText("Column type"), "url");
    await user.click(within(form).getByRole("button", { name: "Save" }));
    await within(modal).findByTestId("ccol-def-row-4");

    // Rename "Tier Tag" -> "Account Tier" via inline edit
    await user.click(within(modal).getByTestId("ccol-edit-def-2"));
    const nameField = within(form).getByLabelText("Column name");
    await user.clear(nameField);
    await user.type(nameField, "Account Tier");
    await user.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(within(modal).getByTestId("ccol-def-row-2")).toHaveTextContent("Account Tier");
    });

    await user.click(within(modal).getByRole("button", { name: "Close" }));

    // 2. Inline edit custom Money cell on account #1 with paste stripping & invalid retention
    await user.click(screen.getByRole("button", { name: "Table tools" }));
    await user.click(screen.getByRole("button", { name: "Columns" }));
    await user.click(screen.getByTestId("col-preset-all"));
    await user.keyboard("{Escape}");
    const moneyCell1 = await screen.findByTestId("custom-cell-1-1");
    await user.dblClick(moneyCell1);
    const moneyEditor1 = await screen.findByTestId("custom-cell-editor-1-1");

    // Invalid money stays in cell without calling set_custom_column_value
    await user.type(moneyEditor1, "not-money");
    fireEvent.keyDown(moneyEditor1, { key: "Enter" });
    await waitFor(() => {
      expect(screen.getByTestId("register-banner")).toHaveTextContent(
        /Invalid value for "Bonus Cap"/i,
      );
    });
    expect(screen.getByTestId("custom-cell-editor-1-1")).toHaveValue("not-money");
    expect(backend.calls.filter((c) => c.command === "set_custom_column_value")).toHaveLength(0);

    // Paste "$1,500.00" -> exact minor units "150000" -> displays "$1,500.00"
    fireEvent.paste(screen.getByTestId("custom-cell-editor-1-1"), {
      clipboardData: { getData: () => "$1,500.00" },
    });
    fireEvent.keyDown(screen.getByTestId("custom-cell-editor-1-1"), { key: "Enter" });
    await waitFor(() => {
      expect(screen.getByTestId("custom-cell-1-1")).toHaveTextContent("$1,500.00");
    });

    // Set account #2 money custom column to "$9,000.00" for sort verification
    await user.dblClick(screen.getByTestId("custom-cell-1-2"));
    const moneyEditor2 = await screen.findByTestId("custom-cell-editor-1-2");
    await user.type(moneyEditor2, "9000.00");
    fireEvent.keyDown(moneyEditor2, { key: "Enter" });
    await waitFor(() => {
      expect(screen.getByTestId("custom-cell-1-2")).toHaveTextContent("$9,000.00");
    });

    // Set Text ("Account Tier") on row 1 = "gold", row 2 = "silver"
    await user.dblClick(screen.getByTestId("custom-cell-2-1"));
    const textEditor1 = await screen.findByTestId("custom-cell-editor-2-1");
    await user.type(textEditor1, "gold");
    fireEvent.keyDown(textEditor1, { key: "Enter" });
    await waitFor(() => {
      expect(screen.getByTestId("custom-cell-2-1")).toHaveTextContent("gold");
    });

    // Set Boolean ("Verified") on row 1 = "true"
    await user.selectOptions(screen.getByTestId("custom-cell-bool-3-1"), "true");
    await waitFor(() => {
      expect(screen.getByTestId("custom-cell-bool-3-1")).toHaveValue("true");
    });

    // Set URL ("Docs Link") on row 1 & click Open link -> calls open_login_url
    await user.dblClick(screen.getByTestId("custom-cell-4-1"));
    const urlEditor1 = await screen.findByTestId("custom-cell-editor-4-1");
    await user.type(urlEditor1, "https://example.test/qa-verify-docs");
    fireEvent.keyDown(urlEditor1, { key: "Enter" });
    const urlCell1 = await screen.findByTestId("custom-cell-4-1");
    await user.click(within(urlCell1).getByRole("button", { name: "Open link" }));
    await waitFor(() => {
      expect(
        backend.calls.some(
          (c) =>
            c.command === "open_login_url" &&
            c.args?.url === "https://example.test/qa-verify-docs",
        ),
      ).toBe(true);
    });

    // 3. Single-column sort by Bonus Cap (desc puts $9,000 beta row first!)
    const sortBtn = screen.getByTestId("sort-custom-col-1");
    await user.click(sortBtn); // asc: $1,500 (row 1) then $9,000 (row 2)
    await user.click(sortBtn); // desc: $9,000 (row 2) then $1,500 (row 1)
    await waitFor(() => {
      const grid = screen.getByTestId("register-grid");
      const dataRows = Array.from(grid.querySelectorAll("[data-row-id]"));
      expect(dataRows[0]?.getAttribute("data-row-id")).toBe("2");
      expect(dataRows[1]?.getAttribute("data-row-id")).toBe("1");
    });

    // 4. Filter by custom column "Account Tier" = "gold" -> only row 1 remains
    await user.click(screen.getByRole("button", { name: "Table tools" }));
    const filterSelect = screen.getByLabelText("Filter column");
    await user.selectOptions(filterSelect, "custom:2");
    await user.type(screen.getByLabelText("Filter value"), "gold");
    await waitFor(() => {
      expect(screen.getByTestId("register-row-count")).toHaveTextContent("1 row");
    });
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => {
      expect(screen.getByTestId("register-row-count")).toHaveTextContent("2 rows");
    });

    // 5. Verify footer & Net Worth strictly IGNORE the $1,500 + $9,000 custom money values ($8,000.00 only!)
    expect(screen.getByTestId("footer-visible-total")).toHaveTextContent("$8,000.00");
    await user.click(screen.getByRole("button", { name: /^Net worth/i }));
    await waitFor(() => {
      expect(screen.getByTestId("nw-live-total")).toHaveTextContent("$8,000.00");
    });

    // Return to Register and test Attachments Drawer
    await user.click(screen.getByRole("button", { name: /^Register/i }));
    await screen.findByTestId("row-attachments-btn-1");
    await user.click(screen.getByTestId("row-attachments-btn-1"));

    const drawer = await screen.findByTestId("attachments-drawer");
    await within(drawer).findByTestId("att-row-1");
    expect(within(drawer).getByTestId("att-row-1")).toHaveTextContent("qa-verify-statement.pdf");
    expect(within(drawer).getByTestId("att-row-2")).toHaveTextContent("qa-verify-letter.txt");

    // CRITICAL: Opening the Attachments drawer lists metadata ONLY -> still ZERO read_attachment_bytes calls!
    expect(backend.calls.filter((c) => c.command === "read_attachment_bytes")).toHaveLength(0);

    // Upload a new file via file input
    const uploadFile = new File(["qa-verify-receipt-payload"], "qa-verify-receipt.txt", {
      type: "text/plain",
    });
    await user.upload(within(drawer).getByTestId("att-file-input"), uploadFile);
    await user.type(within(drawer).getByTestId("att-notes-input"), "Receipt upload");
    await user.click(within(drawer).getByTestId("att-upload-btn"));

    await within(drawer).findByTestId("att-row-3");
    expect(within(drawer).getByTestId("att-row-3")).toHaveTextContent("qa-verify-receipt.txt");
    expect(backend.calls.filter((c) => c.command === "read_attachment_bytes")).toHaveLength(0);

    // Explicit single-item Download on attachment #1 -> calls read_attachment_bytes EXACTLY ONCE for id=1
    await user.click(within(drawer).getByTestId("att-download-1"));
    await waitFor(() => {
      const readCalls = backend.calls.filter((c) => c.command === "read_attachment_bytes");
      expect(readCalls).toHaveLength(1);
      expect(readCalls[0]?.args?.attachment_id).toBe(1);
      expect(within(drawer).getByTestId("att-banner")).toHaveTextContent(
        /Exported "qa-verify-statement\.pdf"/i,
      );
    });

    // Delete attachment #2 -> confirm in themed ConfirmDialog -> removed from drawer list
    await user.click(within(drawer).getByTestId("att-delete-2"));
    await user.click(await screen.findByTestId("confirm-dialog-confirm"));
    await waitFor(() => {
      expect(within(drawer).queryByTestId("att-row-2")).not.toBeInTheDocument();
    });

    // Close drawer -> row button now shows updated metadata count "Files (2)"
    await user.click(within(drawer).getByRole("button", { name: "Close" }));
    await waitFor(() => {
      expect(screen.getByTestId("row-attachments-btn-1")).toHaveTextContent(/^2$/);
    });

    // Delete custom column #4 ("Docs Link") from modal -> confirm -> removed from grid cleanly
    await user.click(screen.getByRole("button", { name: "Table tools" }));
    await user.click(screen.getByTestId("register-custom-columns-btn"));
    const modal2 = await screen.findByTestId("custom-columns-modal");
    await user.click(within(modal2).getByTestId("ccol-delete-def-4"));
    await user.click(await screen.findByTestId("confirm-dialog-confirm"));
    await waitFor(() => {
      expect(within(modal2).queryByTestId("ccol-def-row-4")).not.toBeInTheDocument();
    });
    await user.click(within(modal2).getByRole("button", { name: "Close" }));
    expect(screen.queryByTestId("custom-cell-4-1")).not.toBeInTheDocument();

    // Lock book -> clears attachment state cleanly
    await user.click(screen.getByRole("button", { name: "Lock book" }));
    await screen.findByText("Book locked");
    expect(screen.queryByTestId("attachments-drawer")).not.toBeInTheDocument();
  });
});
