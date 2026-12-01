// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RowDetailDrawer, type RowDetailDrawerProps } from "@/components/RowDetailDrawer";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { AccountRowDto, BalanceObservationDto } from "@/ipc/types";

function makeRow(overrides: Partial<AccountRowDto> = {}): AccountRowDto {
  return {
    id: 101,
    name: "qa-verify-checking",
    kind: "checking",
    bucket: "cash",
    currency: "USD",
    currency_scale: 2,
    balance_minor: "150000",
    converted_balance_minor: "150000",
    last_checked: "2026-04-15",
    staleness: "fresh",
    version: 3,
    is_joint: false,
    business: false,
    counts_toward_net_worth: true,
    owner_names: ["qa-verify-adult-1"],
    owner_ids: [1],
    primary_owner_color: "#2563eb",
    has_secret_note: false,
    ...overrides,
  };
}

function makeObs(
  id: number,
  asOf: string,
  amountMinor: string | null,
  overrides: Partial<BalanceObservationDto> = {},
): BalanceObservationDto {
  return {
    id,
    account_id: 101,
    amount_minor: amountMinor,
    currency_code: "USD",
    as_of: asOf,
    recorded_at: 1700000000 + id,
    source: "manual",
    correction_of: null,
    ...overrides,
  };
}

function renderDrawer(props: Partial<RowDetailDrawerProps> & { client: CaiShenClient }) {
  const defaultProps: RowDetailDrawerProps = {
    row: makeRow(),
    today: "2026-04-15",
    lockEpoch: 1,
    onClose: vi.fn(),
    onLockedError: vi.fn(),
    ...props,
  };
  return render(
    <I18nProvider>
      <ToastProvider>
        <RowDetailDrawer {...defaultProps} />
      </ToastProvider>
    </I18nProvider>,
  );
}

describe("RowDetailDrawer balance observations history mini-table & SVG sparkline", () => {
  it("fetches history on open, renders SVG sparkline for >= 2 known points, and displays exact BigInt balances and deltas", async () => {
    const observations: BalanceObservationDto[] = [
      makeObs(3, "2026-04-15", "900719925474099500"),
      makeObs(2, "2026-04-10", "900719925474099200"),
      makeObs(1, "2026-04-01", "900719925474099350"),
    ];
    const listBalanceObservations = vi.fn(async () => observations);
    const client = { listBalanceObservations } as unknown as CaiShenClient;

    renderDrawer({ client });

    await waitFor(() => {
      expect(listBalanceObservations).toHaveBeenCalledWith(101, 12);
    });

    const sparkline = await screen.findByTestId("drawer-balance-sparkline");
    expect(sparkline.tagName.toLowerCase()).toBe("svg");
    expect(sparkline.getAttribute("role")).toBe("img");
    expect(sparkline.getAttribute("aria-label")).toContain("3");

    // Verify exact BigInt normalized polyline coordinates (no NaN or Infinity)
    const polyline = sparkline.querySelector("polyline");
    expect(polyline).not.toBeNull();
    const points = polyline!.getAttribute("points") ?? "";
    expect(points.split(" ").length).toBe(3);
    expect(points).not.toContain("NaN");
    expect(points).not.toContain("Infinity");

    // Verify exact BigInt deltas: +$3.00, -$1.50, and - for oldest entry
    const row3 = screen.getByTestId("drawer-history-row-3");
    const row2 = screen.getByTestId("drawer-history-row-2");
    const row1 = screen.getByTestId("drawer-history-row-1");
    expect(row3.textContent).toContain("+$3.00");
    expect(row2.textContent).toContain("-$1.50");
    expect(row1.querySelectorAll("td")[2]?.textContent).toBe("-");
  });

  it("hides SVG sparkline and masks balances without leaking raw figures when maskAmounts is true", async () => {
    const observations: BalanceObservationDto[] = [
      makeObs(2, "2026-04-15", "250075"),
      makeObs(1, "2026-04-01", "100000"),
    ];
    const listBalanceObservations = vi.fn(async () => observations);
    const client = { listBalanceObservations } as unknown as CaiShenClient;

    renderDrawer({ client, maskAmounts: true });

    await screen.findByTestId("drawer-balance-sparkline-masked");
    expect(screen.queryByTestId("drawer-balance-sparkline")).toBeNull();

    const historySection = screen.getByTestId("drawer-balance-history");
    expect(historySection.textContent).not.toContain("2,500.75");
    expect(historySection.textContent).not.toContain("1,000.00");
    expect(historySection.textContent).not.toContain("1,500.75");

    const row2Cells = screen.getByTestId("drawer-history-row-2").querySelectorAll("td");
    expect(row2Cells[1]?.querySelector(".amount-masked")).not.toBeNull();
    expect(row2Cells[2]?.querySelector(".amount-masked")).not.toBeNull();
  });

  it("displays clean empty state without rendering an SVG sparkline when history is empty", async () => {
    const listBalanceObservations = vi.fn(async () => []);
    const client = { listBalanceObservations } as unknown as CaiShenClient;

    renderDrawer({ client });

    await screen.findByTestId("drawer-history-empty");
    expect(screen.queryByTestId("drawer-balance-sparkline")).toBeNull();
  });

  it("supports Show more / Show less toggle when more than 6 observations exist", async () => {
    const observations: BalanceObservationDto[] = Array.from({ length: 8 }, (_, idx) =>
      makeObs(8 - idx, `2026-04-${String(18 - idx).padStart(2, "0")}`, String((8 - idx) * 10000)),
    );
    const listBalanceObservations = vi.fn(async () => observations);
    const client = { listBalanceObservations } as unknown as CaiShenClient;

    renderDrawer({ client });

    await screen.findByTestId("drawer-history-row-8");
    expect(screen.queryByTestId("drawer-history-row-1")).toBeNull();

    const toggle = screen.getByTestId("drawer-history-toggle");
    expect(toggle.textContent).toContain("2");
    fireEvent.click(toggle);

    expect(screen.getByTestId("drawer-history-row-1")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("drawer-history-toggle"));
    expect(screen.queryByTestId("drawer-history-row-1")).toBeNull();
  });

  it("clears history and fences stale async responses when switching rows or incrementing lockEpoch mid-flight", async () => {
    let resolveRowA!: (rows: BalanceObservationDto[]) => void;
    let resolveRowB!: (rows: BalanceObservationDto[]) => void;

    const listBalanceObservations = vi.fn((accountId: number) => {
      if (accountId === 101) {
        return new Promise<BalanceObservationDto[]>((resolve) => {
          resolveRowA = resolve;
        });
      }
      return new Promise<BalanceObservationDto[]>((resolve) => {
        resolveRowB = resolve;
      });
    });
    const client = { listBalanceObservations } as unknown as CaiShenClient;
    const rowA = makeRow({ id: 101, name: "qa-verify-a", version: 1 });
    const rowB = makeRow({ id: 202, name: "qa-verify-b", version: 2 });

    const { rerender } = render(
      <I18nProvider>
        <ToastProvider>
          <RowDetailDrawer
            client={client}
            row={rowA}
            today="2026-04-15"
            lockEpoch={1}
            onClose={vi.fn()}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(listBalanceObservations).toHaveBeenCalledWith(101, 12);
    });

    // Switch to rowB and bump lockEpoch while rowA fetch is still in flight.
    rerender(
      <I18nProvider>
        <ToastProvider>
          <RowDetailDrawer
            client={client}
            row={rowB}
            today="2026-04-15"
            lockEpoch={2}
            onClose={vi.fn()}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(listBalanceObservations).toHaveBeenCalledWith(202, 12);
    });

    // Resolve stale rowA response first.
    await act(async () => {
      resolveRowA([
        makeObs(99, "2026-04-15", "777700", { account_id: 101 }),
        makeObs(98, "2026-04-01", "111100", { account_id: 101 }),
      ]);
      await Promise.resolve();
    });

    // Stale rowA history must NOT appear under rowB.
    expect(screen.queryByTestId("drawer-history-row-99")).toBeNull();
    expect(screen.queryByTestId("drawer-balance-sparkline")).toBeNull();

    // Now resolve rowB response.
    await act(async () => {
      resolveRowB([
        makeObs(55, "2026-04-15", "50000", { account_id: 202 }),
        makeObs(54, "2026-04-01", "40000", { account_id: 202 }),
      ]);
      await Promise.resolve();
    });

    expect(await screen.findByTestId("drawer-history-row-55")).toBeInTheDocument();
    expect(screen.getByTestId("drawer-balance-sparkline")).toBeInTheDocument();

    // Increment lockEpoch again -> history must clear immediately.
    rerender(
      <I18nProvider>
        <ToastProvider>
          <RowDetailDrawer
            client={client}
            row={null}
            today="2026-04-15"
            lockEpoch={3}
            onClose={vi.fn()}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.queryByTestId("drawer-balance-history")).toBeNull();
  });
});
