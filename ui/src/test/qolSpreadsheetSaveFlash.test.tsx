// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/I18nProvider";
import {
  InlineIntegerCell,
  InlineMoneyCell,
  InlineNotesCell,
  QuickConfirmCell,
} from "@/components/spreadsheet/SpreadsheetPrimitives";

describe("Spreadsheet inline save micro-flash confirmation", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("flashes InlineMoneyCell on successful save and clears after timeout", async () => {
    vi.useFakeTimers();
    const onSave = vi.fn(async () => true);

    render(
      <I18nProvider>
        <InlineMoneyCell
          valueMinor="10000"
          currency="USD"
          scale={2}
          ariaLabel="Checking balance"
          testId="qa-money-cell"
          onSave={onSave}
        />
      </I18nProvider>,
    );

    const trigger = screen.getByTestId("qa-money-cell");
    const container = trigger.closest(".spreadsheet-cell--inline") as HTMLElement;
    expect(container).toBeTruthy();
    expect(container.getAttribute("data-cell-saved")).toBeNull();
    expect(container.classList.contains("spreadsheet-cell--saved")).toBe(false);

    fireEvent.click(trigger);
    const input = screen.getByTestId("qa-money-cell-input");
    fireEvent.change(input, { target: { value: "250.00" } });

    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
      await Promise.resolve();
    });

    expect(onSave).toHaveBeenCalledWith("25000");
    expect(container.getAttribute("data-cell-saved")).toBe("true");
    expect(container.classList.contains("spreadsheet-cell--saved")).toBe(true);
    const mark = container.querySelector(".spreadsheet-saved-mark");
    expect(mark).toBeTruthy();
    expect(mark?.getAttribute("aria-hidden")).toBe("true");

    act(() => {
      vi.advanceTimersByTime(900);
    });

    expect(container.getAttribute("data-cell-saved")).toBeNull();
    expect(container.classList.contains("spreadsheet-cell--saved")).toBe(false);
    expect(container.querySelector(".spreadsheet-saved-mark")).toBeNull();
  });

  it("flashes InlineNotesCell on successful save and clears after timeout", async () => {
    vi.useFakeTimers();
    const onSave = vi.fn(async () => undefined);

    render(
      <I18nProvider>
        <InlineNotesCell
          value="Initial note"
          ariaLabel="Account note"
          testId="qa-notes-cell"
          onSave={onSave}
        />
      </I18nProvider>,
    );

    const trigger = screen.getByTestId("qa-notes-cell");
    const container = trigger.closest(".spreadsheet-cell--inline") as HTMLElement;

    fireEvent.click(trigger);
    const input = screen.getByTestId("qa-notes-cell-input");
    fireEvent.change(input, { target: { value: "Updated note" } });

    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
      await Promise.resolve();
    });

    expect(onSave).toHaveBeenCalledWith("Updated note");
    expect(container.getAttribute("data-cell-saved")).toBe("true");
    expect(container.classList.contains("spreadsheet-cell--saved")).toBe(true);
    const mark = container.querySelector(".spreadsheet-saved-mark");
    expect(mark).toBeTruthy();
    expect(mark?.getAttribute("aria-hidden")).toBe("true");

    act(() => {
      vi.advanceTimersByTime(900);
    });

    expect(container.getAttribute("data-cell-saved")).toBeNull();
    expect(container.classList.contains("spreadsheet-cell--saved")).toBe(false);
  });

  it("flashes InlineIntegerCell on successful save and clears after timeout", async () => {
    vi.useFakeTimers();
    const onSave = vi.fn(async () => true);

    render(
      <I18nProvider>
        <InlineIntegerCell
          value="12000"
          ariaLabel="Loyalty points"
          testId="qa-int-cell"
          onSave={onSave}
        />
      </I18nProvider>,
    );

    const trigger = screen.getByTestId("qa-int-cell");
    const container = trigger.closest(".spreadsheet-cell--inline") as HTMLElement;

    fireEvent.click(trigger);
    const input = screen.getByTestId("qa-int-cell-input");
    fireEvent.change(input, { target: { value: "15500" } });

    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
      await Promise.resolve();
    });

    expect(onSave).toHaveBeenCalledWith("15500");
    expect(container.getAttribute("data-cell-saved")).toBe("true");
    expect(container.classList.contains("spreadsheet-cell--saved")).toBe(true);

    act(() => {
      vi.advanceTimersByTime(900);
    });

    expect(container.getAttribute("data-cell-saved")).toBeNull();
    expect(container.classList.contains("spreadsheet-cell--saved")).toBe(false);
  });

  it("flashes QuickConfirmCell on confirm and clears after timeout", async () => {
    vi.useFakeTimers();
    const onConfirm = vi.fn(async () => true);

    render(
      <I18nProvider>
        <QuickConfirmCell
          lastChecked="2026-01-15"
          staleness="stale"
          itemLabel="Checking Alpha"
          testId="qa-confirm-cell"
          onConfirm={onConfirm}
        />
      </I18nProvider>,
    );

    const btn = screen.getByTestId("qa-confirm-cell");
    const container = btn.closest(".spreadsheet-confirm-cell") as HTMLElement;
    expect(container.getAttribute("data-cell-saved")).toBeNull();

    await act(async () => {
      fireEvent.click(btn);
      await Promise.resolve();
    });

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(container.getAttribute("data-cell-saved")).toBe("true");
    expect(container.classList.contains("spreadsheet-cell--saved")).toBe(true);
    const mark = container.querySelector(".spreadsheet-saved-mark");
    expect(mark).toBeTruthy();
    expect(mark?.getAttribute("aria-hidden")).toBe("true");

    act(() => {
      vi.advanceTimersByTime(900);
    });

    expect(container.getAttribute("data-cell-saved")).toBeNull();
    expect(container.classList.contains("spreadsheet-cell--saved")).toBe(false);
  });

  it("does NOT flash when onSave or onConfirm returns false or throws", async () => {
    vi.useFakeTimers();
    const moneyFalse = vi.fn(async () => false);
    const notesThrow = vi.fn(async () => {
      throw new Error("save failed");
    });
    const confirmFalse = vi.fn(async () => false);
    const confirmThrow = vi.fn(async () => {
      throw new Error("confirm failed");
    });

    render(
      <I18nProvider>
        <InlineMoneyCell
          valueMinor="10000"
          currency="USD"
          scale={2}
          ariaLabel="Money false"
          testId="qa-money-false"
          onSave={moneyFalse}
        />
        <InlineNotesCell
          value="Old"
          ariaLabel="Notes throw"
          testId="qa-notes-throw"
          onSave={notesThrow}
        />
        <QuickConfirmCell
          lastChecked="2026-01-10"
          staleness="aging"
          itemLabel="Confirm false"
          testId="qa-confirm-false"
          onConfirm={confirmFalse}
        />
        <QuickConfirmCell
          lastChecked="2026-01-10"
          staleness="stale"
          itemLabel="Confirm throw"
          testId="qa-confirm-throw"
          onConfirm={confirmThrow}
        />
      </I18nProvider>,
    );

    // InlineMoneyCell returning false
    const moneyTrigger = screen.getByTestId("qa-money-false");
    const moneyContainer = moneyTrigger.closest(".spreadsheet-cell--inline") as HTMLElement;
    fireEvent.click(moneyTrigger);
    const moneyInput = screen.getByTestId("qa-money-false-input");
    fireEvent.change(moneyInput, { target: { value: "300.00" } });
    await act(async () => {
      fireEvent.keyDown(moneyInput, { key: "Enter" });
      await Promise.resolve();
    });
    expect(moneyFalse).toHaveBeenCalledWith("30000");
    expect(moneyContainer.getAttribute("data-cell-saved")).toBeNull();
    expect(moneyContainer.classList.contains("spreadsheet-cell--saved")).toBe(false);
    expect(moneyContainer.querySelector(".spreadsheet-saved-mark")).toBeNull();

    // InlineNotesCell throwing
    const notesTrigger = screen.getByTestId("qa-notes-throw");
    const notesContainer = notesTrigger.closest(".spreadsheet-cell--inline") as HTMLElement;
    fireEvent.click(notesTrigger);
    const notesInput = screen.getByTestId("qa-notes-throw-input");
    fireEvent.change(notesInput, { target: { value: "New" } });
    await act(async () => {
      fireEvent.keyDown(notesInput, { key: "Enter" });
      await Promise.resolve();
    });
    expect(notesThrow).toHaveBeenCalledWith("New");
    expect(notesContainer.getAttribute("data-cell-saved")).toBeNull();
    expect(notesContainer.classList.contains("spreadsheet-cell--saved")).toBe(false);
    expect(notesContainer.querySelector(".spreadsheet-saved-mark")).toBeNull();

    // QuickConfirmCell returning false
    const confirmFalseBtn = screen.getByTestId("qa-confirm-false");
    const confirmFalseContainer = confirmFalseBtn.closest(
      ".spreadsheet-confirm-cell",
    ) as HTMLElement;
    await act(async () => {
      fireEvent.click(confirmFalseBtn);
      await Promise.resolve();
    });
    expect(confirmFalse).toHaveBeenCalledTimes(1);
    expect(confirmFalseContainer.getAttribute("data-cell-saved")).toBeNull();
    expect(confirmFalseContainer.classList.contains("spreadsheet-cell--saved")).toBe(false);

    // QuickConfirmCell throwing
    const confirmThrowBtn = screen.getByTestId("qa-confirm-throw");
    const confirmThrowContainer = confirmThrowBtn.closest(
      ".spreadsheet-confirm-cell",
    ) as HTMLElement;
    await act(async () => {
      fireEvent.click(confirmThrowBtn);
      await Promise.resolve();
    });
    expect(confirmThrow).toHaveBeenCalledTimes(1);
    expect(confirmThrowContainer.getAttribute("data-cell-saved")).toBeNull();
    expect(confirmThrowContainer.classList.contains("spreadsheet-cell--saved")).toBe(false);
  });

  it("clears pending timers cleanly on unmount mid-flash with zero warnings", async () => {
    vi.useFakeTimers();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const setTimeoutSpy = vi.spyOn(window, "setTimeout");
    const clearTimeoutSpy = vi.spyOn(window, "clearTimeout");
    const onSave = vi.fn(async () => true);

    const { unmount } = render(
      <I18nProvider>
        <InlineMoneyCell
          valueMinor="5000"
          currency="USD"
          scale={2}
          ariaLabel="Unmount balance"
          testId="qa-unmount-cell"
          onSave={onSave}
        />
      </I18nProvider>,
    );

    const trigger = screen.getByTestId("qa-unmount-cell");
    fireEvent.click(trigger);
    const input = screen.getByTestId("qa-unmount-cell-input");
    fireEvent.change(input, { target: { value: "75.00" } });

    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
      await Promise.resolve();
    });

    const flashCallIdx = setTimeoutSpy.mock.calls.findIndex(([, delay]) => delay === 900);
    expect(flashCallIdx).toBeGreaterThanOrEqual(0);
    const flashTimerId = setTimeoutSpy.mock.results[flashCallIdx]?.value;
    const timersBeforeUnmount = vi.getTimerCount();

    unmount();

    expect(clearTimeoutSpy).toHaveBeenCalledWith(flashTimerId);
    expect(vi.getTimerCount()).toBe(timersBeforeUnmount - 1);

    act(() => {
      vi.advanceTimersByTime(2000);
    });

    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("shows a notes save failure inline, wires aria-invalid and aria-describedby, and clears it on edit", async () => {
    const onSave = vi.fn(async () => {
      throw new Error("save failed");
    });

    render(
      <I18nProvider>
        <InlineNotesCell
          value="Old note"
          ariaLabel="Account note"
          testId="qa-notes-error"
          onSave={onSave}
        />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId("qa-notes-error"));
    const input = screen.getByTestId("qa-notes-error-input");
    fireEvent.change(input, { target: { value: "New note" } });

    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
      await Promise.resolve();
    });

    expect(onSave).toHaveBeenCalledWith("New note");
    const alert = screen.getByRole("alert");
    expect(alert).toHaveClass("spreadsheet-cell-error-msg");
    expect(alert).toHaveTextContent("An unexpected internal error occurred.");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input.getAttribute("aria-describedby")).toBe(alert.id);
    expect(alert.id.length).toBeGreaterThan(0);

    fireEvent.change(input, { target: { value: "Corrected note" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(input).not.toHaveAttribute("aria-describedby");
  });

  it("uses the whole-number message for invalid points and odometer values", async () => {
    const onSave = vi.fn(async () => true);
    const wholeNumber = "Enter a valid whole number.";
    const moneyMessage = "Invalid money value. Kept in cell without writing.";

    render(
      <I18nProvider>
        <InlineIntegerCell
          value="1200"
          ariaLabel="Loyalty points"
          testId="qa-points-invalid"
          onSave={onSave}
        />
        <InlineIntegerCell
          value="40000"
          mode="nonneg-int"
          ariaLabel="Odometer miles"
          testId="qa-odo-invalid"
          onSave={onSave}
        />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId("qa-points-invalid"));
    const pointsInput = screen.getByTestId("qa-points-invalid-input");
    fireEvent.change(pointsInput, { target: { value: "12.5" } });
    await act(async () => {
      fireEvent.keyDown(pointsInput, { key: "Enter" });
    });

    const pointsAlert = screen.getByRole("alert");
    expect(pointsAlert).toHaveTextContent(wholeNumber);
    expect(pointsAlert).not.toHaveTextContent(moneyMessage);
    expect(pointsInput).toHaveAttribute("aria-invalid", "true");
    expect(pointsInput.getAttribute("aria-describedby")).toBe(pointsAlert.id);
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.change(pointsInput, { target: { value: "1300" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(pointsInput).not.toHaveAttribute("aria-invalid");

    fireEvent.click(screen.getByTestId("qa-odo-invalid"));
    const odoInput = screen.getByTestId("qa-odo-invalid-input");
    fireEvent.change(odoInput, { target: { value: "-5" } });
    await act(async () => {
      fireEvent.keyDown(odoInput, { key: "Enter" });
    });

    const odoAlert = screen.getByRole("alert");
    expect(odoAlert).toHaveTextContent(wholeNumber);
    expect(odoAlert).not.toHaveTextContent(moneyMessage);
    expect(odoInput).toHaveAttribute("aria-invalid", "true");
    expect(odoInput.getAttribute("aria-describedby")).toBe(odoAlert.id);
    expect(onSave).not.toHaveBeenCalled();
  });
});
