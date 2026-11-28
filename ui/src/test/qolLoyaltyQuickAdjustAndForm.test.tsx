// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ToastProvider } from "@/components/ToastProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import {
  LOYALTY_POINTS_I64_MAX,
  LoyaltyScreen,
  computeAdjustedPointsBalance,
} from "@/components/LoyaltyScreen";
import type { CaiShenClient } from "@/ipc/client";
import type { LoyaltyProgramDto, PersonDto } from "@/ipc/types";

const PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "qa-verify-adult-1",
    preferred_name: "qa-verify-adult-1",
    kind: "adult",
    color: "#2b6cb0",
    archived: false,
  },
];

function makeProgram(
  overrides: Partial<LoyaltyProgramDto> & { id: number; name: string },
): LoyaltyProgramDto {
  return {
    kind: "card_program",
    unit: "points",
    balance: "50000",
    balance_as_of: "2026-11-26",
    last_checked: "2026-11-26",
    staleness: "fresh",
    expiration_policy: null,
    next_expiration_on: null,
    next_expiration_amount: null,
    login_id: null,
    login_username: null,
    login_url: null,
    notes: null,
    version: 3,
    owner_ids: [1],
    owners: [
      {
        person_id: 1,
        preferred_name: "qa-verify-adult-1",
        color: "#2b6cb0",
        position: 0,
        share_weight: 1,
      },
    ],
    is_joint: false,
    linked_accounts: [],
    ...overrides,
  };
}

describe("computeAdjustedPointsBalance (exact BigInt)", () => {
  it("computes exact additions and subtractions above Number.MAX_SAFE_INTEGER", () => {
    // 9007199254740993 > Number.MAX_SAFE_INTEGER (9007199254740991)
    expect(computeAdjustedPointsBalance("9007199254740993", "1000")).toBe(9007199254741993n);
    expect(computeAdjustedPointsBalance("9007199254741993", "-1000")).toBe(9007199254740993n);
    expect(computeAdjustedPointsBalance(9007199254740993n, 5000n)).toBe(9007199254745993n);
    expect(computeAdjustedPointsBalance("1,000", "+2,500")).toBe(3500n);
    expect(computeAdjustedPointsBalance(null, "1000")).toBe(1000n);
    expect(computeAdjustedPointsBalance("", "+500")).toBe(500n);
    expect(computeAdjustedPointsBalance("1000", "-1000")).toBe(0n);
  });

  it("rejects negative resulting balances, i64::MAX overflow, zero, and non-integer inputs", () => {
    // Negative result guard
    expect(computeAdjustedPointsBalance("500", "-1000")).toBeNull();
    expect(computeAdjustedPointsBalance(null, "-1")).toBeNull();
    expect(computeAdjustedPointsBalance("0", -1000n)).toBeNull();

    // i64::MAX overflow guard
    expect(computeAdjustedPointsBalance(LOYALTY_POINTS_I64_MAX.toString(), "1")).toBeNull();
    expect(
      computeAdjustedPointsBalance((LOYALTY_POINTS_I64_MAX - 999n).toString(), 1000n),
    ).toBeNull();
    expect(
      computeAdjustedPointsBalance((LOYALTY_POINTS_I64_MAX - 1000n).toString(), 1000n),
    ).toBe(LOYALTY_POINTS_I64_MAX);

    // Zero and invalid inputs
    expect(computeAdjustedPointsBalance("5000", "0")).toBeNull();
    expect(computeAdjustedPointsBalance("5000", 0n)).toBeNull();
    expect(computeAdjustedPointsBalance("5000", "")).toBeNull();
    expect(computeAdjustedPointsBalance("5000", "12.5")).toBeNull();
    expect(computeAdjustedPointsBalance("5000", "abc")).toBeNull();
    expect(computeAdjustedPointsBalance("-100", "500")).toBeNull();
  });
});

describe("LoyaltyScreen quick +/- points adjustments", () => {
  it("applies +1k, -1k, and custom +/- delta via saveLoyaltyBalance with toast feedback and disables -1k below 1,000", async () => {
    const user = userEvent.setup();
    const saveLoyaltyBalance = vi.fn(async (req: { program_id: number; balance?: string | null }) =>
      makeProgram({
        id: req.program_id,
        name: "qa-verify-ur",
        balance: req.balance ?? null,
        version: 4,
      }),
    );
    const onDataUpdated = vi.fn(async () => {});
    const client = { saveLoyaltyBalance } as unknown as CaiShenClient;

    const programs = [
      makeProgram({ id: 1, name: "qa-verify-ur", balance: "50000", version: 3 }),
      makeProgram({ id: 2, name: "qa-verify-low", balance: "500", version: 2 }),
    ];

    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <LoyaltyScreen
              client={client}
              programs={programs}
              activities={[]}
              people={PEOPLE}
              accounts={[]}
              viewMode="boxes"
              today="2026-11-26"
              lockEpoch={0}
              onDataUpdated={onDataUpdated}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    // Program 2 has balance 500 < 1,000 -> -1k button MUST be disabled, +1k enabled
    expect(screen.getByTestId("loy-quick-adjust-preset-2-minus-1000")).toBeDisabled();
    expect(screen.getByTestId("loy-quick-adjust-preset-2-plus-1000")).toBeEnabled();

    // Click +1k on Program 1 (50,000 -> 51,000)
    await user.click(screen.getByTestId("loy-quick-adjust-preset-1-plus-1000"));
    await waitFor(() => {
      expect(saveLoyaltyBalance).toHaveBeenCalledWith({
        program_id: 1,
        expected_version: 3,
        balance: "51000",
        as_of: "2026-11-26",
      });
    });
    expect(onDataUpdated).toHaveBeenCalledTimes(1);
    const toastsAfterPlus = screen.getAllByTestId("toast-card");
    expect(toastsAfterPlus[toastsAfterPlus.length - 1]).toHaveTextContent(
      "Adjusted qa-verify-ur by +1,000 (now 51,000 points).",
    );

    // Click -1k on Program 1 (prop is still 50,000 in controlled test -> 49,000)
    await user.click(screen.getByTestId("loy-quick-adjust-preset-1-minus-1000"));
    await waitFor(() => {
      expect(saveLoyaltyBalance).toHaveBeenLastCalledWith({
        program_id: 1,
        expected_version: 3,
        balance: "49000",
        as_of: "2026-11-26",
      });
    });

    // Custom positive delta +2500 on Program 1 -> 52500
    const customInput = screen.getByTestId("loy-quick-adjust-input-1");
    await user.type(customInput, "+2500");
    await user.click(screen.getByTestId("loy-quick-adjust-apply-1"));
    await waitFor(() => {
      expect(saveLoyaltyBalance).toHaveBeenLastCalledWith({
        program_id: 1,
        expected_version: 3,
        balance: "52500",
        as_of: "2026-11-26",
      });
    });
    expect(customInput).toHaveValue("");

    // Custom negative delta that would drop below zero on Program 2 (-600 on 500) -> blocked with inline error
    await user.type(screen.getByTestId("loy-quick-adjust-input-2"), "-600");
    await user.click(screen.getByTestId("loy-quick-adjust-apply-2"));
    expect(screen.getByTestId("loy-quick-adjust-error-2")).toHaveTextContent(
      "Points balance cannot drop below zero.",
    );
    expect(saveLoyaltyBalance).toHaveBeenCalledTimes(3);
  });

  it("redacts points balances in confirmation toast when maskAmounts is true and fences lockEpoch", async () => {
    const user = userEvent.setup();
    const saveLoyaltyBalance = vi.fn(async (req: { program_id: number; balance?: string | null }) =>
      makeProgram({
        id: req.program_id,
        name: "qa-verify-masked-prog",
        balance: req.balance ?? null,
        version: 4,
      }),
    );
    const client = { saveLoyaltyBalance } as unknown as CaiShenClient;
    const programs = [
      makeProgram({ id: 1, name: "qa-verify-masked-prog", balance: "10000", version: 3 }),
    ];

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <LoyaltyScreen
              client={client}
              programs={programs}
              activities={[]}
              people={PEOPLE}
              accounts={[]}
              viewMode="boxes"
              maskAmounts={true}
              today="2026-11-26"
              lockEpoch={0}
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    await user.click(screen.getByTestId("loy-quick-adjust-preset-1-plus-5000"));
    await waitFor(() => {
      expect(saveLoyaltyBalance).toHaveBeenCalledWith({
        program_id: 1,
        expected_version: 3,
        balance: "15000",
        as_of: "2026-11-26",
      });
    });

    const toast = screen.getByTestId("toast-card");
    expect(toast).toHaveTextContent("Adjusted points balance for qa-verify-masked-prog.");
    expect(toast.textContent).not.toContain("15,000");
    expect(toast.textContent).not.toContain("5,000");

    // Type a custom delta draft, then increment lockEpoch -> draft resets synchronously
    const input = screen.getByTestId("loy-quick-adjust-input-1");
    await user.type(input, "+750");
    expect(input).toHaveValue("+750");

    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <LoyaltyScreen
              client={client}
              programs={programs}
              activities={[]}
              people={PEOPLE}
              accounts={[]}
              viewMode="boxes"
              maskAmounts={true}
              today="2026-11-26"
              lockEpoch={1}
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("loy-quick-adjust-input-1")).toHaveValue("");
  });
});

describe("LoyaltyScreen CollapsibleFormCard for Add/Edit Program", () => {
  const dummyClient = {} as unknown as CaiShenClient;

  it("defaults expanded when 0 programs exist", () => {
    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <LoyaltyScreen
              client={dummyClient}
              programs={[]}
              activities={[]}
              people={PEOPLE}
              accounts={[]}
              viewMode="boxes"
              today="2026-11-26"
              lockEpoch={0}
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("loy-program-form-toggle")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("loy-program-form")).toBeInTheDocument();
  });

  it("defaults collapsed when >= 1 program exists, expands on Edit, collapses on Escape and lockEpoch", async () => {
    const user = userEvent.setup();
    const programs = [makeProgram({ id: 1, name: "qa-verify-airline", balance: "25000" })];

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <LoyaltyScreen
              client={dummyClient}
              programs={programs}
              activities={[]}
              people={PEOPLE}
              accounts={[]}
              viewMode="boxes"
              today="2026-11-26"
              lockEpoch={0}
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    const toggle = screen.getByTestId("loy-program-form-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("loy-program-form")).not.toBeInTheDocument();

    // Expand via Edit button on program card
    const row = screen.getByTestId("loy-prog-row-1");
    await user.click(within(row).getByRole("button", { name: "Edit" }));
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("loy-program-form")).toBeInTheDocument();
    expect(screen.getByLabelText("Program name")).toHaveValue("qa-verify-airline");

    // Press Escape inside the open form -> collapses and resets edit state
    await user.click(screen.getByLabelText("Program name"));
    await user.keyboard("{Escape}");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("loy-program-form")).not.toBeInTheDocument();

    // Expand manually and type draft, then increment lockEpoch -> synchronously collapses and clears draft
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    await user.type(screen.getByLabelText("Program name"), "qa-verify-draft");
    expect(screen.getByLabelText("Program name")).toHaveValue("qa-verify-draft");

    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <LoyaltyScreen
              client={dummyClient}
              programs={programs}
              activities={[]}
              people={PEOPLE}
              accounts={[]}
              viewMode="boxes"
              today="2026-11-26"
              lockEpoch={1}
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("loy-program-form-toggle")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("loy-program-form")).not.toBeInTheDocument();
  });
});
