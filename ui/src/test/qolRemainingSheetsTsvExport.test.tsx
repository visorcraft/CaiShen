// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { ToastProvider } from "@/components/ToastProvider";
import { ContributionsScreen } from "@/components/ContributionsScreen";
import { BenefitsScreen } from "@/components/BenefitsScreen";
import { IdentityScoresScreen } from "@/components/IdentityScoresScreen";
import { AgendaScreen } from "@/components/AgendaScreen";
import { makeQaRow } from "./mockTransport";
import type { CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  AccountSubtypeDto,
  AgendaItemDto,
  AgendaViewDto,
  BenefitsRecordDto,
  ContributionsOverviewDto,
  CreditScoreDto,
  IdentityDocumentDto,
  PersonDto,
} from "@/ipc/types";

function mockClipboardWrite() {
  const writeText = vi.fn(async (_text: string) => undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  return writeText;
}

const QA_PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "qa-verify-adult-1",
    preferred_name: "qa-verify-adult-1",
    kind: "adult",
    color: "#2563eb",
    relationship: null,
    archived: false,
  },
];

const QA_SUBTYPES: AccountSubtypeDto[] = [
  {
    id: 10,
    account_kind: "retirement",
    code: "roth_ira",
    label: "Roth IRA",
    seeded: true,
  },
];

const QA_ACCOUNTS: AccountRowDto[] = [
  makeQaRow({
    id: 101,
    name: "=HYPERLINK(\"https://example.com\")",
    kind: "retirement",
    subtype: "roth_ira",
    bucket: "retirement",
    balance_minor: "1500000",
    converted_balance_minor: "1500000",
    last_checked: "2026-04-15",
    staleness: "fresh",
    owner_ids: [1],
    owner_names: ["qa-verify-adult-1"],
    primary_owner_color: "#2563eb",
    is_joint: false,
  }),
];

function makeContributionsOverview(): ContributionsOverviewDto {
  return {
    tax_year: 2026,
    starter_notice_visible: false,
    rooms: [
      {
        person_id: 1,
        person_name: "qa-verify-adult-1",
        subtype_id: 10,
        subtype_code: "roth_ira",
        subtype_label: "=HYPERLINK(\"https://example.com\")",
        account_kind: "retirement",
        tax_year: 2026,
        limit_id: 50,
        limit_amount_minor: "700000",
        limit_seeded: true,
        limit_note: "@cmd('room')",
        employee_used_minor: "350000",
        employer_total_minor: "50000",
        rollover_total_minor: "0",
        remaining_room_minor: "350000",
        percent_used_bps: 5000,
        at_90_percent: false,
        at_100_percent: false,
        over_limit: false,
        accounts: [],
      },
    ],
    limits: [
      {
        id: 50,
        person_id: 1,
        person_name: "qa-verify-adult-1",
        subtype_id: 10,
        subtype_code: "roth_ira",
        subtype_label: "Roth IRA",
        account_kind: "retirement",
        tax_year: 2026,
        limit_amount_minor: "700000",
        seeded: true,
        note: "@cmd('limit')\tnote",
        version: 1,
      },
    ],
    entries: [
      {
        id: 60,
        account_id: 101,
        account_name: "=HYPERLINK(\"https://example.com\")",
        account_kind: "retirement",
        subtype_id: 10,
        subtype_label: "Roth IRA",
        primary_owner_id: 1,
        primary_owner_name: "qa-verify-adult-1",
        contributed_on: "2026-04-01",
        tax_year: 2026,
        amount_minor: "350000",
        source: "employee",
        notes: "@cmd('entry')\tpayroll",
        over_limit: false,
        version: 1,
      },
    ],
  };
}

function makeBenefits(): BenefitsRecordDto[] {
  return [
    {
      id: 71,
      person_id: 1,
      person_name: "qa-verify-adult-1",
      program_name: "=HYPERLINK(\"https://example.com\")",
      login_id: 90,
      login_url: "https://example.com/secret-benefits-portal",
      login_username: "qa-benefit-user",
      notes: "@cmd('benefit')\tannual enrollment",
      version: 1,
    },
  ];
}

function makeIdentityDocuments(): IdentityDocumentDto[] {
  return [
    {
      id: 81,
      person_id: 1,
      person_name: "qa-verify-adult-1",
      doc_type: "passport",
      issuing_region: "=SUM(1,2)",
      has_document_number: true,
      last4: "9876",
      license_class: null,
      endorsements: null,
      restrictions: null,
      issued_on: "2024-01-10",
      expires_on: "2034-01-10",
      name_on_document: "QA Verify Adult",
      notes: "@cmd('doc')\trenew early",
      version: 1,
    },
  ];
}

function makeCreditScores(): CreditScoreDto[] {
  return [
    {
      id: 91,
      person_id: 1,
      person_name: "qa-verify-adult-1",
      bureau: "Experian",
      score: 740,
      recorded_on: "2026-01-15",
      notes: "Baseline",
      version: 1,
    },
    {
      id: 92,
      person_id: 1,
      person_name: "qa-verify-adult-1",
      bureau: "=HYPERLINK(\"https://example.com\")",
      score: 780,
      recorded_on: "2026-04-15",
      notes: "@cmd('score')\tupdated",
      version: 1,
    },
    {
      id: 93,
      person_id: 1,
      person_name: "qa-verify-adult-1",
      bureau: "Experian",
      score: 775,
      recorded_on: "2026-04-10",
      notes: "Improved",
      version: 1,
    },
  ];
}

function makeAgendaView(): AgendaViewDto {
  const items: AgendaItemDto[] = [
    {
      item_key: "doc-exp-81",
      kind: "document_expiration",
      title: "=HYPERLINK(\"https://example.com\")",
      subtitle: "@cmd('detail')\tPassport renewal",
      due_on: "2026-05-01",
      days_remaining: 16,
      overdue: false,
      person_id: 1,
      person_name: "qa-verify-adult-1",
      owner_ids: [1],
      source_table: "identity_document",
      source_id: 81,
      amount_minor: "13000",
      currency: "USD",
      remaining_miles: null,
      current_odometer_miles: null,
      mileage_cap: null,
      percent_used_bps: null,
    },
  ];
  return {
    as_of: "2026-04-15",
    items,
    settings: {
      document_expiry_days: 180,
      policy_renewal_days: 45,
      warranty_days: 60,
      warranty_miles: 1000,
      promo_rate_days: 45,
      signup_bonus_days: 45,
      annual_fee_days: 45,
      tax_installment_days: 21,
      rate_lock_days: 60,
      manual_premium_days: 21,
      notifications_enabled: true,
      version: 1,
    },
  };
}

describe("ContributionsScreen Copy TSV export", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("copies formula-sanitized TSV for Rooms, Limits, and Entries spreadsheets", async () => {
    const writeText = mockClipboardWrite();
    const revealSecretSpy = vi.fn(async () => ({ value: "SECRET-NEVER-CALLED" }));
    const client = { revealSecret: revealSecretSpy } as unknown as CaiShenClient;

    render(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <ContributionsScreen
              client={client}
              overview={makeContributionsOverview()}
              taxYear={2026}
              onChangeTaxYear={() => {}}
              people={QA_PEOPLE}
              accounts={QA_ACCOUNTS}
              subtypes={QA_SUBTYPES}
              viewMode="spreadsheet"
              maskAmounts={false}
              today="2026-04-15"
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={async () => {}}
              onLockedError={() => {}}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    // 1. Rooms tab
    const roomsToolbar = screen.getByTestId("ctr-rooms-sheet-toolbar");
    fireEvent.click(within(roomsToolbar).getByTestId("sheet-copy-tsv-btn"));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));

    const roomsTsv = writeText.mock.calls[0]?.[0] ?? "";
    const roomsLines = roomsTsv.split("\n");
    expect(roomsLines).toHaveLength(2);
    const roomsCols = (roomsLines[1] ?? "").split("\t");
    expect(roomsCols[0]).toBe("qa-verify-adult-1");
    expect(roomsCols[1]).toBe("'=HYPERLINK(\"https://example.com\")");
    expect(roomsCols[3]).toBe("$3,500.00");
    expect(roomsCols[4]).toBe("$7,000.00");
    expect(roomsCols[5]).toBe("$3,500.00");
    expect(roomsCols[6]).toBe("50%");

    // 2. Limits tab
    fireEvent.click(screen.getByRole("tab", { name: /Limits/i }));
    const limitsToolbar = screen.getByTestId("ctr-limits-sheet-toolbar");
    fireEvent.click(within(limitsToolbar).getByTestId("sheet-copy-tsv-btn"));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));

    const limitsTsv = writeText.mock.calls[1]?.[0] ?? "";
    const limitsCols = (limitsTsv.split("\n")[1] ?? "").split("\t");
    expect(limitsCols[0]).toBe("qa-verify-adult-1");
    expect(limitsCols[3]).toBe("$7,000.00");
    expect(limitsCols[4]).toBe("'@cmd('limit') note");

    // 3. Entries tab
    fireEvent.click(screen.getByRole("tab", { name: /Entries/i }));
    const entriesToolbar = screen.getByTestId("ctr-entries-sheet-toolbar");
    fireEvent.click(within(entriesToolbar).getByTestId("sheet-copy-tsv-btn"));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(3));

    const entriesTsv = writeText.mock.calls[2]?.[0] ?? "";
    const entriesCols = (entriesTsv.split("\n")[1] ?? "").split("\t");
    expect(entriesCols[1]).toBe("'=HYPERLINK(\"https://example.com\")");
    expect(entriesCols[2]).toBe("qa-verify-adult-1");
    expect(entriesCols[5]).toBe("$3,500.00");
    expect(entriesCols[6]).toBe("'@cmd('entry') payroll");
    expect(revealSecretSpy).not.toHaveBeenCalled();
  });

  it("disables Copy TSV on all Contributions spreadsheets when maskAmounts is true", () => {
    const writeText = mockClipboardWrite();
    const client = {} as unknown as CaiShenClient;

    render(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <ContributionsScreen
              client={client}
              overview={makeContributionsOverview()}
              taxYear={2026}
              onChangeTaxYear={() => {}}
              people={QA_PEOPLE}
              accounts={QA_ACCOUNTS}
              subtypes={QA_SUBTYPES}
              viewMode="spreadsheet"
              maskAmounts={true}
              today="2026-04-15"
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={async () => {}}
              onLockedError={() => {}}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    const roomsBtn = within(screen.getByTestId("ctr-rooms-sheet-toolbar")).getByTestId(
      "sheet-copy-tsv-btn",
    ) as HTMLButtonElement;
    expect(roomsBtn.disabled).toBe(true);
    fireEvent.click(roomsBtn);

    fireEvent.click(screen.getByRole("tab", { name: /Limits/i }));
    const limitsBtn = within(screen.getByTestId("ctr-limits-sheet-toolbar")).getByTestId(
      "sheet-copy-tsv-btn",
    ) as HTMLButtonElement;
    expect(limitsBtn.disabled).toBe(true);
    fireEvent.click(limitsBtn);

    fireEvent.click(screen.getByRole("tab", { name: /Entries/i }));
    const entriesBtn = within(screen.getByTestId("ctr-entries-sheet-toolbar")).getByTestId(
      "sheet-copy-tsv-btn",
    ) as HTMLButtonElement;
    expect(entriesBtn.disabled).toBe(true);
    fireEvent.click(entriesBtn);

    expect(writeText).not.toHaveBeenCalled();
  });
});

describe("BenefitsScreen Copy TSV export", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("copies formula-sanitized non-secret TSV and never leaks portal URL or calls revealSecret", async () => {
    const writeText = mockClipboardWrite();
    const revealSecretSpy = vi.fn(async () => ({ value: "SECRET-PORTAL-PASS" }));
    const client = { revealSecret: revealSecretSpy } as unknown as CaiShenClient;

    render(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <BenefitsScreen
              client={client}
              benefits={makeBenefits()}
              people={QA_PEOPLE}
              viewMode="spreadsheet"
              onDataUpdated={async () => {}}
              onLockedError={() => {}}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    const toolbar = screen.getByTestId("benefits-sheet-toolbar");
    fireEvent.click(within(toolbar).getByTestId("sheet-copy-tsv-btn"));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));

    const copied = writeText.mock.calls[0]?.[0] ?? "";
    const lines = copied.split("\n");
    expect(lines).toHaveLength(2);
    const cols = (lines[1] ?? "").split("\t");
    expect(cols).toHaveLength(4);
    expect(cols[0]).toBe("'=HYPERLINK(\"https://example.com\")");
    expect(cols[1]).toBe("qa-verify-adult-1");
    expect(cols[2]).toBe("qa-benefit-user");
    expect(cols[3]).toBe("'@cmd('benefit') annual enrollment");

    expect(copied).not.toContain("secret-benefits-portal");
    expect(copied).not.toContain("SECRET-PORTAL-PASS");
    expect(revealSecretSpy).not.toHaveBeenCalled();
  });
});

describe("IdentityScoresScreen Copy TSV export", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("copies formula-sanitized Identity Documents TSV while strictly excluding document number and last4", async () => {
    const writeText = mockClipboardWrite();
    const revealSecretSpy = vi.fn(async () => ({ value: "SECRET-DOC-99999876" }));
    const client = { revealSecret: revealSecretSpy } as unknown as CaiShenClient;

    render(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <IdentityScoresScreen
              client={client}
              documents={makeIdentityDocuments()}
              creditScores={makeCreditScores()}
              latestCreditScores={makeCreditScores().slice(1)}
              people={QA_PEOPLE}
              viewMode="spreadsheet"
              today="2026-04-15"
              lockEpoch={0}
              onDataUpdated={async () => {}}
              onLockedError={() => {}}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    const docsToolbar = screen.getByTestId("identity-docs-sheet-toolbar");
    fireEvent.click(within(docsToolbar).getByTestId("sheet-copy-tsv-btn"));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));

    const copied = writeText.mock.calls[0]?.[0] ?? "";
    const lines = copied.split("\n");
    expect(lines).toHaveLength(2);
    const cols = (lines[1] ?? "").split("\t");
    expect(cols).toHaveLength(6);
    expect(cols[0]).toBe("qa-verify-adult-1");
    expect(cols[1]).toBe("Passport");
    expect(cols[2]).toBe("'=SUM(1,2)");
    expect(cols[5]).toBe("'@cmd('doc') renew early");

    expect(copied).not.toContain("9876");
    expect(copied).not.toContain("SECRET-DOC-99999876");
    expect(revealSecretSpy).not.toHaveBeenCalled();
  });

  it("copies formula-sanitized Credit Scores TSV including signed delta", async () => {
    const writeText = mockClipboardWrite();
    const revealSecretSpy = vi.fn(async () => ({ value: "SECRET-NEVER" }));
    const client = { revealSecret: revealSecretSpy } as unknown as CaiShenClient;

    render(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <IdentityScoresScreen
              client={client}
              documents={makeIdentityDocuments()}
              creditScores={makeCreditScores()}
              latestCreditScores={makeCreditScores().slice(1)}
              people={QA_PEOPLE}
              viewMode="spreadsheet"
              today="2026-04-15"
              lockEpoch={0}
              onDataUpdated={async () => {}}
              onLockedError={() => {}}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.click(screen.getByRole("tab", { name: /Credit scores/i }));
    const scoresToolbar = screen.getByTestId("identity-scores-sheet-toolbar");
    fireEvent.click(within(scoresToolbar).getByTestId("sheet-copy-tsv-btn"));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));

    const copied = writeText.mock.calls[0]?.[0] ?? "";
    const lines = copied.split("\n");
    expect(lines).toHaveLength(4);
    // Default sort is date desc: 2026-04-15 (=HYPERLINK), 2026-04-10 (Experian +35), 2026-01-15 (Experian baseline)
    const row1Cols = (lines[1] ?? "").split("\t");
    expect(row1Cols[0]).toBe("qa-verify-adult-1");
    expect(row1Cols[1]).toBe("'=HYPERLINK(\"https://example.com\")");
    expect(row1Cols[2]).toBe("780");
    expect(row1Cols[5]).toBe("'@cmd('score') updated");

    const row2Cols = (lines[2] ?? "").split("\t");
    expect(row2Cols[1]).toBe("Experian");
    expect(row2Cols[2]).toBe("775");
    expect(row2Cols[4]).toBe("+35");
    expect(revealSecretSpy).not.toHaveBeenCalled();
  });

  it("disables Credit scores Copy TSV when maskAmounts is true while unmasked TSV still exports scores and signed deltas", async () => {
    const writeText = mockClipboardWrite();
    const client = {} as unknown as CaiShenClient;
    const screenProps = {
      client,
      documents: makeIdentityDocuments(),
      creditScores: makeCreditScores(),
      latestCreditScores: makeCreditScores().slice(1),
      people: QA_PEOPLE,
      viewMode: "spreadsheet" as const,
      today: "2026-04-15",
      lockEpoch: 0,
      onDataUpdated: async () => {},
      onLockedError: () => {},
    };

    const { rerender } = render(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <IdentityScoresScreen {...screenProps} maskAmounts={false} />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.click(screen.getByRole("tab", { name: /Credit scores/i }));
    const scoresToolbar = screen.getByTestId("identity-scores-sheet-toolbar");
    fireEvent.click(within(scoresToolbar).getByTestId("sheet-copy-tsv-btn"));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));

    const copied = writeText.mock.calls[0]?.[0] ?? "";
    expect(copied).toContain("740");
    expect(copied).toContain("775");
    expect(copied).toContain("780");
    expect(copied).toContain("+35");

    rerender(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <IdentityScoresScreen {...screenProps} maskAmounts={true} />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    const maskedBtn = within(screen.getByTestId("identity-scores-sheet-toolbar")).getByTestId(
      "sheet-copy-tsv-btn",
    ) as HTMLButtonElement;
    expect(maskedBtn.disabled).toBe(true);
    fireEvent.click(maskedBtn);
    expect(writeText).toHaveBeenCalledTimes(1);
  });
});

describe("AgendaScreen Copy TSV export", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("copies formula-sanitized Reminders TSV and disables Copy TSV when maskAmounts is true", async () => {
    const writeText = mockClipboardWrite();
    const revealSecretSpy = vi.fn(async () => ({ value: "SECRET-NEVER" }));
    const client = { revealSecret: revealSecretSpy } as unknown as CaiShenClient;

    const { rerender } = render(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <AgendaScreen
              client={client}
              view={makeAgendaView()}
              people={QA_PEOPLE}
              lastNotificationSync={null}
              onNotificationSynced={() => {}}
              viewMode="spreadsheet"
              maskAmounts={false}
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={async () => {}}
              onLockedError={() => {}}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    const toolbar = screen.getByTestId("agenda-sheet-toolbar");
    fireEvent.click(within(toolbar).getByTestId("sheet-copy-tsv-btn"));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));

    const copied = writeText.mock.calls[0]?.[0] ?? "";
    const lines = copied.split("\n");
    expect(lines).toHaveLength(2);
    expect((lines[0] ?? "").split("\t")).toEqual([
      "Title",
      "Status",
      "Category",
      "Owner",
      "Date",
      "Timing",
      "Amount",
    ]);
    const cols = (lines[1] ?? "").split("\t");
    expect(cols).toHaveLength(7);
    expect(cols[0]).toBe("'=HYPERLINK(\"https://example.com\") - @cmd('detail') Passport renewal");
    expect(cols[1]).toBe("Upcoming");
    expect(cols[2]).toBe("Document expiration");
    expect(cols[3]).toBe("qa-verify-adult-1");
    expect(cols[6]).toBe("$130.00");
    expect(revealSecretSpy).not.toHaveBeenCalled();

    // Verify maskAmounts=true disables Copy TSV on Agenda spreadsheet
    rerender(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <AgendaScreen
              client={client}
              view={makeAgendaView()}
              people={QA_PEOPLE}
              lastNotificationSync={null}
              onNotificationSynced={() => {}}
              viewMode="spreadsheet"
              maskAmounts={true}
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={async () => {}}
              onLockedError={() => {}}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    const maskedBtn = within(screen.getByTestId("agenda-sheet-toolbar")).getByTestId(
      "sheet-copy-tsv-btn",
    ) as HTMLButtonElement;
    expect(maskedBtn.disabled).toBe(true);
    fireEvent.click(maskedBtn);
    expect(writeText).toHaveBeenCalledTimes(1);
  });
});
