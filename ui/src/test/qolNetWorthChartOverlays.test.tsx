// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  DEFAULT_NET_WORTH_SERIES_VISIBILITY,
  NetWorthScreen,
  computeNetWorthChartDomain,
  extractSnapshotSeriesValues,
  toggleNetWorthSeries,
} from "@/components/NetWorthScreen";
import { I18nProvider } from "@/i18n/I18nProvider";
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
    total_minor: "1300000", // $13,000.00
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
      { bucket: "cash", total_minor: "1000000" }, // $10,000.00
      { bucket: "liability", total_minor: "-2500000" }, // -$25,000.00 (magnitude exceeds assets)
    ],
    total_minor: "-1500000", // -$15,000.00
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

describe("NetWorthScreen overlay series pure BigInt helpers", () => {
  it("extracts exact BigInt assets, signed liabilities, and positive magnitude beyond MAX_SAFE_INTEGER", () => {
    const hugeSnap: SnapshotDto = {
      id: 99,
      as_of: "2026-11-26",
      origin: "computed",
      revised: false,
      include_entities: true,
      unallocated_minor: "5",
      buckets: [
        { bucket: "cash", total_minor: "9007199254740993" },
        { bucket: "invested", total_minor: "10000000000000007" },
        { bucket: "liability", total_minor: "-9007199254740999" },
      ],
      total_minor: "10000000000000006",
      gaps: [],
    };

    const values = extractSnapshotSeriesValues(hugeSnap);
    expect(values.assetsMinor).toBe(19007199254741005n);
    expect(values.signedLiabilitiesMinor).toBe(-9007199254740999n);
    expect(values.liabilitiesMinor).toBe(9007199254740999n);
    expect(values.netWorthMinor).toBe(10000000000000006n);
  });

  it("computes exact BigInt Y-axis domain across only enabled series", () => {
    const items = SAMPLE_SNAPSHOTS.map(extractSnapshotSeriesValues);

    // Only Net worth enabled: max = $13,000, min = -$15,000
    expect(
      computeNetWorthChartDomain(items, { netWorth: true, assets: false, liabilities: false }),
    ).toEqual({
      minMinor: -1500000n,
      maxMinor: 1300000n,
    });

    // Net worth + Assets: max expands to $14,500
    expect(
      computeNetWorthChartDomain(items, { netWorth: true, assets: true, liabilities: false }),
    ).toEqual({
      minMinor: -1500000n,
      maxMinor: 1450000n,
    });

    // Net worth + Liabilities: max expands to $25,000 (liability magnitude)
    expect(
      computeNetWorthChartDomain(items, { netWorth: true, assets: false, liabilities: true }),
    ).toEqual({
      minMinor: -1500000n,
      maxMinor: 2500000n,
    });

    // Liabilities only: non-negative domain [0, $25,000]
    expect(
      computeNetWorthChartDomain(items, { netWorth: false, assets: false, liabilities: true }),
    ).toEqual({
      minMinor: 0n,
      maxMinor: 2500000n,
    });
  });

  it("prevents disabling the last remaining active series", () => {
    const defaultOnly = toggleNetWorthSeries(DEFAULT_NET_WORTH_SERIES_VISIBILITY, "netWorth");
    expect(defaultOnly).toEqual({ netWorth: true, assets: false, liabilities: false });

    const withAssets = toggleNetWorthSeries(defaultOnly, "assets");
    expect(withAssets).toEqual({ netWorth: true, assets: true, liabilities: false });

    const assetsOnly = toggleNetWorthSeries(withAssets, "netWorth");
    expect(assetsOnly).toEqual({ netWorth: false, assets: true, liabilities: false });

    // Cannot disable assets when it is the sole active series
    expect(toggleNetWorthSeries(assetsOnly, "assets")).toEqual({
      netWorth: false,
      assets: true,
      liabilities: false,
    });
  });
});

describe("NetWorthScreen SVG chart Assets & Liabilities overlay toggles", () => {
  it("defaults to Net worth ON and Assets/Liabilities OFF, toggles SVG paths, rescales Y-axis, and guards last active series", async () => {
    const user = userEvent.setup();
    renderNetWorthScreen();

    const nwToggle = screen.getByTestId("nw-series-toggle-net-worth");
    const assetsToggle = screen.getByTestId("nw-series-toggle-assets");
    const liabToggle = screen.getByTestId("nw-series-toggle-liabilities");

    expect(nwToggle).toHaveAttribute("aria-pressed", "true");
    expect(assetsToggle).toHaveAttribute("aria-pressed", "false");
    expect(liabToggle).toHaveAttribute("aria-pressed", "false");

    // Default: total line present, overlay paths absent
    expect(screen.getByTestId("nw-chart-total-line")).toBeInTheDocument();
    expect(screen.queryByTestId("nw-chart-assets-line")).not.toBeInTheDocument();
    expect(screen.queryByTestId("nw-chart-liabilities-line")).not.toBeInTheDocument();

    // Clicking Net worth while it is the only active series keeps it ON
    await user.click(nwToggle);
    expect(nwToggle).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("nw-chart-total-line")).toBeInTheDocument();

    // Default positive Y-axis top tick is $14,500.00 (max assets bar)
    const getYTicks = () =>
      screen.getAllByTestId("nw-chart-y-tick").map((el) => el.textContent);
    expect(getYTicks()).toEqual(["$14,500.00", "$0.00", "-$25,000.00"]);

    // Enable Assets overlay
    await user.click(assetsToggle);
    expect(assetsToggle).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("nw-chart-assets-line")).toBeInTheDocument();
    expect(screen.getByTestId("nw-chart-assets-line")).toHaveAttribute("stroke-dasharray", "6 4");

    // Enable Liabilities overlay -> positive Y-axis top tick rescales up to $25,000.00
    await user.click(liabToggle);
    expect(liabToggle).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("nw-chart-liabilities-line")).toBeInTheDocument();
    expect(screen.getByTestId("nw-chart-liabilities-line")).toHaveAttribute(
      "stroke-dasharray",
      "2 4",
    );
    expect(getYTicks()).toEqual(["$25,000.00", "$0.00", "-$25,000.00"]);

    // Hover point 1 -> markers appear for all enabled series and readout shows exact values
    fireEvent.mouseEnter(screen.getByTestId("nw-chart-hit-band-1"));
    expect(screen.getByTestId("nw-chart-point-halo")).toBeInTheDocument();
    expect(screen.getByTestId("nw-chart-assets-marker")).toBeInTheDocument();
    expect(screen.getByTestId("nw-chart-liabilities-marker")).toBeInTheDocument();

    const readout = screen.getByTestId("nw-chart-readout");
    expect(within(readout).getByTestId("nw-chart-readout-total")).toHaveTextContent("$13,000.00");
    expect(within(readout).getByTestId("nw-chart-readout-assets")).toHaveTextContent("$14,500.00");
    expect(within(readout).getByTestId("nw-chart-readout-liabilities")).toHaveTextContent(
      "-$1,500.00",
    );

    // Can now disable Net worth because Assets & Liabilities are active
    await user.click(nwToggle);
    expect(nwToggle).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByTestId("nw-chart-total-line")).not.toBeInTheDocument();
    expect(screen.queryByTestId("nw-chart-point-halo")).not.toBeInTheDocument();
    expect(screen.getByTestId("nw-chart-assets-line")).toBeInTheDocument();
    expect(screen.getByTestId("nw-chart-liabilities-line")).toBeInTheDocument();
  });

  it("strictly honors maskAmounts and synchronously resets overlay toggles on lockEpoch increment", async () => {
    const user = userEvent.setup();
    const { rerenderWith } = renderNetWorthScreen({ maskAmounts: true, lockEpoch: 1 });

    await user.click(screen.getByTestId("nw-series-toggle-assets"));
    await user.click(screen.getByTestId("nw-series-toggle-liabilities"));
    expect(screen.getByTestId("nw-chart-assets-line")).toBeInTheDocument();
    expect(screen.getByTestId("nw-chart-liabilities-line")).toBeInTheDocument();

    // Hover point 2 and verify all monetary readout values are masked
    fireEvent.mouseEnter(screen.getByTestId("nw-chart-hit-band-2"));
    expect(screen.getByTestId("nw-chart-readout-total")).toHaveClass("amount-masked");
    expect(screen.getByTestId("nw-chart-readout-assets")).toHaveClass("amount-masked");
    expect(screen.getByTestId("nw-chart-readout-liabilities")).toHaveClass("amount-masked");
    expect(screen.getByTestId("nw-chart-readout-delta")).toHaveClass("amount-masked");

    // Incrementing lockEpoch synchronously resets toggles back to Net worth only
    rerenderWith({ maskAmounts: true, lockEpoch: 2 });
    expect(screen.getByTestId("nw-series-toggle-net-worth")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("nw-series-toggle-assets")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("nw-series-toggle-liabilities")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.queryByTestId("nw-chart-assets-line")).not.toBeInTheDocument();
    expect(screen.queryByTestId("nw-chart-liabilities-line")).not.toBeInTheDocument();
    expect(screen.queryByTestId("nw-chart-readout")).not.toBeInTheDocument();
  });
});
