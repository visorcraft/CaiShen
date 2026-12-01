// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { NetWorthScreen } from "@/components/NetWorthScreen";
import type { NetWorthOverviewDto, SnapshotDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function makeOverview(snapshots: SnapshotDto[]): NetWorthOverviewDto {
  return {
    live: {
      as_of: "2026-11-26",
      person_id: null,
      include_entities: true,
      buckets: [
        { bucket: "cash", total_minor: "1500000" },
        { bucket: "liability", total_minor: "-200000" },
      ],
      total_minor: "1300000",
      gaps: [],
    },
    snapshots,
    default_include_entities: true,
  };
}

const SAMPLE_SNAPSHOTS: SnapshotDto[] = [
  {
    id: 1,
    as_of: "2026-06-01",
    origin: "computed",
    revised: false,
    include_entities: true,
    unallocated_minor: "0",
    buckets: [
      { bucket: "cash", total_minor: "1000000" }, // $10,000.00
      { bucket: "liability", total_minor: "-200000" }, // -$2,000.00
    ],
    total_minor: "800000", // $8,000.00
    gaps: [],
  },
  {
    id: 2,
    as_of: "2026-09-01",
    origin: "computed",
    revised: false,
    include_entities: true,
    unallocated_minor: "0",
    buckets: [
      { bucket: "cash", total_minor: "1450000" }, // $14,500.00
      { bucket: "liability", total_minor: "-150000" }, // -$1,500.00
    ],
    total_minor: "1300000", // $13,000.00 (+$5,000.00 vs prev)
    gaps: [],
  },
  {
    id: 3,
    as_of: "2026-11-01",
    origin: "computed",
    revised: false,
    include_entities: true,
    unallocated_minor: "0",
    buckets: [
      { bucket: "cash", total_minor: "1350000" }, // $13,500.00
      { bucket: "liability", total_minor: "-300000" }, // -$3,000.00
    ],
    total_minor: "1050000", // $10,500.00 (-$2,500.00 vs prev)
    gaps: [],
  },
];

function renderNetWorthScreen(options?: {
  snapshots?: SnapshotDto[];
  maskAmounts?: boolean;
  lockEpoch?: number;
}) {
  const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
  const overview = makeOverview(options?.snapshots ?? SAMPLE_SNAPSHOTS);
  const props = {
    client: backend.client,
    overview,
    people: [],
    filter: { person_id: null, include_entities: true },
    onFilterChange: () => {},
    reportingCurrency: "USD",
    reportingScale: 2,
    maskAmounts: options?.maskAmounts ?? false,
    lockEpoch: options?.lockEpoch ?? 0,
    onDataUpdated: async () => {},
    onLockedError: () => {},
  };

  const result = render(
    <I18nProvider>
      <ContextMenuProvider>
        <NetWorthScreen {...props} />
      </ContextMenuProvider>
    </I18nProvider>,
  );

  return {
    ...result,
    rerenderWith: (overrides: Partial<typeof props>) =>
      result.rerender(
        <I18nProvider>
          <ContextMenuProvider>
            <NetWorthScreen {...props} {...overrides} />
          </ContextMenuProvider>
        </I18nProvider>,
      ),
  };
}

describe("NetWorthScreen SVG chart interactive crosshair & keyboard readout", () => {
  it("renders crosshair, halo, and exact BigInt readout on hover and clears cleanly on mouse leave", () => {
    renderNetWorthScreen();

    // Idle hint shown before hover; no crosshair or active readout
    expect(screen.getByTestId("nw-chart-readout-hint")).toBeInTheDocument();
    expect(screen.queryByTestId("nw-chart-crosshair")).not.toBeInTheDocument();
    expect(screen.queryByTestId("nw-chart-readout")).not.toBeInTheDocument();

    // Hover point 1 (2026-09-01: $13,000.00 total, $14,500.00 assets, -$1,500.00 liabilities, +$5,000.00 vs prev)
    fireEvent.mouseEnter(screen.getByTestId("nw-chart-point-1"));

    expect(screen.getByTestId("nw-chart-crosshair")).toBeInTheDocument();
    expect(screen.getByTestId("nw-chart-point-halo")).toBeInTheDocument();

    const readout = screen.getByTestId("nw-chart-readout");
    expect(within(readout).getByTestId("nw-chart-readout-date")).toHaveTextContent(/Sep 1, 2026/i);
    expect(within(readout).getByTestId("nw-chart-readout-total")).toHaveTextContent("$13,000.00");
    expect(within(readout).getByTestId("nw-chart-readout-assets")).toHaveTextContent("$14,500.00");
    expect(within(readout).getByTestId("nw-chart-readout-liabilities")).toHaveTextContent(
      "-$1,500.00",
    );
    const delta = within(readout).getByTestId("nw-chart-readout-delta");
    expect(delta).toHaveTextContent("+$5,000.00");
    expect(delta).toHaveClass("nw-delta--up");

    // Hover point 2 (2026-11-01: negative delta -$2,500.00 vs prev)
    fireEvent.mouseEnter(screen.getByTestId("nw-chart-point-2"));
    const deltaDown = screen.getByTestId("nw-chart-readout-delta");
    expect(deltaDown).toHaveTextContent("-$2,500.00");
    expect(deltaDown).toHaveClass("nw-delta--down");

    // Hover point 0 (first snapshot: no vs. prev delta)
    fireEvent.mouseEnter(screen.getByTestId("nw-chart-point-0"));
    expect(screen.getByTestId("nw-chart-readout-total")).toHaveTextContent("$8,000.00");
    expect(screen.queryByTestId("nw-chart-readout-delta")).not.toBeInTheDocument();

    // Mouse leave clears crosshair and restores idle hint
    fireEvent.mouseLeave(screen.getByTestId("nw-chart-svg"));
    expect(screen.queryByTestId("nw-chart-crosshair")).not.toBeInTheDocument();
    expect(screen.queryByTestId("nw-chart-readout")).not.toBeInTheDocument();
    expect(screen.getByTestId("nw-chart-readout-hint")).toBeInTheDocument();
  });

  it("supports keyboard ArrowRight, ArrowLeft, and Escape navigation on the chart SVG", () => {
    renderNetWorthScreen();

    const svg = screen.getByTestId("nw-chart-svg");
    svg.focus();

    // First ArrowRight selects index 0 (2026-06-01, $8,000.00)
    fireEvent.keyDown(svg, { key: "ArrowRight" });
    expect(screen.getByTestId("nw-chart-crosshair")).toBeInTheDocument();
    expect(screen.getByTestId("nw-chart-readout-total")).toHaveTextContent("$8,000.00");

    // Second ArrowRight moves to index 1 (2026-09-01, $13,000.00, +$5,000.00)
    fireEvent.keyDown(svg, { key: "ArrowRight" });
    expect(screen.getByTestId("nw-chart-readout-total")).toHaveTextContent("$13,000.00");
    expect(screen.getByTestId("nw-chart-readout-delta")).toHaveTextContent("+$5,000.00");

    // Third ArrowRight moves to index 2 (2026-11-01, $10,500.00, -$2,500.00)
    fireEvent.keyDown(svg, { key: "ArrowRight" });
    expect(screen.getByTestId("nw-chart-readout-total")).toHaveTextContent("$10,500.00");
    expect(screen.getByTestId("nw-chart-readout-delta")).toHaveTextContent("-$2,500.00");

    // ArrowLeft moves back to index 1
    fireEvent.keyDown(svg, { key: "ArrowLeft" });
    expect(screen.getByTestId("nw-chart-readout-total")).toHaveTextContent("$13,000.00");

    // Escape clears crosshair and readout
    fireEvent.keyDown(svg, { key: "Escape" });
    expect(screen.queryByTestId("nw-chart-crosshair")).not.toBeInTheDocument();
    expect(screen.queryByTestId("nw-chart-readout")).not.toBeInTheDocument();
    expect(screen.getByTestId("nw-chart-readout-hint")).toBeInTheDocument();
  });

  it("hides the data-scaled chart when maskAmounts=true and clears hover state on lockEpoch increment", () => {
    const { rerenderWith } = renderNetWorthScreen({ maskAmounts: true, lockEpoch: 1 });

    // Privacy mode hides the entire data-scaled SVG chart and readout so proportions never leak
    expect(screen.getByTestId("nw-chart-masked")).toBeInTheDocument();
    expect(screen.queryByTestId("nw-chart-svg")).not.toBeInTheDocument();
    expect(screen.queryByTestId("nw-chart-point-1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("nw-chart-readout")).not.toBeInTheDocument();

    // Unmasking restores the interactive chart, and incrementing lockEpoch clears active hover state
    rerenderWith({ maskAmounts: false, lockEpoch: 1 });
    fireEvent.mouseEnter(screen.getByTestId("nw-chart-point-1"));
    expect(screen.getByTestId("nw-chart-crosshair")).toBeInTheDocument();
    expect(screen.getByTestId("nw-chart-readout")).toBeInTheDocument();

    rerenderWith({ maskAmounts: false, lockEpoch: 2 });
    expect(screen.queryByTestId("nw-chart-crosshair")).not.toBeInTheDocument();
    expect(screen.queryByTestId("nw-chart-readout")).not.toBeInTheDocument();
    expect(screen.getByTestId("nw-chart-readout-hint")).toBeInTheDocument();
  });
});
