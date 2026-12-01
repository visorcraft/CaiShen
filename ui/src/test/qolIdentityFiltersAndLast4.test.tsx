/*
 * SPDX-FileCopyrightText: 2026 VisorCraft LLC
 * SPDX-License-Identifier: GPL-3.0-only
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { IdentityScoresScreen } from "@/components/IdentityScoresScreen";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CreditScoreDto, IdentityDocumentDto, PersonDto, ViewMode } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function installClipboardMock(impl?: (text: string) => Promise<void>) {
  const writeText = vi.fn(impl ?? (async () => {}));
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  return writeText;
}

function makeDoc(overrides: Partial<IdentityDocumentDto> & { id: number }): IdentityDocumentDto {
  return {
    person_id: 1,
    person_name: "qa-verify-adult-1",
    doc_type: "passport",
    issuing_region: "US",
    has_document_number: true,
    last4: "4321",
    license_class: null,
    endorsements: null,
    restrictions: null,
    issued_on: "2020-01-01",
    expires_on: "2028-01-01",
    days_until_expiry: null,
    name_on_document: "QA Verify Adult One",
    notes: null,
    version: 1,
    ...overrides,
  };
}

function makeScore(overrides: Partial<CreditScoreDto> & { id: number }): CreditScoreDto {
  return {
    person_id: 1,
    person_name: "qa-verify-adult-1",
    bureau: "Experian",
    score: 760,
    recorded_on: "2026-06-01",
    notes: null,
    version: 1,
    ...overrides,
  };
}

const QA_PEOPLE: PersonDto[] = [
  {
    id: 1,
    preferred_name: "qa-verify-adult-1",
    legal_name: "QA Verify Adult One",
    kind: "adult",
    color: "#3b82f6",
    archived: false,
  },
  {
    id: 2,
    preferred_name: "qa-verify-adult-2",
    legal_name: "QA Verify Adult Two",
    kind: "adult",
    color: "#10b981",
    archived: false,
  },
];

const QA_DOCS: IdentityDocumentDto[] = [
  makeDoc({
    id: 1,
    person_id: 1,
    person_name: "qa-verify-adult-1",
    doc_type: "passport",
    issuing_region: "US",
    last4: "1122",
    has_document_number: true,
  }),
  makeDoc({
    id: 2,
    person_id: 1,
    person_name: "qa-verify-adult-1",
    doc_type: "driver_license",
    issuing_region: "WA",
    last4: "3344",
    has_document_number: true,
  }),
  makeDoc({
    id: 3,
    person_id: 2,
    person_name: "qa-verify-adult-2",
    doc_type: "global_entry",
    issuing_region: "US",
    last4: "5566",
    has_document_number: true,
  }),
  makeDoc({
    id: 4,
    person_id: 2,
    person_name: "qa-verify-adult-2",
    doc_type: "passport",
    issuing_region: "US",
    last4: null,
    has_document_number: false,
  }),
];

const QA_SCORES: CreditScoreDto[] = [
  makeScore({ id: 10, person_id: 1, person_name: "qa-verify-adult-1", bureau: "Experian", score: 780 }),
  makeScore({ id: 11, person_id: 2, person_name: "qa-verify-adult-2", bureau: "Equifax", score: 740 }),
];

function renderScreen(opts: {
  viewMode?: ViewMode;
  lockEpoch?: number;
  documents?: IdentityDocumentDto[];
  people?: PersonDto[];
  client?: ReturnType<typeof createMockBackend>["client"];
}) {
  const backend = createMockBackend({ unlocked: true, today: "2026-06-15" });
  const client = opts.client ?? backend.client;
  const props = {
    client,
    documents: opts.documents ?? QA_DOCS,
    creditScores: QA_SCORES,
    latestCreditScores: QA_SCORES,
    people: opts.people ?? QA_PEOPLE,
    viewMode: opts.viewMode ?? ("boxes" as ViewMode),
    today: "2026-06-15",
    lockEpoch: opts.lockEpoch ?? 0,
    onDataUpdated: vi.fn(async () => {}),
    onLockedError: vi.fn(),
  };

  const utils = render(
    <I18nProvider initialLocale="en">
      <ToastProvider>
        <ContextMenuProvider>
          <IdentityScoresScreen {...props} />
        </ContextMenuProvider>
      </ToastProvider>
    </I18nProvider>,
  );

  return {
    ...utils,
    backend,
    rerenderWith: (overrides: Partial<typeof props>) =>
      utils.rerender(
        <I18nProvider initialLocale="en">
          <ToastProvider>
            <ContextMenuProvider>
              <IdentityScoresScreen {...props} {...overrides} />
            </ContextMenuProvider>
          </ToastProvider>
        </I18nProvider>,
      ),
  };
}

describe("Iteration 066: Identity document person & doc-type filter pills + quick-copy last4", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders PersonFilterBar and doc-type pills with accurate live counts and filters Boxes view", async () => {
    const user = userEvent.setup();
    renderScreen({ viewMode: "boxes" });

    const personFilter = screen.getByTestId("id-person-filter");
    const typeFilter = screen.getByTestId("id-doc-type-filter");

    // Initial counts across all 4 documents
    expect(within(typeFilter).getByTestId("id-doc-type-pill-all")).toHaveAttribute("title", "All types (4)");
    expect(within(typeFilter).getByTestId("id-doc-type-pill-driver_license")).toHaveAttribute("title", "Driver's license (1)");
    expect(within(typeFilter).getByTestId("id-doc-type-pill-passport")).toHaveAttribute("title", "Passport (2)");
    expect(within(typeFilter).getByTestId("id-doc-type-pill-global_entry")).toHaveAttribute("title", "Global Entry (1)");
    expect(within(typeFilter).getByTestId("id-doc-type-pill-all")).toHaveAttribute("aria-pressed", "true");

    // Filter by Passport -> shows docs 1 & 4
    await user.click(within(typeFilter).getByTestId("id-doc-type-pill-passport"));
    expect(within(typeFilter).getByTestId("id-doc-type-pill-passport")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("id-doc-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("id-doc-row-4")).toBeInTheDocument();
    expect(screen.queryByTestId("id-doc-row-2")).not.toBeInTheDocument();
    expect(screen.queryByTestId("id-doc-row-3")).not.toBeInTheDocument();

    // Combine with person adult-1 -> shows only doc 1, and doc-type counts update for adult-1
    await user.click(within(personFilter).getByRole("button", { name: "qa-verify-adult-1" }));
    expect(within(typeFilter).getByTestId("id-doc-type-pill-all")).toHaveAttribute("title", "All types (2)");
    expect(within(typeFilter).getByTestId("id-doc-type-pill-passport")).toHaveAttribute("title", "Passport (1)");
    expect(within(typeFilter).getByTestId("id-doc-type-pill-driver_license")).toHaveAttribute("title", "Driver's license (1)");
    expect(within(typeFilter).getByTestId("id-doc-type-pill-global_entry")).toHaveAttribute("title", "Global Entry (0)");
    expect(screen.getByTestId("id-doc-row-1")).toBeInTheDocument();
    expect(screen.queryByTestId("id-doc-row-4")).not.toBeInTheDocument();
  });

  it("filters Spreadsheet view cleanly and shows clear-filters CTA on empty-match combination in both views", async () => {
    const user = userEvent.setup();
    const { rerenderWith } = renderScreen({ viewMode: "boxes" });

    // Select adult-1 + Global Entry -> 0 matches (adult-1 has no Global Entry)
    await user.click(within(screen.getByTestId("id-person-filter")).getByRole("button", { name: "qa-verify-adult-1" }));
    await user.click(screen.getByTestId("id-doc-type-pill-global_entry"));

    // Boxes filtered-empty state
    expect(screen.getByTestId("id-filtered-empty")).toBeInTheDocument();
    expect(screen.getByTestId("id-clear-filters-btn")).toBeInTheDocument();
    expect(screen.queryByTestId("id-doc-row-1")).not.toBeInTheDocument();

    // Switch to Spreadsheet view while filters still yield 0 matches
    rerenderWith({ viewMode: "spreadsheet" });
    const sheet = screen.getByTestId("identity-docs-spreadsheet");
    expect(within(sheet).getByTestId("id-filtered-empty")).toBeInTheDocument();
    const clearBtn = within(sheet).getByTestId("id-clear-filters-btn");

    // Click Clear filters -> restores all 4 rows in Spreadsheet view
    await user.click(clearBtn);
    expect(within(sheet).getByTestId("id-doc-row-1")).toBeInTheDocument();
    expect(within(sheet).getByTestId("id-doc-row-2")).toBeInTheDocument();
    expect(within(sheet).getByTestId("id-doc-row-3")).toBeInTheDocument();
    expect(within(sheet).getByTestId("id-doc-row-4")).toBeInTheDocument();

    // Filter by driver_license in Spreadsheet view -> only doc 2 visible
    await user.click(screen.getByTestId("id-doc-type-pill-driver_license"));
    expect(within(sheet).getByTestId("id-doc-row-2")).toBeInTheDocument();
    expect(within(sheet).queryByTestId("id-doc-row-1")).not.toBeInTheDocument();
  });

  it("resets active person and document-type filters when lockEpoch increments", async () => {
    const user = userEvent.setup();
    const { rerenderWith } = renderScreen({ viewMode: "boxes", lockEpoch: 1 });

    await user.click(within(screen.getByTestId("id-person-filter")).getByRole("button", { name: "qa-verify-adult-2" }));
    await user.click(screen.getByTestId("id-doc-type-pill-global_entry"));
    expect(screen.getByTestId("id-doc-row-3")).toBeInTheDocument();
    expect(screen.queryByTestId("id-doc-row-1")).not.toBeInTheDocument();

    // Lock / unlock bumps lockEpoch -> filters reset cleanly
    rerenderWith({ lockEpoch: 2 });
    expect(screen.getByTestId("id-doc-type-pill-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("id-doc-row-1")).toBeInTheDocument();
    expect(screen.getByTestId("id-doc-row-2")).toBeInTheDocument();
    expect(screen.getByTestId("id-doc-row-3")).toBeInTheDocument();
    expect(screen.getByTestId("id-doc-row-4")).toBeInTheDocument();
  });

  it("copies exact non-secret last4 digits via plain clipboard in Boxes and Spreadsheet without touching secret IPC", async () => {
    const user = userEvent.setup();
    const writeText = installClipboardMock();
    const backend = createMockBackend({ unlocked: true, today: "2026-06-15" });
    const copySecretSpy = vi.spyOn(backend.client, "copySecretToClipboard");
    const revealSecretSpy = vi.spyOn(backend.client, "revealSecret");

    const { rerenderWith } = renderScreen({ viewMode: "boxes", client: backend.client });

    // Boxes view: doc 1 has last4 "1122", doc 4 has null last4 (no pill rendered)
    const boxPill = screen.getByTestId("id-doc-last4-pill-1");
    expect(boxPill).toHaveTextContent("••••1122");
    expect(screen.queryByTestId("id-doc-last4-pill-4")).not.toBeInTheDocument();

    await user.click(boxPill);
    expect(writeText).toHaveBeenLastCalledWith("1122");
    expect(boxPill).toHaveTextContent("✓ Copied");
    expect(copySecretSpy).not.toHaveBeenCalled();
    expect(revealSecretSpy).not.toHaveBeenCalled();

    // Spreadsheet view: compact pill copies exact last4 digits without invoking secret IPC
    rerenderWith({ viewMode: "spreadsheet" });
    const sheet = screen.getByTestId("identity-docs-spreadsheet");
    const sheetPill = within(sheet).getByTestId("sheet-id-doc-last4-pill-2");
    expect(sheetPill).toHaveClass("last4-copy-pill--compact");
    expect(sheetPill).toHaveTextContent("••••3344");
    expect(within(sheet).queryByTestId("sheet-id-doc-last4-pill-4")).not.toBeInTheDocument();

    await user.click(sheetPill);
    expect(writeText).toHaveBeenLastCalledWith("3344");
    expect(sheetPill).toHaveTextContent("✓ Copied");
    expect(copySecretSpy).not.toHaveBeenCalled();
    expect(revealSecretSpy).not.toHaveBeenCalled();
  });
});
