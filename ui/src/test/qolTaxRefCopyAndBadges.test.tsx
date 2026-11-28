// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { I18nProvider } from "@/i18n/I18nProvider";
import { TaxRefCopyPill } from "@/components/TaxRefCopyPill";
import { ToastProvider } from "@/components/ToastProvider";
import { createMockBackend } from "./mockTransport";

describe("TaxRefCopyPill unit behavior & lockEpoch fencing", () => {
  it("copies revealed confirmation ref, shows inline Copied + toast, stops propagation, and clears feedback immediately on lockEpoch bump", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const onParentClick = vi.fn();

    const { rerender } = render(
      <I18nProvider>
        <ToastProvider>
          <div onClick={onParentClick}>
            <TaxRefCopyPill
              hasConfirmationNumber={false}
              paymentId={42}
              revealedValue="QA-IRS-REF-8841"
              lockEpoch={1}
              testId="tax-copy-ref-42"
            />
          </div>
        </ToastProvider>
      </I18nProvider>,
    );

    const pill = screen.getByTestId("tax-copy-ref-42");
    expect(pill).toHaveTextContent("QA-IRS-REF-8841");
    expect(pill).toHaveAttribute("data-copied", "false");

    await user.click(pill);

    expect(onParentClick).not.toHaveBeenCalled();
    expect(writeText).toHaveBeenCalledWith("QA-IRS-REF-8841");
    await waitFor(() => {
      expect(pill).toHaveAttribute("data-copied", "true");
    });
    expect(pill).toHaveTextContent("Copied");
    expect(await screen.findByText("Confirmation reference copied")).toBeInTheDocument();

    // Bumping lockEpoch immediately clears inline Copied state
    rerender(
      <I18nProvider>
        <ToastProvider>
          <div onClick={onParentClick}>
            <TaxRefCopyPill
              hasConfirmationNumber={false}
              paymentId={42}
              revealedValue="QA-IRS-REF-8841"
              lockEpoch={2}
              testId="tax-copy-ref-42"
            />
          </div>
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("tax-copy-ref-42")).toHaveAttribute("data-copied", "false");
    expect(screen.getByTestId("tax-copy-ref-42")).toHaveTextContent("QA-IRS-REF-8841");
  });

  it("renders nothing when payment has no confirmation reference", () => {
    render(
      <I18nProvider>
        <ToastProvider>
          <TaxRefCopyPill
            hasConfirmationNumber={false}
            paymentId={99}
            testId="tax-copy-ref-99"
          />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.queryByTestId("tax-copy-ref-99")).not.toBeInTheDocument();
  });
});

describe("TaxScreen confirmation ref copy pill & Credited vs. Fee badges (Boxes + Spreadsheet)", () => {
  it("supports 1-click confirmation copy in Boxes & Spreadsheet, displays Credited / + Fee on top / No fee / Total outlay badges, and masks monetary badges without hiding ref copy", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-07-01",
    });
    const copySecretSpy = vi.spyOn(backend.client, "copySecretToClipboard");

    render(<App client={backend.client} />);

    // Navigate to Tax payments screen
    await user.click(await screen.findByRole("button", { name: /^Tax payments/i }));
    await screen.findByTestId("tax-screen");

    // Create 2026 tax year
    const createForm = screen.getByTestId("tax-create-year-form");
    await user.click(within(createForm).getByRole("button", { name: "Create tax year" }));

    // Switch to Payments tab
    await user.click(await screen.findByRole("tab", { name: /Payments/i }));
    const payForm = await screen.findByTestId("tax-pay-form");

    // Payment 1: $2,000.00 credited + $36.40 fee on top + confirmation number
    await user.selectOptions(within(payForm).getByLabelText("Linked installment (optional)"), "1");
    await user.clear(within(payForm).getByLabelText("Paid on (YYYY-MM-DD)"));
    await user.type(within(payForm).getByLabelText("Paid on (YYYY-MM-DD)"), "2026-04-10");
    await user.type(within(payForm).getByLabelText("Tax paid (IRS)"), "2000.00");
    await user.type(
      within(payForm).getByLabelText("Processor fee (added on top, does not reduce IRS credit)"),
      "36.40",
    );
    await user.type(
      within(payForm).getByLabelText("Set or update confirmation number"),
      "QA-CONF-Q1-7788",
    );
    await user.click(within(payForm).getByRole("button", { name: "Save" }));
    await screen.findByTestId("tax-pay-row-1");

    // Payment 2: $1,000.00 credited + $0 fee + no confirmation number
    await user.selectOptions(within(payForm).getByLabelText("Linked installment (optional)"), "2");
    await user.clear(within(payForm).getByLabelText("Paid on (YYYY-MM-DD)"));
    await user.type(within(payForm).getByLabelText("Paid on (YYYY-MM-DD)"), "2026-06-12");
    await user.type(within(payForm).getByLabelText("Tax paid (IRS)"), "1000.00");
    await user.click(within(payForm).getByRole("button", { name: "Save" }));
    await screen.findByTestId("tax-pay-row-2");

    // --- BOXES VIEW ---
    const row1 = screen.getByTestId("tax-pay-row-1");
    const row2 = screen.getByTestId("tax-pay-row-2");

    // Payment 1 badges: Credited ($2,000.00), + Fee on top (+$36.40 fee on top), Total outlay ($2,036.40)
    const credited1 = within(row1).getByTestId("tax-badge-credited-1");
    expect(credited1).toHaveClass("badge--fresh");
    expect(credited1).toHaveTextContent("Credited");
    expect(credited1).toHaveTextContent("$2,000.00");

    const fee1 = within(row1).getByTestId("tax-badge-fee-1");
    expect(fee1).toHaveClass("badge--aging");
    expect(fee1).toHaveAttribute("title", "Charged on top of credited tax amount");
    expect(fee1).toHaveTextContent("+$36.40");
    expect(fee1).toHaveTextContent("fee on top");
    expect(within(row1).queryByTestId("tax-badge-no-fee-1")).not.toBeInTheDocument();

    const outlay1 = within(row1).getByTestId("tax-badge-outlay-1");
    expect(outlay1).toHaveTextContent("Total outlay");
    expect(outlay1).toHaveTextContent("$2,036.40");

    // Payment 2 badges: Credited ($1,000.00), No fee, Total outlay ($1,000.00)
    const credited2 = within(row2).getByTestId("tax-badge-credited-2");
    expect(credited2).toHaveClass("badge--fresh");
    expect(credited2).toHaveTextContent("$1,000.00");

    const noFee2 = within(row2).getByTestId("tax-badge-no-fee-2");
    expect(noFee2).toHaveClass("badge--fresh");
    expect(noFee2).toHaveTextContent("No fee");
    expect(within(row2).queryByTestId("tax-badge-fee-2")).not.toBeInTheDocument();

    const outlay2 = within(row2).getByTestId("tax-badge-outlay-2");
    expect(outlay2).toHaveTextContent("$1,000.00");

    // Payment 1 has 1-click confirmation copy pill; Payment 2 does not
    const boxCopyPill = within(row1).getByTestId("tax-copy-ref-1");
    expect(within(row2).queryByTestId("tax-copy-ref-2")).not.toBeInTheDocument();

    await user.click(boxCopyPill);
    expect(copySecretSpy).toHaveBeenCalledWith({
      entity: "tax_payment",
      id: 1,
      field: "confirmation_number",
    });
    await waitFor(() => {
      expect(boxCopyPill).toHaveAttribute("data-copied", "true");
    });
    expect(boxCopyPill).toHaveTextContent("Copied");
    expect(await screen.findByText("Confirmation reference copied")).toBeInTheDocument();

    // --- SPREADSHEET VIEW ---
    const viewToggle = screen.getByTestId("tax-view-mode");
    await user.click(within(viewToggle).getByRole("button", { name: /Spreadsheet/i }));
    await screen.findByTestId("tax-payments-spreadsheet");

    const sheetRow1 = screen.getByTestId("tax-pay-sheet-row-1");
    const sheetRow2 = screen.getByTestId("tax-pay-sheet-row-2");

    // Fee pill on Payment 1 with tooltip, absent on zero-fee Payment 2
    const sheetFeePill = within(sheetRow1).getByTestId("sheet-tax-fee-pill-1");
    expect(sheetFeePill).toHaveClass("badge--aging");
    expect(sheetFeePill).toHaveAttribute("title", "Charged on top of credited tax amount");
    expect(sheetFeePill).toHaveTextContent("+$36.40");
    expect(within(sheetRow2).queryByTestId("sheet-tax-fee-pill-2")).not.toBeInTheDocument();

    // 1-click confirmation copy pill on Payment 1 in Spreadsheet, absent on Payment 2
    const sheetCopyPill = within(sheetRow1).getByTestId("sheet-tax-copy-ref-1");
    expect(within(sheetRow2).queryByTestId("sheet-tax-copy-ref-2")).not.toBeInTheDocument();

    copySecretSpy.mockClear();
    await user.click(sheetCopyPill);
    expect(copySecretSpy).toHaveBeenCalledWith({
      entity: "tax_payment",
      id: 1,
      field: "confirmation_number",
    });
    await waitFor(() => {
      expect(sheetCopyPill).toHaveAttribute("data-copied", "true");
    });
    expect(sheetCopyPill).toHaveTextContent("Copied");

    // --- PRIVACY MASK (maskAmounts=true) ---
    await user.click(screen.getByTestId("topbar-mask-amounts-btn"));

    // In Spreadsheet: fee pill monetary value is masked, confirmation copy pill is NOT masked
    expect(sheetFeePill.querySelector(".amount-masked")).not.toBeNull();
    expect(sheetCopyPill).not.toHaveClass("amount-masked");
    expect(sheetCopyPill.querySelector(".amount-masked")).toBeNull();

    // Switch back to Boxes: monetary badges are masked, confirmation copy pill is NOT masked
    await user.click(within(viewToggle).getByRole("button", { name: /Boxes/i }));
    const maskedRow1 = await screen.findByTestId("tax-pay-row-1");
    expect(
      within(maskedRow1).getByTestId("tax-badge-credited-1").querySelector(".amount-masked"),
    ).not.toBeNull();
    expect(
      within(maskedRow1).getByTestId("tax-badge-fee-1").querySelector(".amount-masked"),
    ).not.toBeNull();
    expect(
      within(maskedRow1).getByTestId("tax-badge-outlay-1").querySelector(".amount-masked"),
    ).not.toBeNull();
    const maskedCopyPill = within(maskedRow1).getByTestId("tax-copy-ref-1");
    expect(maskedCopyPill).not.toHaveClass("amount-masked");
    expect(maskedCopyPill.querySelector(".amount-masked")).toBeNull();
  });
});
