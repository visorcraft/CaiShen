// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import {
  createClient,
  IpcClientError,
  isLockedIpcError,
  isStaleSessionError,
  StaleSessionError,
  type IpcTransport,
} from "@/ipc/client";
import { classifyRetirementTaxTreatment } from "@/components/retirementTaxonomy";
import { ContributionsScreen } from "@/components/ContributionsScreen";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ConfirmDialogProvider } from "@/components/ConfirmDialog";
import { ToastProvider } from "@/components/ToastProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Wave 4 chrome, filters, spreadsheets, and silent conflict resolution", () => {
  beforeEach(() => {
    localStorage.clear();
  });
  it("silently retries saveBalance and updateAccountNotes conflicts behind the scenes with zero conflict banner", async () => {
    const user = userEvent.setup();
    const account = makeQaRow({
      id: 1,
      name: "qa-verify-joint-checking",
      kind: "checking",
      bucket: "cash",
      balance_minor: "100000",
      converted_balance_minor: "100000",
      version: 5,
    });
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [account],
    });
    render(<App client={backend.client} />);

    // Navigate to Bank accounts spreadsheet
    await user.click(await screen.findByRole("button", { name: /^Bank accounts/i }));
    await user.click(await screen.findByTestId("bank-accounts-view-mode-spreadsheet"));

    // Simulate external change bumping version to 6 AND changing balance
    backend.mutateAccountExternal(1, { version: 6, balance_minor: "123456" });

    // Edit balance inline in spreadsheet -> should retry transparently and save $500.00 with zero conflict text
    await user.click(await screen.findByTestId("bank-sheet-balance-1"));
    const input = screen.getByTestId("bank-sheet-balance-1-input");
    await user.clear(input);
    await user.type(input, "500.00{Enter}");

    await waitFor(() => {
      expect(screen.getByTestId("bank-sheet-balance-1")).toHaveTextContent("$500.00");
    });
    expect(screen.queryByText(/Conflict/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId("cc-banner")).not.toBeInTheDocument();

    // Direct client updateAccountNotes with stale expected_version retries silently
    backend.mutateAccountExternal(1, { version: 20 });
    const updated = await backend.client.updateAccountNotes(1, "qa-verify-note", 1);
    expect(updated.notes).toBe("qa-verify-note");
  });

  it("renders RegisterGrid collapsible ScreenHeader and distinct Boxes vs Spreadsheet shell modes", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-register-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "45000",
          converted_balance_minor: "45000",
        }),
      ],
    });
    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Register/i }));

    expect(await screen.findByTestId("screen-header-collapse-btn")).toBeInTheDocument();
    const shell = screen.getByTestId("register-grid").closest(".grid-shell");
    expect(shell).toHaveClass("grid-shell--boxes");

    await user.click(within(screen.getByTestId("register-view-mode")).getByRole("button", { name: /Spreadsheet/i }));
    expect(shell).toHaveClass("grid-shell--spreadsheet");

    await user.click(screen.getByTestId("screen-header-collapse-btn"));
    expect(document.querySelector(".screen-header--collapsed")).not.toBeNull();
  });

  it("provides HideZero toggle on Loyalty and keeps $0 Properties visible when HideZero is enabled on Loans & Property", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [
        makeQaRow({
          id: 10,
          name: "qa-verify-zero-loan",
          kind: "mortgage",
          bucket: "debt",
          balance_minor: "0",
          converted_balance_minor: "0",
        }),
      ],
    });
    const zeroProg = await backend.client.createLoyaltyProgram({
      name: "qa-verify-zero-miles",
      kind: "airline",
      unit: "miles",
      primary_owner_id: 1,
    });
    await backend.client.saveLoyaltyBalance({
      program_id: zeroProg.id,
      balance: "0",
      as_of: "2026-11-28",
      expected_version: zeroProg.version,
    });
    const activeProg = await backend.client.createLoyaltyProgram({
      name: "qa-verify-active-points",
      kind: "bank",
      unit: "points",
      primary_owner_id: 1,
    });
    await backend.client.saveLoyaltyBalance({
      program_id: activeProg.id,
      balance: "25000",
      as_of: "2026-11-28",
      expected_version: activeProg.version,
    });
    const zeroProp = await backend.client.createProperty({
      nickname: "qa-verify-zero-home",
      kind: "residential",
      primary_owner_id: 1,
    });
    await backend.client.savePropertyValue({
      property_id: zeroProp.id,
      amount_minor: "0",
      as_of: "2026-11-28",
      expected_version: zeroProp.version,
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Loyalty: both programs shown initially; HideZero chip hides 0-pt program while keeping active program
    await user.click(screen.getByRole("button", { name: /^Loyalty/i }));
    const loyChip = await screen.findByTestId("loyalty-hide-zero-chip");
    expect(screen.getByTestId(`loy-prog-row-${activeProg.id}`)).toBeInTheDocument();
    expect(screen.getByTestId(`loy-prog-row-${zeroProg.id}`)).toBeInTheDocument();
    await user.click(loyChip);
    expect(screen.getByTestId(`loy-prog-row-${activeProg.id}`)).toBeInTheDocument();
    expect(screen.queryByTestId(`loy-prog-row-${zeroProg.id}`)).not.toBeInTheDocument();

    // Assets & property: Properties tab still shows $0 property even when showZeroBalances is false
    await user.click(screen.getByRole("button", { name: /^Assets & property/i }));
    await user.click(await screen.findByRole("tab", { name: /Properties/i }));
    expect(await screen.findByText("qa-verify-zero-home")).toBeInTheDocument();
  });

  it("renders rightmost more-actions menus on Insurance, Loyalty, and Tax Payments spreadsheets", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [makeQaRow({ id: 1, name: "qa-verify-checking" })],
    });
    const policy = await backend.client.createPolicy({
      policy_type: "home",
      carrier_name: "qa-verify-carrier",
      primary_owner_id: 1,
      premium_amount_minor: "120000",
      premium_cadence: "annual",
    });
    const loyalty = await backend.client.createLoyaltyProgram({
      name: "qa-verify-loyalty-menu",
      kind: "hotel",
      unit: "points",
      primary_owner_id: 1,
    });
    await backend.client.saveLoyaltyBalance({
      program_id: loyalty.id,
      balance: "15000",
      as_of: "2026-11-28",
      expected_version: loyalty.version,
    });
    const taxYear = await backend.client.createTaxYear({ year: 2026 });
    const payment = await backend.client.addTaxPayment({
      tax_year_id: taxYear.id,
      paid_on: "2026-04-10",
      amount_minor: "50000",
    });

    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Insurance/i }));
    await user.click(await screen.findByTestId("insurance-view-mode-spreadsheet"));
    await user.click(await screen.findByTestId(`ins-sheet-more-${policy.id}`));
    expect(await screen.findByTestId("ctx-item-edit")).toBeInTheDocument();
    await user.keyboard("{Escape}");

    await user.click(screen.getByRole("button", { name: /^Loyalty/i }));
    await user.click(await screen.findByTestId("loyalty-view-mode-spreadsheet"));
    await user.click(await screen.findByTestId(`loy-sheet-more-${loyalty.id}`));
    expect(await screen.findByTestId("ctx-item-edit")).toBeInTheDocument();
    await user.keyboard("{Escape}");

    await user.click(screen.getByRole("button", { name: /^Tax/i }));
    // Installments tab is card-only -> ViewModeToggle hidden
    expect(screen.queryByTestId("tax-view-mode")).not.toBeInTheDocument();
    await user.click(await screen.findByRole("tab", { name: /Payments/i }));
    await user.click(await screen.findByTestId("tax-view-mode-spreadsheet"));
    await user.click(await screen.findByTestId(`tax-sheet-more-${payment.id}`));
    expect(await screen.findByTestId("ctx-item-edit")).toBeInTheDocument();
  });

  it("guards saveBalance and deleteAccount against unsafe conflict retries", async () => {
    const account = makeQaRow({
      id: 1,
      name: "qa-verify-guard-acct",
      kind: "checking",
      bucket: "cash",
      currency: "USD",
      currency_scale: 2,
      balance_minor: "10000",
      converted_balance_minor: "10000",
      version: 2,
    });
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [account],
    });

    // 1. confirm_unchanged MUST NOT silently confirm a concurrently modified balance
    backend.mutateAccountExternal(1, { version: 3, balance_minor: "99999" });
    const confirmConflict = await backend.client.saveBalance(
      {
        account_id: 1,
        expected_version: 2,
        idempotency_key: "qa-verify-confirm-conflict",
        edit: {
          kind: "confirm_unchanged",
        },
      },
      account,
    );
    expect(confirmConflict.outcome).toBe("conflict");

    // 2. Numeric balance save MUST NOT blindly retry if currency or scale changed concurrently
    backend.mutateAccountExternal(1, { version: 4, currency: "JPY", currency_scale: 0 });
    const scaleConflict = await backend.client.saveBalance(
      {
        account_id: 1,
        expected_version: 3,
        idempotency_key: "qa-verify-scale-conflict",
        edit: {
          kind: "set",
          amount_minor: "50000",
          as_of: "2026-11-28",
        },
      },
      { currency: "USD", currency_scale: 2, balance_minor: "99999", closed_on: null },
    );
    expect(scaleConflict.outcome).toBe("conflict");

    // 3. Permanent deleteAccount MUST NOT silently retry on stale version conflict
    backend.mutateAccountExternal(1, { version: 5 });
    await expect(backend.client.deleteAccount(1, 2)).rejects.toMatchObject({ code: "conflict" });

    // 4. Locking the book rejects with IpcClientError("locked") rather than retrying across sessions
    await backend.client.lockBook();
    await expect(
      backend.client.updateAccountNotes(1, "should-not-write", 5),
    ).rejects.toBeInstanceOf(IpcClientError);
  });

  it("classifies custom retirement subtypes via subtype_label without false substring matches", () => {
    const customRoth = {
      account: makeQaRow({
        id: 21,
        name: "qa-verify-plan",
        kind: "retirement",
        subtype: "custom_plan_1",
      }),
      subtype_label: "Roth 401(k) Plan",
      has_account_number: false,
      accepts_employer_contributions: true,
      ytd_employee_contributions_minor: "0",
      ytd_employer_contributions_minor: "0",
      shared_owner_room_minor: null,
      beneficiaries: [],
    };
    expect(classifyRetirementTaxTreatment(customRoth)).toBe("tax_free");

    const rothschildTrad = makeQaRow({
      id: 22,
      name: "qa-verify-rothschild",
      kind: "retirement",
      subtype: "rothschild_ira",
    });
    expect(classifyRetirementTaxTreatment(rothschildTrad)).toBe("tax_deferred");
  });

  it("exposes ignored-person restore toggle in standalone ContributionsScreen when all people are ignored", () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const people = [
      {
        id: 1,
        name: "qa-verify-alex",
        legal_name: "qa-verify-alex",
        preferred_name: "qa-verify-alex",
        kind: "adult" as const,
        color: "#3b82f6",
        archived: false,
        version: 1,
      },
      {
        id: 2,
        name: "qa-verify-sam",
        legal_name: "qa-verify-sam",
        preferred_name: "qa-verify-sam",
        kind: "adult" as const,
        color: "#10b981",
        archived: false,
        version: 1,
      },
    ];
    render(
      <I18nProvider initialLocale="en">
        <ConfirmDialogProvider lockEpoch={1}>
          <ToastProvider>
            <ContextMenuProvider>
              <ContributionsScreen
                client={backend.client}
                ignoredPersonIds={[1, 2]}
                onChangeIgnoredPersonIds={vi.fn()}
                overview={{
                  tax_year: 2026,
                  starter_notice_visible: false,
                  rooms: [],
                  limits: [],
                  entries: [],
                }}
                people={people}
                accounts={[]}
                subtypes={[]}
                reportingCurrency="USD"
                reportingScale={2}
                today="2026-11-28"
                taxYear={2026}
                onChangeTaxYear={vi.fn()}
                maskAmounts={false}
                lockEpoch={1}
                onDataUpdated={vi.fn().mockResolvedValue(undefined)}
                onLockedError={vi.fn()}
              />
            </ContextMenuProvider>
          </ToastProvider>
        </ConfirmDialogProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("contrib-ignored-people-toggle")).toBeInTheDocument();
  });

  it("fails closed on saveBalance conflict when no baseline is provided", async () => {
    const account = makeQaRow({
      id: 1,
      name: "qa-verify-no-baseline",
      kind: "checking",
      bucket: "cash",
      currency: "USD",
      currency_scale: 2,
      balance_minor: "10000",
      converted_balance_minor: "10000",
      version: 2,
    });
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [account],
    });

    backend.mutateAccountExternal(1, { version: 3 });
    const res = await backend.client.saveBalance({
      account_id: 1,
      expected_version: 2,
      idempotency_key: "qa-verify-no-baseline-key",
      edit: {
        kind: "set",
        amount_minor: "55500",
        as_of: "2026-11-28",
      },
    });
    expect(res.outcome).toBe("conflict");
  });

  it("retries updateBudgetLine conflicts against the last viewed non-current budget period", async () => {
    const budgetViewCalls: Array<{ year: number; month: number }> = [];
    let updateCalls = 0;

    const transport: IpcTransport = {
      invoke: async <T,>(command: string, args?: Record<string, unknown>): Promise<T> => {
        if (command === "get_budget_view") {
          const year = Number(args?.year);
          const month = Number(args?.month);
          budgetViewCalls.push({ year, month });
          return {
            year,
            month,
            lines: [
              {
                id: 77,
                name: "qa-verify-rent",
                version: 5,
                amount_minor: "200000",
                amount_kind: "fixed",
                cadence: "monthly",
                category: "housing",
                included: true,
                autopay: false,
                linked_policy_ids: [],
              },
            ],
            employments: [],
            income_lines: [],
            services: [],
          } as unknown as T;
        }
        if (command === "update_budget_line") {
          updateCalls += 1;
          const req = args?.req as { expected_version: number; name: string };
          if (req.expected_version < 5) {
            throw new IpcClientError("conflict", { current_version: 5 });
          }
          return { id: 77, name: req.name, version: 6 } as unknown as T;
        }
        throw new Error(`Unexpected command: ${command}`);
      },
    };

    const client = createClient(transport);
    // Load a non-current historical month first
    await client.getBudgetView(2025, 3);
    const updated = await client.updateBudgetLine({
      id: 77,
      expected_version: 2,
      name: "qa-verify-rent-updated",
      amount_minor: "210000",
      amount_kind: "fixed",
      cadence: "monthly",
      category: "housing",
      included: true,
    });

    expect(updated.version).toBe(6);
    expect(updateCalls).toBe(2);
    expect(budgetViewCalls).toEqual([
      { year: 2025, month: 3 },
      { year: 2025, month: 3 },
    ]);
  });

  it("rebases disjoint updateAgendaSettings edits on conflict, aborts valuation retry on reporting currency change, and isolates StaleSessionError from locked errors", async () => {
    // 1. StaleSessionError is never misclassified as a live locked error
    const staleErr = new StaleSessionError();
    expect(isStaleSessionError(staleErr)).toBe(true);
    expect(isLockedIpcError(staleErr)).toBe(false);

    // 2. Disjoint updateAgendaSettings rebase preserves remote notifications_enabled=false while applying local annual_fee_days=21
    const baseSettings = {
      version: 1,
      document_expiry_days: 90,
      policy_renewal_days: 30,
      warranty_days: 30,
      warranty_miles: 1000,
      promo_rate_days: 30,
      signup_bonus_days: 14,
      annual_fee_days: 14,
      tax_installment_days: 14,
      rate_lock_days: 30,
      manual_premium_days: 14,
      notifications_enabled: true,
    };
    let currentSettings = { ...baseSettings };
    let currentCurrency = "USD";
    let propSaveCalls = 0;

    const transport: IpcTransport = {
      invoke: async <T,>(command: string, args?: Record<string, unknown>): Promise<T> => {
        if (command === "book_status") {
          return { unlocked: true, reporting_currency: currentCurrency } as unknown as T;
        }
        if (command === "get_agenda_settings") {
          return { ...currentSettings } as unknown as T;
        }
        if (command === "update_agenda_settings") {
          const req = args?.req as typeof baseSettings & { expected_version: number };
          if (req.expected_version !== currentSettings.version) {
            throw new IpcClientError("conflict");
          }
          currentSettings = { ...req, version: currentSettings.version + 1 };
          return { ...currentSettings } as unknown as T;
        }
        if (command === "save_property_value") {
          propSaveCalls += 1;
          throw new IpcClientError("conflict");
        }
        throw new Error(`Unexpected command: ${command}`);
      },
    };

    const client = createClient(transport);
    await client.bookStatus();
    await client.getAgendaSettings();

    // Another device disables notifications (v1 -> v2)
    currentSettings = { ...currentSettings, version: 2, notifications_enabled: false };
    // Local device edits only annual_fee_days from v1 -> should rebase cleanly onto v2 without re-enabling notifications
    const merged = await client.updateAgendaSettings({
      ...baseSettings,
      expected_version: 1,
      annual_fee_days: 21,
    });
    expect(merged.version).toBe(3);
    expect(merged.annual_fee_days).toBe(21);
    expect(merged.notifications_enabled).toBe(false);

    // 3. savePropertyValue aborts retry when reporting_currency changes concurrently (USD -> JPY)
    currentCurrency = "JPY";
    await expect(
      client.savePropertyValue({
        property_id: 1,
        expected_version: 1,
        amount_minor: "1234",
        as_of: "2026-11-28",
      }),
    ).rejects.toMatchObject({ code: "conflict" });
    expect(propSaveCalls).toBe(1);
  });
});
