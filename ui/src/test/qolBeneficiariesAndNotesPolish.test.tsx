// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AccountNotesBox } from "@/components/AccountNotesBox";
import {
  BeneficiariesEditor,
  computeBeneficiaryTierTotals,
  type BeneficiaryDraftRow,
} from "@/components/BeneficiariesEditor";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { AccountRowDto, PersonDto } from "@/ipc/types";

const PEOPLE: PersonDto[] = [
  {
    id: 1,
    preferred_name: "Alice",
    legal_name: "Alice Example",
    kind: "adult",
    color: "#2563eb",
    archived: false,
  },
  {
    id: 2,
    preferred_name: "Bob",
    legal_name: "Bob Example",
    kind: "adult",
    color: "#16a34a",
    archived: false,
  },
];

function makeAccount(notes: string | null = "Initial saved note"): AccountRowDto {
  return {
    id: 42,
    kind: "checking",
    name: "QA Household Checking",
    currency: "USD",
    currency_scale: 2,
    bucket: "liquid",
    business: false,
    counts_toward_net_worth: true,
    balance_minor: "150000",
    last_checked: "2026-04-01",
    staleness: "fresh",
    notes,
    has_secret_note: false,
    version: 3,
    owner_ids: [1],
    owner_names: ["Alice"],
    is_joint: false,
  };
}

describe("computeBeneficiaryTierTotals", () => {
  it("computes empty, under, complete, and over states with exact integer basis points", () => {
    const empty = computeBeneficiaryTierTotals([]);
    expect(empty.primary).toEqual({
      tier: "primary",
      count: 0,
      allocatedBps: 0,
      remainingBps: 10000,
      excessBps: 0,
      status: "empty",
    });
    expect(empty.contingent.status).toBe("empty");

    const under = computeBeneficiaryTierTotals([
      { percent_bps: 3333, tier: "primary" },
      { percent: "33.34", tier: "primary" },
    ]);
    expect(under.primary).toEqual({
      tier: "primary",
      count: 2,
      allocatedBps: 6667,
      remainingBps: 3333,
      excessBps: 0,
      status: "under",
    });
    expect(under.contingent.status).toBe("empty");

    const complete = computeBeneficiaryTierTotals([
      { percent: "33.33" },
      { percent: "33.33" },
      { percent: "33.34" },
    ]);
    expect(complete.primary).toEqual({
      tier: "primary",
      count: 3,
      allocatedBps: 10000,
      remainingBps: 0,
      excessBps: 0,
      status: "complete",
    });

    const over = computeBeneficiaryTierTotals([
      { percent_bps: 6000, tier: "primary" },
      { percent_bps: 5525, tier: "primary" },
      { percent_bps: 10000, tier: "contingent" },
    ]);
    expect(over.primary).toEqual({
      tier: "primary",
      count: 2,
      allocatedBps: 11525,
      remainingBps: -1525,
      excessBps: 1525,
      status: "over",
    });
    expect(over.contingent).toEqual({
      tier: "contingent",
      count: 1,
      allocatedBps: 10000,
      remainingBps: 0,
      excessBps: 0,
      status: "complete",
    });
  });
});

describe("BeneficiariesEditor polish", () => {
  function Harness({
    initialDrafts,
    lockEpoch = 0,
    onResetDrafts,
  }: {
    initialDrafts: BeneficiaryDraftRow[];
    lockEpoch?: number;
    onResetDrafts?: () => void;
  }) {
    const [drafts, setDrafts] = useState<BeneficiaryDraftRow[]>(initialDrafts);
    return (
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <BeneficiariesEditor
            recordLabel="QA Roth IRA"
            savedBeneficiaries={[]}
            drafts={drafts}
            people={PEOPLE}
            lockEpoch={lockEpoch}
            onAdd={() => setDrafts((prev) => [...prev, { person_id: 1, percent: "" }])}
            onChangePerson={(idx, personId) =>
              setDrafts((prev) =>
                prev.map((row, i) => (i === idx ? { ...row, person_id: personId } : row)),
              )
            }
            onChangePercent={(idx, percent) =>
              setDrafts((prev) =>
                prev.map((row, i) => (i === idx ? { ...row, percent } : row)),
              )
            }
            onRemove={(idx) => setDrafts((prev) => prev.filter((_, i) => i !== idx))}
            onSave={() => {}}
            onResetDrafts={onResetDrafts}
          />
        </ToastProvider>
      </I18nProvider>
    );
  }

  it("renders allocation progress bar states and fills remaining share with 1 click", async () => {
    const user = userEvent.setup();
    render(
      <Harness
        initialDrafts={[
          { person_id: 1, percent: "60", tier: "primary" },
          { person_id: 2, percent: "", tier: "primary" },
        ]}
      />,
    );

    const progress = screen.getByTestId("beneficiary-tier-progress-primary");
    expect(progress).toHaveAttribute("role", "progressbar");
    expect(progress).toHaveAttribute("data-status", "under");
    expect(progress).toHaveTextContent("60% allocated (40% remaining)");

    const fillBtn = screen.getByTestId("beneficiary-fill-remaining-btn");
    expect(fillBtn).toHaveTextContent("Fill remaining (40%)");

    await user.click(fillBtn);

    const secondPercentInput = screen.getByLabelText("QA Roth IRA Share (%) 2");
    expect(secondPercentInput).toHaveValue("40");
    expect(progress).toHaveAttribute("data-status", "complete");
    expect(progress).toHaveTextContent("Complete (100%)");
    expect(screen.queryByTestId("beneficiary-fill-remaining-btn")).not.toBeInTheDocument();

    await user.clear(secondPercentInput);
    await user.type(secondPercentInput, "55.5");
    expect(progress).toHaveAttribute("data-status", "over");
    expect(progress).toHaveTextContent("115.5% allocated (exceeds 100% by 15.5%)");
  });

  it("renders separate progress bars for primary and contingent tiers and resets on lockEpoch", () => {
    const onResetDrafts = vi.fn();
    const { rerender } = render(
      <Harness
        initialDrafts={[
          { person_id: 1, percent: "100", tier: "primary" },
          { person_id: 2, percent: "50", tier: "contingent" },
        ]}
        lockEpoch={0}
        onResetDrafts={onResetDrafts}
      />,
    );

    expect(screen.getByTestId("beneficiary-tier-progress-primary")).toHaveTextContent(
      "Complete (100%)",
    );
    expect(screen.getByTestId("beneficiary-tier-progress-contingent")).toHaveTextContent(
      "50% allocated (50% remaining)",
    );

    rerender(
      <Harness
        initialDrafts={[
          { person_id: 1, percent: "100", tier: "primary" },
          { person_id: 2, percent: "50", tier: "contingent" },
        ]}
        lockEpoch={1}
        onResetDrafts={onResetDrafts}
      />,
    );
    expect(onResetDrafts).toHaveBeenCalledTimes(1);
  });
});

describe("AccountNotesBox polish", () => {
  it("shows dirty pill + char count, saves via Ctrl+Enter with privacy-safe toast, reverts on Escape, and resets on lockEpoch", async () => {
    const user = userEvent.setup();
    const savedAccount = makeAccount("Initial saved note");
    const secretNoteText = "QA-SECRET-TOKEN-987654";

    const updateAccountNotes = vi.fn(async (_id: number, notes: string | null, version: number) => ({
      ...savedAccount,
      notes,
      version: version + 1,
    }));
    const client = {
      updateAccountNotes,
    } as unknown as CaiShenClient;

    const onDataUpdated = vi.fn(async () => {});
    const onLockedError = vi.fn();

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <AccountNotesBox
            client={client}
            account={savedAccount}
            lockEpoch={0}
            onDataUpdated={onDataUpdated}
            onLockedError={onLockedError}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const textarea = screen.getByTestId("account-notes-input-42");
    expect(screen.queryByTestId("notes-dirty-pill")).not.toBeInTheDocument();
    expect(screen.queryByTestId("notes-char-count")).not.toBeInTheDocument();

    // Edit draft -> dirty pill + live char count appear
    await user.clear(textarea);
    await user.type(textarea, "Temporary draft");
    expect(screen.getByTestId("notes-dirty-pill")).toHaveTextContent("Unsaved changes");
    expect(screen.getByTestId("notes-char-count")).toHaveTextContent("15 chars");

    // Escape discards unsaved edits cleanly
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(textarea).toHaveValue("Initial saved note");
    expect(screen.queryByTestId("notes-dirty-pill")).not.toBeInTheDocument();

    // Edit draft again and lock -> synchronous lockEpoch reset discards draft
    await user.clear(textarea);
    await user.type(textarea, "Draft before lock");
    expect(screen.getByTestId("notes-dirty-pill")).toBeInTheDocument();

    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <AccountNotesBox
            client={client}
            account={savedAccount}
            lockEpoch={1}
            onDataUpdated={onDataUpdated}
            onLockedError={onLockedError}
          />
        </ToastProvider>
      </I18nProvider>,
    );
    expect(textarea).toHaveValue("Initial saved note");
    expect(screen.queryByTestId("notes-dirty-pill")).not.toBeInTheDocument();

    // Edit draft with sensitive text and save via Ctrl+Enter -> toast appears WITHOUT note body
    await user.clear(textarea);
    await user.type(textarea, secretNoteText);
    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });

    await waitFor(() => {
      expect(updateAccountNotes).toHaveBeenCalledWith(42, secretNoteText, 3);
    });
    const toastCard = await screen.findByTestId("toast-card");
    expect(toastCard).toHaveTextContent("Saved notes for QA Household Checking.");
    expect(toastCard).not.toHaveTextContent(secretNoteText);
  });
});
