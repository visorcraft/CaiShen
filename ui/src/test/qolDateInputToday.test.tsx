// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { I18nProvider } from "@/i18n/I18nProvider";
import { DateInputWithToday, isValidIsoCivilDate } from "@/components/DateInputWithToday";
import { createMockBackend, makeQaRow } from "./mockTransport";

function Harness({
  initialValue = "",
  today = "2031-07-04",
  disabled = false,
}: {
  initialValue?: string;
  today?: string;
  disabled?: boolean;
}) {
  const [val, setVal] = useState(initialValue);
  return (
    <I18nProvider>
      <label htmlFor="harness-date">Civil date</label>
      <DateInputWithToday
        id="harness-date"
        value={val}
        onChange={setVal}
        today={today}
        disabled={disabled}
        required
        inputTestId="harness-date-input"
        todayTestId="harness-date-today"
      />
    </I18nProvider>
  );
}

describe("DateInputWithToday", () => {
  it("validates strict YYYY-MM-DD civil dates", () => {
    expect(isValidIsoCivilDate("2026-11-26")).toBe(true);
    expect(isValidIsoCivilDate("2024-02-29")).toBe(true);
    expect(isValidIsoCivilDate("2026-02-29")).toBe(false);
    expect(isValidIsoCivilDate("2026-13-01")).toBe(false);
    expect(isValidIsoCivilDate("2026-00-10")).toBe(false);
    expect(isValidIsoCivilDate("2026-11-26T00:00:00Z")).toBe(false);
    expect(isValidIsoCivilDate("")).toBe(false);
  });

  it("fills the exact civil today prop, disables when matching, and re-enables on edit", async () => {
    const user = userEvent.setup();
    render(<Harness initialValue="2026-01-15" today="2031-07-04" />);

    const input = screen.getByLabelText("Civil date") as HTMLInputElement;
    const todayBtn = screen.getByTestId("harness-date-today");

    expect(input.value).toBe("2026-01-15");
    expect(input).toBeRequired();
    expect(input).toHaveAttribute("placeholder", "YYYY-MM-DD");
    expect(todayBtn).toBeEnabled();
    expect(todayBtn).toHaveAttribute("title", "Set to today (Jul 4, 2031)");

    // Clicking Today fills the exact civil prop (never local new Date()) and disables the button
    await user.click(todayBtn);
    expect(input.value).toBe("2031-07-04");
    expect(todayBtn).toBeDisabled();

    // Editing to another date re-enables the Today button
    await user.clear(input);
    await user.type(input, "2031-07-01");
    expect(todayBtn).toBeEnabled();
  });

  it("disables Today chip when disabled prop is true or today prop is invalid", () => {
    const { rerender } = render(<Harness initialValue="2026-01-01" today="2031-07-04" disabled />);
    expect(screen.getByTestId("harness-date-today")).toBeDisabled();

    rerender(<Harness initialValue="2026-01-01" today="2026-02-30" />);
    expect(screen.getByTestId("harness-date-today")).toBeDisabled();

    rerender(<Harness initialValue="2026-01-01" today="" />);
    expect(screen.getByTestId("harness-date-today")).toBeDisabled();
  });

  it("works inside TaxScreen payment form without breaking existing label queries", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "500000",
          converted_balance_minor: "500000",
          last_checked: "2026-11-26",
          staleness: "fresh",
        }),
      ],
    });

    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Tax payments/i }));
    await screen.findByTestId("tax-screen");

    // Create a tax year so the Payments tab renders
    const createForm = screen.getByTestId("tax-create-year-form");
    await user.click(within(createForm).getByRole("button", { name: "Create tax year" }));
    await screen.findByTestId("tax-inst-row-1");

    await user.click(screen.getByRole("tab", { name: /Payments/i }));
    const payForm = await screen.findByTestId("tax-pay-form");
    const paidOnInput = within(payForm).getByLabelText("Paid on (YYYY-MM-DD)") as HTMLInputElement;
    const todayBtn = within(payForm).getByTestId("tax-pay-date-today");

    expect(paidOnInput.value).toBe("2026-11-26");
    expect(todayBtn).toBeDisabled();

    await user.clear(paidOnInput);
    await user.type(paidOnInput, "2026-04-15");
    expect(todayBtn).toBeEnabled();

    await user.click(todayBtn);
    expect(paidOnInput.value).toBe("2026-11-26");
    expect(todayBtn).toBeDisabled();
  });

  it("works inside ContributionsScreen entry form without breaking existing label queries", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 2,
          name: "qa-verify-roth",
          kind: "retirement",
          subtype: "roth_ira",
          bucket: "retirement",
          balance_minor: "1000000",
          converted_balance_minor: "1000000",
          last_checked: "2026-11-26",
          staleness: "fresh",
        }),
      ],
    });

    render(<App client={backend.client} />);

    await user.click(await screen.findByRole("button", { name: /^Contributions/i }));
    await screen.findByTestId("contributions-screen");

    await user.click(screen.getByRole("tab", { name: /Entries/i }));
    const entryForm = await screen.findByTestId("ctr-entry-form");
    const dateInput = within(entryForm).getByLabelText("Contribution date (YYYY-MM-DD)") as HTMLInputElement;
    const todayBtn = within(entryForm).getByTestId("ctr-ent-date-today");

    expect(dateInput.value).toBe("2026-11-26");
    expect(todayBtn).toBeDisabled();

    await user.clear(dateInput);
    await user.type(dateInput, "2026-03-10");
    expect(todayBtn).toBeEnabled();

    await user.click(todayBtn);
    expect(dateInput.value).toBe("2026-11-26");
    expect(todayBtn).toBeDisabled();
  });
});
