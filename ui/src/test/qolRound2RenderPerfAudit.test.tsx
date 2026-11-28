// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { act, fireEvent, render, screen } from "@testing-library/react";
import { Profiler, useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnnualFeeCountdownPill } from "@/components/AnnualFeeCountdownPill";
import { BackToTopButton } from "@/components/BackToTopButton";
import { ContextMenuProvider, useContextMenu } from "@/components/ContextMenu";
import {
  LiveAnnouncerProvider,
  useLiveAnnouncer,
} from "@/components/LiveAnnouncer";
import { LoanDueCountdownPill } from "@/components/LoanCountdownPills";
import { MobileBottomNav } from "@/components/MobileBottomNav";
import {
  NetWorthBucketBar,
  type NetWorthBucketSource,
} from "@/components/NetWorthBucketBar";
import * as netWorthBucketBarModule from "@/components/NetWorthBucketBar";
import { PropertyEquityBar } from "@/components/PropertyEquityBar";
import * as stalenessBadgeModule from "@/components/StalenessBadge";
import { ToastProvider, useToast } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import * as formatModule from "@/i18n/format";

const REACT_MEMO_TYPE = Symbol.for("react.memo");

describe("Round 2 Render Stability, Memoization & Performance Audit", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("ToastProvider + ContextMenuProvider + LiveAnnouncer combined trigger ZERO sibling re-renders across push, coalesce, pause/resume, menu toggle, and announcements", () => {
    vi.useFakeTimers();

    let triggerRenders = 0;
    let siblingRenders = 0;

    function CombinedTriggers() {
      triggerRenders += 1;
      const { pushToast, clearToasts } = useToast();
      const { openContextMenuAt, closeContextMenu } = useContextMenu();
      const { announce, clear } = useLiveAnnouncer();

      return (
        <div>
          <button
            type="button"
            data-testid="push-toast"
            onClick={() => {
              pushToast({
                kind: "success",
                text: "Balance saved",
                durationMs: 3500,
              });
            }}
          >
            Push toast
          </button>
          <button
            type="button"
            data-testid="clear-toasts"
            onClick={() => clearToasts()}
          >
            Clear toasts
          </button>
          <button
            type="button"
            data-testid="open-menu"
            onClick={() =>
              openContextMenuAt(100, 120, [
                { id: "edit", label: "Edit row", onSelect: () => {} },
                { id: "copy", label: "Copy value", onSelect: () => {} },
              ])
            }
          >
            Open menu
          </button>
          <button
            type="button"
            data-testid="close-menu"
            onClick={() => closeContextMenu()}
          >
            Close menu
          </button>
          <button
            type="button"
            data-testid="announce-polite"
            onClick={() => announce("Switched to spreadsheet view")}
          >
            Announce
          </button>
          <button
            type="button"
            data-testid="clear-announce"
            onClick={() => clear()}
          >
            Clear announce
          </button>
        </div>
      );
    }

    function IsolatedSibling() {
      siblingRenders += 1;
      const toast = useToast();
      const ctx = useContextMenu();
      const live = useLiveAnnouncer();
      return (
        <div
          data-testid="isolated-sibling"
          data-ready={
            typeof toast.pushToast === "function" &&
            typeof ctx.openContextMenuAt === "function" &&
            typeof live.announce === "function"
              ? "true"
              : "false"
          }
        />
      );
    }

    render(
      <I18nProvider>
        <ToastProvider>
          <ContextMenuProvider>
            <LiveAnnouncerProvider>
              <CombinedTriggers />
              <IsolatedSibling />
            </LiveAnnouncerProvider>
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    expect(triggerRenders).toBe(1);
    expect(siblingRenders).toBe(1);

    // 1. Push and coalesce duplicate toasts, then hover-pause and resume
    fireEvent.click(screen.getByTestId("push-toast"));
    fireEvent.click(screen.getByTestId("push-toast"));
    const toastCard = screen.getByTestId("toast-card");
    expect(screen.getByTestId("toast-repeat-badge")).toHaveTextContent("x2");
    fireEvent.mouseEnter(toastCard);
    expect(toastCard).toHaveAttribute("data-paused", "true");
    fireEvent.mouseLeave(toastCard);
    expect(toastCard).not.toHaveAttribute("data-paused");
    expect(triggerRenders).toBe(1);
    expect(siblingRenders).toBe(1);

    // 2. Open and close ContextMenu
    fireEvent.click(screen.getByTestId("open-menu"));
    expect(screen.getByTestId("context-menu")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("close-menu"));
    expect(screen.queryByTestId("context-menu")).not.toBeInTheDocument();
    expect(triggerRenders).toBe(1);
    expect(siblingRenders).toBe(1);

    // 3. Fire polite announcements (including repeat) and clear
    fireEvent.click(screen.getByTestId("announce-polite"));
    fireEvent.click(screen.getByTestId("announce-polite"));
    expect(screen.getByTestId("live-announcer").textContent).toContain(
      "Switched to spreadsheet view",
    );
    fireEvent.click(screen.getByTestId("clear-announce"));
    expect(screen.getByTestId("live-announcer").textContent).toBe("");
    expect(triggerRenders).toBe(1);
    expect(siblingRenders).toBe(1);

    // 4. Auto-dismiss remaining toast
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.queryAllByTestId("toast-card")).toHaveLength(0);
    expect(triggerRenders).toBe(1);
    expect(siblingRenders).toBe(1);
  });

  it("BackToTopButton triggers ZERO re-renders on repeated sub-threshold (0..300px) and above-threshold (400..800px) scroll events and cleans up listeners on unmount", () => {
    const phases: string[] = [];

    function ScrollHost() {
      const containerRef = useRef<HTMLDivElement | null>(null);
      return (
        <div>
          <div
            ref={containerRef}
            data-testid="scroll-container"
            style={{ height: 400, overflowY: "auto" }}
          >
            <div style={{ height: 2400 }} />
          </div>
          <Profiler
            id="back-to-top"
            onRender={(_id, phase) => {
              phases.push(phase);
            }}
          >
            <BackToTopButton
              scrollContainerRef={containerRef}
              activeScreen="register"
              lockEpoch={0}
              thresholdPx={320}
            />
          </Profiler>
        </div>
      );
    }

    const { unmount } = render(
      <I18nProvider>
        <ScrollHost />
      </I18nProvider>,
    );

    const container = screen.getByTestId("scroll-container");
    const addSpy = vi.spyOn(container, "removeEventListener");
    const winRemoveSpy = vi.spyOn(window, "removeEventListener");

    const initialCommits = phases.length;
    expect(screen.queryByTestId("back-to-top-btn")).not.toBeInTheDocument();

    // Repeated sub-threshold scrolls (0..300px) must cause ZERO re-renders
    for (let y = 0; y <= 300; y += 25) {
      container.scrollTop = y;
      fireEvent.scroll(container);
    }
    expect(phases.length).toBe(initialCommits);
    expect(screen.queryByTestId("back-to-top-btn")).not.toBeInTheDocument();

    // Crossing threshold once shows the button
    container.scrollTop = 400;
    fireEvent.scroll(container);
    expect(screen.getByTestId("back-to-top-btn")).toBeInTheDocument();
    const afterShowCommits = phases.length;
    expect(afterShowCommits).toBeGreaterThan(initialCommits);

    // Repeated above-threshold scrolls (400..800px) must cause ZERO re-renders
    for (let y = 425; y <= 800; y += 25) {
      container.scrollTop = y;
      fireEvent.scroll(container);
    }
    expect(phases.length).toBe(afterShowCommits);

    // Unmount cleans up both container and window scroll listeners
    unmount();
    expect(addSpy).toHaveBeenCalledWith("scroll", expect.any(Function), { capture: true });
    expect(winRemoveSpy).toHaveBeenCalledWith("scroll", expect.any(Function));
  });

  it("memoized Round 2 per-row badges, bars, and navigation skip re-renders when parent re-renders with identical props", () => {
    expect((PropertyEquityBar as unknown as { $$typeof?: symbol }).$$typeof).toBe(
      REACT_MEMO_TYPE,
    );
    expect((LoanDueCountdownPill as unknown as { $$typeof?: symbol }).$$typeof).toBe(
      REACT_MEMO_TYPE,
    );
    expect((AnnualFeeCountdownPill as unknown as { $$typeof?: symbol }).$$typeof).toBe(
      REACT_MEMO_TYPE,
    );
    expect((NetWorthBucketBar as unknown as { $$typeof?: symbol }).$$typeof).toBe(
      REACT_MEMO_TYPE,
    );
    expect((BackToTopButton as unknown as { $$typeof?: symbol }).$$typeof).toBe(
      REACT_MEMO_TYPE,
    );
    expect((MobileBottomNav as unknown as { $$typeof?: symbol }).$$typeof).toBe(
      REACT_MEMO_TYPE,
    );

    const civilDaysSpy = vi.spyOn(formatModule, "civilDaysBetween");
    const loanDueSpy = vi.spyOn(formatModule, "daysUntilMonthlyDueDay");
    const shareBpsSpy = vi.spyOn(netWorthBucketBarModule, "formatShareBps");
    const localizeBucketSpy = vi.spyOn(stalenessBadgeModule, "localizeSnapshotBucket");

    const stableSource: NetWorthBucketSource = {
      buckets: [
        { bucket: "cash", total_minor: "500000" },
        { bucket: "invested", total_minor: "1500000" },
        { bucket: "liability", total_minor: "-250000" },
      ],
      unallocated_minor: "0",
    };

    function ParentHarness() {
      const [tick, setTick] = useState(0);
      return (
        <div>
          <button
            type="button"
            data-testid="parent-rerender-btn"
            onClick={() => setTick((n) => n + 1)}
          >
            Tick {tick}
          </button>
          <PropertyEquityBar
            estimatedValueMinor="50000000"
            debtMinor="30000000"
            currency="USD"
            scale={2}
            testId="audit-prop-equity"
          />
          <LoanDueCountdownPill
            dueDay={15}
            today="2026-11-12"
            testId="audit-loan-due"
          />
          <AnnualFeeCountdownPill
            annualFeeDueOn="2026-12-01"
            today="2026-11-12"
            testId="audit-af-pill"
          />
          <NetWorthBucketBar
            source={stableSource}
            reportingCurrency="USD"
            reportingScale={2}
            lockEpoch={0}
          />
        </div>
      );
    }

    render(
      <I18nProvider>
        <ParentHarness />
      </I18nProvider>,
    );

    expect(screen.getByTestId("audit-prop-equity")).toBeInTheDocument();
    expect(screen.getByTestId("audit-loan-due")).toBeInTheDocument();
    expect(screen.getByTestId("audit-af-pill")).toBeInTheDocument();
    expect(screen.getByTestId("nw-bucket-bar")).toBeInTheDocument();

    const initialCivilCalls = civilDaysSpy.mock.calls.length;
    const initialLoanDueCalls = loanDueSpy.mock.calls.length;
    const initialShareBpsCalls = shareBpsSpy.mock.calls.length;
    const initialLocalizeBucketCalls = localizeBucketSpy.mock.calls.length;

    expect(initialCivilCalls).toBeGreaterThan(0);
    expect(initialLoanDueCalls).toBeGreaterThan(0);
    expect(initialShareBpsCalls).toBeGreaterThan(0);
    expect(initialLocalizeBucketCalls).toBeGreaterThan(0);

    // Re-render parent 5 times with unrelated state changes
    const btn = screen.getByTestId("parent-rerender-btn");
    for (let i = 0; i < 5; i += 1) {
      fireEvent.click(btn);
    }
    expect(btn).toHaveTextContent("Tick 5");

    // Zero additional work inside any of the 4 memoized Round 2 components
    expect(civilDaysSpy.mock.calls.length).toBe(initialCivilCalls);
    expect(loanDueSpy.mock.calls.length).toBe(initialLoanDueCalls);
    expect(shareBpsSpy.mock.calls.length).toBe(initialShareBpsCalls);
    expect(localizeBucketSpy.mock.calls.length).toBe(initialLocalizeBucketCalls);
  });
});
