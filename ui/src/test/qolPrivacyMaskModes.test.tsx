// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { I18nProvider } from "@/i18n/I18nProvider";
import { MaskedMoneyValue, MaskedPercentValue, MaskedValue, PrivacyMaskProvider } from "@/components/MaskedValue";
import { PropertyEquityBar } from "@/components/PropertyEquityBar";
import { NetWorthBucketBar } from "@/components/NetWorthBucketBar";
import { NetWorthDeltaKpiStrip } from "@/components/NetWorthDeltaKpiStrip";
import { NetWorthSnapshotCompare } from "@/components/NetWorthSnapshotCompare";
import { SignupBonusPanel } from "@/components/SignupBonusPanel";
import { ConfirmDialogProvider } from "@/components/ConfirmDialog";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { ToastProvider } from "@/components/ToastProvider";
import { InlineIntegerCell, InlineMoneyCell } from "@/components/spreadsheet/SpreadsheetPrimitives";
import { LoyaltyScreen } from "@/components/LoyaltyScreen";
import { TaxJurisdictionStrip } from "@/components/TaxJurisdictionStrip";
import { createMockBackend, makeQaRow } from "./mockTransport";
import type { SignupBonusViewDto, SnapshotDto } from "@/ipc/types";

describe("Privacy Mode behavior setting (Hover to Peek vs. No Peeking) & always-hidden ratios/bars/tones", () => {
  it("MaskedValue / MaskedMoneyValue / MaskedPercentValue honor hover_peek and no_peek cleanly", () => {
    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <PrivacyMaskProvider maskAmounts maskMode="hover_peek">
          <div>
            <MaskedMoneyValue valueMinor="123456" currency="USD" scale={2} maskAmounts testId="m-money" />
            <MaskedPercentValue value="42.5%" maskAmounts testId="m-pct" />
            <MaskedValue value="780" masked testId="m-val" />
          </div>
        </PrivacyMaskProvider>
      </I18nProvider>,
    );

    const money = screen.getByTestId("m-money");
    const pct = screen.getByTestId("m-pct");
    const val = screen.getByTestId("m-val");

    expect(money).toHaveTextContent("••••");
    expect(money).toHaveAttribute("data-mask-dots", "true");
    expect(money).not.toHaveAttribute("data-mask-no-peek");
    expect(pct).toHaveTextContent("••••");
    expect(val).toHaveTextContent("••••");

    // Hover and keyboard focus reveal cleanly in hover_peek mode
    fireEvent.mouseEnter(money);
    expect(money).toHaveTextContent("$1,234.56");
    fireEvent.mouseLeave(money);
    expect(money).toHaveTextContent("••••");

    fireEvent.focus(pct);
    expect(pct).toHaveTextContent("42.5%");
    fireEvent.blur(pct);
    expect(pct).toHaveTextContent("••••");

    // Switch to no_peek: hover and focus MUST NOT reveal and real values stay absent from DOM
    rerender(
      <I18nProvider initialLocale="en">
        <PrivacyMaskProvider maskAmounts maskMode="no_peek">
          <div>
            <MaskedMoneyValue valueMinor="123456" currency="USD" scale={2} maskAmounts testId="m-money" />
            <MaskedPercentValue value="42.5%" maskAmounts testId="m-pct" />
            <MaskedValue value="780" masked testId="m-val" />
          </div>
        </PrivacyMaskProvider>
      </I18nProvider>,
    );

    const noPeekMoney = screen.getByTestId("m-money");
    const noPeekPct = screen.getByTestId("m-pct");
    const noPeekVal = screen.getByTestId("m-val");

    expect(noPeekMoney).toHaveAttribute("data-mask-no-peek", "true");
    expect(noPeekPct).toHaveAttribute("data-mask-no-peek", "true");
    expect(noPeekVal).toHaveAttribute("data-mask-no-peek", "true");

    fireEvent.mouseEnter(noPeekMoney);
    fireEvent.focus(noPeekMoney);
    expect(noPeekMoney).toHaveTextContent("••••");
    expect(noPeekMoney.textContent).not.toContain("1,234.56");

    fireEvent.mouseEnter(noPeekPct);
    fireEvent.focus(noPeekPct);
    expect(noPeekPct).toHaveTextContent("••••");
    expect(noPeekPct.textContent).not.toContain("42.5%");

    fireEvent.mouseEnter(noPeekVal);
    expect(noPeekVal).toHaveTextContent("••••");
    expect(noPeekVal.textContent).not.toContain("780");
  });

  it("always hides ratios, proportional bars, and semantic tones in PropertyEquityBar, NetWorthBucketBar, NetWorthDeltaKpiStrip, and NetWorthSnapshotCompare under no_peek", () => {
    const snapshots: SnapshotDto[] = [
      {
        id: 1,
        as_of: "2026-01-01",
        origin: "computed",
        revised: false,
        include_entities: true,
        total_minor: "10000000",
        unallocated_minor: "0",
        buckets: [
          { bucket: "cash", total_minor: "4000000" },
          { bucket: "invested", total_minor: "7000000" },
          { bucket: "liability", total_minor: "-1000000" },
        ],
        gaps: [],
      },
      {
        id: 2,
        as_of: "2026-11-01",
        origin: "computed",
        revised: false,
        include_entities: true,
        total_minor: "15000000",
        unallocated_minor: "0",
        buckets: [
          { bucket: "cash", total_minor: "5000000" },
          { bucket: "invested", total_minor: "10500000" },
          { bucket: "liability", total_minor: "-500000" },
        ],
        gaps: [],
      },
    ];

    const { container } = render(
      <I18nProvider initialLocale="en">
        <PrivacyMaskProvider maskAmounts maskMode="no_peek">
          <ContextMenuProvider>
            <PropertyEquityBar
              estimatedValueMinor="50000000"
              debtMinor="45000000"
              currency="USD"
              scale={2}
              maskAmounts
              testId="prop-eq"
            />
            <NetWorthBucketBar
              source={{ buckets: snapshots[1]!.buckets }}
              reportingCurrency="USD"
              reportingScale={2}
              maskAmounts
            />
            <NetWorthDeltaKpiStrip
              currentNetWorthMinor={15000000n}
              snapshots={snapshots}
              todayIso="2026-11-26"
              reportingCurrency="USD"
              reportingScale={2}
              maskAmounts
            />
            <NetWorthSnapshotCompare
              snapshots={snapshots}
              reportingCurrency="USD"
              reportingScale={2}
              maskAmounts
              open
            />
          </ContextMenuProvider>
        </PrivacyMaskProvider>
      </I18nProvider>,
    );

    // Zero raw numbers or ratios in DOM
    const text = container.textContent ?? "";
    expect(text).not.toContain("500,000");
    expect(text).not.toContain("450,000");
    expect(text).not.toContain("90.0%");
    expect(text).not.toContain("10.0%");
    expect(text).not.toContain("50.0%");
    expect(text).not.toContain("150,000");

    // PropertyEquityBar: neutral masked status, no High LTV badge, no proportional segs
    expect(screen.getByTestId("prop-eq")).toHaveAttribute("data-status", "masked");
    expect(screen.queryByTestId("prop-eq-badge")).not.toBeInTheDocument();
    expect(screen.queryByTestId("prop-eq-seg-equity")).not.toBeInTheDocument();

    // NetWorthBucketBar: collapsed neutral track, masked debt ratio
    expect(screen.getByTestId("nw-bucket-seg-masked")).toBeInTheDocument();
    expect(screen.queryByTestId("nw-bucket-seg-cash")).not.toBeInTheDocument();
    expect(screen.getByTestId("nw-bucket-debt-ratio")).toHaveTextContent("••••");

    // NetWorthDeltaKpiStrip: At Peak badge & fresh card border suppressed
    expect(screen.queryByTestId("nw-kpi-ath-badge")).not.toBeInTheDocument();
    expect(screen.getByTestId("nw-kpi-ath")).not.toHaveClass("kpi-card--fresh");

    // NetWorthSnapshotCompare: favorable/unfavorable tones & liability hint suppressed
    expect(screen.getByTestId("nw-compare-row-liability")).toHaveAttribute("data-tone", "masked");
    expect(screen.queryByTestId("nw-compare-hint-liability")).not.toBeInTheDocument();
    expect(screen.getByTestId("nw-compare-pct-net_worth")).toHaveTextContent("••••");
  });

  it("allows configuring Privacy mode behavior (Hover to Peek vs. No Peeking) in Settings and persists mask_amounts_mode", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      settings: { mask_amounts: true, mask_amounts_mode: "hover_peek" },
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "250000",
          converted_balance_minor: "250000",
        }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });
    expect(document.documentElement.dataset.maskAmountsMode).toBe("hover_peek");

    // Navigate to Settings -> Appearance and switch to No Peeking
    await user.click(screen.getByRole("button", { name: /^Settings/i }));
    const appearance = await screen.findByTestId("settings-panel-appearance");
    const hoverPeekBtn = within(appearance).getByTestId("settings-mask-amounts-mode-hover_peek");
    const noPeekBtn = within(appearance).getByTestId("settings-mask-amounts-mode-no_peek");

    expect(hoverPeekBtn).toHaveAttribute("aria-checked", "true");
    expect(noPeekBtn).toHaveAttribute("aria-checked", "false");

    await user.click(noPeekBtn);

    await waitFor(() => {
      expect(noPeekBtn).toHaveAttribute("aria-checked", "true");
      expect(document.documentElement.dataset.maskAmountsMode).toBe("no_peek");
      expect(
        backend.calls.some(
          (c) =>
            c.command === "save_device_settings" &&
            (c.args?.settings as { mask_amounts_mode?: string })?.mask_amounts_mode === "no_peek",
        ),
      ).toBe(true);
    });

    // Density preview under no_peek MUST NOT reveal on hover
    const previewChecking = within(appearance).getByTestId("density-preview-amount-checking");
    expect(previewChecking).toHaveTextContent("••••");
    fireEvent.mouseEnter(previewChecking);
    expect(previewChecking).toHaveTextContent("••••");
  });

  it("resets stale hover-peek state across maskMode/masked toggles, suppresses aria-label when masked, and inherits provider maskAmounts", () => {
    const renderCells = (maskAmounts: boolean, maskMode: "hover_peek" | "no_peek") => (
      <I18nProvider initialLocale="en">
        <PrivacyMaskProvider maskAmounts={maskAmounts} maskMode={maskMode}>
          <div>
            <MaskedValue
              value="$9,876.54"
              ariaLabel="Checking balance $9,876.54"
              testId="inherited-masked"
            />
            <InlineMoneyCell
              valueMinor="987654"
              currency="USD"
              scale={2}
              ariaLabel="Inline checking balance"
              maskAmounts={maskAmounts}
              onSave={vi.fn().mockResolvedValue(undefined)}
              testId="inline-peek-cell"
            />
          </div>
        </PrivacyMaskProvider>
      </I18nProvider>
    );

    const { rerender } = render(renderCells(true, "hover_peek"));
    const inherited = screen.getByTestId("inherited-masked");
    const inlineCell = screen.getByTestId("inline-peek-cell");

    // Inherits maskAmounts=true from PrivacyMaskProvider and strips unrevealed aria-label
    expect(inherited).toHaveTextContent("••••");
    expect(inherited).not.toHaveAttribute("aria-label");

    // Hover to peek both cells (without firing mouseLeave)
    fireEvent.mouseEnter(inherited);
    fireEvent.mouseEnter(inlineCell);
    expect(inherited).toHaveTextContent("$9,876.54");
    expect(inherited).toHaveAttribute("aria-label", "Checking balance $9,876.54");
    expect(inlineCell).toHaveTextContent("$9,876.54");

    // Switch to no_peek -> hides immediately and omits aria-label
    rerender(renderCells(true, "no_peek"));
    expect(screen.getByTestId("inherited-masked")).toHaveTextContent("••••");
    expect(screen.getByTestId("inherited-masked")).not.toHaveAttribute("aria-label");
    expect(screen.getByTestId("inline-peek-cell")).toHaveTextContent("••••");

    // Switch back to hover_peek -> MUST stay masked (no stale revealed=true leak!)
    rerender(renderCells(true, "hover_peek"));
    expect(screen.getByTestId("inherited-masked")).toHaveTextContent("••••");
    expect(screen.getByTestId("inline-peek-cell")).toHaveTextContent("••••");
  });

  it("masks SignupBonusPanel 'other' rewards and hides completion/pace leakage while masked", () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const account = makeQaRow({
      id: 7,
      name: "qa-verify-bonus-card",
      kind: "credit_card",
      bucket: "debt",
      currency: "USD",
      currency_scale: 2,
    });
    const bonus: SignupBonusViewDto = {
      id: 99,
      account_id: 7,
      account_name: "qa-verify-bonus-card",
      account_kind: "credit_card",
      account_currency: "USD",
      title: "qa-verify-welcome-offer",
      status: "active",
      started_on: "2026-10-01",
      deadline_on: "2026-12-31",
      effective_deadline_on: "2026-12-31",
      days_remaining: 35,
      reward_kind: "other",
      reward_text: "2 Free Night Certificates ($900 value)",
      version: 1,
      all_requirements_met: false,
      requirements: [
        {
          id: 501,
          bonus_id: 99,
          sort_order: 0,
          kind: "spend",
          label: "Initial spend",
          target_amount_minor: "400000",
          current_amount_minor: "400000",
          currency_code: "USD",
          current_count: 0,
          progress_bps: 10000,
          completed: true,
          satisfied: true,
        },
      ],
    };

    const { container } = render(
      <I18nProvider initialLocale="en">
        <PrivacyMaskProvider maskAmounts maskMode="no_peek">
          <ConfirmDialogProvider lockEpoch={1}>
            <ToastProvider>
              <SignupBonusPanel
                client={backend.client}
                account={account}
                bonuses={[bonus]}
                today="2026-11-26"
                maskAmounts
                lockEpoch={1}
                onDataUpdated={vi.fn().mockResolvedValue(undefined)}
                onLockedError={vi.fn()}
              />
            </ToastProvider>
          </ConfirmDialogProvider>
        </PrivacyMaskProvider>
      </I18nProvider>,
    );

    const text = container.textContent ?? "";
    expect(text).not.toContain("Free Night");
    expect(text).not.toContain("$900");
    expect(text).not.toContain("4,000");
    expect(screen.getByTestId("sub-progress-bar-99")).toHaveAttribute("data-tone", "masked");
    expect(screen.queryByTestId("sub-pace-99")).not.toBeInTheDocument();
  });

  it("never leaks InlineMoneyCell / InlineIntegerCell values when hovered/focused before toggling Privacy Mode ON", () => {
    const renderPair = (maskAmounts: boolean, maskMode: "hover_peek" | "no_peek") => (
      <I18nProvider initialLocale="en">
        <PrivacyMaskProvider maskAmounts={maskAmounts} maskMode={maskMode}>
          <div>
            <InlineMoneyCell
              valueMinor="456789"
              currency="USD"
              scale={2}
              ariaLabel="Balance"
              maskAmounts={maskAmounts}
              onSave={vi.fn().mockResolvedValue(undefined)}
              testId="prehover-money"
            />
            <InlineIntegerCell
              value="98765"
              ariaLabel="Points"
              maskAmounts={maskAmounts}
              onSave={vi.fn().mockResolvedValue(undefined)}
              testId="prehover-int"
            />
          </div>
        </PrivacyMaskProvider>
      </I18nProvider>
    );

    const { rerender } = render(renderPair(false, "hover_peek"));
    const moneyCell = screen.getByTestId("prehover-money");
    const intCell = screen.getByTestId("prehover-int");

    // Hover and focus while unmasked
    fireEvent.mouseEnter(moneyCell);
    fireEvent.focus(intCell);
    expect(moneyCell).toHaveTextContent("$4,567.89");
    expect(intCell).toHaveTextContent("98,765");

    // Toggle Privacy Mode ON (hover_peek) without firing mouseLeave/blur -> MUST mask immediately
    rerender(renderPair(true, "hover_peek"));
    expect(screen.getByTestId("prehover-money")).toHaveTextContent("••••");
    expect(screen.getByTestId("prehover-money").textContent).not.toContain("4,567.89");
    expect(screen.getByTestId("prehover-int")).toHaveTextContent("••••");
    expect(screen.getByTestId("prehover-int").textContent).not.toContain("98,765");

    // Toggle to no_peek -> stays strictly masked even on fresh hover/focus
    rerender(renderPair(true, "no_peek"));
    fireEvent.mouseEnter(screen.getByTestId("prehover-money"));
    fireEvent.focus(screen.getByTestId("prehover-int"));
    expect(screen.getByTestId("prehover-money")).toHaveTextContent("••••");
    expect(screen.getByTestId("prehover-int")).toHaveTextContent("••••");
  });

  it("omits inner tabindex on focusable={false} MaskedValue pills inside interactive buttons (WCAG 4.1.2)", () => {
    render(
      <I18nProvider initialLocale="en">
        <PrivacyMaskProvider maskAmounts maskMode="hover_peek">
          <NetWorthBucketBar
            source={{
              buckets: [
                { bucket: "cash", total_minor: "500000" },
                { bucket: "invested", total_minor: "800000" },
              ],
            }}
            reportingCurrency="USD"
            reportingScale={2}
            maskAmounts
            onNavigateToScreen={vi.fn()}
          />
          <TaxJurisdictionStrip
            payments={[
              {
                amount_minor: "200000",
                processor_fee_minor: "0",
                currency: "USD",
                jurisdiction: "federal",
                authority: "IRS",
                notes: null,
              },
            ]}
            reportingCurrency="USD"
            reportingScale={2}
            maskAmounts
            selectedJurisdiction={null}
            onSelectJurisdiction={vi.fn()}
          />
        </PrivacyMaskProvider>
      </I18nProvider>,
    );

    const cashBtn = screen.getByTestId("nw-bucket-pill-cash");
    expect(cashBtn.tagName).toBe("BUTTON");
    expect(cashBtn.querySelector("[tabindex]")).toBeNull();

    const taxAllBtn = screen.getByTestId("tax-jurisdiction-chip-all");
    expect(taxAllBtn.tagName).toBe("BUTTON");
    expect(taxAllBtn.querySelector("[tabindex]")).toBeNull();
  });

  it("excludes pre-populated DOM input values under strict no_peek mode in LoyaltyScreen until edited", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const prog = await backend.client.createLoyaltyProgram({
      name: "qa-verify-no-peek-miles",
      kind: "airline",
      unit: "miles",
      primary_owner_id: 1,
    });
    const updatedProg = await backend.client.saveLoyaltyBalance({
      program_id: prog.id,
      balance: "84500",
      as_of: "2026-11-28",
      expected_version: prog.version,
    });

    const renderLoyalty = (maskMode: "hover_peek" | "no_peek") => (
      <I18nProvider initialLocale="en">
        <PrivacyMaskProvider maskAmounts maskMode={maskMode}>
          <ConfirmDialogProvider lockEpoch={1}>
            <ToastProvider>
              <ContextMenuProvider>
                <LoyaltyScreen
                  client={backend.client}
                  programs={[updatedProg]}
                  activities={[]}
                  people={[]}
                  accounts={[]}
                  maskAmounts
                  today="2026-11-28"
                  lockEpoch={1}
                  onDataUpdated={vi.fn().mockResolvedValue(undefined)}
                  onLockedError={vi.fn()}
                />
              </ContextMenuProvider>
            </ToastProvider>
          </ConfirmDialogProvider>
        </PrivacyMaskProvider>
      </I18nProvider>
    );

    render(renderLoyalty("no_peek"));
    const input = document.getElementById(`loy-bal-in-${prog.id}`) as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(input.value).toBe("");
    expect(input.placeholder).toBe("••••");
    expect(input.outerHTML).not.toContain("84500");

    // Typing unlocks the field cleanly for user entry
    await user.type(input, "90000");
    expect(input.value).toBe("90000");
  });

  it("opens InlineMoneyCell and InlineIntegerCell with empty no_peek replacement draft, treats untouched Enter as no-op, and keeps amount-masked class during hover peek for print redaction", async () => {
    const user = userEvent.setup();
    const onSaveMoney = vi.fn().mockResolvedValue(undefined);
    const onSaveInt = vi.fn().mockResolvedValue(undefined);

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <PrivacyMaskProvider maskAmounts maskMode="no_peek">
          <div>
            <InlineMoneyCell
              valueMinor="456789"
              currency="USD"
              scale={2}
              ariaLabel="Checking balance"
              maskAmounts
              onSave={onSaveMoney}
              testId="nopeek-sheet-money"
            />
            <InlineIntegerCell
              value="98765"
              ariaLabel="Loyalty points"
              maskAmounts
              onSave={onSaveInt}
              testId="nopeek-sheet-int"
            />
          </div>
        </PrivacyMaskProvider>
      </I18nProvider>,
    );

    // Open inline money editor under no_peek -> empty value, dots placeholder, zero saved digits
    await user.click(screen.getByTestId("nopeek-sheet-money"));
    const moneyInput = screen.getByTestId("nopeek-sheet-money-input") as HTMLInputElement;
    expect(moneyInput.value).toBe("");
    expect(moneyInput.placeholder).toBe("••••");
    expect(moneyInput.outerHTML).not.toContain("4567.89");

    // Untouched Enter closes cleanly without calling onSave or wiping saved balance
    await user.keyboard("{Enter}");
    expect(onSaveMoney).not.toHaveBeenCalled();
    expect(screen.queryByTestId("nopeek-sheet-money-input")).not.toBeInTheDocument();

    // Open inline integer editor under no_peek -> empty value, dots placeholder, untouched Enter is no-op
    await user.click(screen.getByTestId("nopeek-sheet-int"));
    const intInput = screen.getByTestId("nopeek-sheet-int-input") as HTMLInputElement;
    expect(intInput.value).toBe("");
    expect(intInput.placeholder).toBe("••••");
    await user.keyboard("{Enter}");
    expect(onSaveInt).not.toHaveBeenCalled();

    // In hover_peek mode, hovering reveals screen text while retaining .amount-masked for @media print redaction
    rerender(
      <I18nProvider initialLocale="en">
        <PrivacyMaskProvider maskAmounts maskMode="hover_peek">
          <InlineMoneyCell
            valueMinor="456789"
            currency="USD"
            scale={2}
            ariaLabel="Checking balance"
            maskAmounts
            onSave={onSaveMoney}
            testId="nopeek-sheet-money"
          />
        </PrivacyMaskProvider>
      </I18nProvider>,
    );
    const trigger = screen.getByTestId("nopeek-sheet-money");
    fireEvent.mouseEnter(trigger);
    expect(trigger).toHaveTextContent("$4,567.89");
    expect(trigger).toHaveClass("amount-masked");
  });
});
