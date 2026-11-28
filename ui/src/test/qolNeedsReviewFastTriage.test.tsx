// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { NeedsReviewScreen } from "@/components/NeedsReviewScreen";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { AccountRowDto, NeedsReviewDto, ViewMode } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function makeReviewData(rows: AccountRowDto[], today = "2026-11-28"): NeedsReviewDto {
  return {
    today,
    rows,
    footer: {
      visible_total_minor: "600000",
      household_total_minor: "600000",
      visible_excluded_count: 0,
      household_excluded_count: 0,
      credit_limit_total_minor: "0",
      pending_total_minor: "0",
      annual_fee_total_minor: "0",
    },
    snapshot: null,
  };
}

function makeThreeStaleRows(): AccountRowDto[] {
  return [
    makeQaRow({
      id: 301,
      name: "qa-verify-triage-alpha",
      kind: "checking",
      staleness: "stale",
      balance_minor: "100000",
      converted_balance_minor: "100000",
      last_checked: "2026-08-01",
      version: 1,
    }),
    makeQaRow({
      id: 302,
      name: "qa-verify-triage-beta",
      kind: "savings",
      staleness: "stale",
      balance_minor: "200000",
      converted_balance_minor: "200000",
      last_checked: "2026-08-02",
      version: 2,
    }),
    makeQaRow({
      id: 303,
      name: "qa-verify-triage-gamma",
      kind: "brokerage",
      staleness: "stale",
      balance_minor: "300000",
      converted_balance_minor: "300000",
      last_checked: "2026-08-03",
      version: 3,
    }),
  ];
}

function renderStatefulTriage(opts?: {
  viewMode?: ViewMode;
  rows?: AccountRowDto[];
  enterAdvancesRow?: boolean;
}) {
  const initialRows = opts?.rows ?? makeThreeStaleRows();
  const backend = createMockBackend({
    unlocked: true,
    today: "2026-11-28",
    accounts: initialRows,
  });

  function Harness({ lockEpoch }: { lockEpoch: number }) {
    const [reviewData, setReviewData] = useState<NeedsReviewDto>(() =>
      makeReviewData(initialRows),
    );
    const refreshFromBackend = async () => {
      const next = await backend.client.needsReview();
      setReviewData(next);
    };

    return (
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <NeedsReviewScreen
              client={backend.client}
              data={reviewData}
              reportingCurrency="USD"
              reportingScale={2}
              viewMode={opts?.viewMode ?? "spreadsheet"}
              enterAdvancesRow={opts?.enterAdvancesRow ?? true}
              lockEpoch={lockEpoch}
              onDataUpdated={refreshFromBackend}
              onLockedError={vi.fn()}
              onSelectRow={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>
    );
  }

  const utils = render(<Harness lockEpoch={0} />);
  return {
    ...utils,
    backend,
    bumpLockEpoch: (nextEpoch: number) => utils.rerender(<Harness lockEpoch={nextEpoch} />),
  };
}

describe("Iteration 130: NeedsReviewScreen keyboard fast-triage flow", () => {
  it("moves focus smoothly with ArrowDown and ArrowUp in Spreadsheet mode", () => {
    renderStatefulTriage({ viewMode: "spreadsheet" });

    expect(screen.getByTestId("review-kbd-hint")).toBeInTheDocument();

    const input1 = screen.getByTestId("review-sheet-input-301") as HTMLInputElement;
    const input2 = screen.getByTestId("review-sheet-input-302") as HTMLInputElement;
    const input3 = screen.getByTestId("review-sheet-input-303") as HTMLInputElement;

    input1.focus();
    expect(document.activeElement).toBe(input1);

    fireEvent.keyDown(input1, { key: "ArrowDown" });
    expect(document.activeElement).toBe(input2);

    fireEvent.keyDown(input2, { key: "ArrowDown" });
    expect(document.activeElement).toBe(input3);

    fireEvent.keyDown(input3, { key: "ArrowUp" });
    expect(document.activeElement).toBe(input2);

    fireEvent.keyDown(input2, { key: "ArrowUp" });
    expect(document.activeElement).toBe(input1);
  });

  it("moves focus smoothly with ArrowDown and ArrowUp in Boxes mode", () => {
    renderStatefulTriage({ viewMode: "boxes" });

    expect(screen.getByTestId("review-kbd-hint")).toBeInTheDocument();

    const input1 = screen.getByTestId("review-card-input-301") as HTMLInputElement;
    const input2 = screen.getByTestId("review-card-input-302") as HTMLInputElement;
    const input3 = screen.getByTestId("review-card-input-303") as HTMLInputElement;

    input1.focus();
    expect(document.activeElement).toBe(input1);

    fireEvent.keyDown(input1, { key: "ArrowDown" });
    expect(document.activeElement).toBe(input2);

    fireEvent.keyDown(input2, { key: "ArrowDown" });
    expect(document.activeElement).toBe(input3);

    fireEvent.keyDown(input3, { key: "ArrowUp" });
    expect(document.activeElement).toBe(input2);
  });

  it("saves row 1 on Enter and automatically shifts focus to row 2 in Spreadsheet mode", async () => {
    const user = userEvent.setup();
    renderStatefulTriage({ viewMode: "spreadsheet" });

    const input1 = screen.getByTestId("review-sheet-input-301") as HTMLInputElement;
    await user.clear(input1);
    await user.type(input1, "1250.00");
    await user.keyboard("{Enter}");

    await waitFor(() => {
      expect(screen.queryByTestId("review-row-301")).not.toBeInTheDocument();
      expect(document.activeElement).toBe(screen.getByTestId("review-sheet-input-302"));
    });
  });

  it("saves row 1 on Enter and automatically shifts focus to row 2 in Boxes mode", async () => {
    const user = userEvent.setup();
    renderStatefulTriage({ viewMode: "boxes" });

    const input1 = screen.getByTestId("review-card-input-301") as HTMLInputElement;
    await user.clear(input1);
    await user.type(input1, "1250.00");
    await user.keyboard("{Enter}");

    await waitFor(() => {
      expect(screen.queryByTestId("review-row-301")).not.toBeInTheDocument();
      expect(document.activeElement).toBe(screen.getByTestId("review-card-input-302"));
    });
  });

  it("invokes confirm_unchanged on Shift+Enter and automatically advances focus until queue is empty", async () => {
    const { backend } = renderStatefulTriage({
      viewMode: "spreadsheet",
      rows: makeThreeStaleRows().slice(0, 2),
    });

    const input1 = screen.getByTestId("review-sheet-input-301") as HTMLInputElement;
    input1.focus();
    fireEvent.keyDown(input1, { key: "Enter", shiftKey: true });

    await waitFor(() => {
      expect(screen.queryByTestId("review-row-301")).not.toBeInTheDocument();
      expect(document.activeElement).toBe(screen.getByTestId("review-sheet-input-302"));
    });

    const confirmCall = backend.calls.find(
      (c) =>
        c.command === "save_balance" &&
        (c.args?.req as { account_id?: number; edit?: { kind?: string } })?.account_id === 301 &&
        (c.args?.req as { edit?: { kind?: string } })?.edit?.kind === "confirm_unchanged",
    );
    expect(confirmCall).toBeDefined();

    // Confirm remaining row via Shift+Enter -> queue empties and hint hides
    const input2 = screen.getByTestId("review-sheet-input-302") as HTMLInputElement;
    fireEvent.keyDown(input2, { key: "Enter", shiftKey: true });

    await waitFor(() => {
      expect(screen.queryByTestId("review-row-302")).not.toBeInTheDocument();
      expect(screen.queryByTestId("review-kbd-hint")).not.toBeInTheDocument();
    });
  });

  it("clears pending focus advancement cleanly when lockEpoch increments mid-flight", async () => {
    const initialRows = makeThreeStaleRows().slice(0, 2);
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: initialRows,
    });

    let resolveSave!: () => void;
    const deferredSave = new Promise<void>((resolve) => {
      resolveSave = resolve;
    });
    const originalSave = backend.client.saveBalance.bind(backend.client);
    const saveSpy = vi.spyOn(backend.client, "saveBalance").mockImplementation(async (req) => {
      const actual = await originalSave(req);
      await deferredSave;
      return actual;
    });

    function Harness({ lockEpoch }: { lockEpoch: number }) {
      const [reviewData, setReviewData] = useState<NeedsReviewDto>(() =>
        makeReviewData(initialRows),
      );
      const refreshFromBackend = async () => {
        const next = await backend.client.needsReview();
        setReviewData(next);
      };

      return (
        <I18nProvider initialLocale="en">
          <ToastProvider>
            <ContextMenuProvider>
              <NeedsReviewScreen
                client={backend.client}
                data={reviewData}
                reportingCurrency="USD"
                reportingScale={2}
                viewMode="spreadsheet"
                lockEpoch={lockEpoch}
                onDataUpdated={refreshFromBackend}
                onLockedError={vi.fn()}
                onSelectRow={vi.fn()}
              />
            </ContextMenuProvider>
          </ToastProvider>
        </I18nProvider>
      );
    }

    const utils = render(<Harness lockEpoch={0} />);
    const input1 = screen.getByTestId("review-sheet-input-301") as HTMLInputElement;
    input1.focus();
    fireEvent.keyDown(input1, { key: "Enter", shiftKey: true });

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledTimes(1);
    });

    // Blur focus away and increment lockEpoch while the save is still in flight
    input1.blur();
    utils.rerender(<Harness lockEpoch={1} />);

    // Now resolve the in-flight save
    resolveSave();

    await new Promise((r) => setTimeout(r, 30));

    // Focus must NOT have jumped to row 2 after lockEpoch incremented
    expect(document.activeElement).not.toBe(screen.queryByTestId("review-sheet-input-302"));
  });
});
