/*
 * SPDX-FileCopyrightText: 2026 VisorCraft LLC
 * SPDX-License-Identifier: GPL-3.0-only
 */

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  IdentityScoresScreen,
  classifyDocumentExpiryBucket,
  computeDocumentExpiryCounts,
  filterDocumentsByExpiry,
} from "@/components/IdentityScoresScreen";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CreditScoreDto, IdentityDocumentDto, PersonDto, ViewMode } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function makeDoc(overrides: Partial<IdentityDocumentDto> & { id: number }): IdentityDocumentDto {
  return {
    person_id: 1,
    person_name: "qa-verify-adult-1",
    doc_type: "passport",
    issuing_region: "US",
    has_document_number: false,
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

const TODAY = "2026-06-15";

const MIXED_DOCS: IdentityDocumentDto[] = [
  makeDoc({
    id: 1,
    person_id: 1,
    person_name: "qa-verify-adult-1",
    doc_type: "passport",
    expires_on: "2026-06-01", // expired (-14d)
  }),
  makeDoc({
    id: 2,
    person_id: 1,
    person_name: "qa-verify-adult-1",
    doc_type: "driver_license",
    expires_on: "2026-06-15", // expiring today (0d -> expiring-180d)
  }),
  makeDoc({
    id: 3,
    person_id: 2,
    person_name: "qa-verify-adult-2",
    doc_type: "global_entry",
    expires_on: "2026-12-12", // exactly 180d -> expiring-180d
  }),
  makeDoc({
    id: 4,
    person_id: 2,
    person_name: "qa-verify-adult-2",
    doc_type: "passport_card",
    expires_on: "2026-12-13", // 181d -> valid
  }),
  makeDoc({
    id: 5,
    person_id: 1,
    person_name: "qa-verify-adult-1",
    doc_type: "other",
    expires_on: null, // blank -> valid
  }),
];

const QA_SCORES: CreditScoreDto[] = [
  makeScore({ id: 10, person_id: 1, bureau: "Experian", score: 775, recorded_on: "2026-06-01" }),
];

function renderScreen(opts: {
  documents?: IdentityDocumentDto[];
  creditScores?: CreditScoreDto[];
  latestCreditScores?: CreditScoreDto[];
  viewMode?: ViewMode;
  today?: string;
  lockEpoch?: number;
}) {
  const today = opts.today ?? TODAY;
  const backend = createMockBackend({ unlocked: true, today });
  const props = {
    client: backend.client,
    documents: opts.documents ?? MIXED_DOCS,
    creditScores: opts.creditScores ?? QA_SCORES,
    latestCreditScores: opts.latestCreditScores ?? opts.creditScores ?? QA_SCORES,
    people: QA_PEOPLE,
    viewMode: opts.viewMode ?? ("boxes" as ViewMode),
    today,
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

describe("Iteration 166: Identity document expiry filter pills & collapsible forms", () => {
  describe("strict UTC classifyDocumentExpiryBucket, counts, and filter helpers", () => {
    it("classifies days < 0, 0, 180, 181, leap year Feb 29, and blank expires_on strictly in UTC", () => {
      // Standard boundaries relative to 2026-06-15
      expect(classifyDocumentExpiryBucket("2026-06-14", TODAY)).toBe("expired");
      expect(classifyDocumentExpiryBucket("2026-06-15", TODAY)).toBe("expiring-180d");
      expect(classifyDocumentExpiryBucket("2026-12-12", TODAY)).toBe("expiring-180d"); // exact +180d
      expect(classifyDocumentExpiryBucket("2026-12-13", TODAY)).toBe("valid"); // +181d

      // Leap year Feb 29 (2024 is leap year): 2024-02-29 + 180d = 2024-08-27
      expect(classifyDocumentExpiryBucket("2024-02-28", "2024-02-29")).toBe("expired");
      expect(classifyDocumentExpiryBucket("2024-02-29", "2024-02-29")).toBe("expiring-180d");
      expect(classifyDocumentExpiryBucket("2024-08-27", "2024-02-29")).toBe("expiring-180d");
      expect(classifyDocumentExpiryBucket("2024-08-28", "2024-02-29")).toBe("valid");

      // Blank, null, undefined, and invalid dates fall back to valid
      expect(classifyDocumentExpiryBucket(null, TODAY)).toBe("valid");
      expect(classifyDocumentExpiryBucket(undefined, TODAY)).toBe("valid");
      expect(classifyDocumentExpiryBucket("", TODAY)).toBe("valid");
      expect(classifyDocumentExpiryBucket("   ", TODAY)).toBe("valid");
      expect(classifyDocumentExpiryBucket("2025-02-29", TODAY)).toBe("valid"); // invalid non-leap Feb 29
    });

    it("computes accurate bucket counts and filters documents cleanly", () => {
      expect(computeDocumentExpiryCounts(MIXED_DOCS, TODAY)).toEqual({
        all: 5,
        expired: 1,
        "expiring-180d": 2,
        valid: 2,
      });

      expect(filterDocumentsByExpiry(MIXED_DOCS, "all", TODAY).map((d) => d.id)).toEqual([
        1, 2, 3, 4, 5,
      ]);
      expect(filterDocumentsByExpiry(MIXED_DOCS, "expired", TODAY).map((d) => d.id)).toEqual([1]);
      expect(filterDocumentsByExpiry(MIXED_DOCS, "expiring-180d", TODAY).map((d) => d.id)).toEqual([
        2, 3,
      ]);
      expect(filterDocumentsByExpiry(MIXED_DOCS, "valid", TODAY).map((d) => d.id)).toEqual([4, 5]);
    });
  });

  describe("expiry filter pills across Boxes and Spreadsheet views", () => {
    it("filters BOTH Boxes and Spreadsheet views with live counts, Clear filters recovery, and synchronous lockEpoch reset", async () => {
      const user = userEvent.setup();
      const { rerenderWith } = renderScreen({ viewMode: "boxes", lockEpoch: 1 });

      const expiryBar = screen.getByTestId("id-doc-expiry-filter-bar");
      expect(within(expiryBar).getByTestId("id-expiry-pill-all-count")).toHaveTextContent("5");
      expect(within(expiryBar).getByTestId("id-expiry-pill-expired-count")).toHaveTextContent("1");
      expect(within(expiryBar).getByTestId("id-expiry-pill-expiring-180d-count")).toHaveTextContent("2");
      expect(within(expiryBar).getByTestId("id-expiry-pill-valid-count")).toHaveTextContent("2");
      expect(within(expiryBar).getByTestId("id-expiry-pill-all")).toHaveAttribute("aria-pressed", "true");

      // Filter to Expiring <= 180d in Boxes view -> docs 2 & 3 only
      await user.click(within(expiryBar).getByTestId("id-expiry-pill-expiring-180d"));
      expect(within(expiryBar).getByTestId("id-expiry-pill-expiring-180d")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(screen.getByTestId("id-doc-row-2")).toBeInTheDocument();
      expect(screen.getByTestId("id-doc-row-3")).toBeInTheDocument();
      expect(screen.queryByTestId("id-doc-row-1")).not.toBeInTheDocument();
      expect(screen.queryByTestId("id-doc-row-4")).not.toBeInTheDocument();

      // Switch to Spreadsheet view -> same expiry filter remains synced
      rerenderWith({ viewMode: "spreadsheet", lockEpoch: 1 });
      const sheet = screen.getByTestId("identity-docs-spreadsheet");
      expect(within(sheet).getByTestId("id-doc-row-2")).toBeInTheDocument();
      expect(within(sheet).getByTestId("id-doc-row-3")).toBeInTheDocument();
      expect(within(sheet).queryByTestId("id-doc-row-1")).not.toBeInTheDocument();

      // Combine with adult-2 + Expired -> 0 matches (adult-2 has no expired docs) -> Clear filters recovery
      await user.click(
        within(screen.getByTestId("id-person-filter")).getByRole("button", {
          name: "qa-verify-adult-2",
        }),
      );
      await user.click(screen.getByTestId("id-expiry-pill-expired"));
      expect(within(sheet).getByTestId("id-filtered-empty")).toBeInTheDocument();
      await user.click(within(sheet).getByTestId("id-clear-filters-btn"));
      expect(screen.getByTestId("id-expiry-pill-all")).toHaveAttribute("aria-pressed", "true");
      expect(within(sheet).getByTestId("id-doc-row-1")).toBeInTheDocument();
      expect(within(sheet).getByTestId("id-doc-row-5")).toBeInTheDocument();

      // Apply filter then bump lockEpoch -> synchronous reset to All
      await user.click(screen.getByTestId("id-expiry-pill-valid"));
      expect(within(sheet).queryByTestId("id-doc-row-1")).not.toBeInTheDocument();
      expect(within(sheet).getByTestId("id-doc-row-4")).toBeInTheDocument();

      rerenderWith({ viewMode: "spreadsheet", lockEpoch: 2 });
      expect(screen.getByTestId("id-expiry-pill-all")).toHaveAttribute("aria-pressed", "true");
      expect(within(sheet).getByTestId("id-doc-row-1")).toBeInTheDocument();
      expect(within(sheet).getByTestId("id-doc-row-2")).toBeInTheDocument();
    });
  });

  describe("CollapsibleFormCard for Add/Edit Document and Add/Edit Credit Score forms", () => {
    it("defaults collapsed when populated, expands on toggle or edit, and collapses on Escape and lockEpoch", async () => {
      const user = userEvent.setup();
      const { rerenderWith } = renderScreen({ viewMode: "boxes", lockEpoch: 1 });

      // Documents tab: populated -> collapsed by default
      const docToggle = screen.getByTestId("id-doc-form-toggle");
      expect(docToggle).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByTestId("id-doc-form")).not.toBeInTheDocument();

      // Clicking Edit on an existing document expands the form
      const row1 = screen.getByTestId("id-doc-row-1");
      await user.click(within(row1).getByRole("button", { name: "Edit" }));
      expect(docToggle).toHaveAttribute("aria-expanded", "true");
      const docForm = screen.getByTestId("id-doc-form");
      expect(docForm).toBeInTheDocument();

      // Pressing Escape inside the form collapses it
      await user.click(within(docForm).getByLabelText("Issuing state / country"));
      await user.keyboard("{Escape}");
      expect(docToggle).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByTestId("id-doc-form")).not.toBeInTheDocument();

      // Re-expand via toggle, then lockEpoch bump collapses synchronously
      await user.click(docToggle);
      expect(docToggle).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByTestId("id-doc-form")).toBeInTheDocument();

      rerenderWith({ viewMode: "boxes", lockEpoch: 2 });
      expect(screen.getByTestId("id-doc-form-toggle")).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByTestId("id-doc-form")).not.toBeInTheDocument();

      // Credit scores tab: populated -> collapsed by default, expands on toggle, collapses on Escape & lockEpoch
      await user.click(screen.getByRole("tab", { name: /Credit scores/i }));
      const scoreToggle = screen.getByTestId("id-score-form-toggle");
      expect(scoreToggle).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByTestId("id-score-form")).not.toBeInTheDocument();

      await user.click(scoreToggle);
      expect(scoreToggle).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByTestId("id-score-form")).toBeInTheDocument();

      await user.keyboard("{Escape}");
      expect(scoreToggle).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByTestId("id-score-form")).not.toBeInTheDocument();

      await user.click(scoreToggle);
      expect(scoreToggle).toHaveAttribute("aria-expanded", "true");
      rerenderWith({ viewMode: "boxes", lockEpoch: 3 });
      expect(screen.getByTestId("id-score-form-toggle")).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByTestId("id-score-form")).not.toBeInTheDocument();
    });

    it("defaults expanded when 0 documents or 0 credit scores exist", async () => {
      const user = userEvent.setup();
      renderScreen({ documents: [], creditScores: [], latestCreditScores: [] });

      expect(screen.getByTestId("id-doc-form-toggle")).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByTestId("id-doc-form")).toBeInTheDocument();

      await user.click(screen.getByRole("tab", { name: /Credit scores/i }));
      expect(screen.getByTestId("id-score-form-toggle")).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByTestId("id-score-form")).toBeInTheDocument();
    });
  });
});
