/*
 * SPDX-FileCopyrightText: 2026 VisorCraft LLC
 * SPDX-License-Identifier: GPL-3.0-only
 */

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  buildSparklineGeometry,
  formatSparklineMonthYear,
  groupCreditScoreSeries,
} from "@/components/CreditScoreSparkline";
import { IdentityScoresScreen } from "@/components/IdentityScoresScreen";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CreditScoreDto, PersonDto } from "@/ipc/types";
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

describe("Iteration 165: Credit Score Trend Sparkline", () => {
  describe("groupCreditScoreSeries", () => {
    it("groups by (person_id, normalized bureau), sorts chronologically with id tie-breaker, and omits < 2 observations", () => {
      const scores: CreditScoreDto[] = [
        // Out-of-order positive series for adult-1 Experian (case-insensitive bureau normalization)
        makeScore({ id: 3, person_id: 1, bureau: "Experian", score: 774, recorded_on: "2026-11-15" }),
        makeScore({ id: 1, person_id: 1, bureau: " experian ", score: 760, recorded_on: "2026-01-10" }),
        makeScore({ id: 2, person_id: 1, bureau: "EXPERIAN", score: 768, recorded_on: "2026-06-01" }),
        // Single observation for adult-1 Equifax -> omitted
        makeScore({ id: 4, person_id: 1, bureau: "Equifax", score: 780, recorded_on: "2026-08-01" }),
        // Negative trend for adult-1 TransUnion with same-day id tie-breaker
        makeScore({ id: 6, person_id: 1, bureau: "TransUnion", score: 714, recorded_on: "2026-05-01" }),
        makeScore({ id: 5, person_id: 1, bureau: "TransUnion", score: 720, recorded_on: "2026-05-01" }),
        // Flat series for adult-2 FICO
        makeScore({
          id: 7,
          person_id: 2,
          person_name: "qa-verify-adult-2",
          bureau: "FICO",
          score: 735,
          recorded_on: "2026-02-01",
        }),
        makeScore({
          id: 8,
          person_id: 2,
          person_name: "qa-verify-adult-2",
          bureau: "FICO",
          score: 735,
          recorded_on: "2026-10-01",
        }),
      ];

      const series = groupCreditScoreSeries(scores);
      expect(series).toHaveLength(3);

      const exp = series.find((s) => s.personId === 1 && s.bureau === "Experian");
      expect(exp).toBeDefined();
      expect(exp!.points.map((p) => p.id)).toEqual([1, 2, 3]);
      expect(exp!.earliestScore).toBe(760);
      expect(exp!.previousScore).toBe(768);
      expect(exp!.latestScore).toBe(774);
      expect(exp!.deltaFromPrevious).toBe(6);
      expect(exp!.deltaFromEarliest).toBe(14);
      expect(exp!.minScore).toBe(760);
      expect(exp!.maxScore).toBe(774);
      expect(exp!.earliestDate).toBe("2026-01-10");
      expect(exp!.latestDate).toBe("2026-11-15");

      const tu = series.find((s) => s.personId === 1 && s.bureau === "TransUnion");
      expect(tu).toBeDefined();
      expect(tu!.points.map((p) => p.id)).toEqual([5, 6]);
      expect(tu!.deltaFromEarliest).toBe(-6);
      expect(tu!.deltaFromPrevious).toBe(-6);
      expect(tu!.minScore).toBe(714);
      expect(tu!.maxScore).toBe(720);

      const fico = series.find((s) => s.personId === 2 && s.bureau === "FICO");
      expect(fico).toBeDefined();
      expect(fico!.deltaFromEarliest).toBe(0);
      expect(fico!.deltaFromPrevious).toBe(0);
      expect(fico!.minScore).toBe(735);
      expect(fico!.maxScore).toBe(735);

      // Single-point Equifax series is omitted
      expect(series.find((s) => s.bureau === "Equifax")).toBeUndefined();
    });
  });

  describe("buildSparklineGeometry", () => {
    it("produces bounded finite coordinates for flat series without NaN", () => {
      const geo = buildSparklineGeometry(
        [
          { id: 1, score: 750, recordedOn: "2026-01-01" },
          { id: 2, score: 750, recordedOn: "2026-06-01" },
          { id: 3, score: 750, recordedOn: "2026-11-01" },
        ],
        160,
        40,
        4,
      );

      expect(geo.coordinates).toHaveLength(3);
      expect(geo.polylinePoints).not.toContain("NaN");
      for (const c of geo.coordinates) {
        expect(Number.isFinite(c.x)).toBe(true);
        expect(Number.isFinite(c.y)).toBe(true);
        expect(c.y).toBe(20); // Centered vertically on flat series
      }
      expect(geo.coordinates[0]!.x).toBe(4);
      expect(geo.coordinates[2]!.x).toBe(156);
      expect(geo.lastPoint).toEqual(geo.coordinates[2]);
    });

    it("maps min to bottom pad and max to top pad for rising and falling points", () => {
      const geo = buildSparklineGeometry(
        [
          { id: 1, score: 700, recordedOn: "2026-01-01" },
          { id: 2, score: 800, recordedOn: "2026-11-01" },
        ],
        100,
        50,
        5,
      );

      expect(geo.coordinates).toEqual([
        { x: 5, y: 45, score: 700, recordedOn: "2026-01-01" },
        { x: 95, y: 5, score: 800, recordedOn: "2026-11-01" },
      ]);
      expect(geo.polylinePoints).toBe("5,45 95,5");
    });

    it("handles empty points safely without NaN", () => {
      const geo = buildSparklineGeometry([], 160, 40, 4);
      expect(geo.coordinates).toEqual([]);
      expect(geo.polylinePoints).toBe("");
      expect(geo.lastPoint).toBeNull();
    });
  });

  describe("formatSparklineMonthYear (strict UTC civil dates)", () => {
    it("formats month and year in UTC without shifting first-of-month dates", () => {
      expect(formatSparklineMonthYear("2026-01-01", "en")).toBe("Jan 2026");
      expect(formatSparklineMonthYear("2026-11-01", "en")).toBe("Nov 2026");
    });
  });

  describe("IdentityScoresScreen integration", () => {
    const today = "2026-11-26";
    const scores: CreditScoreDto[] = [
      makeScore({ id: 101, person_id: 1, bureau: "Experian", score: 740, recorded_on: "2026-01-01" }),
      makeScore({ id: 102, person_id: 1, bureau: "Experian", score: 754, recorded_on: "2026-11-01" }),
      // Single-point bureau for adult-1 -> omitted from sparklines
      makeScore({ id: 103, person_id: 1, bureau: "Equifax", score: 760, recorded_on: "2026-11-01" }),
      // Falling series for adult-2
      makeScore({
        id: 201,
        person_id: 2,
        person_name: "qa-verify-adult-2",
        bureau: "TransUnion",
        score: 720,
        recorded_on: "2026-02-01",
      }),
      makeScore({
        id: 202,
        person_id: 2,
        person_name: "qa-verify-adult-2",
        bureau: "TransUnion",
        score: 714,
        recorded_on: "2026-10-01",
      }),
    ];
    const latestScores: CreditScoreDto[] = [scores[1]!, scores[2]!, scores[4]!];

    it("renders sparklines in Boxes view, syncs with person filter, and omits < 2 observation series", async () => {
      const user = userEvent.setup();
      const backend = createMockBackend({ unlocked: true, today });

      render(
        <I18nProvider initialLocale="en">
          <ContextMenuProvider>
            <IdentityScoresScreen
              client={backend.client}
              documents={[]}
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

      await user.click(screen.getByRole("tab", { name: /Credit scores/i }));

      const strip = screen.getByTestId("credit-score-sparkline-strip");
      expect(within(strip).getByTestId("credit-sparkline-card-1-Experian")).toBeInTheDocument();
      expect(within(strip).getByTestId("credit-sparkline-card-2-TransUnion")).toBeInTheDocument();
      expect(within(strip).queryByTestId("credit-sparkline-card-1-Equifax")).not.toBeInTheDocument();

      // Positive delta +14, UTC date range, and accessible inline SVG polyline + circle
      expect(within(strip).getByTestId("credit-sparkline-delta-1-Experian")).toHaveTextContent("+14");
      expect(within(strip).getByTestId("credit-sparkline-score-1-Experian")).toHaveTextContent("754");
      expect(within(strip).getByTestId("credit-sparkline-range-1-Experian")).toHaveTextContent("740 - 754");
      expect(within(strip).getByTestId("credit-sparkline-dates-1-Experian")).toHaveTextContent("Jan 2026 - Nov 2026");

      const svg = within(strip).getByTestId("credit-sparkline-svg-1-Experian");
      expect(svg).toHaveAttribute("role", "img");
      expect(svg.querySelector("polyline")).not.toBeNull();
      expect(svg.querySelector("circle")).not.toBeNull();

      // Negative delta -6 for adult-2
      expect(within(strip).getByTestId("credit-sparkline-delta-2-TransUnion")).toHaveTextContent("-6");

      // Person filter syncs sparkline strip
      const personChips = screen.getByTestId("id-person-chips");
      await user.click(within(personChips).getByRole("button", { name: /qa-verify-adult-2/i }));
      expect(within(strip).queryByTestId("credit-sparkline-card-1-Experian")).not.toBeInTheDocument();
      expect(within(strip).getByTestId("credit-sparkline-card-2-TransUnion")).toBeInTheDocument();
    });

    it("renders sparklines in Spreadsheet view and honors maskAmounts", async () => {
      const user = userEvent.setup();
      const backend = createMockBackend({ unlocked: true, today });

      render(
        <I18nProvider initialLocale="en">
          <ContextMenuProvider>
            <IdentityScoresScreen
              client={backend.client}
              documents={[]}
              creditScores={scores}
              latestCreditScores={latestScores}
              people={QA_PEOPLE}
              viewMode="spreadsheet"
              maskAmounts={true}
              today={today}
              lockEpoch={0}
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </I18nProvider>,
      );

      await user.click(screen.getByRole("tab", { name: /Credit scores/i }));

      expect(screen.getByTestId("identity-scores-spreadsheet")).toBeInTheDocument();
      const strip = screen.getByTestId("credit-score-sparkline-strip");
      expect(within(strip).getByTestId("credit-sparkline-masked-1-Experian")).toBeInTheDocument();
      expect(within(strip).queryByTestId("credit-sparkline-svg-1-Experian")).not.toBeInTheDocument();
      expect(within(strip).getByTestId("credit-sparkline-score-1-Experian")).toHaveTextContent("••••");
    });
  });
});
