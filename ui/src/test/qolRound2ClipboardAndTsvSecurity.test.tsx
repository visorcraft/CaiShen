// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { BenefitsScreen } from "@/components/BenefitsScreen";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { ContributionsScreen } from "@/components/ContributionsScreen";
import { DisconnectedScreen } from "@/components/DisconnectedScreen";
import { FolderPathInput } from "@/components/FolderPathInput";
import { PasswordInput } from "@/components/PasswordInput";
import { RegisterGrid } from "@/components/RegisterGrid";
import { SecretFieldControl } from "@/components/SecretFieldControl";
import { SettingsHostedDiagnosticsCard } from "@/components/SettingsHostedDiagnosticsCard";
import {
  DEFAULT_AUDIT_LOG_TSV_HEADERS,
  buildAuditLogTsv,
} from "@/components/SettingsPage";
import { SettingsSecurityOverviewCard } from "@/components/SettingsSecurityOverviewCard";
import { ToastProvider } from "@/components/ToastProvider";
import { useSecretActions } from "@/components/useSecretActions";
import {
  BudgetIncomeSpreadsheet,
  LoyaltySpreadsheet,
  TaxPaymentsSpreadsheet,
  serializeTableToTsv,
} from "@/components/spreadsheet";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type {
  AccountsViewDto,
  AuditLogEntryDto,
  BenefitsRecordDto,
  BookStatusDto,
  ContributionsOverviewDto,
  DeviceSettingsDto,
  IncomeLineDto,
  LoyaltyProgramDto,
  PersonDto,
  SecretFieldReq,
  TaxPaymentDto,
} from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

const BASE_SETTINGS: DeviceSettingsDto = {
  theme: "system",
  density: "normal",
  high_contrast: false,
  reduced_motion: false,
  language: "en",
  recent_books: [],
  register_layouts: {},
  view_mode: "spreadsheet",
  clipboard_clear_seconds: 20,
};

const QA_PERSON: PersonDto = {
  id: 1,
  legal_name: "qa-verify-adult-1",
  preferred_name: "qa-verify-adult-1",
  kind: "adult",
  color: "#2563eb",
  archived: false,
};

function mockClipboardWrite() {
  const writeText = vi.fn(async (_text: string) => undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  return writeText;
}

function mockRejectedClipboard() {
  const writeText = vi.fn(async (_text: string) => {
    throw new Error("Clipboard permission denied");
  });
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  Object.defineProperty(document, "execCommand", {
    configurable: true,
    value: vi.fn(() => false),
  });
  return writeText;
}

describe("Round 2 TSV formula-injection neutralization", () => {
  it("neutralizes leading =, +, -, @, tab, CR, and non-currency signed punctuation while preserving valid signed currency", () => {
    const tsv = serializeTableToTsv(
      ["=Header", "Amount", "Notes"],
      [
        ["+CMD|'/C calc'!A0", "-$125.00", "@SUM(A1:A2)"],
        ["-2+3+cmd|' /C calc'!A0", "+$42.50", "\t=HYPERLINK(\"https://example.com\")"],
        ["\r+1+1", "-USD 50.00", "+@1"],
        ["-!1", "+4.25%", "+;1"],
      ],
    );

    const lines = tsv.split("\n");
    expect(lines).toHaveLength(5);
    expect(lines[0]).toBe("'=Header\tAmount\tNotes");
    expect(lines[1]).toBe("'+CMD|'/C calc'!A0\t-$125.00\t'@SUM(A1:A2)");
    expect(lines[2]).toBe("'-2+3+cmd|' /C calc'!A0\t+$42.50\t' =HYPERLINK(\"https://example.com\")");
    expect(lines[3]).toBe("' +1+1\t-USD 50.00\t'+@1");
    expect(lines[4]).toBe("'-!1\t+4.25%\t'+;1");
  });
});

describe("Round 2 TSV exporters: formula safety, maskAmounts redaction & zero secret leakage", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("RegisterGrid neutralizes formulas, blocks TSV copy when maskAmounts=true, and excludes secrets", async () => {
    const writeText = mockClipboardWrite();
    const { client } = createMockBackend();
    const view: AccountsViewDto = {
      rows: [
        makeQaRow({
          id: 1,
          name: "=qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "123456",
          converted_balance_minor: "123456",
          staleness: "fresh",
          last_checked: "2026-11-26",
          notes: "+cmd|' /C calc'!A0",
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
        }),
      ],
      footer: {
        visible_total_minor: "123456",
        person_share_minor: null,
        household_total_minor: "123456",
        visible_excluded_count: 0,
        household_excluded_count: 0,
        credit_limit_total_minor: "0",
        pending_total_minor: "0",
        annual_fee_total_minor: "0",
        open_card_balance_total_minor: null,
      },
      snapshot: null,
      filterable_fields: ["name", "kind", "bucket", "notes"],
    };

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <RegisterGrid
              client={client}
              registerTab="all"
              onRegisterTabChange={vi.fn()}
              view={view}
              people={[QA_PERSON]}
              filter={{}}
              onFilterChange={vi.fn()}
              reportingCurrency="USD"
              reportingScale={2}
              density="normal"
              today="2026-11-26"
              onSaveLayout={vi.fn()}
              onSelectRow={vi.fn()}
              onDataUpdated={vi.fn(async () => undefined)}
              onLockedError={vi.fn()}
              maskAmounts={true}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    const maskedBtn = screen.getByTestId("register-copy-tsv-btn");
    expect(maskedBtn).toBeDisabled();
    fireEvent.click(maskedBtn);
    expect(writeText).not.toHaveBeenCalled();

    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <RegisterGrid
              client={client}
              registerTab="all"
              onRegisterTabChange={vi.fn()}
              view={view}
              people={[QA_PERSON]}
              filter={{}}
              onFilterChange={vi.fn()}
              reportingCurrency="USD"
              reportingScale={2}
              density="normal"
              today="2026-11-26"
              onSaveLayout={vi.fn()}
              onSelectRow={vi.fn()}
              onDataUpdated={vi.fn(async () => undefined)}
              onLockedError={vi.fn()}
              maskAmounts={false}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId("register-copy-tsv-btn"));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const tsv = writeText.mock.calls[0]![0];
    expect(tsv).toContain("'=qa-verify-checking");
    expect(tsv).toContain("'+cmd|' /C calc'!A0");
    expect(tsv).not.toContain("secret_note");
    expect(tsv).not.toContain("login_password");
  });

  it("BudgetIncomeSpreadsheet blocks TSV copy when maskAmounts=true and neutralizes formulas when unmasked", async () => {
    const writeText = mockClipboardWrite();
    const { client } = createMockBackend();
    const incomes: IncomeLineDto[] = [
      {
        id: 1,
        person_id: 1,
        person_name: "qa-verify-adult-1",
        name: "@qa-verify-salary",
        amount_minor: "750000",
        cadence: "monthly",
        times_per_year: null,
        included: true,
        monthly_share_minor: "750000",
        effective_monthly_minor: "750000",
        notes: "=1+1",
        version: 1,
      },
    ];

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <BudgetIncomeSpreadsheet
              client={client}
              incomes={incomes}
              reportingCurrency="USD"
              reportingScale={2}
              maskAmounts={true}
              onEditIncome={vi.fn()}
              onDataUpdated={vi.fn(async () => undefined)}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    const maskedBtn = within(screen.getByTestId("budget-income-sheet-toolbar")).getByTestId(
      "sheet-copy-tsv-btn",
    );
    expect(maskedBtn).toBeDisabled();
    fireEvent.click(maskedBtn);
    expect(writeText).not.toHaveBeenCalled();

    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <BudgetIncomeSpreadsheet
              client={client}
              incomes={incomes}
              reportingCurrency="USD"
              reportingScale={2}
              maskAmounts={false}
              onEditIncome={vi.fn()}
              onDataUpdated={vi.fn(async () => undefined)}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.click(
      within(screen.getByTestId("budget-income-sheet-toolbar")).getByTestId("sheet-copy-tsv-btn"),
    );
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const tsv = writeText.mock.calls[0]![0];
    expect(tsv).toContain("'@qa-verify-salary");
    expect(tsv).toContain("'=1+1");
  });

  it("TaxPaymentsSpreadsheet blocks TSV copy when maskAmounts=true and omits confirmation/EFT secrets", async () => {
    const writeText = mockClipboardWrite();
    const dummyClient = {
      revealSecret: vi.fn(async () => ({ value: "SECRET-CONF-99999" })),
    } as unknown as CaiShenClient;
    const rows: TaxPaymentDto[] = [
      {
        id: 10,
        tax_year_id: 2026,
        installment_id: 1,
        installment_label: "=2026 Q1",
        paid_on: "2026-04-10",
        amount_minor: "300000",
        processor_fee_minor: "5500",
        net_minor: "300000",
        total_charged_minor: "305500",
        method_account_id: 5,
        method_account_name: "qa-verify-card",
        processor_name: "PayUSATax",
        site_url: "https://example.com/tax",
        has_confirmation_number: true,
        has_eft_number: true,
        notes: "-cmd|' /C calc'!A0",
        version: 1,
      },
    ];

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <TaxPaymentsSpreadsheet
              rows={rows}
              reportingCurrency="USD"
              reportingScale={2}
              client={dummyClient}
              maskAmounts={true}
              onEditPayment={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    expect(
      within(screen.getByTestId("tax-payments-sheet-toolbar")).getByTestId("sheet-copy-tsv-btn"),
    ).toBeDisabled();

    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <TaxPaymentsSpreadsheet
              rows={rows}
              reportingCurrency="USD"
              reportingScale={2}
              client={dummyClient}
              maskAmounts={false}
              onEditPayment={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.click(
      within(screen.getByTestId("tax-payments-sheet-toolbar")).getByTestId("sheet-copy-tsv-btn"),
    );
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const tsv = writeText.mock.calls[0]![0];
    expect(tsv).toContain("'=2026 Q1");
    expect(tsv).toContain("'-cmd|' /C calc'!A0");
    expect(tsv).not.toContain("SECRET-CONF-99999");
    expect(dummyClient.revealSecret).not.toHaveBeenCalled();
  });

  it("LoyaltySpreadsheet blocks TSV copy and omits points balance in row context menu when maskAmounts=true", async () => {
    const writeText = mockClipboardWrite();
    const { client } = createMockBackend();
    const rows: LoyaltyProgramDto[] = [
      {
        id: 7,
        name: "=qa-verify-airline-miles",
        kind: "airline",
        balance: "85000",
        unit: "miles",
        staleness: "fresh",
        owner_ids: [1],
        owners: [
          {
            person_id: 1,
            preferred_name: "qa-verify-adult-1",
            color: "#2563eb",
            position: 1,
            share_weight: 100,
          },
        ],
        is_joint: false,
        linked_accounts: [],
        notes: "+HYPERLINK(\"https://example.com\")",
        version: 1,
      },
    ];

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <LoyaltySpreadsheet
              client={client}
              rows={rows}
              today="2026-11-26"
              maskAmounts={true}
              onEditProgram={vi.fn()}
              onDataUpdated={vi.fn(async () => undefined)}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    expect(
      within(screen.getByTestId("loyalty-sheet-toolbar")).getByTestId("sheet-copy-tsv-btn"),
    ).toBeDisabled();

    // Right-click row and trigger Copy while maskAmounts=true: must NOT leak 85,000 miles!
    fireEvent.contextMenu(screen.getByTestId("loy-sheet-row-7"));
    const copyItem = await screen.findByRole("menuitem", { name: /^Copy$/i });
    fireEvent.click(copyItem);
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0]![0]).toBe("=qa-verify-airline-miles");
    expect(writeText.mock.calls[0]![0]).not.toContain("85,000");
    expect(writeText.mock.calls[0]![0]).not.toContain("85000");

    // Unmasked TSV export neutralizes formulas and never includes secrets.
    writeText.mockClear();
    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <LoyaltySpreadsheet
              client={client}
              rows={rows}
              today="2026-11-26"
              maskAmounts={false}
              onEditProgram={vi.fn()}
              onDataUpdated={vi.fn(async () => undefined)}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );
    fireEvent.click(
      within(screen.getByTestId("loyalty-sheet-toolbar")).getByTestId("sheet-copy-tsv-btn"),
    );
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const tsv = writeText.mock.calls[0]![0];
    expect(tsv).toContain("'=qa-verify-airline-miles");
    expect(tsv).toContain("'+HYPERLINK(\"https://example.com\")");
  });

  it("ContributionsScreen disables Rooms, Limits, and Entries TSV copy when maskAmounts=true and neutralizes formulas when unmasked", async () => {
    const writeText = mockClipboardWrite();
    const { client } = createMockBackend();
    const overview: ContributionsOverviewDto = {
      tax_year: 2026,
      starter_notice_visible: false,
      rooms: [
        {
          person_id: 1,
          person_name: "=qa-verify-adult-1",
          subtype_id: 1,
          account_kind: "retirement",
          subtype_code: "401k",
          subtype_label: "401(k)",
          tax_year: 2026,
          limit_id: 1,
          limit_amount_minor: "2350000",
          limit_note: null,
          limit_seeded: true,
          employee_used_minor: "1500000",
          employer_total_minor: "500000",
          rollover_total_minor: "0",
          remaining_room_minor: "850000",
          percent_used_bps: 6383,
          at_90_percent: false,
          at_100_percent: false,
          over_limit: false,
          accounts: [],
        },
      ],
      limits: [
        {
          id: 1,
          tax_year: 2026,
          person_id: 1,
          person_name: "qa-verify-adult-1",
          subtype_id: 1,
          account_kind: "retirement",
          subtype_code: "401k",
          subtype_label: "401(k)",
          limit_amount_minor: "2350000",
          note: "@limit-formula",
          seeded: true,
          version: 1,
        },
      ],
      entries: [
        {
          id: 1,
          account_id: 1,
          account_name: "qa-verify-401k",
          account_kind: "retirement",
          subtype_id: 1,
          subtype_label: "401(k)",
          primary_owner_id: 1,
          primary_owner_name: "qa-verify-adult-1",
          tax_year: 2026,
          contributed_on: "2026-03-15",
          amount_minor: "1500000",
          source: "employee",
          notes: "+entry-formula",
          over_limit: false,
          version: 1,
        },
      ],
    };

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <ContributionsScreen
              client={client}
              overview={overview}
              taxYear={2026}
              onChangeTaxYear={vi.fn()}
              people={[QA_PERSON]}
              accounts={[]}
              subtypes={[]}
              reportingCurrency="USD"
              reportingScale={2}
              today="2026-11-26"
              viewMode="spreadsheet"
              maskAmounts={true}
              onDataUpdated={vi.fn(async () => undefined)}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    expect(
      within(screen.getByTestId("ctr-rooms-sheet-toolbar")).getByTestId("sheet-copy-tsv-btn"),
    ).toBeDisabled();

    fireEvent.click(screen.getByRole("tab", { name: /Limits/i }));
    expect(
      within(screen.getByTestId("ctr-limits-sheet-toolbar")).getByTestId("sheet-copy-tsv-btn"),
    ).toBeDisabled();

    fireEvent.click(screen.getByRole("tab", { name: /Entries/i }));
    expect(
      within(screen.getByTestId("ctr-entries-sheet-toolbar")).getByTestId("sheet-copy-tsv-btn"),
    ).toBeDisabled();
    expect(writeText).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("tab", { name: /Dashboard/i }));

    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <ContributionsScreen
              client={client}
              overview={overview}
              taxYear={2026}
              onChangeTaxYear={vi.fn()}
              people={[QA_PERSON]}
              accounts={[]}
              subtypes={[]}
              reportingCurrency="USD"
              reportingScale={2}
              today="2026-11-26"
              viewMode="spreadsheet"
              maskAmounts={false}
              onDataUpdated={vi.fn(async () => undefined)}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.click(
      within(screen.getByTestId("ctr-rooms-sheet-toolbar")).getByTestId("sheet-copy-tsv-btn"),
    );
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0]![0]).toContain("'=qa-verify-adult-1");
  });

  it("buildAuditLogTsv neutralizes all formula prefixes and omits mcp_session_id / secrets", () => {
    const entries: AuditLogEntryDto[] = [
      {
        id: 1,
        recorded_at: "2026-11-26T12:00:00Z",
        actor_token_id: "=tok-admin",
        mcp_session_id: "bearer-secret-session-must-not-export",
        tool_name: "rekey_book",
        entity_table: "book_settings",
        record_id: "1",
        action: "+rekey",
        summary: "\r\t@summary-formula",
      },
    ];
    const tsv = buildAuditLogTsv(entries, DEFAULT_AUDIT_LOG_TSV_HEADERS);
    expect(tsv).toContain("'=tok-admin");
    expect(tsv).toContain("'+rekey");
    expect(tsv).toContain("'  @summary-formula");
    expect(tsv).not.toContain("bearer-secret-session-must-not-export");
  });
});

describe("Round 2 1-click Copy pills: zero credential leakage & rejected clipboard safety", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("SettingsHostedDiagnosticsCard rejects embedded user:pass@ credentials and never leaks bearer tokens", async () => {
    const writeText = mockClipboardWrite();
    const status: BookStatusDto = {
      unlocked: true,
      path: null,
      idle_minutes: 5,
      reporting_currency: "USD",
      host_url: "https://admin:topsecret@ledger.example.com/api",
      keychain_has_token: true,
    };

    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <SettingsHostedDiagnosticsCard bookMode="hosted" bookStatus={status} lockEpoch={1} />
        </ToastProvider>
      </I18nProvider>,
    );

    const copyBtn = screen.getByTestId("hosted-copy-url-btn");
    expect(copyBtn).toBeDisabled();
    fireEvent.click(copyBtn);
    expect(writeText).not.toHaveBeenCalled();

    // Even when a clean HTTPS URL is entered, only the normalized origin is copied, never credentials or tokens.
    fireEvent.change(screen.getByTestId("hosted-url-validator-input"), {
      target: { value: "https://ledger.example.com:8443/v1/books?token=should-strip" },
    });
    expect(copyBtn).not.toBeDisabled();
    fireEvent.click(copyBtn);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://ledger.example.com:8443"));
    expect(writeText.mock.calls[0]![0]).not.toContain("should-strip");
    expect(writeText.mock.calls[0]![0]).not.toContain("topsecret");
  });

  it("BenefitsScreen, DisconnectedScreen, and FolderPathInput handle rejected clipboard writes without unhandled rejections or false Copied state", async () => {
    const writeText = mockRejectedClipboard();
    const { client } = createMockBackend();
    const benefits: BenefitsRecordDto[] = [
      {
        id: 1,
        person_id: 1,
        person_name: "qa-verify-adult-1",
        program_name: "qa-verify-pension",
        login_username: "qa-verify-user",
        login_url: "https://benefits.example.com",
        notes: "Annual statement",
        version: 1,
      },
    ];

    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <BenefitsScreen
              client={client}
              benefits={benefits}
              people={[QA_PERSON]}
              viewMode="boxes"
              lockEpoch={1}
              onDataUpdated={vi.fn(async () => undefined)}
              onLockedError={vi.fn()}
            />
            <DisconnectedScreen
              hostUrl="https://ledger.example.com"
              settings={BASE_SETTINGS}
              onUpdateSettings={vi.fn()}
              onOpenSettings={vi.fn()}
              onOpenAbout={vi.fn()}
              onRetry={vi.fn(async () => undefined)}
              onChangeHost={vi.fn(async () => undefined)}
            />
            <FolderPathInput
              id="qa-folder-path"
              value="/var/lib/caishen/qa-verify-book"
              browseLabel="Browse"
              onChange={vi.fn()}
              onBrowse={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId("benefit-copy-username-1"));
    fireEvent.click(screen.getByTestId("disconnected-copy-host-btn"));
    fireEvent.click(screen.getByTestId("folder-path-copy-btn"));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(3));
    // Benefits pill must NOT flip to "Copied" when clipboard write failed.
    expect(screen.getByTestId("benefit-copy-username-1")).toHaveTextContent("qa-verify-user");
  });
});

describe("SecretFieldControl & useSecretActions lockEpoch wipe and ContextMenu password guard", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("clears both 30s reveal auto-hide and clipboard wipe countdown synchronously on lockEpoch change with zero post-lock timer leaks", async () => {
    vi.useFakeTimers();
    const req: SecretFieldReq = { entity: "account", id: 9, field: "login_password" };
    const client = {
      revealSecret: vi.fn(async () => ({ value: "qa-verify-secret-pw!" })),
      copySecretToClipboard: vi.fn(async () => ({
        copied: true,
        auto_clear_supported: true,
        clear_after_seconds: 15,
      })),
    } as unknown as CaiShenClient;

    function Harness({ lockEpoch }: { lockEpoch: number }) {
      const secretActions = useSecretActions({
        client,
        lockEpoch,
        onLockedError: vi.fn(),
        onNotice: vi.fn(),
      });
      return (
        <SecretFieldControl
          label="Password"
          hasSecret={true}
          isRevealed={secretActions.isRevealed(req)}
          revealedValue={secretActions.getValue(req)}
          valueTestId="sec-val"
          revealTestId="sec-reveal"
          copyTestId="sec-copy"
          copiedSecondsLeft={secretActions.copiedSecondsLeftFor(req)}
          revealedSecondsLeft={secretActions.revealedSecondsLeftFor(req)}
          onToggleReveal={() => void secretActions.toggleReveal(req)}
          onCopy={() => void secretActions.copySecret(req)}
        />
      );
    }

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <Harness lockEpoch={1} />
      </I18nProvider>,
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("sec-reveal"));
      fireEvent.click(screen.getByTestId("sec-copy"));
      await Promise.resolve();
    });

    expect(screen.getByTestId("sec-val")).toHaveTextContent("qa-verify-secret-pw!");
    expect(screen.getByTestId("secret-reveal-countdown")).toBeInTheDocument();
    expect(screen.getByTestId("secret-wipe-countdown")).toBeInTheDocument();

    // Lock the book (lockEpoch increments): plaintext and both countdowns must vanish synchronously.
    rerender(
      <I18nProvider initialLocale="en">
        <Harness lockEpoch={2} />
      </I18nProvider>,
    );

    expect(screen.getByTestId("sec-val")).not.toHaveTextContent("qa-verify-secret-pw!");
    expect(screen.queryByTestId("secret-reveal-countdown")).toBeNull();
    expect(screen.queryByTestId("secret-wipe-countdown")).toBeNull();

    // Advancing timers after lock must never resurrect plaintext or countdown pills.
    await act(async () => {
      vi.advanceTimersByTime(35_000);
    });
    expect(screen.getByTestId("sec-val")).not.toHaveTextContent("qa-verify-secret-pw!");
    expect(screen.queryByTestId("secret-reveal-countdown")).toBeNull();
    expect(screen.queryByTestId("secret-wipe-countdown")).toBeNull();
  });

  it("ContextMenuProvider blocks Cut and Copy on SettingsSecurityOverviewCard passphrase tester and PasswordInput even when Show is toggled", async () => {
    const writeText = mockClipboardWrite();

    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <SettingsSecurityOverviewCard
              settings={BASE_SETTINGS}
              idleMinutes={5}
              schemaVersion={18}
              lockEpoch={1}
            />
            <PasswordInput
              id="qa-unlock-pass"
              inputTestId="qa-unlock-pass-input"
              toggleTestId="qa-unlock-pass-toggle"
              value="qa-verify-unlock-secret"
              revealed={true}
              onChange={vi.fn()}
              onToggleReveal={vi.fn()}
              autoComplete="current-password"
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    // Open passphrase tester, type a candidate passphrase, and toggle Show (type="text").
    fireEvent.click(screen.getByTestId("settings-passphrase-tester-toggle"));
    const testerInput = screen.getByTestId("settings-passphrase-tester-input") as HTMLInputElement;
    fireEvent.change(testerInput, { target: { value: "qa-verify-candidate-passphrase!" } });
    testerInput.setSelectionRange(0, testerInput.value.length);

    // 1. Masked (type="password"): Cut & Copy must be disabled.
    fireEvent.contextMenu(testerInput);
    expect(await screen.findByRole("menuitem", { name: /^Cut$/i })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: /^Copy$/i })).toBeDisabled();

    // 2. Revealed (type="text"): Cut & Copy must STILL be disabled!
    fireEvent.click(screen.getByTestId("settings-passphrase-tester-reveal"));
    expect(testerInput.type).toBe("text");
    testerInput.setSelectionRange(0, testerInput.value.length);
    fireEvent.contextMenu(testerInput);
    expect(await screen.findByRole("menuitem", { name: /^Cut$/i })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: /^Copy$/i })).toBeDisabled();

    // 3. Revealed PasswordInput (UnlockScreen): Cut & Copy must STILL be disabled!
    const unlockInput = screen.getByTestId("qa-unlock-pass-input") as HTMLInputElement;
    expect(unlockInput.type).toBe("text");
    unlockInput.setSelectionRange(0, unlockInput.value.length);
    fireEvent.contextMenu(unlockInput);
    expect(await screen.findByRole("menuitem", { name: /^Cut$/i })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: /^Copy$/i })).toBeDisabled();

    expect(writeText).not.toHaveBeenCalled();
  });
});
