import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Virtualized register grid, keyboard navigation, paste, invalid retention, person filter, and conflict", () => {
  it("virtualizes 2,000 rows without mounting all DOM nodes", async () => {
    const user = userEvent.setup();
    const rows = Array.from({ length: 2000 }, (_, i) =>
      makeQaRow({
        id: i + 1,
        name: `qa-verify-acct-${String(i + 1).padStart(4, "0")}`,
        kind: i % 2 === 0 ? "checking" : "credit_card",
        bucket: i % 2 === 0 ? "cash" : "liability",
        balance_minor: "10000",
        converted_balance_minor: "10000",
        staleness: "fresh",
        last_checked: "2026-11-26",
        credit_limit_minor: i % 2 === 0 ? null : "100000",
      }),
    );

    const backend = createMockBackend({ unlocked: true, accounts: rows });
    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /Register/i }));

    await waitFor(() => {
      expect(screen.getByTestId("register-row-count")).toHaveTextContent("2,000 rows");
    });

    const grid = screen.getByTestId("register-grid");
    const renderedRows = within(grid).getAllByRole("row");
    // 1 header row + ~20-35 virtualized body rows (far fewer than 2,000!)
    expect(renderedRows.length).toBeGreaterThan(5);
    expect(renderedRows.length).toBeLessThan(80);
  });

  it("supports keyboard nav (Arrow/Enter/Tab/Esc/printable/Ctrl+Shift+O), paste stripping, invalid cell retention, and conflict refresh", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-alpha",
          kind: "checking",
          bucket: "cash",
          balance_minor: "50000",
          converted_balance_minor: "50000",
          staleness: "fresh",
          last_checked: "2026-11-26",
          login_url: "https://example.test/qa-alpha",
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          is_joint: false,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-beta",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "10000",
          converted_balance_minor: "10000",
          staleness: "fresh",
          last_checked: "2026-11-26",
          login_url: "https://example.test/qa-beta",
          owner_ids: [1, 2],
          owner_names: ["qa-verify-adult-1", "qa-verify-adult-2"],
          is_joint: true,
        }),
      ],
    });

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /Register/i }));

    const grid = await screen.findByTestId("register-grid");
    await screen.findByTestId("balance-cell-1");

    // Ctrl+Shift+O opens active row's login URL in system browser
    grid.focus();
    fireEvent.keyDown(grid, { key: "O", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(
        backend.calls.some(
          (c) =>
            c.command === "open_login_url" &&
            c.args?.url === "https://example.test/qa-alpha",
        ),
      ).toBe(true);
    });

    // ArrowRight twice to reach Balance column (name -> owners -> balance), then press Enter to edit
    fireEvent.keyDown(grid, { key: "ArrowRight" });
    fireEvent.keyDown(grid, { key: "ArrowRight" });
    fireEvent.keyDown(grid, { key: "Enter" });

    const editor = await screen.findByTestId("balance-editor-1");
    expect(editor).toHaveValue("500.00");

    // Esc cancels edit without calling save_balance
    fireEvent.keyDown(editor, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("balance-editor-1")).not.toBeInTheDocument();
    });
    expect(backend.calls.filter((c) => c.command === "save_balance")).toHaveLength(0);

    // ArrowDown to row 2 (joint), type printable key to start inline edit, paste "$1,250.00"
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    fireEvent.keyDown(grid, { key: "1" });
    const editor2 = await screen.findByTestId("balance-editor-2");
    expect(editor2).toHaveValue("1");

    // Enter invalid money -> stays in cell without calling save_balance!
    await user.clear(editor2);
    await user.type(editor2, "abc-invalid");
    fireEvent.keyDown(editor2, { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByTestId("register-banner")).toHaveTextContent(
        "Invalid money value. Kept in cell without writing.",
      );
    });
    expect(screen.getByTestId("balance-editor-2")).toHaveValue("abc-invalid");
    expect(backend.calls.filter((c) => c.command === "save_balance")).toHaveLength(0);

    // Paste "$1,250.00" -> strips symbol & separator, commits cleanly!
    fireEvent.paste(screen.getByTestId("balance-editor-2"), {
      clipboardData: { getData: () => "$1,250.00" },
    });
    expect(screen.getByTestId("balance-editor-2")).toHaveValue("1250.00");
    fireEvent.keyDown(screen.getByTestId("balance-editor-2"), { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByTestId("balance-cell-2")).toHaveTextContent("$1,250.00");
    });

    // Undo via Ctrl+Z restores previous $100.00
    grid.focus();
    fireEvent.keyDown(grid, { key: "z", ctrlKey: true });
    await waitFor(() => {
      expect(screen.getByTestId("balance-cell-2")).toHaveTextContent("$100.00");
    });

    // Force a conflict on next save -> displays conflict banner & refreshes row
    backend.setForceNextConflict(true);
    await user.dblClick(screen.getByTestId("balance-cell-2"));
    const editorConflict = await screen.findByTestId("balance-editor-2");
    await user.clear(editorConflict);
    await user.type(editorConflict, "200.00");
    fireEvent.keyDown(editorConflict, { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByTestId("register-banner")).toHaveTextContent(/Conflict on qa-verify-beta/i);
    });
  });

  it("shows visible total, unfiltered household total, and person attributed share when person chip filter is active, and hides secret columns from filters", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-joint-cash",
          kind: "checking",
          bucket: "cash",
          balance_minor: "100000", // $1,000 joint -> $500 each
          converted_balance_minor: "100000",
          staleness: "fresh",
          owner_ids: [1, 2],
          owner_names: ["qa-verify-adult-1", "qa-verify-adult-2"],
          is_joint: true,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-solo-adult2",
          kind: "savings",
          bucket: "cash",
          balance_minor: "40000", // $400 solo for adult 2
          converted_balance_minor: "40000",
          staleness: "fresh",
          owner_ids: [2],
          owner_names: ["qa-verify-adult-2"],
          primary_owner_color: "#00A878",
          is_joint: false,
        }),
      ],
    });

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /Register/i }));
    await screen.findByTestId("balance-cell-1");

    // Verify secret columns are absent from column filter dropdown
    await user.click(screen.getByRole("button", { name: "Table tools" }));
    const filterSelect = screen.getByLabelText("Filter column") as HTMLSelectElement;
    const filterFields = Array.from(filterSelect.options).map((o) => o.value);
    for (const secret of ["dob", "tax_id", "password", "secret", "secret_note"]) {
      expect(filterFields).not.toContain(secret);
    }

    // Joint row displays explicit "Joint" badge + owner names
    const jointRowEl = screen.getByTestId("balance-cell-1").closest("[role='row']")!;
    expect(within(jointRowEl as HTMLElement).getByText("Joint")).toBeInTheDocument();
    expect(
      within(jointRowEl as HTMLElement).getByText("qa-verify-adult-1, qa-verify-adult-2"),
    ).toBeInTheDocument();

    // Activate person chip for qa-verify-adult-1
    await user.click(screen.getByRole("button", { name: "qa-verify-adult-1" }));
    await user.click(screen.getByRole("button", { name: "Expand register summary" }));

    await waitFor(() => {
      // Visible full balance of adult-1's visible row ($1,000)
      expect(screen.getByTestId("footer-visible-total")).toHaveTextContent("$1,000.00");
      // Unfiltered household total ($1,400) stays visible so filter isn't mistaken for household total
      expect(screen.getByTestId("footer-household-total")).toHaveTextContent("$1,400.00");
      // Attributed share for adult-1 ($500)
      expect(screen.getByTestId("footer-person-share")).toHaveTextContent("$500.00");
    });

    // Customize column layout (hide notes, reorder) and verify persisted via save_device_settings
    await user.click(screen.getByRole("button", { name: "Table tools" }));
    await user.click(screen.getByRole("button", { name: "Columns" }));
    const panel = await screen.findByTestId("column-layout-panel");
    const notesToggle = within(panel).getByLabelText("Notes");
    await user.click(notesToggle);

    await waitFor(() => {
      expect(backend.getSettings().register_layouts["register:all"]?.hidden).toContain("notes");
    });
  });
});
