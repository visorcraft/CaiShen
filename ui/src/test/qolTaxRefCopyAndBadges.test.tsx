// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { I18nProvider } from "@/i18n/I18nProvider";
import { TaxRefCopyPill } from "@/components/TaxRefCopyPill";
import { ToastProvider } from "@/components/ToastProvider";
import { TaxPaymentsSpreadsheet } from "@/components/spreadsheet";
import type { CaiShenClient } from "@/ipc/client";
import type { TaxPaymentDto } from "@/ipc/types";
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
    expect(await screen.findByText(/Clipboard will clear automatically in 30 seconds/i)).toBeInTheDocument();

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

    // In Spreadsheet: conditional '+' fee pill wrapper is hidden while fee cell stays masked,
    // and confirmation copy pill is NOT masked
    expect(within(sheetRow1).queryByTestId("sheet-tax-fee-pill-1")).not.toBeInTheDocument();
    expect(within(sheetRow1).getByTestId("tax-sheet-fee-1")).toHaveClass("amount-masked");
    expect(sheetCopyPill).not.toHaveClass("amount-masked");
    expect(sheetCopyPill.querySelector(".amount-masked")).toBeNull();

    // Switch back to Boxes: monetary badges are masked, conditional fee/no-fee split is hidden,
    // and confirmation copy pill is NOT masked
    await user.click(within(viewToggle).getByRole("button", { name: /Boxes/i }));
    const maskedRow1 = await screen.findByTestId("tax-pay-row-1");
    expect(
      within(maskedRow1).getByTestId("tax-badge-credited-1").querySelector(".amount-masked"),
    ).not.toBeNull();
    expect(within(maskedRow1).queryByTestId("tax-badge-fee-1")).not.toBeInTheDocument();
    expect(
      within(maskedRow1).getByTestId("tax-badge-outlay-1").querySelector(".amount-masked"),
    ).not.toBeNull();
    const maskedCopyPill = within(maskedRow1).getByTestId("tax-copy-ref-1");
    expect(maskedCopyPill).not.toHaveClass("amount-masked");
    expect(maskedCopyPill.querySelector(".amount-masked")).toBeNull();
  });
});

const EFT_SECRET = "QA-EFT-9001";

function sheetPayment(overrides: Partial<TaxPaymentDto>): TaxPaymentDto {
  return {
    id: 1,
    tax_year_id: 2026,
    installment_id: 1,
    installment_label: "2026 Q1 Federal",
    paid_on: "2026-04-10",
    amount_minor: "200000",
    processor_fee_minor: "0",
    net_minor: "200000",
    total_charged_minor: "200000",
    method_account_id: 5,
    method_account_name: "qa-verify-card-alpha",
    processor_name: "PayUSATax",
    site_url: "https://example.com/tax",
    has_confirmation_number: false,
    has_eft_number: false,
    notes: "qa-verify-tax-note",
    version: 1,
    ...overrides,
  };
}

function secretClient(
  copySecretToClipboard: CaiShenClient["copySecretToClipboard"],
): CaiShenClient {
  return { copySecretToClipboard } as unknown as CaiShenClient;
}

describe("TaxPaymentsSpreadsheet secure EFT copy", () => {
  it("renders EFT-only, confirmation-only, both, and neither without plaintext", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const copySecretToClipboard = vi.fn(async () => ({
      copied: true,
      auto_clear_supported: true,
      clear_after_seconds: 30,
    }));
    const rows = [
      sheetPayment({ id: 1, has_eft_number: true, has_confirmation_number: false, paid_on: "2026-04-01" }),
      sheetPayment({ id: 2, has_eft_number: false, has_confirmation_number: true, paid_on: "2026-04-02" }),
      sheetPayment({ id: 3, has_eft_number: true, has_confirmation_number: true, paid_on: "2026-04-03" }),
      sheetPayment({ id: 4, has_eft_number: false, has_confirmation_number: false, paid_on: "2026-04-04" }),
    ];

    render(
      <I18nProvider>
        <ToastProvider>
          <TaxPaymentsSpreadsheet
            rows={rows}
            reportingCurrency="USD"
            reportingScale={2}
            client={secretClient(copySecretToClipboard)}
            lockEpoch={1}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const row1 = screen.getByTestId("tax-pay-sheet-row-1");
    const row2 = screen.getByTestId("tax-pay-sheet-row-2");
    const row3 = screen.getByTestId("tax-pay-sheet-row-3");
    const row4 = screen.getByTestId("tax-pay-sheet-row-4");

    expect(within(row1).getByTestId("sheet-tax-copy-eft-1")).toBeInTheDocument();
    expect(within(row1).queryByTestId("sheet-tax-copy-ref-1")).not.toBeInTheDocument();
    expect(within(row2).getByTestId("sheet-tax-copy-ref-2")).toBeInTheDocument();
    expect(within(row2).queryByTestId("sheet-tax-copy-eft-2")).not.toBeInTheDocument();
    expect(within(row3).getByTestId("sheet-tax-copy-eft-3")).toBeInTheDocument();
    expect(within(row3).getByTestId("sheet-tax-copy-ref-3")).toBeInTheDocument();
    expect(within(row4).queryByTestId("sheet-tax-copy-eft-4")).not.toBeInTheDocument();
    expect(within(row4).queryByTestId("sheet-tax-copy-ref-4")).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain(EFT_SECRET);

    const eftPill = within(row1).getByTestId("sheet-tax-copy-eft-1");
    expect(eftPill).toHaveAttribute("aria-label", "Copy EFT number");
    expect(eftPill).toHaveTextContent("EFT ••••••••");
    expect(eftPill.textContent ?? "").not.toContain(EFT_SECRET);

    await user.click(eftPill);
    expect(copySecretToClipboard).toHaveBeenCalledWith({
      entity: "tax_payment",
      id: 1,
      field: "eft_number",
    });
    expect(writeText).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(eftPill).toHaveAttribute("data-copied", "true");
    });
    const eftToast = await screen.findByText(/Clipboard will clear automatically in 30 seconds/i);
    expect(eftToast).toBeInTheDocument();
    expect(eftToast.textContent ?? "").not.toContain(EFT_SECRET);

    fireEvent.click(screen.getByTestId("sheet-copy-tsv-btn"));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    const tsv = String(writeText.mock.calls[0]?.[0] ?? "");
    expect(tsv).not.toContain(EFT_SECRET);
    expect(tsv).not.toContain("EFT ••••••••");
    expect(tsv).not.toContain("Ref ••••••••");
    expect(tsv.split("\n")[0]).not.toContain("EFT");
  });

  it("toasts a copy failure without leaking the EFT value", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const copySecretToClipboard = vi.fn(async () => ({
      copied: false,
      auto_clear_supported: false,
      clear_after_seconds: 0,
    }));

    render(
      <I18nProvider>
        <ToastProvider>
          <TaxRefCopyPill
            field="eft_number"
            hasConfirmationNumber
            paymentId={8}
            revealedValue={EFT_SECRET}
            client={secretClient(copySecretToClipboard)}
            testId="sheet-tax-copy-eft-8"
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const pill = screen.getByTestId("sheet-tax-copy-eft-8");
    expect(pill).toHaveTextContent("EFT ••••••••");
    expect(pill.textContent ?? "").not.toContain(EFT_SECRET);
    fireEvent.click(pill);

    expect(await screen.findByText("Could not copy to clipboard.")).toBeInTheDocument();
    expect(screen.getByTestId("toast-card").textContent ?? "").not.toContain(EFT_SECRET);
    expect(document.body.textContent).not.toContain(EFT_SECRET);
    expect(writeText).not.toHaveBeenCalled();
    expect(copySecretToClipboard).toHaveBeenCalledWith({
      entity: "tax_payment",
      id: 8,
      field: "eft_number",
    });
  });

  it("drops EFT copy feedback when the book locks during the request", async () => {
    let resolveCopy: (value: {
      copied: boolean;
      auto_clear_supported: boolean;
      clear_after_seconds: number;
    }) => void = () => {};
    const copySecretToClipboard = vi.fn(
      () =>
        new Promise<{
          copied: boolean;
          auto_clear_supported: boolean;
          clear_after_seconds: number;
        }>((resolve) => {
          resolveCopy = resolve;
        }),
    );
    const pillProps = {
      field: "eft_number" as const,
      hasConfirmationNumber: true,
      paymentId: 9,
      revealedValue: EFT_SECRET,
      client: secretClient(copySecretToClipboard),
      testId: "sheet-tax-copy-eft-9",
    };

    const { rerender } = render(
      <I18nProvider>
        <ToastProvider>
          <TaxRefCopyPill {...pillProps} lockEpoch={1} />
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId("sheet-tax-copy-eft-9"));
    expect(copySecretToClipboard).toHaveBeenCalledWith({
      entity: "tax_payment",
      id: 9,
      field: "eft_number",
    });

    rerender(
      <I18nProvider>
        <ToastProvider>
          <TaxRefCopyPill {...pillProps} lockEpoch={2} />
        </ToastProvider>
      </I18nProvider>,
    );

    await act(async () => {
      resolveCopy({ copied: true, auto_clear_supported: true, clear_after_seconds: 30 });
      await Promise.resolve();
    });

    expect(screen.getByTestId("sheet-tax-copy-eft-9")).toHaveAttribute("data-copied", "false");
    expect(screen.getByTestId("sheet-tax-copy-eft-9")).toHaveTextContent("EFT ••••••••");
    expect(screen.queryByText("EFT number copied")).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain(EFT_SECRET);
  });
});
