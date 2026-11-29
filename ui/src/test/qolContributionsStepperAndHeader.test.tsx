// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { ContributionsScreen } from "@/components/ContributionsScreen";
import {
  clampContributionFillPercent,
  computeHouseholdContributionMetrics,
  formatContributionProgressBps,
} from "@/components/ContributionsHeaderKpi";
import type {
  ContributionRoomDto,
  ContributionsOverviewDto,
  PersonDto,
  ViewMode,
} from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function makeRoom(overrides: Partial<ContributionRoomDto> = {}): ContributionRoomDto {
  return {
    person_id: 1,
    person_name: "qa-verify-adult-1",
    subtype_id: 2,
    account_kind: "retirement",
    subtype_code: "roth_ira",
    subtype_label: "Roth IRA",
    tax_year: 2026,
    limit_id: 10,
    limit_amount_minor: "700000",
    limit_note: null,
    limit_seeded: true,
    employee_used_minor: "350000",
    employer_total_minor: "0",
    rollover_total_minor: "0",
    remaining_room_minor: "350000",
    percent_used_bps: 5000,
    at_90_percent: false,
    at_100_percent: false,
    over_limit: false,
    accounts: [],
    ...overrides,
  };
}

function makeOverview(
  rooms: ContributionRoomDto[],
  taxYear = 2026,
): ContributionsOverviewDto {
  return {
    tax_year: taxYear,
    starter_notice_visible: false,
    rooms,
    limits: [],
    entries: [],
  };
}

const QA_PERSON: PersonDto = {
  id: 1,
  legal_name: "qa-verify-adult-1",
  preferred_name: "qa-verify-adult-1",
  kind: "adult",
  color: "#2D7FF9",
  relationship: null,
  archived: false,
};

describe("computeHouseholdContributionMetrics (exact BigInt math)", () => {
  it("computes household totals, positive-only remaining room, over-cap detection, and maxed room count", () => {
    const rooms: ContributionRoomDto[] = [
      // Room 1: $5,000 / $7,000 -> $2,000 remaining, not maxed
      makeRoom({
        subtype_id: 1,
        subtype_label: "Roth IRA",
        employee_used_minor: "500000",
        limit_amount_minor: "700000",
        remaining_room_minor: "200000",
        percent_used_bps: 7143,
        at_100_percent: false,
        over_limit: false,
      }),
      // Room 2: $23,500 / $23,500 -> $0 remaining, maxed
      makeRoom({
        subtype_id: 2,
        subtype_label: "401(k)",
        employee_used_minor: "2350000",
        limit_amount_minor: "2350000",
        remaining_room_minor: "0",
        percent_used_bps: 10000,
        at_100_percent: true,
        over_limit: false,
      }),
      // Room 3: $4,800 / $4,300 -> -$500 over cap (must NOT subtract from positive remaining room)
      makeRoom({
        subtype_id: 3,
        subtype_label: "HSA",
        employee_used_minor: "480000",
        limit_amount_minor: "430000",
        remaining_room_minor: "-50000",
        percent_used_bps: 11163,
        at_100_percent: true,
        over_limit: true,
      }),
      // Room 4: uncapped 529 with $1,000 contributed
      makeRoom({
        subtype_id: 4,
        subtype_label: "529 Plan",
        employee_used_minor: "100000",
        limit_amount_minor: null,
        remaining_room_minor: null,
        percent_used_bps: null,
        at_100_percent: false,
        over_limit: false,
      }),
    ];

    const metrics = computeHouseholdContributionMetrics(rooms);
    // Total contributed = 500000 + 2350000 + 480000 + 100000 = 3430000
    expect(metrics.totalContributedMinor).toBe(3430000n);
    // Total cap = 700000 + 2350000 + 430000 = 3480000
    expect(metrics.totalCapMinor).toBe(3480000n);
    // Positive remaining room = 200000 (over-cap -$500 does not reduce remaining room)
    expect(metrics.totalRemainingMinor).toBe(200000n);
    expect(metrics.totalOverCapMinor).toBe(50000n);
    expect(metrics.anyOverCap).toBe(true);
    expect(metrics.overCapRoomCount).toBe(1);
    expect(metrics.maxedRoomCount).toBe(2);
    expect(metrics.cappedRoomCount).toBe(3);
    expect(metrics.totalRoomCount).toBe(4);
    // Exact BigInt progress: (3430000n * 10000n + 3480000n / 2n) / 3480000n = 9856n (98.6%)
    expect(metrics.overallProgressBps).toBe(9856n);
    expect(formatContributionProgressBps(metrics.overallProgressBps)).toBe("98.6%");
    expect(clampContributionFillPercent(metrics.overallProgressBps)).toBe(98.6);
  });

  it("preserves exact BigInt precision beyond Number.MAX_SAFE_INTEGER", () => {
    const hugeUsed = "9007199254740995001"; // > Number.MAX_SAFE_INTEGER
    const hugeCap = "18014398509481990002"; // exactly 2x hugeUsed
    const rooms: ContributionRoomDto[] = [
      makeRoom({
        subtype_id: 1,
        employee_used_minor: hugeUsed,
        limit_amount_minor: hugeCap,
        remaining_room_minor: hugeUsed,
        at_100_percent: false,
        over_limit: false,
      }),
      makeRoom({
        subtype_id: 2,
        employee_used_minor: "1",
        limit_amount_minor: "2",
        remaining_room_minor: "1",
        at_100_percent: false,
        over_limit: false,
      }),
    ];

    const metrics = computeHouseholdContributionMetrics(rooms);
    expect(metrics.totalContributedMinor).toBe(9007199254740995002n);
    expect(metrics.totalCapMinor).toBe(18014398509481990004n);
    expect(metrics.totalRemainingMinor).toBe(9007199254740995002n);
    expect(metrics.overallProgressBps).toBe(5000n);
    expect(formatContributionProgressBps(metrics.overallProgressBps)).toBe("50.0%");
  });

  it("handles empty rooms and rooms with no caps safely without dividing by zero", () => {
    const emptyMetrics = computeHouseholdContributionMetrics([]);
    expect(emptyMetrics.totalContributedMinor).toBe(0n);
    expect(emptyMetrics.totalCapMinor).toBe(0n);
    expect(emptyMetrics.totalRemainingMinor).toBe(0n);
    expect(emptyMetrics.overallProgressBps).toBeNull();
    expect(emptyMetrics.hasAnyCap).toBe(false);
    expect(emptyMetrics.anyOverCap).toBe(false);
    expect(formatContributionProgressBps(emptyMetrics.overallProgressBps, "-")).toBe("-");
    expect(clampContributionFillPercent(emptyMetrics.overallProgressBps)).toBe(0);
  });
});

describe("ContributionsScreen tax-year stepper & household progress header", () => {
  it("steps Prev / Next / Current accurately, enforces 2000..2100 bounds, and disables Current on today's year", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const onChangeSpy = vi.fn();

    function Harness({ initialYear = 2026 }: { initialYear?: number }) {
      const [year, setYear] = useState(initialYear);
      return (
        <I18nProvider>
          <ContextMenuProvider>
            <ContributionsScreen
              client={backend.client}
              overview={makeOverview([makeRoom({ tax_year: year })], year)}
              taxYear={year}
              onChangeTaxYear={(next) => {
                onChangeSpy(next);
                setYear(next);
              }}
              people={[QA_PERSON]}
              accounts={[]}
              subtypes={[]}
              today="2026-11-28"
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={async () => {}}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </I18nProvider>
      );
    }

    const { unmount } = render(<Harness initialYear={2026} />);

    expect(screen.getByTestId("contrib-year-stepper")).toBeInTheDocument();
    const prevBtn = screen.getByTestId("contrib-year-prev");
    const nextBtn = screen.getByTestId("contrib-year-next");
    const currentBtn = screen.getByTestId("contrib-year-current");

    // Current is disabled when already on today's year (2026)
    expect(currentBtn).toBeDisabled();
    expect(prevBtn).toBeEnabled();
    expect(nextBtn).toBeEnabled();

    // Click Prev -> 2025, Current becomes enabled
    await user.click(prevBtn);
    expect(onChangeSpy).toHaveBeenLastCalledWith(2025);
    expect(currentBtn).toBeEnabled();

    // Click Next twice -> 2026 -> 2027
    await user.click(nextBtn);
    expect(onChangeSpy).toHaveBeenLastCalledWith(2026);
    expect(currentBtn).toBeDisabled();

    await user.click(nextBtn);
    expect(onChangeSpy).toHaveBeenLastCalledWith(2027);
    expect(currentBtn).toBeEnabled();

    // Click Current -> jumps directly back to 2026 and disables itself
    await user.click(currentBtn);
    expect(onChangeSpy).toHaveBeenLastCalledWith(2026);
    expect(currentBtn).toBeDisabled();

    unmount();

    // Verify safe minimum (2000) and maximum (2100) disabled bounds
    const { unmount: unmountMin } = render(<Harness initialYear={2000} />);
    expect(screen.getByTestId("contrib-year-prev")).toBeDisabled();
    expect(screen.getByTestId("contrib-year-next")).toBeEnabled();
    expect(screen.getByTestId("contrib-year-current")).toBeEnabled();
    unmountMin();

    render(<Harness initialYear={2100} />);
    expect(screen.getByTestId("contrib-year-prev")).toBeEnabled();
    expect(screen.getByTestId("contrib-year-next")).toBeDisabled();
    expect(screen.getByTestId("contrib-year-current")).toBeEnabled();
  });

  it("renders household progress header in both Boxes and Spreadsheet views and masks cleanly when maskAmounts=true", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const rooms: ContributionRoomDto[] = [
      makeRoom({
        subtype_id: 1,
        subtype_label: "Roth IRA",
        employee_used_minor: "750000",
        limit_amount_minor: "700000",
        remaining_room_minor: "-50000",
        percent_used_bps: 10714,
        at_100_percent: true,
        over_limit: true,
      }),
      makeRoom({
        subtype_id: 2,
        subtype_label: "401(k)",
        employee_used_minor: "1000000",
        limit_amount_minor: "2350000",
        remaining_room_minor: "1350000",
        percent_used_bps: 4255,
        at_100_percent: false,
        over_limit: false,
      }),
    ];

    function Harness({ maskAmounts = false }: { maskAmounts?: boolean }) {
      const [viewMode, setViewMode] = useState<ViewMode>("boxes");
      return (
        <I18nProvider>
          <ContextMenuProvider>
            <ContributionsScreen
              client={backend.client}
              overview={makeOverview(rooms, 2026)}
              taxYear={2026}
              onChangeTaxYear={vi.fn()}
              people={[QA_PERSON]}
              accounts={[]}
              subtypes={[]}
              viewMode={viewMode}
              onChangeViewMode={setViewMode}
              maskAmounts={maskAmounts}
              today="2026-11-28"
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={async () => {}}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </I18nProvider>
      );
    }

    const { rerender } = render(<Harness maskAmounts={false} />);

    // Boxes view: verify KPI strip values, over-cap pill, maxed count, and progressbar
    expect(screen.getByTestId("contrib-kpi-strip")).toBeInTheDocument();
    expect(screen.getByTestId("contrib-kpi-contributed-value")).toHaveTextContent("$17,500.00");
    expect(screen.getByTestId("contrib-kpi-cap-value")).toHaveTextContent("$30,500.00");
    expect(screen.getByTestId("contrib-kpi-remaining-value")).toHaveTextContent("$13,500.00");
    expect(screen.getByTestId("contrib-kpi-over-cap-pill")).toHaveTextContent("1 over cap");
    // (1750000 * 10000 + 3050000 / 2) / 3050000 = 5737n -> 57.4%
    expect(screen.getByTestId("contrib-kpi-progress-value")).toHaveTextContent("57.4%");
    expect(screen.getByTestId("contrib-kpi-maxed-count")).toHaveTextContent("1 of 2 rooms maxed");

    const bar = screen.getByTestId("contrib-household-bar");
    const progressEl = within(bar).getByRole("progressbar");
    expect(progressEl).toHaveAttribute("aria-valuenow", "57.4");
    const fillEl = progressEl.firstElementChild as HTMLElement;
    expect(fillEl.style.width).toBe("57.4%");

    // Switch to Spreadsheet view: header stays visible with identical metrics
    await user.click(screen.getByTestId("contributions-view-mode-spreadsheet"));
    expect(screen.getByTestId("contributions-rooms-spreadsheet")).toBeInTheDocument();
    expect(screen.getByTestId("contrib-kpi-strip")).toBeInTheDocument();
    expect(screen.getByTestId("contrib-kpi-contributed-value")).toHaveTextContent("$17,500.00");
    expect(screen.getByTestId("contrib-kpi-cap-value")).toHaveTextContent("$30,500.00");
    expect(screen.getByTestId("contrib-kpi-remaining-value")).toHaveTextContent("$13,500.00");
    expect(screen.getByTestId("contrib-kpi-progress-value")).toHaveTextContent("57.4%");

    // Enable maskAmounts=true: mask monetary KPIs & progress %, hide over-cap pill, neutralize bar
    rerender(<Harness maskAmounts={true} />);
    expect(screen.getByTestId("contrib-kpi-contributed-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("contrib-kpi-cap-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("contrib-kpi-remaining-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("contrib-kpi-progress-value")).toHaveClass("amount-masked");
    expect(screen.getByTestId("contrib-kpi-maxed-count")).toHaveClass("amount-masked");
    expect(screen.queryByTestId("contrib-kpi-over-cap-pill")).not.toBeInTheDocument();

    const maskedBar = screen.getByTestId("contrib-household-bar");
    expect(maskedBar).toHaveAttribute("data-util-masked", "true");
    const maskedProgressEl = within(maskedBar).getByRole("progressbar");
    expect(maskedProgressEl).not.toHaveAttribute("aria-valuenow");
    const maskedFillEl = maskedProgressEl.firstElementChild as HTMLElement;
    expect(maskedFillEl.style.width).toBe("0%");
  });
});

function renderContribYearStepper(initialYear = 2026) {
  const onChangeSpy = vi.fn();
  const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });

  function Harness() {
    const [year, setYear] = useState(initialYear);
    return (
      <I18nProvider>
        <ContextMenuProvider>
          <ContributionsScreen
            client={backend.client}
            overview={makeOverview([makeRoom({ tax_year: year })], year)}
            taxYear={year}
            onChangeTaxYear={(next) => {
              onChangeSpy(next);
              setYear(next);
            }}
            people={[QA_PERSON]}
            accounts={[]}
            subtypes={[]}
            today="2026-11-28"
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={async () => {}}
            onLockedError={vi.fn()}
          />
        </ContextMenuProvider>
      </I18nProvider>
    );
  }

  render(<Harness />);
  const input = within(screen.getByTestId("contrib-year-stepper")).getByRole(
    "textbox",
  ) as HTMLInputElement;
  return { input, onChangeSpy };
}

describe("ContributionsScreen strict tax-year draft", () => {
  it("ignores partial drafts and commits years outside the arrow bounds once", async () => {
    const { input, onChangeSpy } = renderContribYearStepper(2026);
    expect(input).toHaveClass("month-stepper-year", "mono-num");
    expect(input).toHaveAttribute("inputmode", "numeric");
    expect(screen.getByTestId("contrib-year-prev")).toBeEnabled();
    expect(screen.getByTestId("contrib-year-next")).toBeEnabled();

    for (const partial of ["", "2", "20", "202"]) {
      fireEvent.change(input, { target: { value: partial } });
      expect(onChangeSpy).not.toHaveBeenCalled();
      expect(input.value).toBe(partial);
    }

    fireEvent.change(input, { target: { value: "1995" } });
    expect(onChangeSpy).toHaveBeenCalledTimes(1);
    expect(onChangeSpy).toHaveBeenCalledWith(1995);
    expect(input.value).toBe("1995");
    expect(screen.getByTestId("contrib-year-prev")).toBeDisabled();
    expect(screen.getByTestId("contrib-year-next")).toBeEnabled();
    fireEvent.blur(input);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChangeSpy).toHaveBeenCalledTimes(1);

    fireEvent.change(input, { target: { value: "2150" } });
    expect(onChangeSpy).toHaveBeenCalledTimes(2);
    expect(onChangeSpy).toHaveBeenLastCalledWith(2150);
    expect(screen.getByTestId("contrib-year-prev")).toBeEnabled();
    expect(screen.getByTestId("contrib-year-next")).toBeDisabled();
    fireEvent.blur(input);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChangeSpy).toHaveBeenCalledTimes(2);

    fireEvent.change(input, { target: { value: "1970" } });
    expect(onChangeSpy).toHaveBeenLastCalledWith(1970);
    expect(screen.getByTestId("contrib-year-prev")).toBeDisabled();

    fireEvent.change(input, { target: { value: "2200" } });
    expect(onChangeSpy).toHaveBeenLastCalledWith(2200);
    expect(screen.getByTestId("contrib-year-next")).toBeDisabled();

    fireEvent.change(input, { target: { value: "2000" } });
    expect(onChangeSpy).toHaveBeenLastCalledWith(2000);
    expect(screen.getByTestId("contrib-year-prev")).toBeDisabled();
    expect(screen.getByTestId("contrib-year-next")).toBeEnabled();

    fireEvent.change(input, { target: { value: "2100" } });
    expect(onChangeSpy).toHaveBeenLastCalledWith(2100);
    expect(screen.getByTestId("contrib-year-prev")).toBeEnabled();
    expect(screen.getByTestId("contrib-year-next")).toBeDisabled();
  });

  it("rejects exponent, fractional, and out-of-range drafts and reverts on blur and Escape", () => {
    const { input, onChangeSpy } = renderContribYearStepper(2026);

    for (const raw of ["2e3", "2026.5", "+2026", "-1995", "abcd", "1969", "2201"]) {
      fireEvent.change(input, { target: { value: raw } });
      expect(onChangeSpy).not.toHaveBeenCalled();
      expect(input.value).toBe(raw);
      fireEvent.blur(input);
      expect(input.value).toBe("2026");
    }

    fireEvent.change(input, { target: { value: "215" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onChangeSpy).not.toHaveBeenCalled();
    expect(input.value).toBe("2026");

    fireEvent.change(input, { target: { value: "2201" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChangeSpy).not.toHaveBeenCalled();
    expect(input.value).toBe("2026");
  });

  it("resyncs a stale draft when Prev, Next, or Current changes the tax year", async () => {
    const user = userEvent.setup();
    const { input, onChangeSpy } = renderContribYearStepper(2026);

    fireEvent.change(input, { target: { value: "202" } });
    expect(input.value).toBe("202");
    expect(onChangeSpy).not.toHaveBeenCalled();

    await user.click(screen.getByTestId("contrib-year-prev"));
    expect(onChangeSpy).toHaveBeenLastCalledWith(2025);
    expect(input.value).toBe("2025");

    fireEvent.change(input, { target: { value: "19" } });
    expect(input.value).toBe("19");
    await user.click(screen.getByTestId("contrib-year-next"));
    expect(onChangeSpy).toHaveBeenLastCalledWith(2026);
    expect(input.value).toBe("2026");

    await user.click(screen.getByTestId("contrib-year-prev"));
    expect(input.value).toBe("2025");
    fireEvent.change(input, { target: { value: "199" } });
    expect(input.value).toBe("199");
    await user.click(screen.getByTestId("contrib-year-current"));
    expect(onChangeSpy).toHaveBeenLastCalledWith(2026);
    expect(input.value).toBe("2026");
  });
});
