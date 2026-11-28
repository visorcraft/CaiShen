// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider, useContextMenu } from "@/components/ContextMenu";
import { ToastProvider, useToast } from "@/components/ToastProvider";
import { useSpreadsheetScrollShadow } from "@/components/spreadsheet/SpreadsheetPrimitives";
import type { NetWorthOverviewDto, SnapshotDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

let netWorthDeltaStripRenderCount = 0;

vi.mock("@/components/NetWorthDeltaKpiStrip", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/NetWorthDeltaKpiStrip")>();
  const ActualStrip = actual.NetWorthDeltaKpiStrip;
  function AuditedNetWorthDeltaKpiStrip(
    props: Parameters<typeof ActualStrip>[0],
  ) {
    netWorthDeltaStripRenderCount += 1;
    return <ActualStrip {...props} />;
  }
  return {
    ...actual,
    NetWorthDeltaKpiStrip: AuditedNetWorthDeltaKpiStrip,
  };
});

import { NetWorthScreen } from "@/components/NetWorthScreen";

function makeManySnapshots(count: number): SnapshotDto[] {
  const snaps: SnapshotDto[] = [];
  for (let i = 0; i < count; i += 1) {
    const year = 2022 + Math.floor(i / 12);
    const month = String((i % 12) + 1).padStart(2, "0");
    const cash = 1_000_000 + i * 25_000;
    const liability = -150_000;
    const total = cash + liability;
    snaps.push({
      id: i + 1,
      as_of: `${year}-${month}-01`,
      origin: "computed",
      revised: false,
      include_entities: true,
      unallocated_minor: "0",
      buckets: [
        { bucket: "cash", total_minor: String(cash) },
        { bucket: "liability", total_minor: String(liability) },
      ],
      total_minor: String(total),
      gaps: [],
    });
  }
  return snaps;
}

describe("Wave 10 Render Stability & Memoization Perf Audit", () => {
  afterEach(() => {
    vi.useRealTimers();
    netWorthDeltaStripRenderCount = 0;
  });

  it("pushing, dismissing, and auto-dismissing toasts via useToast() does NOT re-render sibling consumers", () => {
    vi.useFakeTimers();

    let triggerRenders = 0;
    let siblingRenders = 0;
    let lastToastId = 0;
    let pushSeq = 0;

    function ToastTrigger() {
      triggerRenders += 1;
      const { pushToast, dismissToast, clearToasts } = useToast();
      return (
        <div>
          <button
            type="button"
            data-testid="push-toast-btn"
            onClick={() => {
              pushSeq += 1;
              lastToastId = pushToast({
                kind: "success",
                text: `Saved balance #${pushSeq}`,
                durationMs: 3500,
              });
            }}
          >
            Push
          </button>
          <button
            type="button"
            data-testid="dismiss-toast-btn"
            onClick={() => dismissToast(lastToastId)}
          >
            Dismiss
          </button>
          <button
            type="button"
            data-testid="clear-toasts-btn"
            onClick={() => clearToasts()}
          >
            Clear
          </button>
        </div>
      );
    }

    function SiblingToastConsumer() {
      siblingRenders += 1;
      const controller = useToast();
      return (
        <div
          data-testid="toast-sibling"
          data-has-push={typeof controller.pushToast === "function" ? "true" : "false"}
        />
      );
    }

    render(
      <I18nProvider>
        <ToastProvider>
          <ToastTrigger />
          <SiblingToastConsumer />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(triggerRenders).toBe(1);
    expect(siblingRenders).toBe(1);

    // Push two toasts
    fireEvent.click(screen.getByTestId("push-toast-btn"));
    fireEvent.click(screen.getByTestId("push-toast-btn"));
    expect(screen.getAllByTestId("toast-card")).toHaveLength(2);
    expect(triggerRenders).toBe(1);
    expect(siblingRenders).toBe(1);

    // Dismiss one manually
    fireEvent.click(screen.getByTestId("dismiss-toast-btn"));
    expect(screen.getAllByTestId("toast-card")).toHaveLength(1);
    expect(triggerRenders).toBe(1);
    expect(siblingRenders).toBe(1);

    // Auto-dismiss remaining toast after 3.5s
    act(() => {
      vi.advanceTimersByTime(3600);
    });
    expect(screen.queryAllByTestId("toast-card")).toHaveLength(0);
    expect(triggerRenders).toBe(1);
    expect(siblingRenders).toBe(1);

    // Push and clearAll
    fireEvent.click(screen.getByTestId("push-toast-btn"));
    expect(screen.getAllByTestId("toast-card")).toHaveLength(1);
    fireEvent.click(screen.getByTestId("clear-toasts-btn"));
    expect(screen.queryAllByTestId("toast-card")).toHaveLength(0);
    expect(triggerRenders).toBe(1);
    expect(siblingRenders).toBe(1);
  });

  it("opening and closing ContextMenu via useContextMenu() does NOT re-render sibling consumers", () => {
    let triggerRenders = 0;
    let siblingRenders = 0;

    function MenuTrigger() {
      triggerRenders += 1;
      const { openContextMenuAt, closeContextMenu } = useContextMenu();
      return (
        <div>
          <button
            type="button"
            data-testid="open-ctx-btn"
            onClick={() =>
              openContextMenuAt(120, 140, [
                { id: "alpha", label: "Alpha action", onSelect: () => {} },
                { id: "beta", label: "Beta action", onSelect: () => {} },
              ])
            }
          >
            Open menu
          </button>
          <button
            type="button"
            data-testid="close-ctx-btn"
            onClick={() => closeContextMenu()}
          >
            Close menu
          </button>
        </div>
      );
    }

    function SiblingMenuConsumer() {
      siblingRenders += 1;
      const controller = useContextMenu();
      return (
        <div
          data-testid="ctx-sibling"
          data-has-open={typeof controller.openContextMenu === "function" ? "true" : "false"}
        />
      );
    }

    render(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <MenuTrigger />
            <SiblingMenuConsumer />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    expect(triggerRenders).toBe(1);
    expect(siblingRenders).toBe(1);

    // Open menu
    fireEvent.click(screen.getByTestId("open-ctx-btn"));
    expect(screen.getByTestId("context-menu")).toBeInTheDocument();
    expect(triggerRenders).toBe(1);
    expect(siblingRenders).toBe(1);

    // Close menu via Escape
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("context-menu")).not.toBeInTheDocument();
    expect(triggerRenders).toBe(1);
    expect(siblingRenders).toBe(1);

    // Open again and close imperatively
    fireEvent.click(screen.getByTestId("open-ctx-btn"));
    expect(screen.getByTestId("context-menu")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("close-ctx-btn"));
    expect(screen.queryByTestId("context-menu")).not.toBeInTheDocument();
    expect(triggerRenders).toBe(1);
    expect(siblingRenders).toBe(1);
  });

  it("hovering across 55 Net Worth SVG chart points does NOT re-render NetWorthDeltaKpiStrip", () => {
    const snapshots = makeManySnapshots(55);
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const overview: NetWorthOverviewDto = {
      live: {
        as_of: "2026-11-26",
        person_id: null,
        include_entities: true,
        buckets: [
          { bucket: "cash", total_minor: "2500000" },
          { bucket: "liability", total_minor: "-150000" },
        ],
        total_minor: "2350000",
        gaps: [],
      },
      snapshots,
      default_include_entities: true,
    };

    render(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <NetWorthScreen
              client={backend.client}
              overview={overview}
              people={[]}
              filter={{ person_id: null, include_entities: true }}
              onFilterChange={() => {}}
              reportingCurrency="USD"
              reportingScale={2}
              maskAmounts={false}
              lockEpoch={0}
              onDataUpdated={async () => {}}
              onLockedError={() => {}}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    expect(netWorthDeltaStripRenderCount).toBe(1);

    // Scrub pointer across all 55 SVG hit bands
    for (let i = 0; i < snapshots.length; i += 1) {
      fireEvent.mouseEnter(screen.getByTestId(`nw-chart-hit-band-${i}`));
    }
    expect(screen.getByTestId("nw-chart-crosshair")).toBeInTheDocument();
    expect(screen.getByTestId("nw-chart-readout")).toBeInTheDocument();

    // Leave chart
    fireEvent.mouseLeave(screen.getByTestId("nw-chart-svg"));
    expect(screen.queryByTestId("nw-chart-crosshair")).not.toBeInTheDocument();

    // NetWorthDeltaKpiStrip must NOT have re-rendered even once during all 55 hover transitions!
    expect(netWorthDeltaStripRenderCount).toBe(1);
  });

  it("useSpreadsheetScrollShadow ignores redundant scroll events without re-rendering when flags do not flip", () => {
    let hostRenders = 0;

    function ScrollShadowHost() {
      hostRenders += 1;
      const { ref, scrolledX, scrolledY, hasMoreX } = useSpreadsheetScrollShadow<HTMLDivElement>();
      return (
        <div
          ref={ref}
          data-testid="scroll-shadow-host"
          data-scrolled-x={scrolledX ? "true" : "false"}
          data-scrolled-y={scrolledY ? "true" : "false"}
          data-has-more-x={hasMoreX ? "true" : "false"}
        />
      );
    }

    render(<ScrollShadowHost />);
    const el = screen.getByTestId("scroll-shadow-host");
    const initialRenders = hostRenders;

    // Define scrollable geometry
    Object.defineProperty(el, "scrollWidth", { configurable: true, value: 1200 });
    Object.defineProperty(el, "clientWidth", { configurable: true, value: 600 });

    // Cross threshold once: scrolledX becomes true, hasMoreX becomes true
    el.scrollLeft = 40;
    fireEvent.scroll(el);
    expect(el).toHaveAttribute("data-scrolled-x", "true");
    expect(el).toHaveAttribute("data-has-more-x", "true");
    const afterCrossRenders = hostRenders;
    expect(afterCrossRenders).toBe(initialRenders + 1);

    // 20 smooth-scroll frames that keep the same boolean states must cause ZERO re-renders
    for (let px = 45; px <= 235; px += 10) {
      el.scrollLeft = px;
      fireEvent.scroll(el);
    }
    expect(hostRenders).toBe(afterCrossRenders);
  });
});
