// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { act, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import App from "@/App";
import { AttachmentsDrawer } from "@/components/AttachmentsDrawer";
import { ScreenLoadingSkeleton, SkeletonBlock } from "@/components/LoadingSkeleton";
import { RowDetailDrawer, type RowDetailDrawerProps } from "@/components/RowDetailDrawer";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { AccountRowDto, AttachmentMetaDto, BalanceObservationDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function makeDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeRow(overrides: Partial<AccountRowDto> = {}): AccountRowDto {
  return {
    id: 101,
    name: "qa-verify-skeleton-checking",
    kind: "checking",
    bucket: "cash",
    currency: "USD",
    currency_scale: 2,
    balance_minor: "150000",
    converted_balance_minor: "150000",
    last_checked: "2026-11-28",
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

function makeObs(id: number, asOf: string, amountMinor: string): BalanceObservationDto {
  return {
    id,
    account_id: 101,
    amount_minor: amountMinor,
    currency_code: "USD",
    as_of: asOf,
    recorded_at: 1700000000 + id,
    source: "manual",
    correction_of: null,
  };
}

describe("Theme-matched loading skeletons (reduced-motion safe)", () => {
  it("renders table, cards, and drawer variants with role=status, aria-busy=true, and localized sr-only labels", () => {
    const { rerender } = render(
      <I18nProvider>
        <ScreenLoadingSkeleton variant="table" testId="sk-table" />
      </I18nProvider>,
    );

    const tableEl = screen.getByTestId("sk-table");
    expect(tableEl.getAttribute("role")).toBe("status");
    expect(tableEl.getAttribute("aria-busy")).toBe("true");
    expect(tableEl.getAttribute("aria-label")).toBe("Loading...");
    expect(tableEl.getAttribute("data-skeleton-variant")).toBe("table");
    expect(within(tableEl).getByText("Loading...")).toBeTruthy();
    expect(tableEl.querySelectorAll(".skeleton-kpi-card")).toHaveLength(3);
    expect(tableEl.querySelectorAll(".skeleton-table-row")).toHaveLength(5);

    rerender(
      <I18nProvider>
        <ScreenLoadingSkeleton variant="cards" label="Loading overview..." testId="sk-cards" />
      </I18nProvider>,
    );

    const cardsEl = screen.getByTestId("sk-cards");
    expect(cardsEl.getAttribute("role")).toBe("status");
    expect(cardsEl.getAttribute("aria-busy")).toBe("true");
    expect(cardsEl.getAttribute("aria-label")).toBe("Loading overview...");
    expect(cardsEl.getAttribute("data-skeleton-variant")).toBe("cards");
    expect(within(cardsEl).getByText("Loading overview...")).toBeTruthy();
    expect(cardsEl.querySelectorAll(".skeleton-kpi-card")).toHaveLength(3);
    expect(cardsEl.querySelectorAll(".skeleton-card")).toHaveLength(3);

    rerender(
      <I18nProvider>
        <ScreenLoadingSkeleton variant="drawer" label="Loading rows..." testId="sk-drawer" />
      </I18nProvider>,
    );

    const drawerEl = screen.getByTestId("sk-drawer");
    expect(drawerEl.getAttribute("role")).toBe("status");
    expect(drawerEl.getAttribute("aria-busy")).toBe("true");
    expect(drawerEl.getAttribute("aria-label")).toBe("Loading rows...");
    expect(drawerEl.getAttribute("data-skeleton-variant")).toBe("drawer");
    expect(drawerEl.querySelectorAll(".skeleton-drawer-row")).toHaveLength(3);
  });

  it("renders SkeletonBlock with explicit dimensions and aria-hidden=true", () => {
    const { container } = render(
      <SkeletonBlock width={120} height={16} radius="8px" className="custom-sk" />,
    );
    const block = container.querySelector(".skeleton-block.custom-sk") as HTMLElement | null;
    expect(block).not.toBeNull();
    expect(block?.getAttribute("aria-hidden")).toBe("true");
    expect(block?.style.width).toBe("120px");
    expect(block?.style.height).toBe("16px");
    expect(block?.style.borderRadius).toBe("8px");
  });

  it("shows drawer-history-skeleton in RowDetailDrawer while history fetch is pending and swaps to real rows", async () => {
    const deferred = makeDeferred<BalanceObservationDto[]>();
    const listBalanceObservations = vi.fn(() => deferred.promise);
    const client = { listBalanceObservations } as unknown as CaiShenClient;

    const props: RowDetailDrawerProps = {
      client,
      row: makeRow(),
      today: "2026-11-28",
      lockEpoch: 1,
      onClose: vi.fn(),
      onLockedError: vi.fn(),
    };

    render(
      <I18nProvider>
        <ToastProvider>
          <RowDetailDrawer {...props} />
        </ToastProvider>
      </I18nProvider>,
    );

    const skeleton = await screen.findByTestId("drawer-history-skeleton");
    expect(skeleton.getAttribute("role")).toBe("status");
    expect(skeleton.getAttribute("aria-busy")).toBe("true");
    expect(skeleton.textContent).toContain("Loading balance history...");
    expect(skeleton.querySelectorAll(".skeleton-drawer-row")).toHaveLength(3);

    await act(async () => {
      deferred.resolve([
        makeObs(2, "2026-11-28", "150000"),
        makeObs(1, "2026-11-01", "125000"),
      ]);
      await deferred.promise;
    });

    expect(screen.queryByTestId("drawer-history-skeleton")).toBeNull();
    expect(await screen.findByTestId("drawer-history-row-2")).toBeTruthy();
    expect(screen.getByTestId("drawer-history-row-1")).toBeTruthy();
  });

  it("shows att-loading-skeleton in AttachmentsDrawer while attachments fetch is pending and swaps to real rows", async () => {
    const deferred = makeDeferred<AttachmentMetaDto[]>();
    const listAttachmentsMeta = vi.fn(() => deferred.promise);
    const client = { listAttachmentsMeta } as unknown as CaiShenClient;

    render(
      <I18nProvider>
        <ToastProvider>
          <AttachmentsDrawer
            client={client}
            target={{
              recordTable: "account",
              recordId: 101,
              recordLabel: "qa-verify-skeleton-checking",
            }}
            lockEpoch={1}
            onClose={vi.fn()}
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const skeleton = await screen.findByTestId("att-loading-skeleton");
    expect(skeleton.getAttribute("role")).toBe("status");
    expect(skeleton.getAttribute("aria-busy")).toBe("true");
    expect(skeleton.textContent).toContain("Loading attachments...");
    expect(skeleton.querySelectorAll(".skeleton-drawer-row")).toHaveLength(3);
    expect(screen.queryByTestId("att-empty")).toBeNull();

    await act(async () => {
      deferred.resolve([
        {
          id: 7,
          record_table: "account",
          record_id: 101,
          filename: "qa-verify-statement.pdf",
          mime_type: "application/pdf",
          byte_len: 2048,
          created_at: 1700000000,
          notes: "Monthly statement",
          version: 1,
        },
      ]);
      await deferred.promise;
    });

    expect(screen.queryByTestId("att-loading-skeleton")).toBeNull();
    const row = await screen.findByTestId("att-row-7");
    expect(row.textContent).toContain("qa-verify-statement.pdf");
  });

  it("shows app-loading-skeleton during initial unlocked core hydration and swaps to the register", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-hydrated-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "250000",
          converted_balance_minor: "250000",
          staleness: "stale",
          last_checked: "2026-08-01",
        }),
      ],
    });

    const coreGate = makeDeferred<void>();
    const origListPeople = backend.client.listPeople.bind(backend.client);
    backend.client.listPeople = vi.fn(async () => {
      await coreGate.promise;
      return origListPeople();
    });

    render(<App client={backend.client} />);

    const appSkeleton = await screen.findByTestId("app-loading-skeleton");
    expect(appSkeleton.getAttribute("role")).toBe("status");
    expect(appSkeleton.getAttribute("aria-busy")).toBe("true");
    expect(appSkeleton.textContent).toContain("Loading...");

    await act(async () => {
      coreGate.resolve();
      await coreGate.promise;
    });

    expect(await screen.findByText("qa-verify-hydrated-checking")).toBeTruthy();
    expect(screen.queryByTestId("app-loading-skeleton")).toBeNull();
  });
});
