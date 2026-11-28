// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { computeVehicleWarrantyMetrics } from "@/components/VehicleWarrantyTelemetry";
import type { VehicleRowDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function makeQaVehicle(overrides: Partial<VehicleRowDto> = {}): VehicleRowDto {
  return {
    id: 201,
    nickname: "qa-verify-sedan",
    year: 2024,
    make: "Example",
    model: "Touring",
    has_vin: false,
    vin_last: "4321",
    plate: "QA-1234",
    plate_region: "CA",
    owner_person_id: 1,
    owner_name: "qa-owner-1",
    owner_color: "#2D7FF9",
    current_odometer_miles: 28500,
    current_odometer_as_of: "2026-11-26",
    value_minor: "2400000",
    value_as_of: "2026-11-26",
    bucket: "other_asset",
    counts_toward_net_worth: true,
    business: false,
    notes: null,
    version: 1,
    linked_policy_ids: [],
    warranties: [],
    ...overrides,
  };
}

describe("computeVehicleWarrantyMetrics pure math", () => {
  it("classifies mileage usage tones across fresh (<75%), aging (75-90%), stale (>90%), and over-limit clamping", () => {
    // Fresh: < 75% (26,999 / 36,000 = 74.997%)
    const fresh = computeVehicleWarrantyMetrics(26999, 36000, null, "2026-11-26");
    expect(fresh.mileage).not.toBeNull();
    expect(fresh.mileage?.tone).toBe("fresh");
    expect(fresh.mileage?.remainingMiles).toBe(9001);
    expect(fresh.mileage?.overMiles).toBe(0);
    expect(fresh.mileage?.isOver).toBe(false);
    expect(fresh.mileage?.fillPct).toBe(75); // rounded display pct, exact ratio < 75%

    // Fresh: 50%
    const half = computeVehicleWarrantyMetrics(18000, 36000, null, "2026-11-26");
    expect(half.mileage?.tone).toBe("fresh");
    expect(half.mileage?.fillPct).toBe(50);
    expect(half.mileage?.usageBps).toBe(5000n);

    // Aging: exact 75% boundary (27,000 / 36,000)
    const agingLow = computeVehicleWarrantyMetrics(27000, 36000, null, "2026-11-26");
    expect(agingLow.mileage?.tone).toBe("aging");
    expect(agingLow.mileage?.fillPct).toBe(75);
    expect(agingLow.mileage?.remainingMiles).toBe(9000);

    // Aging: exact 90% boundary (32,400 / 36,000)
    const agingHigh = computeVehicleWarrantyMetrics(32400, 36000, null, "2026-11-26");
    expect(agingHigh.mileage?.tone).toBe("aging");
    expect(agingHigh.mileage?.fillPct).toBe(90);
    expect(agingHigh.mileage?.remainingMiles).toBe(3600);

    // Stale: just over 90% (32,401 / 36,000)
    const staleOver90 = computeVehicleWarrantyMetrics(32401, 36000, null, "2026-11-26");
    expect(staleOver90.mileage?.tone).toBe("stale");
    expect(staleOver90.mileage?.isOver).toBe(false);

    // Stale: at 100% cap (36,000 / 36,000)
    const atCap = computeVehicleWarrantyMetrics(36000, 36000, null, "2026-11-26");
    expect(atCap.mileage?.tone).toBe("stale");
    expect(atCap.mileage?.fillPct).toBe(100);
    expect(atCap.mileage?.remainingMiles).toBe(0);
    expect(atCap.mileage?.overMiles).toBe(0);
    expect(atCap.mileage?.isOver).toBe(false);

    // Over limit: clamped fillPct to 100, exact overMiles
    const overLimit = computeVehicleWarrantyMetrics(37200, 36000, null, "2026-11-26");
    expect(overLimit.mileage?.tone).toBe("stale");
    expect(overLimit.mileage?.fillPct).toBe(100);
    expect(overLimit.mileage?.usagePct).toBe(103);
    expect(overLimit.mileage?.remainingMiles).toBe(0);
    expect(overLimit.mileage?.overMiles).toBe(1200);
    expect(overLimit.mileage?.isOver).toBe(true);

    // Null / invalid mileage inputs return null mileage metrics
    expect(computeVehicleWarrantyMetrics(null, 36000, null, "2026-11-26").mileage).toBeNull();
    expect(computeVehicleWarrantyMetrics(15000, null, null, "2026-11-26").mileage).toBeNull();
    expect(computeVehicleWarrantyMetrics(15000, 0, null, "2026-11-26").mileage).toBeNull();
    expect(computeVehicleWarrantyMetrics(-100, 36000, null, "2026-11-26").mileage).toBeNull();
  });

  it("computes strict UTC expiration countdown across expired, urgent, soon (1..=60d), and active (>60d)", () => {
    const expired = computeVehicleWarrantyMetrics(null, null, "2026-11-25", "2026-11-26");
    expect(expired.expiry).toEqual({ daysRemaining: -1, status: "expired" });

    const today = computeVehicleWarrantyMetrics(null, null, "2026-11-26", "2026-11-26");
    expect(today.expiry).toEqual({ daysRemaining: 0, status: "urgent" });

    const soon1 = computeVehicleWarrantyMetrics(null, null, "2026-11-27", "2026-11-26");
    expect(soon1.expiry).toEqual({ daysRemaining: 1, status: "soon" });

    const soon60 = computeVehicleWarrantyMetrics(null, null, "2027-01-25", "2026-11-26");
    expect(soon60.expiry).toEqual({ daysRemaining: 60, status: "soon" });

    const active61 = computeVehicleWarrantyMetrics(null, null, "2027-01-26", "2026-11-26");
    expect(active61.expiry).toEqual({ daysRemaining: 61, status: "active" });

    // Leap year UTC boundary (2028 is a leap year)
    const leap = computeVehicleWarrantyMetrics(null, null, "2028-03-01", "2028-02-28");
    expect(leap.expiry).toEqual({ daysRemaining: 2, status: "soon" });

    // Invalid date returns null
    expect(computeVehicleWarrantyMetrics(null, null, "not-a-date", "2026-11-26").expiry).toBeNull();
  });
});

describe("Vehicle warranty mileage progress bars & expiration countdowns (Boxes + Spreadsheet)", () => {
  function setupVehiclesBackend() {
    return createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      vehicles: [
        makeQaVehicle({
          id: 201,
          nickname: "qa-verify-wagon",
          current_odometer_miles: 28500,
          warranties: [
            {
              id: 1,
              vehicle_id: 201,
              name: "Bumper-to-Bumper",
              end_date: "2027-01-10", // 45 days from 2026-11-26 -> soon
              mileage_cap: 36000, // 79% -> aging, 7,500 mi left
              remaining_miles: 7500,
              notes: null,
            },
            {
              id: 2,
              vehicle_id: 201,
              name: "Powertrain",
              end_date: "2028-05-01", // > 60 days -> active
              mileage_cap: 60000, // 48% -> fresh
              remaining_miles: 31500,
              notes: null,
            },
          ],
        }),
        makeQaVehicle({
          id: 202,
          nickname: "qa-verify-hatch",
          current_odometer_miles: 37200,
          warranties: [
            {
              id: 3,
              vehicle_id: 202,
              name: "Basic",
              end_date: "2026-11-26", // 0 days -> urgent (Expires today)
              mileage_cap: 36000, // over by 1,200 mi -> stale, clamped 100%
              remaining_miles: 0,
              notes: null,
            },
            {
              id: 4,
              vehicle_id: 202,
              name: "Roadside",
              end_date: "2026-10-01", // < 0 days -> expired
              mileage_cap: null,
              remaining_miles: null,
              notes: null,
            },
          ],
        }),
        makeQaVehicle({
          id: 203,
          nickname: "qa-verify-classic",
          current_odometer_miles: 92000,
          warranties: [],
        }),
      ],
    });
  }

  it("renders accessible mileage meters and UTC expiration pills in both Boxes and Spreadsheet vehicle views", async () => {
    const user = userEvent.setup();
    const backend = setupVehiclesBackend();
    render(<App client={backend.client} />);

    // Open Assets & property -> Vehicles tab (Boxes mode)
    await user.click(await screen.findByRole("button", { name: /^Assets & property/i }));
    await user.click(await screen.findByTestId("lp-tab-vehicles"));

    // --- Boxes view assertions ---
    const wagonCard = await screen.findByTestId("vehicle-row-201");
    const b2bTelemetry = within(wagonCard).getByTestId("vehicle-warranty-201-1");
    expect(b2bTelemetry).toHaveTextContent("28,500 / 36,000 mi");
    expect(b2bTelemetry).toHaveTextContent("7,500 mi left");

    const b2bBar = within(wagonCard).getByTestId("vehicle-warranty-201-1-miles-bar");
    expect(b2bBar).toHaveAttribute("role", "progressbar");
    expect(b2bBar).toHaveAttribute("aria-valuenow", "79");
    expect(b2bBar).toHaveAttribute("data-warranty-tone", "aging");

    const b2bPill = within(wagonCard).getByTestId("vehicle-warranty-201-1-expiry-pill");
    expect(b2bPill).toHaveTextContent("Expires in 45d");
    expect(b2bPill).toHaveAttribute("data-warranty-expiry-status", "soon");

    const ptBar = within(wagonCard).getByTestId("vehicle-warranty-201-2-miles-bar");
    expect(ptBar).toHaveAttribute("data-warranty-tone", "fresh");
    const ptPill = within(wagonCard).getByTestId("vehicle-warranty-201-2-expiry-pill");
    expect(ptPill).toHaveAttribute("data-warranty-expiry-status", "active");

    // Over-limit & expires-today & expired vehicle
    const hatchCard = screen.getByTestId("vehicle-row-202");
    const basicTelemetry = within(hatchCard).getByTestId("vehicle-warranty-202-3");
    expect(basicTelemetry).toHaveTextContent("Over by 1,200 mi");
    const basicBar = within(hatchCard).getByTestId("vehicle-warranty-202-3-miles-bar");
    expect(basicBar).toHaveAttribute("aria-valuenow", "100");
    expect(basicBar).toHaveAttribute("data-warranty-tone", "stale");
    expect(basicBar).toHaveAttribute("data-warranty-over", "true");

    const basicPill = within(hatchCard).getByTestId("vehicle-warranty-202-3-expiry-pill");
    expect(basicPill).toHaveTextContent("Expires today");
    expect(basicPill).toHaveAttribute("data-warranty-expiry-status", "urgent");

    const roadsidePill = within(hatchCard).getByTestId("vehicle-warranty-202-4-expiry-pill");
    expect(roadsidePill).toHaveTextContent("Expired");
    expect(roadsidePill).toHaveAttribute("data-warranty-expiry-status", "expired");
    expect(
      within(hatchCard).queryByTestId("vehicle-warranty-202-4-miles-bar"),
    ).not.toBeInTheDocument();

    // --- Switch to Spreadsheet view ---
    await user.click(screen.getByTestId("assets-property-view-mode-spreadsheet"));
    const vehSheet = await screen.findByTestId("vehicles-spreadsheet");

    const wagonRow = within(vehSheet).getByTestId("veh-sheet-row-201");
    const sheetB2bBar = within(wagonRow).getByTestId("veh-sheet-warranty-201-1-miles-bar");
    expect(sheetB2bBar).toHaveAttribute("role", "progressbar");
    expect(sheetB2bBar).toHaveAttribute("aria-valuenow", "79");
    expect(sheetB2bBar).toHaveAttribute("data-warranty-tone", "aging");
    const sheetB2bPill = within(wagonRow).getByTestId("veh-sheet-warranty-201-1-expiry-pill");
    expect(sheetB2bPill).toHaveTextContent("Expires in 45d");
    expect(sheetB2bPill).toHaveClass("promo-countdown-pill--compact");

    const hatchRow = within(vehSheet).getByTestId("veh-sheet-row-202");
    expect(within(hatchRow).getByTestId("veh-sheet-warranty-202-3")).toHaveTextContent(
      "Over by 1,200 mi",
    );
    expect(within(hatchRow).getByTestId("veh-sheet-warranty-202-3-expiry-pill")).toHaveTextContent(
      "Expires today",
    );
    expect(within(hatchRow).getByTestId("veh-sheet-warranty-202-4-expiry-pill")).toHaveTextContent(
      "Expired",
    );

    // Vehicle without warranties shows dash
    const classicRow = within(vehSheet).getByTestId("veh-sheet-row-203");
    expect(classicRow.querySelector(".spreadsheet-warranties-cell")?.textContent?.trim()).toBe("-");
  });
});
