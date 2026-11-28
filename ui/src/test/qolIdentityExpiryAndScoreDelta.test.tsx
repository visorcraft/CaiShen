/*
 * SPDX-FileCopyrightText: 2026 VisorCraft LLC
 * SPDX-License-Identifier: GPL-3.0-only
 */

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  classifyCreditScoreBand,
  classifyDocumentExpiry,
  computeCreditScoreDeltas,
} from "@/components/IdentityScoreTelemetry";
import { IdentityScoresScreen } from "@/components/IdentityScoresScreen";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CreditScoreDto, IdentityDocumentDto, PersonDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function makeScore(overrides: Partial<CreditScoreDto> & { id: number }): CreditScoreDto {
  return {
    person_id: 1,
    person_name: "qa-verify-adult-1",
    bureau: "Experian",
    score: 750,
    recorded_on: "2026-06-01",
    notes: null,
    version: 1,
    ...overrides,
  };
}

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

describe("Iteration 065: Identity document expiry badges & credit score trend deltas", () => {
  describe("classifyDocumentExpiry (strict UTC civil days)", () => {
    const today = "2026-06-15";

    it("classifies expired (<0), urgent (0), soon (1..=180), and valid (>180)", () => {
      expect(classifyDocumentExpiry("2026-06-05", today)).toEqual({
        tone: "expired",
        daysRemaining: -10,
        badgeClass: "badge--stale",
      });
      expect(classifyDocumentExpiry("2026-06-15", today)).toEqual({
        tone: "urgent",
        daysRemaining: 0,
        badgeClass: "badge--stale",
      });
      expect(classifyDocumentExpiry("2026-06-16", today)).toEqual({
        tone: "soon",
        daysRemaining: 1,
        badgeClass: "badge--aging",
      });
      // Exact 180-day boundary (6-month passport validity window)
      expect(classifyDocumentExpiry("2026-12-12", today)).toEqual({
        tone: "soon",
        daysRemaining: 180,
        badgeClass: "badge--aging",
      });
      // 181 days crosses into valid
      expect(classifyDocumentExpiry("2026-12-13", today)).toEqual({
        tone: "valid",
        daysRemaining: 181,
        badgeClass: "badge--fresh",
      });
    });

    it("returns null for missing or invalid dates", () => {
      expect(classifyDocumentExpiry(null, today)).toBeNull();
      expect(classifyDocumentExpiry("", today)).toBeNull();
      expect(classifyDocumentExpiry("not-a-date", today)).toBeNull();
      expect(classifyDocumentExpiry("2026-06-20", "")).toBeNull();
    });
  });

  describe("computeCreditScoreDeltas", () => {
    it("computes chronological per-(person, bureau) deltas without mixing people or bureaus", () => {
      const scores: CreditScoreDto[] = [
        // Out-of-order input to verify chronological sorting
        makeScore({ id: 3, person_id: 1, bureau: "Experian", score: 772, recorded_on: "2026-09-01" }),
        makeScore({ id: 1, person_id: 1, bureau: "Experian", score: 740, recorded_on: "2026-03-01" }),
        makeScore({ id: 2, person_id: 1, bureau: "Experian", score: 780, recorded_on: "2026-06-01" }),
        makeScore({ id: 4, person_id: 1, bureau: "Experian", score: 772, recorded_on: "2026-11-01" }),
        // Different bureau for same person -> separate series
        makeScore({ id: 5, person_id: 1, bureau: "Equifax", score: 760, recorded_on: "2026-06-01" }),
        makeScore({ id: 6, person_id: 1, bureau: "Equifax", score: 775, recorded_on: "2026-09-01" }),
        // Different person, same bureau -> separate series
        makeScore({
          id: 7,
          person_id: 2,
          person_name: "qa-verify-adult-2",
          bureau: "Experian",
          score: 700,
          recorded_on: "2026-06-01",
        }),
        // Same-day tie-breaker by id ascending
        makeScore({
          id: 8,
          person_id: 2,
          person_name: "qa-verify-adult-2",
          bureau: "Experian",
          score: 712,
          recorded_on: "2026-06-01",
        }),
      ];

      const deltas = computeCreditScoreDeltas(scores);
      expect(deltas.get(1)).toBeNull();
      expect(deltas.get(2)).toBe(40);
      expect(deltas.get(3)).toBe(-8);
      expect(deltas.get(4)).toBe(0);
      expect(deltas.get(5)).toBeNull();
      expect(deltas.get(6)).toBe(15);
      expect(deltas.get(7)).toBeNull();
      expect(deltas.get(8)).toBe(12);
    });
  });

  describe("classifyCreditScoreBand", () => {
    it("classifies strong, good, and fair credit score bands", () => {
      expect(classifyCreditScoreBand(780)).toEqual({ band: "strong", badgeClass: "badge--fresh" });
      expect(classifyCreditScoreBand(740)).toEqual({ band: "strong", badgeClass: "badge--fresh" });
      expect(classifyCreditScoreBand(705)).toEqual({ band: "good", badgeClass: "badge--info" });
      expect(classifyCreditScoreBand(670)).toEqual({ band: "good", badgeClass: "badge--info" });
      expect(classifyCreditScoreBand(640)).toEqual({ band: "fair", badgeClass: "badge--aging" });
    });
  });

  describe("IdentityScoresScreen rendering (Boxes and Spreadsheet)", () => {
    const today = "2026-06-15";
    const docs: IdentityDocumentDto[] = [
      makeDoc({ id: 10, doc_type: "passport", expires_on: "2026-06-01" }), // expired 14d ago
      makeDoc({ id: 11, doc_type: "driver_license", expires_on: "2026-06-15" }), // today
      makeDoc({ id: 12, doc_type: "global_entry", expires_on: "2026-09-13" }), // 90d soon
      makeDoc({ id: 13, doc_type: "passport_card", expires_on: "2027-06-15" }), // 365d valid
      makeDoc({ id: 14, doc_type: "other", expires_on: null }), // no expiry date
    ];
    const scores: CreditScoreDto[] = [
      makeScore({ id: 101, person_id: 1, bureau: "Experian", score: 740, recorded_on: "2026-01-15" }),
      makeScore({ id: 102, person_id: 1, bureau: "Experian", score: 752, recorded_on: "2026-04-15" }),
      makeScore({ id: 103, person_id: 1, bureau: "Experian", score: 744, recorded_on: "2026-06-01" }),
      makeScore({ id: 104, person_id: 1, bureau: "Experian", score: 744, recorded_on: "2026-06-15" }),
      makeScore({ id: 105, person_id: 1, bureau: "Equifax", score: 760, recorded_on: "2026-06-15" }),
    ];
    const latestScores: CreditScoreDto[] = [scores[3]!, scores[4]!];

    it("renders expiry badges and credit score deltas in Boxes view", async () => {
      const user = userEvent.setup();
      const backend = createMockBackend({ unlocked: true, today });

      render(
        <I18nProvider initialLocale="en">
          <ContextMenuProvider>
            <IdentityScoresScreen
              client={backend.client}
              documents={docs}
              creditScores={scores}
              latestCreditScores={latestScores}
              people={QA_PEOPLE}
              viewMode="boxes"
              today={today}
              lockEpoch={0}
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </I18nProvider>,
      );

      // Documents tab (Boxes)
      expect(screen.getByTestId("id-expiry-badge-10")).toHaveTextContent("Expired 14d ago");
      expect(screen.getByTestId("id-expiry-badge-10")).toHaveAttribute("data-expiry-tone", "expired");
      expect(screen.getByTestId("id-expiry-badge-11")).toHaveTextContent("Expires today");
      expect(screen.getByTestId("id-expiry-badge-11")).toHaveAttribute("data-expiry-tone", "urgent");
      expect(screen.getByTestId("id-expiry-badge-12")).toHaveTextContent("Expires in 90d");
      expect(screen.getByTestId("id-expiry-badge-12")).toHaveAttribute("data-expiry-tone", "soon");
      expect(screen.getByTestId("id-expiry-badge-13")).toHaveTextContent("Valid · 365d");
      expect(screen.getByTestId("id-expiry-badge-13")).toHaveAttribute("data-expiry-tone", "valid");
      expect(screen.queryByTestId("id-expiry-badge-14")).not.toBeInTheDocument();

      // Switch to Credit scores tab (Boxes)
      await user.click(screen.getByRole("tab", { name: /Credit scores/i }));
      const history = screen.getByTestId("id-scores-history");
      expect(within(history).queryByTestId("score-delta-badge-101")).not.toBeInTheDocument();
      expect(within(history).getByTestId("score-delta-badge-102")).toHaveTextContent("▲ +12");
      expect(within(history).getByTestId("score-delta-badge-102")).toHaveAttribute("data-score-delta", "up");
      expect(within(history).getByTestId("score-delta-badge-103")).toHaveTextContent("▼ -8");
      expect(within(history).getByTestId("score-delta-badge-103")).toHaveAttribute("data-score-delta", "down");
      expect(within(history).getByTestId("score-delta-badge-104")).toHaveTextContent("= 0");
      expect(within(history).getByTestId("score-delta-badge-104")).toHaveAttribute("data-score-delta", "flat");
      expect(within(history).queryByTestId("score-delta-badge-105")).not.toBeInTheDocument();
    });

    it("renders expiry badges and credit score deltas in Spreadsheet view", async () => {
      const user = userEvent.setup();
      const backend = createMockBackend({ unlocked: true, today });

      render(
        <I18nProvider initialLocale="en">
          <ContextMenuProvider>
            <IdentityScoresScreen
              client={backend.client}
              documents={docs}
              creditScores={scores}
              latestCreditScores={latestScores}
              people={QA_PEOPLE}
              viewMode="spreadsheet"
              today={today}
              lockEpoch={0}
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </I18nProvider>,
      );

      // Documents tab (Spreadsheet)
      const docSheet = screen.getByTestId("identity-docs-spreadsheet");
      expect(within(docSheet).getByTestId("sheet-id-expiry-badge-10")).toHaveTextContent("Expired 14d ago");
      expect(within(docSheet).getByTestId("sheet-id-expiry-badge-11")).toHaveTextContent("Expires today");
      expect(within(docSheet).getByTestId("sheet-id-expiry-badge-12")).toHaveTextContent("Expires in 90d");
      expect(within(docSheet).getByTestId("sheet-id-expiry-badge-13")).toHaveTextContent("Valid · 365d");
      expect(within(docSheet).queryByTestId("sheet-id-expiry-badge-14")).not.toBeInTheDocument();

      // Switch to Credit scores tab (Spreadsheet)
      await user.click(screen.getByRole("tab", { name: /Credit scores/i }));
      const scoreSheet = screen.getByTestId("identity-scores-spreadsheet");
      expect(within(scoreSheet).queryByTestId("sheet-score-delta-badge-101")).not.toBeInTheDocument();
      expect(within(scoreSheet).getByTestId("sheet-score-delta-badge-102")).toHaveTextContent("▲ +12");
      expect(within(scoreSheet).getByTestId("sheet-score-delta-badge-103")).toHaveTextContent("▼ -8");
      expect(within(scoreSheet).getByTestId("sheet-score-delta-badge-104")).toHaveTextContent("= 0");
      expect(within(scoreSheet).queryByTestId("sheet-score-delta-badge-105")).not.toBeInTheDocument();
    });
  });
});
